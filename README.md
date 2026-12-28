# linejudge

**Finds broken links, ignored settings and contradictions in your CLAUDE.md, AGENTS.md and Cursor rules, each at its
exact line.**

- **Offline checks** compare the files with your project: links and imports that lead nowhere, commands whose script
  does not exist, settings that the agent cannot read, leaked credentials and more. They need no account, never change
  a file and send nothing anywhere.
- **Model checks** are optional. They ask a language model about problems that fixed rules cannot see, such as two
  instructions that contradict each other. Such checks are easy to write and hard to trust. So each one is on by
  default only after it has passed a [public benchmark](#benchmark), and the results are published, good or bad.

## Quickstart

You need Node 22.14 or later.

**1. Get the example.** It [has mistakes on purpose](examples/README.md):

```sh
git clone https://github.com/manojkamedi/linejudge.git
cd linejudge/examples/flawed
```

**2. See what it finds.** If Windows PowerShell blocks `npx`, write `npx.cmd`. Keep the `@latest` here: this repository
holds the source of linejudge, and without `@latest` npx would pick that unbuilt source and fail.

```sh
npx linejudge@latest
```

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

**3. Check your own project.** Run `npx linejudge` in its folder. It exits with 1 when it finds an error, so it also
works as a build step. In a repository that you do not trust, run `npm install --global linejudge` in another folder
first, and then `linejudge`. [Security](SECURITY.md#checking-a-repository-that-you-do-not-trust) explains why.

**4. Optional: ask a model about the meaning.** In the same example, `CLAUDE.md` demands npm and an imported file uses
yarn. No fixed rule sees that. With your own key in `ANTHROPIC_API_KEY`, add
`--semantic --provider anthropic --model claude-haiku-5-5`. This sends your instruction files to the service you name.
[What is sent where](#what-is-sent-where) has the details.

## Why this one?

- **You want the most rules:** use [agnix](https://github.com/agent-sh/agnix). It has hundreds, and it covers hooks, MCP
  and settings files, which linejudge does not check.
- **You want to know whether instructions contradict each other, and how far to trust the answer:** use linejudge. Its
  model checks have to quote your file, and their hits, misses and false alarms are [published](#benchmark). The
  benchmark is synthetic, so expect lower numbers on real files.
- **You already ask an agent to review the file:** that works once. linejudge gives the same report format every time,
  exact lines, an exit code and SARIF for code scanning.

The [related projects](#related-projects) are worth a look too.

## In VS Code

![The extension in VS Code: mistakes in CLAUDE.md are underlined, a message explains one of them, and the Problems panel lists all five.](docs/images/vscode.png)

The extension shows the same findings while you type. Quick fixes apply a suggested text or turn a rule off. Install
[Linejudge](https://marketplace.visualstudio.com/items?itemName=manojkamedi.linejudge) from the Extensions view, or run:

```sh
code --install-extension manojkamedi.linejudge
```

It needs VS Code 1.128 or later. Cursor and Devin Desktop are based on VS Code and take their extensions from
[Open VSX](https://open-vsx.org/extension/manojkamedi/linejudge), where Linejudge is too. They should run it, but nobody
has tried that yet. Every [release](https://github.com/manojkamedi/linejudge/releases/latest) also has the file
`linejudge.vsix`, for **Extensions: Install from VSIX** in the Command Palette.

For model checks it uses the language models of your editor or a service with your own API key. It asks before it
sends anything to a service for the first time, and always before it sends all files. See
[its README](packages/vscode/README.md).

## On the command line

```text
linejudge [paths] [--format pretty|json|sarif] [--fail-on error|warning|info]
          [--semantic] [--provider <name>] [--model <name>] [--no-cache]
```

linejudge never changes a file. It exits with 1 when a problem reaches the `--fail-on` level, so it can stop a build.
The [reference](docs/REFERENCE.md#command-line) explains every option, the outputs and the exit codes.

## In GitHub Actions

Two steps are enough. The run fails when linejudge finds an error:

```yaml
- uses: actions/checkout@v7
- uses: manojkamedi/linejudge@v0.1.1
```

The reference has [a complete workflow](docs/REFERENCE.md#github-action) that shows the problems in GitHub's code
scanning, and explains model checks in a workflow.

## What it checks

Instructions for Claude Code, AGENTS.md, GEMINI.md, SKILL.md, Cursor rules, Devin Desktop and Windsurf rules, and
Copilot instructions, prompts and agents. The reference has [the full list](docs/REFERENCE.md#files).

### Offline

| Rule | Finds | Level |
| --- | --- | --- |
| [`broken-reference`](docs/rules/broken-reference.md) | A link or import to a file that does not exist. One that Git ignores is only info. | error |
| [`invalid-frontmatter`](docs/rules/invalid-frontmatter.md) | Settings at the top of a file that the tool cannot use | error |
| [`secret-detected`](docs/rules/secret-detected.md) | What looks like a live credential. The value is never printed. | error |
| [`missing-script`](docs/rules/missing-script.md) | An `npm run` or `pnpm run` command whose script is not in `package.json` | warning |
| [`import-cycle`](docs/rules/import-cycle.md) | Files that import each other in a loop | warning |
| [`import-depth`](docs/rules/import-depth.md) | An import nested deeper than the tool follows | warning |
| [`oversized`](docs/rules/oversized.md) | A file above the size its tool recommends | warning |
| [`empty-file`](docs/rules/empty-file.md) | A file with no instructions | warning |
| [`duplicate-heading`](docs/rules/duplicate-heading.md) | Two sections side by side with the same heading | warning |
| [`outside-workspace`](docs/rules/outside-workspace.md) | A reference that leaves the project. The target is never opened. | info |

### With a language model

These run only when you ask for them, for example like this, with your key in `ANTHROPIC_API_KEY`:

```sh
linejudge --semantic --provider anthropic --model claude-haiku-5-5
```

| Rule | Finds |
| --- | --- |
| [`contradiction`](docs/rules/contradiction.md) | Two instructions in one file that cannot both be followed |
| [`cross-file-conflict`](docs/rules/cross-file-conflict.md) | The same, across a file and everything that loads with it |
| [`cross-tool-drift`](docs/rules/cross-tool-drift.md) | Files for different tools that answer one question differently |
| [`ambiguity`](docs/rules/ambiguity.md) | Wording an agent cannot act on or check |

These four are on by default, but only for a model whose reports were right at least 80% of the time in the benchmark.
Five more have no benchmark cases yet and are off until you switch them on: [`cognitive-load`](docs/rules/cognitive-load.md),
[`persona-inconsistency`](docs/rules/persona-inconsistency.md), [`lint-leakage`](docs/rules/lint-leakage.md),
[`skill-leakage`](docs/rules/skill-leakage.md) and [`blind-reference`](docs/rules/blind-reference.md). You can also
describe [your own rules](docs/REFERENCE.md#your-own-rules) in plain words.

Every report has to quote the file. When the quote is not there, the model probably made it up, so the report is
marked as unverified and never fails a run. When a request would be too large,
[`partly-evaluated`](docs/rules/partly-evaluated.md) names the files that were left out.

<a id="benchmark"></a>

## How often is the model right?

The benchmark has 131 small projects that were written for it. 89 of them contain planted problems. The other 42 are
clean, and 26 of those look as if they had a problem. A report counts as right only when both its rule and its lines
match a planted problem.

**Read the numbers with care:**

- The planted problems are easy to spot, so expect lower numbers on real files.
- A Claude model wrote the projects. Another Claude model confirmed every planted problem without knowing the answers,
  but no person has checked them yet.
- There are only 21 to 26 planted problems for each rule, so the true rate can be lower than the score.

<!-- benchmark:start, written by npm run bench:table -->

### Cases with planted problems

- **anthropic/claude-haiku-5-5** found 92 of 92 planted problems, and 92 of its 94 reports were right (12-19-2026, 131 cases).
- **anthropic/claude-sonnet-5-5** found 92 of 92 planted problems, and 92 of its 92 reports were right (12-19-2026, 131 cases).

| Model | Check | Reports that were right | Planted problems found |
| --- | --- | --- | --- |
| anthropic/claude-haiku-5-5 | `contradiction` | 26 of 26 (87-100%) | 26 of 26 (87-100%) |
| anthropic/claude-haiku-5-5 | `cross-file-conflict` | 21 of 21 (85-100%) | 21 of 21 (85-100%) |
| anthropic/claude-haiku-5-5 | `cross-tool-drift` | 22 of 22 (85-100%) | 22 of 22 (85-100%) |
| anthropic/claude-haiku-5-5 | `ambiguity` | 23 of 25 (75-98%) | 23 of 23 (86-100%) |
| anthropic/claude-sonnet-5-5 | `contradiction` | 26 of 26 (87-100%) | 26 of 26 (87-100%) |
| anthropic/claude-sonnet-5-5 | `cross-file-conflict` | 21 of 21 (85-100%) | 21 of 21 (85-100%) |
| anthropic/claude-sonnet-5-5 | `cross-tool-drift` | 22 of 22 (85-100%) | 22 of 22 (85-100%) |
| anthropic/claude-sonnet-5-5 | `ambiguity` | 23 of 23 (86-100%) | 23 of 23 (86-100%) |

In brackets: where the true rate probably lies (95% interval). Reports that the tool itself marks as unverified are not counted. The [full history](bench/RESULTS.md) has every number.

### Real files, marked by a person

No results for the current prompt yet.

<!-- benchmark:end -->

You can [measure a model yourself](bench/README.md).

## What is sent where

Nothing is sent until you start a model check, with `--semantic` on the command line or with a command in the editor.
Then the text of your instruction files, the files they import and their paths go to one service. Credentials that
linejudge recognizes are replaced first. Answers are kept on your computer, so an unchanged file is not sent twice.
There is no telemetry.

- **The editor** asks you first. Only your own settings decide which service it uses.
- **The command line** names the service and the number of files, and sends them without asking. When you do not name a
  service with `--provider`, the configuration file of the checked project chooses one of the known services. So name it
  yourself when the project is not yours.

Addresses and keys never come from the checked project, so it cannot redirect them. The reference lists
[every service, its address and its key](docs/REFERENCE.md#model-services).

## Configuration

Optional. Put `linejudge.config.json` in the folder you run from, for example:

```json
{
  "ignore": ["vendor/**"],
  "rules": { "duplicate-heading": "off", "contradiction": "warning" },
  "semantic": { "provider": "anthropic", "model": "claude-haiku-5-5" }
}
```

The [reference](docs/REFERENCE.md#configuration) lists every setting.

## Limits

- The offline rules check form, not meaning.
- `missing-script` skips projects with several packages, and does not check `yarn run` or `bun run`.
- A model can be wrong in both directions. Treat its findings as hints to look at, not as facts.
- Only Claude has answered real requests so far. The other services and the models of the editor are tested with
  prepared answers.
- Token counts are estimates.
- Text in a file can try to influence the model. Three benchmark cases test this, which is no guarantee.
- linejudge reads files. It does not run an agent to see whether it follows them.

## Related projects

linejudge builds on ideas from others. Their names link to their work:

- [agnix](https://github.com/agent-sh/agnix) has hundreds of static rules and editor plugins. Use it for
  schema-level checks of hooks, MCP and settings files.
- [ctxlint](https://github.com/ctxlint/Ctxlint) and [agents-md-doctor](https://github.com/ItsHege/agents-md-doctor)
  measured their static rules on real repositories.
- [Claude_Linter](https://github.com/Santhosraj/Claude_Linter) tests its offline rules against the real
  Claude Code program, and has an optional model check.
- [Chat Customizations Evaluations](https://github.com/microsoft/vscode-chat-customizations-evaluation) by
  Microsoft runs model checks in VS Code with Copilot.
- [Configuration Smells in AGENTS.md Files](https://arxiv.org/abs/2606.15828) by dos Santos, Costa,
  Montandon, Silva and Valente describes four of the model rules, and published the precision of its own
  detectors.

On 12-19-2026 we found no other tool that publishes how often its model-based checks are right and how many problems
they miss. If you know one, please open an issue. Details are in [the sources](docs/SOURCES.md#prior-art).

## More

- [Contributing](CONTRIBUTING.md), including how to add a rule or a benchmark case
- [Security](SECURITY.md)
- [Decisions](docs/DECISIONS.md) and [sources](docs/SOURCES.md)

## License

[MIT](LICENSE)
