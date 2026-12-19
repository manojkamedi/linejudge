# blind-reference

**Problem:** a pointer that does not say when to read it.

Asks a language model, so it runs only with `--semantic`. It is experimental and off by default, because the [benchmark](../../README.md#benchmark) has no cases for it yet.

## What it catches

A pointer to another document that says neither what it contains nor when the agent should open it.

## Example

```md
See `docs/internal.md`.
```

Better: "Before you change the billing code, read `docs/internal.md`. It lists the tax rules."

## Why it matters

The name and the idea come from [Configuration Smells in AGENTS.md Files](https://arxiv.org/abs/2606.15828) by dos Santos, Costa, Montandon, Silva and Valente, who found it in 16 of 100 projects.

## How to turn it on or off

In `linejudge.config.json`, with "warning", "error" or "info" to turn it on:

```json
{ "rules": { "blind-reference": "warning" } }
```

Use `"off"` to turn it off for every model.
