"""The committed Modelpin fixtures still say what BUILD_BRIEF 8.4 expects of them, for every tested version.

Each set is Modelpin's own output, captured by scripts/capture_fixtures.sh. 0.5.8 differs from 0.5.3 only as
docs/ENGINE_058_TEST.md lists ("Every difference and its cause"); a test that expects a difference names its row.
"""

import json

import pytest
from helpers import FIXTURE_ROOT, MODELPIN_VERSIONS, fixtures_dir

from modelpin_relay import TESTED_MODELPIN_VERSIONS

# Exit codes from BUILD_BRIEF 8.4 and Appendix A.2; match-override and watch as first observed. The same for 0.5.3
# and 0.5.8 (ENGINE_058_TEST.md, "What was run": same 9 cases, same exit codes).
EXPECTED_EXIT = {
    "regression": 1,
    "clean": 0,
    "match-override": 1,
    "edited-scenario": 0,
    "no-baseline": 3,
    "missing-trace": 3,
    "usage-error": 2,
    "setup-failure": 4,
    "watch": 1,
}


def _manifest(version: str) -> dict[str, object]:
    data = json.loads((fixtures_dir(version) / "manifest.json").read_text(encoding="utf-8"))
    assert isinstance(data, dict)
    return data


def test_every_tested_version_has_a_fixture_set() -> None:
    assert set(MODELPIN_VERSIONS) == TESTED_MODELPIN_VERSIONS
    on_disk = {p.name.removeprefix("modelpin-") for p in FIXTURE_ROOT.glob("modelpin-*") if p.is_dir()}
    assert on_disk == TESTED_MODELPIN_VERSIONS


def test_manifest_names_the_modelpin_that_wrote_the_set(version: str) -> None:
    # ENGINE_058_TEST.md row 1: the version is the only thing that differs here.
    assert _manifest(version)["modelpin"] == f"modelpin {version}"
    assert _manifest(version)["generator"] == "relay/scripts/capture_fixtures.sh"


@pytest.mark.parametrize(("case", "code"), sorted(EXPECTED_EXIT.items()))
def test_case_exit_code(version: str, case: str, code: int) -> None:
    recorded = int((fixtures_dir(version) / case / "exit_code.txt").read_text(encoding="utf-8"))
    assert recorded == code
    cases = _manifest(version)["cases"]
    assert isinstance(cases, dict)
    assert cases[case]["exit_code"] == code


def test_every_case_is_expected(version: str) -> None:
    cases = _manifest(version)["cases"]
    assert isinstance(cases, dict)
    assert set(cases) == set(EXPECTED_EXIT)


def test_both_sets_ran_the_same_commands() -> None:
    commands = {v: {c: d["command"] for c, d in _cases(v).items()} for v in MODELPIN_VERSIONS}
    assert all(c == commands["0.5.3"] for c in commands.values())


def _cases(version: str) -> dict[str, dict[str, object]]:
    cases = _manifest(version)["cases"]
    assert isinstance(cases, dict)
    return cases


@pytest.mark.parametrize("case", ["regression", "clean", "match-override", "edited-scenario"])
def test_compared_runs_have_a_run_record(version: str, case: str) -> None:
    records = list((fixtures_dir(version) / case / "store" / "runs").glob("check-*.json"))
    assert len(records) == 1
    record = json.loads(records[0].read_text(encoding="utf-8"))
    assert record["modelpin_version"] == version  # ENGINE_058_TEST.md row 1
    assert record["exit_code"] == EXPECTED_EXIT[case]


def test_edited_scenarios_are_not_compared(version: str) -> None:
    record_path = next((fixtures_dir(version) / "edited-scenario" / "store" / "runs").glob("check-*.json"))
    record = json.loads(record_path.read_text(encoding="utf-8"))
    compared = {r["scenario_id"] for r in record["results"]}
    assert compared == {"greeting", "invoice_parse"}


@pytest.mark.parametrize("case", ["no-baseline", "usage-error", "setup-failure"])
def test_runs_that_compared_nothing_have_no_run_record(version: str, case: str) -> None:
    assert not list((fixtures_dir(version) / case).glob("store/runs/check-*.json"))

