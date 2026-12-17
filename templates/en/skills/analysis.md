---
name: analysis
title: Analysing results
description: Judge against a fair comparison and the variation between seeds, and judge each version's competing hypotheses by their predictions and the logs. Give surprises new hypotheses, and propose the next experiments that best separate the remaining hypotheses first, with their cost.
stage: analysis
---
# Analysing results

How to classify and interpret results in the research note's **Analysis tab**. Write verdicts and readings with
`python .rnote/rnote.py analysis --version <id> --verdict ... --note "..."`, the overall reading with `--summary`, and
hypothesis verdicts with `python .rnote/rnote.py hypo <id> <H1> --verdict ... --note "..."`.

## 1. Gather the records

- `python .rnote/rnote.py analysis` shows each version's main metric, the difference from its comparison, the automatic
  verdict, and its hypotheses with their verdicts.
- Look closer with `show <version>` (idea, changes, hyperparameters), `runs` (metrics and seed per run) and `job <id>`
  (why a run failed).
- Use only numbers in the records. When something isn't recorded, write "not recorded" rather than guessing. When a
  hypothesis's measure isn't recorded (check with `rnote.py logcheck --run <run>`), don't judge it; propose logging it in
  the next experiment.

## 2. Check that the comparison is fair

- The comparison is usually the parent version. When the parent isn't a fair comparison (the task or data changed,
  several changes were mixed), pick the right version with `--vs`.
- Check that the training budget (epochs, data, number of seeds) and the evaluation are the same. If not, say so before
  the verdict.
- A version that changed the task or data is a `baseline` (new baseline), not improved or worse.

## 3. Judge with the variation in view

- With several seeds, look at mean ± std. A difference within the std between seeds is `neutral` (no effect).
- With one seed, the verdict is provisional. Say "1 seed" in the reading and propose more seeds when it matters.
- A run that didn't finish or stopped with an error is `error`. Say why in a few words.
- If you disagree with the automatic verdict, say why in the reading and change it. Don't change verdicts or readings
  the researcher wrote.

## 4. Judge the hypotheses

A version's verdict (improved, worse) says what happened; a hypothesis verdict says why. A version can improve while the
alternative hypothesis, not the main one, is the right explanation.

- Compare each hypothesis's prediction with the logs of its measures.
  - `supported`: the measures moved as predicted, and the competing hypotheses can't explain the same logs.
  - `refuted`: they moved the other way, or the predicted change is clearly smaller than the seed spread.
  - `inconclusive`: one seed, a difference within the spread, a missing measure, or a competing hypothesis explains the
    same logs as well.
- Put the numbers in `--note`. E.g. "train_val_gap 0.08 → 0.03 (3 seeds), n_params +2%. The same-size control gains
  +0.001 → the alternative (size effect) is refuted."
- When one result fits several hypotheses, that is inconclusive, not supported. Say in section 7 which experiment would
  separate them.
- Don't change hypotheses the researcher judged (those without a name).

## 5. Give surprises new hypotheses

- A result that matches no hypothesis's prediction is the most valuable information. Don't bury it; put it first in the
  reading.
- Look at the learning curves (overfitting, underfitting, not converged yet), prediction samples and rollouts (where it
  fails) and the failure diagnostics (gradient norm, data sizes, per-class metrics), and give at least two new hypotheses
  that could explain it.
- Record them on that version with `rnote.py hypo <id> --add '{"text": "...", "predict": "...", "measure": ["..."]}'`
  (verdict left empty). If what would separate them isn't logged, say what the next experiment must log.

## 6. Keep observation and interpretation apart

- A reading (`--note`) is a sentence or two that keeps what was observed (the numbers) apart from what it means.
  E.g. "val_acc 0.912 → 0.918 (+0.006, 3 seeds, std 0.004). Within the variation, so the SE block's effect is not
  confirmed."
- Don't claim more than the evidence. One dataset doesn't make it "general"; without a test it isn't "significant".
- Trends across versions (what kept working, which hypotheses survived) go in the overall reading (`--summary`).

## 7. Next experiments, ordered by information and cost

- Gather the hypotheses not judged yet or inconclusive, and for each candidate experiment write which hypotheses it
  separates and what it costs (GPU time, code to change).
- Order: the experiment that separates the most remaining hypotheses → among equals, the cheap one (more seeds, a short
  run, a control model) → the expensive ones.
- Propose one or two, each with its one change, the hypotheses it separates, the expected result under each, and the
  logs it must keep.
- When a design change is decided, record it in the idea cards or the design (design.flow). The researcher opens new
  versions.
