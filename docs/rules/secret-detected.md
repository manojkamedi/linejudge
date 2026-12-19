# secret-detected

**Problem:** the file contains what looks like a live credential.

Default severity: error. Works offline.

## What it catches

Credentials with a documented format: keys from Anthropic, OpenAI, OpenRouter, Google, AWS, Stripe and SendGrid, tokens from GitHub, GitLab, npm, Slack and Hugging Face, and private keys. Imported files are checked too. Placeholders such as `sk-ant-xxxx` and `ghp_1234567890abc...` are not reported, nor is a sentence that only mentions the first line of a private key.

## Example

```md
Use this token for the staging server: ghp_...
```

Everyone who can read the repository has the token, and so does every model provider the file is sent to.

## Why it matters

The message names the kind of credential and never prints the value. `--semantic` replaces detected credentials before it sends anything. GitHub explains [what to do about a leaked secret](https://docs.github.com/en/code-security/tutorials/remediate-leaked-secrets/remediating-a-leaked-secret).

## Settings

Remove the value from the file and revoke it. It stays in the Git history even after you delete the line.

## How to turn it off

In `linejudge.config.json`:

```json
{ "rules": { "secret-detected": "off" } }
```
