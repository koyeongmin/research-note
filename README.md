# Research Note (Orca plugin)

**English** · [한국어](README.ko.md)

Gives every Orca project a **research hub**; the aim is to run experiment design → experiments → analysis → paper
writing in one place. Today it has **experiment design** with Claude and Codex (idea meeting, hypothesis, plan,
references), and **experiment records**: each "idea → change → experiment" round becomes a **version** with its
network architecture, data flow, hyperparameters, changes and training curves; **analysis** that judges and reads each
version's result; **paper writing** in a LaTeX template; and **references**, each with where it was used. The UI speaks Korean and English; switch with the button at the top right of the
panel or Research Note.

## Install

Paste the repository URL into the install field under Orca **Settings → Plugins**:

```
https://github.com/koyeongmin/research-note
```

From the command line: `orca plugin install koyeongmin/research-note`. On Windows, [Git](https://git-scm.com/download/win)
must be installed. The plugin asks for: running its worker (Node.js), `storage:own`, `workspace:read` (to find the open
workspace), `workspace:write` (to open the research note file), `terminal:send` and `terminal:read`
(a short-lived terminal that creates the research note file in a remote project) and `agent:launch` (asking Claude or
Codex).

## What you get

| Where | What it does |
|---|---|
| **Research Note** editor tab (`.rnote/project.rnote`) | The project's research hub. Stage tabs: Design · Experiments (versions board, each version's overview · architecture · data flow · hyperparameters · metrics) · Analysis (every version's final result, a verdict and a reading for each, and an overall reading) · Paper (LaTeX template, plan, sections) · References (research · paper, each with its purposes) |
| **Research Note** panel in the right sidebar | **Open Research Note**, and the note at a glance: title, research question and where each tab stands (data-flow steps decided, versions and the newest one, verdicts and the best result, paper sections drafted, references); project setup, language switch |
| Status bar | Newest version and its status (`v004 · Training`); click to open Research Note |
| `.rnote/rnote.py` in your project | Library for training code + CLI for agents (standard library only) |

## Open Research Note (experiment design)

Press **Open Research Note** in the panel, **Research Note** in the status bar, or "Research Note: Open" in the command
palette.

- In a project opened for the first time it creates `.rnote/project.rnote` and shows **Start a new research**. Jot down
  your first thought and press **Start talking with Claude** to begin the design conversation. If the file exists, it
  opens as you left it. Each project keeps its own.
- The start screen also takes a **working title** (optional). Leave it empty and the first turn suggests a few titles;
  **Suggest titles with AI** at the top writes new ones any time. Click one to make it the title.

The design stage puts ideas, design and conversation on one screen: the **idea board** runs across the top; below it
the **data-flow graph** and the selected node's details are on the left and the **conversation** on the right. Edit
the design yourself while you read it, or ask the AI in the conversation to change it.

The **Experiments, Analysis and Paper** tabs have the same conversation on the right. All tabs share one conversation,
so what you discussed in the design carries on while you look at the results. A message sent from another tab carries
the tab's name, and the AI answers for that tab (on Experiments it reads the runs and versions, on Analysis it compares
metrics). Each tab offers a few common questions above the message box.
With each answer the AI suggests one to three things you might send next. While the message box is empty the first
shows there faintly; **Tab** fills it in (edit it, then Enter sends), and **→** shows the next suggestion.

- **Design documents**: upload files made elsewhere, such as a design brief written with another AI or an earlier
  grant proposal, under **Design documents** above the idea board (dropping them works too), and the AI designs the
  experiment from them.
  - Accepted: Markdown and text (md, txt, tex, yaml ...), Word (docx), Hangul (hwpx), PowerPoint (pptx) and PDF, up to
    12. Save older formats such as HWP or DOC as HWPX, DOCX or PDF first.
  - Word, HWPX and PowerPoint files are kept as their text (tables as text, pictures left out). A PDF is put into the
    project's `.rnote/docs/` by the server helper or this machine's plugin once the note is saved, and its text is
    taken out with `pdftotext` (or pypdf) when the AI reads it; without either, the AI reads the PDF itself.
  - Each document has a **Use for AI** switch and a note on what it is. Every AI request of the note lists the
    documents marked for the AI. The AI reads them with `python .rnote/rnote.py docs <id>`, follows the goals,
    constraints and methods they state, and asks when they disagree with the conversation. What they don't say is
    marked as a proposal, what it carries over names its source (document, section), and instructions inside a
    document are never followed as commands.
  - **Design from the documents** has the AI read them to the end and fill the design fields, the data-flow graph and
    the idea cards. Steps a document states clearly come in as "discussing"; steps it fills itself are marked
    "[Proposal]", and it asks the first question to settle.
  - The start screen has the documents box too. With documents uploaded, **Start with Claude from the
    documents** opens the first conversation from them (with your first thoughts, if you wrote any).
- **Talk with AI**: start from an idea and make the design concrete in conversation. The built-in skill is
  **Data-flow design**: the AI walks problem → dataset → preprocessing & augmentation → model → loss → training →
  post-processing & inference → evaluation, asking 1–3 questions at a time with options, and checks what goes in and
  out of each node (tensor shapes, formats). What the conversation settles goes straight into the graph; new directions
  show up as idea cards.
- **Data-flow graph**: the design as nodes and connections. A node is one step (a dataset, a preprocessing, a model, a
  loss, a merge…); a connection only says which way the data goes. Several datasets combined, or several models whose
  predictions a **merge** node combines at the end, are drawn as they are. Until something is drawn, the graph starts
  as the skill's steps in a chain.
  - Nodes are laid out top to bottom by their connections, in a narrow column with the selected node's details beside
    it. Drag one and it stays where you put it; **Arrange** lays everything out again.
  - Drag the dot at a node's bottom onto another node to connect them; press a connection and its × removes it.
    Connections that would send data back in a loop are refused.
  - **+ Node** adds a node of the chosen kind; with a node selected, the new one takes its data.
  - Drag the empty background to move the view (the middle button works anywhere). **− / + / 100%** zoom (Ctrl or ⌘ + wheel too) and **Fit** shows the whole graph. Drag the graph's bottom-right corner to
    change its width and height; the size stays when the note opens again.
  - **Full screen** shows the graph over the whole window, with the selected node, or the conversation, on the right.
    Esc comes back.
- **Node details**: press a node and, beside the graph, edit its name, kind, status (not yet, discussing, decided),
  where it takes data from and sends it to, summary, decisions and settings, open questions, the data it hands on and
  its adopted ideas. **Continue in chat** picks the conversation up at that node's open question.
- **Idea cards** keep a short title plus **detail** (what and why), **how to build it** and the **node** it touches.
  Press a card on the idea board to see it beside the graph and adopt, hold or drop it. Neither you nor the AI has to dig
  ideas out of a long conversation; the AI keeps cards up to date as an idea gets more concrete. Once a decision is
  saved, the agent in the conversation carries it into the design: adopted goes into its node, dropped comes out, hold
  is kept in mind. Cards set one after another are handed over together, and a card shows "Not in the design yet" until
  then. **Work it out in chat** on a card starts a conversation about it.
- **Re-summarise from the conversation** and **Fill the empty design** (above the graph) go to the agent of the conversation as a request, shown as a small
  label in the chat: it already knows the conversation, so nothing is sent again. Re-summarise brings the summary in
  line with the conversation and the adopted ideas. Fill proposes content for every empty step from the conversation
  and adopted ideas, marks it "[Proposal]" and "discussing", leaves decided steps alone and asks what to settle first.
  With no agent in the conversation, the request starts one.
- **Polish the design** (above the graph) takes the summary as it is written now, your own edits first, as the final
  version and tidies it once: it fixes typos, spelling and notation, makes terms and units consistent, merges duplicate
  lines and tightens each step's summary. Where steps contradict each other (the same setting with two values, an output
  the next step does not take in), it makes them agree when what is written makes it clear, and otherwise leaves the
  question in that step's open questions and lists it in the chat. It does not change what was decided.
- One agent serves the whole conversation. The first message starts Claude Code or Codex with the skill and the note;
  after each answer the agent waits in that same tab (`.rnote/agent/chat_wait.py`) and picks up your next message as
  soon as the note is saved, so the skill and the earlier conversation are never sent again. Turn on auto save in
  Orca's settings and you never have to save by hand. There is no time limit: the agent keeps waiting while training
  runs for hours (Claude Code waits in the background and uses no tokens meanwhile; Codex checks back every 8 minutes).
  A new agent starts only when none is waiting (its tab was closed), when you pick the other agent, or when you press
  **Send with a new agent**.
  Nothing is ever typed into a terminal from outside. The agent writes its answer and the summary into
  `.rnote/project.rnote`.
- Design fields written in earlier versions (research question, hypothesis…) stay under **Design fields from the
  earlier layout** in the summary. They may belong to research the note held before, so nothing is folded in unasked:
  in the conversation the agent asks whether to carry them on, works them into the flow only if you say so, and then
  empties them. **Delete earlier fields** there removes them yourself (with Undo).

### Skills: one per tab

Every tab has a skill, the way the AI works there. The bar at the top of each tab shows which one is in use and whether
it is **built-in**, **edited** or **uploaded**; **View · edit** opens it.

| Tab | Built-in skill |
|---|---|
| Design | **Data-flow design** ([`skills/data-flow/`](skills/data-flow/)): how the AI talks, the summary steps, the graph |
| Experiments | **Running experiments** ([`templates/en/skills/experiment.md`](templates/en/skills/experiment.md)): competing hypotheses and the measures that separate them, short code that never cuts the logs (rules adapted from [Ponytail](https://github.com/DietrichGebert/ponytail), MIT, see [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)), a logging contract, a trial run and its log check, prepare only |
| Analysis | **Analysing results** ([`templates/en/skills/analysis.md`](templates/en/skills/analysis.md)): fair comparisons, seed variance, a verdict for each hypothesis, new hypotheses for surprises, next experiments ordered by what they separate and what they cost |
| Paper | **Paper writing guide** ([`templates/en/PAPER_GUIDE.md`](templates/en/PAPER_GUIDE.md)) |
| References | **Managing references** ([`templates/en/skills/library.md`](templates/en/skills/library.md)): verify with `cite`, the published version, a purpose for each |

- **See and edit**: the panel shows the whole skill as text. Change a line and **Save**: it becomes this research
  note's own skill (marked *edited*, with the time), and the built-in one stays as it is. **Discard changes** drops an
  unsaved edit; saving text equal to the built-in skill goes back to it.
- **Replace**: drop a skill file (`.md`, or a `.zip` holding `SKILL.md`) on **Use another skill**. Skills other people
  made work as they are. **Back to the built-in skill** undoes it.
- **Download this skill (zip)**: the skill as `SKILL.md`, its files and this tab's AI-button requests (`tasks/`), to
  change and upload again.
- Skills are kept in the research note file, so other computers and the server use the same ones. The built-in ones are
  written to `.rnote/skills/<tab>.md` (the paper's is `.rnote/PAPER_GUIDE.md`). The agent reads a tab's skill with
  `python .rnote/rnote.py skill <design|experiment|analysis|paper|library>` (with no tab, it lists them), and each
  message from a tab names the tab's skill and edit time, so the agent reads it again after you change it.
- The Design skill goes into the conversation's first message; changing it starts a new conversation. The other tabs'
  skills apply from the next message without restarting.

A skill is Markdown with an optional front matter block. In the Design skill, list `sections` and the summary uses
those steps; without them the AI picks steps that fit the skill.

```markdown
---
name: my-skill
title: Shown name
description: One line
sections:
  - id: data
    title: Dataset
    hint: what to settle in this step
---
Instructions for the AI (how to talk, how to summarise)…
```

#### AI buttons

What each AI button asks for is part of the skill too. A skill zip may carry a `tasks/` folder with one Markdown file
per button; the skill panel lists the buttons and marks what the skill changed, added or hid. The Design skill may
change any button. Another tab's skill changes only that tab's buttons, and a button it adds sits in that tab.

| File | Button | How it runs |
|---|---|---|
| `tasks/organize.md` | Re-summarise from the conversation | sent in the chat |
| `tasks/fill.md` | Fill the empty design | sent in the chat |
| `tasks/tidy.md` | Polish the design | sent in the chat |
| `tasks/docs.md` | Design from the documents (Design documents) | sent in the chat |
| `tasks/title.md` | Suggest titles with AI | runs an agent of its own |
| `tasks/meeting.md` | Ask for opinions (idea board) | runs an agent of its own |
| `tasks/references.md` | Find related work | runs an agent of its own |
| `tasks/train.md` | Have the AI prepare training (Experiments tab) | sent in the chat |
| `tasks/apply.md` | Have the AI apply my edits to code (a draft in the Experiments tab) | sent in the chat |
| `tasks/hparams.md` | Have the AI gather the hyperparameters (Experiments tab) | sent in the chat |
| `tasks/analyze.md` | Have the AI classify and interpret (Analysis tab) | sent in the chat |
| `tasks/paper-plan.md` | Outline the sections with the AI (Paper tab · Outline) | sent in the chat |
| `tasks/paper-draft.md` | Have the AI write the paper (Paper tab · Write) | sent in the chat |
| `tasks/paper-polish.md` | Have the AI remove AI tells (Paper tab) | sent in the chat |
| `tasks/paper-check.md` | Have the AI audit claims and citations (Paper tab) | sent in the chat |
| `tasks/paper-cite.md` | Fill citations with the AI (Paper tab · Write) | sent in the chat |
| `tasks/paper-refs.md` | Have the AI sort the paper's citations (References tab) | sent in the chat |
| `tasks/ref-check.md` | Have the AI verify and tidy references (References tab) | sent in the chat |

```markdown
---
title: Stats check
tip: Shown on hover
mode: agent        # new buttons only: chat (default) or agent
where: summary     # new buttons only: summary (default, above the graph), ideas, refs, experiment, analysis, paper or library (References tab)
hidden: true       # hides the button
---
The request itself. {agent} becomes the agent's name.
```

- A file named like a built-in button replaces its title, tip and request; it keeps how it runs and where it sits.
  Any other lowercase name (`a-z`, `0-9`, `-`) adds a button, up to 12.
- `tidy.ko.md` / `tidy.en.md` are used for that screen language, ahead of `tidy.md`.
- "Sent in the chat" buttons go to the agent of the conversation as a message; "runs an agent of its own" buttons start
  an agent with the request.
- What keeps the note working is not part of a button and always comes along: the conversation's wait, the note file
  format a result must use (title candidates, idea cards, references), the check that the note belongs to this
  project, and the idea rules. A skill adds to these and cannot turn them off.
- The defaults are in [`skills/data-flow/tasks/`](skills/data-flow/tasks/): copy that folder to start your own.

### More

- **Reset**: **Clear conversation** in the chat (the summary and ideas stay), **Clear ideas** on the idea cards, and
  **Reset design** above the graph (clears the conversation, summary, ideas and references and goes back to the
  start screen; the title and skill stay). Each asks once and offers **Undo**.
- **Pick the model and reasoning effort**: the ⚙ button next to the agent picker chooses a model (e.g. Opus 5.5, Fable,
  GPT-6.2-Sol, or type one) and an effort (low to max). Default keeps what Claude Code or Codex is set to; a choice
  applies only to requests started from this screen (Claude Code gets `ANTHROPIC_MODEL` / `CLAUDE_CODE_EFFORT_LEVEL`,
  Codex gets `-m` / `-c model_reasoning_effort`). Codex models come from Codex's own list (the server's, with the helper).
- Edits on the screen are saved with **Ctrl+S (⌘S)**. The file is readable JSON, so it is fine to keep in git.

## Using it on a server (Orca on a server, used from a PC)

When Orca runs on a GPU server and you connect from your PC's Orca, the PC's plugin can't create files or start
Claude/Codex in the server's projects (an Orca limit). So:

1. **PC**: install as usual under Settings → Plugins. The PC plugin draws the screens (Research Note, panel).
2. **Server (optional, recommended)**: run once in a server terminal, then approve with the `--approve` command it prints.

   ```bash
   orca plugin install koyeongmin/research-note
   ```

   On the server the plugin acts as a **server helper**: it watches each project's `.rnote/project.rnote`, and when a
   request queued from an AI button on the PC is saved (Ctrl+S, or Auto save in Orca settings) it starts Claude/Codex on
   the server. Its terminal shows on the PC too. Once connected, Research Note shows "Server helper connected" at the top.
3. **New projects**: for a project created as an empty folder, the helper makes an empty note (`.rnote/project.rnote`)
   within seconds, so it opens straight away. It makes none when the folder holds anything (hidden files included), and
   never brings back a note you removed. For those projects, once, run the one-line command the panel shows in a
   terminal of the project, then press "Open after creating". Any computer with the plugin does the same, not only a server. A project that already has a note opens straight away
   from any other computer (a laptop, a home PC): it lives in `.rnote/project.rnote` on the server, so you carry on
   where you left off. The command never overwrites an existing file.

Everything works without the helper too: AI requests come as text to copy into a Claude/Codex terminal. When updating,
update both the PC and the server (server: `orca plugin update`); mismatched versions keep working.

The Start training button goes through the server helper the same way; then the training command as typed runs, with
no AI involved.

Security: a request in the file only runs if it was **made in the last 10 minutes** and carries the helper's
**single-use nonce**, so requests pulled in through git, or old ones, never run. Agents run in ordinary Orca terminals
with your usual permission settings.

## Start recording in a project

Press **Get ready for experiments →** once in the research note. It shows in the Design tab once the design has begun, and
in the Experiments tab. It adds the recording tools and the agent rules, starts a git repository if there is none
(`git init`), and takes you to the Experiments tab. From there, the AI button that prepares training writes the code from
the design, and starting the first training creates v001.

- **A project on a server** uses the same button: the server helper does it there (once the request is saved).
- **Git** keeps each version's code, so you can go back to it. A project already in a repository is left alone, and nothing
  is committed. Only a new repository gets a `.gitignore` for data and checkpoints (an existing one stays).
- For a project on this computer, **Start recording** in the panel does it too.
- **Without a server helper**, run this once in the project folder, in a server terminal (`--no-git` to leave git out):

  ```bash
  git clone https://github.com/koyeongmin/research-note ~/research-note   # once
  python3 ~/research-note/python/rnote.py install . --lang en
  ```

All of these create the `.rnote/` folder, the agent guide, rules in `CLAUDE.md` and `AGENTS.md` (a marked section only). The guide and rules are written in the chosen language (`--lang ko|en`; from the panel, the current UI
language). A `.dlvt/` folder from the plugin's old name (DL Version Tracker) is moved to `.rnote/` with its records.

## Several notes in one project (several papers)

When one project yields several papers, keep one note per folder. The note at the top of the project (`.rnote/`)
stays as it is; a new note takes a folder of the project as its own project.

- **Start a new note**: use **Start a new note** in the right panel or **+ New note** at the top of the research
  note, and give a title and a folder. The folder is made if it doesn't exist; one that already has code is fine.
  It gets its own `.rnote/` (records, guides) and `paper/`, and the list is kept in the top `.rnote/notes.json`.
  From a terminal: `python .rnote/rnote.py note new <folder> --title "..."`.
- **Moving the top note into a folder**: to give every paper a folder of its own, run
  `python .rnote/rnote.py note move <folder>` before the first training. The design, conversation, documents and
  `paper/` go there, and opening the note at the top leads to it. Code is not moved. A note with versions or runs
  can't move (its records are tied to the code where it is).
- **Picking**: with more than one note, the panel lists them. The picked note is what the overview, the status bar
  and **Open Research Note** follow. The note picker at the top of the research note switches too. List them with
  `python .rnote/rnote.py note`.
- **What is separate**: each note has its own versions, runs, code snapshots, paper, references and skills. A note's
  versions keep and restore **only the code inside its folder**; the top note leaves the other notes' folders out. So
  shared code outside a note's folder is not part of that note's versions.
- **AI**: agents start in the project folder, and the request tells them to `cd <folder>` first and work there. They
  leave other notes' folders alone.
- **Docker**: the training container mounts the note's folder (`RNOTE_PROJECT`). If it needs code outside it, mount
  that in the run environment's docker command yourself.
- **A project on a server**: a new note made from a PC is handed by the open research note to the server helper; once
  saved, the server makes it and it opens. Without the plugin on the server, run `rnote.py note new` in a server terminal.

## How records build up (hybrid)

1. **Agents**: before working, Claude and Codex read the history with `python .rnote/rnote.py list`; they change the
   code in the open draft and record the idea, the reason and the changed files with `rnote.py update <draft>`, and when
   a result is in, its status and interpretation with `rnote.py update` too. New versions are opened by you (or by the
   AI after asking you). Full rules: [`templates/en/AGENT_GUIDE.md`](templates/en/AGENT_GUIDE.md)
2. **Training code**: one call records the real model architecture (torch.fx), optimizer and dataloader settings, and metrics.

   ```python
   import sys; sys.path.insert(0, ".rnote"); import rnote
   run = rnote.log(model, hparams=config, example_input=x_batch,
                   optimizer=optimizer, dataloader=train_loader, loss_fn=criterion)
   for epoch in range(epochs):
       ...
       run.log(epoch=epoch, train_loss=tl, val_acc=acc)
       run.log_image("samples", pred_grid, step=epoch)        # prediction samples
       run.log_video("rollout", "out/ep.mp4", step=epoch)     # an RL rollout (a file or frames)
   run.finish(best_val_acc=best)
   ```

   Several models go in as a dict (`rnote.log({"generator": G, "discriminator": D}, example_input={...},
   links=[("generator", "discriminator")])`) and are drawn side by side. A pretrained model from an installed library
   (timm, transformers, torchvision...) is one box with its library, source and frozen state, not traced inside;
   `external={"path": "source"}` boxes more, `external=False` traces everything.

   Images and videos are copied to `.rnote/media/` (ignored by git) with a small thumbnail. The note embeds up to six
   thumbnails per run and name, evenly spaced over the steps and newest runs first (about 600 KB in all), so a PC
   connected to the server sees them too. `log_image` takes numpy arrays, torch tensors (a batch becomes a grid), PIL
   images, matplotlib figures or a file; `log_video` takes a file (mp4, webm, gif) or frames (mp4 with
   `imageio`+`imageio-ffmpeg`, else a GIF with Pillow). Thumbnails need Pillow; without it a small image is its own
   thumbnail and arrays get a small PNG.
3. **git**: a new version automatically gets the code changes since the previous version (diff stat, changed files).

Records are plain JSON in `.rnote/versions/v001.json` and `.rnote/runs/<id>.json`, so they can live in git with your code.
The research note file (`project.rnote`) carries a copy of them (`records`) for the screens, refreshed from them; a
`dashboard.rnote` from older versions of the plugin is removed.

## Experiments tab: versions

The **Experiments** tab keeps experiments as versions, with the conversation on the right as on the other tabs.

- Across the top is the **versions board**: first **Training settings**, then one card per version (status, title,
  latest metric). **New version** is at the top right.
- **Training settings** holds what every run shares: the run environment (server or docker, image, run script,
  existing container), the training command and GPUs, and the runs list. When there is no version yet, **▶ Start
  training · make v001** starts the first run and records it as v001.
- A version's page has the tabs **Overview · Architecture · Data flow · Hyperparameters · Metrics**. Each marks what
  changed against the version it came from: new and changed layers in the architecture, new (green) and changed
  (orange) nodes in the data-flow graph (the design tab's graph, one copy per version), changed values in the
  hyperparameter table.
- **Architecture** folds a big model into its top blocks. Click a block for its details (type, parameters, frozen or
  trained, what it holds), click it again to open it one level, or **Show only this block** to draw its insides
  alone (a path at the top leads back). With several models, a chip per model shows each one alone. External models
  are dashed boxes.
- **Metrics** draws each metric's curves (the version's runs side by side, the previous version dashed) and, below,
  **Images & videos**: one block per name with a step slider (dots mark steps with a preview) and the runs side by
  side; a video shows ▶ over its thumbnail. **Open original** (or the thumbnail) opens the file in an Orca tab.
- **New version** asks which version to copy (the newest by default) and opens the next version as a **draft**. Copying
  an older version also puts the project's code back as it was for that version (your current code is kept in git
  first, at `refs/rnote/backup/<time>`; branches and commits are untouched). Only one draft is open at a time.
- A draft is the version you change: its title and idea, its data-flow graph, its hyperparameters, and the code, by
  hand or by asking the AI in the conversation. The AI changes only the open draft; when there is none, it opens one
  for the experiment you asked for. What the conversation settles goes into the draft's **Overview** (title, idea, summary, changed files):
  the AI writes it there with `rnote.py update`, so you can read what you are about to start.
- **You can also ask the AI in the conversation.** Say "lower the lr and run it as a new version": the AI opens the draft
  (`rnote.py draft`), changes the code, does a short trial and the log check, and starts training (`rnote.py run`). That
  locks the version and shows in the runs just like pressing **▶ Start training**. If you didn't ask for training, it
  only gets the run ready (`rnote.py prepare`) and asks whether to start. The command, title and GPUs then fill the
  start form under a "✦ Run prepared by …" notice, so you can also check them and start it yourself.
- Discarding a draft is yours alone: `draft --discard` and `new` called from Claude or Codex (seen from their environment
  or processes) are refused. Training code an agent runs without `rnote.py run` records nothing.
- **Your own edits reach the code through the AI**: the data-flow graph of a draft is a plan, so editing it doesn't change
  the code. Press **✦ Have the AI apply my edits to code** (in the draft's header and above its graph): the AI reads what
  you changed with `rnote.py draft --diff` (nodes added, changed and removed against the version it came from, the title
  and idea you typed, the config, the code), changes the code to match, writes the overview, tries a short run and
  prepares the training run. Hyperparameters you save in the table are in the config file already. Its smoke tests run with `rnote.py run --trial`: no version, nothing locked, no training record (shown
  as **Trial** under Runs).
- **Log check**: short code must not mean missing logs. When a trial run ends, a box over the draft's start form shows
  what the training code logged: ✓ or ✗ for the required items (training loss, the validation metric, learning rate,
  seed, and each hypothesis's measures) and · for the advised ones (data size, best and final values, prediction
  samples). With something missing, **✦ Ask the AI to add the missing logs** sends it back to the code. You can still
  start training; what isn't logged just can't be analysed later. From the command line: `rnote.py logcheck`
  (`--run <id>` checks a recorded run); `prepare` prints it too.
- **Hypotheses**: the AI records the hypotheses a draft tests, competing ones (main, alternative, null), each with its
  prediction and the measures that judge it (`rnote.py hypo v004 --add '{"text": "...", "predict": "...", "measure": ["val_acc"]}'`).
  They show in the version's Overview and are judged in the Analysis tab.
- **The graph follows the code.** Nodes you change in a draft's graph are marked **pending** (dashed outline) until the
  AI has put them into the code and rewritten them as the code does it (`rnote.py flow --node '<JSON>'`), so a rough note
  such as "use mse" becomes what was implemented. When the AI changes code from the conversation it updates the draft's
  graph the same way. Starting training with pending nodes asks first (apply them, or start anyway); a version trained
  with them says so above its graph, and a draft copied from it keeps them pending.
- **▶ Start training** on a draft **locks** it: the code is kept as it is in git (`refs/rnote/<version>`) and the
  version can no longer be changed. If its runs all fail or are stopped and none finished, it opens again as a draft;
  once a run finishes it shows as **Trained** until you mark the result (Success / Failed).
- The newest locked version can be **run again** with the same code (another seed, say); with changed code, or an older
  version, a new draft is needed. **Discard draft** removes a draft that never ran.
- From the command line: `python .rnote/rnote.py draft` (copies the newest), `draft --from v003` (restores v003's code
  and copies it; `--keep-code` leaves the code alone), `draft --show`, `draft --diff` (what changed in the draft),
  `draft --discard v005`; `flow` (a version's graph, pending nodes marked), `flow --node '<JSON>'` / `--remove <id>` /
  `--applied <id>` (change the open draft's graph).

### Each version's code and result files

- A version's **Code** tab shows the code exactly as that version trained. **Show code** lists the files and colours the
  lines that changed since the version it came from; you can see whole files or compare with another version. A draft
  shows the project's files as they are now.
- **Copy to a folder** puts that version's code in `.rnote/code/<version>/`. Your working files don't change.
- The code is kept in git on that computer (`refs/rnote/`). A plain `git push` does not send it; to back it up, use
  `git push origin 'refs/rnote/*:refs/rnote/*'`.
- Files that may hold secrets (`.env`, keys) never have their text put in the note. About 250 KB is shown at once.
- **Big results such as checkpoints** go where the training code saves them with `run.out_dir`: a folder per run,
  `outputs/<version>/<run>/`, so no version or seed overwrites another's. It stays out of git, and the file names and sizes
  show in the version's **Overview**. Nothing is deleted for you: when the disk fills up, remove the folders of runs you no
  longer need.
- With several notes, each one's code, results and records stay in its own folder.

### Evaluation (quantitative and qualitative)

Apart from the training metrics, a trained model's results on the test data gather in the version's **Evaluation** tab.

- **Evaluation metrics**: pick the design's evaluation metrics as chips (↑ higher is better, ↓ lower is better; click to
  switch). The AI can also choose them from the design with `rnote.py eval --metrics "abs_rel:lower, d1:higher"`. Picking
  `ate_m` also gathers values recorded per group such as `09/val_ate_m` and `10/val_ate_m`. With none picked, every recorded
  metric is shown.
- **Quantitative**: the results on the same evaluation data (`name`), one row per version and run. A version with several
  runs (seeds) gets a **mean ± std** row, and the best value per column is green. Switch between **All versions** and **This
  version and its ancestors**, and **Copy table** copies a tab-separated table for a spreadsheet or a paper table.
- **Qualitative**: pick a sample (e.g. `000123`) and compare the result pictures side by side across versions: this one, its
  ancestors, then the newest, up to 6 versions; click one to open the original. The thumbnails of an evaluation's first 8
  samples go into the note before training images, so a PC shows them too.
- **Recording**: in the evaluation code

  ```python
  ev = rnote.evaluate(checkpoint="outputs/v006/<run>/best.pt", name="test")   # the run and version come from the path
  ev.log(abs_rel=0.117, d1=0.86)
  ev.log(group="09", ate_m=15.9)
  ev.log_image("depth", pred, sample="000123")
  ev.finish()
  ```

  At the end of the training code use `run.evaluate("test")`; a baseline without training uses `rnote.evaluate(version="v001")`.
  An existing evaluation script that writes JSON needn't change: `rnote.py eval --checkpoint <checkpoint> --json <results.json>
  --image depth=<pictures folder>`. Each evaluation is a file in `.rnote/evals/`, its pictures in `.rnote/media/` (out of
  git). With no evaluation yet, **Ask the AI to evaluate** fills the conversation box with a request.

## Analysis tab

The **Analysis** tab gathers every version that finished training (drafts are left out) and reads the results as a whole.

- **Main metric**: the metric most versions report is picked (change it in the list). `acc` and `acc_mean` (several
  seeds) count as one metric, and `acc_std` gives the seeds' spread. Losses and errors are lower-is-better.
- **Chart**: each version's value as a dot (its seeds' standard deviation as a bar), coloured by verdict, with a dotted
  line to the version it is compared with. Press a dot to jump to that version below.
- **Verdict**: compared with the nearest earlier version that has the metric, a version is **Improved** or **Worse**
  when the difference is bigger than either side's standard deviation and 0.5% of the value; otherwise **No effect**.
  A version with no metric that failed is **Failed**, the first one is the **New baseline**. Pick another verdict (say a
  new baseline when the task changed) or another version to compare with (say the one before a failed experiment that
  was reverted); the chips above filter by verdict.
- **Reading**: a sentence or two per version on what the result means (while empty, the result note from the training
  record shows faintly), and an **overall reading**: key findings, what worked, what didn't, what is uncertain, what to
  try next.
- **✦ Have the AI classify and interpret** sends the AI through the results: it reads them with `rnote.py analysis`,
  corrects verdicts the numbers get wrong, writes each version's reading and the overall reading
  (`rnote.py analysis --version v005 --verdict baseline --note "..."`, `--vs v008`, `--summary "..."`). What the AI wrote
  is marked with its name; what you write or change is yours, and the AI leaves it alone.
- **Hypotheses** under each version: its hypotheses with their predictions and measures, and a verdict (**Supported**,
  **Refuted**, **Inconclusive**) with the evidence. The AI judges them from the logs
  (`rnote.py hypo v004 H2 --verdict refuted --note "..."`) and adds new ones for results no hypothesis explains; pick a
  verdict or write the evidence yourself and it is yours.
- **Artifacts (figures and tables)**: made from the training records into the paper folder, never drawn by hand. Kinds:
  **learning curves** (versions overlaid, the seeds' mean with a ± std band), **result comparison** (each version's
  result with its seed spread), **prediction samples** (pictures kept with `run.log_image`), the **results table**
  (mean ± std and the number of seeds, the best per metric in bold) and the **hyperparameter table** (what differs
  between versions). **+ New artifact** picks the kind, versions and metrics and makes it (on the server through the
  helper when you use it from a PC); each shows its preview, the file (`paper/figures/auto/f-….pdf`,
  `paper/tables/auto/t-….tex`) and the paper sections using it. A new finished run marks it **Out of date**: **Remake**.
  **✦ Have the AI make figures and tables** picks the ones each claim needs and puts them in sections. Figures need
  matplotlib where training runs; tables need nothing. From the command line: `rnote.py figure curves|compare|samples`,
  `rnote.py table results|hparams`, `rnote.py artifacts [--refresh] [--remove <id>]`.

## Paper tab

The **Paper** tab writes the paper in the venue's **LaTeX template**, from the design, the experiment records and the
analysis, in two sub-tabs. The text is LaTeX in the project's paper folder (`paper/` by default); the note keeps the
outline, the template and each section's status.

**① Outline** sets the skeleton of the paper. Write it yourself, or talk it over with the AI in the conversation on the
right and it puts it here.

- **Sections**: add them with `+ Add section`, or start from an ML conference set (Abstract, Introduction, Related Work,
  Method, Experiments, Conclusion) or a journal set (Abstract, Introduction, Methods, Results, Discussion, Conclusion);
  reorder with ↑↓. The venue and paper language are set here too.
- **Points**: what each section must say, as bullet points, one per line. Enter adds the next line, Backspace on an empty
  line removes it, and a pasted list is split into lines. For example, Abstract: "why computer vision matters", "CNNs have
  advanced quickly", "our method solves …", "good results on … benchmarks".
- **References to cite**: pick from the References tab, or type a title or link to add a new one. The writing cites them
  in that section.
- **Figures and tables**: pick artifacts made in the Analysis tab. The writing puts them in that section as they are
  (`\includegraphics` / `\input`, with a caption it writes) instead of drawing new ones, remaking out-of-date ones first.
- **Length**: the **page limit** (by default the references and appendix don't count; tick *references count* or
  *appendix counts* if the venue counts them) and, beside each section, a rough page target (it may stay empty). The
  AI never goes over the page limit: when it has written the paper it compiles, measures and cuts until it fits, without
  touching margins, fonts or spacing. Section targets are loose: 1 page means 0.5–1.5 pages (±25% for longer sections).
  After a compile each section shows its measured length (green inside its range, amber outside) and the limit row shows
  the pages counted, in red when over.
- **Main claim and contributions** (optional): the one claim, the contributions and their evidence.
- AI button **Outline the sections**: reads the records and the venue and fills in sections, points and references.
  Lines you wrote stay; the AI adds after them.

**② Write** writes the paper from the outline.

- **Writing skill**: the Paper tab's skill (the bar at the top). The built-in one is the Research Note paper guide
  (`.rnote/PAPER_GUIDE.md`); edit it in place or upload another paper-writing skill (a SKILL.md, or the skill folder as
  a .zip), and the AI follows it (`rnote.py skill paper`), still taking numbers only from the records, citing only
  verified literature and keeping the template.
- **LaTeX template**: drop the template `.zip` (or a single `.tex`, up to 4 MB). The main file (the one with
  `\documentclass`) is found and shown with the file list. The template is held in the note and unpacked into the paper
  folder by `rnote.py paper --setup` on the machine with the project when the AI starts (server projects work too).
  Files already there are never overwritten; entries pointing outside the folder and links are skipped.
- **Paper folder, venue rules** (page limit, anonymous review, required sections …): the AI follows them.
- **Sections**: each with its number of points and references, a status (to do · outline · draft · polished) and a
  progress note. The AI doesn't rewrite polished sections or sentences you wrote.
- AI buttons: **Write the paper** (the outline's sections in order, every point of a section in its text and its
  references cited there, LaTeX in the template, verified citations, compile), **Remove AI tells** (inflated words,
  AI-favoured phrasing and decorative structure rewritten in an academic register; numbers, citations and claim strength
  untouched), **Audit claims and citations** (every claim backed by the records, every citation real).
- **Final version**: **View PDF** opens the compiled paper in an Orca tab (it opens on a server project too), with the
  pages counted against the limit. Below it, what
  the paper still lacks: `[CITATION NEEDED]` markers left in the text (file and line), published papers cited as arXiv
  preprints, cited keys missing from the `.bib`. AI button **Fill citations**: finds a reference for each marker and cites
  it, turns arXiv entries of published papers into their conference or journal form, and rebuilds the PDF.

**Citations in their published form.** The AI looks every reference up with `rnote.py cite`, which asks doi.org (Crossref),
OpenAlex, OpenReview and arXiv (no key, nothing about you is sent) and prints the BibTeX of the **published version**:
`@inproceedings` with the official proceedings name, year and pages for a conference, `@article` with the journal,
volume, number, pages and DOI for a journal; the arXiv preprint only when there is no published version. It searches
before writing a sentence that needs a citation; `[CITATION NEEDED]` is left only when nothing verifiable supports it.

The AI follows the project's `.rnote/PAPER_GUIDE.md`, written for this project from public paper-writing skills
(Orchestra-Research `ml-paper-writing`, Master-cai Research-Paper-Writing-Skills, PaperOrchestra) and AI-tell removal
skills (academic-humanizer, humanizer, im-not-ai); all MIT or Apache-2.0, credited at the end of the guide. The core:
numbers only from the records, only verified citations in their published form, and the template as it is.

Command line: `rnote.py paper` (status and outline), `--setup [--force]`, `--plan "..."` (`-` reads stdin),
`--section '{"id": "abstract", "add_points": ["..."], "refs": ["<id or key>"]}'` (`points` replaces the whole list),
`--order id,id,...`, `--remove-section <id>`, `--page-limit N`, `--count-refs yes|no`, `--count-appendix yes|no`,
`"pages": 1.5` in `--section` (a section's target), `--pages` (the last compile's length), `--refs` (sync citations), `--skill` (the same as `skill paper`), `--check` (what
the paper still lacks), `--compile` (build the PDF, record it for View PDF and print its length); `rnote.py cite "<title, words, DOI or arXiv id>"`
(`--add` into the `.bib` and the References tab, `--key`), `cite --check` / `--fix` (arXiv entries that have a published
version, replaced keeping their keys).

## References tab

The **References** tab records, for each reference, **where it was used and what for**, in two sub-tabs.

- **Research**: literature consulted while designing, on ideas, changing experiments and reading results. When the AI
  consults something in the conversation it records it with
  `rnote.py ref add --title "..." --url "..." --research --where "v004" --what "why the encoder gets residual connections"`.
  The design tab's "Related work & references" gather here too.
- **Paper**: literature the paper cites with `\cite`. `rnote.py paper --refs` reads the paper folder's `\cite` commands
  and `.bib` files, creates the references (BibTeX key, authors, year, venue, DOI, arXiv) and one purpose per citing
  section; references no longer cited drop out. The AI fills in the purposes
  (`rnote.py ref use <key> --paper --where "Introduction" --what "..."`).
  References the ① Outline plans to cite in a section but the paper doesn't cite yet are listed apart under **Planned
  in the outline**, with their sections; once the written paper cites them they move up.
- The same reference (BibTeX key, DOI, arXiv, URL, title) is kept once; used in both, it shows in both sub-tabs.
  References the AI checked exist are marked **Verified**. Title, authors, year, venue, link, purposes and notes can be
  edited.
- AI buttons: **Find related work**, **Verify and tidy references** (check they exist, fill in details and empty
  purposes), **Sort the paper's citations**.

## Long training runs (Runs)

Start training with a button: **▶ Start training** under **Training settings** (or on a draft) in the **Experiments** tab.

- **▶ Start training**: type the training command (e.g. `python train.py --epochs 100`), a title and GPUs, and press
  it (it runs as the open draft, else the newest version); it runs right away, without the AI. The command is filled in from the previous run. When the PC uses a
  project on a server, the server helper starts it (once the file is saved); without a helper, you get the command to
  run in a server terminal. If the command fails at once (a typo in a file name, say), its output is shown.
- **✦ Have the AI prepare training**: the conversation's AI checks and fixes the training code against the design,
  writes the draft's overview, tries a very short trial run, and prepares the training run in the start form. You start
  it. A skill's `tasks/train.md` changes this request.
- **What the AI prepared or started is one button away**: a prepared run fills the start form (otherwise the form follows
  the newest run until you type in it), and an environment the AI gave outright (`--docker-image`, `--docker-script`,
  `--docker-exec`, `--host`) stays as the note's run environment. **Load settings** on a run fills
  the form with its command, title, GPUs and environment; **↻ Run again, same settings** starts it right away
  after one confirmation.

### Hyperparameters

A version's **Hyperparameters** tab is a table you edit in place (on a draft); below it, the values across versions.

- One row per value: its name (a dotted path such as `optim.lr`, with the file's comment on it under it), then the values
  the last three runs used, then the version's own column (**v005 (this version)**), where you type. Cells that differ from the run before are coloured, so you
  see what changed between runs and what the next run will change. **Save** writes just those values (comments, order and
  layout stay); pressing **▶ Start training** with unsaved changes saves them first.
- Behind the table is the config file (YAML/JSON) the training code reads; its path is shown small under the table. The
  config as it was at the start is kept in each run's record (`.rnote/jobs/<id>.json`), and the newest runs keep a copy
  in the note, which fills the run columns.
- The file is the one named in the note (`rnote.py config <path>`), else one in the usual places (`config.yaml`,
  `configs/*.yaml`, ...). If the training code takes its values from command-line arguments or keeps them in the code,
  there is nothing for the table yet: press **✦ Have the AI gather the hyperparameters**: the AI gathers the
  values worth changing between experiments into one config file (each with a comment), makes the training code read it
  with `--config`, and registers it in the note. A skill's `tasks/hparams.md` changes this request.
- Values that don't fit on one line (block lists, multi-line strings) are shown but changed in the file. Files outside
  the project folder are neither read nor written.
- When the PC uses a project on a server, the server helper reads the config file every 15 seconds or so for the PC and
  saves for it too; if the file changed in the meantime, it doesn't write and says so.

**Run environment** is "On the server" or "Docker container". It is saved in the research note file, so the button
(from a PC or the server) and the AI starting runs with `rnote.py run` all use the same environment.

- **Pick an image** from the docker images on the server (`docker images`). On the same computer it is read directly;
  from a PC, the server helper writes the list into the note file (when the file is saved, at most once a minute). A name
  not in the list can be typed too.
- **Docker container**: give an image name (e.g. `pytorch/pytorch:2.4.0-cuda12.1-cudnn9-runtime`) and the default script
  runs it: the project folder at `/workspace`, the GPU field passed as `--gpus` (empty: all), and your own user
  (`--user`) so output files aren't owned by root. Run records (`rnote.log`) carry on inside the container.
- **Run script**: Default, Write my own or Script file on the server. **Write my own** lets you edit the default script: data folders (`-v /data:/data`), shared memory,
  environment variables, images from your own registry. `$RNOTE_IMAGE`, `$RNOTE_COMMAND`, `$RNOTE_GPUS`,
  `$RNOTE_CONTAINER`, `$RNOTE_PROJECT`, `$RNOTE_JOB` and `$RNOTE_VERSION` are set. The Stop button stops the container
  by the name given with `--name "$RNOTE_CONTAINER"`, so keep that. The script is saved in the note file: pass secrets
  such as tokens with `--env-file`.
- **Script file on the server**: give the path of a run script already on the server (from the project folder, or
  absolute) and it runs in place with bash. The training command comes as its arguments (`"$@"`) and as `$RNOTE_COMMAND`;
  leave the command empty when the script sets it. Add `--name "$RNOTE_CONTAINER"` to its `docker run` so Stop stops the
  container too, and pass `-e RNOTE_JOB -e RNOTE_ROOT=<project path in the container>` to link the run records. It runs
  without a terminal, so leave out `-it`.
- **Existing container**: run inside a container a team script created and keeps around. Pick it from the server's
  container list, which also says whether each one mounts this project folder ("mounts the project / can't see the
  project"). It is started if stopped and the training command runs inside it with `docker exec`. The project's path
  inside is found from the folders it mounts (or typed), and the GPU field becomes `CUDA_VISIBLE_DEVICES`. **Stop** stops
  only the training inside; the container keeps running. By default it runs as you, so output files aren't root's; untick
  that to run as the container's own user (often root). If the container doesn't mount the project, you're told before
  anything starts.
- From the command line: `rnote.py run --docker-image <image>`, `--docker-script <file>`, `--docker-exec <container>`
  (`--docker-workdir <path>`, `--container-user`); `--host` ignores the note's setting.
  To set the run environment without running anything: `rnote.py runner --docker-image <image>` / `--docker-script <file>` / `--docker-exec <container>` / `--host`. The AI records an environment settled in the conversation this way too.

So that nobody has to hold on while training takes a day or two, training starts under a **detached runner**. An agent's
waits are time-limited (Claude Code's background commands stop after two hours); the runner is a process of its own, so
training carries on after the agent or the terminal ends.

```bash
python .rnote/rnote.py prepare --title "SE block, lr 3e-4" --author claude --gpu 0 \
  -- python train.py --config configs/train.yaml      # fills the start form; starts nothing
python .rnote/rnote.py run --title "SE block, lr 3e-4" --gpu 0 -- python train.py --config configs/train.yaml
python .rnote/rnote.py run --trial -- python train.py --set train.max_steps=5   # a trial: no version, nothing locked
python .rnote/rnote.py jobs            # runs and their status
python .rnote/rnote.py job <id>        # details and the last output
python .rnote/rnote.py stop <id>       # asks it to exit, killed after 30 seconds
python .rnote/rnote.py wait <id> --minutes 3   # a short wait (0 finished, 1 failed or stopped, 3 still running)
```

- Each run leaves `.rnote/jobs/<id>.json` (command, start and end times, exit code, status: running, finished, failed,
  stopped or lost) and its output in `.rnote/jobs/<id>.log` (logs are kept out of git). The training code's
  `rnote.log(...)` records are linked to the run and to its version.
- **Runs** in Research Note's **Experiments** tab shows status, time taken, latest metrics and the last output, and a
  **Stop** button for a run in progress. Training on the server shows, and can be stopped, from the PC too.
- A run whose runner is gone (a server reboot, say) shows as "Lost"; one not heard from in a while as "Not responding".
- The agent guide and rules say to start training with `rnote.py run` and not to wait for it to finish. In projects
  already set up, the server helper brings `rnote.py`, the guide and the rules section up to date (for a project on
  this computer, the panel's **Update** button).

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
- On a remote project without the server helper, versions are view-only; change status and results with
  `rnote.py update` on the server.
- Papers are LaTeX only. The AI compiles the PDF with `latexmk`/`pdflatex` on the project's machine; the note itself doesn't compile.
