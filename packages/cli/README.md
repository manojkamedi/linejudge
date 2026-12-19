# linejudge

Checks the instruction files that AI coding agents read (CLAUDE.md, AGENTS.md, Cursor rules,
Copilot instructions and similar) and reports each problem at its exact line. It works offline
and never changes a file.

```sh
npx linejudge
npx linejudge --format sarif > linejudge.sarif
```

In a repository that you do not trust, install it with `npm install --global linejudge` first and run `linejudge`.
npx prefers a package that lies in the folder it runs in. Windows PowerShell 5.1 writes UTF-16 with `>`, so use
`| Out-File -Encoding utf8 linejudge.sarif` there.

Needs Node 22.14 or later. Rules, configuration and status:
<https://github.com/manojkamedi/linejudge#readme>
