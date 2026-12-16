---
name: experiment
title: Running experiments
description: One change per version. Write the hypothesis and the expected result first, check with a short trial, and get the run ready for the researcher to start.
stage: experiment
---
# Running experiments

How to run experiments with the researcher in the research note's **Experiments tab**. The researcher opens versions and
starts training; the AI changes the open draft and gets runs ready. How to record (commands and rules) is in
`.rnote/AGENT_GUIDE.md`.

## 1. History first

- Before anything, see what has been tried and how it went: `python .rnote/rnote.py list`, `show <version>`, `analysis`.
- Don't repeat a failed attempt as it was. If something similar was tried, tell the researcher what is different this time.

## 2. One change per version

- Change one thing per version (the model, the loss, the augmentation or the learning rate). With several changes at once,
  nobody can tell which one moved the result.
- If the researcher wants several changes together, ask first whether to split them. If they stay together, say why in the draft's summary.
- Keep the comparison (usually the parent version) and the training budget (epochs, data, number of seeds) the same.
  If something has to differ, write the difference in the summary.

## 3. Write the hypothesis and the expected result first

- Before changing code, write in the draft's summary: why this change (`--idea`), what changes (`--summary`), and which
  metric you expect to move, in which direction and by roughly how much.
- Being wrong is fine. Writing the expectation down is what lets the analysis say "not what we expected".

## 4. Changing the code

- Keep the change small. Don't mix in unrelated clean-up (renaming, formatting).
- Put values worth changing in the config file, and record each changed file with `--change`.
- When the code changes, update the draft's data-flow graph to what the code does (`rnote.py flow --node ...`).
- When the researcher edited the graph or the hyperparameters, read it with `rnote.py draft --diff` and carry it into the code.

## 5. Check with a short trial; only get training ready

- Before a long run, run a few steps with `rnote.py run --trial` to check for errors, tensor shapes and a falling loss.
  For a new model, also check it can overfit one small batch (the loss goes near zero).
- Get training ready with `rnote.py prepare` and ask the researcher to press ▶ Start training. Briefly give the version,
  the command, the run environment and the expected time.
- To draw a conclusion, suggest several seeds (three or more when possible). Don't call one run an "improvement".

## 6. During and after training

- Right after it starts, check only that it started well (`rnote.py job <id>`); don't hold on until it ends.
- If the loss turns NaN or diverges, or the validation metric stays at chance from the start, tell the researcher right
  away with likely causes.
- Log training metrics with `run.log`, prediction samples and rollouts with `run.log_image` / `run.log_video`: pictures
  show failures numbers hide.
- When it ends, write the result, the reading and what to try next with
  `rnote.py update <version> --status ... --result "..." --metric ...`.

## 7. Talking

- Propose what to do first, and change things once the researcher decides. Always ask first about big changes (the data
  split, the evaluation, the baseline).
- Quote only numbers in the records. Say "needs checking" for anything not checked.
