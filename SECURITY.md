# Security

## Report a problem

Please use [a private report on GitHub](https://github.com/manojkamedi/linejudge/security/advisories/new)
and not a public issue. This is a project of one person, so an answer can take a few days. Only the newest
version gets fixes.

## What linejudge protects against

It reads files from repositories that may belong to a stranger, so it treats them as untrusted:

- **It never reads outside the folder being checked.** Symlinks are resolved first, and again right before a file
  is opened.
- **It never changes a file and never runs anything** from the repository. Please read the note on `npx` below.
- **Nothing is sent anywhere until you start a model check**, with `--semantic` or with a command in the editor.
- **Detected credentials in the text of files are replaced** before a request and masked in every output. Only
  well-known formats are detected, so do not rely on this to keep a secret safe.
- **The repository's configuration cannot redirect your API key.** Server addresses and keys come from you only,
  redirects are refused, and a key is never sent over an unencrypted connection to another machine. The
  configuration can name one of the known services for the command line. `--provider` overrides it, and the editor
  ignores it.
- **Text in a file cannot give the model orders that count.** Files are sent as numbered data, and every
  finding must quote the file. Both lower the risk, but no defense against prompt injection is complete.
  A file could still talk a model out of reporting a problem.

## Checking a repository that you do not trust

Do not use `npx linejudge` there. npx first looks into the folder it runs in: it prefers a package in its
`node_modules` and obeys its `.npmrc`, and both can hold a stranger's code. Install linejudge once with
`npm install --global linejudge` in another folder, and then run `linejudge`.

## In GitHub Actions

The action installs linejudge outside the checkout, so a pull request cannot replace it.

Still, do not use it with the `pull_request_target` event together with a checkout of the pull request. Such a run
has your secrets, and it would work on a stranger's files. With `semantic: true` it would also spend your API key on
them.
