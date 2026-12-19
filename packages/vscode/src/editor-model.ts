import { type EvaluationProvider, estimateTokens, InvalidOutputError, ProviderError } from "linejudge-core";
import * as vscode from "vscode";
import { findJson } from "./text.js";

/** Finds the chosen model, or lets the user choose. Returns undefined when there is none or none was chosen. */
export async function chooseEditorModel(
  wanted: string,
  mayAsk: boolean,
): Promise<vscode.LanguageModelChat | undefined> {
  // Some editors that are based on VS Code do not have this interface.
  if (typeof vscode.lm?.selectChatModels !== "function") return undefined;
  const models = await vscode.lm.selectChatModels();
  const configured = models.find(({ id }) => id === wanted) ?? models.find(({ family }) => family === wanted);
  if (configured || models.length < 2) return configured ?? models[0];
  if (!mayAsk) return undefined;
  const picked = await vscode.window.showQuickPick(
    models.map((model) => ({ label: model.name, description: `${model.vendor}, ${model.family}`, model })),
    { title: "Linejudge: which language model should check the files?" },
  );
  if (!picked) return undefined;
  const settings = vscode.workspace.getConfiguration("linejudge");
  await settings.update("model", picked.model.id, vscode.ConfigurationTarget.Global);
  return picked.model;
}

/**
 * The editor's built-in models. They take no system message and have no setting
 * for JSON output, so both go into the message, and the answer is checked later.
 */
export function editorProvider(model: vscode.LanguageModelChat): EvaluationProvider {
  return {
    id: "editor",
    model: model.id,
    host: `${model.name} (${model.vendor}) through your editor`,
    fingerprint: JSON.stringify({ provider: "editor", vendor: model.vendor, id: model.id, version: model.version }),
    async evaluate({ system, user, schema, signal }) {
      const prompt =
        `${system}\n\n# Answer format\nAnswer with one JSON object and nothing else. ` +
        `It has to follow this JSON schema:\n${JSON.stringify(schema)}\n\n${user}`;
      const cancel = new vscode.CancellationTokenSource();
      const stop = () => cancel.cancel();
      signal?.addEventListener("abort", stop, { once: true });
      try {
        signal?.throwIfAborted();
        const message = vscode.LanguageModelChatMessage.User(prompt);
        const options = { justification: "Linejudge checks your instruction files with this model." };
        const response = await model.sendRequest([message], options, cancel.token);
        let answer = "";
        for await (const part of response.text) answer += part;
        signal?.throwIfAborted();
        // The editor reports no usage, so these are estimates.
        const usage = { inputTokens: estimateTokens(prompt), outputTokens: estimateTokens(answer) };
        const json = findJson(answer);
        if (json === null) throw new InvalidOutputError("The answer held no JSON.", usage);
        return { json, usage };
      } catch (error) {
        signal?.throwIfAborted();
        if (error instanceof vscode.LanguageModelError) throw new ProviderError(`${model.name}: ${error.message}`);
        throw error;
      } finally {
        signal?.removeEventListener("abort", stop);
        cancel.dispose();
      }
    },
  };
}
