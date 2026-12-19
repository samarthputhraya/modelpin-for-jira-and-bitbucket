"""Builds the v1 event (BUILD_BRIEF 5.2) from Modelpin's files.

Every rule here comes from 5.2: the fresh-record rule, the outcome mapping, the not-compared rule, the coverage
notes, the examples (tool call names only, never arguments) and the field caps. Modelpin's verdict and status
values are copied, never renamed.
"""

from __future__ import annotations

import hashlib
import re
import uuid
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from modelpin_relay import __version__
from modelpin_relay.modelpin_files import (
    CONFIRMED_NOTE,
    MATCH_MODES,
    ModelpinConfig,
    RunRecord,
    baseline_first_traces,
    coverage_notes_from_report,
    find_fresh_record,
    find_report,
    not_replayed_notes_from_report,
    read_config,
    read_migration_report,
    read_report,
    safe_folder,
    scenario_listing,
)

SCHEMA_ID = "modelpin.atlassian/v1"

VERDICT_ORDER = ("regression", "changed_minor", "insufficient_evidence", "unchanged")
WATCH_STATUSES = frozenset({"active", "deprecated", "retired"})
WATCH_SOURCES = ("config", "scan", "baseline")
SIGNAL_FIELDS = (
    "tool_call_match",
    "tool_arg_match",
    "format_valid",
    "refusal_delta",
    "semantic_score",
    "latency_delta_ms",
    "token_delta",
    "degenerate_baseline",
    "degenerate_candidate",
    "baseline_runs",
    "candidate_runs",
)

MAX_RESULTS = 100
MAX_EXPLANATION = 1_000
MAX_EXAMPLE_TEXT = 600
MAX_TOOL_CALLS = 50
MAX_REPORT_CHARS = 40_000
MAX_COVERAGE_NOTE = 500
MAX_COVERAGE_NOTES = 20
MAX_WATCH_MODELS = 200
MAX_WATCH_NOTES = 2_000

SEMANTIC_NOTE = "semantic judge not configured: meaning changes were not measured"
NO_TOOL_NOTE = "no scenario called a tool"
SCENARIOS_UNREAD_NOTE = (
    "the relay couldn't read every scenario file, so it can't confirm each scenario was compared"
)

_INTEGER = re.compile(r"-?[0-9]+")
_ISO_DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")


class PayloadError(Exception):
    """The event cannot be built from what is on disk (a usage problem, exit 2)."""


@dataclass
class Source:
    ci: str
    repo_key: str
    repo_url: str | None = None
    commit: str | None = None
    branch: str | None = None
    pr_id: int | None = None
    pr_url: str | None = None
    build_url: str | None = None
    build_number: str | None = None
    jira_keys: list[str] = field(default_factory=list)
    code_refs: list[str] = field(default_factory=list)
    history_keys: list[str] = field(default_factory=list)


def parse_exit_code(raw: str | None) -> int | None:
    """`--exit-code` arrives as raw text, so an unset CI output maps to outcome error instead of crashing."""
    if raw is None:
        return None
    text = raw.strip()
    return int(text) if _INTEGER.fullmatch(text) else None


def map_outcome(
    exit_code: int | None, record_found: bool, not_compared: list[str], scenarios_complete: bool = True
) -> str:
    """5.2: only exit 0 with a fresh record is clean, and not-compared scenarios turn clean into unmeasurable.

    So does a scenario list the relay couldn't read in full: then it can't tell whether Modelpin dropped one, and
    "clean" would be a claim it can't back (defect review, 9 Nov 2026)."""
    if exit_code == 3:
        outcome = "unmeasurable"
    elif record_found and exit_code == 0:
        outcome = "clean"
    elif record_found and exit_code == 1:
        outcome = "regression"
    else:
        outcome = "error"
    if outcome == "clean" and (not_compared or not scenarios_complete):
        outcome = "unmeasurable"
    return outcome


def cut(text: str, limit: int) -> str:
    """At most `limit` characters (code points, as the schema counts them)."""
    return text if len(text) <= limit else text[:limit]


def run_key(
    source: Source, from_model: str, to_model: str, record: RunRecord | None, since: float
) -> str:
    """sha256 of repo_key|commit|from|to|record file name, or ...|no-record|<build number> (5.2). A local run
    has no build number, so the step start stands in for it and two failed local runs stay two runs."""
    tail = record.path.name if record is not None else f"no-record|{source.build_number or f'since-{int(since)}'}"
    material = "|".join([source.repo_key, source.commit or "", from_model, to_model, tail])
    return hashlib.sha256(material.encode("utf-8")).hexdigest()


def _example_side(trace: dict[str, Any] | None) -> dict[str, Any] | None:
    if trace is None:
        return None
    calls: list[str] = []
    raw_calls = trace.get("tool_calls")
    for call in raw_calls if isinstance(raw_calls, list) else []:
        name = call.get("name") if isinstance(call, dict) else None
        if isinstance(name, str) and name:
            calls.append(cut(name, 200))
    output = trace.get("final_output")
    return {
        "tool_calls": calls[:MAX_TOOL_CALLS],
        "output": cut(output, MAX_EXAMPLE_TEXT) if isinstance(output, str) else None,
        "refused": trace.get("refused") is True,
    }


def _signals(raw: Any) -> dict[str, Any]:
    signals = raw if isinstance(raw, dict) else {}
    out: dict[str, Any] = {}
    for name in SIGNAL_FIELDS:
        value = signals.get(name)
        if name == "format_valid":
            out[name] = value if isinstance(value, bool) else None
        elif name in ("token_delta", "degenerate_baseline", "degenerate_candidate", "baseline_runs", "candidate_runs"):
            out[name] = value if isinstance(value, int) and not isinstance(value, bool) else None
        elif isinstance(value, (int, float)) and not isinstance(value, bool):
            out[name] = value
        else:
            out[name] = None
    return out


def _result(
    raw: dict[str, Any],
    scenario_paths: dict[str, str],
    baseline: dict[str, dict[str, Any]],
    record: RunRecord,
) -> dict[str, Any] | None:
    scenario_id = raw.get("scenario_id")
    verdict = raw.get("verdict")
    if not isinstance(scenario_id, str) or not scenario_id or verdict not in VERDICT_ORDER:
        return None
    raw_explanation = raw.get("explanation")
    explanation = raw_explanation if isinstance(raw_explanation, str) else ""
    confidence = raw.get("confidence")
    confidence_value = float(confidence) if isinstance(confidence, (int, float)) and not isinstance(confidence, bool) else 0.0
    candidate_runs = record.candidate_runs(scenario_id)
    baseline_side = _example_side(baseline.get(scenario_id))
    candidate_side = _example_side(candidate_runs[0] if candidate_runs else None)
    example = None
    if baseline_side is not None or candidate_side is not None:
        example = {"baseline": baseline_side, "candidate": candidate_side}
    return {
        "scenario_id": cut(scenario_id, 200),
        "scenario_path": scenario_paths.get(scenario_id),
        "verdict": verdict,
        "confidence": min(max(confidence_value, 0.0), 1.0),
        "explanation": cut(explanation, MAX_EXPLANATION),
        "confirmed": (CONFIRMED_NOTE in explanation) if verdict == "regression" else None,
        "signals": _signals(raw.get("signals")),
        "example": example,
    }


def _not_compared_note(ids: list[str]) -> str:
    count = len(ids)
    shown: list[str] = []
    for scenario_id in ids:
        if len(", ".join([*shown, scenario_id])) > 300:
            break
        shown.append(scenario_id)
    names = ", ".join(shown) + (f" and {count - len(shown)} more" if len(shown) < count else "")
    verb = "scenario was" if count == 1 else "scenarios were"
    return cut(f"{count} {verb} not compared ({names}): record a new baseline", MAX_COVERAGE_NOTE)


def _relative(path: Path, root: Path) -> str:
    try:
        return path.resolve().relative_to(root.resolve()).as_posix()
    except ValueError:
        return path.as_posix()


@dataclass(frozen=True)
class CheckInputs:
    """What `modelpin-relay publish` was given (8.1)."""

    exit_code_raw: str | None
    since: float
    to_model: str
    from_model: str | None
    provider: str | None
    config_path: Path
    store_dir: Path
    scenarios_dir: Path | None
    repo_root: Path


@dataclass(frozen=True)
class CheckBuild:
    payload: dict[str, Any]
    modelpin_version: str | None
    truncated: list[str]
    config: ModelpinConfig
    record: RunRecord | None
    warnings: list[str] = field(default_factory=list)


def build_check(inputs: CheckInputs, source: Source) -> CheckBuild:
    config = read_config(inputs.config_path)
    exit_code = parse_exit_code(inputs.exit_code_raw)
    warnings: list[str] = []
    scenarios_dir = inputs.scenarios_dir or (inputs.config_path.parent / config.scenarios_dir)
    # Both folders come from the pull request: read them only when they are real folders inside the checkout.
    store_ok = safe_folder(inputs.store_dir, inputs.repo_root)
    scenarios_ok = safe_folder(scenarios_dir, inputs.repo_root)
    if not store_ok:
        warnings.append("the store folder is a link or outside the working folder, so it was not read")
    if not scenarios_ok:
        warnings.append("the scenarios folder is a link or outside the working folder, so it was not read")
    record = (
        find_fresh_record(
            inputs.store_dir,
            since=inputs.since,
            to_model=inputs.to_model,
            from_model=inputs.from_model,
            exit_code=exit_code,
        )
        if store_ok
        else None
    )
    from_model = inputs.from_model or (record.from_model if record else None) or (config.models[0] if config.models else None)
    if not from_model:
        raise PayloadError("no current model: pass --from, or list it first under models: in the config")

    scenario_files, scenarios_complete = scenario_listing(scenarios_dir) if scenarios_ok else ([], False)
    scenario_paths: dict[str, str] = {}
    for scenario in scenario_files:
        scenario_paths.setdefault(scenario.scenario_id, cut(_relative(scenario.path, inputs.repo_root), 500))
    match_overrides = {
        cut(s.scenario_id, 200): s.match for s in scenario_files if s.match in MATCH_MODES
    }
    match_overrides = dict(sorted(match_overrides.items())[:100])

    results: list[dict[str, Any]] = []
    counts = {"unchanged": 0, "changed_minor": 0, "regression": 0, "insufficient_evidence": 0}
    not_compared: list[str] = []
    truncated: list[str] = []
    if record is not None:
        baseline = baseline_first_traces(inputs.store_dir, from_model)
        for raw in record.results():
            built = _result(raw, scenario_paths, baseline, record)
            if built is not None:
                results.append(built)
                counts[built["verdict"]] += 1
        compared = {r["scenario_id"] for r in results}
        not_compared = sorted({s.scenario_id for s in scenario_files} - compared)
        results.sort(key=lambda r: VERDICT_ORDER.index(r["verdict"]))
        if len(results) > MAX_RESULTS:
            results = results[:MAX_RESULTS]
            truncated.append("unchanged_results")

    report_path = find_report(inputs.store_dir, since=inputs.since, record=record) if store_ok else None
    report_text = read_report(report_path, base=inputs.store_dir)
    # Why scenarios weren't replayed comes first: for a run that compared nothing it is the whole story.
    notes = (not_replayed_notes_from_report(report_text) + coverage_notes_from_report(report_text)) if report_text else []
    if results and all(r["signals"]["semantic_score"] is None for r in results):
        notes.append(SEMANTIC_NOTE)
    if results and all(r["signals"]["tool_call_match"] is None for r in results):
        notes.append(NO_TOOL_NOTE)
    if not_compared:
        notes.append(_not_compared_note(not_compared))
    if record is not None and not scenarios_complete:
        notes.append(SCENARIOS_UNREAD_NOTE)
    coverage_notes = list(dict.fromkeys(cut(n, MAX_COVERAGE_NOTE) for n in notes))[:MAX_COVERAGE_NOTES]

    report = read_migration_report(inputs.store_dir, since=inputs.since) if store_ok else None
    if report is not None and len(report) > MAX_REPORT_CHARS:
        report = cut(report, MAX_REPORT_CHARS)
        truncated.append("migration_report_markdown")

    provider = inputs.provider or (config.providers[0] if len(config.providers) == 1 else None)
    payload: dict[str, Any] = {
        "run_key": run_key(source, from_model, inputs.to_model, record, inputs.since),
        "from_model": cut(from_model, 200),
        "to_model": cut(inputs.to_model, 200),
        "provider": cut(provider, 64) if provider else None,
        "judge_model": cut(config.judge_model, 200) if config.judge_model else None,
        "exit_code": exit_code,
        "outcome": map_outcome(exit_code, record is not None, not_compared, scenarios_complete),
        "record_found": record is not None,
        "not_compared": [cut(i, 200) for i in not_compared[:MAX_RESULTS]],
        "counts": counts,
        "results": results,
        "coverage_notes": coverage_notes,
        "match_overrides": match_overrides,
        "migration_report_markdown": report,
    }
    return CheckBuild(payload, record.modelpin_version if record else None, truncated, config, record, warnings)


def _nullable_str(value: Any, limit: int) -> str | None:
    return cut(value, limit) if isinstance(value, str) and value else None


def _nullable_date(value: Any) -> str | None:
    return value if isinstance(value, str) and _ISO_DATE.fullmatch(value) else None


def _watch_row(row: dict[str, Any]) -> dict[str, Any] | None:
    model_id = row.get("id")
    if not isinstance(model_id, str) or not model_id:
        return None
    status = row.get("status")
    effective = row.get("effective_status")
    days = row.get("days_remaining")
    source_url = row.get("source_url")
    raw_sources = row.get("sources")
    sources = [s for s in WATCH_SOURCES if isinstance(raw_sources, list) and s in raw_sources]
    role = row.get("role")
    return {
        "id": cut(model_id, 200),
        "known": row.get("known") is True,
        "status": status if status in WATCH_STATUSES else None,
        "effective_status": effective if effective in WATCH_STATUSES else None,
        "deprecated_at": _nullable_date(row.get("deprecated_at")),
        "retired_at": _nullable_date(row.get("retired_at")),
        "days_remaining": days if isinstance(days, int) and not isinstance(days, bool) else None,
        "affected": row.get("affected") is True,
        "replacement_id": _nullable_str(row.get("replacement_id"), 200),
        "replacement_provider": _nullable_str(row.get("replacement_provider"), 64),
        "source_url": source_url
        if isinstance(source_url, str) and source_url.startswith("https://") and len(source_url) <= 2000
        else None,
        "fetched_at": _nullable_date(row.get("fetched_at")),
        "has_baseline": row.get("has_baseline") is True,
        "check_command": _nullable_str(row.get("check_command"), 500),
        "sources": sources,
        "role": role if role in ("app", "judge") else "app",
        "notes": _nullable_str(row.get("notes"), MAX_WATCH_NOTES),
        "code_refs": [],
        "history_keys": [],
    }


@dataclass(frozen=True)
class WatchBuild:
    payload: dict[str, Any]
    modelpin_version: str | None


def build_watch(doc: dict[str, Any]) -> WatchBuild:
    """The watch payload from `modelpin watch --json`: the 17 kept fields of each row (5.2)."""
    rows = [r for r in (_watch_row(m) for m in doc.get("models", []) if isinstance(m, dict)) if r is not None]
    registry = doc.get("registry")
    newest = registry.get("newest_fetched_at") if isinstance(registry, dict) else None
    exit_code = doc.get("exit_code")
    version = doc.get("modelpin_version")
    payload = {
        "registry_newest_fetched_at": _nullable_date(newest),
        "exit_code": exit_code if isinstance(exit_code, int) and not isinstance(exit_code, bool) else None,
        "models": rows[:MAX_WATCH_MODELS],
    }
    return WatchBuild(payload, version if isinstance(version, str) else None)


def make_event(
    kind: str,
    source: Source,
    *,
    check: dict[str, Any] | None,
    watch: dict[str, Any] | None,
    sample: bool,
    modelpin_version: str | None,
    truncated: list[str],
    event_id: str | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """The whole event, in the schema's field order. `event_id` and `now` are only fixed by tests."""
    moment = (now or datetime.now(UTC)).astimezone(UTC)
    return {
        "schema": SCHEMA_ID,
        "event_id": event_id or str(uuid.uuid4()),
        "kind": kind,
        "sent_at": moment.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "relay_version": __version__,
        "modelpin_version": cut(modelpin_version, 32) if modelpin_version else None,
        "sample": sample,
        "source": asdict(source),
        "check": check,
        "watch": watch,
        "truncated": list(dict.fromkeys(truncated)),
    }
