# Benchmark

Measures how often the model rules are right. Nothing in this folder is published to npm.

## Measure a model

This sends the corpus to the provider you choose and costs money there. Look at the plan first. It sends nothing and
needs no key:

```sh
npm ci
npm run bench -- --provider anthropic --model <model> --plan
npm run bench -- --provider anthropic --model <model>
npm run bench:table
```

Keys come from the environment, as described in the [reference](../docs/REFERENCE.md#model-services), or
from a file named `.env` in the root folder, which git ignores: `ANTHROPIC_API_KEY=<your key>`.
Answers are stored in `bench/cache`, so a run that stops half-way continues where it left off.

The first run saves a dated file in `bench/results/seeded`. `npm run bench:table` then updates three
files: the table in the main README, the full history in [RESULTS.md](RESULTS.md), and the defaults in
`packages/core/src/semantic/measured.ts`.

To compare ways of asking, add `--rules separate` or `--recheck`. Only runs without these options
decide the defaults, because that is what the published tool does.

## Without an API key

With a Claude subscription, Claude Code can answer instead. It has to be installed and signed in:

```sh
npm run bench -- --provider claude-code --model claude-haiku-5-5
```

Every request starts a new Claude Code in an empty folder, without tools, settings or memory, so it sees
only the prompt. It counts against the limits of your subscription. When a limit is reached, the run
stops, and the same command continues later. Claude Code adds text of its own to each request, so these
results are listed as `claude-code/<model>` and do not decide any defaults.

## Get a second opinion on the labels

```sh
npm run bench:claims
```

This writes a review file with every label that a model missed, every finding that was scored wrong, and
25 other labels, mixed and without their origin. Someone who does not know the corpus marks each claim
right or wrong. `npm run bench:claims -- <review file>` then lists the differences. It changes nothing:
a person decides whether a label was a mistake. Do not change a label only because a model disagrees,
since that would make every model look better than it is.

## Check real files

```sh
npm run bench:real -- --provider anthropic --model <model>
```

This downloads the files listed in `corpus/real/manifest.txt` and writes the findings to a Markdown file
in `bench/review`. Tick "right" or "wrong" for each one, then run the command it prints. The review file
quotes other people's work, so it is not committed. The saved result holds only places and marks.

## How a finding is scored

- **Right:** the rule matches a label and the lines overlap. For a conflict, both sides have to match.
- **Wrong:** it matches no label.
- **Repeat:** it matches a label that was already found. It counts neither for nor against.
- **Unverified:** the model's quote is not in the file. The tool shows these only as information, so they
  are left out of precision and reported in their own column.

Precision is right / (right + wrong). Recall is the share of labels that were found. Both have a 95%
Wilson interval. F1 has a 95% interval from 2,000 resamples of the cases with a fixed seed.

A case that the provider gives no usable answer for counts as if nothing was found, and is listed. A run with such
gaps never replaces a complete one, and it decides no defaults.

## Add a case

Create a folder in `corpus/seeded` with a `case.json` and the files it needs:

```text
corpus/seeded/contradiction-my-case/
  case.json
  files/CLAUDE.md.txt
```

```json
{
  "note": "npm is required, then yarn is the install step",
  "tags": ["planted"],
  "labels": [
    {
      "ruleId": "contradiction",
      "file": "CLAUDE.md",
      "startLine": 7,
      "endLine": 7,
      "second": { "file": "CLAUDE.md", "startLine": 12, "endLine": 12 }
    }
  ]
}
```

- Lines count from one. Use `"tags": ["clean"]` with no labels for a case without problems, and add
  `"hard-negative"` when it looks like one.
- Files end in `.txt` so that coding agents do not read them as their own instructions.
- Write new text for every case. Shared text would make one mistake count many times.
- The planted problem should be unmistakable, and the rest of the file free of any other problem.
- `npm test` checks that the labels point at text and that every label can be found.

Any change to the corpus makes earlier results outdated. `npm run bench:table` would then drop them from the README and
switch off the defaults of every model, so please do not run it. Open a pull request with only the case. Its step
"The results table matches the result files" fails, which is expected: the maintainer measures the models again before
the case is merged.
