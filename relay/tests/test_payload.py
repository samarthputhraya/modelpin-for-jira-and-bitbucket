"""The check event built from Modelpin's files: BUILD_BRIEF 5.2 and the 8.4 outcome table."""

from __future__ import annotations

import json
import os
import shutil
from pathlib import Path
from typing import Any

import pytest
from helpers import FRESH, SINCE, STALE, fixed_source, inputs_for, set_mtime, workspace

from modelpin_relay.payload import (
    NO_TOOL_NOTE,
    SEMANTIC_NOTE,
    build_check,
    map_outcome,
    parse_exit_code,
)


def build(version: str, case: str, root: Path, **changes: Any) -> dict[str, Any]:
    return build_check(inputs_for(version, case, root, **changes), fixed_source()).payload


# --- the outcome table (8.4) ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("case", "outcome", "record_found"),
    [
        ("regression", "regression", True),
        ("clean", "clean", True),
        ("match-override", "regression", True),
        ("edited-scenario", "unmeasurable", True),  # exit 0 with two scenarios not compared
        ("no-baseline", "unmeasurable", False),
        ("missing-trace", "unmeasurable", False),
        ("usage-error", "error", False),
        ("setup-failure", "error", False),
    ],
)
def test_each_fixture_maps_to_its_outcome(version: str, case: str, outcome: str, record_found: bool, tmp_path: Path) -> None:
    check = build(version, case, workspace(version, case, tmp_path))
    assert check["outcome"] == outcome
    assert check["record_found"] is record_found


def test_exit_0_with_a_skipped_scenario_is_unmeasurable(version: str, tmp_path: Path) -> None:
    check = build(version, "edited-scenario", workspace(version, "edited-scenario", tmp_path))
    assert check["not_compared"] == ["angry_customer", "refund_request"]
    assert "2 scenarios were not compared (angry_customer, refund_request): record a new baseline" in check[
        "coverage_notes"
    ]


#: docs/ENGINE_058_TEST.md row 4: 0.5.8 leaves scenarios it skipped (no usable baseline) out of its own coverage
#: line, so the relay's copy of that line names only the two scenarios that ran. The two skipped ones are the two
#: that declare `tools`, so the tool-trajectory note changes with them.
EDITED_SCENARIO_MODELPIN_NOTES = {
    "0.5.3": [
        "tool trajectory + arguments (2 scenario(s) declare `tools` but no run called one)",
        (
            "4 of 4 scenario(s) called no tool, so no CI-failing channel could see a content change in them "
            "(`angry_customer`, `greeting`, `invoice_parse`, `refund_request`)"
        ),
    ],
    "0.5.8": [
        "tool trajectory + arguments (no scenario declares `tools`)",
        (
            "2 of 2 scenario(s) called no tool, so no CI-failing channel could see a content change in them "
            "(`greeting`, `invoice_parse`)"
        ),
    ],
}


def test_skipped_scenarios_in_modelpins_own_coverage_line(version: str, tmp_path: Path) -> None:
    notes = build(version, "edited-scenario", workspace(version, "edited-scenario", tmp_path))["coverage_notes"]
    assert [notes[0], notes[2]] == EDITED_SCENARIO_MODELPIN_NOTES[version]
    # The rest is the same from either version: Modelpin's judge note, then the relay's own two notes.
    assert notes[1] == "semantic judge (disabled on the offline `fake` provider)"
    assert notes[3:] == [
        SEMANTIC_NOTE,
        "2 scenarios were not compared (angry_customer, refund_request): record a new baseline",
    ]

def test_exit_1_with_a_skipped_scenario_stays_regression(version: str, tmp_path: Path) -> None:
    root = workspace(version, "regression", tmp_path)
    extra = json.loads((root / "scenarios" / "greeting.json").read_text(encoding="utf-8"))
    extra["id"] = "new_scenario"
    (root / "scenarios" / "nested").mkdir()
    (root / "scenarios" / "nested" / "new_scenario.json").write_text(json.dumps(extra), encoding="utf-8")
    check = build(version, "regression", root)
    assert check["outcome"] == "regression"
    assert check["not_compared"] == ["new_scenario"]
    assert "1 scenario was not compared (new_scenario): record a new baseline" in check["coverage_notes"]


def test_exit_4_is_error_with_nothing_not_compared(version: str, tmp_path: Path) -> None:
    check = build(version, "setup-failure", workspace(version, "setup-failure", tmp_path))
    assert check["outcome"] == "error"
    assert check["not_compared"] == []
    assert check["exit_code"] == 4


def test_exit_0_without_a_record_is_error(version: str, tmp_path: Path) -> None:
    # For example a --store-dir mismatch: the check said 0, but no record proves what it compared.
    root = workspace(version, "clean", tmp_path)
    check = build(version, "clean", root, store_dir=root / "elsewhere")
    assert check["outcome"] == "error"
    assert check["record_found"] is False


def test_a_stale_record_is_never_used(version: str, tmp_path: Path) -> None:
    root = workspace(version, "regression", tmp_path, store_mtime=STALE)
    check = build(version, "regression", root)
    assert check["record_found"] is False
    assert check["outcome"] == "error"  # exit 1 without a fresh record: maybe a crash, never "regression"
    assert check["results"] == []


def test_a_record_for_another_candidate_is_not_used(version: str, tmp_path: Path) -> None:
    check = build(version, "regression", workspace(version, "regression", tmp_path), to_model="demo-model-v3")
    assert check["record_found"] is False
    assert check["outcome"] == "error"


def test_a_record_with_another_exit_code_is_not_used(version: str, tmp_path: Path) -> None:
    check = build(version, "regression", workspace(version, "regression", tmp_path), exit_code_raw="0")
    assert check["record_found"] is False
    assert check["outcome"] == "error"


def test_a_record_for_another_current_model_is_not_used_when_from_is_given(version: str, tmp_path: Path) -> None:
    root = workspace(version, "regression", tmp_path)
    assert build(version, "regression", root, from_model="demo-model-v1")["record_found"] is True
    assert build(version, "regression", root, from_model="other-model")["record_found"] is False


@pytest.mark.parametrize("raw", ["", "   ", "one", "1.0", None])
def test_an_empty_or_non_integer_exit_code_is_error(version: str, raw: str | None, tmp_path: Path) -> None:
    check = build(version, "regression", workspace(version, "regression", tmp_path), exit_code_raw=raw)
    assert check["exit_code"] is None
    assert check["outcome"] == "error"


def test_parse_exit_code() -> None:
    assert parse_exit_code(" 1\n") == 1
    assert parse_exit_code("-1") == -1
    assert parse_exit_code("1\n2") is None


@pytest.mark.parametrize(
    ("exit_code", "record", "not_compared", "outcome"),
    [
        (0, True, [], "clean"),
        (0, True, ["a"], "unmeasurable"),
        (1, True, [], "regression"),
        (1, True, ["a"], "regression"),
        (3, False, [], "unmeasurable"),
        (3, True, [], "unmeasurable"),
        (0, False, [], "error"),
        (1, False, [], "error"),
        (2, False, [], "error"),
        (4, False, [], "error"),
        (5, True, [], "error"),
        (None, False, [], "error"),
    ],
)
def test_map_outcome(exit_code: int | None, record: bool, not_compared: list[str], outcome: str) -> None:
    assert map_outcome(exit_code, record, not_compared) == outcome


def test_the_newest_matching_record_wins(version: str, tmp_path: Path) -> None:
    root = workspace(version, "regression", tmp_path)
    runs = root / ".modelpin" / "runs"
    original = next(runs.glob("check-*.json"))
    newer = runs / "check-demo-model-v1-to-demo-model-v2-20261108T120000Z.json"
    shutil.copy(original, newer)
    os.utime(newer, (FRESH + 60, FRESH + 60))
    first = build(version, "regression", root)
    newer.unlink()
    second = build(version, "regression", root)
    assert first["run_key"] != second["run_key"]  # the run key names the record file that was used


# --- reports (5.2: a stale last-report.md is never used) ------------------------------------------------


def test_coverage_notes_come_from_the_records_own_report(version: str, tmp_path: Path) -> None:
    check = build(version, "regression", workspace(version, "regression", tmp_path))
    assert check["coverage_notes"] == [
        "semantic judge (disabled on the offline `fake` provider)",
        (
            "2 of 4 scenario(s) called no tool, so no CI-failing channel could see a content change in them "
            "(`greeting`, `invoice_parse`)"
        ),
        SEMANTIC_NOTE,
    ]
    assert NO_TOOL_NOTE not in check["coverage_notes"]


def test_a_stale_last_report_is_never_used(version: str, tmp_path: Path) -> None:
    # An exit 3 run with no record: only a report written during this step may give coverage notes.
    root = workspace(version, "regression", tmp_path, store_mtime=STALE)
    stale = build(version, "regression", root, exit_code_raw="3")
    assert stale["outcome"] == "unmeasurable"
    assert stale["coverage_notes"] == []
    assert stale["migration_report_markdown"] is None

    os.utime(root / ".modelpin" / "last-report.md", (FRESH, FRESH))
    fresh = build(version, "regression", root, exit_code_raw="3")
    assert fresh["coverage_notes"][0] == "semantic judge (disabled on the offline `fake` provider)"


def test_the_newest_fresh_run_report_beats_last_report(version: str, tmp_path: Path) -> None:
    root = workspace(version, "regression", tmp_path, store_mtime=STALE)
    store = root / ".modelpin"
    (store / "last-report.md").write_text("<sub>coverage: inert this run -- from last report</sub>", encoding="utf-8")
    report = next((store / "runs").glob("check-*.md"))
    report.write_text("<sub>coverage: inert this run -- from the run report</sub>", encoding="utf-8")
    set_mtime(store, FRESH)
    assert build(version, "regression", root, exit_code_raw="3")["coverage_notes"] == ["from the run report"]


def test_the_migration_report_is_sent_only_when_written_in_this_step(version: str, tmp_path: Path) -> None:
    root = workspace(version, "regression", tmp_path)
    assert isinstance(build(version, "regression", root)["migration_report_markdown"], str)
    os.utime(root / ".modelpin" / "migration-report.md", (STALE, STALE))
    assert build(version, "regression", root)["migration_report_markdown"] is None


# --- results, examples and overrides -------------------------------------------------------------------


def test_results_are_ordered_regressions_first(version: str, tmp_path: Path) -> None:
    results = build(version, "regression", workspace(version, "regression", tmp_path))["results"]
    assert isinstance(results, list)
    assert [r["verdict"] for r in results] == ["regression", "regression", "changed_minor", "unchanged"]


def test_confirmed_follows_the_confirmed_note(version: str, tmp_path: Path) -> None:
    results = build(version, "regression", workspace(version, "regression", tmp_path))["results"]
    assert isinstance(results, list)
    assert {r["scenario_id"]: r["confirmed"] for r in results} == {
        "angry_customer": True,
        "refund_request": True,
        "invoice_parse": None,
        "greeting": None,
    }


def test_examples_carry_tool_call_names_only(version: str, tmp_path: Path) -> None:
    check = build(version, "regression", workspace(version, "regression", tmp_path))
    results = {r["scenario_id"]: r for r in check["results"]}
    refund = results["refund_request"]["example"]
    assert refund["baseline"]["tool_calls"] == ["lookup_order", "issue_refund"]
    assert refund["candidate"]["tool_calls"] == ["lookup_order", "lookup_order", "issue_refund"]
    assert '"arguments"' not in json.dumps(check)
    assert '"messages"' not in json.dumps(check)


def test_every_signal_is_copied_and_null_stays_null(version: str, tmp_path: Path) -> None:
    results = build(version, "regression", workspace(version, "regression", tmp_path))["results"]
    assert isinstance(results, list)
    signals = results[0]["signals"]
    assert len(signals) == 11
    assert signals["semantic_score"] is None
    assert signals["tool_arg_match"] is None


def test_scenario_paths_are_relative_to_the_repository(version: str, tmp_path: Path) -> None:
    results = build(version, "regression", workspace(version, "regression", tmp_path))["results"]
    assert isinstance(results, list)
    assert {r["scenario_path"] for r in results} == {
        "scenarios/angry_customer.json",
        "scenarios/greeting.json",
        "scenarios/invoice_parse.json",
        "scenarios/refund_request.json",
    }


def test_match_overrides_are_read_from_scenario_files(version: str, tmp_path: Path) -> None:
    assert build(version, "match-override", workspace(version, "match-override", tmp_path))["match_overrides"] == {
        "refund_request": "superset"
    }


def test_provider_and_models_come_from_the_config_when_not_given(version: str, tmp_path: Path) -> None:
    check = build(version, "setup-failure", workspace(version, "setup-failure", tmp_path))
    assert check["from_model"] == "demo-model-v1"  # first entry of models:
    assert check["provider"] == "fake"  # the only entry of providers:
    assert check["judge_model"] is None
    assert build(version, "setup-failure", workspace(version, "setup-failure", tmp_path / "b"), provider="openai")["provider"] == "openai"


def test_long_text_is_cut_to_its_cap(version: str, tmp_path: Path) -> None:
    root = workspace(version, "regression", tmp_path)
    record_path = next((root / ".modelpin" / "runs").glob("check-*.json"))
    record = json.loads(record_path.read_text(encoding="utf-8"))
    record["results"][0]["explanation"] = "é" * 1500
    record["candidate_runs"]["angry_customer"][0]["final_output"] = "🚀" * 900
    record_path.write_text(json.dumps(record), encoding="utf-8")
    os.utime(record_path, (FRESH, FRESH))
    results = build(version, "regression", root)["results"]
    assert isinstance(results, list)
    first = results[0]
    assert len(first["explanation"]) == 1000
    assert len(first["example"]["candidate"]["output"]) == 600


def test_run_key_is_stable_and_differs_without_a_record(version: str, tmp_path: Path) -> None:
    root = workspace(version, "regression", tmp_path)
    assert build(version, "regression", root)["run_key"] == build(version, "regression", root)["run_key"]
    no_record = build(version, "regression", root, exit_code_raw="4")["run_key"]
    assert no_record != build(version, "regression", root)["run_key"]
    later = build(version, "regression", root, exit_code_raw="4", since=SINCE + 1)["run_key"]
    assert later != no_record  # two failed local runs stay two runs


# --- a scenario list the relay can't read in full is never "clean" (defect review, 9 Nov 2026) -------------


def test_clean_needs_a_complete_scenario_list() -> None:
    assert map_outcome(0, True, [], scenarios_complete=False) == "unmeasurable"
    assert map_outcome(1, True, [], scenarios_complete=False) == "regression"


def test_an_unreadable_scenario_file_turns_clean_into_unmeasurable(version: str, tmp_path: Path) -> None:
    root = workspace(version, "clean", tmp_path)
    (root / "scenarios" / "broken.json").write_bytes(b"{ not json")
    check = build(version, "clean", root)
    assert check["outcome"] == "unmeasurable"
    assert any("couldn't read every scenario file" in n for n in check["coverage_notes"])


def test_a_missing_scenarios_folder_turns_clean_into_unmeasurable(version: str, tmp_path: Path) -> None:
    root = workspace(version, "clean", tmp_path)
    shutil.rmtree(root / "scenarios")
    assert build(version, "clean", root)["outcome"] == "unmeasurable"


def test_a_scenario_file_with_a_byte_order_mark_is_read(version: str, tmp_path: Path) -> None:
    root = workspace(version, "clean", tmp_path)
    for path in (root / "scenarios").glob("*.json"):
        path.write_bytes(b"\xef\xbb\xbf" + path.read_bytes())
    assert build(version, "clean", root)["outcome"] == "clean"
