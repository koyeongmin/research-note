# Research Note (Orca plugin)

**English** · [한국어](README.ko.md)

Gives every Orca project a **research hub**; the aim is to run experiment design → experiments → analysis → paper
writing in one place. Today it has **experiment design** with Claude and Codex (idea meeting, hypothesis, plan,
references), and **experiment records**: each "idea → change → experiment" round becomes a **version** with its
network architecture, data flow, hyperparameters, changes and training curves. The UI speaks Korean and English; switch with the button at the top right of the
panel or the dashboard.

## Install

Paste the repository URL into the install field under Orca **Settings → Plugins**:

```
https://github.com/koyeongmin/research-note
```

From the command line: `orca plugin install koyeongmin/research-note`. On Windows, [Git](https://git-scm.com/download/win)
must be installed. The plugin asks for: running its worker (Node.js), `storage:own`, `workspace:read` (to find the open
workspace), `workspace:write` (to open the research note and dashboard files), `terminal:send` and `terminal:read`
(a short-lived terminal that creates the research note file in a remote project) and `agent:launch` (asking Claude or
Codex).

## What you get

| Where | What it does |
|---|---|
| **Research Note** editor tab (`.rnote/project.rnote`) | The project's research hub. Stage tabs: Design · Experiments · Analysis (planned) · Paper (planned) |
| **Research Note** panel in the right sidebar | Version timeline, the selected version's summary, status and result notes, project setup, language switch |
| **Research Note dashboard** editor tab (`.rnote/dashboard.rnote`) | Overview · architecture diagram (added/changed/removed vs the previous version) · data flow · hyperparameter table across versions · metric charts |
| Status bar | Newest version and its status (`v004 · Training`); click to open Research Note |
| `.rnote/rnote.py` in your project | Library for training code + CLI for agents (standard library only) |

## Open Research Note (experiment design)

Press **Open Research Note** in the panel, **Research Note** in the status bar, or "Research Note: Open" in the command
palette.

- In a project opened for the first time it creates `.rnote/project.rnote` and shows **Start a new research**. Jot down
  your first thought and press **Start an idea meeting with Claude**: Claude (or Codex) drafts a research question and
  ideas right on the screen.
- The start screen also takes a **working title** (optional, change it any time). Leave it empty and the idea meeting
  suggests a few titles too.
- **Suggest titles with AI** at the top writes 3–5 title ideas from what is in the note; click one to make it the title.
- If the file exists, it opens as you left it. Each project keeps its own.
- Design items: research question, goal, success criteria; idea cards (adopt, hold, drop); hypothesis, variables,
  baseline, metrics, data, steps, resources, risks; related work and references. **Everything is optional**; each item
  has **Write/Refine with AI**, and **Let AI fill the blanks** does the rest.
- AI requests start Claude Code or Codex in an Orca terminal (pick at the top right). The agent edits
  `.rnote/project.rnote` directly and the screen follows; items an agent wrote are marked "by Claude".
- **Reset**: **Clear ideas** in the idea meeting, and **Reset design** above the design (clears items, ideas and
  references and goes back to the start screen; the title stays). Both ask once and offer **Undo**.
- **Pick the model and reasoning effort**: the ⚙ button next to the agent picker chooses a model (e.g. Opus 5.5, Fable,
  GPT-6.2-Sol, or type one) and an effort (low to max). Default keeps what Claude Code or Codex is set to; a choice
  applies only to requests started from this screen (Claude Code gets `ANTHROPIC_MODEL` / `CLAUDE_CODE_EFFORT_LEVEL`,
  Codex gets `-m` / `-c model_reasoning_effort`). Codex models come from Codex's own list (the server's, with the helper).
- Edits on the screen are saved with **Ctrl+S (⌘S)**. The file is readable JSON, so it is fine to keep in git.

## Using it on a server (Orca on a server, used from a PC)

When Orca runs on a GPU server and you connect from your PC's Orca, the PC's plugin can't create files or start
Claude/Codex in the server's projects (an Orca limit). So:

1. **PC**: install as usual under Settings → Plugins. The PC plugin draws the screens (Research Note, dashboard, panel).
2. **Server (optional, recommended)**: run once in a server terminal, then approve with the `--approve` command it prints.

   ```bash
   orca plugin install koyeongmin/research-note
   ```

   On the server the plugin acts as a **server helper**: it watches each project's `.rnote/project.rnote`, and when a
   request queued from an AI button on the PC is saved (Ctrl+S, or Auto save in Orca settings) it starts Claude/Codex on
   the server. Its terminal shows on the PC too. Once connected, Research Note shows "Server helper connected" at the top.
3. **Once per new project**: if Research Note opens empty or missing, run the one-line command the panel shows in a
   terminal of that project, then press "Open after creating". A project that already has a note opens straight away
   from any other computer (a laptop, a home PC): it lives in `.rnote/project.rnote` on the server, so you carry on
   where you left off. The command never overwrites an existing file.

Everything works without the helper too: AI requests come as text to copy into a Claude/Codex terminal. When updating,
update both the PC and the server (server: `orca plugin update`); mismatched versions keep working.

Security: a request in the file only runs if it was **made in the last 10 minutes** and carries the helper's
**single-use nonce**, so requests pulled in through git, or old ones, never run. Agents run in ordinary Orca terminals
with your usual permission settings.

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
- The analysis and paper stages are not built yet.
