"""The relay never follows a link out of the files Modelpin wrote (security review of task 4, 9 Nov 2026).

`.modelpin/` and `scenarios/` come from the pull request being checked. A committed link to a file the CI job can
read (for example `/proc/self/environ`, which holds the secured variables) must never reach the event or the log.
File links need a privilege on Windows, so those tests skip there and run on Linux CI, where the relay runs;
folder links are tested everywhere, with a directory junction on Windows.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import pytest
from helpers import FRESH, fixed_source, inputs_for, set_mtime, workspace

from modelpin_relay.modelpin_files import ModelpinFileError, _read_text
from modelpin_relay.payload import build_check

SECRET = "MODELPIN_WEBHOOK_SECRET=never-leave-the-ci-job"


def link_file(target: Path, link: Path) -> None:
    try:
        os.symlink(target, link)
    except OSError as exc:  # Windows without Developer Mode or the symlink privilege
        pytest.skip(f"file links are not available here: {exc}")


def link_dir(target: Path, link: Path) -> None:
    try:
        os.symlink(target, link, target_is_directory=True)
        return
    except OSError:
        if sys.platform != "win32":
            raise
    import _winapi  # junctions need no privilege on Windows

    _winapi.CreateJunction(str(target), str(link))  # type: ignore[attr-defined]


def secret_file(folder: Path, name: str) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / name
    path.write_text(f"<sub>coverage: inert this run -- {SECRET}</sub>\n{SECRET}\n", encoding="utf-8")
    os.utime(path, (FRESH, FRESH))
    return path


def event_text(version: str, root: Path, **changes: object) -> str:
    return json.dumps(build_check(inputs_for(version, "regression", root, **changes), fixed_source()).payload)


def test_a_linked_migration_report_is_never_read(version: str, tmp_path: Path) -> None:
    root = workspace(version, "regression", tmp_path / "repo")
    report = root / ".modelpin" / "migration-report.md"
    report.unlink()
    link_file(secret_file(tmp_path / "outside", "environ"), report)
    text = event_text(version, root)
    assert SECRET not in text
    assert json.loads(text)["migration_report_markdown"] is None


def test_a_linked_report_gives_no_coverage_notes(version: str, tmp_path: Path) -> None:
    root = workspace(version, "regression", tmp_path / "repo", store_mtime=FRESH - 7_200)  # the record is stale
    last = root / ".modelpin" / "last-report.md"
    last.unlink()
    for old in (root / ".modelpin" / "runs").glob("check-*.md"):
        old.unlink()
    link_file(secret_file(tmp_path / "outside", "environ"), last)
    assert SECRET not in event_text(version, root, exit_code_raw="3")


def test_a_linked_run_record_or_baseline_is_not_used(version: str, tmp_path: Path) -> None:
    root = workspace(version, "regression", tmp_path / "repo")
    store = root / ".modelpin"
    record = next((store / "runs").glob("check-*.json"))
    outside = tmp_path / "outside"
    outside.mkdir()
    moved = outside / record.name
    record.rename(moved)
    link_file(moved, record)
    assert json.loads(event_text(version, root))["record_found"] is False


def test_a_linked_scenario_file_is_skipped(version: str, tmp_path: Path) -> None:
    root = workspace(version, "regression", tmp_path / "repo")
    planted = tmp_path / "outside" / "planted.json"
    planted.parent.mkdir()
    planted.write_text(json.dumps({"id": SECRET}), encoding="utf-8")
    link_file(planted, root / "scenarios" / "planted.json")
    assert SECRET not in event_text(version, root)


def test_a_linked_folder_cannot_lead_outside_the_store(version: str, tmp_path: Path) -> None:
    root = workspace(version, "regression", tmp_path / "repo", store_mtime=FRESH - 7_200)
    store = root / ".modelpin"
    for path in (store / "runs").iterdir():
        path.unlink()
    (store / "runs").rmdir()
    (store / "last-report.md").unlink()
    outside = tmp_path / "outside"
    secret_file(outside, "check-demo-model-v1-to-demo-model-v2-20261108T120000Z.md")
    link_dir(outside, store / "runs")
    set_mtime(outside, FRESH)
    assert SECRET not in event_text(version, root, exit_code_raw="3")


def test_a_linked_scenarios_subfolder_cannot_lead_outside(version: str, tmp_path: Path) -> None:
    root = workspace(version, "regression", tmp_path / "repo")
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "planted.json").write_text(json.dumps({"id": SECRET}), encoding="utf-8")
    link_dir(outside, root / "scenarios" / "more")
    assert SECRET not in event_text(version, root)


def test_a_linked_store_folder_is_not_read_at_all(version: str, tmp_path: Path) -> None:
    # The second security review: `.modelpin` itself is a link the pull request committed.
    real = workspace(version, "regression", tmp_path / "elsewhere")
    secret_file(real / ".modelpin", "migration-report.md")
    root = tmp_path / "repo"
    root.mkdir()
    for name in ("modelpin.yaml", "scenarios"):
        (real / name).rename(root / name)
    link_dir(real / ".modelpin", root / ".modelpin")
    built = build_check(inputs_for(version, "regression", root), fixed_source())
    text = json.dumps(built.payload)
    assert SECRET not in text
    assert built.payload["record_found"] is False
    assert built.payload["outcome"] == "error"  # fails closed, never clean
    assert built.warnings == ["the store folder is a link or outside the working folder, so it was not read"]


def test_a_linked_scenarios_folder_is_not_read_at_all(version: str, tmp_path: Path) -> None:
    root = workspace(version, "regression", tmp_path / "repo")
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "planted.json").write_text(json.dumps({"id": SECRET}), encoding="utf-8")
    for path in (root / "scenarios").iterdir():
        path.unlink()
    (root / "scenarios").rmdir()
    link_dir(outside, root / "scenarios")
    built = build_check(inputs_for(version, "regression", root), fixed_source())
    assert SECRET not in json.dumps(built.payload)
    assert built.warnings == ["the scenarios folder is a link or outside the working folder, so it was not read"]


def test_folders_outside_the_working_folder_are_refused(tmp_path: Path) -> None:
    from modelpin_relay.modelpin_files import safe_folder

    root = tmp_path / "repo"
    (root / "inside" / "deeper").mkdir(parents=True)
    assert safe_folder(root / "inside" / "deeper", root)
    assert safe_folder(root / "not-yet-created", root)
    assert safe_folder(root, root)
    assert not safe_folder(tmp_path / "elsewhere", root)
    assert not safe_folder(root / ".." / "elsewhere", root)
    assert not safe_folder(Path("/etc") if os.name != "nt" else Path("C:/Windows"), root)
    (root / "a-file").write_text("x", encoding="utf-8")
    assert not safe_folder(root / "a-file", root)


def test_a_path_that_lstat_reports_as_a_link_is_refused(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # Runs on every OS: stands in for a file link where creating one needs a privilege (Windows).
    import stat as stat_module

    import modelpin_relay.modelpin_files as files

    target = tmp_path / "report.md"
    target.write_text(SECRET, encoding="utf-8")
    real_lstat = os.lstat

    class LinkStat:
        st_mode = stat_module.S_IFLNK | 0o777
        st_mtime = FRESH

    def fake_lstat(path: object) -> object:
        return LinkStat() if Path(str(path)) == target else real_lstat(path)  # type: ignore[arg-type]

    monkeypatch.setattr(files.os, "lstat", fake_lstat)
    with pytest.raises(ModelpinFileError, match="links are not followed"):
        _read_text(target)
    assert files._regular_mtime(target) is None


def test_only_regular_files_are_read(tmp_path: Path) -> None:
    (tmp_path / "folder.md").mkdir()
    with pytest.raises(ModelpinFileError):
        _read_text(tmp_path / "folder.md")
    inside = tmp_path / "store" / "ok.md"
    inside.parent.mkdir()
    inside.write_bytes(b"fine\r\n")
    assert _read_text(inside, base=tmp_path / "store") == "fine\n"
    with pytest.raises(ModelpinFileError):
        _read_text(inside, base=tmp_path / "elsewhere")
