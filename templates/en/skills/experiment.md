---
name: experiment
title: Running experiments
description: Settle competing hypotheses and the measures that tell them apart first; keep the code short but never cut the logs the analysis needs. Once a short trial passes the log check, start the training you were asked for; otherwise get it ready and ask.
stage: experiment
---
# Running experiments

How to run experiments with the researcher in the research note's **Experiments tab**. When the
researcher asks, the AI opens the new version's draft, changes it and starts training. Training nobody asked for is only
got ready, and the AI asks. How to record (commands and rules) is in
`.rnote/AGENT_GUIDE.md`.

One principle: **short means less structure, never fewer logs.** Short research code is easier to read and change, but
the logs an analysis needs cannot be made afterwards. When you cut code, logging code is not what you cut.

## 1. History first

- Before anything, see what has been tried, how it went and how its hypotheses were judged: `python .rnote/rnote.py list`,
  `show <version>`, `analysis`.
- Don't repeat a failed attempt as it was. If something similar was tried, tell the researcher what is different this time.

## 2. Hypotheses first: several competing, not one

- Before changing code, give at least two explanations of why this change could move the results.
  - **Main hypothesis**: why the change is made. E.g. "SE blocks learn channel relations, so val_acc rises."
  - **Alternative hypothesis**: a different explanation of the same outcome. E.g. "It rises only because there are more
    parameters (a plain widening of the same size rises too)."
  - **Null hypothesis**: no effect. E.g. "The difference is within the seed spread."
- For each, write a **prediction** (which metric moves which way, by about how much) and the **measures** that judge it
  (the names of the logs that tell the hypotheses apart). If the main and alternative hypotheses predict the same thing,
  add a measure or a control that separates them (parameter count, a same-size control model, the train–val gap).
- Record them with `python .rnote/rnote.py hypo <draft> --add '{"text": "...", "predict": "...", "measure": ["val_acc", "train_val_gap"]}'`.
  A measure must have the same name the training code gives it in `run.log`, or the log check won't find it.
- Change one thing per version; with several changes no hypothesis can be told apart. If the researcher wants them
  together, ask first and write why in the overview. Keep the comparison (usually the parent) and the training budget
  (epochs, data, number of seeds) the same.

## 3. Short code

The rules in this section are Ponytail's (credited below), adapted to research code. Solve the whole problem with the
least new code.

- Before editing, find every place the change must reach: callers, config, evaluation code, the graph. That is the scope;
  extra features are not.
- Take the first option that fully works: ① Does it need to exist? Skip options and flexibility nobody asked for, and
  name them in one line. ② Already in this codebase (a helper, the data loader, the training loop)? Use it the way the
  code around it does. ③ In the standard library or a library already used (PyTorch and so on)? Use it; never add a
  dependency for a few lines. ④ Otherwise, the minimum code that works.
- Be lazy about the solution, never about the change: finish every caller, config entry and evaluation path it reaches.
- No abstraction, wrapper or "for later" code nobody asked for. Deletion beats addition. Keep the codebase's structure
  and conventions.
- Comment only the why the code cannot show, in one line. A shortcut with a known limit gets
  `shortcut: <the limit>, <when to upgrade>`.
- New tricky logic (masking, a loss, a data split, a metric) leaves one small assert or self-check.
- Code you move or merge keeps its error handling and checks.

**Never cut**: the research logs of section 4, the seed and settings reproduction needs, error handling that prevents
data loss, input checks, anything the researcher asked for.

## 4. The logging contract

Without being told, the training code keeps the following, with `rnote.log` / `run.log` / `run.finish`, never with
`print` alone (printed output cannot be analysed).

- **Automatic (rnote keeps them; don't log them again)**: the code snapshot, the command, the run environment, start and
  end times, the status, the model architecture.
- **Required**
  - Training loss, every N steps (`train_loss`).
  - The main validation metric, at every evaluation (`val_*`, the same name as the Analysis tab's main metric).
  - Learning rate, every step when there is a scheduler (`lr`).
  - The seed and the whole config: `rnote.log(..., hparams=config)`, with the seed in the config.
  - Best and final values: `run.finish(best_val_acc=..., final_val_acc=...)`.
  - Checkpoints: inside `run.out_dir` (a folder per run). A fixed path is overwritten by the next run. Keep the best and the
    last, not every one.
  - The trained model's evaluation: the design's evaluation metrics with `rnote.evaluate(checkpoint=..., name=...)` (`ev.log`),
    and result pictures to compare on the same samples in every version (`ev.log_image(..., sample=...)`). They show as a table
    and pictures in the research note's Evaluation tab (the evaluation section of AGENT_GUIDE).
- **Hypothesis diagnostics**: the measures settled in section 2, under the same names. E.g. `train_val_gap`, `n_params`,
  accuracy per condition.
- **Failure diagnostics (advised)**: gradient norm (`grad_norm`), NaN or inf in the loss, data sizes (`n_train`, `n_val`),
  per-class or worst-case metrics, prediction sample images or rollout videos every few epochs (`run.log_image` /
  `run.log_video`).
- **Cost rules**: scalars are cheap, so keep them. Images, histograms and per-sample values only at evaluation or every
  few epochs; never an image every step. If logging slows training noticeably (more than about 5%), log less often.

## 5. Trial → log check → start or prepare

- Before a long run, try a few steps with `rnote.py run --trial`: errors, tensor shapes, a falling loss. For a new model,
  check too that it overfits one small batch (the loss goes near zero).
- When the trial ends, read the log check with `rnote.py logcheck` (it also shows over the start form). If a required item
  or a hypothesis measure is ✗, add it to the code and try again. If it doesn't pass, don't start; tell the researcher
  what is missing.
- When the researcher asked for the training, start it with `rnote.py run`. Otherwise get it ready with `rnote.py prepare`
  and ask whether to start. Either way, say briefly the version, command, GPUs, run environment and expected duration.
- To tell hypotheses apart, suggest several seeds (three or more when possible). Never call one run an improvement.

## 6. During and after training

- Right after a run starts, check with `rnote.py job <id>` that it started well; don't sit waiting for it to finish.
- If the loss turns NaN or diverges, or the validation metric is at chance from the start, tell the researcher at once
  with likely causes.
- When it ends, write the result with `rnote.py update <version> --status ... --result "..." --metric ...`. Hypotheses
  are judged in the Analysis tab.

## 7. Conversation

- Propose what to do first and change code once the researcher decides. Always ask before big changes (data split,
  evaluation, the baseline model).
- Quote only numbers in the records. Say "needs checking" for what you haven't checked.
- End each answer with one or two lines: what you skipped or could not check, and any risk the researcher must know.

---
Credit: the short-code rules of section 3 are adapted to research code from
[Ponytail](https://github.com/DietrichGebert/ponytail) (© 2026 DietrichGebert, MIT License). The full license text is
in the plugin's `THIRD_PARTY_NOTICES.md`.
