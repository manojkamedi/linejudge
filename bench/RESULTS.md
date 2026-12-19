# Benchmark history

Every recorded run, newest first. Written by `npm run bench:table`. Runs are comparable only when both the prompt version and the corpus are the same.

## Seeded corpus

| Model | Requests | Rule | Precision | Recall | F1 | Exact lines | Unverified | Date | Prompt | Corpus |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| anthropic/claude-sonnet-5-5 | all rules at once | `contradiction` | 100% [87-100] of 26 | 100% [87-100] of 26 | 100% | 100% | 0% | 12-19-2026 | 2 | c287c91698d8 |
| anthropic/claude-sonnet-5-5 | all rules at once | `cross-file-conflict` | 100% [85-100] of 21 | 100% [85-100] of 21 | 100% | 100% | 0% | 12-19-2026 | 2 | c287c91698d8 |
| anthropic/claude-sonnet-5-5 | all rules at once | `cross-tool-drift` | 100% [85-100] of 22 | 100% [85-100] of 22 | 100% | 100% | 0% | 12-19-2026 | 2 | c287c91698d8 |
| anthropic/claude-sonnet-5-5 | all rules at once | `ambiguity` | 100% [86-100] of 23 | 100% [86-100] of 23 | 100% | 100% | 0% | 12-19-2026 | 2 | c287c91698d8 |
| anthropic/claude-haiku-5-5 | all rules at once | `contradiction` | 100% [87-100] of 26 | 100% [87-100] of 26 | 100% | 100% | 4% | 12-19-2026 | 2 | c287c91698d8 |
| anthropic/claude-haiku-5-5 | all rules at once | `cross-file-conflict` | 100% [85-100] of 21 | 100% [85-100] of 21 | 100% | 100% | 0% | 12-19-2026 | 2 | c287c91698d8 |
| anthropic/claude-haiku-5-5 | all rules at once | `cross-tool-drift` | 100% [85-100] of 22 | 100% [85-100] of 22 | 100% | 100% | 0% | 12-19-2026 | 2 | c287c91698d8 |
| anthropic/claude-haiku-5-5 | all rules at once | `ambiguity` | 92% [75-98] of 25 | 100% [86-100] of 23 | 96% [88-100] | 100% | 0% | 12-19-2026 | 2 | c287c91698d8 |

In brackets: the 95% interval. It is left out for an F1 without any mistake, because drawing the cases again cannot show how uncertain such a score is.

- anthropic/claude-sonnet-5-5, all rules at once: 12-19-2026, 131 cases, 231 requests, 351,124 input and 22,860 output tokens.
- anthropic/claude-haiku-5-5, all rules at once: 12-19-2026, 131 cases, 231 requests, 351,124 input and 24,949 output tokens.

## Real files, marked by hand

No runs yet.
