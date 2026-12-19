import {
  type Config,
  ConfigError,
  createFileCache,
  createProvider,
  type Diagnostic,
  type EvaluationProvider,
  enabledSemanticRules,
  instructionKind,
  lint,
  PROVIDERS,
  ProviderError,
  type ProviderId,
  SEMANTIC_RULES,
  type SendPlan,
} from "linejudge-core";
import * as vscode from "vscode";
import { chooseEditorModel, editorProvider } from "./editor-model.js";
import { type Finding, Findings } from "./findings.js";
import { textAt } from "./ranges.js";
import { shortList, withoutLinks } from "./text.js";
import { editorHost, pathIn, readConfig, readDisk } from "./workspace.js";

const CONSENT = "linejudge.confirmedHosts";
const keyName = (provider: ProviderId) => `linejudge.apiKey.${provider}`;
const settings = () => vscode.workspace.getConfiguration("linejudge");

type Trigger = "command" | "save";

interface Run {
  readonly controller: AbortController;
  readonly folder: vscode.WorkspaceFolder;
  /** Null for a check of all files. */
  readonly path: string | null;
  readonly trigger: Trigger;
  /** The files whose text is on its way to the model. */
  sent: readonly string[];
}

interface Outcome {
  files: number;
  findings: number;
  /** Files that say something else than what the model saw. */
  changed: string[];
  /** False when the rules had nothing to ask about. */
  hasAsked: boolean;
}

/** Asks a language model, after the user has seen what goes where. */
export class ModelCheck implements vscode.Disposable {
  readonly findings = new Findings("linejudge-model");
  private readonly running = new Map<string, Run>();
  private hasOfferedSetup = false;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly log: vscode.LogOutputChannel,
  ) {}

  async checkFile(document: vscode.TextDocument | undefined, trigger: Trigger): Promise<void> {
    const folder = document && vscode.workspace.getWorkspaceFolder(document.uri);
    const path = document && folder && pathIn(folder, document.uri);
    if (!folder || !path) {
      const isElsewhere = document?.uri.scheme === "file";
      const reason = isElsewhere
        ? "This file is not in an open folder. Open its folder first."
        : "Open an instruction file first.";
      if (trigger === "command") void vscode.window.showInformationMessage(reason);
      return;
    }
    const outcome = await this.run(folder, path, trigger);
    if (outcome && trigger === "command") this.report([outcome]);
  }

  async checkWorkspace(): Promise<void> {
    const outcomes: Outcome[] = [];
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const outcome = await this.run(folder, null, "command");
      if (outcome) outcomes.push(outcome);
    }
    if (outcomes.length > 0) this.report(outcomes);
  }

  /** Returns nothing when the check ended early. The user has then been told why, unless they ended it themselves. */
  private async run(
    folder: vscode.WorkspaceFolder,
    path: string | null,
    trigger: Trigger,
  ): Promise<Outcome | undefined> {
    if (!vscode.workspace.isTrusted || folder.uri.scheme !== "file") return undefined;
    // Only a check of the same thing is replaced. Others go on.
    const key = JSON.stringify([folder.uri.toString(), path]);
    const before = this.running.get(key);
    if (trigger === "save" && before && !before.controller.signal.aborted) return undefined;
    before?.controller.abort();
    const controller = new AbortController();
    const run: Run = { controller, folder, path, trigger, sent: [] };
    this.running.set(key, run);
    let endProgress = () => {};
    const ended = new Promise<void>((resolve) => {
      endProgress = resolve;
    });
    try {
      const config = await readConfig(folder);
      if (trigger === "save" && path && !instructionKind(path, config)) return undefined;
      const provider = await this.provider(config, trigger);
      if (!provider) return undefined;
      const chosen = await this.withRules(config, provider, trigger);
      if (!chosen) return undefined;
      const host = await editorHost(folder);
      const result = await lint({
        host,
        root: folder.uri.fsPath,
        config: chosen,
        paths: path ? [`${folder.uri.fsPath}/${path}`] : [],
        signal: controller.signal,
        semantic: {
          provider,
          cache: createFileCache(vscode.Uri.joinPath(this.context.globalStorageUri, "answers").fsPath),
          beforeSend: async (plan) => {
            const isAllowed = await this.confirm(plan, path === null, trigger);
            // Not earlier, because "asking" next to the question would look as if the text were already sent.
            if (isAllowed) this.showProgress(provider.host, trigger, controller, ended);
            run.sent = plan.files;
            return isAllowed;
          },
        },
      });
      if (result.semantic?.declined) return undefined;
      const changed = await host.changed();
      if (controller.signal.aborted) return undefined;
      for (const skipped of result.skipped) this.log.warn(`Not checked: ${skipped.path} (${skipped.reason})`);
      for (const file of result.semantic?.notSent ?? [])
        this.log.warn(`Not sent, because it may hold secrets: ${file}`);

      const isFromModel = ({ ruleId, verified }: Diagnostic) => verified !== undefined || ruleId === "partly-evaluated";
      // Text that has changed since is no longer what the model saw.
      const isCurrent = ({ file, related }: Diagnostic) =>
        !changed.has(file) && !(related && changed.has(related.file));
      const found = result.diagnostics.filter((finding) => isFromModel(finding) && isCurrent(finding));
      const checked = new Set(result.files.map((file) => file.path));
      this.findings.replace(
        folder,
        (old) => isCurrent(old) && (path === null || couldFind(old, checked, host.seen)),
        found.map((finding) => withText(finding, host.seen)),
      );
      const { requests = 0, cached = 0 } = result.semantic ?? {};
      return {
        files: result.files.length,
        findings: found.length,
        changed: [...changed].filter((file) => checked.has(file) || run.sent.includes(file)).sort(),
        hasAsked: requests + cached > 0,
      };
    } catch (error) {
      if (!controller.signal.aborted) this.explain(error, trigger);
      return undefined;
    } finally {
      endProgress();
      if (this.running.get(key) === run) this.running.delete(key);
    }
  }

  /** Stops a check of one file when its text, or that of a file it was sent with, is edited. */
  documentChanged({ uri }: vscode.TextDocument): void {
    for (const { controller, folder, path, trigger, sent } of this.running.values()) {
      const file = pathIn(folder, uri);
      // A check of all files goes on, because the others are still the same.
      if (path === null || !file || !sent.includes(file) || controller.signal.aborted) continue;
      controller.abort();
      if (trigger === "command") this.tell(`stopped, because ${file} changed. Run the check again.`);
    }
  }

  /** Another program changed a file. An open one is followed edit by edit, so only the others are read. */
  async fileChanged(uri: vscode.Uri): Promise<void> {
    const name = uri.toString();
    if (vscode.workspace.textDocuments.some((document) => document.uri.toString() === name)) return;
    if (this.findings.mentions(uri)) this.findings.verify(uri, (await readDisk(uri)) ?? "");
  }

  private showProgress(host: string, trigger: Trigger, controller: AbortController, ended: Promise<void>): void {
    const options = {
      location: trigger === "save" ? vscode.ProgressLocation.Window : vscode.ProgressLocation.Notification,
      title: `Linejudge: asking ${withoutLinks(host)}`,
      cancellable: true,
    };
    void vscode.window.withProgress(options, (_, token) => {
      token.onCancellationRequested(() => controller.abort());
      return ended;
    });
  }

  private report(outcomes: readonly Outcome[]): void {
    if (!outcomes.some(({ hasAsked }) => hasAsked)) {
      this.tell("nothing was sent, because the chosen rules find nothing to compare in this file alone.");
      return;
    }
    const sum = (count: (outcome: Outcome) => number) => outcomes.reduce((total, outcome) => total + count(outcome), 0);
    const [files, findings] = [sum((outcome) => outcome.files), sum((outcome) => outcome.findings)];
    const changed = outcomes.flatMap((outcome) => outcome.changed);
    const result = findings === 0 ? "nothing found." : `${findings} to look at in Problems.`;
    const again = ` ${shortList(changed)} changed meanwhile, so check ${changed.length === 1 ? "it" : "them"} again.`;
    this.tell(`${files} ${files === 1 ? "file" : "files"} checked, ${result}${changed.length > 0 ? again : ""}`);
  }

  private tell(text: string): void {
    vscode.window.setStatusBarMessage(`Linejudge: ${text}`, 8000);
  }

  private explain(error: unknown, trigger: Trigger): void {
    const message = error instanceof Error ? error.message : String(error);
    this.log.error(message);
    const isExpected = error instanceof ProviderError || error instanceof ConfigError;
    const text = isExpected ? message : `Linejudge stopped unexpectedly: ${message}`;
    if (trigger === "save") this.tell("the model check failed. See the log.");
    else void vscode.window.showErrorMessage(withoutLinks(text));
  }

  /** Shows the files and the destination. One yes per destination is enough for single files. */
  private async confirm(plan: SendPlan, isWorkspace: boolean, trigger: Trigger): Promise<boolean> {
    const confirmed = this.context.workspaceState.get<string[]>(CONSENT, []);
    const isKnown = confirmed.includes(plan.host);
    if (trigger === "save") return isKnown;
    if (isKnown && !isWorkspace) return true;
    const count = plan.files.length === 1 ? "1 file" : `${plan.files.length} files`;
    const tokens = plan.estimatedInputTokens.toLocaleString("en-US");
    const detail =
      `${shortList(plan.files, 10)}\n\n${plan.requests} ${plan.requests === 1 ? "request" : "requests"}, ` +
      `about ${tokens} tokens of text. Detected credentials are replaced first.`;
    const send = "Send";
    const options = { modal: true, detail: withoutLinks(detail) };
    const question = withoutLinks(`Send ${count} to ${plan.host}?`);
    const answer = await vscode.window.showInformationMessage(question, options, send);
    if (answer !== send) return false;
    if (!isKnown) await this.context.workspaceState.update(CONSENT, [...confirmed, plan.host]);
    return true;
  }

  private async provider({ semantic }: Config, trigger: Trigger): Promise<EvaluationProvider | undefined> {
    const id = settings().get<ProviderId | "editor">("provider", "editor");
    const model = settings().get<string>("model", "").trim();
    if (id === "editor") {
      // Choosing a model may open a dialog, which must not happen because of a save.
      if (trigger === "save" && !model) return undefined;
      const chosen = await chooseEditorModel(model, trigger === "command");
      if (chosen) return editorProvider(chosen);
      if (trigger === "save") return undefined;
      this.offerSetup("Your editor offers no language model. You can use another service with your own API key.");
      return undefined;
    }
    const apiKey = await this.context.secrets.get(keyName(id));
    if (PROVIDERS[id].needsKey && !apiKey) {
      this.offerSetup(`${PROVIDERS[id].label} needs an API key.`);
      return undefined;
    }
    if (!model) throw new ProviderError('Enter a model name in the setting "linejudge.model".');
    const baseUrl = id === "custom" ? settings().get<string>("serverAddress", "").trim() : undefined;
    if (baseUrl === "") {
      throw new ProviderError('Enter the address of your server in the setting "linejudge.serverAddress".');
    }
    // A workspace decides how to ask, but never who is asked.
    const { timeoutSeconds, temperature } = semantic;
    const timeoutMs = timeoutSeconds && timeoutSeconds * 1000;
    return createProvider({ provider: id, model, apiKey, baseUrl, temperature, timeoutMs });
  }

  /** Offers the setup once per session, then only a line in the status bar. */
  private offerSetup(reason: string): void {
    if (this.hasOfferedSetup) {
      this.tell(reason);
      return;
    }
    this.hasOfferedSetup = true;
    const [setKey, openSettings] = ["Set an API Key", "Open Settings"];
    void vscode.window.showInformationMessage(`Linejudge: ${reason}`, setKey, openSettings).then((choice) => {
      if (choice === setKey) void this.setApiKey();
      if (choice === openSettings) void vscode.commands.executeCommand("workbench.action.openSettings", "linejudge");
    });
  }

  /** Adds the rules from the settings. Asks for them when none is switched on. */
  private async withRules(config: Config, provider: EvaluationProvider, trigger: Trigger): Promise<Config | undefined> {
    // Once the user has chosen, a rule that is not ticked stays off, even if it would be on by default.
    const combine = (ids: readonly string[]): Config => {
      const rules = SEMANTIC_RULES.map(({ id }) => [id, ids.includes(id) ? "warning" : "off"] as const);
      return { ...config, rules: { ...Object.fromEntries(rules), ...config.rules } };
    };
    const ticked = settings().get<string[]>("modelRules", []);
    const combined = ticked.length > 0 ? combine(ticked) : config;
    if (enabledSemanticRules(combined, provider).length > 0) return combined;
    if (trigger === "save") return undefined;
    const chosen = await this.chooseRules();
    return chosen?.length ? combine(chosen) : undefined;
  }

  async chooseRules(): Promise<string[] | undefined> {
    const current = settings().get<string[]>("modelRules", []);
    const measured = ["contradiction", "cross-file-conflict", "cross-tool-drift", "ambiguity"];
    const picked = await vscode.window.showQuickPick(
      SEMANTIC_RULES.map(({ id, summary }) => ({
        label: id,
        detail: summary,
        picked: (current.length > 0 ? current : measured).includes(id),
      })),
      { canPickMany: true, title: "Linejudge: what should the language model look for?" },
    );
    if (!picked) return undefined;
    const ids = picked.map((item) => item.label);
    await settings().update("modelRules", ids, vscode.ConfigurationTarget.Global);
    return ids;
  }

  async setApiKey(): Promise<void> {
    const provider = await this.pickProvider("Which service is the key for?");
    if (!provider) return;
    const { label } = PROVIDERS[provider];
    const value = await vscode.window.showInputBox({
      title: `Linejudge: API key for ${label}`,
      prompt: "The key is kept in the editor's secret storage and never in the settings.",
      password: true,
      ignoreFocusOut: true,
    });
    if (!value?.trim()) return;
    await this.context.secrets.store(keyName(provider), value.trim());
    await settings().update("provider", provider, vscode.ConfigurationTarget.Global);
    void vscode.window.showInformationMessage(`The API key for ${label} is saved, and ${label} is now in use.`);
  }

  async removeApiKey(): Promise<void> {
    const provider = await this.pickProvider("Which key should be removed?");
    if (!provider) return;
    await this.context.secrets.delete(keyName(provider));
    void vscode.window.showInformationMessage(`The API key for ${PROVIDERS[provider].label} is removed.`);
  }

  private async pickProvider(title: string): Promise<ProviderId | undefined> {
    const withKey = (["anthropic", "openai", "openrouter", "gemini", "custom"] as const).map((id) => ({
      label: PROVIDERS[id].label,
      id,
    }));
    return (await vscode.window.showQuickPick(withKey, { title: `Linejudge: ${title}` }))?.id;
  }

  dispose(): void {
    for (const { controller } of this.running.values()) controller.abort();
    this.findings.dispose();
  }
}

/** Whether a check of these files could have reported this finding, so that its silence means something. */
function couldFind(
  { ruleId, file, related }: Diagnostic,
  checked: ReadonlySet<string>,
  seen: ReadonlyMap<string, string>,
): boolean {
  const scope = SEMANTIC_RULES.find((rule) => rule.id === ruleId)?.scope ?? "file";
  if (scope === "workspace") return false;
  const files = scope === "file" ? checked : seen;
  return files.has(file) && (!related || files.has(related.file));
}

/** Remembers the marked text, to notice later when another program changed it. */
function withText(found: Diagnostic, seen: ReadonlyMap<string, string>): Finding {
  // An unverified finding marks the top of the file and no text.
  if (!found.verified) return found;
  const own = seen.get(found.file);
  const other = found.related && seen.get(found.related.file);
  return {
    ...found,
    ...(own !== undefined && { marked: textAt(own, found.range) }),
    ...(found.related && other !== undefined && { otherMarked: textAt(other, found.related.range) }),
  };
}
