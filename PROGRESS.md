# Progress

## Done

**Milestone 1: offline checks and command line** (12-19-2026)

- `linejudge-core`: file discovery, 16 kinds of instruction file, ten offline rules, secret masking
  and configuration.
- `linejudge`: the command line, with terminal, JSON and SARIF 2.1.0 output.
- Run on 75 instruction files in six public repositories: two findings, both in files that one
  repository breaks on purpose for its own tests.

**Milestone 2: model check** (12-19-2026)

- Providers: Anthropic, OpenAI, OpenRouter, Gemini, Ollama and any server with an OpenAI-style API.
- Nine model rules and your own rules. A rule is on by default only for models that passed the benchmark.
- Evidence checking, redaction before any request, retries, cancellation, a token budget and a cache.
- Tested with scripted providers, and once by hand against a local HTTP server.

**Milestone 3: benchmark** (12-19-2026)

- 131 labeled cases: 89 with planted problems (at least 21 for each of four rules) and 42 clean ones,
  26 of which look like a problem. Three cases try to give the evaluator orders.
- A scoring harness with 95% intervals, two experiments (one rule at a time, and a second look), a plan
  mode that sends nothing, and a review command for 36 public files.
- Generated: the README table, the run history and the defaults for each model.
- The scoring is tested with a model that knows every label and with one that makes known mistakes.

**Milestone 4: CI and documentation** (12-19-2026)

- The GitHub Action, a CI workflow for Linux, Windows and macOS, and the npm half of the release workflow.
- The README, a page for each rule, the example repository, and guides for contributing, security and releases.
- Tests that keep the README example, the rule pages, the links, the pinned actions and the versions right.

**Milestone 5: VS Code extension** (12-19-2026)

- Findings in the Problems panel while you type, quick fixes, and the model check with consent, progress
  and cancelling. Keys are kept in the editor's secret storage.
- One package for both registries, and the rest of the release workflow.

**First measurements** (12-19-2026)

- claude-haiku-5-5 and claude-sonnet-5-5 answered all 131 seeded cases through the Anthropic API, each with 231
  requests in about a minute, for $0.05 and $0.93. Both found every planted problem. The four measured rules are
  on by default for both models.
- Haiku was wrong twice: it called two instructions vague that are not. Sonnet made no mistake. The corpus is too
  easy to tell such models apart.
- A second Claude model checked all 92 labels without knowing the answers. It confirmed every label and agreed
  that both findings are wrong, so no label was disputed.

**The extension, used like a person would** (12-19-2026)

- The packaged extension passed 74 checks in VS Code 1.128 and again in 1.151: typing and undo, quick fixes, the
  model check with a server on the same PC, API keys, an untrusted folder, both themes and a narrow window.
- Fixed on the way: "asking ..." was shown before the user had agreed, a long suggestion was cut without a sign, a
  damaged configuration was marked at line 1 instead of where it breaks, a missing key was called a rejected one,
  and one service had two names.

**README and reference** (12-19-2026)

- The README starts with the example and the use, and shows a real picture of the extension. The benchmark is
  written in plain words there, and [every number](bench/RESULTS.md) stays in the history.
- The details are in [a reference page](docs/REFERENCE.md). Tests keep it complete and check every link to a section.

**Review before the first release** (12-19-2026)

- Four fresh reviewers looked at the engine, the extension with the benchmark, the security and the documentation. Their
  points were reproduced one by one. [Decisions](docs/DECISIONS.md#review-before-the-first-release) has what follows
  from them.
- Security: odd names cannot lead out of the checked folder any more, the small hostile files that were found no longer
  hang the tool, and the action runs no code from the checkout.
- Correctness: fewer false alarms for Claude Code, VS Code, Codex and Devin Desktop files, and a file that could not be
  checked no longer looks clean.
- Extension: findings disappear with their problem in every case that was found, and a running model check is not dropped
  without a word.
- Proof that nothing else moved: all 462 stored benchmark answers give the same scores with the new code. On 1,512
  instruction files from ten public repositories the findings are the same, except that 38 now mark the target of a link
  and not its label.

**Second review** (12-20-2026)

- A second fresh review of these fixes found eight more points. All are closed, each with a test that failed first:
  - Security: private keys are found in linear time and in every layout that was named, two more slow patterns are refused,
    and a file that could not be checked fails the run also when another file imports it.
  - Model check: files that the user names are sent whatever their ending, and `AGENTS.md` is compared with the files of
    other tools also beside an `AGENTS.override.md`.
  - Positions and the editor: a link is marked at its target even when its title repeats it, and findings in files that
    are not open disappear with their problem.
- A fresh reviewer then looked at these changes. What it found was reproduced and fixed too: the limits for patterns were
  not enough, so the tool now matches them itself. Private keys were looked for again by how random they are, which
  found every key in 90,500 generated texts. Files that usually hold secrets are not sent, and the tool says so.
- The number of tokens announced before a model check is realistic now: 350,792 for a benchmark run in which Claude
  counted 351,124.
- All 462 stored benchmark answers still give the same scores, and 31 groups of real files the same findings.

**Before the first npm release** (12-20-2026)

- A missing file that a `.gitignore` covers is information now, and what lies behind a symlink to the outside is never
  called broken. [Decisions](docs/DECISIONS.md#before-the-first-npm-release) has the reasons.
- On fresh copies of vercel/ai, tldraw/tldraw and withastro/astro, the one `broken-reference` error left is a real one.
- The npm job of the release workflow waits for an approval in the environment `npm`, see
  [Releasing](docs/RELEASING.md).

**Commands that do not exist** (12-20-2026)

- `missing-script` compares `npm run` and `pnpm run` commands with `package.json`. It has been tried on the
  instruction files of five repositories without a false alarm. None of them had a real mistake of this kind, so
  how often it helps is not known yet.

**Private keys without their last line** (12-21-2026)

- A test with random keys failed by chance. It led to two gaps, both only when the END line is missing: about 1 in 170
  RSA keys was not found, and in code that joins lines with `+` only the first row was replaced. Both are closed, each
  with a test that failed first. 12,312 other files give the same findings as before.

**Version 0.1.0** (12-23-2026)

- The repository is public. `linejudge-core` and `linejudge` 0.1.0 are on npm. They were published by hand, and both
  are byte-identical to a build from the tagged commit.
- The release workflow ran for the tag `v0.1.0`. It left npm alone, because the version was already there, and created
  the GitHub release with the extension.
- In a fresh clone, `npx linejudge@latest` in `examples/flawed` prints what the README shows, and the action's script
  installs the published package and writes its report.
- The extension is in the VS Code Marketplace as `manojkamedi.linejudge` (12-24-2026). It is the file from the GitHub
  release, uploaded by hand.

**After version 0.1.0** (since 12-24-2026)

- The extension carries the licenses of the 28 packages that its bundle is built from. The build writes them, and tests
  check that they are complete and in the package. Version 0.1.0 does not have them yet: they come with the next release.
- A release needs an entry in the changelog of the extension now. [Releasing](docs/RELEASING.md#every-release) has the
  step, and a test checks it.
- The VS Code Marketplace trusts the release workflow, and the variable `PUBLISH_EXTENSION` is on (12-24-2026). The next
  release is the first to use them.
- Questions on the Marketplace listing lead to the issues on GitHub, instead of a Q & A tab of the Marketplace. This comes
  with the next release (12-28-2026).
- Version 0.1.0 is on Open VSX, uploaded by hand. It became visible when the
  [claim of the namespace](https://github.com/EclipseFdn/open-vsx.org/issues/17930) was granted (12-26-2026).
- Open VSX trusts the release workflow, and the variable `PUBLISH_OPEN_VSX` is on (12-27-2026). The next release is the
  first to use them.
- Dependabot looks for newer npm packages and actions every week (12-26-2026).
- A test of the benchmark's stop after five failures in a row failed once on macOS by chance. Its busy service now lasts
  long enough for any order of answers (12-28-2026).

**Version 0.1.1** (12-31-2026)

- The release workflow published everything by itself for the tag `v0.1.1`: `linejudge-core` and `linejudge` to npm
  with provenance, the extension to the VS Code Marketplace and Open VSX, and the GitHub release with the extension.
  The npm job waited for the approval in the environment `npm`.
- Outside the repository, `npx linejudge@0.1.1 --version` prints `0.1.1`. Both npm packages differ from 0.1.0 only in
  the version number. The extension now carries the licenses of its bundled packages, and questions on its Marketplace
  listing lead to the issues on GitHub.
- npm trusts the release workflow for both packages, and publishing with tokens is forbidden for both.
- `npm install` for a release needs npm 11, and a release goes through a pull request.
  [Releasing](docs/RELEASING.md#every-release) has both.

**After version 0.1.1** (since 12-31-2026)

- New issues are offered three forms: a wrong or missing finding, something that does not work, or an idea. A blank
  issue stays possible. Security problems are sent to a private report. Pull requests start from a short checklist.
  Nobody has seen the forms on GitHub yet: they show up only once they are on `main`.

## Next

- A person still has to mark 25 findings on real files. The files for that are not in this repository.
- Publish the action in the GitHub Marketplace as "Linejudge check". [Releasing](docs/RELEASING.md#later) says why it
  has that name.

## Known gaps

- Only two models are measured, both through the Anthropic API. OpenAI, OpenRouter, Gemini and Ollama have not been tried
  with a real model.
- The CI workflow passes on Linux, Windows and macOS, and tests the extension in VS Code 1.128 and the newest
  version. The release workflow has published one version, 0.1.1, to npm, the VS Code Marketplace and Open VSX.
- File symlinks are tested with an in-memory file system only. Folder links are tested on disk. The action was tested
  with stand-in registries, and its script once with the published version. It has not been tried in a workflow of
  another repository yet.
- In a folder without instruction files, the extension does not start by itself for a new `.cursorrules` or
  `.windsurfrules`. It starts for every other kind.
- Ollama may cut a long prompt without saying so when its context is small. Nobody has tried that yet.
- The seeded cases and their labels were written by a Claude model, and checked by a Claude model. The planted
  problems are easy to spot, so expect lower numbers on real files. A person should check a sample.
- The model check in the editor is tested with a stand-in server. Nobody has tried it with Copilot or in Cursor yet.
- The answer cache is never cleaned up. Delete the folder to empty it.
