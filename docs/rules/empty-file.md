# empty-file

**Problem:** an instruction file has no content.

Default severity: warning. Works offline.

## What it catches

Files that are blank, and files that have frontmatter but no instructions.

## Example

```text
---
alwaysApply: true
---
```

The rule is always applied, and says nothing.

## Why it matters

An empty file is usually a leftover or a failed edit. Codex [skips empty files](https://learn.chatgpt.com/docs/agent-configuration/agents-md), so the instructions you expect are not there.

## How to turn it off

In `linejudge.config.json`:

```json
{ "rules": { "empty-file": "off" } }
```
