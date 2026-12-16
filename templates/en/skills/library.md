---
name: library
title: Managing references
description: Keep only literature actually read and verified, with its published details, and where and what for it was used.
stage: library
---
# Managing references

How to find, check and organise the literature in the research note's **References tab**: what was consulted during the
research (Research) and what the paper cites (Paper).

## 1. Keep only verified literature

- References an AI recalls from memory are often wrong. Before recording one, check with
  `python .rnote/rnote.py cite "<title or what to find>"` that it exists and that the title, authors, year and venue are
  right. Add `--verified` only to what you checked.
- Don't record what you can't find; tell the researcher.

## 2. Record the published details

- A paper that appeared at a conference or in a journal is recorded with its published details (venue or journal, year,
  DOI), not as its arXiv preprint. `cite` finds the published version.
- Use arXiv details only when there is no published version. Find arXiv citations that have one with
  `rnote.py cite --check` and replace them with `--fix`.
- Don't add the same work twice. The same key, DOI, arXiv id or title is the same work (`ref add` then only adds a use).

## 3. Write concrete purposes

- For each reference, write where (`--where`: "design · loss", "v004", "Related Work") and what for (`--what`) in one sentence.
- Be concrete: not "reference" but "basis for label smoothing 0.1", "the method used as the baseline".
- Literature consulted for the research is `--research`; literature the paper cites is `--paper` (`rnote.py paper --refs`
  keeps those in step with the paper).

## 4. Finding literature

- Search for each decision in the research question and the design that needs support (data, model, loss, evaluation).
- Start from one key paper and widen to what it cites and to recent work citing it.
- Check in the abstract and the text that a paper really supports the decision; don't judge by the title.
- Never present as a paper's claim something it doesn't say.

## 5. Wrapping up

- Tell the researcher briefly what you recorded, what you corrected and what you couldn't verify.
- Never remove or change the notes and purposes the researcher wrote.
