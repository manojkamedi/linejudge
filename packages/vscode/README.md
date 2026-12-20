# Linejudge

Checks the files that instruct AI coding agents, such as CLAUDE.md, AGENTS.md, Cursor rules and Copilot
instructions, and shows each problem at its exact line in the Problems panel.

![Mistakes in CLAUDE.md are underlined, a message explains one of them, and the Problems panel lists all five.](https://raw.githubusercontent.com/manojkamedi/linejudge/main/docs/images/vscode.png)

## Offline checks

They run by themselves when you open or edit an instruction file. Nothing is sent anywhere. They find links and
imports that lead nowhere, `npm run` and `pnpm run` commands whose script does not exist, imports that go in circles or
too deep, files that are too large or empty, frontmatter the tool cannot use, repeated headings and leaked credentials.

## Checks with a language model

Optional. They look for problems that fixed rules cannot see, such as two instructions that contradict each
other, or wording that an agent cannot act on.

Run **Linejudge: Check This File With a Language Model** from the Command Palette. The first time in a workspace, you
see which files would go to which service, and nothing is sent until you confirm. After that, single files go to the same
service without a question. Checking all files always asks, with the number of files and a rough token count.

The setting **Model Check On Save** is off. When you switch it on, every instruction file that you save is sent to the
service that you have confirmed.

- **Your editor's own models** are the default, for example through Copilot. They need no key.
- **Other services** need your API key: run **Linejudge: Set an API Key**. The key is kept in the editor's
  secret storage.

A model can be wrong. How often each check is right is measured and published in the
[benchmark](https://github.com/manojkamedi/linejudge#benchmark). Findings whose quoted text is not in the
file are marked as unverified.

## Quick fixes

- Replace a passage with the suggested text.
- Turn a rule off in `linejudge.config.json`.

## Workspaces you do not trust

Only the offline checks run there. The choice of service, model and server address is yours alone. A workspace
cannot change it.

## More

[Rules, configuration and the command line](https://github.com/manojkamedi/linejudge#readme)
