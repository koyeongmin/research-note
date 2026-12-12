<!-- rnote:start (section managed by Research Note) -->
## Experiment version records (Research Note)

This project records its experiment history, version by version, in `.rnote/`.

- Before working, check past attempts and their results with `python .rnote/rnote.py list`.
- After changing the model architecture, data processing, training code or hyperparameters, record a version with `python .rnote/rnote.py new ...` (use your own name for `--author`).
- When an experiment has a result, update the same version with `python .rnote/rnote.py update <version> --status ... --result ...`.
- Full rules and examples: `.rnote/AGENT_GUIDE.md`
<!-- rnote:end -->
