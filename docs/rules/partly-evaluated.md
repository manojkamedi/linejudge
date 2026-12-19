# partly-evaluated

**Problem:** the model could not be shown every file.

Default severity: warning. Part of the model check.

## What it catches

Files that were left out of a model check because the request would have been too large. Only appears with `--semantic`.

## Example

```md
CLAUDE.md with imports that together exceed 100,000 tokens
```

The message names each file that the model did not see.

## Why it matters

A check that silently skips files looks like a clean result.

## Settings

Raise the limit for one request:

```json
{ "semantic": { "maxInputTokens": 200000 } }
```

## How to turn it off

In `linejudge.config.json`:

```json
{ "rules": { "partly-evaluated": "off" } }
```
