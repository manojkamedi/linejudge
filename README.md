# linejudge

A line judge calls each ball in or out, at the line. This tool does the same for the files that
instruct AI coding agents: it reads CLAUDE.md, AGENTS.md, Cursor rules, Copilot instructions and
similar files, and calls each problem at its exact line.

A second, optional pass will use a language model as the judge. Such checks are easy to write and
hard to trust, so each one will be scored on a public labeled benchmark, and the results will be
published here, good or bad.

## Status

Early development. Nothing is published to npm or the VS Code Marketplace yet.

| Part                            | State                                             |
| ------------------------------- | ------------------------------------------------- |
| Offline checks and command line | Working                                           |
| Model-based checks              | Not started                                       |
| Benchmark                       | Not started, so there are no accuracy figures yet |
| GitHub Action                   | Not started                                       |
| VS Code extension               | Not started                                       |

## Try it

Needs Node 22.14 or later.

```sh
git clone https://github.com/manojkamedi/linejudge.git
cd linejudge
npm ci
npm run build
cd packages/cli/test/fixtures/flawed
node ../../../dist/cli.js
```

That folder is flawed on purpose. The output is:

```text
.cursor/rules/api.mdc
  4:14    error    Frontmatter field "alwaysApply" must be true or false.  invalid-frontmatter

AGENTS.md
  1:1     warning  This file is empty, so it gives the agent nothing to follow.  empty-file

CLAUDE.md
  4:1     error    The import "@docs/missing.md" does not exist. Claude Code looks for docs/missing.md.  broken-reference
  6:24    error    The linked file "docs/style.md" does not exist.  broken-reference
  6:60    info     The link to "../notes.md" leads outside the workspace, so it was not checked.  outside-workspace
  12:1    warning  The heading "Testing" is already used on line 8. Merge the two sections or rename one.  duplicate-heading

docs/setup.md
  3:32    warning  These files import each other in a loop: CLAUDE.md -> docs/setup.md -> CLAUDE.md.  import-cycle

3 files checked: 3 errors, 3 warnings, 1 info.
```

## Offline checks

These need no network and no configuration.

| Rule                  | Reports                                                            | Default |
| --------------------- | ------------------------------------------------------------------ | ------- |
| `broken-reference`    | A link or import to a file that does not exist                     | error   |
| `outside-workspace`   | A reference that leaves the workspace. The target is never opened. | info    |
| `import-cycle`        | Files that import each other in a loop                             | warning |
| `import-depth`        | An import nested deeper than the tool follows                      | warning |
| `oversized`           | A file above the size its tool documents                           | warning |
| `empty-file`          | A file with no instructions                                        | warning |
| `invalid-frontmatter` | Frontmatter the tool cannot use                                    | error   |
| `duplicate-heading`   | Two sibling sections with the same heading                         | warning |
| `secret-detected`     | What looks like a live credential. The value is never printed.     | error   |

## Command line

```text
linejudge [paths] [--format pretty|json|sarif] [--fail-on error|warning|info]
```

The tool never changes a file. It exits with 0 when nothing reaches the `--fail-on` level, 1 when
something does, and 2 for wrong usage or configuration. JSON positions count from zero, as editors
do. SARIF positions count from one, as the standard requires.

## Configuration

Optional. Put `linejudge.config.json` in the folder you run from:

```json
{
  "ignore": ["vendor/**"],
  "rules": { "duplicate-heading": "off", "oversized": "error" },
  "limits": { "claude-memory": { "maxLines": 300 } },
  "customGlobs": [{ "glob": "docs/agent/*.md", "kind": "instructions" }]
}
```

## More

- [Sources](docs/SOURCES.md): where each tool's file conventions come from, and the prior art.
- [Decisions](docs/DECISIONS.md): why things work the way they do.
- For schema-level checks of hooks, MCP and settings files, use
  [agnix](https://github.com/agent-sh/agnix).

## License

[MIT](LICENSE)
