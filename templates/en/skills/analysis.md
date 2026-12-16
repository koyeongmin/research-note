---
name: analysis
title: Analysing results
description: Judge against a fair comparison and the variation between seeds, keep observations apart from interpretations, and propose the next experiment with its expected result.
stage: analysis
---
# Analysing results

How to classify and interpret results in the research note's **Analysis tab**. Write verdicts and readings with
`python .rnote/rnote.py analysis --version <id> --verdict ... --note "..."`, and the overall reading with `--summary`.

## 1. Gather the records

- `python .rnote/rnote.py analysis` shows each version's main metric, the difference from what it is compared with and
  the verdict the numbers give.
- Look closer with `show <version>` (idea, changes, hyperparameters), `runs` (metrics per run, seeds) and `job <id>`
  (why a run failed).
- Use only numbers in the records. When something isn't recorded, say so; don't estimate it.

## 2. Check the comparison is fair

- The comparison is usually the parent version. When the parent isn't a fair one (the task or data changed, several
  changes mixed), set the right version with `--vs`.
- Check the training budget (epochs, data, number of seeds) and the evaluation are the same. If not, say so before the verdict.
- A version that changed the task or the data is a `baseline` (a new reference), not an improvement or a regression.

## 3. Judge with the variation in view

- With several seeds, look at mean ± std. A difference within the std between seeds is `neutral` (no effect).
- With one seed, the verdict is provisional: say "1 seed" in the reading and suggest more seeds when it matters.
- A run that didn't finish or stopped on an error is `error`; give the cause briefly.
- If you disagree with the automatic verdict, say why in the reading and change it. Never change a verdict or reading the
  researcher wrote.

## 4. Look past the numbers

- Learning curves: overfitting (training loss falls while the validation metric gets worse), underfitting, not converged yet.
- If there are prediction samples or rollouts, look at where it fails. The same average can hide a different kind of failure.
- A result different from the expectation written in the draft is the most valuable information. Write a hypothesis for why.

## 5. Keep observation and interpretation apart

- A reading (`--note`) is a sentence or two that separates what was observed (numbers) from what it means.
  For example: "val_acc 0.912 → 0.918 (+0.006, 3 seeds, std 0.004). Within the variation, so no effect of the SE block is shown."
- Don't claim more than the evidence: no "in general" from one dataset, no "significantly" without a test.
- Patterns across versions (what kept helping, what never did) go into the overall reading (`--summary`).

## 6. Propose the next experiment

- Propose one or two next experiments, each with why and its expected result, each changing one thing.
- When a design change is decided, put it on an idea card or into the design (design.flow). The researcher opens the new version.
