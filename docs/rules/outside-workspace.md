# outside-workspace

**Problem:** a reference leaves the workspace.

Default severity: info. Works offline.

## What it catches

Links and imports whose target is outside the folder being checked, and symlinks in the place of an instruction file or of a folder for them, such as `.claude/rules`. The target is never opened, so linejudge cannot say whether it exists. That is also why a missing file behind such a symlink is reported here, and not as a broken reference.

## Example

```md
@~/team/conventions.md
```

The file exists only on machines that happen to have it.

## Why it matters

Importing from the home folder is allowed in some tools, so this is information and not an error. Claude Code asks for approval before it loads such a file. See the [Claude Code documentation](https://code.claude.com/docs/en/memory).

## How to turn it off

In `linejudge.config.json`:

```json
{ "rules": { "outside-workspace": "off" } }
```
