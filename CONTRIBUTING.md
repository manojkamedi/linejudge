# Contributing

Corrections of wrong findings are the most useful contribution. If linejudge reports something that is
fine, open an issue with the smallest file that shows it.

## Set up

Needs Node 22.14 or later.

```sh
npm ci
npm run build
npm run typecheck
npm run lint
npm test
```

`npm run format` fixes the formatting. No test calls a live service.

## Where things are

| Folder            | What it holds                                                                         |
| ----------------- | ------------------------------------------------------------------------------------- |
| `packages/core`   | The engine. It reaches files and the network only through objects that are passed in. |
| `packages/cli`    | The command line and the output formats.                                              |
| `bench`           | The labeled cases, the scoring and the results.                                       |
| `docs/rules`      | One page for each rule.                                                               |
| `examples/flawed` | A small repository with planted problems. Please do not fix them.                     |

## Add or correct a file convention

How linejudge treats a tool's files is in `packages/core/src/kinds.ts`: names, frontmatter, imports and limits.

1. Change it there, and add the official source with today's date to `docs/SOURCES.md`.
2. For a new file name, also add it to the table in `docs/REFERENCE.md`, and to `activationEvents` in
   `packages/vscode/package.json`, so that the extension starts when such a file is there. A test compares them.

## Add an offline rule

Offline rules are few and exact. Schema checks for hooks, MCP and settings files belong in
[agnix](https://github.com/agent-sh/agnix).

1. Add the rule to `STATIC_RULES` in `packages/core/src/rules.ts`.
2. Write the check in `file-rules.ts`, or in `import-rules.ts` when it follows imports. A larger check gets a file of its
   own, such as `script-rules.ts`.
3. Test what it reports, and above all what it must not report.
4. Add a page in `docs/rules` and a row in the README. Tests fail when one of them is missing.

## Add a model rule

1. Add it to `SEMANTIC_RULES` in `packages/core/src/semantic/rules.ts` and raise `PROMPT_VERSION`.
2. Add at least 20 planted cases and some that only look like the problem.
3. Add the rule to `BENCHMARKED_RULES` in `bench/src/run.ts`.
4. Add a page in `docs/rules` and a row in the README.

Steps 1 and 2 make the published results outdated, because they belong to one prompt and one set of cases. The step
"The results table matches the result files" of your pull request then fails. That is expected: the maintainer
measures the models again before the change is merged.

A model rule is on by default only for models that reach 80% precision. Nobody sets that by hand.

## Add a benchmark case

See [bench/README.md](bench/README.md#add-a-case). New cases that current models get wrong are welcome,
as long as a careful reader would agree with the label.

## Ideas from other tools

Welcome, with credit. Please do not copy their code or the text of their rules.
