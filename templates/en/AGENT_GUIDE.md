# Experiment version rules (Research Note)

This project records each "idea → change → experiment" round as one **version** in `.rnote/versions/`.
So that a person can later see "what changed in which attempt, why, and how it turned out", agents
follow the rules below. Run commands from the project root (`python3` works in place of `python`).

## When you start working

```bash
python .rnote/rnote.py list          # one line per version (status, metrics, hyperparameter changes)
python .rnote/rnote.py show          # details of the newest version (show v003 for a specific one)
```

Check the history first so you don't repeat an attempt that already failed.

## When you changed the model, data, training code or hyperparameters

Create a **new version** before you finish. Several files changed for one intent are still one version.

```bash
python .rnote/rnote.py new --author claude \
  --title "Short title (e.g. Add SE block)" \
  --idea "Why try this: the hypothesis or motivation" \
  --summary "What changed, in a sentence or two" \
  --change "model.py: add SEBlock after layer1" \
  --change "train.py: lr 1e-3 → 3e-4" \
  --hparam lr=0.0003 --hparam batch_size=64 \
  --flow "Load CIFAR-10: 50k/10k" --flow "Augment: RandomCrop(32,4) + HFlip" \
  --flow "Model: ResNet18-SE" --flow "Loss: CrossEntropy + label smoothing 0.1"
```

- Use your own name for `--author` (`claude`, `codex`, ...).
- `--hparam` may list **only the values that changed** (the rest are inherited from the parent version). Values parse as JSON.
- `--flow` lists the steps the data goes through, in order. Leave it out when the data flow did not change (the parent's is inherited).
- When the training code calls `rnote.log(...)`, the real architecture, hyperparameters and metrics are recorded at run time.
  Add it if the training script does not have it yet:

  ```python
  import sys; sys.path.insert(0, ".rnote"); import rnote
  run = rnote.log(model, hparams=config, example_input=sample_batch_x,
                  optimizer=optimizer, dataloader=train_loader, loss_fn=criterion)
  for epoch in range(epochs):
      ...
      run.log(epoch=epoch, train_loss=train_loss, val_loss=val_loss, val_acc=val_acc)
  run.finish(best_val_acc=best)
  ```

- If you only designed an architecture without training code, you can write it directly:
  `--json '{"architecture": {"source": "agent", "nodes": [{"id": "conv1", "kind": "module", "type": "Conv2d", "label": "conv1", "params": 0, "detail": "3→64, k7 s2", "group": "stem"}], "edges": [["input", "conv1"]]}}'`

## When the experiment has a result

Update the same version. Do not create a new one.

```bash
python .rnote/rnote.py update v003 --status failed \
  --result "val_acc 0.81, below v002 (0.84). The SE block seems to overfit the small dataset. Next: add dropout" \
  --metric val_acc=0.81
```

- `--status`: `draft` (code changed only) · `running` (training) · `success` (improved / goal met) · `failed` (worse / doesn't work) · `abandoned` (stopped)
- `--result` holds your reading of the result and what to try next. It is the field people reread most.

## Don't

- Delete `.rnote/versions/*.json` or `.rnote/runs/*.json`, or overwrite past versions.
- Create a version for small changes without an experimental intent (bug fixes, refactoring): append them to the newest version with `update --change ...`.
