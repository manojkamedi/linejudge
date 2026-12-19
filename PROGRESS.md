# Progress

## Done

**Milestone 1: offline checks and command line** (12-19-2026)

- `linejudge-core`: file discovery, 16 kinds of instruction file, nine offline rules, secret masking
  and configuration.
- `linejudge`: the command line, with terminal, JSON and SARIF 2.1.0 output.
- 129 tests. Type-check, lint and build pass on Windows 11 with Node 24.
- Both packages were packed, installed into an empty folder and run in all three formats.
- Run on 75 instruction files in six public repositories: two findings, both in files that one
  repository breaks on purpose for its own tests.

## Next

**Milestone 2: model-based checks.** Providers, evidence checking, redaction before any request,
and the result cache, all tested with scripted providers and no paid calls.

## Known gaps

- Not yet run on Linux or macOS. That comes with the CI workflow in Milestone 4.
- File symlinks are tested with an in-memory file system only. Folder links are tested on disk.
- Findings link to rule pages under `docs/rules/`, which are written in Milestone 4.
- The `semantic` and `customDiagnostics` settings are rejected until Milestone 2.
