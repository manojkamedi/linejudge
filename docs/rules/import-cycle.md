# import-cycle

**Problem:** files import each other in a loop.

Default severity: warning. Works offline.

## What it catches

A chain of imports that leads back to a file that is already being loaded. Each loop is reported once.

## Example

```md
<!-- CLAUDE.md -->
@docs/setup.md

<!-- docs/setup.md -->
@../CLAUDE.md
```

The tool has to cut the loop somewhere, and the file does not show where.

## Why it matters

Gemini CLI documents that it detects and stops circular imports. See its [import documentation](https://github.com/google-gemini/gemini-cli/blob/main/docs/reference/memport.md).

## How to turn it off

In `linejudge.config.json`:

```json
{ "rules": { "import-cycle": "off" } }
```
