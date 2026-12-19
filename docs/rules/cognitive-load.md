# cognitive-load

**Problem:** nested conditions or long chains of exceptions.

Asks a language model, so it runs only with `--semantic`. It is experimental and off by default, because the [benchmark](../../README.md#benchmark) has no cases for it yet.

## What it catches

A single instruction with three or more nested conditions, or with exceptions to exceptions, so that the outcome for a given case is hard to work out.

## Example

```md
Use tabs, unless the file is YAML, except in `legacy/`, where YAML uses tabs if the file is older than 2020.
```

Better: one line for each case.

## Why it matters

Cursor recommends [splitting large rules into several smaller ones](https://cursor.com/docs/rules).

## How to turn it on or off

In `linejudge.config.json`, with "warning", "error" or "info" to turn it on:

```json
{ "rules": { "cognitive-load": "warning" } }
```

Use `"off"` to turn it off for every model.
