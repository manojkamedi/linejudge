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
- 210 tests in total. The model check is tested with scripted providers, and once by hand against a
  local HTTP server.

## Next

**Milestone 3: benchmark.** The labeled corpus, the scoring harness, the review command for real
files and the generated results table.

## Known gaps

- No request has been made to a real model. Whether each provider follows the answer format reliably
  is unknown until the benchmark runs.
- Not yet run on Linux or macOS. That comes with the CI workflow in Milestone 4.
- File symlinks are tested with an in-memory file system only. Folder links are tested on disk.
- Findings link to rule pages under `docs/rules/`, which are written in Milestone 4.
- The answer cache is never cleaned up. Delete the folder to empty it.
