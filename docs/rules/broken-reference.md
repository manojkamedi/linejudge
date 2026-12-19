# broken-reference

**Problem:** a link or import points to a file that does not exist.

Default severity: error. Works offline.

## What it catches

Relative Markdown links, and `@path` imports in tools that support them (Claude Code and Gemini CLI). Links are resolved from the folder of the file that contains them.

Not reported: code spans and code blocks, web addresses, links that start with `/`, e-mail addresses, people, decorators, and npm names such as `@types/node`.

## Example

```md
Read the [style guide](docs/style.md) first.

@docs/setup.md
```

Both files are missing, so the agent works without them and nobody notices.

## Why it matters

Claude Code loads imported files together with the file that names them. See the [Claude Code documentation](https://code.claude.com/docs/en/memory).

## How to turn it off

In `linejudge.config.json`:

```json
{ "rules": { "broken-reference": "off" } }
```
