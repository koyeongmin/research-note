<!-- rnote:start (section managed by Research Note) -->
## Experiment version records (Research Note)

This project records its experiment history, version by version, in `.rnote/`.

- Before working, check past attempts and their results with `python .rnote/rnote.py list`.
- A version opens as a draft and is locked when training starts. Every change asked for goes into the open draft (`python .rnote/rnote.py draft --show`) until training starts. When there are versions but no open draft and the person asks for a new experiment or a code change, open one yourself before changing code: `python .rnote/rnote.py draft --title "..."` (the person can open one too, with "New version"). If it isn't clear they want one, ask first. Discarding a draft is the person's. With no versions at all, get the code ready without a draft (starting the first training creates v001).
- The person edits the draft in the note too (data-flow graph, hyperparameters, title, idea): read their edits with `python .rnote/rnote.py draft --diff` before changing code, and make the code match.
- The draft's data-flow graph must match its code. When you change code, rewrite the draft's graph nodes as the code now does it with `python .rnote/rnote.py flow --node '<JSON>'` (not the Design tab's design.flow). Do the same for "pending" nodes the person changed, once the code has them.
- Keep the draft's overview current: as soon as the conversation settles what it tries, and after each change, write it with `python .rnote/rnote.py update <draft> --title "..." --idea "..." --summary "..." --change "file: what"` (use your own name for `--author`).
- Start training only when the person asks for it in the conversation: `python .rnote/rnote.py run --title "..." -- python train.py ...`. Not asked: get it ready with `prepare` (same form; it fills the research note's start form) and ask whether to start. Smoke tests: `rnote.py run --trial ...` (no version, nothing locked). Don't hold on waiting for a run to finish; check it with `python .rnote/rnote.py job <id>`.
- Gather hyperparameters into one config file (e.g. `configs/train.yaml`) that the training code reads, and register it with `python .rnote/rnote.py config <path>`. The person sees and changes the values in the research note.
- When an experiment has a result, update the same version with `python .rnote/rnote.py update <version> --status ... --result ...`.
- When you consult a paper or resource during the research, record it with `python .rnote/rnote.py ref add --title "..." --url "..." --research --where "<where>" --what "<what for>"` (verified literature only). Write the paper in the uploaded LaTeX template, following `.rnote/PAPER_GUIDE.md`.
- There may be several research notes (one per paper; their folders are listed in `.rnote/notes.json`). A note in a folder treats that folder as its whole project: do its work inside it (`cd <folder>`, then `python .rnote/rnote.py ...`) and leave other notes' folders alone.
- Full rules and examples: `.rnote/AGENT_GUIDE.md`
<!-- rnote:end -->
