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

## Milestone 2

- **A custom server's address comes only from `LINEJUDGE_BASE_URL`.** The configuration file belongs
  to the repository being checked, which may be a stranger's. If it could set the address, it could
  have your key sent anywhere. For the same reason the presets have fixed addresses, redirects are
  refused, and a key is never sent over plain http to another machine.
- **No temperature is sent unless you set one.** Claude's current API rejects it on every model, and
  other providers differ by model.
- **A model that declines is an error.** Claude's optional fallback to another model is not used,
  because a benchmark result has to belong to one model.
- **Answers are cached in the user's cache folder, not in the repository.** They cannot be committed
  by accident, and a repository cannot bring forged answers.
- **The cache key is a hash of the complete prompt**, the provider, the model and the settings. Any
  change in a file, an import or a rule therefore asks again.
- **Files are sent as F1, F2 with numbered lines.** The number in front of every line also stops text
  in a file from imitating the end of its block.
- **Conflicts across files are checked once per folder and tool**, with the folder's own files first,
  then their imports, then the parent folders.
- **Rules are asked together in one request for now.** Asking one by one is built in, and the
  benchmark will decide between the two.
- **The model can rate a finding as a warning or as information, never as an error.** Only your
  configuration can do that.
