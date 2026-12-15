<!-- rnote:start (section managed by Research Note) -->
## Experiment version records (Research Note)

This project records its experiment history, version by version, in `.rnote/`.

- Before working, check past attempts and their results with `python .rnote/rnote.py list`.
- A version opens as a draft and is locked when training starts. The person opens new versions with "New version" in the research note. Don't create versions with `rnote.py new`: change the code in the open draft (`python .rnote/rnote.py draft --show`) and record it with `python .rnote/rnote.py update <draft> ...` (use your own name for `--author`). With no draft, ask the person and open one with `rnote.py draft`.
- Start long runs such as training with `python .rnote/rnote.py run --title "..." -- python train.py ...` (it runs as the open draft and locks it; it runs on its own and carries on after you end). Don't hold on waiting for it to finish; check it with `python .rnote/rnote.py job <id>`.
- Gather hyperparameters into one config file (e.g. `configs/train.yaml`) that the training code reads, and register it with `python .rnote/rnote.py config <path>`. The person sees and changes the values in the research note.
- When an experiment has a result, update the same version with `python .rnote/rnote.py update <version> --status ... --result ...`.
- Full rules and examples: `.rnote/AGENT_GUIDE.md`
<!-- rnote:end -->
