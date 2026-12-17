# Paper writing guide (Research Note)

Rules for writing the paper in the Research Note **Paper tab**. The paper is written in LaTeX, following the template the
researcher uploaded, in the project's paper folder (`paper/` by default). This guide was written for this project from the
public skills listed under "Sources".

This guide is the Paper tab's built-in skill. If the researcher edited it in the tab or uploaded another writing skill (read
it with `python .rnote/rnote.py skill paper`), follow that skill for how to write; with an uploaded one, still keep sections
2 (template), 5 (numbers) and 6 (citations) of this guide.

## 1. Read first

```bash
python .rnote/rnote.py paper            # template, language, venue, venue rules, writing skill, outline, section status
python .rnote/rnote.py paper --setup    # unpack the uploaded LaTeX template into the paper folder (existing files are kept)
python .rnote/rnote.py analysis         # each version's headline metric, verdict and reading, and the overall reading
python .rnote/rnote.py list             # versions and their results
python .rnote/rnote.py show <version>   # a version's idea, changes, hyperparameters and result
python .rnote/rnote.py ref              # literature consulted during the research, and what for
python .rnote/rnote.py paper --check    # what the paper still lacks: [CITATION NEEDED] markers, arXiv-cited entries, the PDF, its length
python .rnote/rnote.py paper --pages    # the last compile's length: pages counting toward the limit, each section's target and actual pages
```

The research design is in `design` of `.rnote/project.rnote` (the data-flow graph `design.flow`, the ideas `design.ideas`).

## 2. Follow the LaTeX template

- Read the template's main file (the .tex with `\documentclass`) and whatever came with it (README, example paper, guidelines) first.
- Do not change the document class, style files (.sty/.cls/.bst), margins, fonts or spacing. Venue options (`review`/`anonymous`
  for submission, `final` for camera-ready, and so on) follow the venue rules and the researcher.
- Replace the example text with ours, but keep what the template requires (checklists, ethics statements, reproducibility items).
- If the template allows it, split sections into `sections/<id>.tex` and `\input` them. Figures go in `figures/`, references in the template's .bib.
- Page limits, anonymity (author names, affiliations, acknowledgements, self-citation wording) and required sections follow the venue rules in `rnote.py paper`.
- Compile with `python .rnote/rnote.py paper --compile` (latexmk, or pdflatex + bibtex) and check errors and page count. It records
  the PDF for the research note, whose "View PDF" button opens it.

### Length: the page limit without fail, section pages loosely

- **The page limit** (at the top of `rnote.py paper`) must never be exceeded. By default the references and appendix don't count;
  if the researcher turned on "references count" or "appendix counts", they do. What counts runs from the first page to where
  the references (or appendix) start; if they start mid-page, that page counts.
- A section's pages are a **rough target**: 1 page means 0.5–1.5 pages, longer sections ±25%, as the content needs. Sections
  without a target take what their content needs. Never go over the page limit to meet a section target.
- When done, compile with `paper --compile` and read the length it prints (or `paper --pages`). Over the limit, don't stop:
  cut and compile again. Cut in this order: repeated points and filler → sections longer than their target → detail the main
  text can do without (proofs, extra experiments, hyperparameter tables) moved to the appendix → figure and table sizes.
- Never fit the page count by changing the template: margins, font size, line spacing, negative `\vspace` (section 2). Venues
  reject papers for it.
- Put the appendix after `\appendix`; that is how the research note finds where it starts.
- Well under the limit (say 6 pages of 9), tell the researcher and check the outline for anything left out.

## 3. Settle the story first

- Decide the **one claim** the paper makes and the **2-4 contributions** that support it. Pair every contribution with its
  evidence (a table, a figure, a version comparison). Drop contributions with no evidence.
- A reader of the first page alone (title, abstract, Figure 1, introduction) should know what was done, why, and what was shown.
- The Paper tab's **① Outline** is the skeleton of the story: the section order and, for each section, what it must say
  (bullet points) and what it should cite. Read it with `rnote.py paper`; organise it with
  `--section '{"id": "abstract", "add_points": ["..."], "refs": ["<id or key>"]}'` and `--order`. Never remove or change the
  researcher's lines. Keep the main claim and contributions short in `--plan`.
- When writing, write the outline's sections in its order, put every point listed for a section into its text as paragraphs
  (not the bullets as they are), and cite the section's references there. Add no claim the outline doesn't have; tell the
  researcher about points you couldn't cover.
- Record section status with `--section '{"id": "intro", "status": "draft", "note": "..."}'`.
  Statuses: `todo` · `outline` · `draft` · `polished`.

Per section:

- **Abstract**: problem → the core of the method → the most important result (with a number) → why it matters, in four or five sentences.
- **Introduction**: the problem and why it matters → the specific limitation of existing methods → our key idea → a summary of results → the contribution list.
- **Related work**: group by line of work; for each, say what it did and how we differ. Never just list citations.
- **Method**: enough for a first-time reader to reproduce. Define notation at first use and follow the data flow (input → processing → output, tensor shapes).
- **Experiments**: setup (data, splits, metrics, baselines, hyperparameters, number of seeds) → main results → ablations → analysis. Base the claims on the verdicts and readings in the Analysis tab.
- **Conclusion**: what was shown, the limitations, what comes next. No new claims.

## 4. Paragraphs and sentences

- One message per paragraph; the first sentence states it.
- Check each finished section with a reverse outline: the first sentences of its paragraphs, read in a row, must make the argument.
  Fix or cut paragraphs that do not serve the section's claim.
- Make the relation between sentences visible (cause, contrast, consequence, elaboration). Go from known to new information; put the emphasis at the end of the sentence.
- Pick one term per concept and keep it. Do not rename the same thing for variety.
- Keep subject and verb close; one idea per sentence.

## 5. Numbers come only from the records

- Every number in the paper comes from `rnote.py analysis`, `show` or `runs`. Never invent numbers or change rounding to widen a gap.
- With several seeds write "mean ± std (n seeds)" and keep the digits consistent within a table.
- Do not call a difference within the seed standard deviation an "improvement". Do not write "significantly" without a statistical test.
- Keep verbs no stronger than the evidence: one dataset does not "demonstrate" or "generalize".
- If the story needs an experiment that is not in the records, do not write it; tell the researcher which experiment is missing.
- Never draw result figures or copy numbers into tables by hand. Use the artifacts `rnote.py figure <curves|compare|samples>` /
  `table <results|hparams>` made from the records (`figures/auto/`, `tables/auto/`). Put a section's artifacts in it: a figure
  with `\includegraphics` in a `figure` environment, a table with `\input` in a `table` environment, with a caption and `\label`
  you write from the records. The tables use only `\hline`, so they need no package; bold marks each metric's best value.
  Remake an artifact listed as out of date with `rnote.py artifacts --refresh` first.

## 6. Cite only what exists, in its published form

- AI-generated references are often wrong. **Never cite anything you have not verified.**
- Find and check every reference with `rnote.py cite`. It looks a paper up on doi.org, OpenAlex, OpenReview and arXiv
  and prints its BibTeX, formatted for where it was published:

  ```bash
  python .rnote/rnote.py cite "Batch Normalization: Accelerating Deep Network Training"   # a title, words from it, a DOI or an arXiv id
  python .rnote/rnote.py cite "<exact title or DOI>" --add   # into the paper's .bib and the References tab; \cite the key it prints
  python .rnote/rnote.py cite --check                         # entries cited as arXiv that have a published version, markers left
  python .rnote/rnote.py cite --fix                           # replace those with the published version (keys stay)
  ```

- **Cite the published version.** A paper that appeared at a conference or in a journal is cited as that version, not as its
  arXiv preprint: `@inproceedings` with the official proceedings name (`booktitle`), year and pages for a conference;
  `@article` with the journal, volume, number, pages and DOI for a journal. Cite arXiv (`journal = {arXiv preprint arXiv:XXXX.XXXXX}`)
  only when no published version exists. When the venue comes from the authors' arXiv comment, `cite` says so: check the
  year and pages on the venue's site.
- Keep one style across the .bib (the same venue names, fields and author format) and let the template's .bst format it.
  Don't hand-format references in the text.
- **Search before you give up.** For every claim that needs a citation, search with `rnote.py cite "<what it must support>"`
  (several wordings if needed) before writing the sentence. `\textbf{[CITATION NEEDED: what]}` is the last resort, for when
  no source you can verify supports the claim; list each one you leave for the researcher. Never cite a work for something
  it doesn't say; if nothing supports a claim, weaken or drop the claim instead.
- Prefer references already in the References tab (those consulted during the research).
- After a citation, say what the cited work did. Do not pile up citations like `[3-9]`.
- When done, run `python .rnote/rnote.py paper --refs` to sync the citations into the References tab, and give every citation its purpose:
  `python .rnote/rnote.py ref use <key> --paper --where "Introduction" --what "cited as the paper that introduced residual connections" --verified`

## 7. Remove the AI tells

Academic prose already has a human register: neutral, precise, "we", every claim tied to evidence. Keep that register and remove
the habits below. **Never change numbers, results, citations or the strength of a claim** (the only exception: bring a claim
that is stronger than its evidence down to the evidence).

Fix:

- **Inflated words**: novel, groundbreaking, pivotal, crucial, remarkable, unprecedented, paves the way, sheds light on,
  "plays a vital role"; significantly, substantially, robust, comprehensive without evidence.
- **AI-favoured words**: delve, underscore, intricate, tapestry, landscape (figurative), realm, showcase, foster, seamless,
  leverage (when "use" will do), "serves as" (→ "is").
- **Stock openings**: "In recent years, deep learning has achieved remarkable success", "With the rapid development of",
  repeated "In this paper, we", section openings that restate the heading.
- **Stock contribution phrasing**: "To the best of our knowledge, we are the first" (not without checking), every contribution in the same template.
- **Decorative structure**: "not only X but also Y", "It is worth noting that", "Notably,", forced triads, trailing "-ing"
  clauses ("..., highlighting the importance of"), em-dash and colon reveals, rhetorical questions, one-line punchline sentences.
- **Vague hedging**: "may potentially", "could possibly", stacked qualifiers. If something is uncertain, say exactly what.
- **Formatting decoration**: bold in body text, bullet lists in body sections, decorative subheadings.
- **Chat residue**: "Here is", "I hope this helps", remarks about knowledge cut-offs.

Keep (do not over-correct):

- Conventional passive voice in methods and experiments, "we", hedges that express real uncertainty, standard terms and
  standard section structure (Related Work, Ablation, ...).
- The meaning and conclusions of sentences the researcher wrote.

Order of work: (1) list the problems first (location, type, direction of the fix). (2) Fix them while keeping the structure and
content. (3) Report briefly what was changed, by type.

## 8. Writing in Korean

When the language in `rnote.py paper` is Korean:

- Avoid translationese: "~에 있어서", overuse of "~를 통해", "~하는 것이 가능하다" (→ "~할 수 있다"), "~에 대해", "~로 인해".
- Turn excessive passives ("~되어진다", "~되었다고 보여진다") into the active voice.
- Do not open every sentence with a connective (또한, 그리고, 따라서). Replace empty words ("다양한", "효과적인", "중요한") with specifics.
- Give the English term in parentheses only the first time. Vary the sentence endings.

## 9. Finishing

- Update the section statuses with `rnote.py paper --section`, sync citations with `rnote.py paper --refs`, and fill any empty purposes.
- Replace arXiv entries that have a published version (`rnote.py cite --fix`) and build the PDF (`rnote.py paper --compile`).
- In the chat, report briefly: sections written, the compile result (errors, pages), the [CITATION NEEDED] markers left, and experiments still needed.

## Sources

This guide was written afresh from the following public skills (all MIT or Apache-2.0).

- Orchestra-Research/AI-Research-SKILLs — `ml-paper-writing` (MIT): ML venue paper structure, citation verification
- Master-cai/Research-Paper-Writing-Skills (MIT): one message per paragraph, reverse outlining, claim-evidence checks
- google-research/paper-orchestra (Apache-2.0), Ar9av/PaperOrchestra (MIT): a writing flow that starts from the idea and the experiment log
- AIScientists-Dev/academic-humanizer (MIT): academic AI tells and the conventions to keep, matching claims to evidence
- blader/humanizer (MIT): catalogue of AI writing patterns (based on Wikipedia's "Signs of AI writing")
- epoko77-ai/im-not-ai (MIT): Korean AI-style patterns
