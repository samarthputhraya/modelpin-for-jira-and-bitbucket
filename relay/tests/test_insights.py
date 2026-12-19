"""The Code Insights report and annotations (BUILD_BRIEF 5.3), posted through a fake proxy (no network)."""

from __future__ import annotations

import copy
import io
import json
import urllib.error
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any, cast

from golden import golden_events

from modelpin_relay import insights


def check(version: str, case: str) -> dict[str, Any]:
    event = golden_events(version)[case]
    assert isinstance(event["check"], dict)
    return copy.deepcopy(event["check"])


def data(report: dict[str, Any]) -> dict[str, Any]:
    return {item["title"]: item["value"] for item in report["data"]}


def test_regression_report(version: str) -> None:
    c = check(version, "regression")
    report = insights.check_report(c, "0.5.3", 5, "https://bitbucket.org/w/r/pipelines/results/7")
    assert report["result"] == "FAILED"
    assert report["title"] == "Modelpin model check"
    assert report["report_type"] == "TEST"
    assert report["reporter"] == "Modelpin"
    # The pipeline run, with the check's run key on the end for `modelpin-relay decision`.
    assert report["link"] == f"https://bitbucket.org/w/r/pipelines/results/7#modelpin-run-{c['run_key']}"
    assert "external_id" not in report
    assert report["details"] == (
        "2 regressions moving from demo-model-v1 to demo-model-v2 (4 scenarios, 5 runs each), "
        "confirmed on a second set of runs."
    )
    assert data(report) == {
        "From model": "demo-model-v1",
        "To model": "demo-model-v2",
        "Outcome": "regression",
        "Regressions": 2,
        "Confirmed regressions": 2,
        "Minor changes": 1,
        "Unchanged": 1,
        "Unmeasurable": 0,
        "Runs per scenario": 5,
        "Modelpin version": "0.5.3",
    }
    assert len(report["data"]) == 10


def test_confirmed_only_when_every_regression_is(version: str) -> None:
    c = check(version, "regression")
    c["results"][0]["confirmed"] = False
    assert "confirmed" not in insights.details_sentence(c, 5)


def test_clean_report_is_the_only_pass(version: str) -> None:
    report = insights.check_report(check(version, "clean"), "0.5.3", 5, None)
    assert report["result"] == "PASSED"
    assert report["details"] == "No regression on 4 scenarios."
    assert "link" not in report


def test_clean_with_a_minor_change(version: str) -> None:
    c = check(version, "clean")
    c["counts"]["changed_minor"] = 1
    c["counts"]["unchanged"] = 3
    assert insights.details_sentence(c, 5) == "No regression on 4 scenarios (1 minor change)."


def test_unmeasurable_and_error_fail_and_never_say_regression(version: str) -> None:
    for case in ("edited-scenario", "no-baseline", "missing-trace", "setup-failure", "usage-error"):
        report = insights.check_report(check(version, case), None, None, None)
        assert report["result"] == "FAILED", case
        assert "regression" not in report["details"].lower(), case
        assert data(report)["Modelpin version"] == "unknown"
    edited = insights.check_report(check(version, "edited-scenario"), "0.5.3", 5, None)
    assert edited["details"].startswith("Modelpin couldn't measure 2 of 4 scenarios moving to demo-model-v2")
    assert data(edited)["Unmeasurable"] == 2
    nothing = insights.check_report(check(version, "no-baseline"), "0.5.3", None, None)
    assert nothing["details"].startswith("Modelpin couldn't compare any scenario")
    assert "Runs per scenario" not in data(nothing)


def test_pending_and_skip_reports_carry_data() -> None:
    pending = insights.pending_report("gpt-5.4-nano-2026-03-17", "0.5.3", None)
    assert pending["result"] == "PENDING"
    assert data(pending) == {"From model": "gpt-5.4-nano-2026-03-17", "Outcome": "pending", "Modelpin version": "0.5.3"}
    skip = insights.skip_report("No model or scenario change in this pull request", None, None, None)
    assert skip["result"] == "PASSED"
    assert skip["details"] == "No model or scenario change in this pull request"
    assert data(skip)["Outcome"] == "skipped"


def test_annotations_for_regressions_and_minor_changes(version: str) -> None:
    notes = insights.annotations_for(check(version, "regression"))
    assert [n["external_id"] for n in notes] == [
        "modelpin-angry_customer",
        "modelpin-refund_request",
        "modelpin-invoice_parse",
    ]
    regression, _, minor = notes
    assert regression["severity"] == "HIGH" and regression["result"] == "FAILED"
    assert regression["annotation_type"] == "BUG"
    assert regression["path"] == "scenarios/angry_customer.json"
    assert regression["summary"] == "Regression in angry_customer moving to demo-model-v2"
    assert minor["severity"] == "MEDIUM" and "result" not in minor
    assert insights.annotations_for(check(version, "clean")) == []


def test_runs_per_scenario(version: str) -> None:
    assert insights.runs_per_scenario(check(version, "regression"), None) == 5
    assert insights.runs_per_scenario(check(version, "no-baseline"), 7) == 7


class Recorder:
    def __init__(self, statuses: list[int]) -> None:
        self.statuses = statuses
        self.calls: list[tuple[str, str, Any]] = []

    @contextmanager
    def _ok(self, status: int) -> Iterator[Any]:
        response = io.BytesIO(b"{}")
        response.status = status  # type: ignore[attr-defined]
        yield response

    def open(self, request: urllib.request.Request, timeout: float) -> Any:
        body = json.loads(request.data) if request.data else None  # type: ignore[arg-type]
        self.calls.append((request.get_method(), request.full_url, body))
        status = self.statuses.pop(0)
        if status >= 400:
            raise urllib.error.HTTPError(request.full_url, status, "x", {}, io.BytesIO(b""))  # type: ignore[arg-type]
        return self._ok(status)


TARGET = insights.Target("modelpin-demo", "support-bot", "0123456789abcdef0123456789abcdef01234567")


def test_post_puts_the_report_then_the_annotations_through_the_proxy_url(version: str) -> None:
    recorder = Recorder([200, 200])
    c = check(version, "regression")
    posted = insights.post(
        TARGET,
        insights.check_report(c, "0.5.3", 5, None),
        insights.annotations_for(c),
        opener=cast(urllib.request.OpenerDirector, recorder),
        sleep=lambda _: None,
    )
    assert posted.ok
    (put, post) = recorder.calls
    assert put[0] == "PUT"
    assert put[1] == (
        "http://api.bitbucket.org/2.0/repositories/modelpin-demo/support-bot/commit/"
        "0123456789abcdef0123456789abcdef01234567/reports/modelpin-check"
    )
    assert post[0] == "POST" and post[1].endswith("/reports/modelpin-check/annotations")
    assert len(post[2]) == 3


def test_replace_deletes_the_old_report_first_and_a_missing_one_is_fine() -> None:
    recorder = Recorder([404, 200])
    posted = insights.post(
        TARGET,
        insights.pending_report("m", "0.5.3", None),
        replace=True,
        opener=cast(urllib.request.OpenerDirector, recorder),
        sleep=lambda _: None,
    )
    assert posted.ok
    assert [c[0] for c in recorder.calls] == ["DELETE", "PUT"]
    assert posted.steps == ["report DELETE 404", "report PUT PENDING 200"]


def test_a_5xx_is_retried_once_and_a_4xx_is_not() -> None:
    retried = Recorder([502, 200])
    assert insights.post(TARGET, insights.pending_report("m", None, None), opener=cast(urllib.request.OpenerDirector, retried), sleep=lambda _: None).ok
    assert len(retried.calls) == 2
    refused = Recorder([400])
    posted = insights.post(TARGET, insights.pending_report("m", None, None), opener=cast(urllib.request.OpenerDirector, refused), sleep=lambda _: None)
    assert not posted.ok
    assert len(refused.calls) == 1


def test_the_proxy_is_http_on_port_29418() -> None:
    assert insights.PROXY == "http://localhost:29418"
    assert insights.API.startswith("http://api.bitbucket.org/")
