#!/usr/bin/env python3
"""rnote: Research Note helper (library + CLI). Single file, standard library only;
PyTorch is used only when you pass a model.

Records live in `<project>/.rnote/`:
  versions/v001.json  one per idea -> change -> experiment iteration (written by agents/CLI)
  runs/<run-id>.json  one per training run (written by `rnote.log(...)` in training code)

Training code:
    import sys; sys.path.insert(0, ".rnote"); import rnote
    run = rnote.log(model, hparams=cfg, example_input=x, optimizer=opt, dataloader=train_dl)
    for epoch in ...:
        run.log(epoch=epoch, loss=loss, val_acc=acc)
    run.finish(val_acc=best)

Agents / terminal:
    python .rnote/rnote.py list
    python .rnote/rnote.py show v003
    python .rnote/rnote.py new --title "..." --idea "..." --summary "..." --change "model.py: ..." --hparam lr=3e-4
    python .rnote/rnote.py update v003 --status failed --result "..." --metric val_acc=0.81
"""

from __future__ import annotations

import argparse
import atexit
import datetime as _dt
import json
import os
import re
import subprocess
import sys
import threading
import time
import uuid
from typing import Any, Dict, Iterable, List, Optional

__version__ = "0.1.0"

VERSION_SCHEMA = "rnote.version/1"
RUN_SCHEMA = "rnote.run/1"
STATUSES = ("draft", "running", "success", "failed", "abandoned")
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
    return {"base": base, "versions": os.path.join(base, "versions"), "runs": os.path.join(base, "runs")}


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
        "dirty": bool(_git(root, "status", "--porcelain", "--", ".", ":(exclude).rnote")),
    }
    base = since_commit if since_commit and _git(root, "cat-file", "-e", f"{since_commit}^{{commit}}") is not None else None
    if base is None and commit:
        base = "HEAD"
    if base:
        stat = _git(root, "diff", "--stat", base, "--", ".", ":(exclude).rnote")
        names = _git(root, "diff", "--name-only", base, "--", ".", ":(exclude).rnote")
        info["base"] = base if base != "HEAD" else commit
        info["diffStat"] = (stat or "")[-4000:]
        info["changedFiles"] = [n for n in (names or "").splitlines() if n][:200]
    untracked = _git(root, "ls-files", "--others", "--exclude-standard", "--", ".", ":(exclude).rnote")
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
BUNDLE_FILE = "dashboard.rnote"
MAX_SERIES = 400
_last_bundle = 0.0


def _thin(series: List[Any], max_points: int = MAX_SERIES) -> List[Any]:
    if len(series) <= max_points:
        return series
    step = (len(series) - 1) / (max_points - 1)
    return [series[int(i * step + 0.5)] for i in range(max_points)]


def write_bundle(root: Optional[str] = None) -> str:
    """Writes .rnote/dashboard.rnote: every version and run in one JSON file, which the Orca
    dashboard editor draws. Same shape as makeBundle in the plugin's src/derive.ts: metric series
    thinned, and only the run each version's architecture comes from keeps its architecture."""
    root = root or find_root()
    d = _ensure(root)
    versions = list_versions(root)
    runs = list_runs(root)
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
        slim.append(r)
    path = os.path.join(d["base"], BUNDLE_FILE)
    tmp = f"{path}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump({"schema": BUNDLE_SCHEMA, "generatedAt": _now(), "versions": versions, "runs": slim},
                  f, ensure_ascii=False, separators=(",", ":"), default=_json_default)
    os.replace(tmp, path)
    return path


def _refresh_bundle(root: str, force: bool = False, every: float = 5.0) -> None:
    """Keeps the dashboard current without rewriting it on every metric point."""
    global _last_bundle
    now = time.time()
    if not force and now - _last_bundle < every:
        return
    _last_bundle = now
    try:
        write_bundle(root)
    except Exception as exc:
        print(f"rnote: dashboard not updated ({exc})", file=sys.stderr)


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


def extract_architecture(model: Any, example_input: Any = None, max_nodes: int = 600) -> Dict[str, Any]:
    """Graph of a torch.nn.Module: leaf modules and meaningful ops as nodes, data dependencies
    as edges (torch.fx). Falls back to leaf modules in call order when tracing fails."""
    import torch

    named = dict(model.named_modules())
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
            if name:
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
    trainable = int(sum(p.numel() for p in model.parameters() if p.requires_grad))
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
        return {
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

    try:
        import torch.fx as fx

        class _ScopeTracer(fx.Tracer):
            """Remembers which module's forward each node was created in."""

            def __init__(self) -> None:
                super().__init__()
                self.rnote_stack: List[str] = []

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
        leaves = [n for n, m in named.items() if n and not list(m.children())]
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

    # module tree (depth <= 3) so viewers can label groups ("layer1: Sequential of 2 BasicBlock")
    tree = []
    for name, mod in named.items():
        if name and name.count(".") < 3 and len(tree) < 1500:
            tree.append({"path": name, "type": type(mod).__name__, "params": _count_params(mod),
                         "outShape": shapes.get(name)})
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
        steps.append({"label": "Model", "detail": type(model).__name__, "kind": "model"})
    if loss_fn is not None:
        steps.append({"label": "Loss", "detail": type(loss_fn).__name__, "kind": "loss"})
    return steps


# ---------------------------------------------------------------------------- runs


class Run:
    """A training run: architecture + hyperparameters at start, metrics as they come."""

    def __init__(self, root: str, record: Dict[str, Any], flush_every: float = 2.0):
        self.root = root
        self.record = record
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

    def finish(self, status: str = "finished", **final: Any) -> None:
        """Mark the run done; keyword arguments become its final/summary metrics."""
        if final:
            self.record["final"] = {**self.record.get("final", {}), **_jsonable(final)}
        self.record["status"] = status
        self.record["endedAt"] = _now()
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
) -> Run:
    """Start recording a training run and return it. Attaches to `version`, $RNOTE_VERSION,
    or the newest version (creating v001 when there is none). Never raises on capture errors."""
    root = root or find_root()
    _ensure(root)
    vid = version or os.environ.get("RNOTE_VERSION")
    if vid:
        vid = normalize_id(vid)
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
            arch = extract_architecture(model, example_input)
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
    try:
        import torch

        record["host"]["torch"] = torch.__version__
        record["host"]["cuda"] = torch.cuda.is_available()
    except Exception:
        pass
    return Run(root, record)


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
    print(f"updated {rec['id']}: {rec['title']} [{rec['status']}]")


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


def install(root: str, agent_files: bool = True, lang: Optional[str] = None) -> List[str]:
    """Sets a project up: .rnote/ with this helper, the agent guide, the dashboard bundle and,
    optionally, the rules block in CLAUDE.md and AGENTS.md. Never touches existing records."""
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
    ignore = os.path.join(d["base"], ".gitignore")
    if not os.path.exists(ignore):
        with open(ignore, "w", encoding="utf-8") as f:
            f.write(BUNDLE_FILE + "\n*.tmp\n")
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
    write_bundle(root)
    done.append(f".rnote/{BUNDLE_FILE}")
    return done


def cmd_install(args: argparse.Namespace) -> None:
    done = install(args.project, agent_files=not args.no_agent_files, lang=args.lang)
    print(f"Research Note set up in {os.path.abspath(args.project)}:")
    for item in done:
        print(f"  - {item}")
    print(_say("Orca에서 .rnote/dashboard.rnote를 열거나, 패널의 \"대시보드 열기\"를 누르세요.",
               "Open .rnote/dashboard.rnote in Orca, or press \"Open dashboard\" in the panel.", args.lang))


def cmd_bundle(args: argparse.Namespace) -> None:
    print(f"wrote {write_bundle(args.root)}")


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
    sp.add_argument("--parent", help="default: the newest version")
    sp.set_defaults(func=cmd_new)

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

    sp = sub.add_parser("init", help="create .rnote/ here")
    sp.set_defaults(func=cmd_init)

    sp = sub.add_parser("install", help="set a project up (helper, agent guide and rules, dashboard)")
    sp.add_argument("project", nargs="?", default=".")
    sp.add_argument("--no-agent-files", action="store_true", help="leave CLAUDE.md / AGENTS.md alone")
    sp.add_argument("--lang", choices=LANGS, help="language of the agent guide and rules (default: from the locale)")
    sp.set_defaults(func=cmd_install)

    sp = sub.add_parser("bundle", help="rewrite .rnote/dashboard.rnote from the records")
    sp.set_defaults(func=cmd_bundle)

    args = p.parse_args(argv)
    if args.cmd in ("init", "install"):
        args.root = os.path.abspath(args.root or os.getcwd())
    else:
        args.root = os.path.abspath(args.root) if args.root else find_root()
    args.func(args)


if __name__ == "__main__":
    main()
