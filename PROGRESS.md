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

**Commands that do not exist** (12-20-2026)

- `missing-script` compares `npm run` and `pnpm run` commands with `package.json`. It has been tried on the
  instruction files of five repositories without a false alarm. None of them had a real mistake of this kind, so
  how often it helps is not known yet.

## Next

- Finish the review before the release.
- Publish: npm, the extension, then the action in the GitHub Marketplace.

## Known gaps

- Only two models are measured, both through the Anthropic API. OpenAI, OpenRouter, Gemini and Ollama have not been tried
  with a real model.
- The CI workflow passes on Linux, Windows and macOS, and tests the extension in VS Code 1.128 and the newest
  version. The release workflow has not run yet.
- File symlinks are tested with an in-memory file system only. Folder links are tested on disk.
- The seeded cases and their labels were written by a Claude model, and checked by a Claude model. The planted
  problems are easy to spot, so expect lower numbers on real files. A person should check a sample.
- The model check in the editor is tested with a stand-in server. Nobody has tried it with Copilot or in Cursor yet.
- The answer cache is never cleaned up. Delete the folder to empty it.
