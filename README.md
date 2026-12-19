# linejudge

A line judge calls each ball in or out, at the line. This tool does the same for the files that
instruct AI coding agents: it reads CLAUDE.md, AGENTS.md, Cursor rules, Copilot instructions and
similar files, and calls each problem at its exact line.

A second, optional pass will use a language model as the judge. Such checks are easy to write and
hard to trust, so each one will be scored on a public labeled benchmark, and the results will be
published here, good or bad.

## Status

Early development. Nothing is published to npm or the VS Code Marketplace yet.

| Part                            | State                                                                                                     |
| ------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Offline checks and command line | Working                                                                                                   |
| Model-based checks              | Working against scripted test servers. Not yet run against a real model, so every rule is off by default. |
| Benchmark | Built. No model has been measured yet. |
| GitHub Action                   | Not started                                                                                               |
| VS Code extension               | Not started                                                                                               |

## Try it

Needs Node 22.14 or later.

```sh
git clone https://github.com/manojkamedi/linejudge.git
cd linejudge
npm ci
npm run build
cd packages/cli/test/fixtures/flawed
node ../../../dist/cli.js
```

That folder is flawed on purpose. The output is:

```text
.cursor/rules/api.mdc
  4:14    error    Frontmatter field "alwaysApply" must be true or false.  invalid-frontmatter

AGENTS.md
  1:1     warning  This file is empty, so it gives the agent nothing to follow.  empty-file

CLAUDE.md
  4:1     error    The import "@docs/missing.md" does not exist. Claude Code looks for docs/missing.md.  broken-reference
  6:24    error    The linked file "docs/style.md" does not exist.  broken-reference
  6:60    info     The link to "../notes.md" leads outside the workspace, so it was not checked.  outside-workspace
  12:1    warning  The heading "Testing" is already used on line 8. Merge the two sections or rename one.  duplicate-heading

docs/setup.md
  3:32    warning  These files import each other in a loop: CLAUDE.md -> docs/setup.md -> CLAUDE.md.  import-cycle

3 files checked: 3 errors, 3 warnings, 1 info.
```

## Offline checks

These need no network and no configuration.

| Rule                  | Reports                                                            | Default |
| --------------------- | ------------------------------------------------------------------ | ------- |
| `broken-reference`    | A link or import to a file that does not exist                     | error   |
| `outside-workspace`   | A reference that leaves the workspace. The target is never opened. | info    |
| `import-cycle`        | Files that import each other in a loop                             | warning |
| `import-depth`        | An import nested deeper than the tool follows                      | warning |
| `oversized`           | A file above the size its tool documents                           | warning |
| `empty-file`          | A file with no instructions                                        | warning |
| `invalid-frontmatter` | Frontmatter the tool cannot use                                    | error   |
| `duplicate-heading`   | Two sibling sections with the same heading                         | warning |
| `secret-detected`     | What looks like a live credential. The value is never printed.     | error   |

## Model check

Optional. It asks a language model about problems that fixed rules cannot see. No model rule is on
by default: a rule earns that only when the benchmark shows at least 80% precision. Until then,
switch on the ones you want to try:

```json
{
  "rules": { "contradiction": "warning", "ambiguity": "warning" },
  "semantic": { "provider": "anthropic", "model": "the model you want to use" }
}
```

```sh
linejudge --semantic
```

| Rule                                               | Looks for                                                                        |
| -------------------------------------------------- | -------------------------------------------------------------------------------- |
| `contradiction`                                    | Two instructions in one file that cannot both be followed                        |
| `cross-file-conflict`                              | The same, across a file and everything that loads with it                        |
| `cross-tool-drift`                                 | Files for different tools that answer one question differently                   |
| `ambiguity`                                        | Wording an agent cannot act on or check                                          |
| `cognitive-load`                                   | Deeply nested conditions or long chains of exceptions                            |
| `persona-inconsistency`                            | Conflicting role or tone instructions                                            |
| `lint-leakage`, `skill-leakage`, `blind-reference` | Three problems described in [arXiv 2606.15828](https://arxiv.org/abs/2606.15828) |

You can add your own with `"customDiagnostics": [{ "name": "no-emoji", "description": "Uses an emoji." }]`.

Every finding must quote the file. When the quote is not there, the finding was probably invented:
it is marked unverified, shown as information, and never fails a run.

### What is sent where

Nothing is sent without `--semantic`. With it, the text of your instruction files, the files they
import and their paths go to the provider you choose, and the command names that host and the number of files
before it sends them. Detected credentials are replaced first. Answers are kept in your user cache
folder, so an unchanged file is not sent again. `--no-cache` asks again.

| `--provider` | Sends to                                                  | Key                            |
| ------------ | --------------------------------------------------------- | ------------------------------ |
| `anthropic`  | api.anthropic.com                                         | `ANTHROPIC_API_KEY`            |
| `openai`     | api.openai.com                                            | `OPENAI_API_KEY`               |
| `openrouter` | openrouter.ai                                             | `OPENROUTER_API_KEY`           |
| `gemini`     | generativelanguage.googleapis.com                         | `GEMINI_API_KEY`               |
| `ollama`     | your own machine                                          | none                           |
| `custom`     | `LINEJUDGE_BASE_URL`, any server with an OpenAI-style API | `LINEJUDGE_API_KEY`, if needed |

Addresses and keys are read from the environment only. A repository's configuration cannot redirect them.

## Benchmark

How often is each model rule right? The benchmark answers that for one model at a time.

- **Seeded corpus:** 131 small workspaces written for this project, each with the problems it contains
  marked by line. Many look like a problem but are not, such as a rule with an explicit exception.
- **Real files:** public instruction files at fixed commits. A person marks each finding right or wrong.

A finding counts as right when the rule and the lines match a label. For a conflict, both sides have to match.
A rule is on by default for a model only when that model reached 80% precision on the seeded corpus.

<!-- benchmark:start, written by npm run bench:table -->

### Seeded corpus

No results for the current prompt and corpus yet.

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
something does, and 2 for wrong usage, wrong configuration or a provider error. JSON positions count from zero, as editors
do. SARIF positions count from one, as the standard requires.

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

## More

- [Sources](docs/SOURCES.md): where each tool's file conventions come from, and the prior art.
- [Decisions](docs/DECISIONS.md): why things work the way they do.
- For schema-level checks of hooks, MCP and settings files, use
  [agnix](https://github.com/agent-sh/agnix).

## License

[MIT](LICENSE)
