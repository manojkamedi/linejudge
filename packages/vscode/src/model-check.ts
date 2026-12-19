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
import { Findings } from "./findings.js";
import { shortList } from "./text.js";
import { documentVersions, editorHost, pathIn, readConfig } from "./workspace.js";

const CONSENT = "linejudge.confirmedHosts";
const keyName = (provider: ProviderId) => `linejudge.apiKey.${provider}`;
const settings = () => vscode.workspace.getConfiguration("linejudge");

type Trigger = "command" | "save";

/** Asks a language model, after the user has seen what goes where. */
export class ModelCheck implements vscode.Disposable {
  readonly findings = new Findings("linejudge-model");
  private running: AbortController | undefined;
  private hasOfferedSetup = false;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly log: vscode.LogOutputChannel,
  ) {}

  async checkFile(document: vscode.TextDocument | undefined, trigger: Trigger): Promise<void> {
    const folder = document && vscode.workspace.getWorkspaceFolder(document.uri);
    const path = document && folder && pathIn(folder, document.uri);
    if (!folder || !path) {
      if (trigger === "command") void vscode.window.showInformationMessage("Open an instruction file first.");
      return;
    }
    await this.run(folder, path, trigger);
  }

  async checkWorkspace(): Promise<void> {
    for (const folder of vscode.workspace.workspaceFolders ?? []) await this.run(folder, null, "command");
  }

  private async run(folder: vscode.WorkspaceFolder, path: string | null, trigger: Trigger): Promise<void> {
    if (!vscode.workspace.isTrusted || folder.uri.scheme !== "file") return;
    this.running?.abort();
    const controller = new AbortController();
    this.running = controller;
    let endProgress = () => {};
    const ended = new Promise<void>((resolve) => {
      endProgress = resolve;
    });
    try {
      const config = await readConfig(folder);
      if (trigger === "save" && path && !instructionKind(path, config)) return;
      const provider = await this.provider(trigger);
      if (!provider) return;
      const chosen = await this.withRules(config, provider, trigger);
      if (!chosen) return;
      const isCurrent = documentVersions();
      const result = await lint({
        host: await editorHost(folder),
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
            return isAllowed;
          },
        },
      });
      // Text that has changed since is no longer what the model saw.
      if (controller.signal.aborted || !isCurrent()) return;
      if (result.semantic?.declined) return;
      const isFromModel = ({ ruleId, verified }: Diagnostic) => verified !== undefined || ruleId === "partly-evaluated";
      const found = result.diagnostics.filter(isFromModel);
      if (path === null) this.findings.clearAll();
      this.findings.set(
        folder,
        result.files.map((file) => file.path),
        found,
      );
      if (trigger === "command") this.report(found.length, result.files.length);
    } catch (error) {
      if (!controller.signal.aborted) this.explain(error, trigger);
    } finally {
      endProgress();
      if (this.running === controller) this.running = undefined;
    }
  }

  private showProgress(host: string, trigger: Trigger, controller: AbortController, ended: Promise<void>): void {
    const options = {
      location: trigger === "save" ? vscode.ProgressLocation.Window : vscode.ProgressLocation.Notification,
      title: `Linejudge: asking ${host}`,
      cancellable: true,
    };
    void vscode.window.withProgress(options, (_, token) => {
      token.onCancellationRequested(() => controller.abort());
      return ended;
    });
  }

  private report(findings: number, files: number): void {
    const checked = `${files} ${files === 1 ? "file" : "files"} checked`;
    const text = findings === 0 ? `${checked}, nothing found.` : `${checked}, ${findings} to look at in Problems.`;
    vscode.window.setStatusBarMessage(`Linejudge: ${text}`, 8000);
  }

  private explain(error: unknown, trigger: Trigger): void {
    const message = error instanceof Error ? error.message : String(error);
    this.log.error(message);
    const isExpected = error instanceof ProviderError || error instanceof ConfigError;
    if (trigger === "save") vscode.window.setStatusBarMessage("Linejudge: the model check failed. See the log.", 8000);
    else void vscode.window.showErrorMessage(isExpected ? message : `Linejudge stopped unexpectedly: ${message}`);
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
    const options = { modal: true, detail };
    const answer = await vscode.window.showInformationMessage(`Send ${count} to ${plan.host}?`, options, send);
    if (answer !== send) return false;
    if (!isKnown) await this.context.workspaceState.update(CONSENT, [...confirmed, plan.host]);
    return true;
  }

  private async provider(trigger: Trigger): Promise<EvaluationProvider | undefined> {
    const id = settings().get<ProviderId | "editor">("provider", "editor");
    const model = settings().get<string>("model", "").trim();
    if (id === "editor") {
      // Choosing a model may open a dialog, which must not happen because of a save.
      if (trigger === "save" && !model) return undefined;
      const chosen = await chooseEditorModel(model);
      if (chosen) return editorProvider(chosen);
      this.offerSetup("Your editor offers no language model. You can use another service with your own API key.");
      return undefined;
    }
    const apiKey = await this.context.secrets.get(keyName(id));
    if (PROVIDERS[id].needsKey && !apiKey) {
      this.offerSetup(`${PROVIDERS[id].label} needs an API key.`);
      return undefined;
    }
    if (!model) throw new ProviderError('Enter a model name in the setting "linejudge.model".');
    const baseUrl = id === "custom" ? settings().get<string>("serverAddress", "") : undefined;
    return createProvider({ provider: id, model, apiKey, baseUrl });
  }

  /** Offers the setup once per session, then only a line in the status bar. */
  private offerSetup(reason: string): void {
    if (this.hasOfferedSetup) {
      vscode.window.setStatusBarMessage(`Linejudge: ${reason}`, 8000);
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
    const combine = (ids: readonly string[]): Config => ({
      ...config,
      rules: { ...Object.fromEntries(ids.map((id) => [id, "warning" as const])), ...config.rules },
    });
    const combined = combine(settings().get<string[]>("modelRules", []));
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

  /** Cancels a running check, because its text is about to be out of date. */
  cancel(): void {
    this.running?.abort();
  }

  dispose(): void {
    this.cancel();
    this.findings.dispose();
  }
}
