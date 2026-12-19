# cross-tool-drift

**Problem:** files for different tools give different answers.

Asks a language model, so it runs only with `--semantic`. It is on by default only for models that reached 80% precision in the [benchmark](../../README.md#benchmark).

## What it catches

Files for different tools in one repository that answer the same question differently, such as the package manager or the test command. A topic that only one file covers is not drift.

## Example

```md
<!-- AGENTS.md -->
Run the tests with `make test`.

<!-- .github/copilot-instructions.md -->
Run the tests with `python -m unittest discover`.
```

Two people with different tools get different behavior in the same repository.

## Why it matters

One shared file avoids this. Claude Code describes [how to share AGENTS.md between tools](https://code.claude.com/docs/en/memory#share-one-file-with-other-coding-tools).

## How to turn it on or off

In `linejudge.config.json`, with "warning", "error" or "info" to turn it on:

```json
{ "rules": { "cross-tool-drift": "warning" } }
```

Use `"off"` to turn it off for every model.
