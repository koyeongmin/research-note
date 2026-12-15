<!-- rnote:start (section managed by Research Note) -->
## Experiment version records (Research Note)

This project records its experiment history, version by version, in `.rnote/`.

- Before working, check past attempts and their results with `python .rnote/rnote.py list`.
- A version opens as a draft and is locked when training starts. The person opens new versions with "New version" in the research note. Don't create versions with `rnote.py new`: change the code in the open draft (`python .rnote/rnote.py draft --show`). With no draft, ask the person and open one with `rnote.py draft`.
- Keep the draft's overview current: as soon as the conversation settles what it tries, and after each change, write it with `python .rnote/rnote.py update <draft> --title "..." --idea "..." --summary "..." --change "file: what"` (use your own name for `--author`).
- Don't start training yourself: prepare it with `python .rnote/rnote.py prepare --title "..." -- python train.py ...` (it fills the research note's start form) and the person checks the settings and starts it. Start one with `rnote.py run` only when the person plainly asks for that run. Smoke tests: `rnote.py run --trial ...` (no version, nothing locked). Don't hold on waiting for a run to finish; check it with `python .rnote/rnote.py job <id>`.
- Gather hyperparameters into one config file (e.g. `configs/train.yaml`) that the training code reads, and register it with `python .rnote/rnote.py config <path>`. The person sees and changes the values in the research note.
- When an experiment has a result, update the same version with `python .rnote/rnote.py update <version> --status ... --result ...`.
- Full rules and examples: `.rnote/AGENT_GUIDE.md`
<!-- rnote:end -->
