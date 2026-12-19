# linejudge

A line judge calls each ball in or out, at the line. This tool does the same for the files that
instruct AI coding agents: it reads CLAUDE.md, AGENTS.md, Cursor rules, Copilot instructions and
similar files, and calls each problem at its exact line.

For problems that fixed rules cannot see, such as two instructions that contradict each other, it can ask
a language model, which makes the model a judge as well. Such checks are easy to write and hard to trust.
So each one is scored on a public labeled benchmark, for each model, and the results are published here,
good or bad.

## Status

Early development. Nothing is published to npm or the VS Code Marketplace yet.

| Part | State |
| --- | --- |
| Offline checks and command line | Working |
| Model check | Working. A rule is on by default only for models that passed the [benchmark](#benchmark). |
| Benchmark | Built. Two models are measured so far, see the [results](#benchmark). |
| GitHub Action | Written. It needs the npm package, so it cannot be used yet. |
| VS Code extension | Working. Not in the Marketplace yet, see [below](#vs-code). |

## Try it

Needs Node 22.14 or later.

```sh
git clone https://github.com/manojkamedi/linejudge.git
cd linejudge
npm ci
npm run build
cd examples/flawed
node ../../packages/cli/dist/cli.js
```

That folder [has problems on purpose](examples/README.md). The output is:

```text
.cursor/rules/api.mdc
  4:14    error    Frontmatter field "alwaysApply" must be true or false.  invalid-frontmatter

AGENTS.md
  1:1     warning  This file is empty, so it gives the agent nothing to follow.  empty-file

CLAUDE.md
  6:1     error    The import "@docs/deploy.md" does not exist. Claude Code looks for docs/deploy.md.  broken-reference
  8:24    error    The linked file "docs/style.md" does not exist.  broken-reference
  8:78    info     The link to "../notes.md" leads outside the workspace, so it was not checked.  outside-workspace
  19:1    warning  The heading "Testing" is already used on line 10. Merge the two sections or rename one.  duplicate-heading

docs/setup.md
  6:18    warning  These files import each other in a loop: CLAUDE.md -> docs/setup.md -> CLAUDE.md.  import-cycle

3 files checked: 3 errors, 3 warnings, 1 info.
```

## Offline checks

These need no network and no configuration.

| Rule | Reports | Default |
| --- | --- | --- |
| [`broken-reference`](docs/rules/broken-reference.md) | A link or import to a file that does not exist | error |
| [`outside-workspace`](docs/rules/outside-workspace.md) | A reference that leaves the workspace. The target is never opened. | info |
| [`import-cycle`](docs/rules/import-cycle.md) | Files that import each other in a loop | warning |
| [`import-depth`](docs/rules/import-depth.md) | An import nested deeper than the tool follows | warning |
| [`oversized`](docs/rules/oversized.md) | A file above the size its tool recommends | warning |
| [`empty-file`](docs/rules/empty-file.md) | A file with no instructions | warning |
| [`invalid-frontmatter`](docs/rules/invalid-frontmatter.md) | Frontmatter the tool cannot use | error |
| [`duplicate-heading`](docs/rules/duplicate-heading.md) | Two sibling sections with the same heading | warning |
| [`secret-detected`](docs/rules/secret-detected.md) | What looks like a live credential. The value is never printed. | error |

Supported files: CLAUDE.md, `.claude/` rules, agents, commands and skills, AGENTS.md, GEMINI.md, SKILL.md,
Cursor rules, Devin Desktop and Windsurf rules, and Copilot instructions, prompts and agents.

## Model check

Optional, and only with `--semantic`. A rule is on by default only for models that reached 80% precision
in the [benchmark](#benchmark). Switch on others yourself:

```json
{
  "rules": { "contradiction": "warning", "ambiguity": "warning" },
  "semantic": { "provider": "anthropic", "model": "the model you want to use" }
}
```

| Rule | Looks for | Measured |
| --- | --- | --- |
| [`contradiction`](docs/rules/contradiction.md) | Two instructions in one file that cannot both be followed | yes |
| [`cross-file-conflict`](docs/rules/cross-file-conflict.md) | The same, across a file and everything that loads with it | yes |
| [`cross-tool-drift`](docs/rules/cross-tool-drift.md) | Files for different tools that answer one question differently | yes |
| [`ambiguity`](docs/rules/ambiguity.md) | Wording an agent cannot act on or check | yes |
| [`cognitive-load`](docs/rules/cognitive-load.md) | Deeply nested conditions or long chains of exceptions | not yet |
| [`persona-inconsistency`](docs/rules/persona-inconsistency.md) | Conflicting role or tone instructions | not yet |
| [`lint-leakage`](docs/rules/lint-leakage.md) | Style rules that a linter should enforce | not yet |
| [`skill-leakage`](docs/rules/skill-leakage.md) | A long procedure in a file that is always loaded | not yet |
| [`blind-reference`](docs/rules/blind-reference.md) | A pointer that does not say when to read it | not yet |

"Measured" means that the benchmark has labeled cases for the rule. You can add your own rules with
`"customDiagnostics": [{ "name": "no-emoji", "description": "Uses an emoji." }]`.

Every finding must quote the file. When the quote is not there, the finding was probably invented: it is
marked unverified, shown as information, and never fails a run. When a request would be too large,
[`partly-evaluated`](docs/rules/partly-evaluated.md) names the files that were left out.

### What is sent where

Nothing is sent without `--semantic`. With it, the text of your instruction files, the files they import
and their paths go to the provider you choose. The command names that host and the number of files before it sends
them. Detected credentials are replaced first. Answers are kept in your user cache folder, so an
unchanged file is not sent again. `--no-cache` asks again. There is no telemetry.

| `--provider` | Sends to | Key |
| --- | --- | --- |
| `anthropic` | api.anthropic.com | `ANTHROPIC_API_KEY` |
| `openai` | api.openai.com | `OPENAI_API_KEY` |
| `openrouter` | openrouter.ai | `OPENROUTER_API_KEY` |
| `gemini` | generativelanguage.googleapis.com | `GEMINI_API_KEY` |
| `ollama` | your own machine | none |
| `custom` | `LINEJUDGE_BASE_URL`, any server with an OpenAI-style API | `LINEJUDGE_API_KEY`, if needed |

Addresses and keys are read from the environment only. A repository's configuration cannot redirect them.

## Benchmark

How often is each model rule right? The benchmark answers that for one model at a time.

- **Seeded corpus:** 131 small workspaces written for this project, each with the problems it contains
  marked by line. Many look like a problem but are not, such as a rule with an explicit exception.
- **Real files:** public instruction files at fixed commits. A person marks each finding right or wrong.

A finding counts as right when the rule and the lines match a label. For a conflict, both sides have to match.

<!-- benchmark:start, written by npm run bench:table -->

### Seeded corpus

| Model | Requests | Rule | Precision | Recall | F1 | Exact lines | Unverified |
| --- | --- | --- | --- | --- | --- | --- | --- |
| anthropic/claude-haiku-5-5 | all rules at once | `contradiction` | 100% [87-100] of 26 | 100% [87-100] of 26 | 100% [100-100] | 100% | 4% |
| anthropic/claude-haiku-5-5 | all rules at once | `cross-file-conflict` | 100% [85-100] of 21 | 100% [85-100] of 21 | 100% [100-100] | 100% | 0% |
| anthropic/claude-haiku-5-5 | all rules at once | `cross-tool-drift` | 100% [85-100] of 22 | 100% [85-100] of 22 | 100% [100-100] | 100% | 0% |
| anthropic/claude-haiku-5-5 | all rules at once | `ambiguity` | 92% [75-98] of 25 | 100% [86-100] of 23 | 96% [88-100] | 100% | 0% |
| anthropic/claude-sonnet-5-5 | all rules at once | `contradiction` | 100% [87-100] of 26 | 100% [87-100] of 26 | 100% [100-100] | 100% | 0% |
| anthropic/claude-sonnet-5-5 | all rules at once | `cross-file-conflict` | 100% [85-100] of 21 | 100% [85-100] of 21 | 100% [100-100] | 100% | 0% |
| anthropic/claude-sonnet-5-5 | all rules at once | `cross-tool-drift` | 100% [85-100] of 22 | 100% [85-100] of 22 | 100% [100-100] | 100% | 0% |
| anthropic/claude-sonnet-5-5 | all rules at once | `ambiguity` | 100% [86-100] of 23 | 100% [86-100] of 23 | 100% [100-100] | 100% | 0% |

In brackets: the 95% interval.

- anthropic/claude-haiku-5-5, all rules at once: 12-19-2026, 131 cases, 231 requests, 351,124 input and 24,949 output tokens.
- anthropic/claude-sonnet-5-5, all rules at once: 12-19-2026, 131 cases, 231 requests, 351,124 input and 22,860 output tokens.

### Real files, marked by hand

No results for the current prompt yet.

<!-- benchmark:end -->

**Read these numbers with care.** The seeded corpus is synthetic and was largely written by a language
model, so precision on real files will be lower. With about 20 labels per rule the intervals are wide.

To measure a model yourself, see [bench/README.md](bench/README.md).

## Command line

```text
linejudge [paths] [--format pretty|json|sarif] [--fail-on error|warning|info]
          [--semantic] [--provider <name>] [--model <name>] [--no-cache]
```

The tool never changes a file. It exits with 0 when nothing reaches the `--fail-on` level, 1 when
something does, and 2 for wrong usage, wrong configuration or a provider error. JSON positions count
from zero, as editors do. SARIF positions count from one, as the standard requires.

## Configuration

Optional. Put `linejudge.config.json` in the folder you run from:

```json
{
  "ignore": ["vendor/**"],
  "rules": { "duplicate-heading": "off", "oversized": "error" },
  "limits": { "claude-memory": { "maxLines": 300 } },
  "customGlobs": [{ "glob": "docs/agent/*.md", "kind": "instructions" }]
}
```

## VS Code

The extension shows the same findings in the Problems panel while you type, with quick fixes that apply a
suggested text or turn a rule off. It also works in editors based on VS Code 1.128 or later, such as Cursor
and Devin Desktop. Until it is in the Marketplace, build and install it yourself:

```sh
npm ci
npm run vsix
code --install-extension packages/vscode/linejudge.vsix
```

The model check can use the editor's own language models, so people with Copilot need no key. It shows what
goes where and asks before the first request. See [its README](packages/vscode/README.md).

## GitHub Actions

This will work once the package is on npm. It checks every pull request and shows the findings in GitHub's
code scanning:

```yaml
name: Instruction files
on: [push, pull_request]
permissions:
  contents: read
  security-events: write # to upload the report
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

To add the model check, set `semantic: true`, `provider` and `model`, and pass the API key with `env`. Answers
are cached between runs. Please read the note on [pull requests from strangers](SECURITY.md#in-github-actions) first.

## Limits

- The offline rules check form, not meaning.
- A model can be wrong in both directions. Treat its findings as hints to look at, not as facts.
- Token counts are estimates.
- Text in a file can try to influence the model. Three benchmark cases test this, which is no guarantee.
- linejudge reads files. It does not run an agent to see whether it follows them. Tools such as rulebench
  and ruleproof do that.

## Prior art

linejudge builds on ideas from others. Their names link to their work:

- [agnix](https://github.com/agent-sh/agnix) has hundreds of static rules and editor plugins. Use it for
  schema-level checks of hooks, MCP and settings files.
- [ctxlint](https://github.com/ctxlint/Ctxlint) and [agents-md-doctor](https://github.com/ItsHege/agents-md-doctor)
  measured their static rules on real repositories.
- [Claude_Linter](https://github.com/Santhosraj/Claude_Linter) tests its offline rules against the real
  Claude Code program, and has an optional model check.
- [Chat Customizations Evaluations](https://github.com/microsoft/vscode-chat-customizations-evaluation) by
  Microsoft runs model checks in VS Code with Copilot. Its list of checks overlaps with the one here.
- [Configuration Smells in AGENTS.md Files](https://arxiv.org/abs/2606.15828) by dos Santos, Costa,
  Montandon, Silva and Valente describes three of the model rules, and published the precision of its own
  detectors.

On 12-19-2026 we found no other tool that publishes precision and recall for its model-based checks. If you
know one, please open an issue. Details are in [the sources](docs/SOURCES.md#prior-art).

## More

- [Contributing](CONTRIBUTING.md), including how to add a rule or a benchmark case
- [Security](SECURITY.md)
- [Decisions](docs/DECISIONS.md) and [sources](docs/SOURCES.md)

## License

[MIT](LICENSE)
