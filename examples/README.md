# Examples

`flawed` is a small repository whose instruction files have problems on purpose. The commands in the
main README run against it.

| Problem | Where | Found by |
| --- | --- | --- |
| Imported file is missing | `CLAUDE.md`, line 6 | offline check |
| Linked file is missing | `CLAUDE.md`, line 8 | offline check |
| Link leaves the repository | `CLAUDE.md`, line 8 | offline check |
| Same heading twice | `CLAUDE.md`, line 19 | offline check |
| Files import each other | `docs/setup.md`, line 6 | offline check |
| Empty file | `AGENTS.md` | offline check |
| Wrong value in the frontmatter | `.cursor/rules/api.mdc`, line 4 | offline check |
| npm is required, but the setup uses yarn | `CLAUDE.md`, line 16, and `docs/setup.md`, line 3 | model check |
| Vague instruction | `CLAUDE.md`, line 17 | model check |
