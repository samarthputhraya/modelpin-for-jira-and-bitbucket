"""`modelpin-relay decision`: the merge gate reads the decision recorded in Jira (DECISIONS, 10 Dec 2026)."""

from __future__ import annotations

import io
import json
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, cast

import pytest
from helpers import CONTRACT_FIXTURES, REPO_ROOT
from jsonschema import Draft202012Validator

from modelpin_relay import cli, insights
from modelpin_relay import decision as gate
from modelpin_relay.transport import SendResult

QUERY_SCHEMA = json.loads(
    (REPO_ROOT / "packages" / "contract" / "schema" / "modelpin-decision-query.v1.schema.json").read_text("utf-8")
)
FIXTURES = json.loads((CONTRACT_FIXTURES / "decision-queries.json").read_text("utf-8"))
SECRET = "0123456789abcdef" * 4
URL = "https://example.invalid/public/secret-path-1234"
COMMIT = "0123456789abcdef0123456789abcdef01234567"
RUN = "9" * 64
LINK = "https://bitbucket.org/modelpin-demo/support-bot/pipelines/results/52"
ENV = {
    "BITBUCKET_BUILD_NUMBER": "53",
    "BITBUCKET_WORKSPACE": "modelpin-demo",
    "BITBUCKET_REPO_SLUG": "support-bot",
    "BITBUCKET_COMMIT": COMMIT,
    "BITBUCKET_BRANCH": "SUP-4-switch-model",
    "BITBUCKET_GIT_HTTP_ORIGIN": "http://bitbucket.org/modelpin-demo/support-bot",
    "MODELPIN_WEBHOOK_URL": URL,
    "MODELPIN_WEBHOOK_SECRET": SECRET,
}


def failed_report(items: int = 10) -> dict[str, Any]:
    data = [
        {"title": "From model", "type": "TEXT", "value": "claude-sonnet-4-5-20250929"},
        {"title": "To model", "type": "TEXT", "value": "claude-sonnet-5-5"},
        {"title": "Outcome", "type": "TEXT", "value": "regression"},
        {"title": "Regressions", "type": "NUMBER", "value": 2},
        {"title": "Confirmed regressions", "type": "NUMBER", "value": 2},
        {"title": "Minor changes", "type": "NUMBER", "value": 1},
        {"title": "Unchanged", "type": "NUMBER", "value": 5},
        {"title": "Unmeasurable", "type": "NUMBER", "value": 0},
        {"title": "Runs per scenario", "type": "NUMBER", "value": 3},
        {"title": "Modelpin version", "type": "TEXT", "value": "0.5.8"},
    ][: items - 1] + [{"title": "Modelpin version", "type": "TEXT", "value": "0.5.8"}]
    return {
        "uuid": "{11111111-2222-3333-4444-555555555555}",
        "created_on": "2026-12-10T10:00:00+00:00",
        "title": "Modelpin model check",
        "external_id": "modelpin-check",
        "details": "2 regressions moving to claude-sonnet-5-5.",
        "report_type": "TEST",
        "reporter": "Modelpin",
        "result": "FAILED",
        "link": f"{LINK}#modelpin-run-{RUN}",
        "data": data,
    }


def titles(report: dict[str, Any]) -> list[str]:
    return [d["title"] for d in report["data"]]


def test_the_query_fits_the_contract_schema_and_the_shared_fixtures_agree() -> None:
    validator = Draft202012Validator(QUERY_SCHEMA)
    built = gate.query(
        "bitbucket:modelpin-demo/support-bot", COMMIT, RUN, "a", "b", now=datetime(2026, 12, 10, tzinfo=UTC)
    )
    assert list(validator.iter_errors(built)) == []
    assert built["sent_at"] == "2026-12-10T00:00:00Z"
    assert built["schema"] == gate.SCHEMA == QUERY_SCHEMA["properties"]["schema"]["const"]
    for valid in FIXTURES["valid"]:
        assert list(validator.iter_errors(valid)) == []
    for case in FIXTURES["invalid"]:
        assert list(validator.iter_errors(case["query"])), case["why"]


def test_a_go_is_added_and_only_writable_fields_are_kept() -> None:
    out = gate.with_decision(failed_report(), "go")
    # Never external_id: it is the path's report id, and Bitbucket refuses a body that names another (HTTP 400).
    assert set(out) == {"title", "details", "report_type", "reporter", "result", "link", "data"}
    assert out["link"] == f"{LINK}#modelpin-run-{RUN}" and gate.run_key_of(out) == RUN
    assert out["result"] == "FAILED"
    assert len(out["data"]) == 10
    assert titles(out)[-1] == "Decision" and out["data"][-1]["value"] == "go"
    assert "Modelpin version" not in titles(out)
    assert out["details"] == f"{gate.SENTENCES['go']} 2 regressions moving to claude-sonnet-5-5."


def test_room_is_made_only_when_the_report_is_full() -> None:
    out = gate.with_decision(failed_report(items=9), "go")
    assert titles(out)[-2:] == ["Modelpin version", "Decision"]


def test_it_is_idempotent_and_a_later_answer_replaces_the_earlier_one() -> None:
    once = gate.with_decision(failed_report(), "go")
    assert gate.with_decision(once, "go") == once
    nogo = gate.with_decision(once, "no-go")
    assert nogo["data"][-1]["value"] == "no-go"
    assert nogo["details"] == f"{gate.SENTENCES['no-go']} 2 regressions moving to claude-sonnet-5-5."
    cleared = gate.with_decision(nogo, "none")
    assert "Decision" not in titles(cleared)
    assert cleared["details"] == "2 regressions moving to claude-sonnet-5-5."


class Proxy:
    """Stands in for the Pipelines proxy: the GET answers with `report`, the PUT is recorded."""

    def __init__(self, report: dict[str, Any] | None, status: int = 200) -> None:
        self.report, self.status = report, status
        self.puts: list[dict[str, Any]] = []
        #: What the second GET (just before the PUT) returns, when it differs from the first.
        self.then: dict[str, Any] | None = None
        self.reads = 0


@pytest.fixture
def proxy(monkeypatch: pytest.MonkeyPatch) -> Proxy:
    state = Proxy(failed_report())

    def fake_read(target: insights.Target, **_: Any) -> tuple[int | None, dict[str, Any] | None]:
        assert target.commit == COMMIT
        state.reads += 1
        if state.reads > 1 and state.then is not None:
            return 200, state.then
        return state.status, state.report

    def fake_put(target: insights.Target, report: dict[str, Any], **_: Any) -> int:
        state.puts.append(report)
        return 200

    monkeypatch.setattr(insights, "read", fake_read)
    monkeypatch.setattr(insights, "put", fake_put)
    return state


def answer_with(monkeypatch: pytest.MonkeyPatch, result: SendResult) -> list[dict[str, Any]]:
    sent: list[dict[str, Any]] = []

    def fake_send(url: str, secret: str, body: bytes) -> SendResult:
        sent.append(json.loads(body))
        return result

    monkeypatch.setattr(cli, "send_event", fake_send)
    return sent


def run(env: dict[str, str], root: Path) -> tuple[int, str]:
    out, err = io.StringIO(), io.StringIO()
    code = cli.main(["decision"], env=env, cwd=root, out=out, err=err)
    assert out.getvalue() == ""
    return code, err.getvalue()


def test_a_go_in_jira_is_written_onto_the_report(tmp_path: Path, proxy: Proxy, monkeypatch: pytest.MonkeyPatch) -> None:
    sent = answer_with(monkeypatch, SendResult(True, 200, "decision-go", 1, None))
    code, err = run(ENV, tmp_path)
    assert code == 0
    assert sent[0]["repo_key"] == "bitbucket:modelpin-demo/support-bot"
    assert (sent[0]["commit"], sent[0]["run_key"], sent[0]["from_model"], sent[0]["to_model"]) == (
        COMMIT,
        RUN,
        "claude-sonnet-4-5-20250929",
        "claude-sonnet-5-5",
    )
    assert proxy.puts[0]["data"][-1] == {"title": "Decision", "type": "TEXT", "value": "go"}
    assert "a go is recorded" in err
    assert SECRET not in err and "secret-path" not in err


def test_nothing_recorded_changes_nothing(tmp_path: Path, proxy: Proxy, monkeypatch: pytest.MonkeyPatch) -> None:
    answer_with(monkeypatch, SendResult(True, 200, "decision-none", 1, None))
    code, err = run(ENV, tmp_path)
    assert (code, proxy.puts) == (0, [])
    assert "no decision recorded" in err


def test_a_no_go_is_written_and_the_merge_stays_blocked(tmp_path: Path, proxy: Proxy, monkeypatch: pytest.MonkeyPatch) -> None:
    answer_with(monkeypatch, SendResult(True, 200, "decision-no-go", 1, None))
    code, err = run(ENV, tmp_path)
    assert code == 0 and proxy.puts[0]["data"][-1]["value"] == "no-go"
    assert "stays blocked" in err


def test_a_clean_check_needs_no_decision(tmp_path: Path, proxy: Proxy, monkeypatch: pytest.MonkeyPatch) -> None:
    sent = answer_with(monkeypatch, SendResult(True, 200, "decision-go", 1, None))
    proxy.report = {**failed_report(), "result": "PASSED", "data": [{"title": "Outcome", "type": "TEXT", "value": "clean"}]}
    code, err = run(ENV, tmp_path)
    assert (code, sent, proxy.puts) == (0, [], [])
    assert "clean" in err


def test_no_report_on_the_commit_is_a_usage_error(tmp_path: Path, proxy: Proxy, monkeypatch: pytest.MonkeyPatch) -> None:
    sent = answer_with(monkeypatch, SendResult(True, 200, "decision-go", 1, None))
    proxy.status, proxy.report = 404, None
    code, err = run(ENV, tmp_path)
    assert (code, sent) == (2, [])
    assert "run the pipeline's Modelpin check first" in err


@pytest.mark.parametrize("result", [SendResult(False, 401, "unauthorized", 1, None), SendResult(True, 202, "accepted", 1, None)])
def test_anything_but_an_answer_leaves_the_report_alone(
    tmp_path: Path, proxy: Proxy, monkeypatch: pytest.MonkeyPatch, result: SendResult
) -> None:
    answer_with(monkeypatch, result)
    code, err = run(ENV, tmp_path)
    assert (code, proxy.puts) == (5, [])
    assert "the report is unchanged" in err


def test_outside_bitbucket_or_without_the_secret_it_does_nothing(tmp_path: Path, proxy: Proxy, monkeypatch: pytest.MonkeyPatch) -> None:
    sent = answer_with(monkeypatch, SendResult(True, 200, "decision-go", 1, None))
    assert run({"GITHUB_ACTIONS": "true"}, tmp_path)[0] == 2
    no_secret = {k: v for k, v in ENV.items() if k != "MODELPIN_WEBHOOK_SECRET"}
    code, err = run(no_secret, tmp_path)
    assert code == 2 and "MODELPIN_WEBHOOK_SECRET is not set" in err
    assert (sent, proxy.puts) == ([], [])


class Recorder:
    def __init__(self, status: int, body: bytes) -> None:
        self.status, self.body = status, body
        self.requests: list[urllib.request.Request] = []

    @contextmanager
    def _ok(self) -> Iterator[Any]:
        response = io.BytesIO(self.body)
        response.status = self.status  # type: ignore[attr-defined]
        yield response

    def open(self, request: urllib.request.Request, timeout: float) -> Any:
        self.requests.append(request)
        return self._ok()


def test_read_gets_the_report_through_the_same_url_the_writes_use() -> None:
    target = insights.Target("modelpin-demo", "support-bot", COMMIT)
    recorder = Recorder(200, json.dumps(failed_report()).encode())
    status, body = insights.read(target, opener=cast(urllib.request.OpenerDirector, recorder))
    assert status == 200 and body is not None and body["result"] == "FAILED"
    assert recorder.requests[0].get_method() == "GET"
    assert recorder.requests[0].full_url == target.report_url


def test_a_report_without_its_run_key_is_not_decided_on(tmp_path: Path, proxy: Proxy, monkeypatch: pytest.MonkeyPatch) -> None:
    sent = answer_with(monkeypatch, SendResult(True, 200, "decision-go", 1, None))
    proxy.report = {**failed_report(), "link": LINK}
    code, err = run(ENV, tmp_path)
    assert (code, sent, proxy.puts) == (2, [], [])
    assert "relay 0.2.1 writes them" in err


def test_a_newer_report_that_lands_meanwhile_is_left_alone(tmp_path: Path, proxy: Proxy, monkeypatch: pytest.MonkeyPatch) -> None:
    answer_with(monkeypatch, SendResult(True, 200, "decision-go", 1, None))
    proxy.then = {**failed_report(), "link": f"{LINK}#modelpin-run-{'8' * 64}"}
    code, err = run(ENV, tmp_path)
    assert (code, proxy.puts) == (5, [])
    assert "newer check's report" in err


def test_the_check_report_names_its_run() -> None:
    from helpers import golden_dir

    event = json.loads((golden_dir("0.5.8") / "regression" / "event.json").read_text("utf-8"))
    report = insights.check_report(event["check"], "0.5.8", 3, LINK)
    assert "external_id" not in report
    assert report["link"] == f"{LINK}{gate.RUN_FRAGMENT}{event['check']['run_key']}"
    assert gate.run_key_of(report) == event["check"]["run_key"]
    # Without a pipeline link there is nowhere to keep it, and `decision` says to run the check again.
    assert gate.run_key_of(insights.check_report(event["check"], "0.5.8", 3, None)) is None
