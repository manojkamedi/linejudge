# ambiguity

**Problem:** wording that an agent cannot act on or check.

Asks a language model, so it runs only with `--semantic`. It is on by default only for models that reached 80% precision in the [benchmark](../../README.md#benchmark).

## What it catches

Instructions so vague that nobody could tell whether they were followed. Every finding comes with a concrete replacement. Vague words followed by a number, a command or an example are fine.

## Example

```md
Handle errors appropriately.
```

Better: "Return errors as `{ code, message }` and log them with `logger.error`."

## Why it matters

Claude Code recommends [instructions concrete enough to verify](https://code.claude.com/docs/en/memory).

## How to turn it on or off

In `linejudge.config.json`, with "warning", "error" or "info" to turn it on:

```json
{ "rules": { "ambiguity": "warning" } }
```

Use `"off"` to turn it off for every model.
