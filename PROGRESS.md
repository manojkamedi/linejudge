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
- Nine model rules and your own rules, all off until the benchmark has measured them.
- Evidence checking, redaction before any request, retries, cancellation, a token budget and a cache.
- Tested with scripted providers, and once by hand against a local HTTP server.

**Milestone 3: benchmark** (12-19-2026)

- 131 labeled cases: 89 with planted problems (at least 21 for each of four rules) and 42 clean ones,
  26 of which look like a problem. Three cases try to give the evaluator orders.
- A scoring harness with 95% intervals, two experiments (one rule at a time, and a second look), a plan
  mode that sends nothing, and a review command for 36 public files.
- Generated: the README table, the run history and the defaults for each model.
- The scoring is tested with a model that knows every label and with one that makes known mistakes.

## Next

**Run the benchmark on real models.** Only you can start these runs, because they cost money.

**Milestone 4: CI and documentation.** The GitHub Action, the CI and release workflows, a page for each
rule and the example repository.

## Known gaps

- No request has been made to a real model. Whether each provider follows the answer format reliably
  is unknown until the benchmark runs.
- Not yet run on Linux or macOS. That comes with the CI workflow in Milestone 4.
- File symlinks are tested with an in-memory file system only. Folder links are tested on disk.
- The seeded cases and their labels were written by a language model. A person should check a sample.
- Findings link to rule pages under `docs/rules/`, which are written in Milestone 4.
- The answer cache is never cleaned up. Delete the folder to empty it.
