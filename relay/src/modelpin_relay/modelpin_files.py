"""Reads the files Modelpin 0.5.3 and 0.5.8 write (BUILD_BRIEF 5.2 and Appendix A).

The relay never imports modelpin (D3). Everything here reads plain files: the config, the scenario files, the
run records and reports under the store directory, and the committed baseline.
"""

from __future__ import annotations

import json
import os
import re
import stat
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

#: The exact text Modelpin appends to a regression that reproduced on a second set of candidate runs
#: (`CONFIRMED_NOTE` in `modelpin/diff/confirm.py`; a test checks it against the installed Modelpin).
CONFIRMED_NOTE = "reproduced on a second set of candidate runs, scored on its own"

#: Modelpin caps its config at 1 MiB (`MAX_CONFIG_BYTES`); the relay reads no Modelpin file larger than these.
MAX_CONFIG_BYTES = 1024 * 1024
MAX_FILE_BYTES = 20 * 1024 * 1024

#: Mirrors Modelpin's scenario loader (`modelpin/scenarios`): `rglob("*.json")`, minus these names and dot-dirs.
_RESERVED_FILES = frozenset({"manifest.json", "roles.json", "labels.json"})
_RESERVED_DIRS = frozenset({"results", "__pycache__"})

MATCH_MODES = frozenset({"strict", "unordered", "subset", "superset"})

_UNSAFE_ID_CHARS = re.compile(r"[^A-Za-z0-9._-]")
_COVERAGE_LINE = re.compile(r"<sub>coverage:\s*(.*?)</sub>", re.DOTALL)
_COVERAGE_PREFIX = "inert this run -- "
#: The report section for scenarios the provider wouldn't run, the same in 0.5.3 and 0.5.8: a header, then one line
#: per scenario, "❗ `<id>` — <reason>" (relay/tests/fixtures/report-provider-refused.md, recorded 10 Nov 2026).
_NOT_REPLAYED_HEADER = re.compile(r"^\*\*COULD NOT REPLAY \(\d+\)\*\*", re.MULTILINE)
_NOT_REPLAYED_LINE = re.compile(r"^❗\s*`([^`]+)`\s*—\s*(.+)$")
_SHOWN_IDS = 3
#: What Modelpin's `_md_inline` (modelpin/report/__init__.py) adds to a reason. 0.5.3 puts a backslash before
#: Markdown punctuation, `<`, `>` and `&` included. 0.5.8 writes `<`, `>`, `&` as `&lt;`, `&gt;`, `&amp;`, a `$` as
#: `<span>$</span>`, a word joiner (U+2060) after an escaped `@` or `#`, and backslash-escapes the rest. Both escape
#: every backslash in the reason, so each backslash they write starts an escape (CommonMark: one before ASCII
#: punctuation), and one left-to-right pass undoes either version without unescaping anything twice.
_INLINE_ESCAPE = re.compile(r"\\([@#])\u2060|\\([!-/:-@\[-`{-~])|&(amp|lt|gt);|<span>\$</span>")
_ENTITIES = {"amp": "&", "lt": "<", "gt": ">"}
#: 0.5.8 writes these as the text `\uXXXX` (bidi controls and zero-width characters: they reorder or hide text);
#: the relay writes any that 0.5.3 left in the same way, so the note reads the same from either version.
_INVISIBLE = re.compile("[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]")


class ModelpinFileError(Exception):
    """A Modelpin file exists but cannot be used (too large, not JSON, wrong shape)."""


def safe_model_id(model_id: str) -> str:
    """Modelpin's file-name form of a model id: every character outside A-Za-z0-9._- becomes `_`."""
    return _UNSAFE_ID_CHARS.sub("_", model_id)


def _is_link(info: os.stat_result) -> bool:
    """A symbolic link, or on Windows any reparse point (a directory junction is not S_ISLNK)."""
    reparse = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0)
    return stat.S_ISLNK(info.st_mode) or bool(getattr(info, "st_file_attributes", 0) & reparse)


def _regular_mtime(path: Path) -> float | None:
    """The modification time of a regular file, or None for a link, a folder, or a missing path."""
    try:
        info = os.lstat(path)
    except OSError:
        return None
    return info.st_mtime if stat.S_ISREG(info.st_mode) and not _is_link(info) else None


def safe_folder(folder: Path, root: Path) -> bool:
    """True when `folder` is `root` or below it and no part of the path from `root` down is a link.

    The relay's working folder (the CI checkout) is trusted; everything below it comes from the pull request. So
    `.modelpin/` and `scenarios/` are read only when they are real folders inside it: a committed link at any
    level (`.modelpin` itself included) would otherwise move every later containment check outside the repository.
    A folder that does not exist yet is safe: there is nothing to read.
    """
    try:
        start = root.absolute()
        target = folder if folder.is_absolute() else start / folder
        parts = target.absolute().relative_to(start).parts
    except ValueError:
        return False
    current = start
    for part in parts:
        if part in (".", ".."):
            return False
        current = current / part
        try:
            info = os.lstat(current)
        except FileNotFoundError:
            return True
        except OSError:
            return False
        if _is_link(info) or not stat.S_ISDIR(info.st_mode):
            return False
    return True


def _read_text(path: Path, limit: int = MAX_FILE_BYTES, *, base: Path | None = None) -> str:
    """Reads a regular file as UTF-8, never through a link.

    The files under `.modelpin/` and `scenarios/` come from the pull request being checked, so a committed link
    (for example to `/proc/self/environ`, which holds the CI's secured variables) must never be followed into the
    event. The final component is checked with `lstat` and opened with `O_NOFOLLOW` where the OS has it; when
    `base` is given, the real path must also stay inside it, which catches linked folders below `base`. Callers
    check `base` itself with `safe_folder` first.
    """
    info = os.lstat(path)
    if not stat.S_ISREG(info.st_mode) or _is_link(info):
        raise ModelpinFileError(f"{path.name} is not a regular file (links are not followed)")
    if base is not None and not path.resolve().is_relative_to(base.resolve()):
        raise ModelpinFileError(f"{path.name} is outside {base.name}")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    with os.fdopen(os.open(path, flags), "rb") as handle:
        opened = os.fstat(handle.fileno())
        if not stat.S_ISREG(opened.st_mode):
            raise ModelpinFileError(f"{path.name} is not a regular file")
        if opened.st_size > limit:
            raise ModelpinFileError(f"{path.name} is {opened.st_size} bytes, over the {limit}-byte limit")
        data = handle.read(limit + 1)
    if len(data) > limit:
        raise ModelpinFileError(f"{path.name} is over the {limit}-byte limit")
    # utf-8-sig: a byte order mark (Windows PowerShell 5.1 writes one) is read as UTF-8, not as a broken file.
    return data.decode("utf-8-sig").replace("\r\n", "\n").replace("\r", "\n")


def _read_json(path: Path, *, base: Path | None = None) -> Any:
    try:
        return json.loads(_read_text(path, base=base))
    except ValueError as exc:
        raise ModelpinFileError(f"{path.name} is not valid JSON") from exc


@dataclass(frozen=True)
class ModelpinConfig:
    models: tuple[str, ...]
    providers: tuple[str, ...]
    judge_model: str | None
    runs: int | None
    scenarios_dir: str


def read_config(path: Path) -> ModelpinConfig:
    """Reads `modelpin.yaml`. A missing file gives empty values; Modelpin itself reports that case."""
    if not path.is_file():
        return ModelpinConfig((), (), None, None, "scenarios")
    try:
        data = yaml.safe_load(_read_text(path, MAX_CONFIG_BYTES))
    except yaml.YAMLError as exc:
        raise ModelpinFileError(f"{path.name} is not valid YAML") from exc
    if data is None:
        data = {}
    if not isinstance(data, dict):
        raise ModelpinFileError(f"{path.name} is not a mapping")

    def strings(key: str) -> tuple[str, ...]:
        value = data.get(key)
        return tuple(v for v in value if isinstance(v, str) and v) if isinstance(value, list) else ()

    judge = data.get("judge_model")
    runs = data.get("runs")
    scenarios_dir = data.get("scenarios_dir")
    return ModelpinConfig(
        models=strings("models"),
        providers=strings("providers"),
        judge_model=judge if isinstance(judge, str) and judge else None,
        runs=runs if isinstance(runs, int) and not isinstance(runs, bool) else None,
        scenarios_dir=scenarios_dir if isinstance(scenarios_dir, str) and scenarios_dir else "scenarios",
    )


@dataclass(frozen=True)
class ScenarioFile:
    scenario_id: str
    path: Path
    match: str | None


def read_scenarios(directory: Path) -> list[ScenarioFile]:
    """Every scenario file Modelpin would load, with its `id` and any scenario-level `match` override."""
    return scenario_listing(directory)[0]


def scenario_listing(directory: Path) -> tuple[list[ScenarioFile], bool]:
    """The scenario files and whether the list is complete: False when the folder is missing or a `.json` file
    in it couldn't be read, since then a scenario Modelpin dropped could be missing from the not-compared rule."""
    if not directory.is_dir():
        return [], False
    complete = True
    found: list[ScenarioFile] = []
    for path in sorted(directory.rglob("*.json")):
        if path.name in _RESERVED_FILES:
            continue
        parents = path.relative_to(directory).parts[:-1]
        if any(part in _RESERVED_DIRS or part.startswith(".") for part in parents):
            continue
        try:
            data = _read_json(path, base=directory)
        except (ModelpinFileError, OSError, UnicodeDecodeError):
            complete = False
            continue
        if not isinstance(data, dict):
            complete = False
            continue
        scenario_id = data.get("id")
        if not isinstance(scenario_id, str) or not scenario_id:
            complete = False
            continue
        match = data.get("match")
        found.append(ScenarioFile(scenario_id, path, match if match in MATCH_MODES else None))
    return found, complete


@dataclass(frozen=True)
class RunRecord:
    path: Path
    mtime: float
    data: dict[str, Any]

    @property
    def from_model(self) -> str | None:
        value = self.data.get("from_model")
        return value if isinstance(value, str) else None

    @property
    def to_model(self) -> str | None:
        value = self.data.get("to_model")
        return value if isinstance(value, str) else None

    @property
    def exit_code(self) -> int | None:
        value = self.data.get("exit_code")
        return value if isinstance(value, int) and not isinstance(value, bool) else None

    @property
    def modelpin_version(self) -> str | None:
        value = self.data.get("modelpin_version")
        return value if isinstance(value, str) else None

    def results(self) -> list[dict[str, Any]]:
        value = self.data.get("results")
        return [r for r in value if isinstance(r, dict)] if isinstance(value, list) else []

    def candidate_runs(self, scenario_id: str) -> list[dict[str, Any]]:
        runs = self.data.get("candidate_runs")
        if not isinstance(runs, dict):
            return []
        value = runs.get(scenario_id)
        return [t for t in value if isinstance(t, dict)] if isinstance(value, list) else []


def find_fresh_record(
    store_dir: Path, *, since: float, to_model: str, from_model: str | None, exit_code: int | None
) -> RunRecord | None:
    """The newest run record written at or after `since` whose models and exit code match the run (5.2).

    No record matches when the exit code is not an integer: the record's own `exit_code` must equal it.
    """
    if exit_code is None:
        return None
    runs = store_dir / "runs"
    if not runs.is_dir():
        return None
    matches: list[RunRecord] = []
    for path in runs.glob("check-*.json"):
        mtime = _regular_mtime(path)
        if mtime is None or mtime < since:
            continue
        try:
            data = _read_json(path, base=store_dir)
        except (ModelpinFileError, OSError, UnicodeDecodeError):
            continue
        if not isinstance(data, dict):
            continue
        record = RunRecord(path, mtime, data)
        if record.to_model != to_model:
            continue
        if from_model is not None and record.from_model != from_model:
            continue
        if record.exit_code != exit_code:
            continue
        matches.append(record)
    if not matches:
        return None
    return max(matches, key=lambda r: (r.mtime, r.path.name))


def find_report(store_dir: Path, *, since: float, record: RunRecord | None) -> Path | None:
    """The run's Markdown report (5.2): the record's own `.md`, else the newest fresh `runs/check-*.md`, else
    `last-report.md` only if it was written at or after `since`. A stale report is never used."""
    if record is not None:
        own = record.path.with_suffix(".md")
        return own if _regular_mtime(own) is not None else None
    runs = store_dir / "runs"
    fresh: list[tuple[float, str, Path]] = []
    for path in runs.glob("check-*.md") if runs.is_dir() else []:
        mtime = _regular_mtime(path)
        if mtime is not None and mtime >= since:
            fresh.append((mtime, path.name, path))
    if fresh:
        return max(fresh)[2]
    last = store_dir / "last-report.md"
    mtime = _regular_mtime(last)
    if mtime is not None and mtime >= since:
        return last
    return None


def coverage_notes_from_report(text: str) -> list[str]:
    """Modelpin's `<sub>coverage: ...</sub>` line, without `inert this run -- `, split on `; ` (5.2)."""
    found = _COVERAGE_LINE.search(text)
    if found is None:
        return []
    body = " ".join(found.group(1).split())
    body = body.removeprefix(_COVERAGE_PREFIX)
    return [part.strip() for part in body.split("; ") if part.strip()]


def unescape_md_inline(text: str) -> str:
    """The text a person wrote, from Modelpin 0.5.3's or 0.5.8's `_md_inline` of it.

    An invisible character stays written out as `\\uXXXX`, as 0.5.8 shows it: turned back, a right-to-left override
    would reorder the note in Jira and Bitbucket."""

    def plain(found: re.Match[str]) -> str:
        escaped = found.group(1) or found.group(2)
        if escaped:
            return escaped
        entity = found.group(3)
        return _ENTITIES[entity] if entity else "$"

    unescaped = _INLINE_ESCAPE.sub(plain, text)
    return _INVISIBLE.sub(lambda m: f"\\u{ord(m.group()):04x}", unescaped)


def not_replayed_notes_from_report(text: str) -> list[str]:
    """One note per reason in Modelpin's "COULD NOT REPLAY" section, naming how many scenarios it stopped.

    The reason is Modelpin's own words (the provider's error class and what to check), so a run that compared nothing
    says why in Bitbucket and Jira, not only in the pipeline log. It names models and an environment variable, never
    a key, a prompt or a model output."""
    found = _NOT_REPLAYED_HEADER.search(text)
    if found is None:
        return []
    reasons: dict[str, list[str]] = {}
    started = False
    for line in text[found.end() :].splitlines()[1:]:
        item = _NOT_REPLAYED_LINE.match(line.strip())
        if item is None:
            if started:
                break
            continue
        started = True
        scenario = item.group(1)
        reason = " ".join(unescape_md_inline(item.group(2)).split())
        # A reason that names its own scenario is said once for all of them.
        reason = reason.replace(f"scenario '{scenario}'", "this scenario")
        reasons.setdefault(reason, []).append(scenario)
    notes = []
    for reason, ids in reasons.items():
        shown = ", ".join(ids[:_SHOWN_IDS])
        more = f" and {len(ids) - _SHOWN_IDS} more" if len(ids) > _SHOWN_IDS else ""
        noun = "scenario" if len(ids) == 1 else "scenarios"
        notes.append(f"{len(ids)} {noun} couldn't be replayed ({shown}{more}): {reason}")
    return notes


def read_report(path: Path | None, *, base: Path) -> str | None:
    """A Markdown file under `base` (the store directory), or None if it is missing, linked or unreadable."""
    if path is None:
        return None
    try:
        return _read_text(path, base=base)
    except (ModelpinFileError, OSError, UnicodeDecodeError):
        return None


def read_migration_report(store_dir: Path, *, since: float) -> str | None:
    """`migration-report.md`, only if Modelpin wrote it during this step."""
    path = store_dir / "migration-report.md"
    mtime = _regular_mtime(path)
    if mtime is None or mtime < since:
        return None
    return read_report(path, base=store_dir)


def baseline_first_traces(store_dir: Path, model_id: str) -> dict[str, dict[str, Any]]:
    """The first recorded trace of each scenario in `baseline-<safe id>.json` (the committed baseline)."""
    path = store_dir / f"baseline-{safe_model_id(model_id)}.json"
    if _regular_mtime(path) is None:
        return {}
    try:
        data = _read_json(path, base=store_dir)
    except (ModelpinFileError, OSError, UnicodeDecodeError):
        return {}
    scenarios = data.get("scenarios") if isinstance(data, dict) else None
    if not isinstance(scenarios, dict):
        return {}
    first: dict[str, dict[str, Any]] = {}
    for scenario_id, traces in scenarios.items():
        if isinstance(scenario_id, str) and isinstance(traces, list) and traces and isinstance(traces[0], dict):
            first[scenario_id] = traces[0]
    return first


def read_watch_output(path: Path) -> dict[str, Any]:
    """The JSON that `modelpin watch --json` printed (A.5)."""
    data = _read_json(path)
    if not isinstance(data, dict) or not isinstance(data.get("models"), list):
        raise ModelpinFileError(f"{path.name} is not modelpin watch --json output")
    return data
