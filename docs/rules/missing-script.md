# missing-script

**Problem:** the file tells the agent to run a script that `package.json` does not have.

Default severity: warning. Works offline.

## What it catches

`npm run <name>`, `pnpm run <name>`, `npm test` and `pnpm test` in code spans and shell blocks. The name is looked up in every `package.json` from the folder of the file up to the root.

The rule stays silent when the command may be meant for another place:

- The project has several packages (`workspaces`, `pnpm-workspace.yaml` or `lerna.json`), or no `package.json`.
- The line changes the folder or names a package, for example with `cd`, `-w`, `--prefix` or `--filter`.
- The line says that the command is gone or should not be used, for example with "never" or "instead of".
- The file is a skill or a subagent, because those are often copied from other projects.

`yarn run` and `bun run` are not checked, because they also start programs that are not scripts.

## Example

```md
Run `npm run lint` before you commit.
```

```json
{ "scripts": { "check": "biome check ." } }
```

The script was renamed to `check`, and the instruction was forgotten.

## Why it matters

The agent runs the command, gets an error and has to guess what was meant, in every session. npm looks up the name in the `scripts` object. See the [npm documentation](https://docs.npmjs.com/cli/v11/commands/npm-run).

## How to turn it off

In `linejudge.config.json`:

```json
{ "rules": { "missing-script": "off" } }
```
