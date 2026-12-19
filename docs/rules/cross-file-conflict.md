# cross-file-conflict

**Problem:** two files that load together contradict each other.

Asks a language model, so it runs only with `--semantic`. It is on by default only for models that reached 80% precision in the [benchmark](../../README.md#benchmark).

## What it catches

The same as [contradiction](contradiction.md), across a file, its imports and the files in parent folders that the same tool loads with it.

## Example

```md
<!-- CLAUDE.md -->
Install packages with pnpm only.

<!-- CLAUDE.local.md -->
Always install packages with `npm install`.
```

Each file looks fine on its own.

## Why it matters

Claude Code recommends [checking nested files and rules for conflicts](https://code.claude.com/docs/en/memory) regularly.

## How to turn it on or off

In `linejudge.config.json`, with "warning", "error" or "info" to turn it on:

```json
{ "rules": { "cross-file-conflict": "warning" } }
```

Use `"off"` to turn it off for every model.
