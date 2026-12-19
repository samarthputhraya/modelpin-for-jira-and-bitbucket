"""Golden events: what the relay builds from each Modelpin fixture case, with a fixed event id and time.

0.5.3's live in tests/fixtures/events/<case>/event.json (the contract package's and App B's tests read them), each
later version's in tests/fixtures/events-<version>/<case>/event.json; tests/fixtures/ is the only place these model
outputs may be copied to (the project's rules). test_contract.py fails when they are out of date; regenerate all with:

    .venv/Scripts/python tests/golden.py      (Windows)    .venv/bin/python tests/golden.py
"""

from __future__ import annotations

import hashlib
import json
import sys
import tempfile
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).parent))

from helpers import (
    CHECK_CASES,
    MODELPIN_VERSIONS,
    fixed_source,
    fixtures_dir,
    golden_dir,
    inputs_for,
    workspace,
)

from modelpin_relay.modelpin_files import read_watch_output
from modelpin_relay.payload import build_check, build_watch, make_event

NOW = datetime(2026, 11, 8, 11, 30, tzinfo=UTC)


def _event_id(version: str, case: str) -> str:
    # 0.5.3's ids are the ones its committed events already carry; a later version's events get their own.
    name = f"golden-{case}" if version == "0.5.3" else f"golden-{version}-{case}"
    return str(uuid.UUID(bytes=hashlib.sha256(name.encode()).digest()[:16], version=4))


def golden_events(version: str = "0.5.3") -> dict[str, dict[str, Any]]:
    events: dict[str, dict[str, Any]] = {}
    for case in CHECK_CASES:
        with tempfile.TemporaryDirectory() as folder:
            root = workspace(version, case, Path(folder))
            built = build_check(inputs_for(version, case, root), fixed_source())
            events[case] = make_event(
                "check",
                fixed_source(),
                check=built.payload,
                watch=None,
                sample=False,
                modelpin_version=built.modelpin_version or version,
                truncated=built.truncated,
                event_id=_event_id(version, case),
                now=NOW,
            )
    watch = build_watch(read_watch_output(fixtures_dir(version) / "watch" / "stdout.txt"))
    events["watch"] = make_event(
        "watch",
        fixed_source(),
        check=None,
        watch=watch.payload,
        sample=False,
        modelpin_version=watch.modelpin_version,
        truncated=[],
        event_id=_event_id(version, "watch"),
        now=NOW,
    )
    return events


def render(event: dict[str, Any]) -> str:
    return json.dumps(event, ensure_ascii=False, indent=2) + "\n"


def write() -> None:
    for version in MODELPIN_VERSIONS:
        for case, event in golden_events(version).items():
            folder = golden_dir(version) / case
            folder.mkdir(parents=True, exist_ok=True)
            (folder / "event.json").write_text(render(event), encoding="utf-8", newline="\n")
            print(f"wrote {folder.relative_to(golden_dir(version).parent.parent)}/event.json")


if __name__ == "__main__":
    write()
