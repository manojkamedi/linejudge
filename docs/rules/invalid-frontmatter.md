# invalid-frontmatter

**Problem:** frontmatter that the tool cannot use.

Default severity: error. Works offline.

## What it catches

YAML that cannot be read, a block that is never closed, a required field that is missing, and a value of the wrong type. Fields that linejudge does not know are not reported, because tools add new ones often.

## Example

```md
---

description: API conventions
alwaysApply: sometimes
---
```

`alwaysApply` must be true or false.

## Why it matters

Claude Code ignores frontmatter that is not valid YAML and then loads the rule for every file. See the [rule frontmatter reference](https://code.claude.com/docs/en/memory#rule-frontmatter-reference).

## How to turn it off

In `linejudge.config.json`:

```json
{ "rules": { "invalid-frontmatter": "off" } }
```
