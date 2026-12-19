# import-depth

**Problem:** an import is nested deeper than the tool follows.

Default severity: warning. Works offline.

## What it catches

An import that the tool no longer loads, because it is too many steps away from the main file. The limit is four steps for Claude Code and five for Gemini CLI.

## Example

```md
CLAUDE.md -> a.md -> b.md -> c.md -> d.md -> e.md
```

`e.md` is five steps away, so Claude Code does not load it.

## Why it matters

The limits are in the [Claude Code documentation](https://code.claude.com/docs/en/memory) and in the [Gemini CLI documentation](https://github.com/google-gemini/gemini-cli/blob/main/docs/reference/memport.md).

## How to turn it off

In `linejudge.config.json`:

```json
{ "rules": { "import-depth": "off" } }
```
