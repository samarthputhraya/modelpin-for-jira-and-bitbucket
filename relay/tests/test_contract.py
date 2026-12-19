"""Every event the relay builds validates against the shared v1 schema, and the shared HMAC vectors pass."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import pytest
from golden import golden_events, render
from helpers import (
    CHECK_CASES,
    CONTRACT_FIXTURES,
    fixed_source,
    golden_dir,
    inputs_for,
    load_schema,
    workspace,
)
from jsonschema import Draft202012Validator

from modelpin_relay.payload import build_check, make_event
from modelpin_relay.signing import header_value, signature

VALIDATOR = Draft202012Validator(load_schema())


def errors(event: dict[str, Any]) -> list[str]:
    return [f"{list(e.absolute_path)}: {e.message}" for e in VALIDATOR.iter_errors(event)]


@pytest.mark.parametrize("case", [*CHECK_CASES, "watch"])
def test_every_fixture_event_validates(version: str, case: str) -> None:
    assert errors(golden_events(version)[case]) == []


@pytest.mark.parametrize("case", CHECK_CASES)
def test_sample_events_validate_too(version: str, case: str, tmp_path: Path) -> None:
    built = build_check(inputs_for(version, case, workspace(version, case, tmp_path)), fixed_source())
    event = make_event(
        "check",
        fixed_source(),
        check=built.payload,
        watch=None,
        sample=True,
        modelpin_version=None,
        truncated=built.truncated,
    )
    assert errors(event) == []


def test_golden_events_are_current(version: str) -> None:
    """Regenerate with `python tests/golden.py` after a relay change; App B's tests read 0.5.3's files."""
    expected = golden_events(version)
    folder = golden_dir(version)
    on_disk = sorted(p.name for p in folder.iterdir() if p.is_dir())
    assert on_disk == sorted(expected)
    for case, event in expected.items():
        assert (folder / case / "event.json").read_text(encoding="utf-8") == render(event), case


VECTORS = json.loads((CONTRACT_FIXTURES / "hmac-vectors.json").read_text(encoding="utf-8"))["vectors"]
HEADER_CASES = json.loads((CONTRACT_FIXTURES / "signature-headers.json").read_text(encoding="utf-8"))["cases"]
VALID_HEADER = re.compile(r"t=[0-9]{10},v1=[0-9a-f]{64}")


@pytest.mark.parametrize("vector", VECTORS, ids=[v["name"] for v in VECTORS])
def test_hmac_vectors(vector: dict[str, Any]) -> None:
    body = vector["body"].encode("utf-8")
    assert len(body) == vector["body_utf8_bytes"]
    assert signature(vector["secret"], vector["timestamp"], body) == vector["expected_v1"]


def test_the_vectors_include_non_ascii_text() -> None:
    body = next(v["body"] for v in VECTORS if v["name"] == "non-ascii")
    assert "é" in body and "🚀" in body


def test_the_header_the_relay_sends_has_the_only_valid_shape() -> None:
    vector = VECTORS[0]
    value = header_value(vector["secret"], vector["timestamp"], vector["body"].encode("utf-8"))
    assert VALID_HEADER.fullmatch(value)
    valid = [c["header"] for c in HEADER_CASES if c["valid"]]
    invalid = [c["header"] for c in HEADER_CASES if not c["valid"] and c["header"] is not None]
    assert all(VALID_HEADER.fullmatch(h) for h in valid)
    assert not any(VALID_HEADER.fullmatch(h) for h in invalid)
