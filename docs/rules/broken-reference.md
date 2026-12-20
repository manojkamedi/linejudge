# broken-reference

**Problem:** a link or import points to a file that does not exist.

Default severity: error. Works offline.

## What it catches

Relative Markdown links, and `@path` imports in tools that support them (Claude Code and Gemini CLI). Links are resolved from the folder of the file that contains them. When the file is reached through a symlink, such as `.agents/skills -> ../skills`, its real folder counts too, and only a target that is missing from both places is reported.

Not reported: code spans and code blocks, web addresses, links that start with `/`, e-mail addresses, people, decorators, and npm names such as `@types/node`.

## Files that Git ignores

Some files exist only later: a skill downloads its references, or a build writes its output. When a `.gitignore` in the workspace covers the missing target, the finding is **info** and names the file and the line:

```text
info     The linked file "references/log.txt" does not exist here. skills/migrate/.gitignore ignores it on line 1, so it is probably created later.
```

It stays info when you give this rule another level, and `off` hides it too. linejudge follows [Git's rules](https://git-scm.com/docs/gitignore), with a `.gitignore` in any folder and with exceptions such as `!keep.md`. It does not look at `.gitignore` files above the workspace or behind a symlink, at `.git/info/exclude` or at your personal ignore file. Very large files and extreme patterns are skipped, and then the finding stays an error.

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
