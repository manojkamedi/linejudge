# oversized

**Problem:** a file is larger than its tool recommends.

Default severity: warning. Works offline.

## What it catches

Files above a size that the tool itself documents. Other files have no limit unless you set one.

| File         | Limit     | Source                                                                |
| ------------ | --------- | --------------------------------------------------------------------- |
| CLAUDE.md    | 200 lines | [Claude Code](https://code.claude.com/docs/en/memory)                 |
| Cursor rules | 500 lines | [Cursor](https://cursor.com/docs/rules)                               |
| SKILL.md     | 500 lines | [Agent Skills](https://agentskills.io/specification)                  |
| AGENTS.md    | 32 KiB    | [Codex](https://learn.chatgpt.com/docs/agent-configuration/agents-md) |

## Example

```md
A CLAUDE.md with 340 lines
```

It uses up context in every session, and instructions are followed less reliably.

## Why it matters

Codex stops adding project instructions at 32 KiB in total, so a larger AGENTS.md is certain to be cut.

## Settings

Set your own limits by kind of file. They replace the built-in ones:

```json
{ "limits": { "claude-memory": { "maxLines": 300, "maxTokens": 4000 } } }
```

Tokens are estimated: one for every four ASCII characters and one for any other character.

## How to turn it off

In `linejudge.config.json`:

```json
{ "rules": { "oversized": "off" } }
```
