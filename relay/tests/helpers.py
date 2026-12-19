"""Shared test helpers: lay a Modelpin fixture case out as a repository, with controlled file times.

Each Modelpin version the relay is tested with has its own fixture set, tests/fixtures/modelpin-<version>, captured
by scripts/capture_fixtures.sh. The `version` fixture (conftest.py) runs a test once for each set.
"""

from __future__ import annotations

import json
import os
import re
import shutil
from pathlib import Path
from typing import Any

from modelpin_relay.payload import CheckInputs, Source

TESTS = Path(__file__).parent
FIXTURE_ROOT = TESTS / "fixtures"
#: 0.5.3's golden events stay where App B's and the contract package's tests read them.
GOLDEN = FIXTURE_ROOT / "events"
REPO_ROOT = TESTS.parent.parent
SCHEMA_PATH = REPO_ROOT / "packages" / "contract" / "schema" / "modelpin-event.v1.schema.json"
CONTRACT_FIXTURES = REPO_ROOT / "packages" / "contract" / "fixtures"

#: The Modelpin versions with a fixture set; test_fixtures.py checks this equals TESTED_MODELPIN_VERSIONS.
MODELPIN_VERSIONS = ("0.5.3", "0.5.8")

#: The step start used by every test (an arbitrary fixed Unix time).
SINCE = 1_794_211_200.0
FRESH = SINCE + 10
STALE = SINCE - 3_600

CHECK_CASES = (
    "regression",
    "clean",
    "match-override",
    "edited-scenario",
    "no-baseline",
    "missing-trace",
    "usage-error",
    "setup-failure",
)


def fixtures_dir(version: str) -> Path:
    return FIXTURE_ROOT / f"modelpin-{version}"


def golden_dir(version: str) -> Path:
    return GOLDEN if version == "0.5.3" else FIXTURE_ROOT / f"events-{version}"


def fixed_source() -> Source:
    return Source(ci="local", repo_key="local:modelpin-fixtures", commit="1" * 40, branch="main")


def exit_code_of(version: str, case: str) -> str:
    return (fixtures_dir(version) / case / "exit_code.txt").read_text(encoding="utf-8").strip()


def to_model_of(version: str, case: str) -> str:
    """The --to of the case's command; the usage-error case had none, so the pipeline's candidate stands in."""
    command = (fixtures_dir(version) / case / "command.txt").read_text(encoding="utf-8")
    found = re.search(r"--to\s+(\S+)", command)
    return found.group(1) if found else "demo-model-v2"


def set_mtime(root: Path, when: float) -> None:
    for path in root.rglob("*"):
        if path.is_file():
            os.utime(path, (when, when))


def workspace(version: str, case: str, root: Path, *, store_mtime: float = FRESH) -> Path:
    """Copies the case's config, scenarios and `.modelpin/` store into `root` and sets the store's file times."""
    source = fixtures_dir(version) / case
    shutil.copytree(source / "input", root, dirs_exist_ok=True)
    store = root / ".modelpin"
    if (source / "store").is_dir():
        shutil.copytree(source / "store", store)
        hidden = store / "dot-gitignore"
        if hidden.exists():
            hidden.rename(store / ".gitignore")
        set_mtime(store, store_mtime)
    return root


def inputs_for(version: str, case: str, root: Path, **changes: Any) -> CheckInputs:
    values: dict[str, Any] = {
        "exit_code_raw": exit_code_of(version, case),
        "since": SINCE,
        "to_model": to_model_of(version, case),
        "from_model": None,
        "provider": None,
        "config_path": root / "modelpin.yaml",
        "store_dir": root / ".modelpin",
        "scenarios_dir": None,
        "repo_root": root,
    }
    values.update(changes)
    return CheckInputs(**values)


def load_schema() -> dict[str, Any]:
    data = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    assert isinstance(data, dict)
    return data
