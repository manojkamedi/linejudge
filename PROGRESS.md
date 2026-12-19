# Progress

## Done

**Milestone 1: offline checks and command line** (12-19-2026)

- `linejudge-core`: file discovery, 16 kinds of instruction file, nine offline rules, secret masking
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

## Next

A second fresh review looked at these fixes. Its points have to be closed before anything is published, each with a test
that fails first:

1. `secrets.ts`: `-----BEGIN PRIVATE KEY-----` followed by `Version:` 40 times, or by thousands of blank lines, hangs the
   tool. Find the key without one large regular expression, in linear time.
2. `secrets.ts`: real private keys in some layouts are no longer found and would reach the model: in comments (`#`, `//`,
   `*`), in lists, with line numbers, joined with `+`, as Python bytes, with `\` at the end of a line, in JSON inside
   JSON, with `<br>` or backticks, or with words after the first line.
3. `engine.ts`: when CLAUDE.md imports an AGENTS.md that cannot be checked, the run still ends with 0. The entry with
   `kind` has to win.
4. `engine.ts`, `plan.ts`: files that the user names, such as `prompts/a.yaml`, are silently not sent. Only a link to a
   file with another name, such as `.env`, should be left out.
5. `config.ts`: `{a,aa}+b` and a row of `[a]+` get around the limits for patterns. Refuse `+` after `]` and `}`.
6. `offline-check.ts`, `findings.ts`: after a check of all files, a finding stays when another program fixes a file that
   is not open, when a `customGlobs` entry is removed, or when a file can no longer be checked.
7. `plan.ts`: AGENTS.override.md replaces AGENTS.md only for Codex. Compare AGENTS.md with the files of other tools.
8. `file-rules.ts`: a link whose title repeats the target is marked inside the title.

Decided, not done yet: the number of tokens announced before a model check is too low. Use 529 for each request plus
1.58 times the simple estimate, which is within 2% of what Claude counted in the benchmark.

Working files of the maintainer are in the branch `private-notes`: the notes for the next session, the 25 findings on
real files that a person still has to mark, and the stored answers of the models. Its README says how to restore them.
**Delete that branch before the repository becomes public again**, and keep the files somewhere else.

Then:

- Make the repository public. The GitHub Marketplace, the help links and the picture of the extension need that.
- Publish: npm, the extension, then the action in the GitHub Marketplace.

## Known gaps

- Only two models are measured, both through the Anthropic API. OpenAI, OpenRouter, Gemini and Ollama have not been tried
  with a real model.
- The CI workflow passes on Linux, Windows and macOS, and tests the extension in VS Code 1.128 and the newest
  version. The release workflow has not run yet.
- File symlinks are tested with an in-memory file system only. Folder links are tested on disk. The action was tested
  with stand-in registries, and not yet as a published version.
- In a folder without instruction files, the extension does not start by itself for a new `.cursorrules` or
  `.windsurfrules`. It starts for every other kind.
- Ollama may cut a long prompt without saying so when its context is small. Nobody has tried that yet.
- The seeded cases and their labels were written by a Claude model, and checked by a Claude model. The planted
  problems are easy to spot, so expect lower numbers on real files. A person should check a sample.
- The model check in the editor is tested with a stand-in server. Nobody has tried it with Copilot or in Cursor yet.
- The answer cache is never cleaned up. Delete the folder to empty it.
