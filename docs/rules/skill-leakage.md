# skill-leakage

**Problem:** a long procedure in a file that is always loaded.

Asks a language model, so it runs only with `--semantic`. It is experimental and off by default, because the [benchmark](../../README.md#benchmark) has no cases for it yet.

## What it catches

A detailed step-by-step procedure for one occasional task, such as a release, in a file that is loaded for every task.

## Example

```md
## Release

1. Update the version in four files.
2. ...
3. Announce the release.
```

Every session pays for it. A separate skill or document is read only when it is needed.

## Why it matters

The name and the idea come from [Configuration Smells in AGENTS.md Files](https://arxiv.org/abs/2606.15828) by dos Santos, Costa, Montandon, Silva and Valente, who found it in 35 of 100 projects.

## How to turn it on or off

In `linejudge.config.json`, with "warning", "error" or "info" to turn it on:

```json
{ "rules": { "skill-leakage": "warning" } }
```

Use `"off"` to turn it off for every model.
