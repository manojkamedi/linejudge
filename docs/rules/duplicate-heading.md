# duplicate-heading

**Problem:** two sibling sections have the same heading.

Default severity: warning. Works offline.

## What it catches

A heading that appears twice at the same level under the same parent. The same heading under two different parents is fine.

## Example

```md
## Testing

Run `npm test`.

## Testing

Run `npm run e2e`.
```

Someone who updates one section easily misses the other.

## Why it matters

Split sections are where contradictions start, and Claude Code says it [may pick one of two contradicting instructions arbitrarily](https://code.claude.com/docs/en/memory).

## How to turn it off

In `linejudge.config.json`:

```json
{ "rules": { "duplicate-heading": "off" } }
```
