# Research Note (Orca plugin)

**English** · [한국어](README.ko.md)

Records each "idea → change → experiment" round of your research as a **version**, and shows each version's
network architecture, data flow, hyperparameters, changes and training curves. What Claude and Codex record while
they work shows up right away. The UI speaks Korean and English; switch with the button at the top right of the
panel or the dashboard.

## Install

Paste the repository URL into the install field under Orca **Settings → Plugins**:

```
https://github.com/koyeongmin/research-note
```

From the command line: `orca plugin install koyeongmin/research-note`. On Windows, [Git](https://git-scm.com/download/win)
must be installed. The plugin asks for: running its worker (Node.js), `storage:own`, `workspace:read` (to find the open
workspace) and `workspace:write` (to open the dashboard file).

## What you get

| Where | What it does |
|---|---|
| **Research Note** panel in the right sidebar | Version timeline, the selected version's summary, status and result notes, project setup, language switch |
| **Research Note dashboard** editor tab (`.rnote/dashboard.rnote`) | Overview · architecture diagram (added/changed/removed vs the previous version) · data flow · hyperparameter table across versions · metric charts |
| Status bar | Newest version and its status (`v004 · Training`); click to open the dashboard |
| `.rnote/rnote.py` in your project | Library for training code + CLI for agents (standard library only) |

## Start recording in a project

- **A project on this computer**: press **Start recording** in the panel.
- **A project on another computer (server)** — when your Orca is connected to a remote Orca server: run once in the
  project folder, in a server terminal:

  ```bash
  git clone https://github.com/koyeongmin/research-note ~/research-note   # once
  python3 ~/research-note/python/rnote.py install . --lang en
  ```

Both create the `.rnote/` folder, the agent guide, rules in `CLAUDE.md` and `AGENTS.md` (a marked section only) and the
dashboard file. The guide and rules are written in the chosen language (`--lang ko|en`; from the panel, the current UI
language). A `.dlvt/` folder from the plugin's old name (DL Version Tracker) is moved to `.rnote/` with its records.

## How records build up (hybrid)

1. **Agents**: before working, Claude and Codex read the history with `python .rnote/rnote.py list`; after changing
   code they record the idea, the reason and the changed files with `rnote.py new`, and when a result is in, its status
   and interpretation with `rnote.py update`. Full rules: [`templates/en/AGENT_GUIDE.md`](templates/en/AGENT_GUIDE.md)
2. **Training code**: one call records the real model architecture (torch.fx), optimizer and dataloader settings, and metrics.

   ```python
   import sys; sys.path.insert(0, ".rnote"); import rnote
   run = rnote.log(model, hparams=config, example_input=x_batch,
                   optimizer=optimizer, dataloader=train_loader, loss_fn=criterion)
   for epoch in range(epochs):
       ...
       run.log(epoch=epoch, train_loss=tl, val_acc=acc)
   run.finish(best_val_acc=best)
   ```
3. **git**: a new version automatically gets the code changes since the previous version (diff stat, changed files).

Records are plain JSON in `.rnote/versions/v001.json` and `.rnote/runs/<id>.json`, so they can live in git with your code.
`dashboard.rnote` is rebuilt from them and is ignored through `.rnote/.gitignore`.

## Demo

```bash
python examples/make_demo.py ~/rnote-demo   # needs PyTorch (CPU is fine), about 20 s
```

It really trains a small CNN and leaves four versions (baseline → SE block → residual + augmentation → wider channels).

## Development

```bash
orca plugin dev load . --approve <fingerprint>   # first time, after reviewing the requested access
orca plugin test . && orca plugin check .
node scripts/embed-assets.mjs                     # after editing python/rnote.py or templates/ (a test checks it)
```

Every UI string goes into [`src/i18n.ts`](src/i18n.ts) in both Korean and English; a missing translation fails the type
check and the tests.

## Limits

- Models torch.fx cannot trace (data-dependent branches, some Transformers) are drawn with layers in call order;
  branches and residual connections may not show.
- Remote projects are view-only through the dashboard; change status and results with `rnote.py update` on the server.
