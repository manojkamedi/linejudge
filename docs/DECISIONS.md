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

## Milestone 3

- **A rule is on by default per model.** It has to reach 80% precision on the seeded corpus with that
  exact provider and model. One strong model does not switch a rule on for weaker ones.
- **A conflict counts as right only when both sides match the label.** One matching line could be luck.
- **Repeats count neither for nor against.** Otherwise a model could raise its precision by repeating
  itself.
- **Unverified findings are reported apart from precision**, because the tool shows them only as
  information. Their share has its own column.
- **A case without a usable answer counts as missed**, and the number of such cases is shown.
- **Intervals:** Wilson for precision and recall, and a bootstrap over whole cases for F1.
- **The corpus stores files as `CLAUDE.md.txt`.** Coding agents that work in this repository would
  otherwise load the test files, including the ones that try to give orders.
- **Every case has its own text.** Shared background text would make one mistake count many times.
- **The examples from the prompt do not appear in the corpus.** A test checks this.
- **Review files stay local.** They quote other projects. The saved result holds only places and marks.
- **Every finding has to be marked before a real-world result is saved.** Skipping the hard ones would
  flatter the figure.
- **Prompt version 2 says that files are named by their short id.** In the first trial on three cases a
  model used the path, and good evidence was rejected. The tool now accepts both. This changed the
  answer format only, not what counts as a problem.
- **Claude Code can stand in for the API in the benchmark.** It needs a subscription and no API key.
  Because it adds text of its own, its results are listed separately and decide no defaults.
- **A second opinion on the labels is blind.** The reviewer sees neither the case name nor whether a claim
  comes from a label or from a model, and only a person changes a label.
- **The benchmark reads keys from `.env`, and the published tool does not.** A folder that linejudge checks may
  belong to a stranger, whose `.env` could set the server address and have your key sent there.

## Milestone 4

- **A named folder with nothing to check is mentioned.** When the configuration ignores it, silence would
  look like a clean result. A file that is named directly is always checked.
- **The action runs the tool twice**, once for the report and once for the log. Model answers come from the
  cache the second time.
- **Inputs of the action reach its script as environment variables**, so their text is never run as code.
- **Every action is pinned to a commit**, and a test checks this.
- **The release workflow publishes directly and not through npm's staging area.** Pushing the tag is the
  approval. Staging can be switched on later without changing the packages.
- **The README example, the rule pages, the links and the version numbers are tested**, so they cannot
  drift away from the code unnoticed.

## Milestone 5

- **The extension needs VS Code 1.128 or later.** Cursor moved to 1.128 in September 2026, according to
  [a report from another project](https://github.com/cluesmith/codev/issues/1608), and Devin Desktop uses 1.141. There was no Cursor
  release between 1.105 and 1.128, so a lower number would only reach outdated installations.
- **`packages/vscode` is not an npm workspace.** Its name has to be `linejudge`, as the extension ID requires,
  and npm does not allow two workspaces with one name. It is built and tested from the root.
- **One bundled CommonJS file.** It works in every editor based on VS Code, and the package needs no
  `node_modules`.
- **Offline checks cover open files**, and later also files that have findings. "Check All Instruction Files" covers the rest. Scanning a large
  repository on every key press would be slow.
- **The service, the model and the server address are settings of the machine.** A workspace cannot change
  them, and `semantic.provider` in a repository's configuration is ignored in the editor.
- **Consent is asked once per destination and workspace.** Checking all files asks every time, with the
  number of files and tokens.
- **Model findings move along when other lines change** and disappear when their own text changes.
- **Checking one file covers that file and its imports.** Conflicts with files in parent folders are found
  when all files are checked.
- **Editor models are asked for JSON in the prompt**, because that interface has no setting for it. Their
  token counts are estimates.

## Review before the first release

Four fresh reviewers looked at the code, the extension, the security and the documentation.

- **A file that could not be checked makes the run fail.** Otherwise a pull request could hide a problem behind a file
  that linejudge cannot read.
- **Names with a backslash are skipped and reported.** Linux and macOS allow them, and read as a separator such a name
  could lead out of the folder.
- **The action installs the package outside the checkout** and does not use npx, which prefers a package and obeys an
  `.npmrc` in the folder it runs in.
- **Patterns in the configuration have limits.** They can belong to a stranger, and some patterns take hours to match.
- **Claude Code's and VS Code's tolerance counts, not strict YAML.** Other tools stay strict until a source says
  otherwise.
- **A link or import in a symlinked file is broken only when it fails from both places**, because tools differ in where
  they start.
- **`.claude/worktrees` is not checked.** It holds copies of other branches.
- **`customGlobs` finds hidden files only when the pattern names them**, so that `**/*` does not send `.env`.
- **File names keep their exact spelling on every system.** On Windows `docs/agents.md` could be opened as AGENTS.md, but
  a result that differs between a laptop and the build server would help nobody.
- **A benchmark run with unanswered cases decides no defaults** and does not replace a complete run.
- **The extension drops only what a check could have found.** A check of one file keeps the conflicts between tools that
  only a check of all files can see.
- **A private key is found by what it is made of, not by its layout.** Random rows change often between upper case, lower
  case and digits, and paths and words do not. With its last line, everything up to there is replaced, unless most of it
  is other text. Without, the key ends at the first line that holds only words.
- **The tool matches the patterns of the configuration itself.** Limits alone were not enough: a regular expression made
  from a short pattern could still take minutes. The built-in patterns still use picomatch.
- **The model gets files with any ending when the user named them.** Files in hidden folders, hidden files, links to
  another name and usual names for secrets, such as `credentials.json`, stay here, because a stranger's configuration
  could name them. Instruction files and Markdown or text files are sent as before. The tool says what it did not send.
- **`AGENTS.override.md` replaces `AGENTS.md` only for Codex.** Other tools do not know it, so their files are compared
  with `AGENTS.md`. The override itself is compared only with the files that Codex reads beside it.
- **The announced number of tokens is fitted to what Claude counted in the benchmark**: 529 for each request and 1.58
  times the simple estimate. The sum was 0.1% too low there. Other models can count differently. The limit
  `maxInputTokens` still uses the simple estimate.
- **The extension checks files with findings again after every change**, also when they are not open, because another
  program may have fixed them. New problems in files that are not open still need "Check All Instruction Files".

## Before the first npm release

- **Links in a symlinked folder needed no second fix.** A patch for `.agents/skills -> ../skills`, written before the
  review, tried the link and then the real folder. The review had already added the same, for files and for folders, so
  only the tests of the patch were taken over, with more for imports and for links through several symlinks.
- **What lies outside the workspace is never called broken.** Two cases were: a link that leaves the workspace only from
  the real folder, and a missing file behind a symlink to the outside. Both are `outside-workspace` now. No file there
  is opened, and the answer no longer tells whether one exists.
- **A missing target that a `.gitignore` covers is information, whatever level the rule has.** The file is probably made
  later, so failing a build for it would be a false alarm. Someone who raises the rule to an error means broken links.
- **The `.gitignore` that counts is the one where the symlinks lead**, as in Git. One that is a symlink itself is not
  read: Git ignores it too, and it could lead out of the workspace.
- **No new dependency for `.gitignore`.** The usual packages turn patterns into regular expressions, and a stranger's
  pattern could then take minutes. The rules are translated for the matcher of the configuration, whose time is
  bounded. A limit on the work of one run covers many patterns times many links. Beyond it a target stays an error,
  because a limit must not hide a problem.
- **The matcher was compared with `git check-ignore`** on 150,000 random paths and patterns. The known differences are
  a slash inside brackets, an escaped slash, `a**/`, a wildcard that Git matches against one byte of a letter such as
  "é", and a few odd brackets. Letter case always counts, also on Windows and macOS, so that the result is the same
  everywhere.
- **The npm job runs in a GitHub environment called `npm`.** This replaces "pushing the tag is the approval": a required
  reviewer confirms each release, so a stolen or mistaken tag alone publishes nothing. The other registries wait for the
  npm job, so the approval covers them too.

- **The fixed start of a private key counts, however ordinary it looks.** Most of the first row is the same in every key
  of its kind. Without the END line that row decides whether a key is found at all, and about 1 in 170 RSA keys failed
  there. A test with random keys shows that only now and then, so tests with fixed rows stand beside it.

## The rule `missing-script`

- **More depth, not more rules.** Other tools have hundreds of rules about the form of a file. `missing-script` is
  the first that compares an instruction with the project itself, as `broken-reference` does for links.
- **`missing-script` stays silent when in doubt.** Projects with several packages are left out, because the text
  around a command often says where to run it, and a fixed rule cannot read that.

## After 0.1.0

- **The licenses of bundled packages are a file of their own**, `dist/THIRD_PARTY_NOTICES.txt` in the extension. The
  bundle holds code from 28 packages, and MIT and ISC ask that their notice travels with every copy. The build writes the
  file from the list of files that esbuild read, so a new dependency cannot be forgotten, and it stops at a package
  without a license file. The npm packages need no such file, because they bundle nothing.
