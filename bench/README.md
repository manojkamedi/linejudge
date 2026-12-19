# Benchmark

Measures how often the model rules are right. Nothing in this folder is published to npm.

## Measure a model

This sends the corpus to the provider you choose and costs money there. Look at the plan first; it
sends nothing:

```sh
npm ci
npm run bench -- --provider anthropic --model <model> --plan
npm run bench -- --provider anthropic --model <model>
npm run bench:table
```

Keys come from the environment, as described in the [main README](../README.md#what-is-sent-where).
Answers are stored in `bench/cache`, so a run that stops half-way continues where it left off.

The first run saves a dated file in `bench/results/seeded`. `npm run bench:table` then updates three
files: the table in the main README, the full history in [RESULTS.md](RESULTS.md), and the defaults in
`packages/core/src/semantic/measured.ts`.

To compare ways of asking, add `--rules separate` or `--recheck`. Only runs without these options
decide the defaults, because that is what the published tool does.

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

A case that the provider gives no usable answer for counts as if nothing was found, and is listed.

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

Any change to the corpus makes earlier results outdated, and the README table drops them.
