# Decisions

Small choices and the reason for each. Newest milestone last.

## Milestone 1

- **The accuracy claim covers model-based checks only.** Other tools already publish figures
  for static rules. See [SOURCES.md](SOURCES.md#prior-art).
- **Biome for linting and formatting.** TypeScript is at version 7, and typescript-eslint
  supports only versions below 6.1.
- **Four runtime dependencies in core:** zod (validation), yaml (frontmatter with positions),
  picomatch (globs) and mdast-util-from-markdown (exact positions of links and code).
  The CLI adds none of its own.
- **Unknown frontmatter fields are not reported.** Tools add fields often, and a warning about
  a valid new field is a false alarm.
- **An `@token` is reported as a broken import only when it can only be a path.** That means it
  starts with `./`, `../` or `~/`, or ends in a document extension. `@types/node`,
  `@/components` and `@alice` count as imports only if such a file exists.
- **Links that start with `/` are not checked.** Their base depends on where the page is served.
- **`globs` and `applyTo` may be unquoted in Cursor, Devin Desktop and VS Code files**, because
  those tools accept it. Claude Code documents strict YAML, so an unquoted `*` is reported there.
- **AGENTS.md follows Claude Code's import rules.** Claude Code expands imports in it.
- **Size limits exist only where a tool documents one.** Every other kind has no default limit.
  Codex's 32 KiB covers all its files together, so one file above it is certain to be cut.
- **Tokens are estimated** as one per four ASCII characters and one per other character.
- **A loop is reported once**, at the import that closes it.
- **Imported files that are not instruction files** are checked for imports and secrets only.
- **Files over 4 MiB are not read.** The CLI lists them, and SARIF carries a notification.
- **JSON output keeps zero-based positions**, as the Language Server Protocol does. Only SARIF
  counts from one.
- **`semantic` and `customDiagnostics` are not accepted in the config yet.** They arrive with the
  semantic engine, and until then an error is clearer than silently ignoring them.
- **Tests start through `scripts/test.mjs`.** On Windows, a terminal in `c:\repo` makes Node load
  vitest twice, as `c:\` and `C:\`, and every test file fails. The script starts from the real path.
