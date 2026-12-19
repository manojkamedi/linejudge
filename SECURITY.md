# Security

## Report a problem

Please use [a private report on GitHub](https://github.com/manojkamedi/linejudge/security/advisories/new)
and not a public issue. This is a project of one person, so an answer can take a few days. Only the newest
version gets fixes.

## What linejudge protects against

It reads files from repositories that may belong to a stranger, so it treats them as untrusted:

- **It never reads outside the folder being checked.** Symlinks are resolved first.
- **It never changes a file and never runs anything** from the repository.
- **Nothing is sent anywhere without `--semantic`.**
- **Detected credentials are replaced** before a request and masked in every output. Only well-known formats
  are detected, so do not rely on this to keep a secret safe.
- **The repository's configuration cannot redirect your API key.** Server addresses and keys come from the
  environment only, redirects are refused, and a key is never sent over an unencrypted connection to
  another machine.
- **Text in a file cannot give the model orders that count.** Files are sent as numbered data, and every
  finding must quote the file. Both lower the risk, but no defense against prompt injection is complete.
  A file could still talk a model out of reporting a problem.

## In GitHub Actions

Do not combine `semantic: true` with the `pull_request_target` event. It would give text from a stranger's
pull request access to a run that has your API key.
