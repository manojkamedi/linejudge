# persona-inconsistency

**Problem:** conflicting role or tone instructions.

Asks a language model, so it runs only with `--semantic`. It is experimental and off by default, because the [benchmark](../../README.md#benchmark) has no cases for it yet.

## What it catches

Two instructions about the agent's role, tone or way of answering that cannot both hold.

## Example

```md
Answer in one sentence.

Explain every step in detail, like a teacher.
```

The answers switch between both styles.

## Why it matters

It is a special case of a contradiction, which Claude Code [may resolve arbitrarily](https://code.claude.com/docs/en/memory).

## How to turn it on or off

In `linejudge.config.json`, with "warning", "error" or "info" to turn it on:

```json
{ "rules": { "persona-inconsistency": "warning" } }
```

Use `"off"` to turn it off for every model.
