# Sources

Facts this project relies on, where they come from, and when they were last checked.
File conventions change often. When one changes, update this page and
`packages/core/src/kinds.ts` together.

## Instruction files

All checked on 12-19-2026, npm on 12-20-2026.

| Fact                                                                                                                                                                                                                                                            | Source                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Claude Code: `@path` imports resolve from the importing file, go at most four hops deep, and are skipped in code spans and fenced code. A space needs a backslash, and a quoted path is not imported.                                                           | <https://code.claude.com/docs/en/memory>                                                              |
| Claude Code: aim for under 200 lines per CLAUDE.md. Files over 4 MiB are skipped.                                                                                                                                                                               | <https://code.claude.com/docs/en/memory>                                                              |
| Claude Code: reads AGENTS.md itself when there is no CLAUDE.md, and expands the `@path` imports in it.                                                                                                                                                          | <https://code.claude.com/docs/en/memory>                                                              |
| Claude Code rules: `paths` is the only field read, as a list or comma-separated text. Frontmatter that is not valid YAML is ignored.                                                                                                                            | <https://code.claude.com/docs/en/memory>                                                              |
| Claude Code subagents: a file without a `name` is documentation kept beside them. With a `name` (at most 256 characters), `description` is required.                                                                                                            | <https://code.claude.com/docs/en/sub-agents>                                                          |
| Claude Code skills and commands: every field is optional. Booleans also accept yes, no, on, off, 1 and 0 in any letter case. The example for `argument-hint` is `[filename] [format]`, without quotes.                                                          | <https://code.claude.com/docs/en/skills>                                                              |
| Agent Skills: `name` (1 to 64 characters, lowercase letters, numbers and hyphens) and `description` (1 to 1024 characters) are required. Keep SKILL.md under 500 lines.                                                                                         | <https://agentskills.io/specification>                                                                |
| Cursor: project rules are `.mdc` files with `description`, `globs` and `alwaysApply`. A plain `.md` file in `.cursor/rules` is ignored by the editor's agent but read by the terminal version. Keep rules under 500 lines. `@file` is a pointer, not an import. | <https://cursor.com/docs/rules>, which redirects to <https://docs.grok.com/build/agents-window/rules> |
| Windsurf is now Devin Desktop. Rules live in `.devin/rules/*.md` with a `trigger` field, and the older `.windsurf/rules`, `.windsurfrules` and `global_rules.md` files still load.                                                                              | <https://docs.devin.ai/desktop/devin-local/customizations>                                            |
| VS Code and Copilot: fields of `.instructions.md` files.                                                                                                                                                                                                        | <https://code.visualstudio.com/docs/agents/reference/custom-instructions-reference>                   |
| VS Code and Copilot: fields of `.agent.md` files. Every `.md` file in `.github/agents` counts as one too.                                                                                                                                                       | <https://code.visualstudio.com/docs/agents/reference/custom-agent-file-reference>                     |
| VS Code and Copilot: fields of `.prompt.md` files.                                                                                                                                                                                                              | <https://code.visualstudio.com/docs/agent-customization/prompt-files>                                 |
| Codex: reads at most one file per folder, `AGENTS.override.md` before `AGENTS.md`, and stops adding files at 32 KiB in total by default.                                                                                                                        | <https://learn.chatgpt.com/docs/agent-configuration/agents-md>                                        |
| Claude Code: a colon in a skill description loads (2.1.69), a bare number as `name` becomes text (2.1.47), and frontmatter over 64 KB is not loaded.                                                                                                            | <https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md>                                    |
| Claude Code: does not read `AGENTS.override.md` or `AGENTS.local.md`. `.claude/rules` may be a symlink.                                                                                                                                                         | <https://code.claude.com/docs/en/memory>                                                              |
| Claude Code: keeps the worktrees it creates in `.claude/worktrees`.                                                                                                                                                                                             | <https://code.claude.com/docs/en/worktrees>                                                           |
| VS Code: in frontmatter, a second ": " in a line belongs to the value.                                                                                                                                                                                          | <https://github.com/microsoft/vscode/blob/main/src/vs/base/common/yaml.ts>                            |
| Devin Desktop: when both `global_rules.md` files exist, only `.devin/global_rules.md` loads.                                                                                                                                                                    | <https://docs.devin.ai/desktop/cascade/memories>                                                      |
| Gemini CLI: `@file` imports, skipped in code, with a default maximum depth of five.                                                                                                                                                                             | <https://github.com/google-gemini/gemini-cli/blob/main/docs/reference/memport.md>                     |
| npm: `npm run <command>` runs an entry of the `scripts` object in package.json. `env` is built in, and `--if-present` accepts a missing script.                                                                                                                 | <https://docs.npmjs.com/cli/v11/commands/npm-run>                                                     |

## Model providers

All checked on 12-19-2026 in the documentation. Claude has also answered the real requests of the benchmark. The
other services have not been tried live yet.

| Fact                                                                                                                                                                                                                                                              | Source                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Claude: JSON output through `output_config.format`. Every object needs `additionalProperties: false`, and limits on numbers or text length are not supported.                                                                                                     | <https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules> |
| Claude: API version 2026-10-21 rejects `temperature`, `top_p` and `top_k` on every model.                                                                                                                                                                         | <https://platform.claude.com/docs/en/api/versioning>                                    |
| OpenAI: JSON output through `response_format`. Every field must be listed as required.                                                                                                                                                                            | <https://developers.openai.com/api/docs/guides/structured-outputs>                      |
| OpenRouter: `require_parameters` limits routing to providers that support the JSON schema. Retry-After may come with 429 and 503, and an answer with status 200 can hold only an error ([errors](https://openrouter.ai/docs/api_reference/errors-and-debugging)). | <https://openrouter.ai/docs/guides/features/structured-outputs>                         |
| Gemini: the OpenAI-style address, and JSON output through it.                                                                                                                                                                                                     | <https://ai.google.dev/gemini-api/docs/openai>                                          |
| Ollama: JSON output works locally. Ollama's cloud does not support it.                                                                                                                                                                                            | <https://docs.ollama.com/capabilities/structured-outputs>                               |

## Publishing

All checked on 12-19-2026.

| Fact                                                                                                                                                                                                                                     | Source                                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| npm trusted publishing needs npm 11.5.1 or later and Node 22.14.0 or later. A new configuration expires unless its first publish succeeds within two days, and it allows only staged publishing unless direct publishing is also ticked. | <https://docs.npmjs.com/trusted-publishers>                                                           |
| VS Code Marketplace: global access tokens stop working on 01-27-2027. Trusted publishing needs `@vscode/vsce` 4 or later and Node 22 or later.                                                                                           | <https://code.visualstudio.com/api/working-with-extensions/publishing-extension>                      |
| Open VSX: `ovsx publish --trusted-publishing` needs a trusted publisher registered by the namespace owner, and an extension with at least one published version. Creating a namespace does not make its owner.                           | <https://github.com/eclipse/openvsx/blob/master/cli/README.md>                                        |
| GitHub Marketplace: an action's name cannot match a GitHub user or organization, unless that owner publishes it.                                                                                                                         | <https://docs.github.com/en/actions/how-tos/create-and-publish-actions/publish-in-github-marketplace> |

## Editors

All checked on 12-19-2026.

| Fact                                                                                         | Source                                                                 |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Devin Desktop uses VS Code 1.141.2.                                                          | <https://docs.devin.ai/desktop/changelog>                              |
| Cursor 3.19.7 reports VS Code 1.128.0. This is a report by a third party, not by Cursor.     | <https://github.com/cluesmith/codev/issues/1608>                       |
| VS Code 1.128 runs extensions on Node 24.                                                    | <https://github.com/microsoft/vscode/blob/1.128.0/remote/.npmrc>       |
| The language model interface has no system messages, needs consent, and may offer no models. | <https://code.visualstudio.com/api/extension-guides/ai/language-model> |
| An extension can limit itself in workspaces that are not trusted.                            | <https://code.visualstudio.com/api/extension-guides/workspace-trust>   |

## Prior art

Read on 12-19-2026. "Accuracy" means published precision or recall.

| Project                                                                                                 | What it publishes about accuracy                                                                                                |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| [ctxlint](https://github.com/ctxlint/Ctxlint/blob/HEAD/analysis.md)                                     | About 91% precision on five real repositories, for static rules.                                                                |
| [agnix](https://github.com/agent-sh/agnix/blob/HEAD/knowledge-base/EVALUATION.md)                       | A harness that computes precision, recall and F1 for its static rules. No published results found.                              |
| [agents-md-doctor](https://github.com/ItsHege/agents-md-doctor/blob/HEAD/docs/benchmark-methodology.md) | Reviewed right and wrong labels for static findings on pinned real repositories.                                                |
| [Claude_Linter](https://github.com/Santhosraj/Claude_Linter)                                            | Its semantic prefilter reaches two of five planted contradictions. No figure for how often the model's verdicts are right.      |
| [Chat Customizations Evaluations](https://github.com/microsoft/vscode-chat-customizations-evaluation)   | Semantic checks through Copilot. No accuracy figures found in the README.                                                       |
| [Configuration Smells in AGENTS.md Files](https://arxiv.org/abs/2606.15828) (paper)                     | Precision of its model-based detectors: lint leakage 93%, blind reference 87%, skill leakage 82%, conflicting instructions 57%. |

Not covered: the `JGalbss/agent-doctor` repository could not be opened on that date.
