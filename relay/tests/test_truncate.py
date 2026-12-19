"""The 180,000-byte cap and the truncation order (BUILD_BRIEF 5.2)."""

from __future__ import annotations

import copy
from typing import Any

import pytest
from golden import golden_events

from modelpin_relay.truncate import MAX_BODY_BYTES, EventTooLarge, encode, fit


def regression_event(version: str) -> dict[str, Any]:
    return copy.deepcopy(golden_events(version)["regression"])


def test_a_small_event_is_untouched(version: str) -> None:
    event = regression_event(version)
    before = encode(event)
    assert fit(event) == before
    assert event["truncated"] == []


def test_the_migration_report_is_shortened_first(version: str) -> None:
    event = regression_event(version)
    event["check"]["migration_report_markdown"] = "x" * 39_000 + "🚀" * 1_000
    cap = len(encode(event)) - 20_000
    body = fit(event, cap)
    assert len(body) <= cap
    assert event["truncated"] == ["migration_report_markdown"]
    assert event["check"]["results"][0]["example"] is not None
    body.decode("utf-8")  # never cut inside a multi-byte character


def test_examples_are_shortened_after_the_report(version: str) -> None:
    event = regression_event(version)
    for result in event["check"]["results"]:
        if result["example"]:
            for side in result["example"].values():
                if side:
                    side["output"] = "y" * 600
    no_report = copy.deepcopy(event)
    no_report["check"]["migration_report_markdown"] = None
    cap = len(encode(no_report)) - 500
    fit(event, cap)
    assert event["check"]["migration_report_markdown"] is None
    assert event["truncated"] == ["migration_report_markdown", "examples"]
    outputs = [
        side["output"]
        for r in event["check"]["results"]
        if r["example"]
        for side in r["example"].values()
        if side and side["output"]
    ]
    assert outputs and all(len(o) <= 200 for o in outputs)


def test_unchanged_results_are_dropped_last_and_counts_stay_whole(version: str) -> None:
    event = regression_event(version)
    stripped = copy.deepcopy(event)
    stripped["check"]["migration_report_markdown"] = None
    for result in stripped["check"]["results"]:
        result["example"] = None
    cap = len(encode(stripped)) - 10
    fit(event, cap)
    assert event["truncated"] == ["migration_report_markdown", "examples", "unchanged_results"]
    assert [r["verdict"] for r in event["check"]["results"]] == ["regression", "regression", "changed_minor"]
    assert event["check"]["counts"]["unchanged"] == 1


def test_an_event_that_cannot_fit_is_refused(version: str) -> None:
    with pytest.raises(EventTooLarge):
        fit(regression_event(version), 500)


def test_the_relay_cap_is_below_the_web_trigger_cap() -> None:
    web_trigger_cap = 190_000  # BUILD_BRIEF 5.1, packages/contract MAX_BODY_BYTES
    assert MAX_BODY_BYTES == 180_000
    assert MAX_BODY_BYTES < web_trigger_cap
