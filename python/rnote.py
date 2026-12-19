#!/usr/bin/env python3
"""rnote: Research Note helper (library + CLI). Single file, standard library only;
PyTorch is used only when you pass a model.

Records live in `<project>/.rnote/`:
  versions/v001.json  one per idea -> change -> experiment iteration (written by agents/CLI)
  runs/<run-id>.json  one per training run (written by `rnote.log(...)` in training code)
  jobs/<job-id>.json  one per command started with `rnote.py run` (a detached runner, see below)
  evals/<eval-id>.json  one per evaluation of a trained model (`rnote.evaluate(...)`, the Evaluation tab)

Training code:
    import sys; sys.path.insert(0, ".rnote"); import rnote
    run = rnote.log(model, hparams=cfg, example_input=x, optimizer=opt, dataloader=train_dl)
    for epoch in ...:
        run.log(epoch=epoch, loss=loss, val_acc=acc)
        run.log_image("samples", pred_grid, step=epoch)        # numpy / tensor / PIL / figure / file
        run.log_video("rollout", "out/ep.mp4", step=epoch)     # a file, or frames (T,H,W,C)
        torch.save(model.state_dict(), f"{run.out_dir}/last.pt")   # this run's own folder
    run.finish(val_acc=best)

Evaluating a trained model (test metrics and result pictures, compared across versions):
    ev = rnote.evaluate(checkpoint="outputs/v003/<run>/best.pt", name="test")
    ev.log(acc=0.91); ev.log(group="hard", acc=0.72)          # "hard/acc"
    ev.log_image("pred", img, sample="000123")                # the same samples in every version
    ev.finish()

Agents / terminal:
    python .rnote/rnote.py list
    python .rnote/rnote.py show v003
    python .rnote/rnote.py new --title "..." --idea "..." --summary "..." --change "model.py: ..." --hparam lr=3e-4
    python .rnote/rnote.py update v003 --status failed --result "..." --metric val_acc=0.81
    python .rnote/rnote.py flow                                  # the draft's data-flow graph (pending nodes marked)
    python .rnote/rnote.py flow --node '{"id": "loss", "summary": "CrossEntropy"}'   # write it as the code does it
    python .rnote/rnote.py analysis                              # results: each version's metric and verdict
    python .rnote/rnote.py ref add --title "..." --url ... --where "설계 · 손실 함수" --what "..."   # a source you read
    python .rnote/rnote.py skill experiment                      # the skill the AI follows in a tab (design, experiment, analysis, paper, library)
    python .rnote/rnote.py paper --setup                         # unpack the paper's LaTeX template into paper/
    python .rnote/rnote.py paper --refs                          # the paper's citations into the References tab
    python .rnote/rnote.py cite "Batch Normalization" --add      # a paper's published version into the .bib
    python .rnote/rnote.py paper --compile                       # build the PDF ("View PDF" in the note)
    python .rnote/rnote.py analysis --version v005 --verdict baseline --note "..."   # the analysis tab's verdict and reading

Long training (hours or days) runs detached from the agent and the terminal:
    python .rnote/rnote.py run --version v003 --title "..." -- python train.py --lr 3e-4
    python .rnote/rnote.py jobs            # status of every run
    python .rnote/rnote.py job <job-id>    # details and the end of its output
    python .rnote/rnote.py stop <job-id>
"""

from __future__ import annotations

import argparse
import atexit
import base64
import datetime as _dt
import html as _html
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid
from typing import Any, Callable, Dict, Iterable, List, Optional

__version__ = "0.1.0"

VERSION_SCHEMA = "rnote.version/1"
RUN_SCHEMA = "rnote.run/1"
STATUSES = ("draft", "running", "done", "success", "failed", "abandoned")
_VERSION_RE = re.compile(r"^v(\d+)\.json$")

# ---------------------------------------------------------------------------- paths & io


def find_root(start: Optional[str] = None) -> str:
    """Project root: $RNOTE_ROOT, else the nearest folder holding `.rnote/`, else the git root,
    else the current folder."""
    env = os.environ.get("RNOTE_ROOT")
    if env:
        return os.path.abspath(env)
    here = os.path.abspath(start or os.getcwd())
    probe = here
    while True:
        if os.path.isdir(os.path.join(probe, ".rnote")):
            return probe
        parent = os.path.dirname(probe)
        if parent == probe:
            break
        probe = parent
    top = _git(here, "rev-parse", "--show-toplevel")
    return top or here


def _dirs(root: str) -> Dict[str, str]:
    base = os.path.join(root, ".rnote")
    return {"base": base, "versions": os.path.join(base, "versions"), "runs": os.path.join(base, "runs"),
            "jobs": os.path.join(base, "jobs")}


def _ensure(root: str) -> Dict[str, str]:
    d = _dirs(root)
    os.makedirs(d["versions"], exist_ok=True)
    os.makedirs(d["runs"], exist_ok=True)
    return d


def _now() -> str:
    return _dt.datetime.now(_dt.timezone.utc).astimezone().isoformat(timespec="seconds")


def _write_json(path: str, data: Any) -> None:
    tmp = f"{path}.{os.getpid()}.{threading.get_ident()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2, default=_json_default)
        f.write("\n")
    os.replace(tmp, path)


def _read_json(path: str) -> Any:
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def _json_default(value: Any) -> Any:
    return _jsonable(value)


def _jsonable(value: Any, depth: int = 0) -> Any:
    """Best-effort conversion to plain JSON (tensors, numpy, paths, enums, dataclasses...)."""
    if depth > 6:
        return str(value)
    if value is None or isinstance(value, (bool, int, str)):
        return value
    if isinstance(value, float):
        return value if value == value and value not in (float("inf"), float("-inf")) else str(value)
    if isinstance(value, dict):
        return {str(k): _jsonable(v, depth + 1) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_jsonable(v, depth + 1) for v in value]
    item = getattr(value, "item", None)
    if callable(item):  # torch tensors / numpy values holding one number
        try:
            numel = getattr(value, "numel", None)
            single = numel() == 1 if callable(numel) else getattr(value, "size", 1) == 1
            if single:
                return _jsonable(item(), depth + 1)
        except Exception:
            pass
    tolist = getattr(value, "tolist", None)
    if callable(tolist):
        try:
            return _jsonable(tolist(), depth + 1)
        except Exception:
            pass
    return str(value)


def _git(cwd: str, *args: str) -> Optional[str]:
    try:
        out = subprocess.run(
            ["git", *args], cwd=cwd, capture_output=True, text=True, timeout=10, encoding="utf-8", errors="replace"
        )
    except Exception:
        return None
    if out.returncode != 0:
        return None
    return out.stdout.strip()


def git_info(root: str, since_commit: Optional[str] = None) -> Optional[Dict[str, Any]]:
    commit = _git(root, "rev-parse", "HEAD")
    if commit is None and _git(root, "rev-parse", "--git-dir") is None:
        return None
    info: Dict[str, Any] = {
        "commit": commit,
        "branch": _git(root, "rev-parse", "--abbrev-ref", "HEAD"),
        "dirty": bool(_git(root, "status", "--porcelain", "--", *_scope(root))),
    }
    base = since_commit if since_commit and _git(root, "cat-file", "-e", f"{since_commit}^{{commit}}") is not None else None
    if base is None and commit:
        base = "HEAD"
    if base:
        stat = _git(root, "diff", "--stat", base, "--", *_scope(root))
        names = _git(root, "diff", "--name-only", base, "--", *_scope(root))
        info["base"] = base if base != "HEAD" else commit
        info["diffStat"] = (stat or "")[-4000:]
        info["changedFiles"] = [n for n in (names or "").splitlines() if n][:200]
    untracked = _git(root, "ls-files", "--others", "--exclude-standard", "--", *_scope(root))
    if untracked:
        info["untrackedFiles"] = untracked.splitlines()[:100]
    return info


# ---------------------------------------------------------------------------- language

LANGS = ("ko", "en")


def default_lang() -> str:
    """$RNOTE_LANG, else Korean when the system locale is Korean, else English."""
    explicit = os.environ.get("RNOTE_LANG", "").lower()
    if explicit in LANGS:
        return explicit
    for var in ("LC_ALL", "LC_MESSAGES", "LANG"):
        value = os.environ.get(var, "")
        if value:
            return "ko" if value.lower().startswith("ko") else "en"
    return "en"


def _say(ko: str, en: str, lang: Optional[str] = None) -> str:
    return ko if (lang if lang in LANGS else default_lang()) == "ko" else en


# ---------------------------------------------------------------------------- dashboard bundle

BUNDLE_SCHEMA = "rnote.bundle/1"
BUNDLE_FILE = "dashboard.rnote"  # the older separate dashboard file (removed when seen)
MAX_SERIES = 400
_last_bundle = 0.0


def _thin(series: List[Any], max_points: int = MAX_SERIES) -> List[Any]:
    if len(series) <= max_points:
        return series
    step = (len(series) - 1) / (max_points - 1)
    return [series[int(i * step + 0.5)] for i in range(max_points)]


def bundle_text(root: str) -> str:
    """Every version and run as one compact JSON text. Same shape as makeBundle in the plugin's
    src/derive.ts (without generatedAt): metric series thinned, only the run each version's
    architecture comes from keeps its architecture, and a few image/video thumbnails are embedded
    (thumbData) in place of their file paths."""
    versions = list_versions(root)
    runs = list_runs(root)
    evals = list_evals(root)
    thumbs = _thumb_data(root, runs, evals)
    keep = set()
    for v in versions:
        mine = [r for r in runs if r.get("version") == v.get("id") and (r.get("architecture") or {}).get("nodes")]
        if mine:
            keep.add(mine[-1]["id"])
    slim = []
    for r in runs:
        r = dict(r)
        r["metrics"] = _thin(r.get("metrics") or [])
        if r.get("id") not in keep:
            r["architecture"] = None
        if isinstance(r.get("media"), list):
            r["media"] = [_media_out(m, thumbs) for m in r["media"] if isinstance(m, dict)]
        slim.append(r)
    out: Dict[str, Any] = {"schema": BUNDLE_SCHEMA, "versions": versions, "runs": slim}
    if evals:
        out["evals"] = [{**e, "media": [_media_out(m, thumbs) for m in e["media"] if isinstance(m, dict)]} if isinstance(e.get("media"), list) else e for e in evals]
    return json.dumps(out, ensure_ascii=False, separators=(",", ":"), default=_json_default)


def write_bundle(root: Optional[str] = None) -> str:
    """Puts every version and run into the research note file (.rnote/project.rnote, key
    "records", as one JSON text), where the note's experiment tab draws them, on this machine or
    from a PC. The older separate dashboard file is removed."""
    root = root or find_root()
    d = _ensure(root)
    text = bundle_text(root)

    def change(hub: Dict[str, Any]) -> bool:
        if hub.get("records") == text:
            return False
        hub["records"] = text
        return True

    _update_hub(root, change)
    old = os.path.join(d["base"], BUNDLE_FILE)
    if os.path.exists(old):
        try:
            os.remove(old)
        except OSError:
            pass
    return _hub_path(root)


def _refresh_bundle(root: str, force: bool = False, every: float = 30.0) -> None:
    """Keeps the note's records current without rewriting it on every metric point."""
    global _last_bundle
    now = time.time()
    if not force and now - _last_bundle < every:
        return
    _last_bundle = now
    try:
        write_bundle(root)
    except Exception as exc:
        print(f"rnote: research note records not updated ({exc})", file=sys.stderr)


# ---------------------------------------------------------------------------- versions


def list_versions(root: Optional[str] = None) -> List[Dict[str, Any]]:
    root = root or find_root()
    vdir = _dirs(root)["versions"]
    if not os.path.isdir(vdir):
        return []
    out = []
    for name in os.listdir(vdir):
        if _VERSION_RE.match(name):
            try:
                out.append(_read_json(os.path.join(vdir, name)))
            except Exception as exc:  # a half-written or hand-broken file
                print(f"rnote: skipping {name}: {exc}", file=sys.stderr)
    out.sort(key=lambda v: v.get("number", 0))
    return out


def get_version(version_id: str, root: Optional[str] = None) -> Dict[str, Any]:
    root = root or find_root()
    vid = normalize_id(version_id)
    path = os.path.join(_dirs(root)["versions"], f"{vid}.json")
    if not os.path.exists(path):
        raise SystemExit(f"rnote: no version {vid} in {root}")
    return _read_json(path)


def latest_version(root: Optional[str] = None) -> Optional[Dict[str, Any]]:
    versions = list_versions(root)
    return versions[-1] if versions else None


def normalize_id(value: str) -> str:
    value = str(value).strip().lower()
    if value.startswith("v"):
        value = value[1:]
    if not value.isdigit():
        raise SystemExit(f"rnote: bad version id {value!r} (use v3 or 3)")
    return f"v{int(value):03d}"


def new_version(
    title: str,
    idea: str = "",
    summary: str = "",
    changes: Optional[Iterable[Any]] = None,
    hparams: Optional[Dict[str, Any]] = None,
    dataflow: Optional[Iterable[Any]] = None,
    architecture: Optional[Dict[str, Any]] = None,
    status: str = "draft",
    author: str = "user",
    parent: Optional[str] = None,
    result: str = "",
    metrics: Optional[Dict[str, Any]] = None,
    tags: Optional[Iterable[str]] = None,
    root: Optional[str] = None,
    extra: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Create the next version file and return it. `hparams` left out inherit the parent's."""
    root = root or find_root()
    d = _ensure(root)
    versions = list_versions(root)
    parent_rec = None
    if parent:
        parent_rec = get_version(parent, root)
    elif versions:
        parent_rec = versions[-1]
    number = (versions[-1]["number"] if versions else 0) + 1
    while True:  # claim the number atomically even if two writers race
        vid = f"v{number:03d}"
        path = os.path.join(d["versions"], f"{vid}.json")
        try:
            fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            os.close(fd)
            break
        except FileExistsError:
            number += 1
    inherited = dict((parent_rec or {}).get("hparams") or {})
    merged_hparams = {**inherited, **flatten(hparams or {})} if hparams is not None else inherited
    record: Dict[str, Any] = {
        "schema": VERSION_SCHEMA,
        "id": vid,
        "number": number,
        "parent": parent_rec["id"] if parent_rec else None,
        "title": title,
        "createdAt": _now(),
        "updatedAt": _now(),
        "author": author,
        "status": _status(status),
        "idea": idea,
        "summary": summary,
        "changes": [_change(c) for c in (changes or [])],
        "hparams": _jsonable(merged_hparams),
        "dataflow": [_flow(s) for s in dataflow] if dataflow is not None else list((parent_rec or {}).get("dataflow") or []),
        "architecture": architecture,
        "metrics": _jsonable(metrics or {}),
        "result": result,
        "tags": list(tags or []),
        "git": git_info(root, ((parent_rec or {}).get("git") or {}).get("commit")),
    }
    if extra:
        for k, v in extra.items():
            record.setdefault(k, _jsonable(v))
    _write_json(path, record)
    _refresh_bundle(root, force=True)
    return record


def update_version(version_id: str, root: Optional[str] = None, **fields: Any) -> Dict[str, Any]:
    """Merge fields into a version: `changes`/`tags` append, `hparams`/`metrics` merge,
    everything else replaces. Pass `refresh_git=True` to recompute the git section."""
    root = root or find_root()
    rec = get_version(version_id, root)
    refresh_git = fields.pop("refresh_git", False)
    for key, value in fields.items():
        if value is None:
            continue
        if key == "changes":
            rec["changes"] = list(rec.get("changes") or []) + [_change(c) for c in value]
        elif key == "tags":
            rec["tags"] = sorted(set(rec.get("tags") or []) | set(value))
        elif key in ("hparams", "metrics"):
            rec[key] = {**(rec.get(key) or {}), **_jsonable(flatten(value) if key == "hparams" else value)}
        elif key == "dataflow":
            rec["dataflow"] = [_flow(s) for s in value]
        elif key == "status":
            rec["status"] = _status(value)
        else:
            rec[key] = _jsonable(value)
    if refresh_git:
        parent = get_version(rec["parent"], root) if rec.get("parent") else None
        rec["git"] = git_info(root, ((parent or {}).get("git") or {}).get("commit"))
    rec["updatedAt"] = _now()
    _write_json(os.path.join(_dirs(root)["versions"], f"{rec['id']}.json"), rec)
    _refresh_bundle(root, force=True)
    return rec


# ---------------------------------------------------------------------------- drafts, locks, code snapshots
#
# A version is a draft (open: its code, hyperparameters and data flow may change) until training
# starts for it; then it is locked. Starting also keeps the project's code as it was in a git
# commit under refs/rnote/<version> (no branch, HEAD or index is touched), so a new draft can start
# from any earlier version's code. A version whose runs all failed or were stopped, and none
# finished, opens again as a draft.

SNAP_REF = "refs/rnote/"
SNAP_FILE_MAX = 5 * 1024 * 1024  # bigger new files (data, checkpoints) stay out of snapshots
_GIT_WHO = {"GIT_AUTHOR_NAME": "rnote", "GIT_AUTHOR_EMAIL": "rnote@localhost",
            "GIT_COMMITTER_NAME": "rnote", "GIT_COMMITTER_EMAIL": "rnote@localhost"}

# ---------------------------------------------------------------------------- several notes
#
# A project may hold several notes, one per folder (a paper each, say). The project's own note is
# .rnote/ at the top; every other note is a folder with its own .rnote/, code and paper/, listed in
# the top folder's .rnote/notes.json. A note's folder is its whole project: its versions keep and
# restore only that folder's code, and the top note leaves the other notes' folders out.

NOTES_FILE = "notes.json"
NOTES_SCHEMA = "rnote.notes/1"
NOTES_MAX = 50
_NOTE_SEGMENT = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$")
_NOTE_RESERVED = {".git", ".rnote", "node_modules", "__pycache__", "venv", ".venv", "site-packages"}


def clean_note_dir(v: Any) -> Optional[str]:
    """A note's folder relative to the project ('/'-separated), '' for the top note, or None when
    it can't be one: up to three plain names, no '.'/'..', nothing hidden or reserved."""
    if not isinstance(v, str):
        return None
    d = re.sub(r"/+$", "", re.sub(r"^\./+", "", v.strip().replace("\\", "/")))
    if not d:
        return ""
    parts = d.split("/")
    if len(parts) > 3 or any(not _NOTE_SEGMENT.match(x) or x in _NOTE_RESERVED or ".." in x or x.endswith(".") for x in parts):
        return None
    return "/".join(parts)


def read_notes(root: str) -> List[Dict[str, str]]:
    """The notes the project's registry lists (not the top one), cleaned."""
    try:
        data = _read_json(os.path.join(_dirs(root)["base"], NOTES_FILE))
    except Exception:
        return []
    items = data.get("notes") if isinstance(data, dict) else data
    out: List[Dict[str, str]] = []
    seen = set()
    for x in items if isinstance(items, list) else []:
        if not isinstance(x, dict):
            continue
        d = clean_note_dir(x.get("dir"))
        if not d or d in seen:
            continue
        seen.add(d)
        out.append({"dir": d, "title": str(x.get("title") or "")[:200], "createdAt": str(x.get("createdAt") or "")[:40]})
        if len(out) >= NOTES_MAX:
            break
    return out


def note_dir_problem(d: Optional[str], existing: List[str]) -> str:
    """Why a new note can't go in `d`: bad, taken, nested; '' when it can."""
    if not d:
        return "bad"
    for e in existing:
        if not e:
            continue
        if e == d:
            return "taken"
        if d.startswith(e + "/") or e.startswith(d + "/"):
            return "nested"
    return ""


def _scope(root: str) -> List[str]:
    """The git pathspec of this note's code: its folder without .rnote/ and the other notes'
    folders (the top note may hold them)."""
    return [".", ":(exclude).rnote"] + [f":(exclude,literal){n['dir']}" for n in read_notes(root)]


def _snap_ref(root: str, name: str) -> str:
    """Where a snapshot is kept. A note below the repository's top (a folder of the project, or a
    project inside a bigger repository) keeps its own under refs/rnote/at/<folder>/, so two notes'
    v001 don't overwrite each other."""
    prefix = (_git(root, "rev-parse", "--show-prefix") or "").strip().strip("/")
    if not prefix:
        return SNAP_REF + name
    parts = []
    for part in prefix.split("/"):
        part = re.sub(r"[^A-Za-z0-9_.-]", "_", part).replace("..", "_")
        if part.startswith("."):
            part = "_" + part
        if part.endswith(".lock") or part.endswith("."):
            part += "_"
        parts.append(part or "_")
    return SNAP_REF + "at/" + "/".join(parts) + "/" + name


def _git_env(root: str, env: Dict[str, str], *args: str) -> Optional[str]:
    try:
        out = subprocess.run(["git", *args], cwd=root, capture_output=True, text=True, timeout=120,
                             encoding="utf-8", errors="replace", env={**os.environ, **env})
    except Exception:
        return None
    return out.stdout.strip() if out.returncode == 0 else None


# An agent opens a draft and starts training when the researcher asks for it in the conversation
# (the agent guide says when). Throwing a draft away stays the person's (the research note's button,
# or a terminal of their own), unless the project is in research automation mode (project.rnote
# "automation": true).
_AGENT_ENV = ("CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CODEX_SANDBOX", "CODEX_SANDBOX_NETWORK_DISABLED", "CODEX_THREAD_ID")


def _agent_caller() -> str:
    """The coding agent this runs under ('' when none is seen): its environment, or (Linux) a
    claude or codex process among the ancestors."""
    for k in _AGENT_ENV:
        if os.environ.get(k):
            return "codex" if k.startswith("CODEX") else "claude"
    pid = os.getppid()
    for _ in range(40):
        if pid <= 1:
            break
        try:
            with open(f"/proc/{pid}/cmdline", "rb") as f:
                argv = [a.decode("utf-8", "replace") for a in f.read().split(b"\0")[:3] if a]
            with open(f"/proc/{pid}/stat", "rb") as f:
                pid = int(f.read().rsplit(b")", 1)[1].split()[1])
        except (OSError, ValueError, IndexError):
            break
        for a in argv[:2]:
            name = os.path.basename(a).lower()
            if name in ("claude", "codex") or name.startswith("codex-") or a.replace("\\", "/").rstrip("/").endswith(("/claude-code/cli.js", "/claude-code/cli.mjs", "/codex/bin/codex.js", "/bin/codex", "/bin/claude")):
                return "codex" if "codex" in name or "codex" in a else "claude"
    return ""


def _automation(root: str) -> bool:
    hub = _read_hub(root) or {}
    return hub.get("automation") is True


def _person_only(root: str, person: bool, what: str) -> None:
    """Refuses an agent `what` (new: a version made outside the draft flow, discard: throwing a
    draft away) unless the person asked through the note (`person`) or the project is in research
    automation mode."""
    if person or not _agent_caller() or _automation(root):
        return
    if what == "new":
        raise SystemExit(_say(
            "에이전트는 new 대신 python .rnote/rnote.py draft --title \"...\" 로 새 버전의 초안을 여세요. 버전이 하나도 없으면 초안 없이 코드를 준비하면 돼요.",
            "Agents open a new version as a draft instead: python .rnote/rnote.py draft --title \"...\". With no versions at all, get the code ready without one."))
    raise SystemExit(_say(
        "초안을 버리는 일은 연구자가 해요. 연구노트 실험 탭에서 그 초안의 '초안 버리기'를 눌러 달라고 하세요.",
        "Discarding a draft is the researcher's: ask them to press the draft's discard button in the research note's Experiments tab."))


def is_locked(rec: Dict[str, Any]) -> bool:
    """Locked once training started for it. Older records without the field: all but drafts."""
    if "locked" in rec:
        return bool(rec["locked"])
    return rec.get("status") != "draft"


def open_draft(root: Optional[str] = None) -> Optional[Dict[str, Any]]:
    drafts = [v for v in list_versions(root) if not is_locked(v) and v.get("status") != "abandoned"]
    return drafts[-1] if drafts else None


def _code_tree(root: str) -> Optional[Dict[str, Any]]:
    """The project's files as they are now, as a git tree (None: not git). Big new files and
    .rnote/ are left out; ignored files too."""
    if _git(root, "rev-parse", "--git-dir") is None:
        return None
    import tempfile

    fd, index = tempfile.mkstemp(prefix="rnote-index-")
    os.close(fd)
    os.remove(index)
    env = {"GIT_INDEX_FILE": index, **_GIT_WHO}
    try:
        head = _git(root, "rev-parse", "--verify", "-q", "HEAD")
        if head and _git_env(root, env, "read-tree", head) is None:
            return None
        others = _git(root, "ls-files", "-z", "--others", "--exclude-standard", "--", *_scope(root)) or ""
        skipped = []
        for rel in [x for x in others.split("\0") if x]:
            try:
                if os.path.getsize(os.path.join(root, rel)) > SNAP_FILE_MAX:
                    skipped.append(rel)
            except OSError:
                pass
        excludes = [f":(exclude,literal){rel}" for rel in skipped[:500]]
        if _git_env(root, env, "add", "-A", "--", *_scope(root), *excludes) is None:
            return None
        tree = _git_env(root, env, "write-tree")
        return {"tree": tree, "head": head, "skipped": skipped} if tree else None
    finally:
        try:
            os.remove(index)
        except OSError:
            pass


def snapshot_code(root: str, name: str) -> Optional[Dict[str, Any]]:
    """Keeps the project's files as they are now in a commit at refs/rnote/<name> (None: not git)."""
    now = _code_tree(root)
    if not now:
        return None
    head = now["head"]
    commit = _git_env(root, _GIT_WHO, "commit-tree", now["tree"], "-m", f"rnote {name}", *(["-p", head] if head else []))
    ref = _snap_ref(root, name)
    if not commit or _git(root, "update-ref", ref, commit) is None:
        return None
    snap: Dict[str, Any] = {"ref": ref, "commit": commit, "at": _now()}
    if now["skipped"]:
        snap["skipped"] = now["skipped"][:50]
    return snap


def code_changed_since(root: str, rec: Dict[str, Any]) -> bool:
    """True when the project's code differs from the version's snapshot (False when unknown)."""
    commit = (rec.get("snapshot") or {}).get("commit")
    if not commit:
        return False
    then = _git(root, "rev-parse", "-q", "--verify", f"{commit}^{{tree}}")
    now = _code_tree(root)
    if not then or not now:
        return False
    if now["tree"] == then:
        return False
    # the snapshot holds the whole repository; compare only this project's part of it
    diff = _git(root, "diff", "--name-only", "--relative", then, now["tree"], "--", *_scope(root))
    return bool(diff)


def restore_code(root: str, commit: str) -> Dict[str, Any]:
    """Puts the project's files back as they were in `commit` (a snapshot). What is there now is
    kept first under refs/rnote/backup/<time>. Files the snapshot didn't have are removed; ignored
    files (data, outputs) and .rnote/ stay as they are."""
    stamp = _dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    backup = snapshot_code(root, f"backup/{stamp}")
    if not backup:
        raise SystemExit(_say("지금 코드를 백업하지 못해서 되돌리지 않았어요.", "Could not back up the current code, so nothing was changed."))
    import tempfile

    fd, index = tempfile.mkstemp(prefix="rnote-index-")
    os.close(fd)
    os.remove(index)
    try:
        extra = _git(root, "diff", "-z", "--name-only", "--no-renames", "--diff-filter=A", "--relative",
                     commit, backup["commit"], "--", *_scope(root)) or ""
        removed = 0
        for rel in [x for x in extra.split("\0") if x]:
            try:
                os.remove(os.path.join(root, rel))
                removed += 1
            except OSError:
                pass
        if _git_env(root, {"GIT_INDEX_FILE": index}, "checkout", commit, "--", *_scope(root)) is None:
            raise SystemExit(_say(f"코드를 되돌리지 못했어요. 지금 코드는 {backup['ref']}에 백업돼 있어요.",
                                  f"Could not restore the code. The current code is backed up at {backup['ref']}."))
    finally:
        try:
            os.remove(index)
        except OSError:
            pass
    return {"backup": backup["ref"], "removed": removed}


def _flow_for(hub: Dict[str, Any], versions: Dict[str, Dict[str, Any]], vid: Optional[str]) -> Any:
    """The data-flow graph a version has in the note: its own, else its parent's, else the design's."""
    flows = hub.get("versionFlows") if isinstance(hub.get("versionFlows"), dict) else {}
    seen = set()
    while vid and vid not in seen:
        seen.add(vid)
        if isinstance(flows.get(vid), list) and flows[vid]:
            return flows[vid]
        vid = (versions.get(vid) or {}).get("parent")
    flow = (hub.get("design") or {}).get("flow") if isinstance(hub.get("design"), dict) else None
    return flow if isinstance(flow, list) else []


_NODE_FIELDS = ("title", "kind", "inputs", "summary", "points", "output", "open")


def _node_text(n: Dict[str, Any], indent: str = "    ") -> List[str]:
    out = []
    for k in _NODE_FIELDS[1:]:
        v = n.get(k)
        if v in (None, "", []):
            continue
        out.append(f"{indent}{k}: {', '.join(map(str, v)) if isinstance(v, list) else v}")
    return out


def draft_changes(root: str) -> str:
    """What changed in the open draft since the version it came from, as text for an agent: the
    data-flow graph (nodes added, changed, removed), the title and idea typed in the note, the
    hyperparameter config and the code. The person's own edits in the note show up here."""
    root = os.path.abspath(root)
    draft = open_draft(root)
    if not draft:
        return _say("열린 초안이 없어요. 연구자에게 연구노트의 '새 버전 개발'로 초안을 열어 달라고 하세요.",
                    "No draft is open. Ask the researcher to open one with 'New version' in the research note.")
    vid, parent = draft["id"], draft.get("parent")
    by_id = {v["id"]: v for v in list_versions(root)}
    hub = _read_hub(root) or {}
    lines = [_say(f"초안 {vid} ({parent or '-'}에서 복사)에서 바뀐 것", f"Changes in draft {vid} (copied from {parent or '-'})"), ""]
    told = False

    notes = (hub.get("versionNotes") or {}).get(vid) if isinstance(hub.get("versionNotes"), dict) else None
    if isinstance(notes, dict) and any(str(notes.get(k) or "").strip() for k in ("title", "idea")):
        told = True
        lines.append(_say("## 연구자가 적은 제목·아이디어 (연구노트)", "## Title and idea the researcher typed (research note)"))
        for k in ("title", "idea"):
            if str(notes.get(k) or "").strip():
                lines.append(f"- {k}: {notes[k]}")
        lines.append("")

    now = {n.get("id"): n for n in _flow_for(hub, by_id, vid) if isinstance(n, dict)}
    before = {n.get("id"): n for n in _flow_for(hub, by_id, parent) if isinstance(n, dict)} if parent else {}
    flow: List[str] = []
    for nid, n in now.items():
        if nid not in before:
            flow.append(_say(f"+ 추가: {n.get('title') or nid} [{nid}]", f"+ added: {n.get('title') or nid} [{nid}]"))
            flow += _node_text(n)
            continue
        old = before[nid]
        same = lambda k: json.dumps(old.get(k) or None, sort_keys=True, ensure_ascii=False) == json.dumps(n.get(k) or None, sort_keys=True, ensure_ascii=False)
        diffs = [k for k in _NODE_FIELDS if not same(k)]
        if diffs:
            flow.append(_say(f"~ 바뀜: {n.get('title') or nid} [{nid}]", f"~ changed: {n.get('title') or nid} [{nid}]"))
            for k in diffs:
                fmt = lambda v: ", ".join(map(str, v)) if isinstance(v, list) else ("" if v is None else str(v))
                flow.append(f"    {k}: {fmt(old.get(k)) or '-'}  →  {fmt(n.get(k)) or '-'}")
    for nid, n in before.items():
        if nid not in now:
            flow.append(_say(f"- 삭제: {n.get('title') or nid} [{nid}]", f"- removed: {n.get('title') or nid} [{nid}]"))
    if flow:
        told = True
        lines.append(_say("## 데이터 흐름 연결도 (project.rnote의 versionFlows)", "## Data-flow graph (versionFlows in project.rnote)"))
        lines += flow + [""]
    pending = _pending(hub, vid)
    if pending:
        told = True
        titles = [f"{(now.get(p) or before.get(p) or {}).get('title') or p} [{p}]" + ("" if p in now else _say(" (삭제)", " (removed)")) for p in pending]
        lines.append(_say("## 반영 전: 연구자가 연결도에서 고쳤고 코드에는 아직 없는 노드",
                          "## Pending: nodes the researcher changed in the graph that the code doesn't have yet"))
        lines += [f"- {x}" for x in titles]
        lines.append(_say("코드에 반영한 뒤 `rnote.py flow --node '<JSON>'`로 그 노드를 실제 코드가 하는 일로 고쳐 적으세요(반영 전 표시가 지워져요). "
                          "적힌 그대로가 맞으면 `rnote.py flow --applied <id>`.",
                          "Once the code has it, rewrite the node with `rnote.py flow --node '<JSON>'` to say what the code does (that clears it), "
                          "or `rnote.py flow --applied <id>` when it is right as written."))
        lines.append("")

    snap = (by_id.get(parent or "") or {}).get("snapshot") or {}
    commit = snap.get("commit")
    config = _note_config(root)
    if config and commit:
        then = _git(root, "show", f"{commit}:./{config}")
        try:
            with open(os.path.join(root, config), encoding="utf-8") as f:
                current = f.read()
        except OSError:
            current = None
        if then is not None and current is not None and then.strip() != current.strip():
            import difflib

            told = True
            lines.append(_say(f"## 하이퍼파라미터 ({config}, {parent} 학습 때와 비교)", f"## Hyperparameters ({config}, against {parent}'s training)"))
            lines += [l.rstrip("\n") for l in difflib.unified_diff(then.strip().splitlines(), current.strip().splitlines(), lineterm="", n=0)][2:]
            lines.append("")
    if commit:
        tree = _code_tree(root)
        then_tree = _git(root, "rev-parse", "-q", "--verify", f"{commit}^{{tree}}")
        if tree and then_tree and tree["tree"] != then_tree:
            stat = _git(root, "diff", "--stat", "--relative", then_tree, tree["tree"], "--", *_scope(root))
            if stat:
                told = True
                lines.append(_say(f"## 코드 ({parent} 학습 때와 비교, git diff {commit[:12]})", f"## Code (against {parent}'s training, git diff {commit[:12]})"))
                lines += stat.splitlines() + [""]
    if not told:
        lines.append(_say("바뀐 것이 없어요.", "Nothing has changed."))
    return "\n".join(lines).rstrip()


def _give_flow(root: str, vid: str, source: Optional[str]) -> None:
    """A new version starts with a copy of its source's data-flow graph (or the design's)."""
    import copy

    by_id = {v["id"]: v for v in list_versions(root)}

    def change(hub: Dict[str, Any]) -> bool:
        flow = _flow_for(hub, by_id, source)
        flows = hub.get("versionFlows") if isinstance(hub.get("versionFlows"), dict) else {}
        if not flow or vid in flows:
            return False
        flows[vid] = copy.deepcopy(flow)
        hub["versionFlows"] = flows
        # edits the person made there and the code never got travel with the copy, still unapplied
        carried = _pending(hub, source) if source else []
        if carried:
            _set_pending(hub, vid, carried)
        return True

    _update_hub(root, change)


# ---------------------------------------------------------------------------- a draft's data-flow graph
#
# Each version has its own copy of the graph (versionFlows in project.rnote). The person edits the
# draft's copy in the note; those nodes stay "pending" (versionNotes[<id>].pending) until an agent
# has put them into the code and rewritten them with `rnote.py flow`, so the graph says what the
# code does when training starts.

FLOW_STATUSES = ("todo", "discussing", "decided")
_FLOW_ID_RE = re.compile(r"^[A-Za-z0-9_.:-]{1,64}$")


def _pending(hub: Dict[str, Any], vid: Optional[str]) -> List[str]:
    notes = hub.get("versionNotes") if isinstance(hub.get("versionNotes"), dict) else {}
    mine = notes.get(vid) if isinstance(notes.get(vid), dict) else {}
    got = mine.get("pending")
    return [x for x in got if isinstance(x, str)] if isinstance(got, list) else []


def _set_pending(hub: Dict[str, Any], vid: str, ids: List[str]) -> None:
    notes = hub.get("versionNotes") if isinstance(hub.get("versionNotes"), dict) else {}
    mine = dict(notes.get(vid)) if isinstance(notes.get(vid), dict) else {}
    ids = list(dict.fromkeys(ids))[:200]
    if ids:
        mine["pending"] = ids
    else:
        mine.pop("pending", None)
    if mine:
        notes[vid] = mine
    else:
        notes.pop(vid, None)
    hub["versionNotes"] = notes


def _clean_node(raw: Any, old: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """A node from an agent, merged over the node it replaces (fields left out are kept)."""
    if not isinstance(raw, dict):
        raise SystemExit(_say("노드는 JSON 객체여야 해요.", "A node must be a JSON object."))
    nid = str(raw.get("id") or "").strip()
    if not _FLOW_ID_RE.match(nid):
        raise SystemExit(_say(f"노드 id가 올바르지 않아요: {nid!r}", f"Not a valid node id: {nid!r}"))
    node: Dict[str, Any] = dict(old) if old else {"id": nid, "title": nid, "kind": "", "inputs": [], "summary": "",
                                                  "points": [], "output": "", "open": [], "status": "decided"}

    def text(v: Any, cap: int) -> str:
        return str(v).strip()[:cap]

    def items(v: Any) -> List[str]:
        v = v if isinstance(v, list) else [v] if isinstance(v, str) and v.strip() else []
        return [text(x, 500) for x in v if str(x).strip()][:40]

    for k in ("title", "summary", "output"):
        if k in raw:
            node[k] = text(raw[k], 200 if k == "title" else 4000)
    if "kind" in raw:
        node["kind"] = text(raw["kind"], 32)
    for k in ("points", "open"):
        if k in raw:
            node[k] = items(raw[k])
    if "inputs" in raw:
        node["inputs"] = list(dict.fromkeys(i for i in items(raw["inputs"]) if _FLOW_ID_RE.match(i)))[:24]
    if raw.get("status") in FLOW_STATUSES:
        node["status"] = raw["status"]
    node["id"] = nid
    if not node.get("title"):
        node["title"] = nid
    return node


def edit_flow(root: str, nodes: List[Any], remove: List[str], applied: List[str]) -> Dict[str, Any]:
    """Changes the open draft's data-flow graph: `nodes` replace or add nodes by id (fields left
    out are kept), `remove` takes nodes out (and their links), `applied` marks the person's edits as
    in the code. Every node written or removed here counts as applied."""
    import copy

    root = os.path.abspath(root)
    draft = open_draft(root)
    if not draft:
        raise SystemExit(_say("열린 초안이 없어요. 확정된 버전의 연결도는 바꿀 수 없어요. 연구자에게 '새 버전 개발'로 초안을 열어 달라고 하세요.",
                              "No draft is open; a locked version's graph can't change. Ask the researcher to open one with 'New version'."))
    vid = draft["id"]
    by_id = {v["id"]: v for v in list_versions(root)}
    out: Dict[str, Any] = {"version": vid}

    def change(hub: Dict[str, Any]) -> bool:
        flows = hub.get("versionFlows") if isinstance(hub.get("versionFlows"), dict) else {}
        flow = flows.get(vid) if isinstance(flows.get(vid), list) and flows.get(vid) else copy.deepcopy(_flow_for(hub, by_id, vid))
        flow = [n for n in flow if isinstance(n, dict)]
        done: List[str] = []
        for raw in nodes:
            nid = str((raw or {}).get("id") or "").strip() if isinstance(raw, dict) else ""
            at = next((i for i, n in enumerate(flow) if n.get("id") == nid), None)
            node = _clean_node(raw, flow[at] if at is not None else None)
            if at is None:
                flow.append(node)
            else:
                flow[at] = node
            done.append(node["id"])
        for nid in remove:
            flow = [n for n in flow if n.get("id") != nid]
            for n in flow:
                if isinstance(n.get("inputs"), list) and nid in n["inputs"]:
                    n["inputs"] = [i for i in n["inputs"] if i != nid]
            done.append(nid)
        pending = _pending(hub, vid)
        clear = set(pending) if "all" in applied else set(applied) | set(done)
        left = [p for p in pending if p not in clear]
        out["pending"] = left
        if not nodes and not remove and left == pending:
            return False
        if nodes or remove:
            flows[vid] = flow
            hub["versionFlows"] = flows
        _set_pending(hub, vid, left)
        return True

    _update_hub(root, change)
    return out


def flow_text(root: str, vid: Optional[str] = None) -> str:
    """A version's graph as text (default: the open draft, else the newest), pending nodes marked."""
    root = os.path.abspath(root)
    versions = list_versions(root)
    by_id = {v["id"]: v for v in versions}
    if vid:
        vid = normalize_id(vid)
    else:
        d = open_draft(root)
        vid = d["id"] if d else (versions[-1]["id"] if versions else None)
    hub = _read_hub(root) or {}
    flow = [n for n in _flow_for(hub, by_id, vid) if isinstance(n, dict)]
    pending = set(_pending(hub, vid))
    rec = by_id.get(vid or "")
    state = _say("초안", "draft") if rec and not is_locked(rec) else _say("확정", "locked")
    lines = [_say(f"{vid or '-'} 데이터 흐름 연결도 ({state})", f"{vid or '-'} data-flow graph ({state})"), ""]
    for n in flow:
        mark = _say("  ← 반영 전(연구자가 고침, 코드에 아직 없음)", "  ← pending (the researcher's edit, not in the code yet)") if n.get("id") in pending else ""
        lines.append(f"- {n.get('title') or n.get('id')} [{n.get('id')}]{mark}")
        lines += _node_text(n)
    gone = [p for p in pending if p not in {n.get("id") for n in flow}]
    if gone:
        lines.append(_say(f"반영 전 삭제: {', '.join(gone)} (연구자가 지운 노드; 코드에서도 빼야 해요)",
                          f"Pending removal: {', '.join(gone)} (nodes the researcher deleted; take them out of the code too)"))
    return "\n".join(lines).rstrip()


# ---------------------------------------------------------------------------- analysis
#
# The research note's analysis tab: each version's main metric against its nearest ancestor that
# has it, a verdict from the difference (src/analysis.ts does the same; a test keeps them equal),
# and what an agent or the person wrote about it (project.rnote "analysis").

VERDICTS = ("improved", "neutral", "worse", "error", "baseline")
_VERDICT_NAMES = {
    "improved": ("개선", "improved"), "neutral": ("효과 없음", "no effect"), "worse": ("악화", "worse"),
    "error": ("실패", "failed"), "baseline": ("새 기준", "new baseline"), "running": ("학습 중", "training"),
    "none": ("판정 없음", "nothing to judge"),
}


def _verdict_name(v: str) -> str:
    ko, en = _VERDICT_NAMES.get(v, (v, v))
    return _say(ko, en)


def _higher_is_better(metric: str) -> bool:
    return not re.search(r"loss|err|perplex|ppl|mse|mae|rmse|wer|cer|fid", metric, re.I)


def _metric_base(key: str) -> str:
    return key[:-5] if key.endswith("_mean") else key


def _num(v: Any) -> Optional[float]:
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return None
    return float(v) if v == v and v not in (float("inf"), float("-inf")) else None


def _metric_of(metrics: Dict[str, Any], base: str) -> Optional[Dict[str, float]]:
    value = _num(metrics.get(f"{base}_mean"))
    if value is None:
        value = _num(metrics.get(base))
    if value is None:
        return None
    std = _num(metrics.get(f"{base}_std"))
    return {"value": value} if std is None else {"value": value, "std": std}


def _headline(v: Dict[str, Any], runs: List[Dict[str, Any]]) -> Dict[str, Any]:
    """The version's own metrics, else its newest run's final (or last, once it ended) metrics."""
    if v.get("metrics"):
        return v["metrics"]
    for r in reversed(runs):
        if r.get("final"):
            return r["final"]
        series = r.get("metrics") or []
        last = {k: x for k, x in (series[-1] if series else {}).items() if k not in ("t", "step")}
        if last and r.get("status", "unknown") != "running":
            return last
    return {}


def _metric_bases(metrics_list: List[Dict[str, Any]]) -> List[str]:
    count: Dict[str, int] = {}
    for metrics in metrics_list:
        seen = []
        for k, x in metrics.items():
            if _num(x) is None or k.endswith("_std"):
                continue
            b = _metric_base(k)
            if b not in seen:
                seen.append(b)
        for b in seen:
            count[b] = count.get(b, 0) + 1
    return [k for k, _ in sorted(count.items(), key=lambda kv: -kv[1])]


def analysis_rows(versions: List[Dict[str, Any]], runs: List[Dict[str, Any]], base: Optional[str] = None,
                  vs: Optional[Dict[str, str]] = None) -> Dict[str, Any]:
    """Each version's main metric, the version it is compared with (`vs` sets it) and the verdict
    the numbers give."""
    vs = vs or {}
    by_v: Dict[str, List[Dict[str, Any]]] = {}
    for r in runs:
        by_v.setdefault(r.get("version"), []).append(r)
    metrics = {v["id"]: _headline(v, by_v.get(v["id"], [])) for v in versions}
    bases = _metric_bases([metrics[v["id"]] for v in versions])
    base = base or (bases[0] if bases else "")
    by_id = {v["id"]: v for v in versions}
    value = {vid: _metric_of(m, base) for vid, m in metrics.items()} if base else {}
    higher = _higher_is_better(base)
    rows = []
    for v in versions:
        if v.get("status") == "draft":
            continue
        val = value.get(v["id"])
        pick = vs.get(v["id"])
        ref = pick if pick and pick != v["id"] and value.get(pick) else None
        seen = {v["id"]}
        p = None if ref else v.get("parent")
        while p and p not in seen and p in by_id:
            seen.add(p)
            if value.get(p):
                ref = p
                break
            p = by_id[p].get("parent")
        rv = value.get(ref) if ref else None
        delta = None
        if any(r.get("status") == "running" for r in by_v.get(v["id"], [])):
            auto = "running"
        elif not val:
            auto = "error" if v.get("status") == "failed" else "none"
        elif not rv:
            auto = "baseline"
        else:
            delta = val["value"] - rv["value"]
            tol = max(val.get("std", 0.0), rv.get("std", 0.0), abs(rv["value"]) * 0.005)
            auto = "neutral" if abs(delta) <= tol else ("improved" if (delta > 0) == higher else "worse")
        rows.append({"id": v["id"], "value": val, "ref": ref, "refValue": rv, "delta": delta, "auto": auto})
    return {"metric": base, "metrics": bases, "rows": rows}


def _analysis_of(hub: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    a = (hub or {}).get("analysis")
    return a if isinstance(a, dict) else {}


def _vs_of(a: Dict[str, Any]) -> Dict[str, str]:
    marks = a.get("versions") if isinstance(a.get("versions"), dict) else {}
    return {k: m["vs"] for k, m in marks.items() if isinstance(m, dict) and isinstance(m.get("vs"), str) and m["vs"]}


def _fmt_mv(mv: Optional[Dict[str, float]]) -> str:
    if not mv:
        return "-"
    out = f"{mv['value']:.4g}"
    return out + (f" ± {mv['std']:.2g}" if "std" in mv else "")


def analysis_text(root: str) -> str:
    hub = _read_hub(root)
    a = _analysis_of(hub)
    versions = list_versions(root)
    got = analysis_rows(versions, list_runs(root), str(a.get("metric") or "") or None, _vs_of(a))
    if not got["metric"]:
        return _say("비교할 지표가 아직 없어요. 학습이 끝나면 버전이나 실행에 지표가 남아요.",
                    "No metric to compare yet; a finished run leaves metrics on its version or run.")
    marks = a.get("versions") if isinstance(a.get("versions"), dict) else {}
    by_id = {v["id"]: v for v in versions}
    lines = [_say(f"주요 지표: {got['metric']} ({'높을수록' if _higher_is_better(got['metric']) else '낮을수록'} 좋음)",
                  f"Main metric: {got['metric']} ({'higher' if _higher_is_better(got['metric']) else 'lower'} is better)")]
    others = [m for m in got["metrics"] if m != got["metric"]]
    if others:
        lines.append(_say("다른 지표: ", "Other metrics: ") + ", ".join(others))
    lines.append("")
    for r in got["rows"]:
        v = by_id[r["id"]]
        mark = marks.get(r["id"]) if isinstance(marks.get(r["id"]), dict) else {}
        vs = _say("비교 대상 없음", "nothing to compare with")
        if r["ref"]:
            vs = f"vs {r['ref']} {_fmt_mv(r['refValue'])}" + (f" ({r['delta']:+.4g})" if r["delta"] is not None else "")
        verdict = _say("자동: ", "auto: ") + _verdict_name(r["auto"])
        if mark.get("verdict"):
            verdict = _verdict_name(mark["verdict"]) + (f" ({mark['by']})" if mark.get("by") else _say(" (연구자)", " (researcher)")) + f" · {verdict}"
        lines.append(f"{r['id']} [{v.get('status')}] {v.get('title') or ''}")
        lines.append(f"    {_fmt_mv(r['value'])} | {vs} | {verdict}")
        for hy in _hypotheses(hub or {}, r["id"]):
            hv = hy.get("verdict")
            lines.append(f"    {hy['id']} [{_say(*_HYP_NAME[hv]) if hv in _HYP_NAME else _say('판정 전', 'not judged')}] {hy['text'][:160]}"
                         + (_say(" — 측정: ", " — measured by: ") + ", ".join(hy["measure"]) if hy.get("measure") else ""))
        if mark.get("note"):
            lines.append(_say("    해석", "    reading") + (f" ({mark['by']})" if mark.get("by") else _say(" (연구자)", " (researcher)")) + f": {mark['note']}")
        elif v.get("result"):
            lines.append(_say("    기록의 결과: ", "    record's result: ") + str(v["result"]).replace("\n", " ")[:300])
    lines.append("")
    summary = str(a.get("summary") or "").strip()
    lines.append(_say("전체 해석", "Overall reading") + (f" ({a['summaryBy']})" if summary and a.get("summaryBy") else "") + ":")
    lines.append(summary or _say("(아직 없음)", "(none yet)"))
    return "\n".join(lines)


def edit_analysis(root: str, metric: Optional[str] = None, version: Optional[str] = None, verdict: Optional[str] = None,
                  note: Optional[str] = None, summary: Optional[str] = None, vs: Optional[str] = None) -> bool:
    """Writes the analysis tab's verdicts and readings. `verdict` "auto" and an empty note, `vs`
    or summary clear them. `vs` is the version this one is compared with. What an agent writes
    carries its name; the person's own carries none."""
    if not os.path.exists(_hub_path(root)):
        raise SystemExit(_say("연구노트(.rnote/project.rnote)가 없어요. 연구노트를 먼저 열어 주세요.",
                              "There is no research note (.rnote/project.rnote) here; open the research note first."))
    vid = None
    known = {v["id"] for v in list_versions(root)}
    if version is not None:
        vid = normalize_id(version)
        if vid not in known:
            raise SystemExit(_say(f"버전 {vid}이(가) 없어요.", f"There is no version {vid}."))
    if (verdict is not None or note is not None or vs is not None) and not vid:
        raise SystemExit(_say("--verdict, --note, --vs에는 --version이 필요해요.", "--verdict, --note and --vs need --version."))
    if vs:
        vs = normalize_id(vs)
        if vs not in known or vs == vid:
            raise SystemExit(_say(f"비교 대상 {vs}이(가) 올바르지 않아요.", f"Not a version to compare with: {vs}."))
    if verdict is not None and verdict != "auto" and verdict not in VERDICTS:
        raise SystemExit(_say(f"판정은 {', '.join(VERDICTS)}, auto 중 하나예요.", f"A verdict is one of {', '.join(VERDICTS)}, auto."))
    by = _agent_caller()

    def change(hub: Dict[str, Any]) -> bool:
        a = dict(_analysis_of(hub))
        before = json.dumps(a, sort_keys=True)
        if metric is not None:
            a["metric"] = metric.strip()[:100]
        if summary is not None:
            a["summary"] = summary.strip()[:20000]
            a["summaryBy"] = by if a["summary"] and by else ""
        if vid:
            marks = dict(a.get("versions") or {}) if isinstance(a.get("versions"), dict) else {}
            mark = dict(marks.get(vid) or {}) if isinstance(marks.get(vid), dict) else {}
            if verdict is not None:
                mark.pop("verdict", None) if verdict == "auto" else mark.__setitem__("verdict", verdict)
            if note is not None:
                mark.pop("note", None) if not note.strip() else mark.__setitem__("note", note.strip()[:4000])
            if vs is not None:
                mark.pop("vs", None) if not vs else mark.__setitem__("vs", vs)
            mark.pop("by", None)
            if by and (mark.get("verdict") or mark.get("note") or mark.get("vs")):
                mark["by"] = by
            if mark.get("verdict") or mark.get("note") or mark.get("vs"):
                marks[vid] = mark
            else:
                marks.pop(vid, None)
            a["versions"] = marks
        for k in [k for k, x in a.items() if x in ("", {}, None)]:
            del a[k]
        if json.dumps(a, sort_keys=True) == before:
            return False
        if a:
            hub["analysis"] = a
        else:
            hub.pop("analysis", None)
        return True

    return _update_hub(root, change)


# ---------------------------------------------------------------------------- references
#
# One list in project.rnote (design.references): what was read while designing and changing
# experiments (uses of kind "research": where, and what for) and what the paper cites (kind
# "paper": the section, and what for, with the BibTeX key). The research note's References tab
# shows both. Agents record what they consult with `ref add`; `paper --refs` reads the paper's
# \cite commands and .bib files and keeps the "paper" uses in step with them.

_REF_KEY_RE = re.compile(r"^[A-Za-z0-9_:./+-]{1,100}$")


def _norm_title(t: str) -> str:
    return re.sub(r"[^0-9a-z가-힣]+", " ", (t or "").lower()).strip()


def _arxiv_of(text: str) -> str:
    m = re.search(r"(?:arxiv\.org/(?:abs|pdf)/|arxiv:\s*)(\d{4}\.\d{4,5})", text or "", re.I) or re.match(r"^(\d{4}\.\d{4,5})(v\d+)?$", (text or "").strip())
    return m.group(1) if m else ""


def _doi_of(text: str) -> str:
    m = re.search(r"(10\.\d{4,9}/[^\s\"'<>]+)", text or "")
    return m.group(1).rstrip(".,;)").lower() if m else ""


def _refs(hub: Dict[str, Any]) -> List[Dict[str, Any]]:
    design = hub.get("design")
    if not isinstance(design, dict):
        hub["design"] = design = {}
    refs = design.get("references")
    if not isinstance(refs, list):
        refs = design["references"] = []
    return refs


def _find_ref(refs: List[Dict[str, Any]], key: str = "", doi: str = "", arxiv: str = "", url: str = "", title: str = "", rid: str = "") -> Optional[Dict[str, Any]]:
    for r in refs:
        if not isinstance(r, dict):
            continue
        if rid and r.get("id") == rid:
            return r
        if key and r.get("key") == key:
            return r
        if doi and (r.get("doi", "").lower() == doi or _doi_of(r.get("url", "")) == doi):
            return r
        if arxiv and (r.get("arxiv") == arxiv or _arxiv_of(r.get("url", "")) == arxiv):
            return r
        if url and r.get("url") and r.get("url").rstrip("/") == url.rstrip("/"):
            return r
        if title and _norm_title(r.get("title", "")) == _norm_title(title) and len(_norm_title(title)) > 8:
            return r
    return None


def _add_use(ref: Dict[str, Any], kind: str, where: str, what: str, by: str) -> bool:
    uses = ref.get("uses") if isinstance(ref.get("uses"), list) else []
    ref["uses"] = uses
    where, what = where.strip()[:200], what.strip()[:1000]
    if not where and not what:
        return False
    for u in uses:
        if isinstance(u, dict) and u.get("kind", "research") == kind and u.get("where", "") == where:
            if what and u.get("what") != what:
                u["what"] = what
                u.pop("by", None)
                if by:
                    u["by"] = by
                u["at"] = _now()
                return True
            return False
    use = {"kind": kind, "where": where, "what": what, "at": _now()}
    if by:
        use["by"] = by
    uses.append(use)
    return True


def edit_ref(root: str, fields: Dict[str, str], kind: str = "research", where: str = "", what: str = "", target: str = "") -> Dict[str, Any]:
    """Adds a reference (or finds the one already there by id, key, DOI, arXiv id, URL or title) and
    records where it was used and what for."""
    if not os.path.exists(_hub_path(root)):
        raise SystemExit(_say("연구노트(.rnote/project.rnote)가 없어요. 연구노트를 먼저 열어 주세요.",
                              "There is no research note (.rnote/project.rnote) here; open the research note first."))
    if fields.get("key") and not _REF_KEY_RE.match(fields["key"]):
        raise SystemExit(_say(f"BibTeX 키가 올바르지 않아요: {fields['key']!r}", f"Not a valid BibTeX key: {fields['key']!r}"))
    by = _agent_caller()
    out: Dict[str, Any] = {}

    def change(hub: Dict[str, Any]) -> bool:
        refs = _refs(hub)
        url = fields.get("url", "")
        doi = (fields.get("doi") or _doi_of(url)).lower()
        arxiv = fields.get("arxiv") or _arxiv_of(url)
        ref = _find_ref(refs, rid=target, key=target) if target else _find_ref(refs, fields.get("key", ""), doi, arxiv, url, fields.get("title", ""))
        if target and not ref:
            raise SystemExit(_say(f"참고문헌 {target}을(를) 찾지 못했어요.", f"No reference {target}."))
        changed = False
        if not ref:
            if not fields.get("title") and not url:
                raise SystemExit(_say("새 참고문헌에는 --title이나 --url이 필요해요.", "A new reference needs --title or --url."))
            ref = {"id": f"r-{uuid.uuid4().hex[:8]}", "title": fields.get("title", ""), "url": url, "note": "", "author": by or "me", "uses": []}
            refs.append(ref)
            out["new"] = True
            changed = True
        for k in ("title", "url", "authors", "year", "venue", "key", "note"):
            v = (fields.get(k) or "").strip()
            if v and ref.get(k) != v and (k != "title" or not ref.get("title") or target or out.get("new")):
                ref[k] = v
                changed = True
        if doi and not ref.get("doi"):
            ref["doi"] = doi
            changed = True
        if arxiv and not ref.get("arxiv"):
            ref["arxiv"] = arxiv
            changed = True
        if fields.get("verified") and not ref.get("verified"):
            ref["verified"] = True
            changed = True
        if _add_use(ref, kind, where, what, by):
            changed = True
        out["id"] = ref["id"]
        out["title"] = ref.get("title") or ref.get("url")
        return changed

    out["changed"] = _update_hub(root, change)
    return out


def refs_text(root: str, kind: Optional[str] = None) -> str:
    hub = _read_hub(root) or {}
    refs = [r for r in ((hub.get("design") or {}).get("references") or []) if isinstance(r, dict)]
    # where the paper outline plans to cite each reference (section titles)
    planned: Dict[str, List[str]] = {}
    for sec in _paper(hub).get("sections") or []:
        if isinstance(sec, dict):
            for rid in sec.get("refs") or []:
                planned.setdefault(rid, []).append(str(sec.get("title") or sec.get("id")))
    lines = []
    for r in refs:
        uses = [u for u in (r.get("uses") or []) if isinstance(u, dict)]
        plan = planned.get(r.get("id"), [])
        used = any(u.get("kind", "research") == kind for u in uses)
        if kind == "research" and not used and not (not uses and not r.get("key") and not plan):
            continue
        if kind == "paper" and not used and not plan:
            continue
        head = f"{r.get('id')}  {r.get('title') or r.get('url')}"
        meta = ", ".join(x for x in (r.get("authors", ""), r.get("venue", ""), r.get("year", "")) if x)
        lines.append(head + (f"  ({meta})" if meta else "") + (f"  [{r['key']}]" if r.get("key") else "") + (_say("  ✓확인됨", "  ✓verified") if r.get("verified") else ""))
        if r.get("url"):
            lines.append(f"    {r['url']}")
        for u in uses:
            if kind and u.get("kind", "research") != kind:
                continue
            tag = _say("논문", "paper") if u.get("kind") == "paper" else _say("연구", "research")
            lines.append(f"    - [{tag}] {u.get('where', '')}: {u.get('what', '') or _say('(용도 비어 있음)', '(purpose empty)')}")
        if plan and kind != "research":
            lines.append(_say("    - [초안 구성] 넣을 섹션: ", "    - [outline] to cite in: ") + ", ".join(plan)
                         + ("" if any(u.get("kind") == "paper" for u in uses) else _say(" (아직 논문에 인용 전)", " (not cited in the paper yet)")))
    return "\n".join(lines) or _say("기록된 참고문헌이 없어요.", "No references recorded yet.")


# ---------------------------------------------------------------------------- paper
#
# The research note's paper tab: the person uploads a LaTeX template (a zip or one .tex) into the
# note; `paper --setup` unpacks it into the paper's folder (default paper/) on the machine with the
# project, never over a file already there. The plan and the sections' state live in the note; the
# text itself is the LaTeX in the folder.

PAPER_SECTION_STATUSES = ("todo", "outline", "draft", "polished")
_PAPER_SECTION_ID_RE = re.compile(r"^[A-Za-z0-9_.-]{1,40}$")


def _paper(hub: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    p = (hub or {}).get("paper")
    return p if isinstance(p, dict) else {}


def _paper_dir(root: str, paper: Dict[str, Any]) -> str:
    d = str(paper.get("dir") or "paper").strip().strip("/")
    parts = d.split("/")
    if not d or any(x in ("", ".", "..") for x in parts) or d.startswith(".rnote") or not re.match(r"^[A-Za-z0-9_./-]+$", d):
        d = "paper"
    return os.path.join(root, *d.split("/"))


def _safe_member(name: str) -> Optional[str]:
    """A zip entry's path inside the folder, or None (absolute, climbing out, odd names)."""
    name = name.replace("\\", "/")
    if name.startswith("/") or re.match(r"^[A-Za-z]:", name) or "\x00" in name:
        return None
    parts = [x for x in name.split("/") if x not in ("",)]
    if not parts or any(x in (".", "..") for x in parts) or parts[0] == "__MACOSX" or parts[-1].startswith("._") or parts[-1] == ".DS_Store":
        return None
    return "/".join(parts)


def unpack_template(root: str, force: bool = False) -> Dict[str, Any]:
    """Unpacks the template the note holds into the paper's folder; files already there stay
    unless `force`. A zip whose entries all sit in one folder loses that folder."""
    import io
    import zipfile

    root = os.path.abspath(root)
    hub = _read_hub(root)
    paper = _paper(hub)
    up = paper.get("upload") if isinstance(paper.get("upload"), dict) else None
    tpl = paper.get("template") if isinstance(paper.get("template"), dict) else None
    dest = _paper_dir(root, paper)
    out: Dict[str, Any] = {"dir": os.path.relpath(dest, root), "written": [], "kept": [], "skipped": []}
    if not up:
        out["state"] = "unpacked" if tpl and tpl.get("unpacked") else "none"
        return out
    try:
        data = base64.b64decode(up.get("data") or "", validate=False)
    except (ValueError, TypeError):
        raise SystemExit(_say("올린 양식을 읽지 못했어요. 연구노트에서 다시 올려 주세요.", "Can't read the uploaded template; upload it again in the research note."))
    entries: List[tuple] = []
    if up.get("kind") == "tex":
        entries.append((_safe_member(os.path.basename(str(up.get("name") or "main.tex"))) or "main.tex", data))
    else:
        try:
            zf = zipfile.ZipFile(io.BytesIO(data))
        except zipfile.BadZipFile:
            raise SystemExit(_say("올린 양식이 zip 파일이 아니에요.", "The uploaded template isn't a zip file."))
        total = 0
        for info in zf.infolist()[:2000]:
            if info.is_dir():
                continue
            mode = (info.external_attr >> 16) & 0o170000
            if mode == 0o120000:  # a symbolic link
                out["skipped"].append(info.filename)
                continue
            name = _safe_member(info.filename)
            if not name or info.file_size > 50 * 1024 * 1024:
                out["skipped"].append(info.filename)
                continue
            total += info.file_size
            if total > 200 * 1024 * 1024:
                raise SystemExit(_say("양식이 풀면 너무 커요.", "The template is too big unpacked."))
            entries.append((name, zf.read(info)))
        # one folder around everything: drop it
        tops = {n.split("/", 1)[0] for n, _ in entries}
        if len(tops) == 1 and all("/" in n for n, _ in entries):
            entries = [(n.split("/", 1)[1], b) for n, b in entries]
    real_dest = os.path.realpath(root)
    os.makedirs(dest, exist_ok=True)
    if not os.path.realpath(dest).startswith(real_dest + os.sep):
        raise SystemExit(_say("논문 폴더가 프로젝트 밖을 가리켜요.", "The paper folder points outside the project."))
    for name, body in entries:
        path = os.path.join(dest, *name.split("/"))
        parent = os.path.dirname(path)
        os.makedirs(parent, exist_ok=True)
        if not os.path.realpath(parent).startswith(os.path.realpath(dest)):
            out["skipped"].append(name)
            continue
        if os.path.lexists(path) and (not force or os.path.islink(path)):
            out["kept"].append(name)
            continue
        with open(path, "wb") as f:
            f.write(body)
        out["written"].append(name)

    def change(h: Dict[str, Any]) -> bool:
        p = _paper(h)
        if not p.get("upload"):
            return False
        p.pop("upload", None)
        t = p.get("template") if isinstance(p.get("template"), dict) else {}
        t["unpacked"] = _now()
        p["template"] = t
        h["paper"] = p
        return True

    _update_hub(root, change)
    out["state"] = "unpacked"
    return out


def _clean_points(v: Any) -> List[str]:
    """A section's bullets: a list, or text with one per line; "- ", "• ", "1. " dropped."""
    items = v if isinstance(v, list) else str(v or "").split("\n")
    out = []
    for x in items:
        x = re.sub(r"^\s*(?:[-•*·]|\d+[.)])\s+", "", str(x if x is not None else "")).strip()[:1000]
        if x:
            out.append(x)
    return out[:60]


def _page_number(v: Any, what: str) -> float:
    try:
        n = float(v if v not in (None, "") else 0)
    except (TypeError, ValueError):
        n = -1.0
    if not 0 <= n <= 200:
        raise SystemExit(_say(f"{what}: 0에서 200 사이의 숫자로 적어요 (0은 정하지 않음).", f"{what}: a number from 0 to 200 (0: not set)."))
    return round(n * 4) / 4


def edit_paper(root: str, plan: Optional[str] = None, sections: Optional[List[Any]] = None, remove: Optional[List[str]] = None,
               order: Optional[List[str]] = None, pages: Optional[Dict[str, Any]] = None) -> bool:
    """Writes the paper's plan and outline. `pages`: pageLimit (the most pages the paper may have),
    countRefs / countAppendix (whether those count toward it)."""
    if not os.path.exists(_hub_path(root)):
        raise SystemExit(_say("연구노트(.rnote/project.rnote)가 없어요.", "There is no research note (.rnote/project.rnote)."))
    by = _agent_caller()
    clean = []
    for raw in sections or []:
        if not isinstance(raw, dict) or not _PAPER_SECTION_ID_RE.match(str(raw.get("id") or "")):
            raise SystemExit(_say(f"섹션은 id가 있는 JSON 객체여야 해요: {raw!r}", f"A section is a JSON object with an id: {raw!r}"))
        if "status" in raw and raw["status"] not in PAPER_SECTION_STATUSES:
            raise SystemExit(_say(f"섹션 상태는 {', '.join(PAPER_SECTION_STATUSES)} 중 하나예요.", f"A section status is one of {', '.join(PAPER_SECTION_STATUSES)}."))
        if "refs" in raw and not isinstance(raw["refs"], list):
            raise SystemExit(_say("refs는 참고문헌 id나 BibTeX 키의 목록이에요.", "refs is a list of reference ids or BibTeX keys."))
        if "figs" in raw and (not isinstance(raw["figs"], list) or not all(isinstance(x, str) and ARTIFACT_ID_RE.match(x) for x in raw["figs"])):
            raise SystemExit(_say("figs는 결과물 id(f-..., t-...)의 목록이에요 (목록: rnote.py artifacts).", "figs is a list of artifact ids (f-..., t-...; list: rnote.py artifacts)."))
        if "pages" in raw:
            raw["pages"] = _page_number(raw["pages"], _say("섹션 분량(pages)", "A section's pages"))
        clean.append(raw)
    if pages and "pageLimit" in pages:
        pages["pageLimit"] = _page_number(pages["pageLimit"], _say("최대 페이지", "The page limit"))
    hub0 = _read_hub(root) or {}
    known = [r for r in ((hub0.get("design") or {}).get("references") or []) if isinstance(r, dict)]
    for raw in clean:
        if "refs" not in raw:
            continue
        ids = []
        for x in raw["refs"]:
            x = str(x or "").strip()
            ref = _find_ref(known, rid=x) or _find_ref(known, key=x)
            if not ref:
                raise SystemExit(_say(f"참고문헌 '{x}'가 없어요. 먼저 python .rnote/rnote.py ref add --title \"...\" --url \"...\" 로 확인한 문헌을 더하고 그 id를 쓰세요 (목록: rnote.py ref).",
                                      f"No reference '{x}'. Add the verified reference first with python .rnote/rnote.py ref add --title \"...\" --url \"...\" and use its id (list: rnote.py ref)."))
            if ref["id"] not in ids:
                ids.append(ref["id"])
        raw["refs"] = ids[:40]
    have = {x["id"] for x in _artifacts(hub0)}
    for raw in clean:
        missing = [x for x in raw.get("figs") or [] if x not in have]
        if missing:
            raise SystemExit(_say(f"결과물 {', '.join(missing)}이(가) 없어요 (목록: rnote.py artifacts).", f"No artifact {', '.join(missing)} (list: rnote.py artifacts)."))

    def change(hub: Dict[str, Any]) -> bool:
        p = dict(_paper(hub))
        before = json.dumps(p, sort_keys=True)
        if plan is not None:
            p["plan"] = plan.strip()[:40000]
            if p["plan"] and by:
                p["planBy"] = by
            else:
                p.pop("planBy", None)
        secs = [x for x in (p.get("sections") or []) if isinstance(x, dict)]
        for raw in clean:
            at = next((i for i, x in enumerate(secs) if x.get("id") == raw["id"]), None)
            sec = dict(secs[at]) if at is not None else {"id": raw["id"], "title": raw["id"], "status": "todo", "note": "", "points": [], "refs": []}
            for k in ("title", "note"):
                if k in raw:
                    sec[k] = str(raw[k]).strip()[:4000 if k == "note" else 200]
            if "points" in raw:
                sec["points"] = _clean_points(raw["points"])
            if "add_points" in raw:
                have = [str(x).strip() for x in (sec.get("points") or []) if str(x).strip()]
                sec["points"] = (have + [x for x in _clean_points(raw["add_points"]) if x not in have])[:60]
            if "refs" in raw:
                sec["refs"] = raw["refs"]
            if "figs" in raw:
                sec["figs"] = list(dict.fromkeys(raw["figs"]))[:20]
            if "status" in raw:
                sec["status"] = raw["status"]
            if "pages" in raw:
                if raw["pages"]:
                    sec["pages"] = raw["pages"]
                else:
                    sec.pop("pages", None)
            sec.pop("by", None)
            if by:
                sec["by"] = by
            if at is None:
                secs.append(sec)
            else:
                secs[at] = sec
        if remove:
            secs = [x for x in secs if x.get("id") not in remove]
        if order:
            rank = {sid: i for i, sid in enumerate(order)}
            secs = sorted(secs, key=lambda x: rank.get(x.get("id"), len(rank) + secs.index(x)))
        p["sections"] = secs
        for k, v in (pages or {}).items():
            p[k] = v
        if json.dumps(p, sort_keys=True) == before:
            return False
        hub["paper"] = p
        return True

    return _update_hub(root, change)


_CITE_RE = re.compile(r"\\(?:[a-zA-Z]*cite[a-zA-Z]*\*?|nocite)\s*(?:\[[^\]]*\]\s*){0,2}\{([^}]*)\}")
_SECTION_RE = re.compile(r"\\(?:section|chapter)\*?\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}")


def _strip_comments(text: str) -> str:
    return re.sub(r"(?<!\\)%.*", "", text)


def paper_cites(folder: str) -> Dict[str, List[str]]:
    """Each cited key and the sections (in order) citing it, from the folder's .tex files."""
    found: Dict[str, List[str]] = {}
    for dirpath, dirs, files in os.walk(folder):
        dirs[:] = [d for d in dirs if not d.startswith(".")]
        for name in sorted(files):
            if not name.endswith(".tex"):
                continue
            try:
                with open(os.path.join(dirpath, name), "r", encoding="utf-8", errors="replace") as f:
                    text = _strip_comments(f.read())
            except OSError:
                continue
            section = os.path.splitext(name)[0]
            events = [(m.start(), "s", m.group(1).strip()) for m in _SECTION_RE.finditer(text)]
            events += [(m.start(), "a", "Abstract") for m in re.finditer(r"\\begin\{abstract\}", text)]
            events += [(m.start(), "c", m.group(1)) for m in _CITE_RE.finditer(text)]
            for _, kind, val in sorted(events):
                if kind in ("s", "a"):
                    section = re.sub(r"\s+", " ", val)[:200] or section
                    continue
                for key in (k.strip() for k in val.split(",")):
                    if key and key != "*" and _REF_KEY_RE.match(key):
                        lst = found.setdefault(key, [])
                        if section not in lst:
                            lst.append(section)
    return found


def _bib_field(body: str, name: str) -> str:
    m = re.search(r"(?<![a-zA-Z])" + name + r"\s*=\s*", body, re.I)
    if not m:
        return ""
    i = m.end()
    if i < len(body) and body[i] == "{":
        depth, j = 0, i
        while j < len(body):
            if body[j] == "{":
                depth += 1
            elif body[j] == "}":
                depth -= 1
                if depth == 0:
                    break
            j += 1
        val = body[i + 1:j]
    elif i < len(body) and body[i] == '"':
        j = body.find('"', i + 1)
        val = body[i + 1:j if j > 0 else len(body)]
    else:
        val = re.match(r"[^,\n}]*", body[i:]).group(0)
    return re.sub(r"\s+", " ", val.replace("{", "").replace("}", "")).strip()


def paper_bib(folder: str) -> Dict[str, Dict[str, str]]:
    """The entries of the folder's .bib files, by key."""
    out: Dict[str, Dict[str, str]] = {}
    for dirpath, dirs, files in os.walk(folder):
        dirs[:] = [d for d in dirs if not d.startswith(".")]
        for name in files:
            if not name.endswith(".bib"):
                continue
            try:
                with open(os.path.join(dirpath, name), "r", encoding="utf-8", errors="replace") as f:
                    text = f.read()
            except OSError:
                continue
            for m in re.finditer(r"@(\w+)\s*\{\s*([^,\s]+)\s*,", text):
                if m.group(1).lower() in ("comment", "string", "preamble"):
                    continue
                nxt = text.find("\n@", m.end())
                body = text[m.end(): nxt if nxt > 0 else len(text)]
                e = {k: _bib_field(body, k) for k in ("title", "author", "year", "journal", "booktitle", "url", "doi", "eprint")}
                out.setdefault(m.group(2), e)
    return out


def sync_paper_refs(root: str) -> Dict[str, Any]:
    """Brings the "paper" uses of the references in step with the paper: each cited key gets a
    reference (from its .bib entry when new) with one use per citing section, keeping the purpose
    already written; uses of sections that no longer cite it go."""
    root = os.path.abspath(root)
    folder = _paper_dir(root, _paper(_read_hub(root)))
    cites = paper_cites(folder) if os.path.isdir(folder) else {}
    bib = paper_bib(folder) if os.path.isdir(folder) else {}
    by = _agent_caller()
    out: Dict[str, Any] = {"cited": len(cites), "missingBib": sorted(k for k in cites if k not in bib), "noPurpose": [], "added": []}

    def change(hub: Dict[str, Any]) -> bool:
        refs = _refs(hub)
        before = json.dumps(refs, sort_keys=True)
        for key, sections in cites.items():
            e = bib.get(key, {})
            ref = _find_ref(refs, key=key) or _find_ref(refs, doi=(e.get("doi") or "").lower(), arxiv=_arxiv_of(e.get("eprint") or e.get("url") or ""), title=e.get("title", ""))
            if not ref:
                ref = {"id": f"r-{uuid.uuid4().hex[:8]}", "title": e.get("title") or key, "url": e.get("url") or (f"https://doi.org/{e['doi']}" if e.get("doi") else ""), "note": "", "author": by or "me", "uses": []}
                refs.append(ref)
                out["added"].append(key)
            ref["key"] = key
            for src, dst in (("author", "authors"), ("year", "year"), ("doi", "doi")):
                if e.get(src) and not ref.get(dst):
                    ref[dst] = e[src][:1000]
            ax = _arxiv_of(e.get("eprint") or "") or _arxiv_of(e.get("url") or "")
            if ax and not ref.get("arxiv"):
                ref["arxiv"] = ax
            venue = e.get("booktitle") or e.get("journal")
            if venue and not ref.get("venue"):
                ref["venue"] = venue[:300]
            uses = [u for u in (ref.get("uses") or []) if isinstance(u, dict)]
            keep = [u for u in uses if u.get("kind", "research") != "paper" or u.get("where") in sections]
            have = {u.get("where") for u in keep if u.get("kind") == "paper"}
            for sec in sections:
                if sec not in have:
                    keep.append({"kind": "paper", "where": sec, "what": "", "at": _now()})
            ref["uses"] = keep
            if any(u.get("kind") == "paper" and not u.get("what") for u in keep):
                out["noPurpose"].append(key)
        # references no longer cited lose their paper uses; one left with nothing (no other use, no
        # note, not planned for a section in the outline) came from the paper alone and goes with it
        planned = {r for sec in (_paper(hub).get("sections") or []) if isinstance(sec, dict) for r in (sec.get("refs") or [])}
        for ref in list(refs):
            if isinstance(ref, dict) and ref.get("key") and ref["key"] not in cites:
                uses = [u for u in (ref.get("uses") or []) if isinstance(u, dict)]
                ref["uses"] = [u for u in uses if u.get("kind", "research") != "paper"]
                if not ref["uses"] and not str(ref.get("note") or "").strip() and ref.get("id") not in planned:
                    refs.remove(ref)
                    out.setdefault("dropped", []).append(ref["key"])
        return json.dumps(refs, sort_keys=True) != before

    _update_hub(root, change)
    return out


def paper_text(root: str) -> str:
    hub = _read_hub(root)
    p = _paper(hub)
    folder = _paper_dir(root, p)
    t = p.get("template") if isinstance(p.get("template"), dict) else None
    lines = [_say("논문 폴더: ", "Paper folder: ") + os.path.relpath(folder, root) + ("" if os.path.isdir(folder) else _say(" (아직 없음)", " (not there yet)"))]
    lines.append(_say("언어: ", "Language: ") + ("한국어" if p.get("lang") == "ko" else "English") + (f" · {p['venue']}" if p.get("venue") else ""))
    if t:
        state = _say("풀기 전: rnote.py paper --setup", "not unpacked yet: rnote.py paper --setup") if p.get("upload") else _say("풀림 ", "unpacked ") + str(t.get("unpacked", ""))
        lines.append(_say("양식: ", "Template: ") + f"{t.get('name')} · main {t.get('main')} · {len(t.get('files') or [])} files · {state}")
    else:
        lines.append(_say("양식: 없음 (연구노트의 논문 작성 탭에서 LaTeX 양식을 올려요)", "Template: none (upload a LaTeX template in the research note's Paper tab)"))
    if p.get("guide"):
        lines += ["", _say("학회 규칙:", "Venue rules:"), str(p["guide"])]
    lines += ["", pages_text(p), ""]
    st = skill_title(root, "paper", hub)
    kind = {"builtin": _say("기본", "built-in"), "edited": _say("연구자가 고침", "edited by the researcher"), "uploaded": _say("연구자가 올림", "uploaded by the researcher")}[st["kind"]]
    lines.append(_say("작성 스킬: ", "Writing skill: ") + f"\"{st['title']}\" ({kind}) — " + _say("python .rnote/rnote.py skill paper 로 읽고 따라요", "read it with python .rnote/rnote.py skill paper and follow it"))
    lines += ["", _say("논문 구성", "Plan") + (f" ({p['planBy']})" if p.get("planBy") else "") + ":", str(p.get("plan") or _say("(아직 없음)", "(none yet)")), "",
              _say("초안 구성 (섹션 순서, 섹션마다 꼭 넣을 내용과 넣을 참고문헌):", "Outline (section order, what each section must say, and what it should cite):")]
    refs = {r.get("id"): r for r in ((hub or {}).get("design") or {}).get("references") or [] if isinstance(r, dict)}
    arts = {a["id"]: a for a in _artifacts(hub or {})}
    runs = list_runs(root) if arts else []
    n = 0
    for sec in p.get("sections") or []:
        if not isinstance(sec, dict):
            continue
        n += 1
        lines.append(f"{n}. {sec.get('title')}  (id {sec.get('id')}, {sec.get('status', 'todo')}" + (f", {sec['by']}" if sec.get("by") else "")
                     + (f", {_target_text(float(sec['pages']))}" if float(sec.get("pages") or 0) > 0 else "") + ")")
        for pt in sec.get("points") or []:
            if str(pt).strip():
                lines.append(f"   - {str(pt).strip()}")
        for rid in sec.get("refs") or []:
            r = refs.get(rid)
            if r:
                lines.append(_say("   [인용] ", "   [cite] ") + f"{rid}" + (f" ({r['key']})" if r.get("key") else "") + f": {r.get('title') or r.get('url') or ''}")
        for aid in sec.get("figs") or []:
            a = arts.get(aid)
            if a:
                kind = ARTIFACT_KINDS.get(a.get("kind"), "figure")
                use = f"\\includegraphics{{figures/auto/{aid}.pdf}}" if kind == "figure" else f"\\input{{tables/auto/{aid}.tex}}"
                lines.append(_say("   [결과물] ", "   [artifact] ") + f"{aid} {_say(*_ART_KIND_NAME.get(a.get('kind'), ('', '')))}"
                             + (f" \"{a['title']}\"" if a.get("title") else "") + f" ({', '.join(a.get('versions') or [])}) → {use}"
                             + (_say(" [새 실행이 있어요: rnote.py artifacts --refresh]", " [new runs: rnote.py artifacts --refresh]") if artifact_stale(a, runs) else ""))
        if sec.get("note"):
            lines.append(_say("   메모: ", "   note: ") + str(sec["note"]))
    if not n:
        lines.append(_say("  (아직 없음)", "  (none yet)"))
    return "\n".join(lines)


def paper_skill_text(root: str, file: str = "") -> str:
    """The paper tab's skill (`paper --skill`, the same as `skill paper`)."""
    return skill_text(root, "paper", file)


# ---------------------------------------------------------------------------- citations
#
# `cite` finds a paper's published version (journal or conference, not the arXiv preprint when one
# exists) and writes a BibTeX entry formatted for it. Sources, all free and keyless: doi.org
# (Crossref's BibTeX for a DOI), OpenAlex (which venue a paper appeared in), OpenReview (ICLR,
# NeurIPS, TMLR...) and arXiv (the preprint, and the venue its authors name in its comment).
# Nothing about the researcher is sent: a generic User-Agent and the query only.

_HTTP_UA = "research-note (rnote.py)"


class _HttpError(Exception):
    pass


def _http_get(url: str, accept: str = "", timeout: float = 15.0) -> str:
    """GETs a URL. RNOTE_HTTP_FIXTURES (a JSON file: URL prefix -> body, or {"status": 429}) stands
    in for the network in tests."""
    fixtures = os.environ.get("RNOTE_HTTP_FIXTURES")
    if fixtures:
        with open(fixtures, "r", encoding="utf-8") as f:
            table = json.load(f)
        hit = max((p for p in table if url.startswith(p)), key=len, default=None)
        if hit is None:
            raise _HttpError("no fixture for " + url)
        v = table[hit]
        if isinstance(v, dict) and "status" in v:
            raise _HttpError(f"HTTP {v['status']}")
        return v if isinstance(v, str) else json.dumps(v)
    import urllib.error
    import urllib.request

    headers = {"User-Agent": _HTTP_UA}
    if accept:
        headers["Accept"] = accept
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=timeout) as r:
            return r.read(4_000_000).decode("utf-8", "replace")
    except urllib.error.HTTPError as exc:
        raise _HttpError(f"HTTP {exc.code}")
    except Exception as exc:  # noqa: BLE001 - offline, DNS, timeout
        raise _HttpError(str(getattr(exc, "reason", "") or exc) or type(exc).__name__)


def _qs(params: Dict[str, str]) -> str:
    import urllib.parse

    return urllib.parse.urlencode(params)


def _title_ratio(a: str, b: str) -> float:
    import difflib

    a, b = _norm_title(_tex_plain(a)), _norm_title(_tex_plain(b))
    return difflib.SequenceMatcher(None, a, b).ratio() if a and b else 0.0


def _tex_plain(s: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"\\[a-zA-Z]+\s*|[{}\\]", "", s or "")).strip()


# well-known venues: what OpenAlex/OpenReview/arXiv call them -> the name a bibliography uses
_VENUES = [
    (r"neural information processing systems|^neurips|^nips", "Advances in Neural Information Processing Systems", "NeurIPS", "inproceedings"),
    (r"international conference on machine learning|^icml", "International Conference on Machine Learning", "ICML", "inproceedings"),
    (r"international conference (on|for) learning representations|^iclr", "International Conference on Learning Representations", "ICLR", "inproceedings"),
    (r"computer vision and pattern recognition|^cvpr", "IEEE/CVF Conference on Computer Vision and Pattern Recognition", "CVPR", "inproceedings"),
    (r"international conference on computer vision|^iccv", "IEEE/CVF International Conference on Computer Vision", "ICCV", "inproceedings"),
    (r"european conference on computer vision|^eccv", "European Conference on Computer Vision", "ECCV", "inproceedings"),
    (r"aaai conference on artificial intelligence|^aaai", "AAAI Conference on Artificial Intelligence", "AAAI", "inproceedings"),
    (r"international joint conference on artificial intelligence|^ijcai", "International Joint Conference on Artificial Intelligence", "IJCAI", "inproceedings"),
    (r"artificial intelligence and statistics|^aistats", "International Conference on Artificial Intelligence and Statistics", "AISTATS", "inproceedings"),
    (r"conference on robot learning|^corl", "Conference on Robot Learning", "CoRL", "inproceedings"),
    (r"uncertainty in artificial intelligence|^uai", "Conference on Uncertainty in Artificial Intelligence", "UAI", "inproceedings"),
    (r"transactions on machine learning research|^tmlr", "Transactions on Machine Learning Research", "TMLR", "article"),
    (r"journal of machine learning research|^jmlr", "Journal of Machine Learning Research", "JMLR", "article"),
]


def _venue(name: str) -> Optional[tuple]:
    low = (name or "").strip().lower()
    for pat, full, short, kind in _VENUES:
        if re.search(pat, low):
            return full, short, kind
    return None


def _bib_escape(s: str) -> str:
    return re.sub(r"(?<!\\)([&%#])", r"\\\1", s or "")


def _protect_title(t: str) -> str:
    """Braces around words whose capitals must stay (CNN, ResNet, ImageNet) when the title has none."""
    if "{" in t:
        return t
    return re.sub(r"(?<![\w$\\])([A-Za-z]+[A-Z][\w-]*|[A-Z]{2,}[\w-]*)", r"{\1}", t)


def _authors_bib(names: List[str]) -> str:
    return " and ".join(n.strip() for n in names if n and n.strip())


def _bib_entries(text: str) -> List[Dict[str, Any]]:
    """The entries of a .bib file: type, key, fields (raw values, braces kept), and where each sits."""
    out: List[Dict[str, Any]] = []
    pos = 0
    for m in re.finditer(r"@(\w+)\s*\{", text):
        if m.start() < pos:
            continue
        typ = m.group(1).lower()
        depth, j = 0, m.end() - 1
        while j < len(text):
            if text[j] == "{" and text[j - 1] != "\\":
                depth += 1
            elif text[j] == "}" and text[j - 1] != "\\":
                depth -= 1
                if depth == 0:
                    break
            j += 1
        end = min(j + 1, len(text))
        pos = end
        if typ in ("comment", "string", "preamble"):
            continue
        body = text[m.end():end - 1]
        key, _, rest = body.partition(",")
        out.append({"type": typ, "key": key.strip(), "fields": _bib_fields(rest), "start": m.start(), "end": end})
    return out


def _bib_fields(body: str) -> Dict[str, str]:
    fields: Dict[str, str] = {}
    i, n = 0, len(body)
    head = re.compile(r"[\s,]*([A-Za-z][\w:.-]*)\s*=\s*")
    while i < n:
        m = head.match(body, i)
        if not m:
            break
        name, i = m.group(1).lower(), m.end()
        if i < n and body[i] == "{":
            depth, j = 0, i
            while j < n:
                if body[j] == "{" and body[j - 1] != "\\":
                    depth += 1
                elif body[j] == "}" and body[j - 1] != "\\":
                    depth -= 1
                    if depth == 0:
                        break
                j += 1
            val, i = body[i + 1:j], j + 1
        elif i < n and body[i] == '"':
            j = body.find('"', i + 1)
            j = n if j < 0 else j
            val, i = body[i + 1:j], j + 1
        else:
            v = re.compile(r"[^,}\n]*").match(body, i)
            val, i = v.group(0), v.end()
        fields[name] = re.sub(r"\s+", " ", val).strip()
    return fields


_BIB_ORDER = ["title", "author", "booktitle", "journal", "series", "volume", "number", "pages", "year", "publisher", "doi", "url", "eprint", "archiveprefix", "note"]
_BIB_CASE = {"archiveprefix": "archivePrefix"}


def _bib_format(typ: str, key: str, fields: Dict[str, str]) -> str:
    names = [k for k in _BIB_ORDER if fields.get(k)]
    width = max((len(_BIB_CASE.get(k, k)) for k in names), default=4)
    lines = [f"@{typ}{{{key},"]
    for k in names:
        lines.append(f"  {_BIB_CASE.get(k, k).ljust(width)} = {{{fields[k]}}},")
    return "\n".join(lines) + "\n}"


def _cand_fields(c: Dict[str, Any]) -> Dict[str, str]:
    """A found paper as BibTeX fields, in the form its kind of venue is cited."""
    f: Dict[str, str] = {}
    if c.get("bib"):  # BibTeX from the publisher (doi.org) or OpenReview: keep its fields, cleaned
        for k, v in c["bib"].items():
            if k in _BIB_ORDER and v:
                f[k] = v
        f["pages"] = f.get("pages", "").replace("–", "--").replace("—", "--")
        for k in ("title", "booktitle", "journal", "publisher"):
            if f.get(k):
                f[k] = _bib_escape(f[k])
        if re.match(r"^https?://(dx\.)?doi\.org/", f.get("url", "")) and f.get("doi"):
            f.pop("url")
    else:
        f["title"] = _protect_title(_bib_escape(c.get("title", "")))
        f["author"] = _bib_escape(_authors_bib(c.get("authors") or []))
        for k in ("booktitle", "journal", "series", "volume", "number", "pages", "publisher", "doi", "url", "note"):
            if c.get(k):
                f[k] = _bib_escape(str(c[k])) if k not in ("url", "doi") else str(c[k])
        f["year"] = str(c.get("year") or "")
    if f.get("title") and "{" not in f["title"]:
        f["title"] = _protect_title(f["title"])
    if f.get("pages"):
        f["pages"] = re.sub(r"\s*-+\s*", "--", f["pages"])
    return {k: v for k, v in f.items() if v}


def _doi_bibtex(doi: str) -> Optional[Dict[str, Any]]:
    text = _http_get("https://doi.org/" + doi, accept="application/x-bibtex")
    entries = _bib_entries(text)
    if not entries:
        return None
    e = entries[0]
    f = e["fields"]
    if not f.get("title") or not f.get("author"):
        return None
    if "doi" not in f:
        f["doi"] = doi
    f["doi"] = f["doi"].lower()
    venue = f.get("booktitle") or f.get("journal") or ""
    return {"type": e["type"] if e["type"] in ("inproceedings", "article", "incollection", "book") else "article",
            "title": _tex_plain(f.get("title", "")), "authors": [a.strip() for a in f.get("author", "").split(" and ")],
            "year": f.get("year", ""), "venue": venue, "doi": f["doi"], "bib": f, "source": "doi.org",
            "published": not doi.startswith("10.48550/")}


def _arxiv_entries(query: Dict[str, str]) -> List[Dict[str, Any]]:
    import xml.etree.ElementTree as ET

    xml = _http_get("https://export.arxiv.org/api/query?" + _qs(query))
    ns = {"a": "http://www.w3.org/2005/Atom", "x": "http://arxiv.org/schemas/atom"}
    try:
        tree = ET.fromstring(xml)
    except ET.ParseError:
        return []
    out = []
    for e in tree.findall("a:entry", ns):
        aid = (e.findtext("a:id", "", ns) or "").rsplit("/abs/", 1)[-1]
        aid = re.sub(r"v\d+$", "", aid)
        title = re.sub(r"\s+", " ", e.findtext("a:title", "", ns) or "").strip()
        if not aid or not title or title == "Error":
            continue
        out.append({"arxiv": aid, "title": title, "year": (e.findtext("a:published", "", ns) or "")[:4],
                    "authors": [re.sub(r"\s+", " ", a.findtext("a:name", "", ns) or "").strip() for a in e.findall("a:author", ns)],
                    "comment": re.sub(r"\s+", " ", e.findtext("x:comment", "", ns) or "").strip(),
                    "journal_ref": re.sub(r"\s+", " ", e.findtext("x:journal_ref", "", ns) or "").strip(),
                    "doi": (e.findtext("x:doi", "", ns) or "").strip().lower()})
    return out


def _preprint(a: Dict[str, Any]) -> Dict[str, Any]:
    return {"type": "article", "title": a["title"], "authors": a.get("authors") or [], "year": a.get("year", ""),
            "journal": f"arXiv preprint arXiv:{a['arxiv']}", "url": f"https://arxiv.org/abs/{a['arxiv']}",
            "arxiv": a["arxiv"], "venue": "arXiv", "source": "arXiv", "published": False}


def _venue_in(text: str) -> Optional[tuple]:
    v = _venue(text)
    if v:
        return v
    for _, full, short, kind in _VENUES:
        if re.search(r"\b" + re.escape(short) + r"\b", text):
            return full, short, kind
    return None


def _from_arxiv_comment(a: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """The venue the authors name in the preprint's journal reference or comment ("Published as a
    conference paper at ICLR 2015"). Only a plain statement that it was published or accepted."""
    for i, chunk in enumerate((a.get("journal_ref", ""), a.get("comment", ""))):
        if not chunk or not (i == 0 or re.search(r"publish|accepted|to appear|appear(s|ed)? (in|at)|camera.ready", chunk, re.I)):
            continue
        if re.search(r"under review|submitted|workshop|extended version|version of", chunk, re.I):
            continue
        v = _venue_in(chunk)
        if not v:
            continue
        year = re.search(r"\b(?:19|20)\d{2}\b", chunk)
        y = year.group(0) if year else a.get("year", "")
        c = {"type": v[2], "title": a["title"], "authors": a.get("authors") or [], "year": y,
             "venue": f"{v[1]} {y}".strip(), "arxiv": a["arxiv"], "url": f"https://arxiv.org/abs/{a['arxiv']}",
             "source": "arXiv comment", "published": True,
             "warn": _say("학회 이름은 저자가 arXiv에 적은 것이에요. 연도·쪽수·권호는 학회 페이지에서 확인하세요.",
                          "The venue is what the authors wrote on arXiv; check the year, pages and volume on the venue's site.")}
        c["booktitle" if v[2] == "inproceedings" else "journal"] = v[0]
        return c
    return None


def _openalex(title: str) -> List[Dict[str, Any]]:
    data = json.loads(_http_get("https://api.openalex.org/works?" + _qs({
        "search": title[:300], "per-page": "8",
        "select": "display_name,publication_year,type,doi,locations,authorships,biblio"})))
    return [w for w in (data.get("results") or []) if isinstance(w, dict) and w.get("display_name")]


def _oa_arxiv(w: Dict[str, Any]) -> str:
    for loc in w.get("locations") or []:
        ax = _arxiv_of(str((loc or {}).get("landing_page_url") or ""))
        if ax:
            return ax
    d = str(w.get("doi") or "").lower()
    return d.rsplit("arxiv.", 1)[1] if "10.48550/arxiv." in d else ""


def _oa_published(w: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """The published version of an OpenAlex work: a journal or conference location that isn't arXiv."""
    doi = str(w.get("doi") or "").lower().replace("https://doi.org/", "")
    for loc in w.get("locations") or []:
        src = (loc or {}).get("source") or {}
        name = str(src.get("display_name") or "")
        if src.get("type") not in ("journal", "conference") or re.search(r"arxiv|biorxiv|medrxiv|ssrn|research square|preprint", name, re.I):
            continue
        b = w.get("biblio") or {}
        fp, lp = b.get("first_page"), b.get("last_page")
        url = str(loc.get("landing_page_url") or "")
        v = _venue(name)
        kind = v[2] if v else ("inproceedings" if src.get("type") == "conference" else "article")
        c: Dict[str, Any] = {"type": kind, "title": w["display_name"], "year": str(w.get("publication_year") or ""),
                             "authors": [str(((a or {}).get("author") or {}).get("display_name") or "") for a in (w.get("authorships") or [])],
                             "pages": f"{fp}--{lp}" if fp and lp and fp != lp else (fp or ""), "source": "OpenAlex", "published": True,
                             "doi": doi if doi and not doi.startswith("10.48550/") else ""}
        c["venue"] = f"{v[1] if v else name} {c['year']}".strip()
        c["booktitle" if kind == "inproceedings" else "journal"] = v[0] if v else name
        if kind == "article":
            c["volume"], c["number"] = b.get("volume") or "", b.get("issue") or ""
        m = re.search(r"proceedings\.mlr\.press/v(\d+)/", url)
        if m:
            c["volume"], c["series"] = m.group(1), "Proceedings of Machine Learning Research"
        elif v and v[1] == "NeurIPS" and b.get("volume"):
            c["volume"] = b["volume"]
        if not c["doi"]:
            c["url"] = url
        return c
    return None


def _openreview(title: str) -> Optional[Dict[str, Any]]:
    """An accepted paper on OpenReview (ICLR, NeurIPS, TMLR...), never a rejected or withdrawn submission."""
    for api in ("https://api2.openreview.net", "https://api.openreview.net"):
        try:
            data = json.loads(_http_get(f"{api}/notes/search?" + _qs({"term": title[:300], "content": "title", "source": "forum", "limit": "5"})))
        except (_HttpError, ValueError):
            continue
        for n in data.get("notes") or []:
            c = n.get("content") or {}
            val = lambda k: (c.get(k) or {}).get("value") if isinstance(c.get(k), dict) else c.get(k)  # noqa: E731
            if _title_ratio(str(val("title") or ""), title) < 0.9:
                continue
            vid, venue, bib = str(val("venueid") or ""), str(val("venue") or ""), str(val("_bibtex") or "")
            url = f"https://openreview.net/forum?id={n.get('forum') or n.get('id')}"
            short, year = "", ""
            m = re.match(r"^([A-Za-z]+)\.cc/(\d{4})/Conference$", vid) or re.match(r"^dblp\.org/conf/([A-Za-z]+)/(\d{4})$", vid)
            if m:
                short, year = m.group(1), m.group(2)
            elif vid == "TMLR":
                y = re.search(r"\d{4}", venue)
                short, year = "TMLR", y.group(0) if y else ""
            elif bib.lstrip().startswith("@inproceedings"):
                e = (_bib_entries(bib) or [{}])[0].get("fields") or {}
                short, year = e.get("booktitle", ""), e.get("year", "")
            v = _venue(short) if short else None
            if not v or not year:
                continue
            bib_url = ((_bib_entries(bib) or [{}])[0].get("fields") or {}).get("url", "") if bib else ""
            if bib_url.startswith("https://openreview.net/forum?id="):
                url = bib_url
            out = {"type": v[2], "title": str(val("title")), "authors": [str(a) for a in (val("authors") or [])], "year": year,
                   "venue": f"{v[1]} {year}", "url": url, "source": "OpenReview", "published": True}
            out["booktitle" if v[2] == "inproceedings" else "journal"] = v[0]
            return out
    return None


def cite_lookup(query: str) -> Dict[str, Any]:
    """Finds a paper by title (or words from it), DOI or arXiv id. `best` is its published version
    when there is one, else the preprint; `match` how closely its title matches the query."""
    q = (query or "").strip()
    doi, ax = _doi_of(q), _arxiv_of(q)
    if doi.startswith("10.48550/arxiv."):
        ax, doi = doi.split("arxiv.", 1)[1], ""
    out: Dict[str, Any] = {"best": None, "others": [], "errors": [], "match": 0.0}

    def tried(what: str, fn: Callable[[], Any]) -> Any:
        try:
            return fn()
        except (_HttpError, ValueError) as exc:
            out["errors"].append(f"{what}: {exc}")
            return None

    if doi:
        c = tried("doi.org", lambda: _doi_bibtex(doi))
        if c:
            out.update(best=c, match=1.0)
            if c["published"]:
                return out
        q = c["title"] if c else q
    title, pre = q, None
    if ax:
        got = tried("arXiv", lambda: _arxiv_entries({"id_list": ax})) or []
        if got:
            pre, title = got[0], got[0]["title"]
    cands: List[Dict[str, Any]] = []
    for rank, w in enumerate(tried("OpenAlex", lambda: _openalex(title)) or []):
        # every result stays a candidate (words from a title match none closely); `r`: how closely its title matches
        r = 1.0 if ax and _oa_arxiv(w) == ax else _title_ratio(w["display_name"], title)
        c = _oa_published(w)
        if c and c.get("doi"):
            c = tried("doi.org", lambda d=c["doi"]: _doi_bibtex(d)) or c
        if not c:
            wax = _oa_arxiv(w)
            if not wax:
                continue
            c = _preprint({"arxiv": wax, "title": w["display_name"], "year": str(w.get("publication_year") or ""),
                           "authors": [str(((a or {}).get("author") or {}).get("display_name") or "") for a in (w.get("authorships") or [])]})
        c["match"], c["rank"] = r, rank
        cands.append(c)
    if pre and not any(c.get("arxiv") == pre["arxiv"] for c in cands):
        cands.append(dict(_preprint(pre), match=1.0, rank=-1))
    # the title's own match first, its published version before the preprint; words from a title:
    # in the search's own order (relevance)
    cands.sort(key=lambda c: (False, not c["published"], -c["match"]) if c["match"] >= 0.9 else (True, False, c["rank"]))
    top = cands[0] if cands else None
    if top and top["match"] >= 0.9 and not top["published"]:
        # not found published by OpenAlex: OpenReview, then what the authors wrote on arXiv
        c = tried("OpenReview", lambda: _openreview(top["title"]))
        if not c and top.get("arxiv"):
            if not pre or pre["arxiv"] != top["arxiv"]:
                got = tried("arXiv", lambda: _arxiv_entries({"id_list": top["arxiv"]})) or []
                pre = got[0] if got else None
            c = _from_arxiv_comment(pre) if pre else None
            if not c and pre and pre.get("doi") and not pre["doi"].startswith("10.48550/"):
                c = tried("doi.org", lambda: _doi_bibtex(pre["doi"]))
        if c:
            c["match"] = top["match"]
            c.setdefault("arxiv", top.get("arxiv", ""))
            cands.insert(0, c)
    if not cands and not out["best"]:
        # OpenAlex unreachable: arXiv's own title search
        for a in tried("arXiv", lambda: _arxiv_entries({"search_query": f'ti:"{title[:200]}"', "max_results": "3"})) or []:
            c = _from_arxiv_comment(a) or _preprint(a)
            c["match"] = _title_ratio(a["title"], title)
            cands.append(c)
        cands.sort(key=lambda c: -c["match"])
    if cands:
        if not out["best"] or (cands[0]["published"] and not out["best"]["published"]):
            out["best"], out["match"] = cands[0], cands[0]["match"]
        seen = {_norm_title(out["best"]["title"]) + out["best"].get("venue", "")}
        for c in cands[1:]:
            k = _norm_title(c["title"]) + c.get("venue", "")
            if k not in seen:
                seen.add(k)
                out["others"].append(c)
    return out


_STOP = {"a", "an", "the", "on", "of", "for", "in", "to", "and", "with", "towards", "toward", "via", "using", "is", "are", "do", "does", "what", "how", "why", "from", "by", "at"}


def _cite_key(c: Dict[str, Any]) -> str:
    import unicodedata

    first = ((c.get("authors") or [""])[0] or "").strip()
    last = first.split(",")[0] if "," in first else (first.split() or [""])[-1]
    ascii_ = lambda s: re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower())  # noqa: E731
    word = next((ascii_(w) for w in re.findall(r"[A-Za-z][\w-]*", _tex_plain(c.get("title", ""))) if w.lower() not in _STOP and ascii_(w)), "")
    return (ascii_(last) or "ref") + str(c.get("year") or "") + word[:20]


def _main_tex(root: str, folder: str, paper: Dict[str, Any]) -> str:
    t = paper.get("template") if isinstance(paper.get("template"), dict) else {}
    main = str(t.get("main") or "")
    if main and _safe_member(main) and os.path.isfile(os.path.join(folder, *main.split("/"))):
        return os.path.join(folder, *main.split("/"))
    for name in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
        if name.endswith(".tex"):
            try:
                with open(os.path.join(folder, name), "r", encoding="utf-8", errors="replace") as f:
                    if "\\documentclass" in f.read(20000):
                        return os.path.join(folder, name)
            except OSError:
                pass
    return ""


def _paper_bib_file(root: str, folder: str, paper: Dict[str, Any]) -> str:
    """The .bib the paper reads: named by \\bibliography or \\addbibresource, else the only one there."""
    main = _main_tex(root, folder, paper)
    if main:
        with open(main, "r", encoding="utf-8", errors="replace") as f:
            m = re.search(r"\\(?:bibliography|addbibresource)\s*\{([^}]+)\}", _strip_comments(f.read()))
        if m:
            name = m.group(1).split(",")[0].strip()
            name = name if name.endswith(".bib") else name + ".bib"
            if _safe_member(name):
                return os.path.join(os.path.dirname(main), *name.split("/"))
    bibs = sorted(os.path.join(d, n) for d, ds, fs in os.walk(folder) for n in fs if n.endswith(".bib"))
    return bibs[0] if bibs else os.path.join(folder, "references.bib")


def _is_preprint(e: Dict[str, Any]) -> bool:
    f = e["fields"]
    venue = f"{f.get('journal', '')} {f.get('booktitle', '')} {f.get('howpublished', '')} {f.get('publisher', '')}".lower()
    if "arxiv" in venue or re.search(r"\bcorr\b", venue):
        return True
    if not f.get("journal") and not f.get("booktitle") and (f.get("eprint") or "arxiv" in f.get("archiveprefix", "").lower() or "arxiv.org" in f.get("url", "")):
        return True
    return f.get("doi", "").lower().startswith("10.48550/")


def write_bib_entry(path: str, typ: str, key: str, fields: Dict[str, str], replace_title: str = "") -> Dict[str, Any]:
    """Writes an entry into a .bib: over the entry with this key, or (keeping its key) over one with
    the same title; else at the end."""
    text = ""
    if os.path.exists(path):
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            text = f.read()
    entries = _bib_entries(text)
    hit = next((e for e in entries if e["key"] == key), None)
    if not hit:
        nt = _norm_title(_tex_plain(replace_title or fields.get("title", "")))
        hit = next((e for e in entries if nt and _norm_title(_tex_plain(e["fields"].get("title", ""))) == nt), None)
        if hit:
            key = hit["key"]
    body = _bib_format(typ, key, fields)
    if hit:
        text = text[:hit["start"]] + body + text[hit["end"]:]
    else:
        text = (text.rstrip() + "\n\n" if text.strip() else "") + body + "\n"
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    return {"key": key, "replaced": bool(hit)}


def cite_add(root: str, found: Dict[str, Any], key: str = "") -> Dict[str, Any]:
    """Puts a found paper into the paper's .bib and the References tab (verified, with its venue)."""
    root = os.path.abspath(root)
    paper = _paper(_read_hub(root))
    folder = _paper_dir(root, paper)
    if not os.path.isdir(folder):
        raise SystemExit(_say("논문 폴더가 아직 없어요. 먼저 rnote.py paper --setup 으로 양식을 풀어요.",
                              "There is no paper folder yet; unpack the template first with rnote.py paper --setup."))
    if key and not _REF_KEY_RE.match(key):
        raise SystemExit(_say(f"BibTeX 키가 올바르지 않아요: {key!r}", f"Not a valid BibTeX key: {key!r}"))
    path = _paper_bib_file(root, folder, paper)
    have: Dict[str, Dict[str, Any]] = {}
    if os.path.exists(path):
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            have = {e["key"]: e for e in _bib_entries(f.read())}
    same = lambda e: _norm_title(_tex_plain(e["fields"].get("title", ""))) == _norm_title(found["title"])  # noqa: E731
    if key and key in have and not same(have[key]):
        raise SystemExit(_say(f"키 {key}는 다른 문헌({_tex_plain(have[key]['fields'].get('title', ''))})이 쓰고 있어요.",
                              f"The key {key} is taken by another entry ({_tex_plain(have[key]['fields'].get('title', ''))})."))
    if not key:
        key = next((k for k, e in have.items() if same(e)), "") or _cite_key(found)
        base, n = key, 0
        while key in have and not same(have[key]):
            n += 1
            key = base + "abcdefghij"[min(n, 10) - 1]
    fields = _cand_fields(found)
    out = write_bib_entry(path, found["type"], key, fields)
    out["bib"] = os.path.relpath(path, root)
    if os.path.exists(_hub_path(root)):
        edit_ref(root, {"title": found["title"], "key": out["key"], "authors": ", ".join(found.get("authors") or [])[:1000],
                        "year": str(found.get("year") or ""), "venue": found.get("venue") or fields.get("booktitle") or fields.get("journal", ""),
                        "doi": found.get("doi") or fields.get("doi", ""), "arxiv": found.get("arxiv", ""),
                        "url": fields.get("url") or (f"https://doi.org/{fields['doi']}" if fields.get("doi") else ""), "verified": "1"})
    return out


def _cand_line(c: Dict[str, Any]) -> str:
    who = (c.get("authors") or [""])[0]
    more = _say(" 외", " et al.") if len(c.get("authors") or []) > 1 else ""
    kind = c.get("venue") or c.get("booktitle") or c.get("journal") or ""
    tag = _say("출판본", "published") if c.get("published") else _say("프리프린트", "preprint")
    return f"[{tag}] {c.get('title')} — {who}{more}, {kind} ({c.get('year') or '?'}) · {c.get('source')}"


_MARKER_RE = re.compile(r"\[\s*CITATION\s+NEEDED\s*:?\s*([^\]]*)\]", re.I)


def paper_check(root: str, lookup: bool = False, fix: bool = False) -> Dict[str, Any]:
    """What the paper still lacks: [CITATION NEEDED] markers left in the text, cited keys missing from
    the .bib, and entries cited as arXiv preprints (with `lookup`, whether a published version exists;
    with `fix`, replaced by it, keeping the key). Also the compiled PDF. Kept in the note's paper.checks."""
    root = os.path.abspath(root)
    paper = _paper(_read_hub(root))
    folder = _paper_dir(root, paper)
    out: Dict[str, Any] = {"at": _now(), "needed": [], "missing": [], "preprints": [], "fixed": [], "errors": []}
    if not os.path.isdir(folder):
        return out
    for dirpath, dirs, files in os.walk(folder):
        dirs[:] = [d for d in dirs if not d.startswith(".")]
        for name in sorted(files):
            if not name.endswith(".tex"):
                continue
            path = os.path.join(dirpath, name)
            try:
                with open(path, "r", encoding="utf-8", errors="replace") as f:
                    lines = f.read().splitlines()
            except OSError:
                continue
            for i, line in enumerate(lines, 1):
                for m in _MARKER_RE.finditer(_strip_comments(line)):
                    if len(out["needed"]) < 50:
                        out["needed"].append({"file": os.path.relpath(path, root).replace(os.sep, "/"), "line": i, "what": m.group(1).strip()[:300]})
    cites = paper_cites(folder)
    bib_path = _paper_bib_file(root, folder, paper)
    entries: List[Dict[str, Any]] = []
    for dirpath, dirs, files in os.walk(folder):
        dirs[:] = [d for d in dirs if not d.startswith(".")]
        for name in files:
            if name.endswith(".bib"):
                p = os.path.join(dirpath, name)
                with open(p, "r", encoding="utf-8", errors="replace") as f:
                    entries += [dict(e, path=p) for e in _bib_entries(f.read())]
    keys = {e["key"] for e in entries}
    out["missing"] = sorted(k for k in cites if k not in keys)[:50]
    for e in entries:
        if (cites and e["key"] not in cites) or not _is_preprint(e):
            continue
        item: Dict[str, Any] = {"key": e["key"], "title": _tex_plain(e["fields"].get("title", ""))[:300]}
        if lookup and item["title"]:
            found = cite_lookup(item["title"])
            out["errors"] += found["errors"]
            best = found["best"]
            if best and best["published"] and found["match"] >= 0.9:
                item["published"] = best.get("venue") or best.get("booktitle") or best.get("journal") or ""
                if fix:
                    fields = _cand_fields(best)
                    if e["fields"].get("author"):  # the same people: keep the names as the entry wrote them
                        fields["author"] = e["fields"]["author"]
                    write_bib_entry(e["path"], best["type"], e["key"], fields)
                    if os.path.exists(_hub_path(root)) and _find_ref(_refs(_read_hub(root) or {}), key=e["key"]):
                        edit_ref(root, {"title": best["title"], "venue": item["published"], "year": str(best.get("year") or ""),
                                        "doi": best.get("doi", ""), "verified": "1",
                                        "url": fields.get("url") or (f"https://doi.org/{fields['doi']}" if fields.get("doi") else "")}, target=e["key"])
                    out["fixed"].append(dict(item))
                    continue
            elif best is None and found["errors"]:
                item["error"] = found["errors"][-1][:200]
        out["preprints"].append(item)
    out["errors"] = list(dict.fromkeys(out["errors"]))[:10]
    out["pdf"] = _pdf_state(root, folder, paper)
    out["pagesText"] = pages_text(paper, out["pdf"]) if out["pdf"] else ""
    layout = (out["pdf"] or {}).get("layout")
    if layout and float(paper.get("pageLimit") or 0) and (counted_pages(layout, paper) or 0) > float(paper["pageLimit"]):
        out["over"] = True
    record = {k: out[k] for k in ("at", "needed", "missing", "preprints")}
    record["looked"] = bool(lookup)

    def change(h: Dict[str, Any]) -> bool:
        p = _paper(h)
        before = json.dumps([p.get("checks"), p.get("pdf")], sort_keys=True)
        prev = p.get("checks") if isinstance(p.get("checks"), dict) else {}
        if not lookup and prev.get("looked"):
            # keep what an earlier lookup found for entries still there
            known = {x.get("key"): x for x in prev.get("preprints") or [] if isinstance(x, dict)}
            record["preprints"] = [dict(known.get(x["key"], {}), **x) for x in record["preprints"]]
            record["looked"] = True
        p["checks"] = record
        pdf = out["pdf"]
        old = p.get("pdf") if isinstance(p.get("pdf"), dict) else {}
        if pdf:
            p["pdf"] = dict({k: old[k] for k in ("ok", "error", "compiled") if k in old and old.get("at") == pdf["at"]}, **pdf)
        elif old.get("path"):
            p.pop("pdf", None)
        h["paper"] = p
        return json.dumps([p.get("checks"), p.get("pdf")], sort_keys=True) != before

    _update_hub(root, change)
    out["looked"], out["preprints"] = record["looked"], record["preprints"]
    return out


def _pdf_pages(path: str) -> int:
    log = os.path.splitext(path)[0] + ".log"
    try:
        if os.path.getmtime(log) >= os.path.getmtime(path) - 5:
            with open(log, "r", encoding="utf-8", errors="replace") as f:
                m = re.search(r"Output written on .*?\((\d+) pages?", f.read().replace("\n", ""))
            if m:
                return int(m.group(1))
    except OSError:
        pass
    try:
        with open(path, "rb") as f:
            data = f.read(30_000_000)
    except OSError:
        return 0
    m = re.findall(rb"/Type\s*/Pages\b[^>]*?/Count\s+(\d+)", data)
    return max((int(x) for x in m), default=0) or len(re.findall(rb"/Type\s*/Page\b", data))


# ---------------------------------------------------------------------------- page layout
#
# Where each part of the compiled paper sits, to hold it to the page limit: the section headings the
# .aux lists (with their page), placed on the page by `pdftotext -bbox-layout` (two columns read
# left then right), and where the references and the appendix start. A position is in pages from the
# top of the first page: 2.5 is half-way down page 3 (or the top of its right column).

_REFS_TITLES = {"references", "bibliography", "참고문헌", "referencesandnotes", "literaturecited", "works cited".replace(" ", "")}
_APPENDIX_TITLES = {"appendix", "appendices", "부록", "supplementarymaterial", "supplementary", "supplementarymaterials"}


def _tex_title(s: str) -> str:
    s = re.sub(r"\\(?:hskip|hspace\*?|vskip|kern)\s*\{?-?[\d.]+\s*(?:em|ex|pt|mm|cm|in|bp)?\}?", " ", s)
    s = re.sub(r"\\numberline\s*\{[^{}]*\}", " ", s)
    s = re.sub(r"\\[a-zA-Z@]+\*?", " ", s)
    return re.sub(r"\s+", " ", s.replace("~", " ").replace("{", "").replace("}", "")).strip().lstrip(".:- ").strip()


def _norm_head(s: str) -> str:
    return re.sub(r"[^0-9a-z\uac00-\ud7a3]", "", s.lower())


def _brace_args(s: str, i: int, n: int) -> List[str]:
    """The next n {...} groups of s from i (nested braces kept)."""
    out: List[str] = []
    while len(out) < n:
        while i < len(s) and s[i] in " \t":
            i += 1
        if i >= len(s) or s[i] != "{":
            break
        depth, j = 0, i
        while j < len(s):
            if s[j] == "{":
                depth += 1
            elif s[j] == "}":
                depth -= 1
                if depth == 0:
                    break
            j += 1
        out.append(s[i + 1:j])
        i = j + 1
    return out


def _aux_sections(aux: str) -> List[Dict[str, Any]]:
    """The section headings the .aux lists, in order: number ('' when unnumbered), title, page."""
    out: List[Dict[str, Any]] = []
    try:
        with open(aux, "r", encoding="utf-8", errors="replace") as f:
            text = f.read()
    except OSError:
        return out
    for m in re.finditer(r"\\contentsline\s*", text):
        args = _brace_args(text, m.end(), 3)
        if len(args) < 3 or args[0] not in ("section", "chapter"):
            continue
        num = re.search(r"\\numberline\s*\{([^{}]*)\}", args[1])
        page = re.match(r"\s*(\d+)", args[2])
        if not page:
            continue
        out.append({"num": _tex_title(num.group(1)) if num else "", "title": _tex_title(args[1]), "page": int(page.group(1))})
    # \include'd files keep their own .aux
    for inc in re.findall(r"\\@input\{([^}]+\.aux)\}", text):
        out += _aux_sections(os.path.join(os.path.dirname(aux), inc))
    return out


def _pdf_lines(pdf: str) -> Optional[List[List[Dict[str, Any]]]]:
    """Each page's lines of text (text, x, y and the page's size), from pdftotext -bbox-layout."""
    if not shutil.which("pdftotext"):
        return None
    try:
        p = subprocess.run(["pdftotext", "-bbox-layout", pdf, "-"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                           stdin=subprocess.DEVNULL, timeout=60)
    except (OSError, subprocess.TimeoutExpired):
        return None
    if p.returncode != 0:
        return None
    html = p.stdout.decode("utf-8", "replace")
    pages: List[List[Dict[str, Any]]] = []
    for pm in re.finditer(r'<page width="([\d.]+)" height="([\d.]+)">(.*?)</page>', html, re.S):
        w, h = float(pm.group(1)), float(pm.group(2))
        lines = []
        for lm in re.finditer(r'<line xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)</line>', pm.group(3), re.S):
            words = re.findall(r"<word[^>]*>(.*?)</word>", lm.group(5), re.S)
            txt = _html.unescape(" ".join(words)).strip()
            if txt:
                lines.append({"text": txt, "x0": float(lm.group(1)), "y0": float(lm.group(2)), "x1": float(lm.group(3)), "y1": float(lm.group(4)), "w": w, "h": h})
        pages.append(lines)
    return pages


def _body_lines(lines: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """A page's lines without running heads, footers and margin line numbers."""
    return [ln for ln in lines if 0.07 * ln["h"] < ln["y0"] and ln["y1"] < 0.95 * ln["h"]
            and not (re.fullmatch(r"[\d\s]{1,12}", ln["text"]) and (ln["x1"] < 0.12 * ln["w"] or ln["x0"] > 0.88 * ln["w"]))
            and not _page_number_line(ln, lines)]


def _page_number_line(ln: Dict[str, Any], lines: List[Dict[str, Any]]) -> bool:
    """A page number: a lone number (or roman numeral) below, or above, everything else on the page."""
    if not re.fullmatch(r"(?i)[-–\s]*(\d{1,4}|[ivxlc]{1,7})[-–\s]*", ln["text"]):
        return False
    others = [o for o in lines if o is not ln]
    return (ln["y0"] > 0.75 * ln["h"] and all(o["y1"] <= ln["y0"] + 1 for o in others)) or \
        (ln["y1"] < 0.25 * ln["h"] and all(o["y0"] >= ln["y1"] - 1 for o in others))


def _placer(pages: List[List[Dict[str, Any]]]):
    """A function giving a line's place on its page, 0 (top) to 1 (end), reading two columns in turn."""
    body = [_body_lines(p) for p in pages]
    flat = [ln for p in body for ln in p]
    top = min((ln["y0"] for ln in flat), default=0.0)
    bottom = max((ln["y1"] for ln in flat), default=1.0)
    span = max(1.0, bottom - top)
    two = []
    for p in body:
        narrow = [ln for ln in p if ln["x1"] - ln["x0"] < 0.5 * ln["w"]]
        left = sum(1 for ln in narrow if ln["x1"] <= 0.52 * ln["w"])
        right = sum(1 for ln in narrow if ln["x0"] >= 0.48 * ln["w"])
        two.append(left >= 8 and right >= 8)

    def place(page: int, ln: Dict[str, Any]) -> float:
        y = min(1.0, max(0.0, (ln["y0"] - top) / span))
        if not two[page] or ln["x1"] - ln["x0"] > 0.6 * ln["w"]:
            return y
        return (0.5 if ln["x0"] >= 0.48 * ln["w"] else 0.0) + y / 2

    return body, place


def paper_layout(pdf: str, outline: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
    """Where the paper's sections, references and appendix sit, in pages (see above)."""
    aux = os.path.splitext(pdf)[0] + ".aux"
    heads = _aux_sections(aux)
    pages = _pdf_lines(pdf)
    total = len(pages) if pages else _pdf_pages(pdf)
    out: Dict[str, Any] = {"how": "text" if pages else "aux", "total": total, "sections": []}
    marks: List[Dict[str, Any]] = []  # each heading as found: kind section/refs/appendix, page, pos, first

    def mark(kind: str, page: int, pos: float, first: bool, **extra: Any) -> None:
        marks.append(dict(extra, kind=kind, page=page, pos=round(page - 1 + pos, 3), first=first))

    if pages:
        body, place = _placer(pages)

        def find(page: int, wants: List[str], after: float = -1.0) -> Optional[Dict[str, Any]]:
            """The first line on the page (past position `after`) reading as one of the headings."""
            if not 1 <= page <= len(body):
                return None
            for ln in sorted(body[page - 1], key=lambda x: place(page - 1, x)):
                at = place(page - 1, ln)
                if page - 1 + at <= after:
                    continue
                n = _norm_head(ln["text"])
                if n and any(n == w or (len(n) >= max(4, len(w) // 2) and w.startswith(n)) for w in wants if w):
                    first = not any(place(page - 1, o) < at - 0.004 for o in body[page - 1])
                    return {"at": at, "first": first}
            return None

        last = -1.0
        for hd in heads:
            t = _norm_head(hd["title"])
            wants = [_norm_head(hd["num"]) + t, t] if hd["num"] else [t]
            got = None
            for page in (hd["page"], hd["page"] + 1):
                got = find(page, wants, last)
                if got:
                    break
            if not got:
                continue
            kind = "refs" if not hd["num"] and t in _REFS_TITLES else "section"
            mark(kind, page, got["at"], got["first"], num=hd["num"], title=hd["title"])
            last = marks[-1]["pos"]
        # the abstract (not a \section), and the references when they aren't in the .aux
        for page in range(1, min(2, len(body)) + 1):
            got = find(page, ["abstract", "초록", "요약"])
            if got:
                mark("section", page, got["at"], got["first"], num="", title="Abstract")
                break
        if not any(m["kind"] == "refs" for m in marks):
            body_end = max((m["pos"] for m in marks if m["kind"] == "section" and not re.fullmatch(r"[A-Z]", m.get("num", ""))), default=0.0)
            for page in range(max(1, int(body_end) + 1), len(body) + 1):
                got = find(page, sorted(_REFS_TITLES), body_end)
                if got:
                    mark("refs", page, got["at"], got["first"], num="", title="References")
                    break
        end = 0.0
        for i, p in enumerate(body):
            if p:
                end = i + min(1.0, max(place(i, ln) for ln in p) + 0.02)
        out["end"] = round(end, 3)
    else:
        for hd in heads:
            t = _norm_head(hd["title"])
            kind = "refs" if not hd["num"] and t in _REFS_TITLES else "section"
            mark(kind, hd["page"], 0.0, False, num=hd["num"], title=hd["title"])
        out["end"] = float(total)
    marks.sort(key=lambda m: m["pos"])
    # the appendix: its first lettered section (A, B...) or one named Appendix
    for m in marks:
        if m["kind"] == "section" and (re.fullmatch(r"[A-Z]", m.get("num") or "") or _norm_head(m["title"]) in _APPENDIX_TITLES
                                       or re.match(r"(appendix|부록)", _norm_head(m["title"]))):
            out["appendix"] = {"page": m["page"], "pos": m["pos"], "first": m["first"]}
            break
    for m in marks:
        if m["kind"] == "refs":
            out["refs"] = {"page": m["page"], "pos": m["pos"], "first": m["first"]}
            break
    # each section runs to the next heading (or the references, or the end)
    ids = [(s.get("id"), _norm_head(str(s.get("title") or "")), _norm_head(str(s.get("id") or ""))) for s in (outline or []) if isinstance(s, dict)]
    taken: set = set()
    for i, m in enumerate(marks):
        if m["kind"] != "section":
            continue
        nxt = next((x["pos"] for x in marks[i + 1:] if x["pos"] > m["pos"]), out["end"])
        app = "appendix" in out and m["pos"] >= out["appendix"]["pos"]
        t = _norm_head(m["title"])
        sid = next((sid for sid, nt, ni in ids if sid not in taken and t and (t == nt or t == ni or (nt and (t.startswith(nt) or nt.startswith(t))))), "")
        if sid:
            taken.add(sid)
        sec = {"id": sid or "", "num": m.get("num", ""), "title": m["title"][:200], "page": m["page"], "pages": round(max(0.0, nxt - m["pos"]), 2)}
        if app:
            sec["appendix"] = True
        out["sections"].append(sec)
    return out


def counted_pages(layout: Dict[str, Any], paper: Dict[str, Any]) -> Optional[int]:
    """The pages that count toward the limit: up to the references or the appendix, whichever starts
    first of those the limit leaves out (a part starting at the top of a page leaves that page out)."""
    if not layout:
        return None
    ends = []
    if not paper.get("countRefs") and layout.get("refs"):
        ends.append(layout["refs"])
    if not paper.get("countAppendix") and layout.get("appendix"):
        ends.append(layout["appendix"])
    if not ends:
        return int(layout.get("total") or 0)
    e = min(ends, key=lambda x: x["pos"])
    return max(1, int(e["page"]) - (1 if e.get("first") else 0))


def counted_span(layout: Dict[str, Any], paper: Dict[str, Any]) -> float:
    """How far the part counting toward the limit runs, in pages (2.6: past half of page 3)."""
    ends = [layout[k]["pos"] for k, c in (("refs", "countRefs"), ("appendix", "countAppendix")) if not paper.get(c) and layout.get(k)]
    return round(min(ends) if ends else float(layout.get("end") or layout.get("total") or 0), 1)


def section_range(target: float) -> tuple:
    """The loose range a section's page target allows: ±0.5 page, or ±25% for longer ones."""
    d = max(0.5, target * 0.25)
    return (max(0.0, round(target - d, 2)), round(target + d, 2))


def _limit_text(paper: Dict[str, Any]) -> str:
    limit = float(paper.get("pageLimit") or 0)
    if not limit:
        return _say("최대 페이지: 정하지 않음", "Page limit: none set")
    out = [_say("참고문헌", "references")] if not paper.get("countRefs") else []
    out += [_say("부록", "appendix")] if not paper.get("countAppendix") else []
    return (_say(f"최대 페이지: {limit:g}쪽 — 반드시 지켜요 (", f"Page limit: {limit:g} pages — must not be exceeded (")
            + (_say(" · ".join(out) + " 제외)", "not counting the " + " and ".join(out) + ")") if out else _say("참고문헌과 부록도 포함)", "the references and appendix count too)")))


def _target_text(target: float) -> str:
    lo, hi = section_range(target)
    return _say(f"목표 약 {target:g}쪽, {lo:g}–{hi:g}쪽 안", f"target about {target:g} p, {lo:g}–{hi:g} p")


def pages_text(paper: Dict[str, Any], pdf: Optional[Dict[str, Any]] = None) -> str:
    """The paper's length against its limit and section targets, as the last compile measured it."""
    pdf = pdf if pdf is not None else (paper.get("pdf") if isinstance(paper.get("pdf"), dict) else None)
    layout = (pdf or {}).get("layout") if isinstance((pdf or {}).get("layout"), dict) else None
    limit = float(paper.get("pageLimit") or 0)
    lines = [_limit_text(paper)]
    secs = [x for x in paper.get("sections") or [] if isinstance(x, dict)]
    targets = {x.get("id"): float(x.get("pages") or 0) for x in secs if float(x.get("pages") or 0) > 0}
    if targets:
        lines.append(_say(f"섹션 목표 합계: {sum(targets.values()):g}쪽 (섹션 목표는 느슨해요. 최대 페이지가 먼저예요)",
                          f"Section targets add up to {sum(targets.values()):g} p (they are loose; the page limit comes first)"))
    if not layout:
        return "\n".join(lines)
    counted = counted_pages(layout, paper) or 0
    span = counted_span(layout, paper)
    head = _say(f"지난 컴파일({pdf.get('at', '')}): 전체 {layout.get('total')}쪽, 최대 페이지에 드는 쪽 {counted}쪽 (약 {span:g}쪽 분량)",
                f"Last compile ({pdf.get('at', '')}): {layout.get('total')} pages in all, {counted} counting toward the limit (about {span:g} pages of text)")
    if limit and counted > limit:
        head += _say(f" — 최대 {limit:g}쪽을 넘었어요. {counted - limit:g}쪽 이상 줄여야 해요.", f" — OVER the {limit:g}-page limit. Cut at least {counted - limit:g} page(s).")
    elif limit:
        head += _say(" — 지켰어요.", " — within the limit.")
    lines.append(head)
    for sec in layout.get("sections") or []:
        t = targets.get(sec.get("id")) if sec.get("id") else None
        row = f"  {(sec.get('num') + ' ') if sec.get('num') else ''}{sec.get('title')}: {sec.get('pages'):g}" + _say("쪽", " p")
        if sec.get("appendix"):
            row += _say(" (부록)", " (appendix)")
        if t:
            lo, hi = section_range(t)
            got = float(sec.get("pages") or 0)
            row += f"  [{_target_text(t)}]" + ("" if lo <= got <= hi else _say(" ← 김", " ← long") if got > hi else _say(" ← 짧음", " ← short"))
        lines.append(row)
    if layout.get("how") == "aux":
        lines.append(_say("  (pdftotext가 없어 쪽 단위로만 셌어요)", "  (no pdftotext here: counted in whole pages only)"))
    return "\n".join(lines)


def _pdf_state(root: str, folder: str, paper: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    main = _main_tex(root, folder, paper)
    if not main:
        return None
    pdf = os.path.splitext(main)[0] + ".pdf"
    if not os.path.isfile(pdf):
        return None
    st = os.stat(pdf)
    out = {"path": os.path.relpath(pdf, root).replace(os.sep, "/"), "at": _dt.datetime.fromtimestamp(st.st_mtime, _dt.timezone.utc).isoformat(timespec="seconds"),
           "pages": _pdf_pages(pdf), "size": st.st_size}
    try:
        out["layout"] = paper_layout(pdf, [x for x in paper.get("sections") or [] if isinstance(x, dict)])
    except Exception:  # a layout it can't read leaves the page count alone
        pass
    return out


def compile_paper(root: str, timeout: float = 600.0) -> Dict[str, Any]:
    """Compiles the paper (latexmk, else pdflatex/xelatex + bibtex) and records the PDF in the note."""
    root = os.path.abspath(root)
    paper = _paper(_read_hub(root))
    folder = _paper_dir(root, paper)
    main = _main_tex(root, folder, paper)
    if not main:
        raise SystemExit(_say("컴파일할 메인 .tex(\\documentclass가 있는 파일)를 찾지 못했어요. rnote.py paper --setup 을 먼저 해요.",
                              "No main .tex (the file with \\documentclass) to compile; run rnote.py paper --setup first."))
    with open(main, "r", encoding="utf-8", errors="replace") as f:
        src = _strip_comments(f.read())
    xe = bool(re.search(r"\\usepackage\s*(\[[^\]]*\])?\s*\{[^}]*\b(fontspec|kotex|xeCJK|unicode-math)\b", src))
    cwd, name = os.path.dirname(main), os.path.basename(main)
    stem = os.path.splitext(name)[0]
    engine = "xelatex" if xe else "pdflatex"
    if shutil.which("latexmk"):
        steps = [["latexmk", "-xelatex" if xe else "-pdf", "-interaction=nonstopmode", "-halt-on-error", "-file-line-error", name]]
    elif shutil.which(engine):
        run = [engine, "-interaction=nonstopmode", "-halt-on-error", "-file-line-error", name]
        steps = [run] + ([["bibtex", stem]] if shutil.which("bibtex") and re.search(r"\\bibliography\s*\{", src) else []) + [run, run]
    else:
        steps = []
    result: Dict[str, Any] = {"ok": False, "error": "", "engine": steps[0][0] if steps else ""}
    if not steps:
        result["error"] = _say("이 컴퓨터에 LaTeX(latexmk 또는 pdflatex)가 없어요.", "LaTeX (latexmk or pdflatex) isn't installed on this machine.")
    else:
        start = time.time()
        for cmd in steps:
            try:
                p = subprocess.run(cmd, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                                   timeout=max(30.0, timeout - (time.time() - start)))
            except subprocess.TimeoutExpired:
                result["error"] = _say("컴파일이 너무 오래 걸려 멈췄어요.", "Compiling took too long and was stopped.")
                break
            if p.returncode != 0 and cmd[0] != "bibtex":
                result["error"] = _latex_errors(os.path.join(cwd, stem + ".log")) or p.stdout.decode("utf-8", "replace")[-600:]
                break
        else:
            result["ok"] = True
    result["compiled"] = _now()
    state = _pdf_state(root, folder, paper)
    result["pdf"] = state

    def change(h: Dict[str, Any]) -> bool:
        p = _paper(h)
        rec = dict(state or {}, ok=result["ok"], compiled=result["compiled"])
        if result["error"]:
            rec["error"] = result["error"][:1500]
        p["pdf"] = rec
        h["paper"] = p
        return True

    _update_hub(root, change)
    return result


def _latex_errors(log: str) -> str:
    try:
        with open(log, "r", encoding="utf-8", errors="replace") as f:
            lines = f.read().splitlines()
    except OSError:
        return ""
    out = []
    for i, line in enumerate(lines):
        if line.startswith("!") or re.match(r"^[^:\s]+\.(tex|sty|cls):\d+: ", line):
            out.append(" ".join(x.strip() for x in lines[i:i + 2] if x.strip()))
        if len(out) >= 4:
            break
    return "\n".join(out)


# ---------------------------------------------------------------------------- skills
#
# Every tab of the research note has a skill the AI follows there: the built-in one (written into
# .rnote/skills/<tab>.md; the paper's is .rnote/PAPER_GUIDE.md), or the researcher's own, uploaded
# or edited in the note and kept in its "skills".

SKILL_STAGES = ("design", "experiment", "analysis", "paper", "library")
_STAGE_NAMES = {
    "ko": {"design": "실험 설계", "experiment": "실험", "analysis": "결과 분석", "paper": "논문 작성", "library": "참고문헌"},
    "en": {"design": "Design", "experiment": "Experiments", "analysis": "Analysis", "paper": "Paper", "library": "References"},
}


def _stage_skill(hub: Optional[Dict[str, Any]], stage: str) -> Dict[str, Any]:
    skills = (hub or {}).get("skills")
    sk = skills.get(stage) if isinstance(skills, dict) else None
    return sk if isinstance(sk, dict) and str(sk.get("body") or "").strip() else {}


def _builtin_skill_file(root: str, stage: str) -> str:
    base = _dirs(root)["base"]
    return os.path.join(base, "PAPER_GUIDE.md") if stage == "paper" else os.path.join(base, "skills", stage + ".md")


def _front(text: str) -> Dict[str, str]:
    m = re.match(r"^\ufeff?---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)", text or "")
    out: Dict[str, str] = {}
    for line in (m.group(1).split("\n") if m else []):
        kv = re.match(r"^([A-Za-z_][\w-]*)\s*:\s*(.+)$", line)
        if kv:
            out[kv.group(1)] = kv.group(2).strip().strip('"')
    return out


def skill_title(root: str, stage: str, hub: Optional[Dict[str, Any]] = None) -> Dict[str, str]:
    """Which skill a tab follows: its title, kind (builtin, edited, uploaded) and when it last changed."""
    sk = _stage_skill(hub if hub is not None else _read_hub(root), stage)
    if sk:
        return {"title": str(sk.get("title") or sk.get("name") or "skill"), "kind": "edited" if sk.get("edited") else "uploaded",
                "at": str(sk.get("edited") or sk.get("addedAt") or "")}
    path = _builtin_skill_file(root, stage)
    title = ""
    try:
        with open(path, "r", encoding="utf-8") as f:
            text = f.read(4000)
        title = _front(text).get("title", "")
        if not title:
            m = re.search(r"^#\s+(.+)$", text, re.M)
            title = m.group(1).strip() if m else ""
    except OSError:
        pass
    return {"title": title or stage, "kind": "builtin", "at": ""}


def skill_text(root: str, stage: str, file: str = "") -> str:
    """The skill a tab follows, to read and follow: the researcher's own, else the built-in one."""
    if stage not in SKILL_STAGES:
        raise SystemExit(_say(f"탭은 {', '.join(SKILL_STAGES)} 중 하나예요.", f"The tab is one of {', '.join(SKILL_STAGES)}."))
    sk = _stage_skill(_read_hub(root), stage)
    if file:
        files = [f for f in (sk.get("files") or []) if isinstance(f, dict) and f.get("path")]
        hit = next((f for f in files if f.get("path") == file), None)
        if not hit:
            raise SystemExit(_say(f"스킬에 {file} 파일이 없어요. 있는 파일: ", f"The skill has no file {file}. Its files: ") + (", ".join(str(f["path"]) for f in files) or "-"))
        return str(hit.get("text") or "")
    if not sk:
        path = _builtin_skill_file(root, stage)
        try:
            with open(path, "r", encoding="utf-8") as f:
                text = f.read()
        except OSError:
            raise SystemExit(_say(f"기본 스킬 파일 {os.path.relpath(path, root)}이 없어요. 연구노트를 한 번 열면(또는 rnote.py install) 생겨요.",
                                  f"The built-in skill file {os.path.relpath(path, root)} is missing; opening the research note (or rnote.py install) writes it."))
        return re.sub(r"^\ufeff?---[ \t]*\n[\s\S]*?\n---[ \t]*\n", "", text).strip() + "\n"
    kind = _say("연구자가 고친 스킬", "edited by the researcher") if sk.get("edited") else _say("연구자가 올린 스킬", "uploaded by the researcher")
    head = f"# {sk.get('title') or sk.get('name')} ({kind})" + (f"\n{sk['description']}" if sk.get("description") else "")
    files = [f for f in (sk.get("files") or []) if isinstance(f, dict) and f.get("path") and not re.match(r"^(.*/)?tasks/", str(f["path"]))]
    tail = (_say("\n\n함께 온 파일 (rnote.py skill " + stage + " --file <경로>로 읽어요): ",
                 "\n\nFiles that came with it (read with rnote.py skill " + stage + " --file <path>): ") + ", ".join(str(f["path"]) for f in files)) if files else ""
    if stage == "paper" and not sk.get("edited"):
        tail += _say("\n\n(이 스킬로 쓰더라도 .rnote/PAPER_GUIDE.md의 2절(양식), 5절(숫자), 6절(인용)은 그대로 지켜요.)",
                     "\n\n(Whatever this skill says, sections 2 (template), 5 (numbers) and 6 (citations) of .rnote/PAPER_GUIDE.md still hold.)")
    return head + "\n\n" + str(sk.get("body") or "").strip() + tail + "\n"


def skills_text(root: str) -> str:
    hub = _read_hub(root)
    lang = default_lang()
    names = _STAGE_NAMES.get(lang, _STAGE_NAMES["en"])
    kinds = {"builtin": _say("기본", "built-in"), "edited": _say("연구자가 고침", "edited by the researcher"), "uploaded": _say("연구자가 올림", "uploaded by the researcher")}
    lines = [_say("탭마다 AI가 따르는 스킬 (python .rnote/rnote.py skill <탭> 으로 읽어요):", "The skill the AI follows in each tab (read one with python .rnote/rnote.py skill <tab>):")]
    for stage in SKILL_STAGES:
        t = skill_title(root, stage, hub)
        lines.append(f"  {stage:<10} {names[stage]}: {t['title']} ({kinds[t['kind']]}" + (f", {t['at']}" if t["at"] else "") + ")")
    return "\n".join(lines)


def _take_notes(root: str, vid: str) -> Dict[str, Any]:
    """The title and idea the person typed for a draft in the note (they win over the record's)."""
    hub = _read_hub(root) or {}
    notes = hub.get("versionNotes") if isinstance(hub.get("versionNotes"), dict) else {}
    mine = notes.get(vid) if isinstance(notes.get(vid), dict) else {}
    return {k: str(mine[k])[:2000] for k in ("title", "idea") if isinstance(mine.get(k), str) and mine[k].strip()}


def new_draft(root: str, source: Optional[str] = None, title: str = "", author: str = "user",
              keep_code: bool = False) -> Dict[str, Any]:
    """Opens the next version as a draft, copied from `source` (default: the newest). From an older
    version, the project's code goes back to that version's snapshot first (unless keep_code)."""
    root = os.path.abspath(root)
    draft = open_draft(root)
    if draft:
        raise SystemExit(_say(f"이미 열린 초안 {draft['id']}이 있어요. 그 초안을 고치거나, 먼저 버리세요 (rnote.py draft --discard {draft['id']}).",
                              f"Draft {draft['id']} is already open. Change that one, or discard it first (rnote.py draft --discard {draft['id']})."))
    versions = list_versions(root)
    if not versions:
        raise SystemExit(_say("아직 버전이 없어서 초안이 필요 없어요. 설계대로 코드를 바로 준비하세요. 첫 학습을 시작하면 v001이 생겨요.",
                              "No versions yet, so no draft is needed: get the code ready as designed. Starting the first training creates v001."))
    src = get_version(source, root) if source else versions[-1]
    restored: Dict[str, Any] = {}
    if src["id"] != versions[-1]["id"] and not keep_code:
        commit = (src.get("snapshot") or {}).get("commit")
        if not commit or _git(root, "cat-file", "-e", f"{commit}^{{commit}}") is None:
            raise SystemExit(_say(f"{src['id']}의 코드 사본이 없어서 코드를 되돌릴 수 없어요. 기록만 복사하려면 --keep-code를 붙이세요.",
                                  f"{src['id']} has no copy of its code, so the code can't go back. To copy only its records, add --keep-code."))
        restored = restore_code(root, commit)
    rec = new_version(title.strip() or _say(f"{src['id']}에서 시작", f"From {src['id']}"), parent=src["id"],
                      author=author, status="draft", root=root, extra={"locked": False, "from": src["id"]})
    _give_flow(root, rec["id"], src["id"])
    if restored:
        rec = update_version(rec["id"], root=root, restored=restored)
    return rec


def discard_draft(root: str, vid: str) -> str:
    """Removes an open draft (kept as abandoned when it has runs). The code is left as it is."""
    rec = get_version(vid, root)
    if is_locked(rec):
        raise SystemExit(_say(f"{rec['id']}은 학습을 시작한 버전이라 버릴 수 없어요.", f"{rec['id']} has started training; it can't be discarded."))
    if list_runs(root, rec["id"]) or any(j.get("version") == rec["id"] for j in list_jobs(root)):
        update_version(rec["id"], root=root, status="abandoned", locked=True)
        return "abandoned"
    os.remove(os.path.join(_dirs(root)["versions"], f"{rec['id']}.json"))

    def change(hub: Dict[str, Any]) -> bool:
        hit = False
        for key in ("versionFlows", "versionNotes"):
            if isinstance(hub.get(key), dict) and rec["id"] in hub[key]:
                del hub[key][rec["id"]]
                hit = True
        return hit

    _update_hub(root, change)
    _refresh_bundle(root, force=True)
    return "removed"


def _version_for_run(root: str, vid: Optional[str], title: str) -> Optional[str]:
    """The version a run started with `rnote.py run` tests: the one named, else the open draft, else
    the newest; v001 is created for the first run. An open draft is locked here (its code kept);
    a locked one runs again only if it is the newest and no draft is open (else the code differs)."""
    versions = list_versions(root)
    draft = open_draft(root)
    if vid:
        rec = get_version(vid, root)
    elif draft:
        rec = draft
    elif versions:
        rec = versions[-1]
    else:
        rec = new_version(title.strip() or _say("초기 버전", "Initial version"), status="draft", root=root,
                          summary=_say("첫 학습 실행에서 생성", "Created by the first training run"), extra={"locked": False})
        _give_flow(root, rec["id"], None)
        versions = [rec]
    if is_locked(rec):
        newest = versions[-1]["id"] if versions else rec["id"]
        if rec.get("status") == "abandoned":
            raise SystemExit(_say(f"{rec['id']}은 버린 버전이에요.", f"{rec['id']} was discarded."))
        if rec["id"] != newest or (draft and draft["id"] != rec["id"]):
            raise SystemExit(_say(
                f"{rec['id']}은 학습을 시작한 버전이고 지금 코드는 그때와 달라요. 다시 돌리려면 {rec['id']}을 복사해 새 버전을 여세요 (rnote.py draft --from {rec['id']}, 연구노트의 '새 버전 개발').",
                f"{rec['id']} has started training and the code has changed since. To run it again, copy it into a new version (rnote.py draft --from {rec['id']}, or 'New version' in the research note)."))
        if code_changed_since(root, rec):
            raise SystemExit(_say(
                f"코드가 {rec['id']}을 학습할 때와 달라졌어요. 확정된 버전은 바꿀 수 없어서, 바뀐 코드는 새 버전으로 돌려야 해요. 초안을 연 뒤(rnote.py draft, 연구노트의 '새 버전 개발') 실행하세요.",
                f"The code has changed since {rec['id']} was trained. A locked version can't change, so changed code runs as a new version: open a draft (rnote.py draft, or 'New version' in the research note), then run."))
        return rec["id"]
    return rec["id"]


def _lock_for_run(root: str, vid: str) -> None:
    rec = get_version(vid, root)
    if is_locked(rec):
        if rec.get("status") in ("done", "success", "failed", "draft"):
            update_version(vid, root=root, status="running")
        return
    fields: Dict[str, Any] = {"locked": True, "status": "running", "lockedAt": _now(), **_take_notes(root, vid)}
    snap = snapshot_code(root, vid)
    if snap:
        fields["snapshot"] = snap
    update_version(vid, root=root, refresh_git=True, **fields)

    def change(hub: Dict[str, Any]) -> bool:
        # the title and idea are in the record now; graph edits the code never got stay marked
        notes = hub.get("versionNotes")
        if not isinstance(notes, dict) or vid not in notes:
            return False
        keep = _pending(hub, vid)
        if keep:
            notes[vid] = {"pending": keep}
        else:
            del notes[vid]
        return True

    _update_hub(root, change)


def _settle_version(root: str, vid: str, job_id: str, status: str) -> None:
    """After a run of `vid` ends: trained when one finished; open again as a draft when none
    finished and none is still going (so a broken start can be fixed in place)."""
    try:
        rec = get_version(vid, root)
    except SystemExit:
        return
    others = [j for j in list_jobs(root) if j.get("version") == vid and j.get("id") != job_id]
    going = any(j.get("status") in ("starting", "running") for j in others)
    finished = status == "finished" or any(j.get("status") == "finished" for j in others)
    if going or rec.get("status") != "running":
        return
    if finished:
        update_version(vid, root=root, status="done")
    else:
        update_version(vid, root=root, status="draft", locked=False)


def _status(value: str) -> str:
    value = (value or "draft").lower()
    if value not in STATUSES:
        raise SystemExit(f"rnote: status must be one of {', '.join(STATUSES)}")
    return value


def _change(value: Any) -> Dict[str, str]:
    if isinstance(value, dict):
        return {"file": str(value.get("file", "")), "what": str(value.get("what", value.get("description", "")))}
    text = str(value)
    m = re.match(r"^\s*([\w./\\-]+\.\w+)\s*:\s*(.+)$", text, re.S)
    return {"file": m.group(1), "what": m.group(2).strip()} if m else {"file": "", "what": text.strip()}


def _flow(value: Any) -> Dict[str, Any]:
    if isinstance(value, dict):
        out = {"label": str(value.get("label", value.get("name", ""))), "detail": str(value.get("detail", ""))}
        if value.get("kind"):
            out["kind"] = str(value["kind"])
        if value.get("shape") is not None:
            out["shape"] = _jsonable(value["shape"])
        return out
    text = str(value)
    if ":" in text:
        label, detail = text.split(":", 1)
        return {"label": label.strip(), "detail": detail.strip()}
    return {"label": text.strip(), "detail": ""}


def flatten(value: Any, prefix: str = "") -> Dict[str, Any]:
    """Turn dicts / argparse.Namespace / dataclasses / plain objects into a flat dotted dict."""
    if value is None:
        return {}
    if not isinstance(value, dict):
        if hasattr(value, "__dataclass_fields__"):
            import dataclasses

            value = dataclasses.asdict(value)
        elif hasattr(value, "_asdict"):
            value = value._asdict()
        elif hasattr(value, "__dict__"):
            value = {k: v for k, v in vars(value).items() if not k.startswith("_")}
        else:
            return {prefix.rstrip(".") or "value": _jsonable(value)}
    out: Dict[str, Any] = {}
    for k, v in value.items():
        key = f"{prefix}{k}"
        if isinstance(v, dict) and v and len(out) < 500:
            out.update(flatten(v, key + "."))
        else:
            out[key] = _jsonable(v)
    return out


# ---------------------------------------------------------------------------- architecture

_TRIVIAL_OPS = {
    "getattr", "getitem", "size", "dim", "contiguous", "to", "type", "float", "half", "double",
    "view", "reshape", "detach", "clone", "type_as", "expand_as", "numel", "__getitem__",
}


def _count_params(module: Any) -> int:
    try:
        return int(sum(p.numel() for p in module.parameters()))
    except Exception:
        return 0


def _shape_of(value: Any) -> Any:
    shape = getattr(value, "shape", None)
    if shape is not None:
        try:
            return [int(s) for s in shape]
        except Exception:
            return None
    if isinstance(value, (list, tuple)) and value:
        shapes = [_shape_of(v) for v in value[:4]]
        return shapes if any(s is not None for s in shapes) else None
    if isinstance(value, dict) and value:
        return {str(k): _shape_of(v) for k, v in list(value.items())[:4]}
    return None


def _extra(module: Any) -> str:
    try:
        return module.extra_repr()[:300]
    except Exception:
        return ""


def _call_model(model: Any, example_input: Any) -> Any:
    if isinstance(example_input, dict):
        return model(**example_input)
    if isinstance(example_input, (list, tuple)):
        return model(*example_input)
    return model(example_input)


def _package_file(cls: Any) -> str:
    mod = sys.modules.get(getattr(cls, "__module__", "") or "")
    return os.path.abspath(getattr(mod, "__file__", "") or "") if mod is not None else ""


def _external_lib(module: Any) -> Optional[str]:
    """The installed library a module's class comes from (timm, transformers, torchvision...), or
    None for torch's own layers and classes defined in the project (or in the script itself)."""
    cls = type(module)
    top = (getattr(cls, "__module__", "") or "").split(".")[0]
    if not top or top in ("torch", "__main__", "builtins"):
        return None
    path = _package_file(cls).replace("\\", "/")
    if "/site-packages/" in path or "/dist-packages/" in path:
        return top
    return None


def _trainable(module: Any) -> int:
    try:
        return int(sum(p.numel() for p in module.parameters() if p.requires_grad))
    except Exception:
        return 0


def _external_source(module: Any) -> str:
    """Where an external model's weights or recipe come from, when it says: a Hugging Face model
    name, or timm's pretrained config."""
    name = getattr(module, "name_or_path", None)
    if isinstance(name, str) and name.strip():
        return name.strip()[:200]
    cfg = getattr(module, "pretrained_cfg", None)
    if isinstance(cfg, dict):
        hub = cfg.get("hf_hub_id")
        if hub:
            return str(hub)[:200]
        arch, tag = cfg.get("architecture"), cfg.get("tag")
        if arch:
            return f"{arch}.{tag}"[:200] if tag else str(arch)[:200]
    return ""


def _external_modules(named: Dict[str, Any], external: Any) -> Dict[str, Dict[str, Any]]:
    """Submodules drawn as one box (their insides are not traced): ones from installed libraries
    (a pretrained backbone from timm, transformers or torchvision...) unless `external` is False,
    plus the paths `external` names (a list, or a dict of path -> where it comes from). Only the
    outermost such module counts; the model itself never does, nor a library's blocks inside a
    library model (the model itself is torchvision's ResNet)."""
    named_paths = {}
    if isinstance(external, dict):
        named_paths = {str(k): str(v or "") for k, v in external.items()}
    elif isinstance(external, (list, tuple, set)):
        named_paths = {str(k): "" for k in external}
    auto = external is not False
    out: Dict[str, Dict[str, Any]] = {}
    for path, mod in named.items():
        if not path or any(path.startswith(p + ".") for p in out):
            continue
        lib = _external_lib(mod) if auto else None
        # a library's blocks inside a library model (the model itself is torchvision's ResNet) stay drawn
        parts = path.split(".")
        in_library = any(_external_lib(named[a]) is not None for a in [""] + [".".join(parts[:i]) for i in range(1, len(parts))] if a in named)
        if path not in named_paths and (lib is None or in_library):
            continue
        params = _count_params(mod)
        trainable = _trainable(mod)
        info: Dict[str, Any] = {"lib": lib or ""}
        source = named_paths.get(path) or _external_source(mod)
        if source:
            info["source"] = source
        if params:
            info["frozen"] = trainable == 0
            if 0 < trainable < params:
                info["trainable"] = trainable
        out[path] = info
    return out


def extract_architecture(model: Any, example_input: Any = None, max_nodes: int = 600, external: Any = None,
                         links: Optional[Iterable[Any]] = None) -> Dict[str, Any]:
    """Graph of a torch.nn.Module: leaf modules and meaningful ops as nodes, data dependencies
    as edges (torch.fx). Falls back to leaf modules in call order when tracing fails.

    `model` may also be several models ({"generator": G, "discriminator": D}, or a list): each is
    traced on its own and drawn side by side, its paths under its name. `example_input` is then
    either one input for all, or a dict with an input per model name. `links` ([("generator",
    "discriminator")]) draws one model's output going into another.

    Submodules from installed libraries (a pretrained backbone from timm, transformers,
    torchvision...) are one box each, not traced inside; `external=[paths]` or {path: source}
    marks more, `external=False` traces everything."""
    if isinstance(model, (list, tuple)):
        names: List[str] = []
        for i, m in enumerate(model):
            base = re.sub(r"\W+", "_", type(m).__name__).strip("_") or f"model{i}"
            names.append(base if base not in names else f"{base}{i}")
        model = dict(zip(names, model))
    if isinstance(model, dict):
        if len(model) == 1:
            ((only_name, only_model),) = model.items()
            per = example_input.get(only_name, example_input) if isinstance(example_input, dict) else example_input
            return extract_architecture(only_model, per, max_nodes, external)
        return _extract_many(model, example_input, max_nodes, external, links)
    return _extract_one(model, example_input, max_nodes, external)


def _extract_many(models: Dict[Any, Any], example_input: Any, max_nodes: int, external: Any,
                  links: Optional[Iterable[Any]]) -> Dict[str, Any]:
    names = [re.sub(r"[^\w-]+", "_", str(k)).strip("_") or f"model{i}" for i, k in enumerate(models)]
    keyed = isinstance(example_input, dict) and bool(example_input) and set(map(str, example_input)) <= set(map(str, models))
    per_ext: Dict[str, Any] = {}
    if isinstance(external, (dict, list, tuple, set)):
        items = external.items() if isinstance(external, dict) else ((k, "") for k in external)
        for k, v in items:
            head, _, rest = str(k).partition(".")
            per_ext.setdefault(head, {})[rest] = v
    combined: Dict[str, Any] = {"source": "torch", "nodes": [], "edges": [], "approximate": False, "models": [],
                                "modules": []}
    reprs, errors, classes = [], [], []
    total = trainable = 0
    truncated = 0
    budget = max(80, max_nodes // len(names))
    for name, (key, mod) in zip(names, models.items()):
        inp = example_input.get(key, example_input.get(str(key))) if keyed else example_input
        ext = False if external is False else ({k: v for k, v in per_ext.get(name, {}).items() if k} if per_ext else None)
        whole = external is not False and ("" in per_ext.get(name, {}) or _external_lib(mod) is not None)
        try:
            a = _extract_boxed(mod, inp, per_ext.get(name, {}).get("") or "") if whole else _extract_one(mod, inp, budget, ext)
        except Exception as exc:
            errors.append(f"{name}: {exc}"[:200])
            continue
        classes.append(a.get("modelClass") or name)
        total += a.get("totalParams") or 0
        trainable += a.get("trainableParams") or 0
        truncated += a.get("truncated") or 0
        info = {"name": name, "modelClass": a.get("modelClass"), "totalParams": a.get("totalParams"),
                "trainableParams": a.get("trainableParams"), "inputShape": a.get("inputShape")}
        if a.get("approximate"):
            combined["approximate"] = True
            info["approximate"] = True
            if a.get("traceError"):
                errors.append(f"{name}: {a['traceError']}"[:200])
        combined["models"].append(info)

        def rid(nid: str) -> str:
            if nid == "output":
                return f"output:{name}"
            if nid.startswith("input:"):
                return f"input:{name}.{nid[6:]}"
            if nid == "input":
                return f"input:{name}"
            return name if nid == "model" and whole else f"{name}.{nid}"

        for nd in a["nodes"]:
            nd = dict(nd)
            if nd["kind"] in ("input", "output"):
                nd["model"] = name
            else:
                if nd["kind"] == "module":
                    nd["label"] = f"{name}.{nd['label']}" if nd["label"] else name
                nd["scope"] = f"{name}.{nd['scope']}" if nd.get("scope") else (name if nd["label"] != name else "")
                nd["group"] = name
            nd["id"] = rid(nd["id"])
            combined["nodes"].append(nd)
        combined["edges"] += [[rid(x), rid(y)] for x, y in a["edges"]]
        combined["modules"].append({"path": name, "type": a.get("modelClass") or "Module",
                                    "params": a.get("totalParams") or 0, "trainable": a.get("trainableParams") or 0})
        combined["modules"] += [{**m, "path": f"{name}.{m['path']}"} for m in a.get("modules", [])]
        if a.get("repr"):
            reprs.append(f"# {name}\n{a['repr']}")
    ids = {nd["id"] for nd in combined["nodes"]}
    for link in links or []:
        try:
            src, dst = (re.sub(r"[^\w-]+", "_", str(x)).strip("_") for x in link)
        except Exception:
            continue
        first_in = next((nd["id"] for nd in combined["nodes"] if nd["kind"] == "input" and nd.get("model") == dst), None)
        if f"output:{src}" in ids and first_in:
            combined["edges"].append([f"output:{src}", first_in])
            combined.setdefault("links", []).append([src, dst])
    combined["modelClass"] = " + ".join(classes)
    combined["totalParams"] = total
    combined["trainableParams"] = trainable
    combined["inputShape"] = {m["name"]: m.get("inputShape") for m in combined["models"]}
    if errors:
        combined["traceError"] = "; ".join(errors)[:300]
    if truncated:
        combined["truncated"] = truncated
    if reprs:
        combined["repr"] = "\n\n".join(reprs)[:20000]
    return combined


def _extract_boxed(model: Any, example_input: Any, source: str = "") -> Dict[str, Any]:
    """A whole model from a library, drawn as one box (one of several models, e.g. a frozen teacher)."""
    out_shape = None
    if example_input is not None:
        try:
            import torch

            was_training = model.training
            model.eval()
            try:
                with torch.no_grad():
                    out_shape = _shape_of(_call_model(model, example_input))
            finally:
                model.train(was_training)
        except Exception as exc:
            print(f"rnote: forward pass with example_input failed ({exc}); shapes left out", file=sys.stderr)
    params, trainable = _count_params(model), _trainable(model)
    info: Dict[str, Any] = {"lib": _external_lib(model) or ""}
    src = source or _external_source(model)
    if src:
        info["source"] = src
    if params:
        info["frozen"] = trainable == 0
        if 0 < trainable < params:
            info["trainable"] = trainable
    in_shape = _shape_of(example_input) if example_input is not None else None
    node = {"id": "model", "kind": "module", "type": type(model).__name__, "label": "", "params": params,
            "detail": "", "inShape": in_shape, "outShape": out_shape, "scope": "", "group": "", "external": info}
    tree = []
    for name, mod in model.named_modules():
        if name and name.count(".") < 2 and len(tree) < 300:
            tree.append({"path": name, "type": type(mod).__name__, "params": _count_params(mod)})
    arch = {"source": "torch", "modelClass": type(model).__name__, "totalParams": params, "trainableParams": trainable,
            "inputShape": in_shape, "approximate": False, "modules": tree,
            "nodes": [{"id": "input", "kind": "input", "type": "Input", "label": "input", "params": 0, "detail": "",
                       "outShape": in_shape, "group": "input"}, node,
                      {"id": "output", "kind": "output", "type": "Output", "label": "output", "params": 0, "detail": "",
                       "group": "output"}],
            "edges": [["input", "model"], ["model", "output"]]}
    try:
        arch["repr"] = repr(model)[:20000]
    except Exception:
        pass
    return arch


def _extract_one(model: Any, example_input: Any = None, max_nodes: int = 600, external: Any = None) -> Dict[str, Any]:
    import torch

    named = dict(model.named_modules())
    ext = _external_modules(named, external)

    def inside_external(path: str) -> bool:
        return any(path.startswith(p + ".") for p in ext)

    shapes: Dict[str, Any] = {}
    in_shapes: Dict[str, Any] = {}
    call_order: List[str] = []
    input_shape = None
    if example_input is not None:
        input_shape = _shape_of(example_input)
        hooks = []

        def make_hook(name: str):
            def hook(_m, inputs, output):
                if name not in shapes:
                    shapes[name] = _shape_of(output)
                    in_shapes[name] = _shape_of(inputs[0]) if inputs else None
                call_order.append(name)

            return hook

        for name, mod in named.items():
            if name and not inside_external(name):
                hooks.append(mod.register_forward_hook(make_hook(name)))
        was_training = model.training
        try:
            model.eval()
            with torch.no_grad():
                _call_model(model, example_input)
        except Exception as exc:
            print(f"rnote: forward pass with example_input failed ({exc}); shapes left out", file=sys.stderr)
        finally:
            model.train(was_training)
            for h in hooks:
                h.remove()

    total = _count_params(model)
    trainable = _trainable(model)
    arch: Dict[str, Any] = {
        "source": "torch",
        "modelClass": type(model).__name__,
        "totalParams": total,
        "trainableParams": trainable,
        "inputShape": input_shape,
        "nodes": [],
        "edges": [],
        "approximate": False,
    }

    def module_node(path: str, node_id: str) -> Dict[str, Any]:
        mod = named.get(path)
        nd = {
            "id": node_id,
            "kind": "module",
            "type": type(mod).__name__ if mod is not None else "Module",
            "label": path,
            "params": _count_params(mod) if mod is not None else 0,
            "detail": _extra(mod) if mod is not None else "",
            "inShape": in_shapes.get(path),
            "outShape": shapes.get(path),
            "scope": path.rsplit(".", 1)[0] if "." in path else "",
            "group": path.split(".")[0],
        }
        if path in ext:
            nd["external"] = ext[path]
        return nd

    try:
        import torch.fx as fx

        class _ScopeTracer(fx.Tracer):
            """Remembers which module's forward each node was created in; external models are leaves."""

            def __init__(self) -> None:
                super().__init__()
                self.rnote_stack: List[str] = []

            def is_leaf_module(self, m, module_qualified_name):  # type: ignore[override]
                return module_qualified_name in ext or super().is_leaf_module(m, module_qualified_name)

            def call_module(self, m, forward, args, kwargs):  # type: ignore[override]
                self.rnote_stack.append(self.path_of_module(m))
                try:
                    return super().call_module(m, forward, args, kwargs)
                finally:
                    self.rnote_stack.pop()

            def create_node(self, *args, **kwargs):  # type: ignore[override]
                node = super().create_node(*args, **kwargs)
                node.meta["rnote_scope"] = self.rnote_stack[-1] if self.rnote_stack else ""
                return node

        graph = _ScopeTracer().trace(model)
        ids: Dict[Any, Optional[str]] = {}
        alias: Dict[Any, List[Any]] = {}  # trivial node -> the real nodes it forwards
        seen_targets: Dict[str, int] = {}
        nodes: List[Dict[str, Any]] = []
        edges: List[List[str]] = []

        def sources(n: Any) -> List[str]:
            if n in alias:
                out: List[str] = []
                for a in alias[n]:
                    out.extend(sources(a))
                return out
            nid = ids.get(n)
            return [nid] if nid else []

        for n in graph.nodes:
            if n.op == "placeholder":
                nid = f"input:{n.name}"
                nodes.append({"id": nid, "kind": "input", "type": "Input", "label": n.name, "params": 0,
                              "detail": "", "outShape": input_shape if len(nodes) == 0 else None, "group": "input"})
            elif n.op == "output":
                nid = "output"
                nodes.append({"id": nid, "kind": "output", "type": "Output", "label": "output", "params": 0,
                              "detail": "", "group": "output"})
            elif n.op == "get_attr":
                ids[n] = None
                continue
            elif n.op == "call_module" and type(named.get(str(n.target))).__name__ == "Identity":
                alias[n] = list(n.all_input_nodes)  # a placeholder layer (e.g. a feature switched off)
                continue
            elif n.op == "call_module":
                target = str(n.target)
                count = seen_targets.get(target, 0) + 1
                seen_targets[target] = count
                nid = target if count == 1 else f"{target}#{count}"
                nodes.append(module_node(target, nid))
            else:
                op = n.target if isinstance(n.target, str) else getattr(n.target, "__name__", str(n.target))
                op = str(op)
                if op in _TRIVIAL_OPS:
                    alias[n] = list(n.all_input_nodes)
                    continue
                nid = n.name
                scope = str(n.meta.get("rnote_scope", ""))
                nodes.append({"id": nid, "kind": "op", "type": op, "label": op, "params": 0, "detail": "",
                              "scope": scope, "group": scope.split(".")[0] if scope else ""})
            ids[n] = nid
            for src_node in n.all_input_nodes:
                for src in sources(src_node):
                    if src != nid and [src, nid] not in edges:
                        edges.append([src, nid])
        arch["nodes"], arch["edges"] = nodes, edges
    except Exception as exc:
        arch["approximate"] = True
        arch["traceError"] = str(exc)[:300]
        leaves = [n for n, m in named.items() if n and not inside_external(n) and (n in ext or not list(m.children()))]
        order = [n for i, n in enumerate(call_order) if n in leaves and n not in call_order[:i]] or leaves
        nodes = [{"id": "input", "kind": "input", "type": "Input", "label": "input", "params": 0, "detail": "",
                  "outShape": input_shape, "group": "input"}]
        nodes += [module_node(p, p) for p in order]
        nodes.append({"id": "output", "kind": "output", "type": "Output", "label": "output", "params": 0,
                      "detail": "", "group": "output"})
        arch["edges"] = [[nodes[i]["id"], nodes[i + 1]["id"]] for i in range(len(nodes) - 1)]
        for p in leaves:  # defined but not reached by the example forward pass
            if p not in order:
                nodes.append({**module_node(p, p), "notCalled": True})
        arch["nodes"] = nodes

    if len(arch["nodes"]) > max_nodes:
        arch["truncated"] = len(arch["nodes"])
        keep = {nd["id"] for nd in arch["nodes"][:max_nodes]}
        arch["nodes"] = arch["nodes"][:max_nodes]
        arch["edges"] = [e for e in arch["edges"] if e[0] in keep and e[1] in keep]

    # module tree (depth <= 3, and two levels inside an external model) so viewers can label
    # blocks ("layer1: Sequential of 2 BasicBlock") and list what an external model holds
    tree = []
    for name, mod in named.items():
        if not name or len(tree) >= 1500:
            continue
        owner = next((p for p in ext if name.startswith(p + ".")), None)
        if owner is not None and name.count(".") - owner.count(".") > 2:
            continue
        if owner is None and name.count(".") >= 3:
            continue
        entry = {"path": name, "type": type(mod).__name__, "params": _count_params(mod), "outShape": shapes.get(name)}
        t = _trainable(mod)
        if t != entry["params"]:
            entry["trainable"] = t
        tree.append(entry)
    arch["modules"] = tree
    try:
        arch["repr"] = repr(model)[:20000]
    except Exception:
        pass
    return arch


_OPTIM_NOISE = {"maximize", "foreach", "capturable", "differentiable", "fused", "decoupled_weight_decay"}


def _optimizer_hparams(opt: Any) -> Dict[str, Any]:
    out: Dict[str, Any] = {"optimizer": type(opt).__name__}
    groups = getattr(opt, "param_groups", None) or []
    for i, g in enumerate(groups[:4]):
        prefix = "optim." if len(groups) == 1 else f"optim.group{i}."
        for k, v in g.items():
            if k != "params" and k not in _OPTIM_NOISE and isinstance(v, (int, float, str, bool, tuple, list)) and not callable(v):
                out[prefix + k] = _jsonable(v)
    return out


def _dataloader_info(dl: Any) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for attr in ("batch_size",):
        if hasattr(dl, attr):
            out[f"data.{attr}"] = _jsonable(getattr(dl, attr))
    ds = getattr(dl, "dataset", None)
    if ds is not None:
        out["data.dataset"] = type(ds).__name__
        try:
            out["data.size"] = len(ds)
        except Exception:
            pass
    return out


def _auto_dataflow(dataloader: Any, model: Any, loss_fn: Any = None) -> List[Dict[str, Any]]:
    steps: List[Dict[str, Any]] = []
    ds = getattr(dataloader, "dataset", None)
    if ds is not None:
        detail = type(ds).__name__
        try:
            detail += f" ({len(ds):,} samples)"
        except Exception:
            pass
        root = getattr(ds, "root", None)
        if root:
            detail += f" from {root}"
        steps.append({"label": "Dataset", "detail": detail, "kind": "data"})
        tf = getattr(ds, "transform", None)
        if tf is not None:
            parts = getattr(tf, "transforms", None)
            detail = " → ".join(type(t).__name__ for t in parts) if parts else type(tf).__name__
            steps.append({"label": "Transform", "detail": detail, "kind": "transform"})
    if dataloader is not None:
        steps.append({"label": "DataLoader", "detail": f"batch {getattr(dataloader, 'batch_size', '?')}", "kind": "loader"})
    if model is not None:
        detail = " + ".join(f"{k}: {type(m).__name__}" for k, m in model.items()) if isinstance(model, dict) else \
            " + ".join(type(m).__name__ for m in model) if isinstance(model, (list, tuple)) else type(model).__name__
        steps.append({"label": "Model", "detail": detail, "kind": "model"})
    if loss_fn is not None:
        steps.append({"label": "Loss", "detail": type(loss_fn).__name__, "kind": "loss"})
    return steps


# ---------------------------------------------------------------------------- media (images, videos)
#
# run.log_image / run.log_video keep the file under .rnote/media/<run>/<name>/<step>.<ext> (out of
# git) with a small thumbnail beside it. The note embeds a few thumbnails per name (the bundle), so a
# PC sees them without the files; the original opens in an Orca tab.

THUMB_SIDE = 224
THUMB_PICKS = 6            # thumbnails embedded per run and name, evenly spaced over its steps
THUMB_BUDGET = 600_000     # characters of embedded thumbnails in the note, newest runs first
THUMB_FILE_MAX = 200_000   # bytes; a bigger thumbnail file is not embedded
THUMB_RAW_MAX = 24_000     # without Pillow, a small image file is its own thumbnail
_THUMB_MIME = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif",
               ".webp": "image/webp"}


def _media_slug(name: Any) -> str:
    return (re.sub(r"[^\w.-]+", "_", str(name)).strip("._") or "media")[:60]


def _media_dir(root: str, run_id: str, name: str) -> str:
    base = os.path.join(root, ".rnote", "media")
    os.makedirs(base, exist_ok=True)
    ignore = os.path.join(base, ".gitignore")
    if not os.path.exists(ignore):
        with open(ignore, "w", encoding="utf-8") as f:
            f.write("*\n")
    d = os.path.join(base, _media_slug(run_id), _media_slug(name))
    os.makedirs(d, exist_ok=True)
    return d


def _to_uint8(value: Any, frames: bool = False) -> Any:
    """A numpy uint8 array from a numpy array or torch tensor: HxWxC (C 1, 3 or 4; a batch becomes
    a grid), or TxHxWx3 when `frames`. None when it isn't array-like."""
    try:
        import numpy as np
    except Exception:
        return None
    v = value
    for attr in ("detach", "cpu"):
        if hasattr(v, attr) and not isinstance(v, np.ndarray):
            v = getattr(v, attr)()
    if not isinstance(v, np.ndarray):
        if hasattr(v, "numpy"):
            v = v.numpy()
        elif isinstance(v, (list, tuple)) and v:
            v = np.stack([np.asarray(_to_uint8(x) if not isinstance(x, np.ndarray) else x) for x in v])
        else:
            return None
    a = np.asarray(v)
    if a.dtype == bool:
        a = a.astype(np.uint8) * 255
    elif a.dtype != np.uint8:
        a = np.nan_to_num(a.astype(np.float64), nan=0.0, posinf=0.0, neginf=0.0)
        lo, hi = (float(a.min()), float(a.max())) if a.size else (0.0, 1.0)
        if lo >= 0 and hi <= 1:
            a = a * 255
        elif not (lo >= 0 and hi <= 255):
            a = (a - lo) / ((hi - lo) or 1) * 255
        a = np.clip(a + 0.5, 0, 255).astype(np.uint8)

    def channels_last(x: Any, axis: int) -> Any:
        if x.shape[axis] in (1, 3, 4) and x.shape[-1] not in (1, 3, 4):
            return np.moveaxis(x, axis, -1)
        return x

    if frames:
        if a.ndim == 3:
            a = a[..., None]
        if a.ndim != 4:
            return None
        a = channels_last(a, 1)
        if a.shape[-1] == 1:
            a = np.repeat(a, 3, axis=-1)
        return np.ascontiguousarray(a[..., :3])
    if a.ndim == 4:  # a batch: a grid of up to 64
        a = channels_last(a, 1)[:64]
        n, hh, ww, c = a.shape
        cols = int(np.ceil(np.sqrt(n)))
        rows = -(-n // cols)
        grid = np.full((rows * (hh + 2) + 2, cols * (ww + 2) + 2, c), 255, np.uint8)
        for i in range(n):
            y, x = 2 + (i // cols) * (hh + 2), 2 + (i % cols) * (ww + 2)
            grid[y:y + hh, x:x + ww] = a[i]
        a = grid
    elif a.ndim == 3:
        a = channels_last(a, 0)
    elif a.ndim != 2:
        return None
    if a.ndim == 3:
        c = a.shape[-1]
        a = a[..., 0] if c in (1, 2) else a if c in (3, 4) else a[..., :3]
    return np.ascontiguousarray(a)


def _png_bytes(a: Any) -> bytes:
    """A PNG of a uint8 HxW / HxWx3 / HxWx4 array, without Pillow."""
    import struct
    import zlib
    h, w = a.shape[:2]
    color = {2: 0, 3: {3: 2, 4: 6}.get(a.shape[-1], 2)}[a.ndim]
    raw = b"".join(b"\x00" + a[y].tobytes() for y in range(h))

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, color, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))


def _thumb_pil(im: Any, base: str) -> str:
    from PIL import Image
    im = im.copy()
    if im.mode not in ("RGB", "L"):
        im = im.convert("RGBA")
        back = Image.new("RGB", im.size, (255, 255, 255))
        back.paste(im, mask=im.split()[-1])
        im = back
    im.thumbnail((THUMB_SIDE, THUMB_SIDE))
    path = base + ".thumb.jpg"
    im.save(path, format="JPEG", quality=70)
    return path


def _thumb_array(a: Any, base: str) -> Optional[str]:
    try:
        from PIL import Image
    except ImportError:
        side = 128  # PNG without Pillow: smaller, it doesn't compress like JPEG
        s = max(1, -(-max(a.shape[:2]) // side))
        path = base + ".thumb.png"
        with open(path, "wb") as f:
            f.write(_png_bytes(a[::s, ::s].copy()))
        return path
    return _thumb_pil(Image.fromarray(a), base)


def _thumb_file(path: str, base: str, info: Dict[str, Any]) -> None:
    """Size and thumbnail of an image file (the middle frame of a GIF)."""
    try:
        from PIL import Image
    except ImportError:
        ext = os.path.splitext(path)[1].lower()
        if ext in _THUMB_MIME and os.path.getsize(path) <= THUMB_RAW_MAX:
            info["thumb"] = path
        return
    try:
        with Image.open(path) as im:
            info["w"], info["h"] = im.size
            frames = getattr(im, "n_frames", 1)
            if frames > 1:
                im.seek(frames // 2)
            info["thumb"] = _thumb_pil(im, base)
    except Exception:
        pass


def _video_frame(path: str) -> Any:
    """The middle frame of a video file as an RGB uint8 array, or None (cv2, imageio or Pillow)."""
    if path.lower().endswith(".gif"):
        try:
            import numpy as np
            from PIL import Image
            with Image.open(path) as im:
                im.seek(getattr(im, "n_frames", 1) // 2)
                return np.asarray(im.convert("RGB"))
        except Exception:
            return None
    try:
        import cv2
        cap = cv2.VideoCapture(path)
        n = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        if n > 1:
            cap.set(cv2.CAP_PROP_POS_FRAMES, n // 2)
        ok, frame = cap.read()
        cap.release()
        if ok and frame is not None:
            return frame[..., ::-1].copy() if frame.ndim == 3 else frame
    except Exception:
        pass
    try:
        import imageio.v2 as iio
        reader = iio.get_reader(path)
        try:
            n = reader.count_frames()
        except Exception:
            n = 0
        frame = reader.get_data(n // 2 if n > 1 else 0)
        reader.close()
        return _to_uint8(frame)
    except Exception:
        return None


def _write_frames(frames: Any, base: str, fps: float) -> Optional[str]:
    """Frames (TxHxWx3 uint8) as an mp4 (imageio + ffmpeg: H.264 plays in Orca), else a GIF."""
    path = base + ".mp4"
    try:
        import imageio.v2 as iio
        iio.mimwrite(path, list(frames), fps=fps)
        if os.path.getsize(path) > 0:
            return path
    except Exception:
        pass
    try:
        os.remove(path)
    except OSError:
        pass
    try:
        from PIL import Image
        ims = [Image.fromarray(f) for f in frames]
        path = base + ".gif"
        ims[0].save(path, save_all=True, append_images=ims[1:], duration=max(20, int(1000 / fps)), loop=0)
        return path
    except Exception:
        return None


def _save_image(value: Any, base: str) -> Dict[str, Any]:
    if isinstance(value, (str, os.PathLike)):
        src = os.fspath(value)
        path = base + (os.path.splitext(src)[1].lower() or ".png")
        shutil.copyfile(src, path)
        info: Dict[str, Any] = {"path": path}
        _thumb_file(path, base, info)
        return info
    if hasattr(value, "savefig"):  # a matplotlib figure
        path = base + ".png"
        value.savefig(path, format="png", dpi=100, bbox_inches="tight")
        info = {"path": path}
        _thumb_file(path, base, info)
        return info
    if hasattr(value, "save") and hasattr(value, "size") and hasattr(value, "mode"):  # a PIL image
        path = base + ".png"
        value.save(path, format="PNG")
        return {"path": path, "w": value.size[0], "h": value.size[1], "thumb": _thumb_pil(value, base)}
    a = _to_uint8(value)
    if a is None:
        raise TypeError(f"not an image: {type(value).__name__}")
    path = base + ".png"
    try:
        from PIL import Image
        Image.fromarray(a).save(path, format="PNG")
    except ImportError:
        with open(path, "wb") as f:
            f.write(_png_bytes(a))
    return {"path": path, "w": int(a.shape[1]), "h": int(a.shape[0]), "thumb": _thumb_array(a, base)}


def _save_video(value: Any, base: str, fps: Optional[float]) -> Dict[str, Any]:
    if isinstance(value, (str, os.PathLike)):
        src = os.fspath(value)
        path = base + (os.path.splitext(src)[1].lower() or ".mp4")
        shutil.copyfile(src, path)
        frame = _video_frame(path)
    else:
        frames = _to_uint8(value, frames=True)
        if frames is None or not len(frames):
            raise TypeError(f"not a video or frames (T,H,W,C): {type(value).__name__}")
        written = _write_frames(frames, base, float(fps or 30))
        if not written:
            raise RuntimeError("no video writer: pip install imageio imageio-ffmpeg (or Pillow for a GIF)")
        path, frame = written, frames[len(frames) // 2]
    info: Dict[str, Any] = {"path": path}
    if frame is not None:
        info["h"], info["w"] = int(frame.shape[0]), int(frame.shape[1])
        try:
            info["thumb"] = _thumb_array(frame, base)
        except Exception:
            pass
    return info


def _thumb_ok(path: Any) -> bool:
    """A thumbnail path that may be embedded (thumbPathOk in src/derive.ts): relative, under
    .rnote/media/, no "..", an image type."""
    return (isinstance(path, str) and len(path) <= 500 and path.startswith(".rnote/media/") and "\\" not in path
            and not re.search(r"[\x00-\x1f]", path) and not any(p in ("..", ".", "") for p in path.split("/"))
            and os.path.splitext(path)[1].lower() in _THUMB_MIME)


def _thumb_picks(runs: List[Dict[str, Any]], evals: Iterable[Dict[str, Any]] = ()) -> List[str]:
    """Thumbnails to embed, most wanted first: evaluations' result pictures (newest first, per
    picture name its first EVAL_THUMB_PICKS samples, so versions compare on the same ones), then
    newest runs first, per name up to THUMB_PICKS evenly spaced over its steps. Same as thumbPicks
    in the plugin's src/derive.ts."""
    def key(r: Dict[str, Any]) -> Any:
        s, i = r.get("startedAt"), r.get("id")
        return (s if isinstance(s, str) else "", i if isinstance(i, str) else "")

    out: List[str] = []
    for e in sorted(evals, key=key, reverse=True):
        media = e.get("media")
        if not isinstance(media, list):
            continue
        entries = [m for m in media if isinstance(m, dict) and isinstance(m.get("name"), str)]
        names: List[str] = []
        for m in entries:
            if m["name"] not in names:
                names.append(m["name"])
        for n in names:
            cand = sorted((m for m in entries if m["name"] == n and _thumb_ok(m.get("thumb"))), key=lambda m: m.get("step") if isinstance(m.get("step"), int) else 0)
            out.extend(m["thumb"] for m in cand[:EVAL_THUMB_PICKS])
    for r in sorted(runs, key=key, reverse=True):
        media = r.get("media")
        if not isinstance(media, list):
            continue
        entries = [m for m in media if isinstance(m, dict) and isinstance(m.get("name"), str)]
        names: List[str] = []
        for m in entries:
            if m["name"] not in names:
                names.append(m["name"])
        for n in names:
            cand = [m["thumb"] for m in entries if m["name"] == n and _thumb_ok(m.get("thumb"))]
            k = len(cand)
            if k <= THUMB_PICKS:
                out.extend(cand)
            else:
                out.extend(cand[int(i * (k - 1) / (THUMB_PICKS - 1) + 0.5)] for i in range(THUMB_PICKS))
    return out


def _thumb_data(root: str, runs: List[Dict[str, Any]], evals: Iterable[Dict[str, Any]] = ()) -> Dict[str, str]:
    """Picked thumbnail path -> data URL, within THUMB_BUDGET. Only files inside .rnote/media/."""
    media = os.path.realpath(os.path.join(root, ".rnote", "media")) + os.sep
    out: Dict[str, str] = {}
    used = 0
    for p in _thumb_picks(runs, evals):
        if p in out:
            continue
        f = os.path.join(root, *p.split("/"))
        try:
            if not os.path.realpath(f).startswith(media) or not os.path.isfile(f) or os.path.getsize(f) > THUMB_FILE_MAX:
                continue
            with open(f, "rb") as fh:
                data = fh.read()
        except OSError:
            continue
        url = f"data:{_THUMB_MIME[os.path.splitext(p)[1].lower()]};base64,{base64.b64encode(data).decode('ascii')}"
        if used + len(url) > THUMB_BUDGET:
            continue
        used += len(url)
        out[p] = url
    return out


def _media_out(entry: Dict[str, Any], thumbs: Dict[str, str]) -> Dict[str, Any]:
    out = {k: v for k, v in entry.items() if k not in ("thumb", "thumbData")}
    t = entry.get("thumb")
    if isinstance(t, str) and t in thumbs:
        out["thumbData"] = thumbs[t]
    return out


# ---------------------------------------------------------------------------- runs


def _ignore_all(folder: str) -> None:
    """Keeps a folder out of git with a .gitignore of its own, whatever the project's says."""
    path = os.path.join(folder, ".gitignore")
    if not os.path.exists(path):
        with open(path, "w", encoding="utf-8") as f:
            f.write("*\n")


def _out_files(folder: str, most: int = 40) -> Dict[str, Any]:
    """What a run left in its folder: the biggest files with their sizes, and the total."""
    found: List[Dict[str, Any]] = []
    for base, _dirs_, names in os.walk(folder):
        for name in names:
            path = os.path.join(base, name)
            try:
                found.append({"name": os.path.relpath(path, folder).replace(os.sep, "/"), "size": os.path.getsize(path)})
            except OSError:
                pass
        if len(found) > 5000:
            break
    found.sort(key=lambda f: -f["size"])
    return {"outFiles": found[:most], "outCount": len(found), "outBytes": sum(f["size"] for f in found)}


class Run:
    """A training run: architecture + hyperparameters at start, metrics as they come."""

    def __init__(self, root: str, record: Dict[str, Any], flush_every: float = 2.0, dry: bool = False):
        self.root = root
        self.record = record
        # a trial run (rnote.py run --trial): measured as usual, written nowhere
        self.dry = dry
        self.path = os.path.join(_dirs(root)["runs"], f"{record['id']}.json")
        self._flush_every = flush_every
        self._last_flush = 0.0
        self._lock = threading.Lock()
        self._done = False
        self.flush(force=True)
        atexit.register(self._at_exit)
        self._prev_hook = sys.excepthook
        sys.excepthook = self._excepthook

    @property
    def id(self) -> str:
        return self.record["id"]

    @property
    def version(self) -> Optional[str]:
        return self.record.get("version")

    @property
    def out_dir(self) -> str:
        """This run's own folder for checkpoints and other big results, outputs/<version>/<run>/
        (made when first asked for, out of git), so no run overwrites another's:
        torch.save(model.state_dict(), f"{run.out_dir}/best.pt"). A trial's is outputs/trial/."""
        top = os.path.join(self.root, "outputs", "trial" if self.dry else str(self.version))
        path = top if self.dry else os.path.join(top, self.id)
        os.makedirs(path, exist_ok=True)
        if not self.record.get("out"):
            _ignore_all(top)
            self.record["out"] = os.path.relpath(path, self.root).replace(os.sep, "/")
            self.flush(force=True)
        return path

    def log(self, step: Optional[int] = None, **metrics: Any) -> None:
        """Append one metrics point, e.g. run.log(epoch=3, loss=0.41, val_acc=0.88)."""
        point: Dict[str, Any] = {"t": round(time.time(), 3)}
        if step is not None:
            point["step"] = int(step)
        for k, v in metrics.items():
            point[k] = _jsonable(v)
        with self._lock:
            series = self.record["metrics"]
            series.append(point)
            if len(series) > 5000:  # keep the file small: thin the older half
                half = len(series) // 2
                self.record["metrics"] = series[:half:2] + series[half:]
        self.flush()

    def note(self, text: str) -> None:
        self.record["notes"] = (self.record.get("notes", "") + "\n" + text).strip()
        self.flush(force=True)

    def log_image(self, name: str, image: Any, step: Optional[int] = None, caption: str = "") -> Optional[Dict[str, Any]]:
        """Keep an image, e.g. prediction samples: run.log_image("samples", grid, step=epoch).
        `image`: a numpy array (HxW, HxWxC; float 0..1 or uint8), a torch tensor (CxHxW; a batch
        becomes a grid), a PIL image, a matplotlib figure, or an image file's path."""
        return self._media("image", name, image, step, caption, None)

    def log_video(self, name: str, video: Any, step: Optional[int] = None, caption: str = "",
                  fps: Optional[float] = None) -> Optional[Dict[str, Any]]:
        """Keep a video, e.g. an RL rollout: run.log_video("rollout", "out/ep10.mp4", step=epoch).
        `video`: a video file's path (mp4, webm, gif) or frames (TxHxWxC array or TxCxHxW tensor;
        written as mp4 with imageio + imageio-ffmpeg, else as GIF with Pillow)."""
        return self._media("video", name, video, step, caption, fps)

    def _media(self, kind: str, name: str, value: Any, step: Optional[int], caption: str,
               fps: Optional[float]) -> Optional[Dict[str, Any]]:
        if self.dry:
            # not kept, but the log check sees that the code logs it
            tried = self.record.setdefault("mediaTried", [])
            if str(name) not in tried and len(tried) < 50:
                tried.append(str(name))
            return None
        name = str(name)
        try:
            with self._lock:
                media = self.record.setdefault("media", [])
                if step is None:
                    step = sum(1 for m in media if isinstance(m, dict) and m.get("name") == name)
            step = int(step)
            base = os.path.join(_media_dir(self.root, self.id, name), str(step))
            info = _save_image(value, base) if kind == "image" else _save_video(value, base, fps)
        except Exception as exc:
            print(f"rnote: {kind} {name!r} not recorded ({exc})", file=sys.stderr)
            return None

        def rel(path: str) -> str:
            return os.path.relpath(path, self.root).replace(os.sep, "/")

        entry: Dict[str, Any] = {"name": name, "step": step, "kind": kind, "path": rel(info["path"])}
        if caption:
            entry["caption"] = str(caption)[:500]
        if info.get("w") and info.get("h"):
            entry["w"], entry["h"] = int(info["w"]), int(info["h"])
        if info.get("thumb"):
            entry["thumb"] = rel(info["thumb"])
        entry["at"] = _now()
        with self._lock:
            media = self.record.setdefault("media", [])
            media[:] = [m for m in media if not (isinstance(m, dict) and m.get("name") == name and m.get("step") == step)]
            media.append(entry)
        self.flush()
        return entry

    def evaluate(self, name: str = "test", checkpoint: Optional[str] = None) -> "Evaluation":
        """An evaluation of this run's trained model (the test set at the end of training):
        ev = run.evaluate("test"); ev.log(acc=0.91); ev.log_image("pred", img, sample=3); ev.finish()."""
        return evaluate(checkpoint=checkpoint, run=self, name=name, root=self.root)

    def finish(self, status: str = "finished", **final: Any) -> None:
        """Mark the run done; keyword arguments become its final/summary metrics."""
        if final:
            self.record["final"] = {**self.record.get("final", {}), **_jsonable(final)}
        self.record["status"] = status
        self.record["endedAt"] = _now()
        if self.record.get("out") and not self.dry:
            self.record.update(_out_files(os.path.join(self.root, self.record["out"])))
        self._done = True
        self.flush(force=True)

    def __enter__(self) -> "Run":
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        if not self._done:
            if exc_type is None:
                self.finish()
            else:
                self.record["error"] = f"{exc_type.__name__}: {exc}"[:2000]
                self.finish(status="failed")

    def flush(self, force: bool = False) -> None:
        if self.dry:
            self._probe(force)
            return
        now = time.time()
        if not force and now - self._last_flush < self._flush_every:
            return
        with self._lock:
            self._last_flush = now
            self.record["updatedAt"] = _now()
            try:
                _write_json(self.path, self.record)
            except Exception as exc:
                print(f"rnote: could not write {self.path}: {exc}", file=sys.stderr)
        _refresh_bundle(self.root, force=force)

    def _probe(self, force: bool) -> None:
        """A trial keeps no record, only what it logged (.rnote/trial.json) for the log check;
        when it ends the check is written into the research note."""
        now = time.time()
        if not force and now - self._last_flush < self._flush_every:
            return
        self._last_flush = now
        try:
            with self._lock:
                probe = trial_probe(self.record)
            _write_json(os.path.join(_dirs(self.root)["base"], TRIAL_FILE), probe)
            if self._done:
                store_log_check(self.root, log_check(self.root, probe))
        except Exception as exc:
            print(f"rnote: log check not written ({exc})", file=sys.stderr)

    def _excepthook(self, exc_type, exc, tb) -> None:
        if not self._done and not issubclass(exc_type, KeyboardInterrupt):
            self.record["error"] = f"{exc_type.__name__}: {exc}"[:2000]
            self.finish(status="failed")
        elif not self._done:
            self.finish(status="interrupted")
        self._prev_hook(exc_type, exc, tb)

    def _at_exit(self) -> None:
        if not self._done:
            self.finish(status="finished" if self.record["metrics"] else "unknown")


# ---------------------------------------------------------------------------- evaluations
#
# A trained model's evaluation (test-set metrics and result pictures), once training ended or at its
# end. One file per evaluation in .rnote/evals/, apart from the run's own record (which a running
# training keeps rewriting); the note's experiment tab shows them in a version's "Evaluation" tab:
# a table of the chosen metrics across versions and runs, and the result pictures side by side.
#
#     ev = rnote.evaluate(checkpoint="outputs/v006/<run>/best.pt", name="KITTI test")
#     ev.log(abs_rel=0.117, d1=0.86)                 # overall
#     ev.log(group="09", ate_m=15.9, t_rel_pct=7.7)  # per sequence / class: "09/ate_m"
#     ev.log_image("depth", pred, sample="000123")   # the same samples in every version
#     ev.finish()
#
# or, from a results file another script wrote: rnote.py eval --checkpoint ... --json results.json

EVAL_SCHEMA = "rnote.eval/1"
EVAL_THUMB_PICKS = 8       # thumbnails embedded per evaluation and picture name: its first samples
EVAL_METRICS_MAX = 400
_EVAL_SKIP = ("n", "epoch", "step", "count", "num_samples")


def _flat_numbers(value: Any, prefix: str = "", out: Optional[Dict[str, float]] = None) -> Dict[str, float]:
    """The numbers in a (nested) dict as "a/b/c" keys; lists, text and booleans are left out."""
    out = {} if out is None else out
    if not isinstance(value, dict):
        return out
    for k, v in value.items():
        if len(out) >= EVAL_METRICS_MAX:
            break
        key = f"{prefix}{k}"
        if isinstance(v, dict):
            _flat_numbers(v, key + "/", out)
            continue
        v = _jsonable(v)
        if isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and v not in (float("inf"), float("-inf")):
            if str(k) not in _EVAL_SKIP:
                out[key] = v
    return out


def _run_of_path(root: str, path: str) -> Optional[Dict[str, Any]]:
    """The run whose own folder (run.out_dir: outputs/<version>/<run>/) holds `path`."""
    try:
        rel = os.path.relpath(os.path.abspath(path), root).replace(os.sep, "/")
    except ValueError:
        return None
    if rel.startswith("../"):
        return None
    m = re.match(r"^outputs/(v\d+)/([^/]+)/", rel)
    for r in reversed(list_runs(root)):
        out = r.get("out")
        if (isinstance(out, str) and out and rel.startswith(out.rstrip("/") + "/")) or (m and r.get("id") == m.group(2)):
            return r
    return None


class Evaluation:
    """One evaluation of a trained model: metrics (ev.log) and result pictures (ev.log_image)."""

    def __init__(self, root: str, record: Dict[str, Any], dry: bool = False):
        self.root = root
        self.record = record
        # a trial (rnote.py run --trial): nothing is kept
        self.dry = dry
        self.path = os.path.join(root, ".rnote", "evals", f"{record['id']}.json")
        self._done = False
        self._lock = threading.Lock()
        self.flush()
        atexit.register(self._at_exit)

    @property
    def id(self) -> str:
        return self.record["id"]

    @property
    def version(self) -> Optional[str]:
        return self.record.get("version")

    def log(self, group: Optional[str] = None, **metrics: Any) -> None:
        """Metrics of this evaluation: ev.log(abs_rel=0.11, d1=0.86); per sequence or class with
        `group` ("09/ate_m"); a dict value becomes "key/sub" metrics."""
        prefix = f"{str(group).strip('/')}/" if group not in (None, "") else ""
        with self._lock:
            found = _flat_numbers(metrics, prefix)
            self.record["metrics"].update(found)
        self.flush()

    def note(self, text: str) -> None:
        self.record["notes"] = (self.record.get("notes", "") + "\n" + text).strip()[:4000]
        self.flush()

    def log_image(self, name: str, image: Any, sample: Any = None, caption: str = "") -> Optional[Dict[str, Any]]:
        """A result picture for qualitative comparison: ev.log_image("depth", pred, sample="000123").
        Log the same samples in every version so the note shows them side by side. `image` as in
        run.log_image (array, tensor, PIL image, matplotlib figure or an image file)."""
        if self.dry:
            return None
        name = str(name)
        try:
            with self._lock:
                media = self.record.setdefault("media", [])
                label = str(sample) if sample not in (None, "") else ""
                old = [m for m in media if m.get("name") == name and label and m.get("sample") == label]
                index = old[0]["step"] if old else sum(1 for m in media if m.get("name") == name)
            folder = _media_dir(self.root, self.record.get("run") or self.record.get("version") or "eval", f"eval-{self.id}-{name}")
            info = _save_image(image, os.path.join(folder, _media_slug(label) if label else str(index)))
        except Exception as exc:
            print(f"rnote: evaluation image {name!r} not recorded ({exc})", file=sys.stderr)
            return None

        def rel(path: str) -> str:
            return os.path.relpath(path, self.root).replace(os.sep, "/")

        entry: Dict[str, Any] = {"name": name, "step": int(index), "sample": label or str(index), "kind": "image", "path": rel(info["path"])}
        if caption:
            entry["caption"] = str(caption)[:500]
        if info.get("w") and info.get("h"):
            entry["w"], entry["h"] = int(info["w"]), int(info["h"])
        if info.get("thumb"):
            entry["thumb"] = rel(info["thumb"])
        entry["at"] = _now()
        with self._lock:
            media = self.record.setdefault("media", [])
            media[:] = [m for m in media if not (m.get("name") == name and m.get("step") == entry["step"])]
            media.append(entry)
        self.flush()
        return entry

    def finish(self, status: str = "finished", **metrics: Any) -> None:
        if metrics:
            self.record["metrics"].update(_flat_numbers(metrics))
        self.record["status"] = status
        self.record["endedAt"] = _now()
        self._done = True
        self.flush(force=True)

    def __enter__(self) -> "Evaluation":
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        if not self._done:
            if exc_type is None:
                self.finish()
            else:
                self.record["error"] = f"{exc_type.__name__}: {exc}"[:2000]
                self.finish(status="failed")

    def flush(self, force: bool = False) -> None:
        if self.dry:
            return
        with self._lock:
            self.record["updatedAt"] = _now()
            try:
                os.makedirs(os.path.dirname(self.path), exist_ok=True)
                _write_json(self.path, self.record)
            except Exception as exc:
                print(f"rnote: could not write {self.path}: {exc}", file=sys.stderr)
        _refresh_bundle(self.root, force=force, every=5.0)

    def _at_exit(self) -> None:
        if not self._done:
            self.finish(status="finished" if self.record.get("metrics") or self.record.get("media") else "unknown")


def evaluate(checkpoint: Optional[str] = None, run: Any = None, version: Optional[str] = None, name: str = "test",
             notes: str = "", root: Optional[str] = None) -> Evaluation:
    """Start recording an evaluation of a trained model and return it. Which training it belongs to:
    `run` (a Run or its id), else the run whose folder holds `checkpoint` (outputs/<version>/<run>/),
    else `version` / $RNOTE_VERSION (a model trained elsewhere or a method without training), else
    the newest version. Inside a trial nothing is kept."""
    root = root or find_root()
    _ensure(root)
    rec: Optional[Dict[str, Any]] = None
    if isinstance(run, Run):
        rec = run.record
    elif run:
        rec = next((r for r in list_runs(root) if r.get("id") == str(run)), None)
        if rec is None:
            raise SystemExit(_say(f"rnote: 학습 실행 {run}이(가) 없어요 (rnote.py runs로 확인).", f"rnote: no run {run} (see rnote.py runs)."))
    elif checkpoint:
        rec = _run_of_path(root, checkpoint)
    vid = (rec or {}).get("version") or version or os.environ.get("RNOTE_VERSION")
    if not vid and checkpoint:
        m = re.search(r"(?:^|/)outputs/(v\d+)/", os.path.abspath(checkpoint).replace(os.sep, "/"))
        vid = m.group(1) if m else None
    if not vid:
        latest = latest_version(root)
        if latest is None:
            raise SystemExit(_say("rnote: 버전이 없어요. 학습을 먼저 기록하세요.", "rnote: no versions yet; record a training first."))
        vid = latest["id"]
    vid = normalize_id(vid)
    stamp = _dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    record: Dict[str, Any] = {
        "schema": EVAL_SCHEMA,
        "id": f"{stamp}-{uuid.uuid4().hex[:6]}",
        "version": vid,
        "name": str(name or "test").strip()[:80] or "test",
        "status": "running",
        "startedAt": _now(),
        "command": " ".join(sys.argv)[:1000],
        "metrics": {},
        "media": [],
        "notes": str(notes or "")[:4000],
    }
    if rec and rec.get("id"):
        record["run"] = rec["id"]
    if checkpoint:
        try:
            ck = os.path.relpath(os.path.abspath(checkpoint), root).replace(os.sep, "/")
        except ValueError:
            ck = os.fspath(checkpoint)
        record["checkpoint"] = str(ck)[:500]
    who = _agent_caller()
    if who:
        record["by"] = who
    dry = _in_trial(root) or (isinstance(run, Run) and run.dry)
    if dry:
        print(_say("rnote: 시험 실행이라 평가 기록은 남기지 않아요.", "rnote: a trial run; no evaluation record is kept."), file=sys.stderr)
    return Evaluation(root, record, dry=dry)


def list_evals(root: Optional[str] = None, version: Optional[str] = None) -> List[Dict[str, Any]]:
    root = root or find_root()
    edir = os.path.join(root, ".rnote", "evals")
    if not os.path.isdir(edir):
        return []
    want = normalize_id(version) if version else None
    out = []
    for name in sorted(os.listdir(edir)):
        if not name.endswith(".json"):
            continue
        try:
            ev = _read_json(os.path.join(edir, name))
        except Exception:
            continue
        if isinstance(ev, dict) and isinstance(ev.get("id"), str) and (want is None or ev.get("version") == want):
            out.append(ev)
    return out


def _eval_metric_list(text: str) -> List[Dict[str, str]]:
    """"abs_rel:lower, d1:higher, ate_m" -> the evaluation metrics the note's table shows."""
    out: List[Dict[str, str]] = []
    for part in re.split(r"[,\n]", text or ""):
        part = part.strip()
        if not part:
            continue
        key, _, better = part.partition(":")
        key, better = key.strip(), better.strip().lower()
        if not re.match(r"^[\w./-]{1,80}$", key):
            raise SystemExit(_say(f"rnote: 지표 이름이 이상해요: {key!r}", f"rnote: bad metric name: {key!r}"))
        better = {"lower": "lower", "low": "lower", "min": "lower", "↓": "lower", "higher": "higher", "high": "higher", "max": "higher", "↑": "higher"}.get(better, "")
        if key not in [m["key"] for m in out]:
            out.append({"key": key, "better": better or ("higher" if _higher_is_better(key) and not _eval_lower(key) else "lower")})
    return out[:40]


def _eval_lower(key: str) -> bool:
    """Evaluation metrics where lower is better that the general guess misses."""
    return bool(re.search(r"(^|[_/])(abs|sq|t|r)_?rel(_|$)|(^|[_/])(ate|rpe|epe|nfe)(_|$)|drift|_deg$|latency|(^|[_/])time|mem(ory)?(_|$)|chamfer|_m$|(^|[_/])dist(ance)?(_|$)", key, re.I))


def cmd_eval(args: argparse.Namespace) -> None:
    """Lists evaluations, records one (from a results file, --metric or pictures), or sets the
    evaluation metrics the note's table shows."""
    root = os.path.abspath(args.root)
    if args.metrics is not None:
        chosen = _eval_metric_list(args.metrics)
        by = _agent_caller()

        def change(hub: Dict[str, Any]) -> bool:
            hub["evalMetrics"] = [{**m, **({"by": by} if by else {})} for m in chosen]
            return True

        if not _update_hub(root, change):
            raise SystemExit(_say("rnote: 연구노트 파일(.rnote/project.rnote)을 쓰지 못했어요.", "rnote: could not write the research note (.rnote/project.rnote)."))
        print(_say("평가 지표: ", "Evaluation metrics: ") + (", ".join(f"{m['key']} ({'↑' if m['better'] == 'higher' else '↓'})" for m in chosen) or _say("(지정 안 함: 기록된 지표 모두)", "(none: every metric recorded)")))
        if not (args.json or args.image or args.metric):
            return
    if args.json or args.image or args.metric:
        ev = evaluate(checkpoint=args.checkpoint, run=args.run, version=args.version, name=args.name, notes=args.note or "", root=root)
        if args.json:
            with open(args.json, encoding="utf-8") as f:
                data = json.load(f)
            ev.log(**(data if isinstance(data, dict) else {}))
        for item in args.metric or []:
            k, _, v = item.partition("=")
            try:
                ev.log(**{k.strip(): float(v)})
            except ValueError:
                raise SystemExit(_say(f"rnote: --metric는 이름=숫자예요: {item!r}", f"rnote: --metric takes name=number: {item!r}"))
        for item in args.image or []:
            name, _, path = item.partition("=")
            path = path or name
            name = name if "=" in item else "result"
            files = sorted(os.path.join(path, f) for f in os.listdir(path) if os.path.splitext(f)[1].lower() in _THUMB_MIME) if os.path.isdir(path) else [path]
            for f in files[:60]:
                ev.log_image(name, f, sample=os.path.splitext(os.path.basename(f))[0])
        ev.finish()
        print(_say(f"평가 {ev.id} 기록 ({ev.version}{', 실행 ' + ev.record['run'] if ev.record.get('run') else ''}): 지표 {len(ev.record['metrics'])}개, 그림 {len(ev.record['media'])}개",
                   f"evaluation {ev.id} recorded ({ev.version}{', run ' + ev.record['run'] if ev.record.get('run') else ''}): {len(ev.record['metrics'])} metrics, {len(ev.record['media'])} pictures"))
        return
    hub = _read_hub(root) or {}
    chosen = [m for m in (hub.get("evalMetrics") or []) if isinstance(m, dict) and m.get("key")]
    print(_say("평가 지표: ", "Evaluation metrics: ") + (", ".join(f"{m['key']} ({'↑' if m.get('better') == 'higher' else '↓'})" for m in chosen) or _say("(지정 안 함: rnote.py eval --metrics \"abs_rel:lower,d1:higher\")", "(none chosen: rnote.py eval --metrics \"abs_rel:lower,d1:higher\")")))
    evs = list_evals(root, args.version)
    if not evs:
        print(_say("평가 기록이 없어요. 학습이 끝난 모델을 rnote.evaluate(...)로 평가하거나 rnote.py eval --json 으로 결과 파일을 넣으세요.",
                   "No evaluations yet. Evaluate a trained model with rnote.evaluate(...), or bring a results file in with rnote.py eval --json."))
        return
    keys = [m["key"] for m in chosen]
    for ev in evs:
        metrics = ev.get("metrics") or {}
        shown = {k: v for k, v in metrics.items() if not keys or any(k == c or k.split("/")[-1] == c or k.split("/")[-1].endswith("_" + c) for c in keys)}
        line = ", ".join(f"{k}={_fmt_num(v)}" for k, v in list(shown.items())[:12])
        more = f" (+{len(shown) - 12})" if len(shown) > 12 else ""
        print(f"{ev.get('version')} {ev.get('name')} {ev.get('id')}{' run ' + ev['run'] if ev.get('run') else ''}: {line}{more}"
              + (_say(f" · 그림 {len(ev.get('media') or [])}개", f" · {len(ev.get('media') or [])} pictures") if ev.get("media") else ""))


def _fmt_num(v: Any) -> str:
    if isinstance(v, float):
        return f"{v:.4g}"
    return str(v)


# ---------------------------------------------------------------------------- a version's code
#
# The code each version trained with is in git (snapshot_code). `code` reads it back without
# touching the working files: into the research note (project.rnote "codeView", one at a time, for
# a PC that can't read this disk), or as a folder under .rnote/code/ (`--export`).

CODE_FILES = 300
CODE_FILE_MAX = 100 * 1024
CODE_TOTAL_MAX = 250 * 1024
_SECRET_FILE = re.compile(r"(^|/)(\.env(\..*)?|.*\.(pem|key|p12|pfx)|id_(rsa|ed25519|ecdsa)|credentials.*|secrets?\..*)$", re.I)


def _blobs(root: str, shas: List[str]) -> Dict[str, bytes]:
    """The contents of git blobs, in one go."""
    if not shas:
        return {}
    try:
        out = subprocess.run(["git", "cat-file", "--batch"], cwd=root, input="".join(s + "\n" for s in shas).encode(),
                             capture_output=True, timeout=60).stdout
    except Exception:
        return {}
    found: Dict[str, bytes] = {}
    i = 0
    while i < len(out):
        end = out.index(b"\n", i)
        head = out[i:end].split(b" ")
        i = end + 1
        if len(head) < 3:
            continue  # "<sha> missing"
        size = int(head[2])
        found[head[0].decode()] = out[i:i + size]
        i += size + 1
    return found


def _tree_files(root: str, tree: str) -> Dict[str, Dict[str, Any]]:
    """This note's files in a snapshot: path -> blob and size. Other notes' folders and .rnote/
    are left out, as everywhere else."""
    out = _git(root, "ls-tree", "-r", "-z", "-l", tree)
    if out is None:
        raise SystemExit(_say("그 버전의 코드를 git에서 읽지 못했어요.", "Could not read that version's code from git."))
    others = [".rnote/"] + [n["dir"] + "/" for n in read_notes(root)]
    files: Dict[str, Dict[str, Any]] = {}
    for line in out.split("\0"):
        head, _, path = line.partition("\t")
        parts = head.split()
        if len(parts) != 4 or parts[1] != "blob" or any(path.startswith(o) for o in others):
            continue
        files[path] = {"sha": parts[2], "size": int(parts[3]), "link": parts[0] == "120000"}
    return files


def _code_of(root: str, vid: str) -> Optional[str]:
    """The tree of a version's code: its snapshot, or for an open draft the files as they are now."""
    rec = get_version(vid, root)
    if not is_locked(rec) and rec.get("status") != "abandoned":
        return (_code_tree(root) or {}).get("tree")
    commit = (rec.get("snapshot") or {}).get("commit")
    return commit if commit and _git(root, "cat-file", "-e", f"{commit}^{{commit}}") is not None else None


def _no_code(vid: str) -> SystemExit:
    return SystemExit(_say(f"{vid}에는 저장된 코드가 없어요(코드를 저장하기 전에 학습했거나 git이 없었어요).",
                           f"{vid} has no code kept (it trained before code was kept, or without git)."))


def code_view(root: str, vid: str, base: Optional[str] = None) -> Dict[str, Any]:
    """A version's files with their text, and what changed in each since `base` (default: the
    version it came from; '' for no comparison). Changed files come first when it must be cut."""
    rec = get_version(vid, root)
    vid = rec["id"]
    tree = _code_of(root, vid)
    if not tree:
        raise _no_code(vid)
    if base is None:
        base = rec.get("parent") or ""
        if base and not _code_of(root, base):
            base = ""
    elif base:
        base = get_version(base, root)["id"]
    before_tree = _code_of(root, base) if base else None
    if base and not before_tree:
        raise _no_code(base)
    now = _tree_files(root, tree)
    before = _tree_files(root, before_tree) if before_tree else {}
    files: List[Dict[str, Any]] = []
    for path in sorted(set(now) | set(before)):
        a, b = before.get(path), now.get(path)
        status = "same" if not before_tree or (a and b and a["sha"] == b["sha"]) else "added" if not a else "removed" if not b else "changed"
        files.append({"path": path, "status": status, "size": (b or a or {})["size"]})
    order = sorted(files, key=lambda f: (f["status"] == "same", f["path"]))
    want = [f for f in order if f["size"] <= CODE_FILE_MAX and not _SECRET_FILE.search(f["path"])]
    texts = _blobs(root, [(now.get(f["path"]) or before[f["path"]])["sha"] for f in want[:CODE_FILES]])
    room = CODE_TOTAL_MAX
    for f in order[:CODE_FILES]:
        path = f["path"]
        if _SECRET_FILE.search(path):
            f["why"] = "secret"
            continue
        if f["size"] > CODE_FILE_MAX:
            f["why"] = "big"
            continue
        raw = texts.get((now.get(path) or before[path])["sha"])
        if raw is None or b"\0" in raw[:8000]:
            f["why"] = "binary"
            continue
        text = raw.decode("utf-8", "replace")
        patch = ""
        if f["status"] == "changed":
            full = _git_env(root, {}, "diff", "--no-color", "--no-ext-diff", "-U3", before[path]["sha"], now[path]["sha"]) or ""
            at = full.find("@@")
            patch = full[at:] if at >= 0 else ""
        cost = len(text.encode("utf-8")) + len(patch.encode("utf-8"))
        if cost > room:
            f["why"] = "cut"
            continue
        room -= cost
        f["text"] = text
        if patch:
            f["patch"] = patch
    kept = {f["path"] for f in order[:CODE_FILES]}
    view: Dict[str, Any] = {"version": vid, "base": base or "", "at": _now(), "files": [f for f in files if f["path"] in kept]}
    if not is_locked(rec) and rec.get("status") != "abandoned":
        view["draft"] = True
    if len(files) > len(kept):
        view["more"] = len(files) - len(kept)
    return view


def export_code(root: str, vid: str) -> str:
    """A version's code as a folder, .rnote/code/<version>/ (out of git); the working files stay."""
    vid = get_version(vid, root)["id"]
    tree = _code_of(root, vid)
    if not tree:
        raise _no_code(vid)
    top = os.path.join(_dirs(root)["base"], "code")
    dest = os.path.join(top, vid)
    os.makedirs(dest, exist_ok=True)
    _ignore_all(top)
    files = {p: f for p, f in _tree_files(root, tree).items() if not f["link"]}
    blobs = _blobs(root, [f["sha"] for f in files.values()])
    real = os.path.realpath(dest) + os.sep
    for path, f in files.items():
        target = os.path.join(dest, *path.split("/"))
        if f["sha"] not in blobs or not os.path.realpath(target).startswith(real):
            continue
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with open(target, "wb") as out:
            out.write(blobs[f["sha"]])
    return os.path.relpath(dest, root).replace(os.sep, "/")


def cmd_code(args: argparse.Namespace) -> None:
    """Shows a version's code (or what changed), puts it into the research note, or exports it."""
    root = os.path.abspath(args.root)
    vid = normalize_id(args.id) if args.id else (latest_version(root) or {}).get("id")
    if not vid:
        raise SystemExit(_say("아직 버전이 없어요.", "No versions yet."))
    if args.export:
        where = export_code(root, vid)
        print(_say(f"{vid}의 코드를 {where}/ 에 꺼냈어요. 작업 중인 코드는 그대로예요.", f"{vid}'s code is in {where}/. The working files are as they were."))
        return
    view = code_view(root, vid, None if args.base is None else normalize_id(args.base) if args.base not in ("", "none") else "")
    if args.note:
        def change(hub: Dict[str, Any]) -> bool:
            hub["codeView"] = view
            return True

        _update_hub(root, change)
        print(vid)
        return
    if args.file:
        f = next((x for x in view["files"] if x["path"] == args.file), None)
        if not f or "text" not in f:
            raise SystemExit(_say(f"{vid}에 {args.file}이(가) 없거나 보여 줄 수 없는 파일이에요.", f"{vid} has no {args.file}, or it can't be shown."))
        print(f["text"], end="")
        return
    print(f"{vid}" + (f" ({_say('비교', 'against')} {view['base']})" if view["base"] else ""))
    mark = {"same": " ", "added": "A", "removed": "D", "changed": "M"}
    for f in view["files"]:
        print(f"  {mark[f['status']]} {f['path']}")
    for f in view["files"]:
        if f.get("patch"):
            print(f"\n--- {f['path']}\n{f['patch']}")


# ---------------------------------------------------------------------------- log check
#
# Research code is kept short, but never by leaving out what the analysis needs. A trial run
# (run --trial) keeps no record; it leaves what it logged in .rnote/trial.json, and the check below
# says whether the training code logs what every run must (loss, the main validation metric,
# learning rate, seed) and what each hypothesis of the open draft is judged by. The result goes
# into the research note (logCheck), shown over the start form.

TRIAL_FILE = "trial.json"
_VAL_RE = re.compile(r"(^|[_/.])(val|valid|validation|eval|test|dev)([_/.]|$)", re.I)
_LR_RE = re.compile(r"(^|[_/.])(lr|learning_rate)$", re.I)
_SEED_RE = re.compile(r"(^|[._])seed$", re.I)
_DATA_RE = re.compile(r"(^|[._])(size|n_train|train_size|num_train|dataset_size|train_samples|n_samples|num_samples)$", re.I)


def trial_probe(record: Dict[str, Any]) -> Dict[str, Any]:
    """What a run logged, in short: each metric's name and how many points it has, the final
    values' names, the hyperparameters, the pictures and videos it logged."""
    counts: Dict[str, int] = {}
    for point in record.get("metrics") or []:
        if isinstance(point, dict):
            for k in point:
                if k not in ("t", "step"):
                    counts[k] = counts.get(k, 0) + 1
    media = record.get("mediaTried") or sorted({str(m.get("name")) for m in record.get("media") or [] if isinstance(m, dict)})
    return {"schema": "rnote.trial/1", "at": _now(), "run": record.get("id"), "version": record.get("version"),
            "status": record.get("status"), "command": record.get("command", ""), "job": record.get("job"),
            "metrics": counts, "final": sorted((record.get("final") or {}).keys()),
            "hparams": record.get("hparams") or {}, "media": list(media)[:50], "out": record.get("out") or "", "error": record.get("error")}


def log_check(root: str, probe: Dict[str, Any], version: Optional[str] = None) -> Dict[str, Any]:
    """Whether a run logged what the analysis needs. Each item: key, ok, must (required or
    advised), name (the metric looked for) and found (what was there)."""
    counts: Dict[str, int] = probe.get("metrics") or {}
    names = set(counts) | set(probe.get("final") or [])
    hp: Dict[str, Any] = probe.get("hparams") or {}
    hub = _read_hub(root) or {}
    main = str((_analysis_of(hub) or {}).get("metric") or "").strip()
    items: List[Dict[str, Any]] = []

    def add(key: str, ok: bool, must: bool, name: str = "", found: str = "") -> None:
        items.append({"key": key, "ok": bool(ok), "must": must, **({"name": name} if name else {}), **({"found": found[:200]} if found else {})})

    losses = [n for n in counts if "loss" in n.lower() and not _VAL_RE.search(n)]
    add("loss", any(counts[n] >= 2 for n in losses), True, found=", ".join(losses[:4]))
    vals = [n for n in names if _VAL_RE.search(n)]
    if main:
        add("val", main in names, True, name=main, found=", ".join(sorted(vals)[:4]))
    else:
        add("val", bool(vals), True, found=", ".join(sorted(vals)[:4]))
    lr_logged = [n for n in counts if _LR_RE.search(n)]
    lr_hp = [k for k in hp if _LR_RE.search(k)]
    scheduled = any("scheduler" in k.lower() for k in hp)
    add("lr", bool(lr_logged) or (bool(lr_hp) and not scheduled), True, found=", ".join((lr_logged or lr_hp)[:2]))
    seeds = [k for k in hp if _SEED_RE.search(k)]
    add("seed", bool(seeds), True, found=", ".join(f"{k}={hp[k]}" for k in seeds[:2]))
    data = [k for k in list(hp) + list(names) if _DATA_RE.search(k)]
    add("data", bool(data), False, found=", ".join(data[:3]))
    add("final", bool(probe.get("final")), False, found=", ".join((probe.get("final") or [])[:4]))
    add("media", bool(probe.get("media")), False, found=", ".join((probe.get("media") or [])[:4]))
    add("out", bool(probe.get("out")), False, found=str(probe.get("out") or ""))
    vid = version or (probe.get("version") or "") or ((open_draft(root) or {}).get("id") or "")
    for hy in _hypotheses(hub, vid):
        for m in hy.get("measure") or []:
            add("hyp", m in names, True, name=f"{hy['id']}:{m}")
    return {"at": _now(), "version": vid, "source": "run" if probe.get("version") else "trial", "run": probe.get("run") or "",
            "ok": all(i["ok"] for i in items if i["must"]), "items": items}


def store_log_check(root: str, check: Dict[str, Any]) -> bool:
    return _update_hub(root, lambda hub: hub.update(logCheck=check) or True)


_CHECK_LABEL = {
    "loss": ("학습 손실 (N step마다)", "training loss (every N steps)"),
    "val": ("검증 지표 (평가마다)", "validation metric (every evaluation)"),
    "lr": ("학습률 (스케줄러가 있으면 step마다)", "learning rate (every step with a scheduler)"),
    "seed": ("seed (hparams)", "seed (hparams)"),
    "data": ("데이터 크기 (권장)", "data size (advised)"),
    "final": ("최고·최종 값 run.finish(...) (권장)", "best and final values run.finish(...) (advised)"),
    "media": ("예측 샘플 그림·영상 (권장)", "prediction samples, pictures or videos (advised)"),
    "out": ("체크포인트를 실행별 폴더 run.out_dir에 (권장)", "checkpoints in the run's own folder run.out_dir (advised)"),
    "hyp": ("가설 진단", "hypothesis diagnostic"),
}


def log_check_text(check: Dict[str, Any]) -> str:
    src = (_say("실행 ", "run ") + str(check.get("run"))) if check.get("source") == "run" else _say("시험 실행", "the trial run")
    lines = [_say(f"기록 점검 ({src}, {check.get('version') or '버전 없음'}): ", f"Log check ({src}, {check.get('version') or 'no version'}): ")
             + (_say("필수 항목 모두 있음", "every required item is there") if check.get("ok") else _say("빠진 필수 항목이 있어요", "required items are missing"))]
    for i in check.get("items") or []:
        ko, en = _CHECK_LABEL.get(i["key"], (i["key"], i["key"]))
        label = _say(ko, en) + (f" {i['name']}" if i.get("name") else "")
        lines.append(f"  {'✓' if i['ok'] else ('✗' if i['must'] else '·')} {label}" + (f"  [{i['found']}]" if i.get("found") else ""))
    if not check.get("ok"):
        lines.append(_say("빠진 것을 학습 코드에 run.log(...) / hparams로 넣고 run --trial로 다시 확인한 뒤 prepare 하세요.",
                          "Add what is missing to the training code (run.log(...) / hparams), check again with run --trial, then prepare."))
    return "\n".join(lines)


def cmd_logcheck(args: argparse.Namespace) -> None:
    """Checks what the last trial run (or a recorded run) logged, and writes the result into the note."""
    root = os.path.abspath(args.root)
    if args.run:
        run = next((r for r in list_runs(root) if r.get("id") == args.run), None)
        if not run:
            raise SystemExit(_say(f"실행 {args.run}이(가) 없어요.", f"No run {args.run}."))
        probe = trial_probe(run)
    else:
        try:
            probe = _read_json(os.path.join(_dirs(root)["base"], TRIAL_FILE))
        except Exception:
            raise SystemExit(_say("시험 실행 기록이 없어요. 먼저 python .rnote/rnote.py run --trial -- <학습 명령> 으로 짧게 돌려 주세요(평가가 한 번은 돌게).",
                                  "No trial run yet. First run python .rnote/rnote.py run --trial -- <training command> briefly (long enough for one evaluation)."))
    check = log_check(root, probe, args.version)
    store_log_check(root, check)
    print(log_check_text(check))


# ---------------------------------------------------------------------------- hypotheses
#
# Each version carries the hypotheses it tests (project.rnote "hypotheses", by version): competing
# explanations, what each predicts, the logged measure that tells them apart, and once the runs are
# in, a verdict. The experiment tab proposes them before the code changes; the analysis tab judges.

HYP_VERDICTS = ("supported", "refuted", "inconclusive")
_HYP_ID_RE = re.compile(r"^H\d{1,2}$")


def _hypotheses(hub: Dict[str, Any], vid: str) -> List[Dict[str, Any]]:
    all_ = hub.get("hypotheses") if isinstance(hub.get("hypotheses"), dict) else {}
    return [h for h in (all_.get(vid) or []) if isinstance(h, dict) and _HYP_ID_RE.match(str(h.get("id") or ""))]


def _clean_hyp(h: Dict[str, Any]) -> Dict[str, Any]:
    measure = h.get("measure") or []
    if isinstance(measure, str):
        measure = [m.strip() for m in measure.split(",")]
    out = {"id": str(h["id"]), "text": str(h.get("text") or "").strip()[:500], "predict": str(h.get("predict") or "").strip()[:1000],
           "measure": [str(m).strip()[:80] for m in measure if str(m).strip()][:8]}
    for k in ("verdict", "note", "by", "at"):
        if h.get(k):
            out[k] = str(h[k])[:2000]
    return out


def edit_hypotheses(root: str, version: Optional[str], add: Optional[List[str]] = None, hyp: Optional[str] = None,
                    verdict: Optional[str] = None, note: Optional[str] = None, remove: Optional[str] = None) -> List[Dict[str, Any]]:
    """Adds or changes a version's hypotheses (`add`: JSON objects, merged by id; a new one without
    an id gets the next H<n>), judges one (`hyp` with `verdict`/`note`) or removes one."""
    if not os.path.exists(_hub_path(root)):
        raise SystemExit(_say("연구노트(.rnote/project.rnote)가 없어요. 연구노트를 먼저 열어 주세요.",
                              "There is no research note (.rnote/project.rnote) here; open the research note first."))
    known = {v["id"] for v in list_versions(root)}
    vid = normalize_id(version) if version else ((open_draft(root) or {}).get("id") or (max(known) if known else ""))
    if vid not in known:
        raise SystemExit(_say(f"버전 {vid or '(없음)'}이(가) 없어요.", f"There is no version {vid or '(none)'}."))
    if verdict is not None and verdict not in HYP_VERDICTS and verdict != "":
        raise SystemExit(_say(f"가설 판정은 {', '.join(HYP_VERDICTS)} 중 하나예요(지우려면 \"\").", f"A hypothesis verdict is one of {', '.join(HYP_VERDICTS)} (\"\" clears it)."))
    items = []
    for raw in add or []:
        try:
            obj = json.loads(raw)
        except Exception:
            raise SystemExit(_say(f"가설은 JSON 객체로 적어요: {raw[:80]}", f"Give a hypothesis as a JSON object: {raw[:80]}"))
        if not isinstance(obj, dict) or not str(obj.get("text") or "").strip() and not obj.get("id"):
            raise SystemExit(_say('가설에는 "text"가 필요해요.', 'A hypothesis needs "text".'))
        items.append(obj)
    by = _agent_caller()
    result: List[Dict[str, Any]] = []

    def change(hub: Dict[str, Any]) -> bool:
        all_ = dict(hub.get("hypotheses") or {}) if isinstance(hub.get("hypotheses"), dict) else {}
        cur = _hypotheses(hub, vid)
        before = json.dumps(cur, sort_keys=True)
        for obj in items:
            hid = str(obj.get("id") or "")
            if not _HYP_ID_RE.match(hid):
                taken = {int(h["id"][1:]) for h in cur}
                hid = f"H{next(n for n in range(1, 100) if n not in taken)}"
            old = next((h for h in cur if h["id"] == hid), None)
            merged = _clean_hyp({**(old or {}), **{k: v for k, v in obj.items() if k in ("text", "predict", "measure")}, "id": hid})
            if not merged["text"]:
                continue
            if old:
                cur[cur.index(old)] = merged
            elif len(cur) < 12:
                cur.append(merged)
        if hyp:
            h = next((x for x in cur if x["id"] == hyp), None)
            if not h:
                raise SystemExit(_say(f"{vid}에 가설 {hyp}이(가) 없어요.", f"{vid} has no hypothesis {hyp}."))
            if verdict is not None:
                h.pop("verdict", None) if not verdict else h.__setitem__("verdict", verdict)
            if note is not None:
                h.pop("note", None) if not note.strip() else h.__setitem__("note", note.strip()[:2000])
            h.pop("by", None)
            if by and (h.get("verdict") or h.get("note")):
                h["by"] = by
            h["at"] = _now()
        if remove:
            cur[:] = [x for x in cur if x["id"] != remove]
        result[:] = cur
        if json.dumps(cur, sort_keys=True) == before:
            return False
        if cur:
            all_[vid] = cur
        else:
            all_.pop(vid, None)
        if all_:
            hub["hypotheses"] = all_
        else:
            hub.pop("hypotheses", None)
        return True

    _update_hub(root, change)
    if not result:
        result[:] = _hypotheses(_read_hub(root) or {}, vid)
    return result


_HYP_NAME = {"supported": ("지지", "supported"), "refuted": ("반박", "refuted"), "inconclusive": ("판단 보류", "inconclusive")}


def hypotheses_text(root: str, version: Optional[str]) -> str:
    hub = _read_hub(root) or {}
    known = [v["id"] for v in list_versions(root)]
    vid = normalize_id(version) if version else ((open_draft(root) or {}).get("id") or (known[-1] if known else ""))
    hs = _hypotheses(hub, vid)
    if not hs:
        return _say(f"{vid or '버전'}에 적힌 가설이 없어요. 추가: python .rnote/rnote.py hypo {vid} --add '{{\"text\": \"...\", \"predict\": \"...\", \"measure\": [\"지표\"]}}'",
                    f"{vid or 'The version'} has no hypotheses. Add: python .rnote/rnote.py hypo {vid} --add '{{\"text\": \"...\", \"predict\": \"...\", \"measure\": [\"metric\"]}}'")
    lines = [_say(f"{vid}의 가설", f"Hypotheses of {vid}")]
    for h in hs:
        v = h.get("verdict")
        mark = _say(*_HYP_NAME[v]) + (f" ({h['by']})" if h.get("by") else _say(" (연구자)", " (researcher)")) if v in _HYP_NAME else _say("판정 전", "not judged")
        lines.append(f"{h['id']} [{mark}] {h['text']}")
        if h.get("predict"):
            lines.append(_say("    예측: ", "    predicts: ") + h["predict"])
        if h.get("measure"):
            lines.append(_say("    측정: ", "    measured by: ") + ", ".join(h["measure"]))
        if h.get("note"):
            lines.append(_say("    근거: ", "    evidence: ") + h["note"])
    return "\n".join(lines)


def cmd_hypo(args: argparse.Namespace) -> None:
    """A version's hypotheses: list, add or change (--add JSON), judge (H<n> --verdict/--note), remove."""
    root = os.path.abspath(args.root)
    version, hyp = args.version, args.hyp
    if version and _HYP_ID_RE.match(version) and not hyp:
        version, hyp = None, version
    remove = args.remove
    if remove == "@":
        if not hyp:
            raise SystemExit(_say("지울 가설을 적어요: hypo <버전> H<n> --remove", "Name the hypothesis to remove: hypo <version> H<n> --remove"))
        remove, hyp = hyp, None
    if remove and not _HYP_ID_RE.match(remove):
        raise SystemExit(_say(f"가설 id는 H1, H2 … 예요: {remove}", f"A hypothesis id is H1, H2 …: {remove}"))
    if args.add or hyp or remove:
        edit_hypotheses(root, version, add=args.add, hyp=hyp, verdict=args.verdict, note=args.note, remove=remove)
    print(hypotheses_text(root, version))


# ---------------------------------------------------------------------------- figures and tables
#
# Results for the paper, made from the records rather than drawn by hand each time: learning
# curves, a comparison of the versions' results, prediction samples (figures, with matplotlib),
# and the results and hyperparameter tables (LaTeX, no extra package). Each goes into the paper
# folder (figures/auto/, tables/auto/) and into the note's "artifacts" with what it was made from,
# so the note can say when a new run makes it out of date, show it, and put it in a section.

ARTIFACT_KINDS = {"curves": "figure", "compare": "figure", "samples": "figure", "results": "table", "hparams": "table"}
ARTIFACT_ID_RE = re.compile(r"^[ft]-[0-9a-f]{6}$")
ARTIFACTS_MAX = 40
_ART_METRIC_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_./:-]{0,79}$")
_ART_NAME_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.-]{0,79}$")
# Okabe–Ito: tells colours apart for colour-blind readers and in print
_ART_COLORS = ["#0072B2", "#E69F00", "#009E73", "#D55E00", "#CC79A7", "#56B4E9", "#F0E442", "#000000"]
_ART_THUMB_MAX = 120_000  # base64 characters of the preview kept in the note


def _artifacts(hub: Dict[str, Any]) -> List[Dict[str, Any]]:
    a = hub.get("artifacts")
    return [x for x in a if isinstance(x, dict) and ARTIFACT_ID_RE.match(str(x.get("id") or ""))] if isinstance(a, list) else []


def _finished(runs: List[Dict[str, Any]], vid: str) -> List[Dict[str, Any]]:
    return [r for r in runs if r.get("version") == vid and r.get("status") == "finished"]


_ART_AXES = ("step", "epoch", "iter", "iteration", "global_step")


def _series(run: Dict[str, Any], metric: str) -> List[tuple]:
    """(x, value) of one metric in a run: x is the point's step, else its epoch, else its index."""
    out = []
    for i, p in enumerate(run.get("metrics") or []):
        if isinstance(p, dict) and _num(p.get(metric)) is not None:
            x = p.get("step") if isinstance(p.get("step"), int) else p.get("epoch") if _num(p.get("epoch")) is not None else i
            out.append((x, float(p[metric])))
    return out


def _x_label(runs: List[Dict[str, Any]]) -> str:
    pts = [p for r in runs for p in (r.get("metrics") or [])[:5] if isinstance(p, dict)]
    return "step" if any(isinstance(p.get("step"), int) for p in pts) else "epoch" if any(_num(p.get("epoch")) is not None for p in pts) else "point"


def _run_value(run: Dict[str, Any], metric: str) -> Optional[float]:
    """A run's result for a metric: its final value, else the series' last."""
    v = _num((run.get("final") or {}).get(metric))
    if v is not None:
        return v
    s = _series(run, metric)
    return s[-1][1] if s else None


def _values_of(v: Dict[str, Any], runs: List[Dict[str, Any]], metric: str) -> Dict[str, Any]:
    """A version's result: mean, std and n over its finished runs (one run per seed), else the
    version's own recorded metric."""
    vals = [x for x in (_run_value(r, metric) for r in _finished(runs, v["id"])) if x is not None]
    if vals:
        mean = sum(vals) / len(vals)
        std = (sum((x - mean) ** 2 for x in vals) / (len(vals) - 1)) ** 0.5 if len(vals) > 1 else None
        return {"mean": mean, "std": std, "n": len(vals)}
    mv = _metric_of(v.get("metrics") or {}, metric)
    return {"mean": mv["value"], "std": mv.get("std"), "n": 0} if mv else {}


def _art_versions(root: str, want: List[str]) -> List[Dict[str, Any]]:
    versions = list_versions(root)
    if not want:
        return [v for v in versions if v.get("status") != "draft"][-8:]
    by = {v["id"]: v for v in versions}
    out = []
    for x in want:
        vid = normalize_id(x)
        if vid not in by:
            raise SystemExit(_say(f"버전 {vid}이(가) 없어요.", f"There is no version {vid}."))
        if by[vid] not in out:
            out.append(by[vid])
    return out[:12]


def _art_basis(versions: List[Dict[str, Any]], runs: List[Dict[str, Any]]) -> List[str]:
    """The finished runs it was made from: a new one (or one gone) makes it out of date."""
    ids = {v["id"] for v in versions}
    return sorted(str(r.get("id")) for r in runs if r.get("version") in ids and r.get("status") == "finished")[:200]


def _fmt_cell(d: Dict[str, Any], digits: int = 3) -> str:
    if not d:
        return "--"
    s = f"{d['mean']:.{digits}f}"
    if d.get("std") is not None:
        s += f" $\\pm$ {d['std']:.{digits}f}"
    return s


def _tex(s: Any) -> str:
    """Text made safe for LaTeX."""
    out = str(s).replace("\\", "\x00")
    for a, b in (("&", "\\&"), ("%", "\\%"), ("$", "\\$"), ("#", "\\#"), ("_", "\\_"), ("{", "\\{"), ("}", "\\}"), ("~", "\\textasciitilde{}"), ("^", "\\textasciicircum{}")):
        out = out.replace(a, b)
    return out.replace("\x00", "\\textbackslash{}")


def _vlabel(v: Dict[str, Any]) -> str:
    t = str(v.get("title") or "").strip()
    return f"{v['id']} {t}"[:48] if t else v["id"]


def _plt():
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except Exception:
        raise SystemExit(_say("그림을 만들려면 matplotlib이 필요해요. 학습 환경에 설치해 주세요: pip install matplotlib (표는 없어도 만들 수 있어요).",
                              "Figures need matplotlib; install it where training runs: pip install matplotlib (tables need nothing)."))
    plt.rcParams.update({"font.size": 8, "axes.titlesize": 8, "axes.labelsize": 8, "legend.fontsize": 7, "xtick.labelsize": 7,
                         "ytick.labelsize": 7, "axes.spines.top": False, "axes.spines.right": False, "pdf.fonttype": 42})
    return plt


def _figure_curves(plt, versions, runs, metrics):
    fig, axes = plt.subplots(1, len(metrics), figsize=(3.4 * len(metrics), 2.4), squeeze=False)
    drawn = False
    for ax, metric in zip(axes[0], metrics):
        for i, v in enumerate(versions):
            series = [dict(_series(r, metric)) for r in _finished(runs, v["id"])]
            series = [s for s in series if s]
            if not series:
                continue
            steps = sorted(set.intersection(*[set(s) for s in series])) if len(series) > 1 else sorted(series[0])
            if not steps:
                continue
            mean = [sum(s[k] for s in series) / len(series) for k in steps]
            c = _ART_COLORS[i % len(_ART_COLORS)]
            ax.plot(steps, mean, color=c, lw=1.2, label=v["id"] + (f" (n={len(series)})" if len(series) > 1 else ""))
            if len(series) > 1:
                std = [(sum((s[k] - m) ** 2 for s in series) / (len(series) - 1)) ** 0.5 for k, m in zip(steps, mean)]
                ax.fill_between(steps, [m - d for m, d in zip(mean, std)], [m + d for m, d in zip(mean, std)], color=c, alpha=0.2, lw=0)
            drawn = True
        ax.set_xlabel(_x_label(runs))
        ax.set_ylabel(metric)
        ax.grid(alpha=0.3, lw=0.5)
    if not drawn:
        raise SystemExit(_say(f"그릴 학습 곡선이 없어요: 끝난 실행에 {', '.join(metrics)} 기록이 없어요.",
                              f"No learning curve to draw: no finished run logged {', '.join(metrics)}."))
    axes[0][0].legend(frameon=False)
    return fig


def _figure_compare(plt, versions, runs, metrics):
    metric = metrics[0]
    rows = [(v, _values_of(v, runs, metric)) for v in versions]
    rows = [(v, d) for v, d in rows if d]
    if not rows:
        raise SystemExit(_say(f"비교할 값이 없어요: {metric} 결과가 있는 버전이 없어요.", f"Nothing to compare: no version has a {metric} result."))
    fig, ax = plt.subplots(figsize=(max(3.4, 0.45 * len(rows) + 1.2), 2.4))
    xs = list(range(len(rows)))
    for x, (v, d) in zip(xs, rows):
        ax.errorbar([x], [d["mean"]], yerr=[d["std"]] if d.get("std") is not None else None, fmt="o", color=_ART_COLORS[0], ms=4, capsize=3, lw=1)
    ax.set_xlim(-0.6, len(rows) - 0.4)
    ax.set_xticks(xs)
    ax.set_xticklabels([v["id"] for v, _ in rows], rotation=0 if len(rows) <= 8 else 45)
    ax.set_ylabel(metric + (" (↑)" if _higher_is_better(metric) else " (↓)"))
    ax.grid(axis="y", alpha=0.3, lw=0.5)
    return fig


def _figure_samples(plt, root, versions, runs, name):
    picks = []
    for v in versions:
        for r in reversed([x for x in runs if x.get("version") == v["id"]]):
            imgs = [m for m in r.get("media") or [] if isinstance(m, dict) and m.get("name") == name and m.get("kind") == "image"]
            if imgs:
                picks.append((v, max(imgs, key=lambda m: m.get("step") or 0)))
                break
    if not picks:
        raise SystemExit(_say(f"'{name}' 그림이 기록된 실행이 없어요 (run.log_image(\"{name}\", ...)).", f"No run kept '{name}' pictures (run.log_image(\"{name}\", ...))."))
    fig, axes = plt.subplots(1, len(picks), figsize=(min(7.0, 2.2 * len(picks)), 2.4), squeeze=False)
    for ax, (v, m) in zip(axes[0], picks):
        rel = str(m["path"])
        if not rel.startswith(".rnote/media/") or ".." in rel.split("/"):
            raise SystemExit(_say(f"그림 경로가 .rnote/media/ 밖이에요: {rel}", f"A picture outside .rnote/media/: {rel}"))
        path = os.path.join(root, *rel.split("/"))
        try:
            try:
                from PIL import Image
                img = Image.open(path).convert("RGB")
            except ImportError:
                img = plt.imread(path)
        except Exception as exc:
            raise SystemExit(_say(f"그림을 열지 못했어요: {m['path']} ({exc})", f"Could not open {m['path']} ({exc})"))
        ax.imshow(img)
        ax.set_axis_off()
        ax.set_title(f"{v['id']} · step {m.get('step')}")
    return fig


def _table_results(versions, runs, metrics):
    if not metrics:
        metrics = [m for m in _metric_bases([_headline(v, [r for r in runs if r.get("version") == v["id"]]) for v in versions]) if m not in _ART_AXES][:4]
    if not metrics:
        raise SystemExit(_say("표에 넣을 지표가 없어요.", "No metric to put in the table."))
    # the LaTeX stays plain ASCII (version ids, English head): the paper's own words go around it
    head = ["Version"] + metrics + ["n"]
    rows = []
    for v in versions:
        cells = [_values_of(v, runs, m) for m in metrics]
        n = max((c.get("n") or 0 for c in cells), default=0)
        rows.append([v["id"]] + [_fmt_cell(c) for c in cells] + [str(n) if n else "--"])
    best = {}
    for j, m in enumerate(metrics):
        vals = [(i, _values_of(v, runs, m).get("mean")) for i, v in enumerate(versions)]
        vals = [(i, x) for i, x in vals if x is not None]
        if vals:
            best[j] = (max if _higher_is_better(m) else min)(vals, key=lambda t: t[1])[0]
    tex_rows = []
    for i, r in enumerate(rows):
        cells = [_tex(r[0])] + [(f"\\textbf{{{c}}}" if best.get(j) == i else c) for j, c in enumerate(r[1:-1])] + [r[-1]]
        tex_rows.append(" & ".join(cells) + r" \\")
    cols = "l" + "c" * (len(head) - 1)
    def arrow(h: str) -> str:
        return ("" if h not in metrics else " ($\\uparrow$)" if _higher_is_better(h) else " ($\\downarrow$)")
    tex = "\n".join([f"\\begin{{tabular}}{{{cols}}}", "\\hline", " & ".join(_tex(h) + arrow(h) for h in head) + r" \\", "\\hline", *tex_rows, "\\hline", "\\end{tabular}"])
    plain = [head] + [[_vlabel(versions[i])] + [c.replace(" $\\pm$ ", " ± ") for c in r[1:]] for i, r in enumerate(rows)]
    return tex, plain, metrics


def _table_hparams(versions, runs):
    from_runs = {}
    for v in versions:
        hp = dict(v.get("hparams") or {})
        # what the newest run read wins over the version's record
        for r in runs:
            if r.get("version") == v["id"] and r.get("hparams"):
                hp = {**_flat(hp), **_flat(r["hparams"])}
        from_runs[v["id"]] = {k: x for k, x in _flat(hp).items() if not isinstance(x, (dict, list))}
    keys = sorted({k for hp in from_runs.values() for k in hp})
    differ = [k for k in keys if len({json.dumps(from_runs[v["id"]].get(k), sort_keys=True) for v in versions}) > 1] or keys
    differ = differ[:12]
    if not differ:
        raise SystemExit(_say("표에 넣을 하이퍼파라미터가 없어요.", "No hyperparameters to put in the table."))
    head = ["Version"] + differ
    rows = [[v["id"]] + [("--" if from_runs[v["id"]].get(k) is None else str(from_runs[v["id"]][k]))[:24] for k in differ] for v in versions]
    tex = "\n".join([f"\\begin{{tabular}}{{l{'c' * len(differ)}}}", "\\hline", " & ".join(_tex(h) for h in head) + r" \\", "\\hline",
                     *[" & ".join(_tex(c) for c in r) + r" \\" for r in rows], "\\hline", "\\end{tabular}"])
    return tex, [head] + [[_vlabel(versions[i])] + r[1:] for i, r in enumerate(rows)]


def _flat(d: Any, prefix: str = "") -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    if not isinstance(d, dict):
        return out
    for k, x in d.items():
        key = f"{prefix}{k}"
        if isinstance(x, dict):
            out.update(_flat(x, key + "."))
        else:
            out[key] = x
    return out


def make_artifact(root: str, kind: str, versions: Optional[List[str]] = None, metrics: Optional[List[str]] = None, name: str = "",
                  title: str = "", art_id: Optional[str] = None) -> Dict[str, Any]:
    """Makes (or remakes, with `art_id`) a figure or table from the records, writes it into the
    paper folder and records it in the note."""
    if not os.path.exists(_hub_path(root)):
        raise SystemExit(_say("연구노트(.rnote/project.rnote)가 없어요.", "There is no research note (.rnote/project.rnote)."))
    hub = _read_hub(root) or {}
    old = None
    if art_id:
        old = next((a for a in _artifacts(hub) if a["id"] == art_id), None)
        if not old:
            raise SystemExit(_say(f"결과물 {art_id}이(가) 없어요 (목록: rnote.py artifacts).", f"No artifact {art_id} (list: rnote.py artifacts)."))
        kind = old.get("kind") or kind
        versions = versions or old.get("versions") or []
        metrics = metrics or old.get("metrics") or []
        name = name or old.get("name") or ""
        title = title or old.get("title") or ""
    if kind not in ARTIFACT_KINDS:
        raise SystemExit(_say(f"결과물 종류는 {', '.join(ARTIFACT_KINDS)} 중 하나예요.", f"An artifact is one of {', '.join(ARTIFACT_KINDS)}."))
    metrics = [m.strip() for m in (metrics or []) if m and m.strip()][:6]
    for m in metrics:
        if not _ART_METRIC_RE.match(m):
            raise SystemExit(_say(f"지표 이름이 올바르지 않아요: {m}", f"Not a metric name: {m}"))
    if name and not _ART_NAME_RE.match(name):
        raise SystemExit(_say(f"그림 이름이 올바르지 않아요: {name}", f"Not a picture name: {name}"))
    vs = _art_versions(root, list(versions or []))
    if not vs:
        raise SystemExit(_say("결과물에 넣을 버전이 없어요 (학습을 마친 버전).", "No version to put in it (trained versions)."))
    runs = list_runs(root)
    group = ARTIFACT_KINDS[kind]
    if kind in ("curves", "compare") and not metrics:
        bases = [m for m in _metric_bases([_headline(v, [r for r in runs if r.get("version") == v["id"]]) for v in vs]) if m not in _ART_AXES]
        if kind == "curves":
            # a curve needs a metric logged during training: the main one if it was, else a validation one
            logged = []
            for v in vs:
                for r in _finished(runs, v["id"]):
                    for p in r.get("metrics") or []:
                        for k in p if isinstance(p, dict) else []:
                            if k not in ("t", *_ART_AXES) and _num(p.get(k)) is not None and k not in logged:
                                logged.append(k)
            bases = [m for m in bases if m in logged] or [m for m in logged if _VAL_RE.search(m)] or logged
        metrics = (bases or [""])[:1]
        if not metrics[0]:
            raise SystemExit(_say("어떤 지표를 그릴지 --metric 으로 정해 주세요.", "Say which metric to draw with --metric."))
    if kind == "samples" and not name:
        raise SystemExit(_say("어떤 그림을 모을지 --name 으로 정해 주세요 (run.log_image의 이름).", "Say which pictures with --name (the run.log_image name)."))
    aid = art_id or f"{group[0]}-{uuid.uuid4().hex[:6]}"
    pdir = _paper_dir(root, _paper(hub))
    sub = "figures" if group == "figure" else "tables"
    out_dir = os.path.join(pdir, sub, "auto")
    os.makedirs(out_dir, exist_ok=True)
    rec: Dict[str, Any] = {"id": aid, "kind": kind, "title": (title or "").strip()[:200], "versions": [v["id"] for v in vs], "metrics": metrics,
                           "basis": _art_basis(vs, runs), "at": _now()}
    if name:
        rec["name"] = name
    if group == "figure":
        plt = _plt()
        fig = (_figure_curves(plt, vs, runs, metrics) if kind == "curves" else _figure_compare(plt, vs, runs, metrics) if kind == "compare"
               else _figure_samples(plt, root, vs, runs, name))
        fig.tight_layout()
        path = os.path.join(out_dir, f"{aid}.pdf")
        fig.savefig(path)
        import io
        for dpi in (110, 80, 55):
            buf = io.BytesIO()
            fig.savefig(buf, format="png", dpi=dpi)
            thumb = base64.b64encode(buf.getvalue()).decode("ascii")
            if len(thumb) <= _ART_THUMB_MAX:
                rec["thumb"] = thumb
                break
        plt.close(fig)
    else:
        if kind == "results":
            tex, plain, metrics = _table_results(vs, runs, metrics)
            rec["metrics"] = metrics
        else:
            tex, plain = _table_hparams(vs, runs)
        path = os.path.join(out_dir, f"{aid}.tex")
        with open(path, "w", encoding="utf-8") as f:
            f.write(f"% {aid}: made by rnote.py from the research note's records ({_now()}); remade with rnote.py artifacts --refresh {aid}\n{tex}\n")
        rec["rows"] = [[str(c)[:60] for c in r[:13]] for r in plain[:31]]
    rec["file"] = os.path.relpath(path, root).replace(os.sep, "/")
    by = _agent_caller()
    if by:
        rec["by"] = by

    def change(h: Dict[str, Any]) -> bool:
        arts = _artifacts(h)
        at = next((i for i, a in enumerate(arts) if a["id"] == aid), None)
        if at is None:
            arts.append(rec)
        else:
            arts[at] = rec
        h["artifacts"] = arts[-ARTIFACTS_MAX:]
        return True

    _update_hub(root, change)
    return rec


def remove_artifact(root: str, art_id: str) -> bool:
    """Takes an artifact out of the note and out of the paper sections (its file stays)."""
    def change(h: Dict[str, Any]) -> bool:
        arts = _artifacts(h)
        keep = [a for a in arts if a["id"] != art_id]
        if len(keep) == len(arts):
            return False
        h["artifacts"] = keep
        for sec in (_paper(h).get("sections") or []):
            if isinstance(sec, dict) and art_id in (sec.get("figs") or []):
                sec["figs"] = [x for x in sec["figs"] if x != art_id]
        return True
    return _update_hub(root, change)


def artifact_stale(a: Dict[str, Any], runs: List[Dict[str, Any]]) -> bool:
    ids = set(a.get("versions") or [])
    now = sorted(str(r.get("id")) for r in runs if r.get("version") in ids and r.get("status") == "finished")[:200]
    return now != list(a.get("basis") or [])


_ART_KIND_NAME = {"curves": ("학습 곡선", "learning curves"), "compare": ("결과 비교", "result comparison"), "samples": ("예측 샘플", "prediction samples"),
                  "results": ("결과표", "results table"), "hparams": ("하이퍼파라미터 표", "hyperparameter table")}


def artifacts_text(root: str) -> str:
    hub = _read_hub(root) or {}
    arts = _artifacts(hub)
    if not arts:
        return _say("아직 결과물이 없어요. 예: python .rnote/rnote.py figure curves --metric val_acc --versions v008,v010 / table results",
                    "No artifacts yet. E.g. python .rnote/rnote.py figure curves --metric val_acc --versions v008,v010 / table results")
    runs = list_runs(root)
    where = {}
    for sec in (_paper(hub).get("sections") or []):
        if isinstance(sec, dict):
            for x in sec.get("figs") or []:
                where.setdefault(x, []).append(str(sec.get("id")))
    lines = [_say(f"결과물 {len(arts)}개", f"{len(arts)} artifact(s)")]
    for a in arts:
        ko, en = _ART_KIND_NAME.get(a.get("kind"), (a.get("kind"), a.get("kind")))
        stale = _say(" [새 실행이 있어요: --refresh]", " [new runs: --refresh]") if artifact_stale(a, runs) else ""
        lines.append(f"{a['id']}  {_say(ko, en)}  {a.get('file')}{stale}")
        bits = [", ".join(a.get("versions") or [])]
        if a.get("metrics"):
            bits.append(", ".join(a["metrics"]))
        if a.get("name"):
            bits.append(a["name"])
        lines.append("    " + " | ".join(b for b in bits if b) + (f" — {a['title']}" if a.get("title") else ""))
        lines.append(_say("    논문 섹션: ", "    paper sections: ") + (", ".join(where[a["id"]]) if a["id"] in where else _say("(아직 없음)", "(none yet)")))
    return "\n".join(lines)


def cmd_figure(args: argparse.Namespace) -> None:
    """A figure from the records into the paper folder: curves, compare or samples."""
    _make_and_say(args, args.kind)


def cmd_table(args: argparse.Namespace) -> None:
    """A LaTeX table from the records into the paper folder: results or hparams."""
    _make_and_say(args, args.kind)


def _split(values: Optional[List[str]]) -> List[str]:
    return [x.strip() for v in values or [] for x in str(v).split(",") if x.strip()]


def _make_and_say(args: argparse.Namespace, kind: str) -> None:
    root = os.path.abspath(args.root)
    rec = make_artifact(root, kind, _split(args.versions), _split(args.metric), (args.name or "").strip(), args.title or "", args.id)
    ko, en = _ART_KIND_NAME[rec["kind"]]
    print(_say(f"만들었어요: {ko} {rec['file']} ({rec['id']}, {', '.join(rec['versions'])})",
               f"Made the {en}: {rec['file']} ({rec['id']}, {', '.join(rec['versions'])})"))
    if ARTIFACT_KINDS[rec["kind"]] == "figure":
        print(_say(f"논문에서: \\includegraphics[width=\\linewidth]{{figures/auto/{rec['id']}.pdf}}", f"In the paper: \\includegraphics[width=\\linewidth]{{figures/auto/{rec['id']}.pdf}}"))
    else:
        print(_say(f"논문에서: \\input{{tables/auto/{rec['id']}.tex}} (table 환경 안에, 캡션은 직접)", f"In the paper: \\input{{tables/auto/{rec['id']}.tex}} (inside a table environment, with your caption)"))
        for r in rec.get("rows") or []:
            print("  " + " | ".join(r))


def cmd_artifacts(args: argparse.Namespace) -> None:
    """The figures and tables made from the records: list, remake (--refresh), take out (--remove)."""
    root = os.path.abspath(args.root)
    if args.remove:
        if not ARTIFACT_ID_RE.match(args.remove):
            raise SystemExit(_say(f"결과물 id가 올바르지 않아요: {args.remove}", f"Not an artifact id: {args.remove}"))
        if not remove_artifact(root, args.remove):
            raise SystemExit(_say(f"결과물 {args.remove}이(가) 없어요.", f"No artifact {args.remove}."))
        print(_say(f"{args.remove}을(를) 연구노트에서 뺐어요 (파일은 남아 있어요).", f"Took {args.remove} out of the note (its file stays)."))
    if args.refresh is not None:
        hub = _read_hub(root) or {}
        runs = list_runs(root)
        want = _split(args.refresh)
        for w in want:
            if not ARTIFACT_ID_RE.match(w):
                raise SystemExit(_say(f"결과물 id가 올바르지 않아요: {w}", f"Not an artifact id: {w}"))
        targets = [a for a in _artifacts(hub) if (a["id"] in want if want else artifact_stale(a, runs))]
        if not targets:
            print(_say("다시 만들 결과물이 없어요.", "Nothing to remake."))
        for a in targets:
            try:
                rec = make_artifact(root, a.get("kind", ""), art_id=a["id"])
                print(_say(f"다시 만들었어요: {rec['id']} {rec['file']}", f"Remade {rec['id']} {rec['file']}"))
            except SystemExit as exc:
                print(_say(f"{a['id']}을(를) 다시 만들지 못했어요: {exc}", f"Could not remake {a['id']}: {exc}"), file=sys.stderr)
    print(artifacts_text(root))


def log(
    model: Any = None,
    hparams: Any = None,
    example_input: Any = None,
    dataflow: Optional[Iterable[Any]] = None,
    optimizer: Any = None,
    scheduler: Any = None,
    dataloader: Any = None,
    loss_fn: Any = None,
    version: Optional[str] = None,
    name: Optional[str] = None,
    notes: str = "",
    root: Optional[str] = None,
    external: Any = None,
    links: Optional[Iterable[Any]] = None,
) -> Run:
    """Start recording a training run and return it. Attaches to `version`, $RNOTE_VERSION,
    or the newest version (creating v001 when there is none). Never raises on capture errors.

    `model` may be several models ({"generator": G, "discriminator": D}); `example_input` then
    takes one input per name, and `links` says which model's output feeds which. Submodules from
    installed libraries (a pretrained backbone) are drawn as one box; `external` marks more
    ([paths] or {path: where the weights come from}), or False traces everything."""
    root = root or find_root()
    _ensure(root)
    # a trial, or training code an agent runs by hand (not through rnote.py run): measured, not
    # recorded, so a check never lands in a version's runs
    trial = _in_trial(root) or (not version and not os.environ.get("RNOTE_JOB") and not os.environ.get("RNOTE_VERSION")
                                and bool(_agent_caller()) and not _automation(root))
    vid = version or os.environ.get("RNOTE_VERSION")
    if vid:
        vid = normalize_id(vid)
    elif trial:
        vid = None
    else:
        latest = latest_version(root)
        vid = latest["id"] if latest else new_version(_say("초기 버전", "Initial version"), summary=_say("첫 학습 실행에서 자동 생성", "Created by the first training run"), root=root)["id"]

    hp: Dict[str, Any] = {}
    try:
        hp.update(flatten(hparams))
    except Exception as exc:
        print(f"rnote: hparams not recorded ({exc})", file=sys.stderr)
    if optimizer is not None:
        hp.update({k: v for k, v in _optimizer_hparams(optimizer).items() if k not in hp})
    if scheduler is not None:
        hp.setdefault("scheduler", type(scheduler).__name__)
    if dataloader is not None:
        hp.update({k: v for k, v in _dataloader_info(dataloader).items() if k not in hp})
    if loss_fn is not None:
        hp.setdefault("loss", type(loss_fn).__name__)

    arch = None
    if model is not None:
        try:
            arch = extract_architecture(model, example_input, external=external, links=links)
        except Exception as exc:
            print(f"rnote: architecture not recorded ({exc})", file=sys.stderr)

    flow = [_flow(s) for s in dataflow] if dataflow is not None else None
    if flow is None and (dataloader is not None or model is not None):
        try:
            flow = _auto_dataflow(dataloader, model, loss_fn)
        except Exception:
            flow = None

    stamp = _dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    record = {
        "schema": RUN_SCHEMA,
        "id": f"{stamp}-{uuid.uuid4().hex[:6]}",
        "version": vid,
        "name": name or os.path.basename(sys.argv[0] or "run"),
        "status": "running",
        "startedAt": _now(),
        "command": " ".join(sys.argv)[:1000],
        "hparams": hp,
        "architecture": arch,
        "dataflow": flow,
        "metrics": [],
        "final": {},
        "notes": notes,
        "git": git_info(root),
        "host": {"python": sys.version.split()[0], "pid": os.getpid()},
    }
    job = os.environ.get("RNOTE_JOB")
    if job and JOB_ID_RE.match(job):
        record["job"] = job
    try:
        import torch

        record["host"]["torch"] = torch.__version__
        record["host"]["cuda"] = torch.cuda.is_available()
    except Exception:
        pass
    if trial:
        print(_say("rnote: 시험 실행이라 학습 기록은 남기지 않아요.", "rnote: a trial run; no training record is kept."), file=sys.stderr)
    return Run(root, record, dry=trial)


def _in_trial(root: str) -> bool:
    """Inside a trial run (rnote.py run --trial): its job record says so (RNOTE_JOB reaches
    containers through the run scripts), or RNOTE_TRIAL is set."""
    if os.environ.get("RNOTE_TRIAL") == "1":
        return True
    job = os.environ.get("RNOTE_JOB") or ""
    if not JOB_ID_RE.match(job):
        return False
    try:
        return bool(_read_json(_job_path(root, job)).get("trial"))
    except Exception:
        return False


def list_runs(root: Optional[str] = None, version: Optional[str] = None) -> List[Dict[str, Any]]:
    root = root or find_root()
    rdir = _dirs(root)["runs"]
    if not os.path.isdir(rdir):
        return []
    want = normalize_id(version) if version else None
    out = []
    for name in sorted(os.listdir(rdir)):
        if name.endswith(".json"):
            try:
                run = _read_json(os.path.join(rdir, name))
            except Exception:
                continue
            if want is None or run.get("version") == want:
                out.append(run)
    return out


# ---------------------------------------------------------------------------- jobs (detached runs)
#
# `rnote.py run -- python train.py ...` starts a small supervisor process that outlives the agent
# and the terminal (its own session), and the supervisor starts the command. An agent's wait is
# capped (Claude Code's background commands stop after two hours), but training can take days,
# so nothing has to hold on to it: the record in .rnote/jobs/ says how it is going, and a copy
# of the newest records goes into .rnote/project.rnote so the research note (also on a PC that
# uses this machine remotely) shows them and can ask for a stop.

JOB_SCHEMA = "rnote.job/1"
JOB_ID_RE = re.compile(r"^j-\d{8}-\d{6}-[0-9a-f]{4,8}$")
JOB_DONE = ("finished", "failed", "stopped", "lost")
JOB_STATUSES = ("starting", "running") + JOB_DONE
HUB_FILE = "project.rnote"
HUB_KEEP_JOBS = 12        # job summaries kept in project.rnote
HUB_TAILS = 3             # finished jobs that keep their last output lines there
HUB_CONFIGS = 6           # newest jobs that keep their config text there (the note's hyperparameter table)
HUB_CONFIG_MAX = 8 * 1024 # a bigger config stays only in .rnote/jobs
JOB_BEAT_S = 30           # the job record's heartbeat
JOB_LOST_S = 180          # a running job whose supervisor is gone and silent this long is lost
HUB_EVERY_S = 30          # at most this often into project.rnote while something changes
HUB_BEAT_S = 300          # and at least this often while running
STOP_GRACE_S = 30         # after a stop: this long to exit cleanly, then killed
_ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")
JOBS_GITIGNORE = ("*.log", "*.stop", "*.tmp", "*.sh")  # outputs are large; a run script may hold secrets
DOCKER_IMAGE_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/:@+-]{0,254}$")
DOCKER_SCRIPT_MAX = 8000

# How a run starts in a container: the default run script. The runner runs it with bash in the
# project folder, with these set: RNOTE_IMAGE, RNOTE_COMMAND (the training command), RNOTE_GPUS
# (for --gpus), RNOTE_CONTAINER (the container's name, which a stop uses), RNOTE_PROJECT (the
# project folder), RNOTE_JOB and RNOTE_VERSION (passed in, so rnote.log links its run).
# The research note shows the same lines (src/runner.ts; a test keeps them equal).
DOCKER_SCRIPT = """exec docker run --rm --init --name "$RNOTE_CONTAINER" --gpus "$RNOTE_GPUS" \\
  --user "$(id -u):$(id -g)" -e HOME=/tmp --shm-size 8g \\
  -v "$RNOTE_PROJECT":/workspace -w /workspace -v /etc/localtime:/etc/localtime:ro \\
  -e RNOTE_JOB -e RNOTE_VERSION -e RNOTE_ROOT=/workspace -e PYTHONUNBUFFERED=1 \\
  "$RNOTE_IMAGE" bash -lc "$RNOTE_COMMAND"
"""
# The run script for a container that is already there (one a team script keeps for interactive
# work): started if it is stopped, the command run inside it with docker exec. The process's pid goes
# into a file inside, so a stop reaches it there: stopping the docker exec client alone would leave it
# running, and the container itself is never stopped.
EXEC_SCRIPT = """if [ "$(docker inspect -f '{{.State.Running}}' "$RNOTE_EXEC_CONTAINER")" != true ]; then
  docker start "$RNOTE_EXEC_CONTAINER" >/dev/null || exit 1
fi
set --
if [ -n "$RNOTE_EXEC_USER" ]; then set -- --user "$RNOTE_EXEC_USER" -e HOME=/tmp; fi
if [ -n "$RNOTE_CUDA" ]; then set -- "$@" -e CUDA_VISIBLE_DEVICES="$RNOTE_CUDA"; fi
exec docker exec -w "$RNOTE_WORKDIR" "$@" -e RNOTE_JOB -e RNOTE_VERSION -e RNOTE_ROOT="$RNOTE_WORKDIR" \\
  -e PYTHONUNBUFFERED=1 -e RNOTE_COMMAND -e RNOTE_PIDFILE \\
  "$RNOTE_EXEC_CONTAINER" bash -c 'echo $$ > "$RNOTE_PIDFILE"; exec bash -lc "$RNOTE_COMMAND"'
"""
EXEC_KILL = 'p=$(cat "$0" 2>/dev/null) && [ -n "$p" ] && { kill -s "$1" "-$p" 2>/dev/null || kill -s "$1" "$p"; }'
CONTAINER_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")


def _exec_pidfile(job_id: str) -> str:
    return f"/tmp/rnote-{job_id}.pid"


def _container_info(name: str) -> Dict[str, Any]:
    """`docker inspect` of a container: its image and mounts (SystemExit when there is no such one)."""
    try:
        out = subprocess.run(["docker", "inspect", "-f", "{{json .Config.Image}}\t{{json .Mounts}}", name],
                             capture_output=True, text=True, timeout=20)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise SystemExit(_say(f"docker를 실행하지 못했어요: {exc}", f"Could not run docker: {exc}"))
    if out.returncode != 0:
        raise SystemExit(_say(f"컨테이너가 없어요: {name}", f"No such container: {name}"))
    image, mounts = out.stdout.strip().split("\t", 1)
    return {"image": json.loads(image) or "", "mounts": json.loads(mounts) or []}


def _container_workdir(root: str, info: Dict[str, Any], name: str) -> str:
    """Where the project folder is inside the container, from its mounts (the deepest that holds it)."""
    real = os.path.realpath(root)
    best = None
    for m in info["mounts"]:
        src = os.path.realpath(str(m.get("Source") or ""))
        dst = str(m.get("Destination") or "")
        if src and dst and (real == src or real.startswith(src.rstrip("/") + "/")):
            if best is None or len(src) > len(best[0]):
                best = (src, dst)
    if best is None:
        raise SystemExit(_say(
            f"컨테이너 {name}에 이 프로젝트 폴더가 연결되어 있지 않아요. 프로젝트를 그 컨테이너에 연결된 폴더 안으로 옮기거나, "
            f"컨테이너를 만들 때 -v 로 프로젝트 폴더를 연결하거나, 컨테이너 안의 프로젝트 경로를 직접 적어 주세요.",
            f"The container {name} does not mount this project folder. Move the project into a folder it mounts, mount the "
            f"project with -v when creating it, or give the project's path inside the container."))
    rel = os.path.relpath(real, best[0])
    return best[1].rstrip("/") + ("" if rel == "." else "/" + rel.replace(os.sep, "/"))


def _job_path(root: str, job_id: str, ext: str = "json") -> str:
    return os.path.join(_dirs(root)["jobs"], f"{job_id}.{ext}")


def _check_job_id(job_id: str) -> str:
    job_id = (job_id or "").strip()
    if not JOB_ID_RE.match(job_id):
        raise SystemExit(_say(f"작업 id가 올바르지 않아요: {job_id!r} (예: j-20250101-093000-1a2b)",
                              f"Not a job id: {job_id!r} (like j-20250101-093000-1a2b)"))
    return job_id


def get_job(job_id: str, root: Optional[str] = None) -> Dict[str, Any]:
    root = root or find_root()
    path = _job_path(root, _check_job_id(job_id))
    if not os.path.exists(path):
        raise SystemExit(_say(f"작업 {job_id}을(를) 찾지 못했어요", f"No job {job_id}"))
    return _read_json(path)


def _pid_alive(pid: Any) -> Optional[bool]:
    """True/False on POSIX; None where it can't be told cheaply (Windows)."""
    if not isinstance(pid, int) or pid <= 0:
        return False
    if os.name == "nt":
        return None
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False
    return True


def _age_s(stamp: Any) -> float:
    try:
        return time.time() - _dt.datetime.fromisoformat(str(stamp)).timestamp()
    except Exception:
        return float("inf")


def _check_lost(root: str, job: Dict[str, Any]) -> Dict[str, Any]:
    """A running job whose supervisor died (a reboot, a kill) is marked lost, once."""
    if job.get("status") not in ("starting", "running"):
        return job
    alive = _pid_alive(job.get("supervisorPid"))
    if alive or _age_s(job.get("heartbeatAt") or job.get("createdAt")) < JOB_LOST_S:
        return job
    if alive is None and _age_s(job.get("heartbeatAt") or job.get("createdAt")) < 3 * JOB_LOST_S:
        return job
    job["status"] = "lost"
    job["endedAt"] = job.get("endedAt") or _now()
    job["note"] = _say("실행기가 응답하지 않아요 (재부팅되었거나 강제로 종료된 듯해요).",
                       "The runner stopped answering (a reboot or a kill, it seems).")
    try:
        _write_json(_job_path(root, job["id"]), job)
        _mirror_jobs(root, [job])
    except Exception:
        pass
    return job


def list_jobs(root: Optional[str] = None) -> List[Dict[str, Any]]:
    """Every job, oldest first; running ones whose runner is gone are marked lost."""
    root = root or find_root()
    jdir = _dirs(root)["jobs"]
    if not os.path.isdir(jdir):
        return []
    out = []
    for name in sorted(os.listdir(jdir)):
        if name.endswith(".json") and JOB_ID_RE.match(name[:-5]):
            try:
                out.append(_check_lost(root, _read_json(os.path.join(jdir, name))))
            except Exception:
                continue
    return out


def _tail(path: str, lines: int = 15, limit: int = 1500) -> str:
    """The last lines of a log, progress bars (\\r) and colour codes folded away."""
    try:
        with open(path, "rb") as f:
            f.seek(0, os.SEEK_END)
            size = f.tell()
            f.seek(max(0, size - 16384))
            data = f.read().decode("utf-8", "replace")
    except OSError:
        return ""
    rows = []
    for line in data.split("\n"):
        pieces = [x for x in line.split("\r") if x.strip()]  # a progress bar redraws with \r
        line = _ANSI.sub("", pieces[-1] if pieces else "").rstrip()
        if line.strip():
            rows.append(line[:300])
    text = "\n".join(rows[-lines:])
    return text[-limit:]


def _job_runs(root: str, job: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Training runs (rnote.log) started by this job, read only from files written since it began."""
    rdir = _dirs(root)["runs"]
    if not os.path.isdir(rdir):
        return []
    try:
        since = _dt.datetime.fromisoformat(job.get("createdAt")).timestamp() - 5
    except Exception:
        since = 0
    out = []
    for name in sorted(os.listdir(rdir)):
        path = os.path.join(rdir, name)
        try:
            if not name.endswith(".json") or os.path.getmtime(path) < since:
                continue
            run = _read_json(path)
        except Exception:
            continue
        if run.get("job") == job["id"]:
            out.append(run)
    return out


def _run_metrics(run: Dict[str, Any]) -> Dict[str, Any]:
    final = dict(run.get("final") or {})
    series = run.get("metrics") or []
    last = {k: v for k, v in (series[-1] if series else {}).items() if k != "t"}
    return {**last, **final}


def _hub_entry(job: Dict[str, Any]) -> Dict[str, Any]:
    """The few fields of a job the research note shows."""
    entry: Dict[str, Any] = {"id": job["id"], "status": job.get("status")}
    for k in ("version", "title", "author", "gpu", "createdAt", "startedAt", "endedAt", "heartbeatAt", "note", "trial"):
        if job.get(k):
            entry[k] = job[k]
    entry["command"] = str(job.get("commandLine") or "")[:300]
    if job.get("exitCode") is not None:
        entry["exitCode"] = job["exitCode"]
    metrics = job.get("metrics") or {}
    if metrics:
        entry["metrics"] = {k: metrics[k] for k in list(metrics)[:8]}
    if job.get("runs"):
        entry["runs"] = job["runs"][-5:]
    if job.get("tail"):
        entry["tail"] = job["tail"]
    if job.get("stopRequestedAt"):
        entry["stoppedAt"] = job["stopRequestedAt"]
    run = str(job.get("runCommand") or "")
    if run and run != entry["command"]:
        entry["runCommand"] = run[:300]
    if isinstance(job.get("docker"), dict):
        dk = job["docker"]
        entry["image"] = dk.get("image") or "(script)"
        if dk.get("exec"):
            entry["use"] = "exec"
            entry["container"] = str(dk.get("container") or "")[:128]
            if dk.get("workdir"):
                entry["workdir"] = str(dk["workdir"])[:300]
        elif dk.get("scriptFile"):
            entry["script"] = str(dk["scriptFile"])[:300]
            entry["use"] = "file"
        else:
            entry["use"] = "text" if dk.get("custom") else "default"
    else:
        entry["use"] = "host"
    if isinstance(job.get("config"), dict) and job["config"].get("file"):
        entry["config"] = str(job["config"]["file"])[:300]
        text = job["config"].get("text")
        if isinstance(text, str) and len(text) <= HUB_CONFIG_MAX:
            entry["configText"] = text
    return entry


def _hub_path(root: str) -> str:
    return os.path.join(_dirs(root)["base"], HUB_FILE)


def _read_hub(root: str) -> Optional[Dict[str, Any]]:
    try:
        data = _read_json(_hub_path(root))
    except Exception:
        return None
    return data if isinstance(data, dict) else None


def _update_hub(root: str, change: Callable[[Dict[str, Any]], bool]) -> bool:
    """Changes .rnote/project.rnote (only if the research note made it) with `change`, which says
    whether it changed anything. Retried when the file changed while it was being read, so an edit
    the note saved at the same moment isn't lost."""
    path = _hub_path(root)
    for _ in range(5):
        try:
            before = os.stat(path).st_mtime_ns
        except OSError:
            return False
        hub = _read_hub(root)
        if hub is None:
            time.sleep(0.3)
            continue
        if not change(hub):
            return False
        tmp = f"{path}.{os.getpid()}.tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(hub, f, ensure_ascii=False, indent=2, default=_json_default)
            f.write("\n")
        try:
            if os.stat(path).st_mtime_ns != before:
                os.remove(tmp)
                time.sleep(0.2)
                continue
        except OSError:
            os.remove(tmp)
            return False
        os.replace(tmp, path)
        return True
    return False


def _mirror_jobs(root: str, jobs: List[Dict[str, Any]]) -> bool:
    """Puts these jobs' summaries into .rnote/project.rnote. Keeps what the note wrote into an
    entry (a stop request)."""
    def change(hub: Dict[str, Any]) -> bool:
        listed = [j for j in (hub.get("jobs") or []) if isinstance(j, dict) and JOB_ID_RE.match(str(j.get("id", "")))]
        by_id = {j["id"]: j for j in listed}
        for job in jobs:
            entry = _hub_entry(job)
            old = by_id.get(job["id"])
            if old and old.get("stop"):
                entry["stop"] = old["stop"]
            by_id[job["id"]] = entry
        ordered = sorted(by_id.values(), key=lambda j: j["id"])
        running = [j for j in ordered if j.get("status") not in JOB_DONE]
        done = [j for j in ordered if j.get("status") in JOB_DONE]
        keep = done[-max(0, HUB_KEEP_JOBS - len(running)):] if HUB_KEEP_JOBS > len(running) else []
        for j in keep[:-HUB_TAILS] if len(keep) > HUB_TAILS else []:
            j.pop("tail", None)
        hub["jobs"] = sorted(keep + running, key=lambda j: j["id"])
        for j in hub["jobs"][:-HUB_CONFIGS] if len(hub["jobs"]) > HUB_CONFIGS else []:
            j.pop("configText", None)
        return True

    return _update_hub(root, change)


def _remember_runner(root: str, docker: Optional[Dict[str, str]]) -> bool:
    """A run started with its environment said outright (--docker-image, --docker-script, --host)
    becomes the note's run settings, so the start button runs the next one the same way. What the
    note keeps for the other choices (a script text, a path) stays."""
    def change(hub: Dict[str, Any]) -> bool:
        old = hub.get("runner") if isinstance(hub.get("runner"), dict) else {}
        new = dict(old)
        new["docker"] = bool(docker)
        if docker and docker.get("exec"):
            new["use"], new["container"], new["workdir"], new["asUser"] = "exec", docker["exec"], docker["workdir"], docker["asUser"]
        elif docker:
            new["image"] = docker["image"]
            if docker["file"]:
                new["use"], new["scriptFile"] = "file", docker["file"]
            elif docker["script"]:
                new["use"] = "text"
                if str(old.get("script") or "").strip() != docker["script"]:
                    new["script"] = docker["script"]
            else:
                new["use"] = "default"
        if new == old:
            return False
        hub["runner"] = new
        return True

    return _update_hub(root, change)


def _note_config(root: str) -> str:
    """The hyperparameter config the research note names (relative to the project), or ''."""
    path = str(note_runner(root).get("config") or "").strip()
    return path if path and _config_problem(root, path) == "" else ""


CONFIG_EXTS = (".yaml", ".yml", ".json")
CONFIG_MAX = 64 * 1024


def _config_problem(root: str, path: str) -> str:
    """Why `path` can't be the config ('' when it can): a YAML/JSON file inside the project."""
    if not path.lower().endswith(CONFIG_EXTS):
        return _say("YAML(.yaml/.yml)이나 JSON(.json) 파일이어야 해요.", "It has to be a YAML (.yaml/.yml) or JSON (.json) file.")
    full = os.path.realpath(os.path.join(root, path))
    if os.path.isabs(path) or os.path.relpath(full, os.path.realpath(root)).startswith(".."):
        return _say("프로젝트 폴더 안의 파일이어야 해요 (상대 경로).", "It has to be a file inside the project folder (a relative path).")
    if not os.path.isfile(full):
        return _say(f"파일이 없어요: {path}", f"No such file: {path}")
    if os.path.getsize(full) > CONFIG_MAX:
        return _say("파일이 너무 커요 (64KB까지).", "The file is too big (64 KB at most).")
    return ""


def _hub_stop(root: str, job_id: str) -> bool:
    hub = _read_hub(root) or {}
    for j in hub.get("jobs") or []:
        if isinstance(j, dict) and j.get("id") == job_id and j.get("stop"):
            return True
    return False


def _jobs_gitignore(jdir: str) -> None:
    ignore = os.path.join(jdir, ".gitignore")
    try:
        with open(ignore, "r", encoding="utf-8") as f:
            have = f.read().split()
    except OSError:
        have = []
    missing = [p for p in JOBS_GITIGNORE if p not in have]
    if missing:
        with open(ignore, "a", encoding="utf-8") as f:
            f.write("".join(p + "\n" for p in missing))


def note_runner(root: str) -> Dict[str, Any]:
    """The research note's run settings: {"docker": bool, "image": str, "script": str}."""
    runner = (_read_hub(root) or {}).get("runner")
    return runner if isinstance(runner, dict) else {}


def _docker_settings(root: str, image: Optional[str], script: Optional[str], script_file: Optional[str], host: bool,
                     exec_container: Optional[str] = None, workdir: Optional[str] = None, as_user: bool = True) -> Optional[Dict[str, Any]]:
    """How to run in a container: an image with the default script, the person's script text, a
    run script already on this machine (run in place), or inside a container that is already there
    (docker exec). None: on this machine itself."""
    if host:
        return None
    if image is None and script is None and script_file is None and exec_container is None:
        note = note_runner(root)
        if not note.get("docker"):
            return None
        use = str(note.get("use") or ("text" if note.get("script") else "default"))
        if use == "exec":
            exec_container = str(note.get("container") or "")
            workdir = str(note.get("workdir") or "")
            as_user = as_user and note.get("asUser") is not False  # --container-user wins
            if not exec_container:
                raise SystemExit(_say("연구노트에 컨테이너 이름이 비어 있어요.", "The research note's container name is empty."))
        image = str(note.get("image") or "")
        script = str(note.get("script") or "") if use == "text" else ""
        script_file = str(note.get("scriptFile") or "") if use == "file" else None
        if use == "file" and not script_file:
            raise SystemExit(_say("연구노트에 실행 스크립트 파일 경로가 비어 있어요.", "The research note's run script path is empty."))
    if exec_container is not None:
        name = exec_container.strip()
        wd = (workdir or "").strip()
        if not CONTAINER_RE.match(name):
            raise SystemExit(_say(f"컨테이너 이름이 올바르지 않아요: {name!r}", f"Not a container name: {name!r}"))
        if wd and (not wd.startswith("/") or "\n" in wd or len(wd) > 500):
            raise SystemExit(_say("컨테이너 안의 경로는 /로 시작해야 해요.", "The path inside the container has to start with /."))
        return {"image": "", "script": "", "file": "", "exec": name, "workdir": wd, "asUser": bool(as_user)}
    image = (image or "").strip()
    script = (script or "").strip()
    path = ""
    if script_file:
        path = os.path.expanduser(script_file.strip())
        path = os.path.normpath(path if os.path.isabs(path) else os.path.join(root, path))
        if not os.path.isfile(path):
            raise SystemExit(_say(f"실행 스크립트 파일이 없어요: {path}", f"No run script file at {path}"))
    if image and not DOCKER_IMAGE_RE.match(image):
        raise SystemExit(_say(f"도커 이미지 이름이 올바르지 않아요: {image!r}", f"Not a docker image name: {image!r}"))
    if not image and not script and not path:
        raise SystemExit(_say("도커로 실행하려면 이미지 이름(또는 실행 스크립트)이 필요해요.",
                              "Running in docker needs an image name (or a run script)."))
    if len(script) > DOCKER_SCRIPT_MAX:
        raise SystemExit(_say("실행 스크립트가 너무 길어요.", "The run script is too long."))
    return {"image": image, "script": script, "file": path, "exec": ""}


def start_job(
    command: List[str],
    root: Optional[str] = None,
    version: Optional[str] = None,
    title: Optional[str] = None,
    author: Optional[str] = None,
    gpu: Optional[str] = None,
    cwd: Optional[str] = None,
    docker_image: Optional[str] = None,
    docker_script: Optional[str] = None,
    host: bool = False,
    docker_script_file: Optional[str] = None,
    docker_exec: Optional[str] = None,
    docker_workdir: Optional[str] = None,
    container_user: bool = False,
    trial: bool = False,
    person: bool = False,
) -> Dict[str, Any]:
    """Starts `command` under a detached supervisor and returns its job record. In a container when
    a docker image or run script is given, or (unless `host`) when the research note's run settings
    say so (project.rnote "runner"), so an agent's runs use the same environment as the button's."""
    root = root or find_root()
    d = _ensure(root)
    os.makedirs(d["jobs"], exist_ok=True)
    _jobs_gitignore(d["jobs"])
    docker = _docker_settings(root, docker_image, docker_script, docker_script_file, host, docker_exec, docker_workdir, not container_user)
    exec_info: Dict[str, Any] = {}
    if docker and docker["exec"]:
        # checked before anything starts: the container is there and can see the project
        info = _container_info(docker["exec"])
        exec_info = {"image": info["image"], "workdir": docker["workdir"] or _container_workdir(root, info, docker["exec"])}
    if not command and not (docker and docker["file"]):  # a script file may hold the whole run
        raise SystemExit(_say("실행할 명령이 없어요: rnote.py run -- python train.py ...",
                              "Nothing to run: rnote.py run -- python train.py ..."))
    shell = len(command) == 1 and any(c.isspace() for c in command[0])
    if trial:
        vid = None  # a trial (smoke test) belongs to no version and locks nothing
    else:
        vid = version or os.environ.get("RNOTE_VERSION")
        vid = _version_for_run(root, normalize_id(vid) if vid else None, title or "")
    stamp = _dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    job_id = f"j-{stamp}-{uuid.uuid4().hex[:6]}"
    try:
        import shlex

        line = command[0] if shell else shlex.join(command)
    except Exception:
        line = " ".join(command)
    run_command = line
    if not command and docker:
        line = f"bash {docker['file']}"
    job: Dict[str, Any] = {
        "schema": JOB_SCHEMA,
        "id": job_id,
        "status": "starting",
        "version": vid,
        "title": (title or "").strip()[:200],
        "author": (author or ("" if person else _agent_caller())).strip()[:40],
        "command": command,
        "shell": shell,
        "commandLine": line,
        "runCommand": run_command,
        "cwd": os.path.abspath(cwd or os.getcwd()),
        "gpu": (gpu or "").strip(),
        "log": os.path.relpath(_job_path(root, job_id, "log"), root),
        "createdAt": _now(),
        "startedAt": None,
        "endedAt": None,
        "exitCode": None,
        "pid": None,
        "supervisorPid": None,
        "heartbeatAt": _now(),
        "metrics": {},
        "runs": [],
        "tail": "",
    }
    if trial:
        job["trial"] = True
    config = _note_config(root)
    if config:
        # the hyperparameters as they were when it started (the file may change before the next run)
        try:
            with open(os.path.join(root, config), encoding="utf-8") as f:
                job["config"] = {"file": config, "text": f.read(CONFIG_MAX)}
        except (OSError, UnicodeDecodeError):
            pass
    if docker and docker["exec"]:
        job["docker"] = {"image": exec_info["image"], "container": docker["exec"], "exec": True,
                         "workdir": exec_info["workdir"], "asUser": docker["asUser"]}
        with open(_job_path(root, job_id, "sh"), "w", encoding="utf-8", newline="\n") as f:
            f.write("#!/usr/bin/env bash\n" + EXEC_SCRIPT)
    elif docker and docker["file"]:
        # the person's own script, run where it is (it may use files beside it)
        job["docker"] = {"image": docker["image"], "container": f"rnote-{job_id}", "custom": True, "scriptFile": docker["file"]}
    elif docker:
        job["docker"] = {"image": docker["image"], "container": f"rnote-{job_id}", "custom": bool(docker["script"])}
        with open(_job_path(root, job_id, "sh"), "w", encoding="utf-8", newline="\n") as f:
            f.write("#!/usr/bin/env bash\n" + (docker["script"] or DOCKER_SCRIPT).rstrip() + "\n")
    if vid:
        _lock_for_run(root, vid)  # the draft becomes this version for good (its code kept)
    _write_json(_job_path(root, job_id), job)
    if host or docker_image is not None or docker_script is not None or docker_script_file is not None or docker_exec is not None:
        try:
            _remember_runner(root, docker)
        except Exception:
            pass  # the run matters more than the note's settings
    if not trial:
        try:
            _update_hub(root, lambda hub: hub.pop("nextRun", None) is not None)  # the prepared run has started
        except Exception:
            pass
    log = open(_job_path(root, job_id, "log"), "ab")
    kwargs: Dict[str, Any] = {"stdin": subprocess.DEVNULL, "stdout": log, "stderr": subprocess.STDOUT, "cwd": root, "close_fds": True}
    if os.name == "nt":
        kwargs["creationflags"] = getattr(subprocess, "DETACHED_PROCESS", 0x8) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x200)
    else:
        kwargs["start_new_session"] = True
    me = os.path.abspath(__file__)
    try:
        sup = subprocess.Popen([sys.executable, me, "--root", root, "_supervise", job_id], **kwargs)
    finally:
        log.close()
    job["supervisorPid"] = sup.pid
    # the supervisor writes the record from here on; wait a moment to report how the start went,
    # including a command that fails at once (a typo in it, a missing file)
    deadline = time.time() + 5
    settle: Optional[float] = None
    while time.time() < deadline:
        try:
            cur = _read_json(_job_path(root, job_id))
            status = cur.get("status")
            if status in JOB_DONE:
                return cur
            if status == "running" and settle is None:
                settle = time.time() + 3
            if settle is not None and time.time() >= settle:
                return cur
        except Exception:
            pass
        if sup.poll() is not None and settle is None:
            break
        time.sleep(0.2)
    try:
        return _read_json(_job_path(root, job_id))
    except Exception:
        return job


def _docker(args: List[str]) -> None:
    """A docker command on the side (stopping a container); never waited for, never fatal."""
    try:
        subprocess.Popen(["docker", *args], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception:
        pass


def _group_alive(pgid: int) -> bool:
    try:
        os.killpg(pgid, 0)
    except OSError:
        return False
    return True


def _kill(proc: "subprocess.Popen[bytes]", hard: bool) -> None:
    try:
        if os.name == "nt":
            if hard:
                subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True)
            else:
                import signal

                proc.send_signal(signal.CTRL_BREAK_EVENT)
        else:
            import signal

            os.killpg(proc.pid, signal.SIGKILL if hard else signal.SIGTERM)
    except Exception:
        try:
            proc.kill() if hard else proc.terminate()
        except Exception:
            pass


def supervise(job_id: str, root: Optional[str] = None) -> int:
    """Runs a job's command to the end, keeping its record (and project.rnote) current."""
    root = root or find_root()
    path = _job_path(root, _check_job_id(job_id))
    job = _read_json(path)
    stop_file = _job_path(root, job_id, "stop")
    env = dict(os.environ)
    env.update({"RNOTE_JOB": job_id, "RNOTE_ROOT": root, "PYTHONUNBUFFERED": "1"})
    if job.get("trial"):
        env["RNOTE_TRIAL"] = "1"
    if job.get("version"):
        env["RNOTE_VERSION"] = job["version"]
    docker = job.get("docker") if isinstance(job.get("docker"), dict) else None
    if docker and docker.get("exec"):
        env.update({"RNOTE_EXEC_CONTAINER": docker["container"], "RNOTE_WORKDIR": docker["workdir"],
                    "RNOTE_PIDFILE": _exec_pidfile(job_id), "RNOTE_CUDA": str(job.get("gpu") or ""),
                    "RNOTE_EXEC_USER": f"{os.getuid()}:{os.getgid()}" if docker.get("asUser") and hasattr(os, "getuid") else "",
                    "RNOTE_COMMAND": job.get("runCommand", job.get("commandLine")) or "", "RNOTE_VERSION": job.get("version") or ""})
    elif docker:
        gpu = str(job.get("gpu") or "")
        env.update({"RNOTE_IMAGE": docker.get("image") or "", "RNOTE_COMMAND": job.get("runCommand", job.get("commandLine")) or "",
                    "RNOTE_GPUS": f'"device={gpu}"' if gpu else "all", "RNOTE_CONTAINER": docker["container"],
                    "RNOTE_PROJECT": root, "RNOTE_VERSION": job.get("version") or ""})
    elif job.get("gpu"):
        env["CUDA_VISIBLE_DEVICES"] = job["gpu"]
    log = open(_job_path(root, job_id, "log"), "ab")
    kwargs: Dict[str, Any] = {"stdin": subprocess.DEVNULL, "stdout": log, "stderr": subprocess.STDOUT,
                              "cwd": job.get("cwd") or root, "env": env, "shell": bool(job.get("shell")) and not docker}
    if os.name == "nt":
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x200)
    else:
        kwargs["start_new_session"] = True  # its own group, so a stop reaches its workers too
    job["supervisorPid"] = os.getpid()
    try:
        if docker and docker.get("scriptFile"):
            import shlex

            # the command also comes as arguments, for scripts that end in "$@"
            words = shlex.split(job["command"][0]) if job.get("shell") else list(job.get("command") or [])
            cmd: Any = ["bash", docker["scriptFile"], *words]
            kwargs["cwd"] = root
        elif docker:
            cmd = ["bash", _job_path(root, job_id, "sh")]
            kwargs["cwd"] = root
        else:
            cmd = job["command"][0] if job.get("shell") else job["command"]
        proc = subprocess.Popen(cmd, **kwargs)
    except Exception as exc:
        log.close()
        job.update(status="failed", endedAt=_now(), note=f"{type(exc).__name__}: {exc}"[:500], heartbeatAt=_now())
        _write_json(path, job)
        _mirror_jobs(root, [job])
        return 1
    log.close()
    job.update(status="running", pid=proc.pid, startedAt=_now(), heartbeatAt=_now())
    _write_json(path, job)
    _mirror_jobs(root, [job])

    hub_path = _hub_path(root)
    hub_seen = None
    stop_at: Optional[float] = None
    killed = False
    last_beat = last_hub = time.time()
    shown: Any = (job["metrics"], job["tail"], None)
    while True:
        code = proc.poll()
        if code is not None:
            break
        time.sleep(1.0)
        now = time.time()
        # a stop asked for: a file (rnote.py stop) or the research note (project.rnote)
        if stop_at is None:
            wanted = os.path.exists(stop_file)
            try:
                m = os.stat(hub_path).st_mtime_ns
            except OSError:
                m = None
            if not wanted and m != hub_seen:
                hub_seen = m
                wanted = m is not None and _hub_stop(root, job_id)
            if wanted:
                stop_at = now
                job["stopRequestedAt"] = _now()
                if docker and docker.get("exec"):
                    # only the run inside; the docker exec client ends with it, the container stays
                    _docker(["exec", "-u", "0", docker["container"], "sh", "-c", EXEC_KILL, _exec_pidfile(job_id), "TERM"])
                else:
                    _kill(proc, hard=False)
                    if docker:
                        _docker(["stop", "-t", str(STOP_GRACE_S - 5), docker["container"]])
                last_beat = 0
        elif not killed and now - stop_at > STOP_GRACE_S:
            killed = True
            if docker and docker.get("exec"):
                _docker(["exec", "-u", "0", docker["container"], "sh", "-c", EXEC_KILL, _exec_pidfile(job_id), "KILL"])
            elif docker:
                _docker(["kill", docker["container"]])
            _kill(proc, hard=True)
        if now - last_beat >= JOB_BEAT_S:
            last_beat = now
            runs = _job_runs(root, job)
            job["runs"] = [r["id"] for r in runs]
            job["metrics"] = _run_metrics(runs[-1]) if runs else {}
            if runs and not job.get("version"):
                job["version"] = runs[-1].get("version")
            job["tail"] = _tail(_job_path(root, job_id, "log"))
            job["heartbeatAt"] = _now()
            _write_json(path, job)
            view = (job["metrics"], job["tail"], job.get("stopRequestedAt"))
            changed = view != shown
            stop_news = shown is not None and view[2] != shown[2]
            if (changed and now - last_hub >= HUB_EVERY_S) or stop_news or now - last_hub >= HUB_BEAT_S:
                shown, last_hub = view, now
                _mirror_jobs(root, [job])
    # the command's own processes (a shell's child, data workers) may still be closing their records
    if os.name != "nt":
        limit = time.time() + (max(5.0, STOP_GRACE_S - (time.time() - stop_at)) if stop_at is not None else 10.0)
        while _group_alive(proc.pid) and time.time() < limit:
            time.sleep(0.3)
        if stop_at is not None and _group_alive(proc.pid):
            _kill(proc, hard=True)
    runs = _job_runs(root, job)
    status = "stopped" if stop_at is not None else ("finished" if code == 0 else "failed")
    for run in runs:  # a run its process could not close (killed) is closed here
        if run.get("status") == "running":
            run["status"] = "interrupted" if status == "stopped" else ("unknown" if code == 0 else "failed")
            run["endedAt"] = _now()
            try:
                _write_json(os.path.join(_dirs(root)["runs"], f"{run['id']}.json"), run)
            except Exception:
                pass
    job.update(status=status, exitCode=code, endedAt=_now(), heartbeatAt=_now(),
               runs=[r["id"] for r in runs], metrics=_run_metrics(runs[-1]) if runs else {},
               tail=_tail(_job_path(root, job_id, "log")))
    if runs and not job.get("version"):
        job["version"] = runs[-1].get("version")
    _write_json(path, job)
    _mirror_jobs(root, [job])
    if job.get("version"):
        try:
            _settle_version(root, job["version"], job_id, status)
        except Exception as exc:
            print(f"rnote: version status not updated ({exc})", file=sys.stderr)
    if runs:
        _refresh_bundle(root, force=True)
    try:
        os.remove(stop_file)
    except OSError:
        pass
    return 0


def stop_job(job_id: str, root: Optional[str] = None) -> Dict[str, Any]:
    """Asks a running job to stop (its runner ends it: politely, then by force after a while)."""
    root = root or find_root()
    job = _check_lost(root, get_job(job_id, root))
    if job.get("status") in JOB_DONE:
        return job
    with open(_job_path(root, job["id"], "stop"), "w", encoding="utf-8") as f:
        f.write(_now() + "\n")
    return job


def wait_job(job_id: str, root: Optional[str] = None, minutes: float = 5.0) -> Dict[str, Any]:
    """Waits up to `minutes` for a job to end; returns its record either way. For short checks:
    a long run is followed by its record (or the research note), not by an agent waiting."""
    root = root or find_root()
    deadline = time.time() + max(0.0, minutes) * 60
    while True:
        job = _check_lost(root, get_job(job_id, root))
        if job.get("status") in JOB_DONE or time.time() >= deadline:
            return job
        time.sleep(min(5.0, max(0.2, deadline - time.time())))


def _job_line(job: Dict[str, Any]) -> str:
    parts = [f"{job['id']} [{job.get('status')}]"]
    if job.get("trial"):
        parts.append(_say("(시험)", "(trial)"))
    if job.get("version"):
        parts.append(job["version"])
    if job.get("title"):
        parts.append(job["title"])
    line = " ".join(parts)
    if job.get("metrics"):
        line += f"  | {_fmt_metrics(job['metrics'])}"
    elif job.get("status") in JOB_DONE and job.get("exitCode") not in (None, 0):
        line += f"  | exit {job['exitCode']}"
    return line


# ---------------------------------------------------------------------------- CLI


def _parse_kv(items: Optional[List[str]]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for item in items or []:
        if "=" not in item:
            raise SystemExit(f"rnote: expected key=value, got {item!r}")
        k, v = item.split("=", 1)
        try:
            out[k.strip()] = json.loads(v)
        except ValueError:
            out[k.strip()] = v.strip()
    return out


def _fmt_metrics(m: Dict[str, Any], limit: int = 4) -> str:
    parts = []
    for k, v in list(m.items())[:limit]:
        parts.append(f"{k} {v:.4g}" if isinstance(v, float) else f"{k} {v}")
    return ", ".join(parts)


def _hparam_diff(old: Dict[str, Any], new: Dict[str, Any]) -> List[str]:
    lines = []
    for k in sorted(set(old) | set(new)):
        if k not in old:
            lines.append(f"+ {k} = {new[k]}")
        elif k not in new:
            lines.append(f"- {k} (was {old[k]})")
        elif old[k] != new[k]:
            lines.append(f"~ {k}: {old[k]} → {new[k]}")
    return lines


def _run_summary(run: Dict[str, Any]) -> str:
    final = run.get("final") or {}
    if not final and run.get("metrics"):
        final = {k: v for k, v in run["metrics"][-1].items() if k not in ("t",)}
    return f"{run['id']} [{run.get('status')}] {_fmt_metrics(final)}"


def cmd_list(args: argparse.Namespace) -> None:
    versions = list_versions(args.root)
    if not versions:
        print("(no versions yet: python .rnote/rnote.py new --title ...)")
        return
    runs = list_runs(args.root)
    by_v: Dict[str, List[Dict[str, Any]]] = {}
    for r in runs:
        by_v.setdefault(r.get("version"), []).append(r)
    prev: Dict[str, Any] = {}
    for v in versions:
        diff = _hparam_diff(prev, v.get("hparams") or {}) if prev else []
        metrics = v.get("metrics") or {}
        if not metrics and by_v.get(v["id"]):
            last = by_v[v["id"]][-1]
            metrics = last.get("final") or {}
        line = f"{v['id']} [{v.get('status')}] {v.get('title')}"
        if metrics:
            line += f"  | {_fmt_metrics(metrics)}"
        if diff:
            line += f"  | hparams: {'; '.join(diff[:3])}{' …' if len(diff) > 3 else ''}"
        print(line)
        prev = v.get("hparams") or {}


def cmd_show(args: argparse.Namespace) -> None:
    v = get_version(args.id, args.root) if args.id else latest_version(args.root)
    if not v:
        print("(no versions yet)")
        return
    if args.json:
        print(json.dumps(v, ensure_ascii=False, indent=2))
        return
    parent = get_version(v["parent"], args.root) if v.get("parent") else None
    print(f"# {v['id']} — {v.get('title')}  [{v.get('status')}]")
    print(f"created {v.get('createdAt')} by {v.get('author')}; parent {v.get('parent') or '-'}")
    for key, label in (("idea", "Idea / hypothesis"), ("summary", "Summary"), ("result", "Result")):
        if v.get(key):
            print(f"\n## {label}\n{v[key]}")
    if v.get("changes"):
        print("\n## Changes")
        for c in v["changes"]:
            print(f"- {c['file'] + ': ' if c.get('file') else ''}{c.get('what')}")
    if v.get("hparams"):
        print("\n## Hyperparameters")
        diff = _hparam_diff((parent or {}).get("hparams") or {}, v["hparams"]) if parent else []
        for k, val in v["hparams"].items():
            print(f"- {k} = {val}")
        if diff:
            print("\nvs parent:\n" + "\n".join(diff))
    if v.get("dataflow"):
        print("\n## Data flow\n" + " → ".join(s.get("label", "") for s in v["dataflow"]))
    runs = list_runs(args.root, v["id"])
    if runs:
        print("\n## Runs")
        for r in runs:
            print("- " + _run_summary(r))
        arch = next((r.get("architecture") for r in reversed(runs) if r.get("architecture")), None)
        if arch:
            print(f"\nModel {arch.get('modelClass')}: {arch.get('totalParams'):,} params, {len(arch.get('nodes', []))} nodes")
    if v.get("metrics"):
        print("\n## Metrics\n" + _fmt_metrics(v["metrics"], 20))
    git = v.get("git") or {}
    if git.get("diffStat"):
        print("\n## Git diff vs parent\n" + git["diffStat"])


def _version_fields(args: argparse.Namespace) -> Dict[str, Any]:
    fields: Dict[str, Any] = {}
    if args.json_data:
        data = json.loads(args.json_data)
        if not isinstance(data, dict):
            raise SystemExit("rnote: --json must be an object")
        fields.update(data)
    for key in ("title", "idea", "summary", "result", "status", "author"):
        if getattr(args, key, None) is not None:
            fields[key] = getattr(args, key)
    if args.change:
        fields["changes"] = list(fields.get("changes") or []) + args.change
    if args.hparam:
        fields["hparams"] = {**(fields.get("hparams") or {}), **_parse_kv(args.hparam)}
    if args.metric:
        fields["metrics"] = {**(fields.get("metrics") or {}), **_parse_kv(args.metric)}
    if args.flow:
        fields["dataflow"] = args.flow
    if args.tag:
        fields["tags"] = args.tag
    return fields


def cmd_new(args: argparse.Namespace) -> None:
    _person_only(args.root, args.person, "new")
    fields = _version_fields(args)
    if not fields.get("title"):
        raise SystemExit("rnote: --title is required")
    known = {"title", "idea", "summary", "changes", "hparams", "dataflow", "architecture", "status", "author",
             "parent", "result", "metrics", "tags"}
    extra = {k: v for k, v in fields.items() if k not in known}
    kwargs = {k: v for k, v in fields.items() if k in known}
    if args.parent:
        kwargs["parent"] = args.parent
    rec = new_version(root=args.root, extra=extra, **kwargs)
    print(f"created {rec['id']}: {rec['title']}  ({os.path.join('.rnote', 'versions', rec['id'] + '.json')})")


def cmd_update(args: argparse.Namespace) -> None:
    fields = _version_fields(args)
    rec = update_version(args.id, root=args.root, refresh_git=args.refresh_git, **fields)
    _drop_notes(args.root, rec["id"], [k for k in ("title", "idea") if k in fields])
    print(f"updated {rec['id']}: {rec['title']} [{rec['status']}]")


def _drop_notes(root: str, vid: str, keys: List[str]) -> None:
    """A title or idea written with `update` is the newest word: what the note held for it typed
    earlier must not show over it, or replace it when training starts."""
    if not keys:
        return

    def change(hub: Dict[str, Any]) -> bool:
        notes = hub.get("versionNotes")
        mine = notes.get(vid) if isinstance(notes, dict) else None
        if not isinstance(mine, dict) or not any(k in mine for k in keys):
            return False
        for k in keys:
            mine.pop(k, None)
        if not mine:
            notes.pop(vid, None)
        return True

    try:
        _update_hub(root, change)
    except Exception:
        pass


def cmd_runs(args: argparse.Namespace) -> None:
    for r in list_runs(args.root, args.version):
        print(f"{r.get('version')}  " + _run_summary(r))


def cmd_init(args: argparse.Namespace) -> None:
    d = _ensure(args.root)
    write_bundle(args.root)
    print(f"ready: {d['base']}")


RULES_START = "<!-- rnote:start"
RULES_END = "<!-- rnote:end -->"
# the plugin was called DL Version Tracker (".dlvt"); its rules block and folder are migrated
LEGACY_NAME = "dlvt"
LEGACY_RULES = ("<!-- " + LEGACY_NAME + ":start", "<!-- " + LEGACY_NAME + ":end -->")


def with_rules(existing: Optional[str], block: str) -> str:
    """Replaces (or appends) the marked Research Note block in CLAUDE.md / AGENTS.md."""
    block = block.rstrip()
    if not existing or not existing.strip():
        return block + "\n"
    for start_mark, end_mark in ((RULES_START, RULES_END), LEGACY_RULES):
        start, end = existing.find(start_mark), existing.find(end_mark)
        if start != -1 and end > start:
            return existing[:start] + block + existing[end + len(end_mark):]
    return existing.rstrip() + "\n\n" + block + "\n"


def _in_git(root: str) -> bool:
    """Whether a git repository holds `root`. Looks for .git itself: git also fails in a repository
    it doesn't trust, and that one must not get another inside."""
    d = os.path.realpath(root)
    while True:
        if os.path.exists(os.path.join(d, ".git")):
            return True
        up = os.path.dirname(d)
        if up == d:
            return False
        d = up


def start_git(root: str, ignore: str = "") -> bool:
    """Starts a git repository in a project without one, since every version keeps its code there,
    with a .gitignore for data and outputs (the file `ignore`) when it has none. Commits nothing."""
    real = os.path.realpath(root)
    if _in_git(real) or real in (os.path.dirname(real), os.path.realpath(os.path.expanduser("~"))):
        return False
    if _git(real, "init", "-q") is None:
        return False
    target = os.path.join(real, ".gitignore")
    if os.path.exists(ignore) and not os.path.exists(target):
        with open(ignore, "r", encoding="utf-8") as f, open(target, "w", encoding="utf-8") as g:
            g.write(f.read())
    return True


def install(root: str, agent_files: bool = True, lang: Optional[str] = None, git: bool = True) -> List[str]:
    """Sets a project up: .rnote/ with this helper, the agent guide, the records in the note and,
    optionally, the rules block in CLAUDE.md and AGENTS.md and a git repository when there is none.
    Never touches existing records."""
    root = os.path.abspath(root)
    done = []
    legacy = os.path.join(root, "." + LEGACY_NAME)
    if os.path.isdir(legacy) and not os.path.exists(os.path.join(root, ".rnote")):
        os.rename(legacy, os.path.join(root, ".rnote"))
        for old in (LEGACY_NAME + ".py", "dashboard." + LEGACY_NAME):
            stale = os.path.join(root, ".rnote", old)
            if os.path.exists(stale):
                os.remove(stale)
        done.append(f".{LEGACY_NAME}/ → .rnote/ (records kept)")
    d = _ensure(root)
    here = os.path.abspath(__file__)
    target = os.path.join(d["base"], "rnote.py")
    if os.path.abspath(target) != here:
        with open(here, "r", encoding="utf-8") as f:
            code = f.read()
        with open(target, "w", encoding="utf-8") as f:
            f.write(code)
        done.append(".rnote/rnote.py")
    lang = lang if lang in LANGS else default_lang()
    templates = os.path.join(os.path.dirname(here), "..", "templates", lang)
    guide = os.path.join(templates, "AGENT_GUIDE.md")
    rules = os.path.join(templates, "agent-rules.md")
    if os.path.exists(guide):
        with open(guide, "r", encoding="utf-8") as f:
            text = f.read()
        with open(os.path.join(d["base"], "AGENT_GUIDE.md"), "w", encoding="utf-8") as f:
            f.write(text)
        done.append(".rnote/AGENT_GUIDE.md")
    paper_guide = os.path.join(templates, "PAPER_GUIDE.md")
    if os.path.exists(paper_guide):
        with open(paper_guide, "r", encoding="utf-8") as f:
            text = f.read()
        with open(os.path.join(d["base"], "PAPER_GUIDE.md"), "w", encoding="utf-8") as f:
            f.write(text)
        done.append(".rnote/PAPER_GUIDE.md")
    repo = os.path.join(os.path.dirname(here), "..")
    for stage in SKILL_STAGES:
        if stage == "paper":
            continue
        src = (os.path.join(repo, "skills", "data-flow", "SKILL.ko.md" if lang == "ko" else "SKILL.md") if stage == "design"
               else os.path.join(templates, "skills", stage + ".md"))
        if os.path.exists(src):
            os.makedirs(os.path.join(d["base"], "skills"), exist_ok=True)
            with open(src, "r", encoding="utf-8") as f:
                text = f.read()
            with open(os.path.join(d["base"], "skills", stage + ".md"), "w", encoding="utf-8") as f:
                f.write(text)
            done.append(f".rnote/skills/{stage}.md")
    ignore = os.path.join(d["base"], ".gitignore")
    if not os.path.exists(ignore):
        with open(ignore, "w", encoding="utf-8") as f:
            f.write("*.tmp\n")
    if agent_files and os.path.exists(rules):
        with open(rules, "r", encoding="utf-8") as f:
            block = f.read()
        for name in ("CLAUDE.md", "AGENTS.md"):
            path = os.path.join(root, name)
            current = None
            if os.path.exists(path):
                with open(path, "r", encoding="utf-8") as f:
                    current = f.read()
            new = with_rules(current, block)
            if new != current:
                with open(path, "w", encoding="utf-8") as f:
                    f.write(new)
                done.append(name)
    if git and start_git(root, os.path.join(repo, "templates", "project.gitignore")):
        done.append("git init")
    write_bundle(root)
    return done


def cmd_install(args: argparse.Namespace) -> None:
    done = install(args.project, agent_files=not args.no_agent_files, lang=args.lang, git=not args.no_git)
    print(f"Research Note set up in {os.path.abspath(args.project)}:")
    for item in done:
        print(f"  - {item}")
    print(_say("Orca에서 .rnote/project.rnote(연구노트)를 열고 실험 탭을 보세요.",
               "Open .rnote/project.rnote (the research note) in Orca and look at the Experiments tab.", args.lang))


def project_top(root: str) -> str:
    """The project a note belongs to: the folder whose .rnote/notes.json lists this one, else the
    note's own folder (the top note)."""
    root = os.path.abspath(root)
    probe = os.path.dirname(root)
    while True:
        if os.path.isfile(os.path.join(probe, ".rnote", NOTES_FILE)):
            rel = os.path.relpath(root, probe).replace(os.sep, "/")
            if any(n["dir"] == rel for n in read_notes(probe)):
                return probe
        parent = os.path.dirname(probe)
        if parent == probe:
            return root
        probe = parent


def create_note(top: str, folder: str, title: str = "", lang: Optional[str] = None) -> str:
    """Starts a note in a folder of the project (made when missing; one holding code is fine):
    its research note file, the helper and guides in its .rnote/, and a line in the registry."""
    top = os.path.abspath(top)
    d = clean_note_dir(folder)
    problem = note_dir_problem(d, [n["dir"] for n in read_notes(top)])
    if not problem and os.path.exists(os.path.join(top, *d.split("/"), ".rnote", HUB_FILE)):
        problem = "taken"
    if problem:
        raise SystemExit({
            "bad": _say(f'"{folder}"은(는) 노트 폴더로 쓸 수 없어요. 영문·숫자·_·-·.로 된 프로젝트 안의 폴더(최대 3단계)를 적어 주세요.',
                        f'"{folder}" can\'t be a note folder: use a folder inside the project made of letters, digits, _, - and . (up to 3 levels).', lang),
            "taken": _say(f"{d}/ 에는 이미 연구노트가 있어요.", f"{d}/ already has a research note.", lang),
            "nested": _say(f"{d}/ 은(는) 다른 노트 폴더와 겹쳐요.", f"{d}/ overlaps another note's folder.", lang),
        }[problem])
    target = os.path.join(top, *d.split("/"))
    os.makedirs(target, exist_ok=True)
    real_top = os.path.realpath(top)
    if not os.path.realpath(target).startswith(real_top + os.sep):
        raise SystemExit(_say(f"{d}/ 이(가) 프로젝트 바깥을 가리켜요.", f"{d}/ points outside the project.", lang))
    os.makedirs(os.path.join(target, ".rnote"), exist_ok=True)
    created = _dt.datetime.now(_dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    hub: Dict[str, Any] = {"schema": "rnote.project/1"}
    if title.strip():
        hub["title"] = title.strip()[:200]
    hub.update({"createdAt": created, "dir": d})
    fd = os.open(os.path.join(target, ".rnote", HUB_FILE), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(json.dumps(hub, ensure_ascii=False))
    install(target, agent_files=False, lang=lang)
    # a project's copy of this file has no templates beside it: the guides come from the top note
    src, dst = _dirs(top)["base"], os.path.join(target, ".rnote")
    for dirpath, _subdirs, files in os.walk(os.path.join(src, "skills")):
        for name in files:
            rel = os.path.relpath(os.path.join(dirpath, name), src)
            if name.endswith(".md") and not os.path.exists(os.path.join(dst, rel)):
                os.makedirs(os.path.dirname(os.path.join(dst, rel)), exist_ok=True)
                shutil.copyfile(os.path.join(src, rel), os.path.join(dst, rel))
    for name in ("AGENT_GUIDE.md", "PAPER_GUIDE.md"):
        if os.path.exists(os.path.join(src, name)) and not os.path.exists(os.path.join(dst, name)):
            shutil.copyfile(os.path.join(src, name), os.path.join(dst, name))
    os.makedirs(os.path.join(target, "paper"), exist_ok=True)
    notes = [n for n in read_notes(top) if n["dir"] != d] + [{"dir": d, "title": title.strip()[:200], "createdAt": created}]
    _ensure(top)
    _write_json(os.path.join(_dirs(top)["base"], NOTES_FILE), {"schema": NOTES_SCHEMA, "notes": notes[-NOTES_MAX:]})
    return d


def move_note(top: str, folder: str, lang: Optional[str] = None) -> str:
    """Moves the project's top note into a folder of it, before any training: the note file, its
    documents and media, and its paper folder. Versions are tied to the code where they trained, so
    a note with records stays. What is left at the top points to the folder, so a screen or an agent
    still using the old place finds (or stops at) it."""
    top = os.path.abspath(top)
    d = clean_note_dir(folder)
    hub = _read_hub(top)
    if hub is None or hub.get("movedTo"):
        raise SystemExit(_say("프로젝트 맨 위에 옮길 연구노트가 없어요.", "There is no research note at the top of the project to move.", lang))
    base = _dirs(top)["base"]
    if hub.get("jobs") or any(n.endswith(".json") for k in ("versions", "runs") if os.path.isdir(os.path.join(base, k))
                              for n in os.listdir(os.path.join(base, k))):
        raise SystemExit(_say("이미 버전이나 학습 기록이 있는 노트는 옮길 수 없어요. 기록이 지금 위치의 코드에 묶여 있어요.",
                              "A note with versions or runs can't move: its records are tied to the code where it is.", lang))
    problem = note_dir_problem(d, [n["dir"] for n in read_notes(top)])
    target = os.path.join(top, *(d or "x").split("/"))
    dst = os.path.join(target, ".rnote")
    if not problem and os.path.lexists(dst):
        problem = "taken"
    if not problem and not os.path.realpath(target).startswith(os.path.realpath(top) + os.sep):
        problem = "bad"
    if problem:
        raise SystemExit({
            "bad": _say(f'"{folder}"은(는) 노트 폴더로 쓸 수 없어요.', f'"{folder}" can\'t be a note folder.', lang),
            "taken": _say(f"{d}/ 에는 이미 연구노트가 있어요.", f"{d}/ already has a research note.", lang),
            "nested": _say(f"{d}/ 은(는) 다른 노트 폴더와 겹쳐요.", f"{d}/ overlaps another note's folder.", lang),
        }[problem])
    os.makedirs(dst)
    registry = os.path.join(base, NOTES_FILE)
    others = read_notes(top)

    def change(hub: Dict[str, Any]) -> bool:
        # requests, the helper's stamp and the waiting agent belong to the old place
        moved = {k: v for k, v in hub.items() if k not in ("requests", "helper", "listener", "notes", "dir")}
        _write_json(os.path.join(dst, HUB_FILE), {**moved, "dir": d})
        _write_json(registry, {"schema": NOTES_SCHEMA, "notes": (others + [
            {"dir": d, "title": str(hub.get("title") or "")[:200], "createdAt": str(hub.get("createdAt") or "")}])[-NOTES_MAX:]})
        created = _dt.datetime.now(_dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        hub.clear()
        hub.update({"schema": "rnote.project/1", "title": _say(f"{d}/ 로 옮긴 노트", f"Moved to {d}/", lang), "createdAt": created, "movedTo": d})
        return True

    if not _update_hub(top, change):
        shutil.rmtree(dst)
        _write_json(registry, {"schema": NOTES_SCHEMA, "notes": others})
        raise SystemExit(_say("연구노트가 계속 바뀌고 있어서 옮기지 못했어요. 잠시 뒤 다시 해 주세요.",
                              "The note kept changing, so it wasn't moved. Try again in a moment.", lang))
    for name in ("docs", "media"):
        if os.path.isdir(os.path.join(base, name)):
            os.rename(os.path.join(base, name), os.path.join(dst, name))
    if os.path.isdir(os.path.join(top, "paper")) and not os.path.lexists(os.path.join(target, "paper")):
        os.rename(os.path.join(top, "paper"), os.path.join(target, "paper"))
    os.makedirs(os.path.join(target, "paper"), exist_ok=True)
    if os.path.exists(os.path.join(base, "rnote.py")):
        install(target, agent_files=False, lang=lang, git=False)
    return d


def cmd_note(args: argparse.Namespace) -> None:
    """Lists the project's notes, starts one in a folder (note new <folder>), or moves the top one
    into a folder (note move <folder>)."""
    root = os.path.abspath(args.root)
    top = project_top(root)
    if args.action == "new":
        if not args.dir:
            raise SystemExit(_say("폴더를 적어 주세요: rnote.py note new <폴더> --title \"...\"",
                                  "Give the folder: rnote.py note new <folder> --title \"...\"", args.lang))
        d = create_note(top, args.dir, args.title or "", args.lang)
        print(_say(f"{d}/ 에 새 연구노트를 만들었어요. Orca에서 {d}/.rnote/project.rnote 를 열거나 연구노트 패널에서 고르세요.",
                   f"Started a research note in {d}/. Open {d}/.rnote/project.rnote in Orca, or pick it in the Research Note panel.", args.lang))
        return
    if args.action == "move":
        if not args.dir:
            raise SystemExit(_say("폴더를 적어 주세요: rnote.py note move <폴더>", "Give the folder: rnote.py note move <folder>", args.lang))
        d = move_note(top, args.dir, args.lang)
        print(_say(f"프로젝트 맨 위의 연구노트를 {d}/ 로 옮겼어요. 코드는 옮기지 않았어요.",
                   f"Moved the project's top note to {d}/. Code was not moved.", args.lang))
        return
    here = os.path.relpath(root, top).replace(os.sep, "/")
    here = "" if here == "." else here
    top_hub = _read_hub(top) or {}
    rows = [("", str(top_hub.get("title") or ""))] if not top_hub.get("movedTo") and (os.path.exists(_hub_path(top)) or os.path.isdir(_dirs(top)["base"])) else []
    for n in read_notes(top):
        hub = _read_hub(os.path.join(top, *n["dir"].split("/"))) or {}
        rows.append((n["dir"], str(hub.get("title") or n["title"] or "")))
    for d, title in rows:
        mark = "*" if d == here else " "
        where = f"{d}/" if d else _say("(프로젝트 폴더)", "(project folder)")
        print(f"{mark} {where:<28} {title}")
    if len(rows) <= 1:
        print(_say("새 노트: rnote.py note new <폴더> --title \"...\"", "New note: rnote.py note new <folder> --title \"...\""))


def cmd_bundle(args: argparse.Namespace) -> None:
    print(f"wrote {write_bundle(args.root)}")


def _job_cmd(args: argparse.Namespace) -> List[str]:
    cmd = list(args.command or [])
    if cmd and cmd[0] == "--":
        cmd = cmd[1:]
    return cmd


def prepare_run(command: List[str], root: str, title: Optional[str] = None, author: Optional[str] = None,
                gpu: Optional[str] = None, docker_image: Optional[str] = None, docker_script_file: Optional[str] = None,
                host: bool = False, docker_exec: Optional[str] = None, docker_workdir: Optional[str] = None,
                container_user: bool = False) -> Dict[str, Any]:
    """Gets a run ready without starting it: its command, title and GPUs go into the research note's
    start form (project.rnote "nextRun") and an environment said outright becomes the note's run
    settings. The person checks them and presses Start training."""
    if not os.path.exists(_hub_path(root)):
        raise SystemExit(_say("연구노트(.rnote/project.rnote)가 없어요. 연구노트를 먼저 열어 주세요.",
                              "There is no research note (.rnote/project.rnote) here; open the research note first."))
    docker = _docker_settings(root, docker_image, None, docker_script_file, host, docker_exec, docker_workdir, not container_user)
    if not command and not (docker and docker["file"]):
        raise SystemExit(_say("준비할 명령이 없어요: rnote.py prepare -- python train.py ...",
                              "Nothing to prepare: rnote.py prepare -- python train.py ..."))
    shell = len(command) == 1 and any(c.isspace() for c in command[0])
    try:
        import shlex

        line = command[0] if shell else shlex.join(command)
    except Exception:
        line = " ".join(command)
    # the version it will run as, and whether it can (the same checks as run, nothing changed)
    draft = open_draft(root)
    versions = list_versions(root)
    if versions:
        vid = _version_for_run(root, None, title or "")
    else:
        vid = "v001"
    nxt = {"command": line, "title": (title or "").strip()[:200], "gpu": (gpu or "").strip(),
           "version": vid, "by": (author or "").strip()[:40], "at": _now()}
    _update_hub(root, lambda hub: hub.update(nextRun=nxt) or True)
    if host or docker_image is not None or docker_script_file is not None or docker_exec is not None:
        _remember_runner(root, docker)
    nxt["draft"] = bool(draft) or not versions
    return nxt


def cmd_prepare(args: argparse.Namespace) -> None:
    nxt = prepare_run(_job_cmd(args), os.path.abspath(args.root), title=args.title, author=args.author, gpu=args.gpu,
                      docker_image=args.docker_image, docker_script_file=args.docker_script, host=args.host,
                      docker_exec=args.docker_exec, docker_workdir=args.docker_workdir, container_user=args.container_user)
    print(_say(f"실행을 준비했어요 (아직 시작하지 않았어요): {nxt['version']}", f"Run prepared (not started): {nxt['version']}"))
    print(f"  {nxt['command']}" + (f"  [GPU {nxt['gpu']}]" if nxt["gpu"] else ""))
    print("  " + _runner_line(note_runner(args.root)))
    print(_say("연구노트 실험 탭의 학습 시작 칸에 채워졌어요. 연구자가 ▶ 학습 시작을 누르거나, 대화에서 시작해 달라고 하면 rnote.py run 으로 시작해요.",
               "It fills the start form in the research note's Experiments tab. The researcher presses ▶ Start training, or asks for it in the conversation and you start it with rnote.py run."))
    # what the last trial logged, as the start form shows it
    try:
        probe = _read_json(os.path.join(_dirs(args.root)["base"], TRIAL_FILE))
    except Exception:
        probe = None
    if probe:
        check = log_check(args.root, probe, nxt["version"])
        store_log_check(args.root, check)
        print(log_check_text(check))
    else:
        print(_say("기록 점검: 시험 실행이 없어 학습 코드가 무엇을 기록하는지 확인하지 못했어요. run --trial 로 짧게 돌려 보세요.",
                   "Log check: no trial run, so what the training code logs is unchecked. Try a short run --trial."))


def cmd_run(args: argparse.Namespace) -> None:
    job = start_job(_job_cmd(args), args.root, version=args.version, title=args.title, author=args.author, gpu=args.gpu,
                    docker_image=args.docker_image, docker_script=args.docker_script_text, host=args.host,
                    docker_script_file=args.docker_script, docker_exec=args.docker_exec,
                    docker_workdir=args.docker_workdir, container_user=args.container_user, trial=args.trial, person=args.person)
    print(_job_line(job))
    if isinstance(job.get("docker"), dict) and job["docker"].get("exec"):
        print(_say(f"  기존 컨테이너 {job['docker']['container']} 안에서 ({job['docker']['workdir']})",
                   f"  inside the existing container {job['docker']['container']} ({job['docker']['workdir']})"))
    elif isinstance(job.get("docker"), dict):
        print(_say(f"  도커: {job['docker'].get('image') or '(스크립트)'}, 컨테이너 {job['docker']['container']}",
                   f"  docker: {job['docker'].get('image') or '(script)'}, container {job['docker']['container']}"))
    if job.get("status") in JOB_DONE:
        tail = _tail(os.path.join(args.root, job["log"]), lines=20)
        if tail:
            print(tail)
        sys.exit(1 if job.get("status") != "finished" else 0)
    print(_say(
        f"실행기가 따로 돌고 있어요 (이 터미널이나 에이전트가 끝나도 계속돼요).\n"
        f"  상태:  python .rnote/rnote.py job {job['id']}\n"
        f"  출력:  {job['log']}\n"
        f"  중지:  python .rnote/rnote.py stop {job['id']}",
        f"The runner is on its own (it carries on after this terminal or agent ends).\n"
        f"  status: python .rnote/rnote.py job {job['id']}\n"
        f"  output: {job['log']}\n"
        f"  stop:   python .rnote/rnote.py stop {job['id']}"))


def cmd_draft(args: argparse.Namespace) -> None:
    """Opens the next version as a draft (what the note's "New version" does), or discards one."""
    root = os.path.abspath(args.root)
    if args.diff:
        print(draft_changes(root))
        return
    if args.discard:
        _person_only(root, args.person, "discard")
        what = discard_draft(root, normalize_id(args.discard))
        vid = normalize_id(args.discard)
        print(_say(f"초안 {vid}을 {'버렸어요' if what == 'removed' else '버린 버전으로 남겼어요(실행 기록이 있어서)'}. 코드는 그대로예요.",
                   f"Draft {vid} {'removed' if what == 'removed' else 'kept as abandoned (it has runs)'}. The code is as it was."))
        return
    if args.show:
        d = open_draft(root)
        print(d["id"] if d else _say("열린 초안이 없어요.", "No open draft.") if list_versions(root) else
              _say("아직 버전이 없어요. 초안 없이 코드를 준비하세요. 첫 학습을 시작하면 v001이 생겨요.",
                   "No versions yet. Get the code ready without a draft: starting the first training creates v001."))
        return
    rec = new_draft(root, normalize_id(args.source) if args.source else None, args.title or "", args.author or ("" if args.person else _agent_caller()) or "user", args.keep_code)
    restored = rec.get("restored") or {}
    print(_say(f"초안 {rec['id']}을 열었어요 ({rec['parent']}에서 복사).", f"Opened draft {rec['id']} (copied from {rec['parent']})."))
    if restored:
        print(_say(f"코드를 {rec['parent']} 때로 되돌렸어요. 그 전 코드는 {restored['backup']}에 있어요.",
                   f"The code is back as it was in {rec['parent']}; the code before is kept at {restored['backup']}."))
    if args.json:
        print(json.dumps(rec, ensure_ascii=False))


def cmd_ref(args: argparse.Namespace) -> None:
    """Lists references, or records one and where it was used."""
    root = os.path.abspath(args.root)
    fields = {k: getattr(args, k) or "" for k in ("title", "url", "authors", "year", "venue", "doi", "arxiv", "key", "note")}
    if args.verified:
        fields["verified"] = "1"
    if args.action == "list":
        print(refs_text(root, "paper" if args.paper else ("research" if args.research else None)))
        return
    if args.action == "use" and not args.id:
        raise SystemExit(_say("ref use에는 참고문헌 id나 BibTeX 키가 필요해요.", "ref use needs a reference id or BibTeX key."))
    if args.action == "use" and not (args.where or args.what or any(fields.values())):
        raise SystemExit(_say("--where와 --what(또는 고칠 정보)을 적어 주세요.", "Give --where and --what (or details to change)."))
    out = edit_ref(root, fields, "paper" if args.paper else "research", args.where or "", args.what or "", args.id or "")
    print(_say(f"참고문헌을 적었어요: {out.get('id')} {out.get('title')}" if out.get("changed") else f"바뀐 것이 없어요: {out.get('id')} {out.get('title')}",
               f"Recorded the reference: {out.get('id')} {out.get('title')}" if out.get("changed") else f"Nothing changed: {out.get('id')} {out.get('title')}"))


# ---------------------------------------------------------------------------- design documents
#
# Files the researcher uploaded in the Design tab (a design brief, an earlier proposal) that the
# design starts from. The note keeps their text (a PDF as the file, until it is written here);
# `docs` writes them into .rnote/docs/ and prints one in parts for the agent to read.

DOC_PART = 20000
_KIND_LABEL = {"text": "TEXT", "docx": "Word", "hwpx": "HWPX", "pptx": "PowerPoint", "pdf": "PDF"}


def _doc_file_name(doc: Dict[str, Any]) -> str:
    """The document's file name in .rnote/docs/ (docFileName in src/docs.ts)."""
    base = re.split(r"[\\/]", str(doc.get("name") or "doc"))[-1]
    clean = re.sub(r"[^A-Za-z0-9._()\-\uac00-\ud7a3]", "_", base)
    clean = re.sub(r"\.{2,}", ".", clean)
    clean = re.sub(r"^[.\s]+", "", clean)[-120:] or "doc"
    return f"{doc.get('id')}-{clean}"


def _docs(root: str) -> List[Dict[str, Any]]:
    hub = _read_hub(root) or {}
    return [d for d in (hub.get("docs") or []) if isinstance(d, dict) and re.match(r"^d-[a-z0-9]{4,16}$", str(d.get("id") or ""))]


def _docs_dir(root: str) -> str:
    return os.path.join(_dirs(root)["base"], "docs")


def write_docs(root: str) -> List[Dict[str, Any]]:
    """Writes every document into .rnote/docs/: a PDF as itself (then out of the note file), the
    others as their text. Returns the documents with `path` (the file to read) set."""
    docs = _docs(root)
    if not docs:
        return []
    folder = _docs_dir(root)
    os.makedirs(folder, exist_ok=True)
    if os.path.islink(folder):
        raise SystemExit(_say(".rnote/docs 가 링크라 쓰지 않았어요.", ".rnote/docs is a link; nothing was written."))
    written: Dict[str, str] = {}
    for d in docs:
        name = _doc_file_name(d)
        if d.get("kind") == "pdf":
            path = os.path.join(folder, name)
            if d.get("data"):
                try:
                    with open(path, "wb") as f:
                        f.write(base64.b64decode(str(d["data"])))
                    written[str(d["id"])] = ".rnote/docs/" + name
                except Exception:
                    pass
            d["path"] = path
        else:
            if not re.search(r"\.(md|markdown|txt)$", name, re.I):
                name += ".txt"
            path = os.path.join(folder, name)
            text = str(d.get("text") or "")
            try:
                with open(path, "r", encoding="utf-8") as f:
                    same = f.read() == text
            except OSError:
                same = False
            if not same:
                with open(path, "w", encoding="utf-8") as f:
                    f.write(text)
            d["path"] = path
    if written:
        def change(hub: Dict[str, Any]) -> bool:
            hit = False
            for x in hub.get("docs") or []:
                if isinstance(x, dict) and x.get("id") in written and x.get("data"):
                    x["file"] = written[x["id"]]
                    x.pop("data", None)
                    hit = True
            return hit
        _update_hub(root, change)
    return docs


def _pdf_text(path: str) -> Optional[str]:
    """A PDF's text, by whatever this machine has (pdftotext, pypdf, PyMuPDF); cached beside it."""
    cache = path + ".txt"
    try:
        if os.path.getmtime(cache) >= os.path.getmtime(path):
            with open(cache, "r", encoding="utf-8") as f:
                return f.read()
    except OSError:
        pass
    text: Optional[str] = None
    if shutil.which("pdftotext"):
        try:
            out = subprocess.run(["pdftotext", "-layout", "-enc", "UTF-8", path, "-"], capture_output=True, timeout=120)
            if out.returncode == 0:
                text = out.stdout.decode("utf-8", "replace")
        except Exception:
            text = None
    if not text or not text.strip():
        for mod in ("pypdf", "PyPDF2"):
            try:
                lib = __import__(mod)
                reader = lib.PdfReader(path)
                text = "\n\n".join((page.extract_text() or "") for page in reader.pages)
                break
            except Exception:
                text = None
    if not text or not text.strip():
        try:
            import fitz  # type: ignore

            with fitz.open(path) as pdf:
                text = "\n\n".join(page.get_text() for page in pdf)
        except Exception:
            text = None
    if not text or not text.strip():
        return None
    try:
        with open(cache, "w", encoding="utf-8") as f:
            f.write(text)
    except OSError:
        pass
    return text


def docs_text(root: str) -> str:
    """The design documents, one line each, with how to read them."""
    docs = write_docs(root)
    if not docs:
        return _say("올린 설계 자료가 없어요. 연구자가 연구노트의 실험 설계 탭에서 올려요(설계 자료).",
                    "No design documents uploaded. The researcher uploads them in the research note's Design tab (Design documents).")
    used = [d for d in docs if d.get("use", True) is not False]
    lines = [_say(f"설계 자료 {len(docs)}개 (✓ AI가 설계의 바탕으로 쓰는 자료 {len(used)}개)", f"{len(docs)} design document(s) (✓ the AI designs from {len(used)})")]
    for d in docs:
        mark = "✓" if d.get("use", True) is not False else " "
        size = int(d.get("size") or 0)
        size_s = f"{size / 1048576:.1f}MB" if size >= 1048576 else f"{max(1, round(size / 1024))}KB"
        lines.append(f"{mark} {d['id']}  {d.get('name')}  ({_KIND_LABEL.get(str(d.get('kind')), 'TEXT')}, {size_s}, {str(d.get('addedAt') or '')[:10]})")
        if d.get("note"):
            lines.append("    " + _say("메모: ", "note: ") + str(d["note"]).replace("\n", " ")[:300])
        lines.append("    " + os.path.relpath(d["path"], root).replace(os.sep, "/"))
    lines.append(_say("읽기: python .rnote/rnote.py docs <id> (길면 --part 2, 3 ...)", "Read one: python .rnote/rnote.py docs <id> (long ones: --part 2, 3 ...)"))
    return "\n".join(lines)


def doc_text(root: str, doc_id: str, part: int = 1) -> str:
    """One design document's text, a part at a time (DOC_PART characters)."""
    docs = write_docs(root)
    d = next((x for x in docs if x.get("id") == doc_id), None)
    if not d:
        raise SystemExit(_say(f"설계 자료 {doc_id}가 없어요. python .rnote/rnote.py docs 로 목록을 보세요.",
                              f"No design document {doc_id}; list them with python .rnote/rnote.py docs."))
    rel = os.path.relpath(d["path"], root).replace(os.sep, "/")
    if d.get("kind") == "pdf":
        if not os.path.exists(d["path"]):
            raise SystemExit(_say(f"{d.get('name')} PDF가 아직 이 컴퓨터에 없어요. 연구노트를 한 번 저장한 뒤 다시 실행해 주세요.",
                                  f"The PDF {d.get('name')} isn't on this machine yet; save the research note once and run this again."))
        text = _pdf_text(d["path"])
        if text is None:
            return _say(f"# {d.get('name')} (PDF)\n이 컴퓨터에는 PDF에서 글을 뽑을 도구(pdftotext, pypdf)가 없어요. {rel} 파일을 직접 읽어 주세요.",
                        f"# {d.get('name')} (PDF)\nThis machine has no tool to take the text out of a PDF (pdftotext, pypdf). Read {rel} yourself.")
    else:
        text = str(d.get("text") or "")
    total = max(1, -(-len(text) // DOC_PART))
    part = min(max(1, part), total)
    head = f"# {d.get('name')} ({_KIND_LABEL.get(str(d.get('kind')), 'TEXT')}, {rel})"
    if d.get("note"):
        head += "\n" + _say("연구자 메모: ", "Researcher's note: ") + str(d["note"])
    if total > 1:
        nxt = _say(f" — 다음: python .rnote/rnote.py docs {doc_id} --part {part + 1}", f" — next: python .rnote/rnote.py docs {doc_id} --part {part + 1}") if part < total else _say(" — 끝", " — end")
        head += "\n" + _say(f"({part}/{total}부분{nxt})", f"(part {part} of {total}{nxt})")
    return head + "\n\n" + text[(part - 1) * DOC_PART: part * DOC_PART]


def cmd_docs(args: argparse.Namespace) -> None:
    """Lists the design documents (writing them into .rnote/docs/), or prints one."""
    root = os.path.abspath(args.root)
    print(doc_text(root, args.id, args.part) if args.id else docs_text(root))


def cmd_skill(args: argparse.Namespace) -> None:
    """Prints the skill a tab follows (the researcher's own, else the built-in one), or lists them."""
    root = os.path.abspath(args.root)
    if not args.stage:
        print(skills_text(root))
        return
    print(skill_text(root, args.stage, args.file or ""), end="")


def cmd_paper(args: argparse.Namespace) -> None:
    """The paper tab: shows the paper's state, unpacks the template, writes the plan and sections,
    and keeps the cited references in step with the LaTeX."""
    root = os.path.abspath(args.root)
    did = False
    if args.setup:
        out = unpack_template(root, args.force)
        did = True
        if out["state"] == "none":
            print(_say("올라온 양식이 없어요. 연구노트의 논문 작성 탭에서 LaTeX 양식(zip 또는 .tex)을 올려 달라고 하세요.",
                       "No template uploaded; ask the researcher to upload a LaTeX template (zip or .tex) in the research note's Paper tab."))
        elif not out["written"] and not out["kept"]:
            print(_say(f"양식은 이미 {out['dir']}/에 풀려 있어요.", f"The template is already unpacked in {out['dir']}/."))
        else:
            print(_say(f"양식을 {out['dir']}/에 풀었어요: 새 파일 {len(out['written'])}개", f"Unpacked the template into {out['dir']}/: {len(out['written'])} new files")
                  + (_say(f", 이미 있어 그대로 둔 파일 {len(out['kept'])}개", f", {len(out['kept'])} already there kept") if out["kept"] else "")
                  + (_say(f", 건너뜀 {len(out['skipped'])}개", f", {len(out['skipped'])} skipped") if out["skipped"] else "") + ".")
    plan = args.plan
    if plan == "-":
        plan = sys.stdin.read()
    sections = []
    for raw in args.section or []:
        try:
            got = json.loads(raw)
        except ValueError as exc:
            raise SystemExit(_say(f"--section은 JSON이어야 해요: {exc}", f"--section must be JSON: {exc}"))
        sections += got if isinstance(got, list) else [got]
    order = [x.strip() for x in (args.order or "").split(",") if x.strip()]
    pages: Dict[str, Any] = {}
    if args.page_limit is not None:
        pages["pageLimit"] = args.page_limit
    for opt, key in ((args.count_refs, "countRefs"), (args.count_appendix, "countAppendix")):
        if opt is not None:
            pages[key] = opt == "yes"
    if plan is not None or sections or args.remove_section or order or pages:
        changed = edit_paper(root, plan, sections, args.remove_section or [], order, pages)
        print(_say("논문 구성을 적었어요." if changed else "바뀐 것이 없어요.", "Wrote the paper plan." if changed else "Nothing changed."))
        did = True
    if args.refs:
        out = sync_paper_refs(root)
        did = True
        print(_say(f"논문에서 인용 {out['cited']}개를 읽어 참고문헌 탭에 맞췄어요.", f"Read {out['cited']} cited keys from the paper into the References tab.")
              + (_say(f" 새로 더한 문헌: {', '.join(out['added'])}.", f" Added: {', '.join(out['added'])}.") if out["added"] else ""))
        if out.get("dropped"):
            print(_say("  더는 인용하지 않아 뺀 문헌: ", "  No longer cited, removed: ") + ", ".join(out["dropped"]))
        if out["missingBib"]:
            print(_say("  .bib에 없는 키: ", "  Keys missing from the .bib files: ") + ", ".join(out["missingBib"]))
        if out["noPurpose"]:
            print(_say("  용도가 비어 있는 인용: ", "  Citations with no purpose yet: ") + ", ".join(out["noPurpose"])
                  + _say("\n  → rnote.py ref use <키> --paper --where \"<섹션>\" --what \"<이 문헌을 왜 인용했는지>\"",
                         "\n  → rnote.py ref use <key> --paper --where \"<section>\" --what \"<why it is cited>\""))
    if args.compile:
        r = compile_paper(root)
        did = True
        pdf = r.get("pdf") or {}
        if r["ok"]:
            print(_say(f"컴파일했어요: {pdf.get('path')} ({pdf.get('pages') or '?'}쪽). 연구노트의 논문 탭에서 \"최종본 보기\"로 열 수 있어요.",
                       f"Compiled: {pdf.get('path')} ({pdf.get('pages') or '?'} pages). The research note's Paper tab opens it with \"View PDF\"."))
        else:
            print(_say("컴파일하지 못했어요:", "Compiling failed:") + "\n" + r["error"])
    if args.compile or args.check or args.refs or args.pages:
        out = paper_check(root)
        text = _check_text(out)
        if args.check:
            print(text)
        else:
            if (args.compile or args.refs) and (out["needed"] or out["missing"] or out["preprints"]):
                print("\n".join(x for x in _check_text(dict(out, pagesText="")).splitlines() if not x.startswith("PDF")))
            if (args.compile or args.pages) and out.get("pagesText"):
                print(out["pagesText"])
            elif args.pages:
                print(_limit_text(_paper(_read_hub(root))) + "\n" + _say("PDF가 아직 없어요: rnote.py paper --compile", "No PDF yet: rnote.py paper --compile"))
        did = True
    if args.skill or args.skill_file:
        print(paper_skill_text(root, args.skill_file or ""))
        did = True
    if not did:
        print(paper_text(root))


def _check_text(out: Dict[str, Any]) -> str:
    lines: List[str] = []
    if out.get("needed"):
        lines.append(_say(f"본문에 남은 [CITATION NEEDED] {len(out['needed'])}곳 (rnote.py cite \"<찾을 내용>\" 으로 찾아 인용해요):",
                          f"[CITATION NEEDED] left in the text, {len(out['needed'])} (find each with rnote.py cite \"<what>\"):"))
        lines += [f"  {x['file']}:{x['line']}  {x['what'] or '-'}" for x in out["needed"]]
    if out.get("missing"):
        lines.append(_say(".bib에 없는 인용 키: ", "Cited keys missing from the .bib: ") + ", ".join(out["missing"]))
    for x in out.get("fixed") or []:
        lines.append(_say("출판본으로 바꿨어요: ", "Replaced with the published version: ") + f"{x['key']} → {x.get('published')}")
    pre = out.get("preprints") or []
    if pre:
        lines.append(_say(f"arXiv(프리프린트)로 인용한 문헌 {len(pre)}개:", f"Cited as arXiv preprints, {len(pre)}:"))
        for x in pre:
            state = (_say(f"출판본 있음: {x['published']} → rnote.py cite --fix", f"published: {x['published']} → rnote.py cite --fix") if x.get("published")
                     else _say("확인하지 못했어요: ", "couldn't check: ") + x["error"] if x.get("error")
                     else _say("출판본을 찾지 못함 (프리프린트로 둬요)", "no published version found (keep the preprint)") if out.get("looked", True) and "published" not in x
                     else "")
            lines.append(f"  {x['key']}: {x.get('title', '')[:90]}" + (f"  — {state}" if state else ""))
    pdf = out.get("pdf")
    lines.append((_say("PDF: ", "PDF: ") + f"{pdf['path']} ({pdf.get('pages') or '?'}" + _say("쪽", " pages") + f", {pdf['at']})") if pdf
                 else _say("PDF가 아직 없어요: rnote.py paper --compile", "No PDF yet: rnote.py paper --compile"))
    if out.get("pagesText"):
        lines.append(out["pagesText"])
    if out.get("errors"):
        lines.append(_say("  (조회하지 못한 곳: ", "  (couldn't reach: ") + "; ".join(out["errors"][:4]) + ")")
    return "\n".join(lines)


def cmd_cite(args: argparse.Namespace) -> None:
    """Finds a paper's published version and its BibTeX; with --add puts it into the paper's .bib and
    the References tab. --check/--fix: the paper's arXiv-cited entries that have a published version."""
    root = os.path.abspath(args.root)
    if args.check or args.fix:
        out = paper_check(root, lookup=True, fix=args.fix)
        out["looked"] = True
        print(_check_text(out))
        return
    query = " ".join(args.query or []).strip()
    if not query:
        raise SystemExit(_say("찾을 논문의 제목(또는 제목의 단어), DOI, arXiv id를 적어 주세요.", "Give the paper's title (or words from it), DOI or arXiv id."))
    found = cite_lookup(query)
    best = found["best"]
    if args.json:
        print(json.dumps({k: found[k] for k in ("best", "others", "match", "errors")}, ensure_ascii=False, default=str))
        return
    if not best:
        print(_say("찾지 못했어요.", "Nothing found.") + ((_say(" 조회하지 못한 곳: ", " Couldn't reach: ") + "; ".join(found["errors"])) if found["errors"] else ""))
        raise SystemExit(1)
    sure = found["match"] >= 0.9
    print(_cand_line(best) + ("" if sure else _say("  (제목이 정확히 맞지는 않아요)", "  (the title isn't an exact match)")))
    if best.get("warn"):
        print("  ! " + best["warn"])
    if not best["published"]:
        print(_say("  출판된 판(학회·저널)을 찾지 못했어요. 출판되지 않은 논문이면 arXiv 프리프린트로 인용해요.",
                   "  No published (conference or journal) version found; if it isn't published, cite the arXiv preprint."))
    print("")
    print(_bib_format(best["type"], args.key or _cite_key(best), _cand_fields(best)))
    if found["others"]:
        print("")
        print(_say("다른 후보:", "Other candidates:"))
        for c in found["others"][:5]:
            print("  - " + _cand_line(c))
    if found["errors"]:
        print(_say("(조회하지 못한 곳: ", "(couldn't reach: ") + "; ".join(found["errors"][:4]) + ")")
    if args.add:
        if not sure:
            raise SystemExit(_say("제목이 정확히 맞는 문헌을 찾지 못해 넣지 않았어요. 정확한 제목, DOI, arXiv id로 다시 찾아요.",
                                  "Not added: no entry matches the title exactly. Search again with the exact title, DOI or arXiv id."))
        out = cite_add(root, best, args.key or "")
        print("")
        print(_say(f"{out['bib']}에 {'바꿔' if out['replaced'] else '더해'} 넣고 참고문헌 탭에 적었어요. 본문에서는 \\cite{{{out['key']}}}로 인용해요.",
                   f"{'Replaced in' if out['replaced'] else 'Added to'} {out['bib']} and the References tab. Cite it as \\cite{{{out['key']}}}."))
    elif sure:
        print(_say("→ --add 로 논문의 .bib과 참고문헌 탭에 넣어요.", "→ --add puts it into the paper's .bib and the References tab."))


def cmd_analysis(args: argparse.Namespace) -> None:
    """Shows the results for the analysis tab, or writes verdicts and readings."""
    root = os.path.abspath(args.root)
    summary = args.summary
    if summary == "-":
        summary = sys.stdin.read()
    if args.version is None and (args.verdict is not None or args.note is not None or args.vs is not None):
        raise SystemExit(_say("--verdict, --note, --vs에는 --version이 필요해요.", "--verdict, --note and --vs need --version."))
    if args.metric is None and args.version is None and summary is None:
        if args.json:
            a = _analysis_of(_read_hub(root))
            got = analysis_rows(list_versions(root), list_runs(root), str(a.get("metric") or "") or None, _vs_of(a))
            print(json.dumps({**got, "analysis": a}, ensure_ascii=False))
        else:
            print(analysis_text(root))
        return
    changed = edit_analysis(root, args.metric, args.version, args.verdict, args.note, summary, args.vs)
    print(_say("결과 분석을 적었어요." if changed else "바뀐 것이 없어요.", "Wrote the analysis." if changed else "Nothing changed."))


def cmd_flow(args: argparse.Namespace) -> None:
    """Shows a version's data-flow graph, or changes the open draft's."""
    root = os.path.abspath(args.root)
    if not (args.node or args.remove or args.applied):
        print(flow_text(root, args.version))
        return
    nodes = []
    for raw in args.node or []:
        try:
            got = json.loads(raw)
        except ValueError as exc:
            raise SystemExit(_say(f"--node는 JSON이어야 해요: {exc}", f"--node must be JSON: {exc}"))
        nodes += got if isinstance(got, list) else [got]
    out = edit_flow(root, nodes, [x.strip() for x in args.remove or [] if x.strip()], [x.strip() for x in args.applied or [] if x.strip()])
    left = out.get("pending") or []
    print(_say(f"{out['version']} 연결도를 고쳤어요." + (f" 아직 반영 전: {', '.join(left)}" if left else " 반영 전인 수정은 없어요."),
               f"Updated {out['version']}'s graph." + (f" Still pending: {', '.join(left)}" if left else " Nothing is pending.")))


def cmd_config(args: argparse.Namespace) -> None:
    """Shows or sets the hyperparameter config the research note shows and edits."""
    if args.clear or args.path:
        path = "" if args.clear else args.path.strip().replace("\\", "/")
        while path.startswith("./"):
            path = path[2:]
        if path:
            problem = _config_problem(args.root, path)
            if problem:
                raise SystemExit(problem)
        if not os.path.exists(_hub_path(args.root)):
            raise SystemExit(_say("연구노트(.rnote/project.rnote)가 없어요. 연구노트를 먼저 열어 주세요.",
                                  "There is no research note (.rnote/project.rnote) here; open the research note first."))

        def change(hub: Dict[str, Any]) -> bool:
            runner = hub.get("runner") if isinstance(hub.get("runner"), dict) else {}
            if runner.get("config", "") == path:
                return False
            hub["runner"] = {**runner, "config": path}
            return True

        _update_hub(args.root, change)
    current = str(note_runner(args.root).get("config") or "")
    print(current or _say("(정해진 config 파일이 없어요: python .rnote/rnote.py config configs/train.yaml)",
                          "(no config file set: python .rnote/rnote.py config configs/train.yaml)"))


def _runner_line(runner: Dict[str, Any]) -> str:
    if not runner.get("docker"):
        return _say("실행 환경: 서버에서 바로", "run environment: on the server itself")
    use = str(runner.get("use") or ("text" if runner.get("script") else "default"))
    image = runner.get("image") or "-"
    if use == "exec":
        wd = runner.get("workdir") or _say("자동", "auto")
        return _say(f"실행 환경: 기존 컨테이너 {runner.get('container') or '-'} 안에서 (경로 {wd})",
                    f"run environment: inside the existing container {runner.get('container') or '-'} (path {wd})")
    sf = runner.get("scriptFile") or "-"
    how_ko = {"file": f"스크립트 파일 {sf}", "text": "직접 작성한 스크립트 (연구노트에 저장)"}.get(use, "기본 실행 스크립트")
    how_en = {"file": f"script file {sf}", "text": "own script (written in the note)"}.get(use, "default script")
    return _say(f"실행 환경: 도커, 이미지 {image}, {how_ko}", f"run environment: docker, image {image}, {how_en}")


def cmd_runner(args: argparse.Namespace) -> None:
    """Shows or sets the research note's run environment (what the start button and `run` use)."""
    if args.host or args.docker_image is not None or args.docker_script is not None or args.docker_exec is not None:
        if not os.path.exists(_hub_path(args.root)):
            raise SystemExit(_say("연구노트(.rnote/project.rnote)가 없어요. 연구노트를 먼저 열어 주세요.",
                                  "There is no research note (.rnote/project.rnote) here; open the research note first."))
        docker = _docker_settings(args.root, args.docker_image, None, args.docker_script, args.host,
                                  args.docker_exec, args.docker_workdir, not args.container_user)
        _remember_runner(args.root, docker)
    print(_runner_line(note_runner(args.root)))


def cmd_jobs(args: argparse.Namespace) -> None:
    jobs = list_jobs(args.root)
    if not jobs:
        print(_say("(실행 기록이 없어요: python .rnote/rnote.py run -- python train.py ...)",
                   "(no jobs yet: python .rnote/rnote.py run -- python train.py ...)"))
        return
    for job in jobs if args.all else jobs[-20:]:
        print(_job_line(job))


def _print_job(root: str, job: Dict[str, Any], lines: int) -> None:
    print(_job_line(job))
    for k in ("commandLine", "cwd", "gpu", "createdAt", "startedAt", "endedAt", "heartbeatAt", "exitCode", "note", "log"):
        if job.get(k) not in (None, ""):
            print(f"  {k}: {job[k]}")
    if isinstance(job.get("docker"), dict):
        dk = job["docker"]
        own = f", script {dk['scriptFile']}" if dk.get("scriptFile") else (", own script" if dk.get("custom") else "")
        if dk.get("exec"):
            own = f", docker exec in {dk.get('workdir')}, the container is left running"
        print(f"  docker: {dk.get('image') or '-'} (container {dk.get('container')}{own})")
    if isinstance(job.get("config"), dict) and job["config"].get("file"):
        print(f"  config: {job['config']['file']} (as it was at the start: python .rnote/rnote.py job {job['id']} --json)")
    if job.get("runs"):
        print(f"  runs: {', '.join(job['runs'])}")
    tail = _tail(os.path.join(root, job.get("log") or ""), lines=lines, limit=20000) if lines else ""
    if tail:
        print("---")
        print(tail)


def cmd_job(args: argparse.Namespace) -> None:
    job = _check_lost(args.root, get_job(args.id, args.root))
    if args.json:
        print(json.dumps(job, ensure_ascii=False, indent=2))
        return
    _print_job(args.root, job, args.lines)


def cmd_stop(args: argparse.Namespace) -> None:
    job = stop_job(args.id, args.root)
    if job.get("status") in JOB_DONE:
        print(_say(f"{job['id']}은(는) 이미 끝났어요 ({job.get('status')}).", f"{job['id']} has already ended ({job.get('status')})."))
    else:
        print(_say(f"{job['id']} 중지를 요청했어요. 곧 멈추고, {STOP_GRACE_S}초 안에 안 멈추면 강제로 끝내요.",
                   f"Asked {job['id']} to stop. It ends shortly, or is killed after {STOP_GRACE_S} s."))


def cmd_wait(args: argparse.Namespace) -> None:
    job = wait_job(args.id, args.root, args.minutes)
    _print_job(args.root, job, args.lines)
    if job.get("status") not in JOB_DONE:
        print(_say("(아직 실행 중이에요)", "(still running)"))
        sys.exit(3)
    sys.exit(0 if job.get("status") == "finished" else 1)


def cmd_supervise(args: argparse.Namespace) -> None:
    sys.exit(supervise(args.id, args.root))


def main(argv: Optional[List[str]] = None) -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")  # Windows consoles
        except Exception:
            pass
    p = argparse.ArgumentParser(prog="rnote", description="Research Note: record and recall experiment versions")
    p.add_argument("--root", default=None, help="project root (default: nearest folder with .rnote, or git root)")
    sub = p.add_subparsers(dest="cmd", required=True)

    def version_opts(sp: argparse.ArgumentParser, new: bool) -> None:
        sp.add_argument("--title")
        sp.add_argument("--idea", help="why: the hypothesis or motivation")
        sp.add_argument("--summary", help="what changed, in a sentence or two")
        sp.add_argument("--result", help="what happened / conclusion / next step")
        sp.add_argument("--status", choices=STATUSES)
        sp.add_argument("--author", default="user" if new else None, help="claude, codex, user ...")
        sp.add_argument("--change", action="append", metavar="FILE: WHAT", help="repeatable")
        sp.add_argument("--hparam", action="append", metavar="KEY=VALUE", help="repeatable; values parse as JSON")
        sp.add_argument("--metric", action="append", metavar="KEY=VALUE", help="repeatable")
        sp.add_argument("--flow", action="append", metavar="STEP: DETAIL", help="data-flow step, repeatable, in order")
        sp.add_argument("--tag", action="append")
        sp.add_argument("--json", dest="json_data", metavar="OBJECT", help="extra fields as a JSON object")

    sp = sub.add_parser("new", help="create the next version")
    version_opts(sp, True)
    sp.add_argument("--person", action="store_true", help=argparse.SUPPRESS)
    sp.add_argument("--parent", help="default: the newest version")
    sp.set_defaults(func=cmd_new)

    sp = sub.add_parser("draft", help="open the next version as a draft (copied from a version; its code too), or discard one")
    sp.add_argument("--from", dest="source", help="the version to copy (default: the newest); an older one's code is restored")
    sp.add_argument("--title", default="")
    sp.add_argument("--author", help="claude, codex, user ... (default: the agent calling, else user)")
    sp.add_argument("--keep-code", action="store_true", help="copy only the records, leave the code as it is")
    sp.add_argument("--discard", metavar="ID", help="discard this open draft")
    sp.add_argument("--show", action="store_true", help="print the open draft's id")
    sp.add_argument("--diff", action="store_true", help="what changed in the open draft since the version it came from: the data-flow graph, hyperparameters, title and idea, code")
    sp.add_argument("--person", action="store_true", help=argparse.SUPPRESS)  # the research note's "New version"
    sp.add_argument("--json", action="store_true")
    sp.set_defaults(func=cmd_draft)

    sp = sub.add_parser("ref", help="references: list them, or record one you read or cited and what for (the research note's References tab)")
    sp.add_argument("action", nargs="?", choices=["list", "add", "use"], default="list")
    sp.add_argument("id", nargs="?", help="ref use: the reference's id or BibTeX key")
    sp.add_argument("--title")
    sp.add_argument("--url")
    sp.add_argument("--authors")
    sp.add_argument("--year")
    sp.add_argument("--venue")
    sp.add_argument("--doi")
    sp.add_argument("--arxiv")
    sp.add_argument("--key", help="its BibTeX key in the paper")
    sp.add_argument("--note", help="what it is about, in a line")
    sp.add_argument("--verified", action="store_true", help="you checked it exists as written (title, authors, year)")
    sp.add_argument("--where", help="where it was used: '설계 · 손실 함수', 'v009', 'Introduction'...")
    sp.add_argument("--what", help="what it was used for, in a sentence")
    sp.add_argument("--paper", action="store_true", help="a citation in the paper (default: something read for the research)")
    sp.add_argument("--research", action="store_true", help="list: only what was read for the research")
    sp.set_defaults(func=cmd_ref)

    sp = sub.add_parser("paper", help="the paper tab: show its state, unpack the template, write the plan and sections, sync citations")
    sp.add_argument("--setup", action="store_true", help="unpack the uploaded LaTeX template into the paper folder (files already there stay)")
    sp.add_argument("--force", action="store_true", help="with --setup: overwrite files already there")
    sp.add_argument("--plan", help="the paper's story: title, main claim, contributions, which results show them ('-' reads stdin)")
    sp.add_argument("--section", action="append", metavar="JSON",
                    help='add or change a section: {"id": "intro", "title": "Introduction", "status": "outline", "note": "...", '
                         '"points": ["what it must say", "..."], "add_points": ["kept bullets stay, these are added"], "refs": ["<reference id or key>"], '
                         '"pages": 1.5 (a loose target; 0 clears it)}')
    sp.add_argument("--remove-section", action="append", metavar="ID")
    sp.add_argument("--order", metavar="ID,ID,...", help="put the sections in this order (ids not named keep their place after them)")
    sp.add_argument("--skill", action="store_true", help="print the paper-writing skill the researcher uploaded (else: say the built-in .rnote/PAPER_GUIDE.md applies)")
    sp.add_argument("--skill-file", metavar="PATH", help="print one file that came with the uploaded paper skill")
    sp.add_argument("--refs", action="store_true", help="read the paper's \\cite commands and .bib files into the References tab")
    sp.add_argument("--check", action="store_true", help="what the paper still lacks: [CITATION NEEDED] markers, keys missing from the .bib, arXiv-cited entries, the PDF")
    sp.add_argument("--compile", action="store_true", help="compile the paper (latexmk, else pdflatex + bibtex) and record the PDF for the research note's \"View PDF\"; reports its length")
    sp.add_argument("--pages", action="store_true", help="the compiled paper's length against the page limit and each section's target")
    sp.add_argument("--page-limit", type=float, metavar="N", help="the most pages the paper may have (0: none)")
    sp.add_argument("--count-refs", choices=["yes", "no"], help="whether the references count toward the page limit (default no)")
    sp.add_argument("--count-appendix", choices=["yes", "no"], help="whether the appendix counts toward the page limit (default no)")
    sp.set_defaults(func=cmd_paper)

    sp = sub.add_parser("logcheck", help="check that the training code logs what the analysis needs (from the last run --trial, or --run ID)")
    sp.add_argument("--run", help="check a recorded run instead of the last trial")
    sp.add_argument("--version", help="the version whose hypotheses to check for (default: the open draft)")
    sp.set_defaults(func=cmd_logcheck)

    sp = sub.add_parser("hypo", help="a version's hypotheses: list, add (--add JSON), judge (H1 --verdict ... --note ...), remove")
    sp.add_argument("version", nargs="?", help="the version (default: the open draft, else the newest)")
    sp.add_argument("hyp", nargs="?", help="the hypothesis to judge (H1, H2 ...)")
    sp.add_argument("--add", action="append", metavar="JSON", help='{"text": "...", "predict": "...", "measure": ["metric", ...]} (repeatable; an "id" changes that one)')
    sp.add_argument("--verdict", help="supported | refuted | inconclusive ('' clears it)")
    sp.add_argument("--note", help="the evidence for the verdict (numbers from the records)")
    sp.add_argument("--remove", nargs="?", const="@", metavar="H<n>", help="remove a hypothesis (the one named before, or this one)")
    sp.set_defaults(func=cmd_hypo)

    for name, kinds, what in (("figure", ["curves", "compare", "samples"], "a figure from the records into the paper folder (needs matplotlib)"),
                              ("table", ["results", "hparams"], "a LaTeX table from the records into the paper folder")):
        sp = sub.add_parser(name, help=what)
        sp.add_argument("kind", choices=kinds)
        sp.add_argument("--versions", action="append", metavar="v1,v2", help="the versions (default: the newest trained ones)")
        sp.add_argument("--metric", action="append", metavar="NAME", help="the metric(s) (default: the main one)")
        sp.add_argument("--name", help="samples: the picture name given to run.log_image")
        sp.add_argument("--title", help="a short title for the note")
        sp.add_argument("--id", help="remake this artifact (f-... / t-...) in place")
        sp.set_defaults(func=cmd_figure if name == "figure" else cmd_table)

    sp = sub.add_parser("artifacts", help="figures and tables made from the records: list, remake out-of-date ones (--refresh [id ...]), take one out (--remove id)")
    sp.add_argument("--refresh", nargs="*", metavar="ID", help="remake these (none: every one a new run made out of date)")
    sp.add_argument("--remove", metavar="ID", help="take it out of the note and its paper sections (the file stays)")
    sp.set_defaults(func=cmd_artifacts)

    sp = sub.add_parser("docs", help="design documents the researcher uploaded (a design brief, a proposal): list them, or read one")
    sp.add_argument("id", nargs="?", help="the document to read (d-...)")
    sp.add_argument("--part", type=int, default=1, help="which part of a long document (%d characters each)" % 20000)
    sp.set_defaults(func=cmd_docs)

    sp = sub.add_parser("note", help="the project's research notes (one per folder): list them, start one with `note new <folder>`, or move the top one into a folder with `note move <folder>`")
    sp.add_argument("action", nargs="?", choices=["list", "new", "move"], default="list")
    sp.add_argument("dir", nargs="?", help="the note's folder, inside the project (made when missing)")
    sp.add_argument("--title", help="the new note's title")
    sp.add_argument("--lang", choices=list(LANGS), help="the language of the new note's guides")
    sp.set_defaults(func=cmd_note)

    sp = sub.add_parser("skill", help="the skill the AI follows in a tab of the research note (the researcher's own, else the built-in one); no tab: list them")
    sp.add_argument("stage", nargs="?", choices=list(SKILL_STAGES), help="design | experiment | analysis | paper | library")
    sp.add_argument("--file", metavar="PATH", help="print one file that came with the tab's skill")
    sp.set_defaults(func=cmd_skill)

    sp = sub.add_parser("cite", help="find a paper's published version (journal or conference, else arXiv) and its BibTeX; --add puts it into the paper")
    sp.add_argument("query", nargs="*", help="the title (or words from it), a DOI or an arXiv id")
    sp.add_argument("--add", action="store_true", help="write the entry into the paper's .bib (over one with the same key or title) and the References tab")
    sp.add_argument("--key", help="the BibTeX key to use (default: firstauthorYEARword, or the key an entry with the same title has)")
    sp.add_argument("--check", action="store_true", help="the paper's arXiv-cited entries: which have a published version; and [CITATION NEEDED] markers left")
    sp.add_argument("--fix", action="store_true", help="like --check, and replace each arXiv entry that has a published version with it (keeping its key)")
    sp.add_argument("--json", action="store_true")
    sp.set_defaults(func=cmd_cite)

    sp = sub.add_parser("analysis", help="results for the analysis tab: each version's main metric and verdict; or write verdicts and readings")
    sp.add_argument("--metric", help="the metric results are compared by ('' for the one most versions report)")
    sp.add_argument("--version", help="the version --verdict and --note are about")
    sp.add_argument("--verdict", help="improved | neutral | worse | error | baseline, or auto (the numbers' own)")
    sp.add_argument("--note", help="what the version's result means, in a sentence or two ('' clears it)")
    sp.add_argument("--vs", help="the version this one is compared with, when its parent isn't the fair comparison ('' for the default)")
    sp.add_argument("--summary", help="the overall reading: findings, what worked, what didn't, what to try next ('-' reads it from stdin, '' clears it)")
    sp.add_argument("--json", action="store_true")
    sp.set_defaults(func=cmd_analysis)

    sp = sub.add_parser("eval", help="evaluations of trained models (the Evaluation tab): list them, record one from a results file (--json) or pictures (--image), or choose the metrics its table shows (--metrics)")
    sp.add_argument("--metrics", help='the evaluation metrics the note shows, from the design: "abs_rel:lower, d1:higher, ate_m" (\'\' clears)')
    sp.add_argument("--checkpoint", help="the model evaluated (its run is found from outputs/<version>/<run>/)")
    sp.add_argument("--run", help="the training run evaluated (rnote.py runs)")
    sp.add_argument("--version", help="the version evaluated (a model trained elsewhere, or a method without training); with nothing else: list only its evaluations")
    sp.add_argument("--name", default="test", help="what it was evaluated on (default: test), e.g. \"KITTI 09/10\"")
    sp.add_argument("--json", help="a results file another script wrote: its numbers become metrics (nested keys as a/b/c)")
    sp.add_argument("--metric", action="append", metavar="NAME=VALUE", help="one metric (repeatable)")
    sp.add_argument("--image", action="append", metavar="NAME=PATH", help="a result picture, or a folder of them (each file a sample); repeatable")
    sp.add_argument("--note", help="a note on this evaluation")
    sp.set_defaults(func=cmd_eval)

    sp = sub.add_parser("flow", help="show a version's data-flow graph, or change the open draft's to match the code")
    sp.add_argument("--version", help="the version to show (default: the open draft, else the newest)")
    sp.add_argument("--node", action="append", metavar="JSON",
                    help='replace or add a node by id: {"id": "loss", "summary": "...", "points": ["..."]} (fields left out are kept; a list is fine)')
    sp.add_argument("--remove", action="append", metavar="ID", help="take a node out (and its links)")
    sp.add_argument("--applied", action="append", metavar="ID", help="the researcher's edit to this node is in the code as written ('all' for every one)")
    sp.set_defaults(func=cmd_flow)

    sp = sub.add_parser("update", help="add to / change a version")
    sp.add_argument("id")
    version_opts(sp, False)
    sp.add_argument("--refresh-git", action="store_true", help="recompute the git diff vs the parent")
    sp.set_defaults(func=cmd_update)

    sp = sub.add_parser("list", help="one line per version")
    sp.set_defaults(func=cmd_list)

    sp = sub.add_parser("show", help="details of a version (default: newest)")
    sp.add_argument("id", nargs="?")
    sp.add_argument("--json", action="store_true")
    sp.set_defaults(func=cmd_show)

    sp = sub.add_parser("runs", help="training runs")
    sp.add_argument("--version")
    sp.set_defaults(func=cmd_runs)

    sp = sub.add_parser("run", help="start a long command (training) detached, recorded in .rnote/jobs/")
    sp.add_argument("--version", help="the version it tests (default: $RNOTE_VERSION; else rnote.log picks the newest)")
    sp.add_argument("--title", help="what this run is for, in a few words")
    sp.add_argument("--author", help="claude, codex, user ...")
    sp.add_argument("--gpu", help="sets CUDA_VISIBLE_DEVICES (in docker: --gpus), e.g. 0 or 0,1")
    sp.add_argument("--docker-image", help="run in a container of this image (default: the research note's run settings)")
    sp.add_argument("--docker-script", metavar="FILE", help="run this script of yours (in place) to start the container; it gets the command as arguments and RNOTE_* values (see DOCKER_SCRIPT in rnote.py)")
    sp.add_argument("--docker-script-text", help=argparse.SUPPRESS)
    sp.add_argument("--docker-exec", metavar="CONTAINER", help="run inside this existing container (docker exec; started if stopped, never stopped)")
    sp.add_argument("--docker-workdir", metavar="PATH", help="with --docker-exec: the project's path inside the container (default: found from its mounts)")
    sp.add_argument("--container-user", action="store_true", help="with --docker-exec: run as the container's own user (default: as you, so files aren't root's)")
    sp.add_argument("--host", action="store_true", help="run on this machine even if the research note says docker")
    sp.add_argument("--trial", action="store_true", help="a short trial (smoke test): no version, nothing locked, no training record kept")
    sp.add_argument("--person", action="store_true", help=argparse.SUPPRESS)  # the research note's start button
    sp.add_argument("command", nargs=argparse.REMAINDER, help="-- then the command, e.g. -- python train.py --lr 3e-4 (may be left out with --docker-script)")
    sp.set_defaults(func=cmd_run)

    sp = sub.add_parser("prepare", help="get a run ready without starting it: fills the research note's start form for the person to check and start")
    sp.add_argument("--title", help="what this run is for, in a few words")
    sp.add_argument("--author", help="claude, codex, user ...")
    sp.add_argument("--gpu", help="GPUs for the run, e.g. 0 or 0,1")
    sp.add_argument("--docker-image", help="set the note's run environment: a container of this image")
    sp.add_argument("--docker-script", metavar="FILE", help="set the note's run environment: this run script file")
    sp.add_argument("--docker-exec", metavar="CONTAINER", help="set the note's run environment: inside this existing container")
    sp.add_argument("--docker-workdir", metavar="PATH", help="with --docker-exec: the project's path inside the container")
    sp.add_argument("--container-user", action="store_true", help="with --docker-exec: run as the container's own user")
    sp.add_argument("--host", action="store_true", help="set the note's run environment: this machine itself")
    sp.add_argument("command", nargs=argparse.REMAINDER, help="-- then the command, e.g. -- python train.py --config configs/train.yaml")
    sp.set_defaults(func=cmd_prepare)

    sp = sub.add_parser("runner", help="show or set the run environment the research note's start button and `run` use")
    sp.add_argument("--docker-image", help="run in a container of this image (default run script)")
    sp.add_argument("--docker-script", help="run with this run script file on this machine (in place)")
    sp.add_argument("--docker-exec", metavar="CONTAINER", help="run inside this existing container (docker exec; started if stopped, never stopped)")
    sp.add_argument("--docker-workdir", metavar="PATH", help="with --docker-exec: the project's path inside the container (default: found from its mounts)")
    sp.add_argument("--container-user", action="store_true", help="with --docker-exec: run as the container's own user (default: as you, so files aren't root's)")
    sp.add_argument("--host", action="store_true", help="run on this machine itself")
    sp.set_defaults(func=cmd_runner)

    sp = sub.add_parser("config", help="show or set the hyperparameter config file the research note edits")
    sp.add_argument("path", nargs="?", help="YAML or JSON file, relative to the project")
    sp.add_argument("--clear", action="store_true", help="name no config file")
    sp.set_defaults(func=cmd_config)

    sp = sub.add_parser("jobs", help="runs started with `run`, one line each")
    sp.add_argument("--all", action="store_true", help="every job (default: the last 20)")
    sp.set_defaults(func=cmd_jobs)

    sp = sub.add_parser("job", help="one job: details and the end of its output")
    sp.add_argument("id")
    sp.add_argument("--lines", type=int, default=30)
    sp.add_argument("--json", action="store_true")
    sp.set_defaults(func=cmd_job)

    sp = sub.add_parser("stop", help="stop a job")
    sp.add_argument("id")
    sp.set_defaults(func=cmd_stop)

    sp = sub.add_parser("wait", help="wait a little for a job to end (exit 0 finished, 1 failed/stopped, 3 still running)")
    sp.add_argument("id")
    sp.add_argument("--minutes", type=float, default=5.0)
    sp.add_argument("--lines", type=int, default=15)
    sp.set_defaults(func=cmd_wait)

    sp = sub.add_parser("_supervise", help=argparse.SUPPRESS)
    sp.add_argument("id")
    sp.set_defaults(func=cmd_supervise)

    sp = sub.add_parser("init", help="create .rnote/ here")
    sp.set_defaults(func=cmd_init)

    sp = sub.add_parser("code", help="a version's code as it trained: what changed since the version it came from, one file (--file), or a copy of it all (--export)")
    sp.add_argument("id", nargs="?", help="version (default: newest)")
    sp.add_argument("--base", help="compare with this version instead of the one it came from ('none': no comparison)")
    sp.add_argument("--file", help="print this file as it was")
    sp.add_argument("--export", action="store_true", help="copy the version's code into .rnote/code/<version>/")
    sp.add_argument("--note", action="store_true", help=argparse.SUPPRESS)
    sp.set_defaults(func=cmd_code)

    sp = sub.add_parser("install", help="set a project up (helper, agent guide and rules, records)")
    sp.add_argument("project", nargs="?", default=".")
    sp.add_argument("--no-agent-files", action="store_true", help="leave CLAUDE.md / AGENTS.md alone")
    sp.add_argument("--no-git", action="store_true", help="don't start a git repository in a project without one")
    sp.add_argument("--lang", choices=LANGS, help="language of the agent guide and rules (default: from the locale)")
    sp.set_defaults(func=cmd_install)

    sp = sub.add_parser("bundle", help="rewrite the records in .rnote/project.rnote")
    sp.set_defaults(func=cmd_bundle)

    args = p.parse_args(argv)
    if args.cmd in ("init", "install"):
        args.root = os.path.abspath(args.root or os.getcwd())
    else:
        args.root = os.path.abspath(args.root) if args.root else find_root()
    args.func(args)


if __name__ == "__main__":
    main()
