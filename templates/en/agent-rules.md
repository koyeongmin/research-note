<!-- rnote:start (section managed by Research Note) -->
## Experiment version records (Research Note)

This project records its experiment history, version by version, in `.rnote/`.

- Before working, check past attempts and their results with `python .rnote/rnote.py list`.
- After changing the model architecture, data processing, training code or hyperparameters, record a version with `python .rnote/rnote.py new ...` (use your own name for `--author`).
- Start long runs such as training with `python .rnote/rnote.py run --version <version> --title "..." -- python train.py ...` (it runs on its own and carries on after you end). Don't hold on waiting for it to finish; check it with `python .rnote/rnote.py job <id>`.
- Gather hyperparameters into one config file (e.g. `configs/train.yaml`) that the training code reads, and register it with `python .rnote/rnote.py config <path>`. The person sees and changes the values in the research note.
- When an experiment has a result, update the same version with `python .rnote/rnote.py update <version> --status ... --result ...`.
- Full rules and examples: `.rnote/AGENT_GUIDE.md`
<!-- rnote:end -->
