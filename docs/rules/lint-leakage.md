# lint-leakage

**Problem:** style rules that a linter should enforce.

Asks a language model, so it runs only with `--semantic`. It is experimental and off by default, because the [benchmark](../../README.md#benchmark) has no cases for it yet.

## What it catches

Code style rules that a formatter or linter can enforce by itself, written out for the agent to follow by hand.

## Example

```md
Indent with two spaces, use single quotes and sort the imports.
```

A formatter does this reliably and without using any context.

## Why it matters

The name and the idea come from [Configuration Smells in AGENTS.md Files](https://arxiv.org/abs/2606.15828) by dos Santos, Costa, Montandon, Silva and Valente, who found it in 62 of 100 projects.

## How to turn it on or off

In `linejudge.config.json`, with "warning", "error" or "info" to turn it on:

```json
{ "rules": { "lint-leakage": "warning" } }
```

Use `"off"` to turn it off for every model.
