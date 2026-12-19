# Reference

## Command line

`linejudge [paths] [options]`. Without paths it checks every supported file below the current folder.

| Option                | Meaning                                                                                 | Default                |
| --------------------- | --------------------------------------------------------------------------------------- | ---------------------- |
| `--format`            | `pretty` for people, `json` for programs, `sarif` for code scanning                     | `pretty`               |
| `--fail-on`           | The lowest level that makes the run fail: `error`, `warning` or `info`                  | `error`                |
| `--semantic`          | Also ask a language model                                                               | off                    |
| `--provider`          | The service to ask: `anthropic`, `openai`, `openrouter`, `gemini`, `ollama` or `custom` | from the configuration |
| `--model`             | The model to ask, as the service names it                                               | from the configuration |
| `--no-cache`          | Ask again, even when nothing has changed                                                | off                    |
| `--help`, `--version` | Show the help or the version                                                            |                        |

| Exit code | Meaning                                                                                    |
| --------- | ------------------------------------------------------------------------------------------ |
| 0         | No problem reached the `--fail-on` level                                                   |
| 1         | At least one problem did, or an instruction file could not be checked                      |
| 2         | Wrong usage, a mistake in the configuration, or a model service that gave no usable answer |

Reports marked as unverified never make a run fail. The findings go to the standard output. Files that could not be
checked are named on the error output. JSON positions
count from zero, as editors do. SARIF positions count from one, as the standard requires.

## Files

| Name                   | Files                                                                   | Built-in limit |
| ---------------------- | ----------------------------------------------------------------------- | -------------- |
| `claude-memory`        | `CLAUDE.md`, `CLAUDE.local.md`                                          | 200 lines      |
| `claude-rule`          | `.claude/rules/**/*.md`                                                 |                |
| `claude-agent`         | `.claude/agents/**/*.md`                                                |                |
| `claude-command`       | `.claude/commands/**/*.md`                                              |                |
| `claude-skill`         | `.claude/skills/**/SKILL.md`                                            | 500 lines      |
| `skill`                | `SKILL.md` in any other folder                                          | 500 lines      |
| `agents-md`            | `AGENTS.md`, `AGENTS.override.md`, `AGENTS.local.md`, `AGENT.md`        | 32 KiB         |
| `gemini-md`            | `GEMINI.md`                                                             |                |
| `cursor-rule`          | `.cursor/rules/**/*.mdc`                                                | 500 lines      |
| `cursor-legacy`        | `.cursorrules`                                                          |                |
| `devin-rule`           | `.devin/rules/**/*.md`, `.windsurf/rules/**/*.md`                       |                |
| `devin-global`         | `.windsurfrules`, `.devin/global_rules.md`, `.windsurf/global_rules.md` |                |
| `copilot-instructions` | `.github/copilot-instructions.md`                                       |                |
| `vscode-instructions`  | `*.instructions.md`                                                     |                |
| `vscode-prompt`        | `*.prompt.md`                                                           |                |
| `vscode-agent`         | `*.agent.md`, `.github/agents/*.md`                                     |                |

They are found in every folder, except in `node_modules`, `.git`, `dist`, `build`, `out`, `.venv` and
`.claude/worktrees`. The limits are
those that the tools document. [The sources](SOURCES.md#instruction-files) say where.

## Configuration

`linejudge.config.json` in the folder you run from. Every setting is optional. A setting that linejudge does not know is
an error, so a typing mistake does not go unnoticed.

| Setting             | Meaning                                                                                                                                                                                                                      |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `include`           | Check only files that match these patterns                                                                                                                                                                                   |
| `ignore`            | Skip files and folders that match these patterns                                                                                                                                                                             |
| `customGlobs`       | Check more files, for example `[{ "glob": "docs/agent/*.md", "kind": "instructions" }]`. `kind` is a name from the table above, or `instructions` for plain text.                                                            |
| `rules`             | The level of each rule: `error`, `warning`, `info` or `off`                                                                                                                                                                  |
| `limits`            | Your own size limits by name, for example `{ "claude-memory": { "maxLines": 300 } }`. There are `maxLines`, `maxTokens` and `maxBytes`. They replace the built-in limit.                                                     |
| `semantic`          | For model checks: `provider`, `model`, `timeoutSeconds` for one request (60, at most 300), `maxInputTokens` for one request (100,000) and `temperature`, which is only sent when you set it and which Claude does not accept |
| `customDiagnostics` | Your own rules, see below                                                                                                                                                                                                    |

A pattern may use `*`, `**`, `?`, `[ab]` and `{a,b}`, but no parentheses, and no `+` right after `]`
or `}`. In `customGlobs`, a hidden file such as `.env` is only found by a pattern that names it.

A model check never sends these files, and says so: hidden files and files in hidden folders, links to a file with
another name, and names such as `credentials.json`, `id_rsa`, `*.pem` or `*.tfvars`. Instruction files from the table above
and Markdown or text files are sent.

### Your own rules

Describe in plain words what the model should look for:

```json
{
  "customDiagnostics": [{ "name": "no-emoji", "description": "Uses an emoji.", "severity": "info" }]
}
```

They run with every `--semantic` check, one file at a time, and are reported as `custom/no-emoji`. The level is
`warning` if you do not set one. Nobody has measured how often a model is right about your own rule.

## Model services

| `--provider` | Sends to                                                  | Key                            |
| ------------ | --------------------------------------------------------- | ------------------------------ |
| `anthropic`  | api.anthropic.com                                         | `ANTHROPIC_API_KEY`            |
| `openai`     | api.openai.com                                            | `OPENAI_API_KEY`               |
| `openrouter` | openrouter.ai                                             | `OPENROUTER_API_KEY`           |
| `gemini`     | generativelanguage.googleapis.com                         | `GEMINI_API_KEY`               |
| `ollama`     | your own computer                                         | none                           |
| `custom`     | `LINEJUDGE_BASE_URL`, any server with an OpenAI-style API | `LINEJUDGE_API_KEY`, if needed |

The command line reads keys and the address of your own server from environment variables only. The editor keeps keys in
its secret storage and the address in your own settings. Two more variables are optional:

| Variable              | Meaning                                                                 |
| --------------------- | ----------------------------------------------------------------------- |
| `LINEJUDGE_CACHE_DIR` | Where the answers of models are kept, instead of your user cache folder |
| `NO_COLOR`            | Any value switches colors off                                           |

## GitHub Action

| Input               | Meaning                                                       | Default                   |
| ------------------- | ------------------------------------------------------------- | ------------------------- |
| `paths`             | Files or folders to check, one per line                       | the whole repository      |
| `fail-on`           | The lowest level that fails the step                          | `error`                   |
| `sarif-file`        | Where to write the report                                     | `linejudge.sarif`         |
| `semantic`          | `true` to also ask a language model. Pass the key with `env`. | `false`                   |
| `provider`, `model` | As on the command line                                        | from the configuration    |
| `version`           | The version of linejudge on npm                               | the version of the action |

The output `sarif-file` is the path of the report. When the run itself fails, there is no report and the output is empty.

This workflow checks every push and pull request, and shows the problems in GitHub's code scanning:

```yaml
name: Instruction files
on: [push, pull_request]
permissions:
  contents: read
  security-events: write # to upload the report
  actions: read # only needed in a private repository
jobs:
  linejudge:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - id: linejudge
        uses: manojkamedi/linejudge@v0.1.0
      - if: always() && steps.linejudge.outputs.sarif-file != ''
        uses: github/codeql-action/upload-sarif@v4
        with:
          sarif_file: ${{ steps.linejudge.outputs.sarif-file }}
```

In a private repository, code scanning needs GitHub Code Security.

To add model checks, set `semantic: true`, `provider` and `model`, and pass the API key with `env`. Answers are kept
between runs. Please read the note on [pull requests from strangers](../SECURITY.md#in-github-actions) first.
