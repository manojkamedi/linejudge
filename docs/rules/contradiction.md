# contradiction

**Problem:** two instructions in one file cannot both be followed.

Asks a language model, so it runs only with `--semantic`. It is on by default only for models that reached 80% precision in the [benchmark](../../README.md#benchmark).

## What it catches

Two instructions in the same file that an agent cannot both follow in the same situation.

## Example

```md
- Use npm for every package operation.

1. Run `yarn install` after every pull.
```

The agent has to pick one, and may pick differently each time.

## Why it matters

Claude Code [may pick one arbitrarily](https://code.claude.com/docs/en/memory). In [Configuration Smells in AGENTS.md Files](https://arxiv.org/abs/2606.15828) by dos Santos, Costa, Montandon, Silva and Valente, 57% of the conflicts that a model reported were confirmed by hand, which is why this rule is measured before it is switched on.

## How to turn it on or off

In `linejudge.config.json`, with "warning", "error" or "info" to turn it on:

```json
{ "rules": { "contradiction": "warning" } }
```

Use `"off"` to turn it off for every model.
