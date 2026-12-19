"""The command line (BUILD_BRIEF 8.1): flags, exit codes, --dry-run, --out, and the secret never shown."""

from __future__ import annotations

import io
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest
from helpers import SINCE, fixtures_dir, workspace
from jsonschema import Draft202012Validator

from modelpin_relay import cli
from modelpin_relay.transport import SendResult

SECRET = "0123456789abcdef" * 4
URL = "https://example.invalid/public/secret-path-1234"


def run(argv: list[str], root: Path, env: dict[str, str] | None = None) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    code = cli.main(argv, env=env or {}, cwd=root, out=out, err=err)
    return code, out.getvalue(), err.getvalue()


def publish_args(*extra: str) -> list[str]:
    return ["publish", "--exit-code", "1", "--since", str(int(SINCE)), "--to", "demo-model-v2", "--ci", "local", *extra]


@pytest.fixture
def sent(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    calls: list[dict[str, Any]] = []

    def fake_send(url: str, secret: str, body: bytes) -> SendResult:
        calls.append({"url": url, "secret": secret, "body": body})
        return SendResult(True, 202, "accepted", 1, None)

    monkeypatch.setattr(cli, "send_event", fake_send)
    return calls


def test_version(tmp_path: Path) -> None:
    assert run(["version"], tmp_path) == (0, "modelpin-relay 0.2.1\n", "")


@pytest.mark.parametrize(
    "argv",
    [
        [],
        ["publish"],
        ["publish", "--exit-code", "1", "--since", "x", "--to", "m"],
        ["publish-watch"],
        ["publish", "--exit-code", "1", "--since", "1", "--to", "m", "--ci", "gitlab"],
    ],
)
def test_usage_errors_exit_2(argv: list[str], tmp_path: Path) -> None:
    code, _, _ = run(argv, tmp_path)
    assert code == 2


def test_dry_run_prints_a_valid_event_and_sends_nothing(version: str, tmp_path: Path, sent: list[dict[str, Any]]) -> None:
    root = workspace(version, "regression", tmp_path)
    code, out, _ = run(publish_args("--dry-run"), root, {"MODELPIN_WEBHOOK_URL": URL, "MODELPIN_WEBHOOK_SECRET": SECRET})
    assert code == 0
    assert sent == []
    event = json.loads(out)
    schema = json.loads((Path(__file__).parents[2] / "packages/contract/schema/modelpin-event.v1.schema.json").read_text(encoding="utf-8"))
    assert list(Draft202012Validator(schema).iter_errors(event)) == []
    assert event["check"]["outcome"] == "regression"
    assert event["source"]["ci"] == "local"
    assert event["source"]["repo_key"].startswith("local:")


def test_out_writes_event_json_and_outcome_file(version: str, tmp_path: Path, sent: list[dict[str, Any]]) -> None:
    root = workspace(version, "edited-scenario", tmp_path)
    args = ["publish", "--exit-code", "0", "--since", str(int(SINCE)), "--to", "demo-model-v2", "--ci", "local"]
    code, _, _ = run([*args, "--out", "out/check", "--no-event", "--outcome-file", "outcome.txt", "--sample"], root)
    assert code == 0
    event = json.loads((root / "out" / "check" / "event.json").read_text(encoding="utf-8"))
    assert event["sample"] is True
    assert event["check"]["outcome"] == "unmeasurable"
    assert (root / "outcome.txt").read_text(encoding="utf-8") == "unmeasurable\n"
    assert sent == []


def test_missing_url_or_secret_skips_the_event_with_a_note(version: str, tmp_path: Path, sent: list[dict[str, Any]]) -> None:
    root = workspace(version, "regression", tmp_path)
    for env in ({}, {"MODELPIN_WEBHOOK_URL": URL}, {"MODELPIN_WEBHOOK_SECRET": SECRET}):
        code, _, err = run(publish_args(), root, env)
        assert code == 0
        assert "is not set, so the event was not sent" in err
    assert sent == []


def test_the_variable_names_can_be_changed(version: str, tmp_path: Path, sent: list[dict[str, Any]]) -> None:
    root = workspace(version, "regression", tmp_path)
    env = {"HOOK": URL, "KEY": SECRET}
    code, _, _ = run(publish_args("--url-env", "HOOK", "--secret-env", "KEY"), root, env)
    assert code == 0
    assert len(sent) == 1


def test_a_non_https_url_is_refused(version: str, tmp_path: Path, sent: list[dict[str, Any]]) -> None:
    root = workspace(version, "regression", tmp_path)
    env = {"MODELPIN_WEBHOOK_URL": "http://example.invalid/x", "MODELPIN_WEBHOOK_SECRET": SECRET}
    code, _, err = run(publish_args(), root, env)
    assert code == 2
    assert sent == []
    assert "example.invalid" not in err


def test_the_secret_and_url_never_appear_in_output_or_files(version: str, tmp_path: Path, sent: list[dict[str, Any]]) -> None:
    root = workspace(version, "regression", tmp_path)
    env = {"MODELPIN_WEBHOOK_URL": URL, "MODELPIN_WEBHOOK_SECRET": SECRET}
    code, out, err = run(publish_args("--out", "out", "--outcome-file", "outcome.txt"), root, env)
    assert code == 0
    assert sent and sent[0]["url"] == URL and sent[0]["secret"] == SECRET
    written = "".join(p.read_text(encoding="utf-8") for p in (root / "out").rglob("*") if p.is_file())
    for text in (out, err, written, sent[0]["body"].decode("utf-8")):
        assert SECRET not in text
        assert "secret-path-1234" not in text
    assert "sent: HTTP 202 accepted" in err


def test_a_failed_send_exits_5(version: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cli, "send_event", lambda url, secret, body: SendResult(False, 401, "unauthorized", 1, None))
    root = workspace(version, "regression", tmp_path)
    code, _, err = run(publish_args(), root, {"MODELPIN_WEBHOOK_URL": URL, "MODELPIN_WEBHOOK_SECRET": SECRET})
    assert code == 5
    assert "was not accepted: HTTP 401 unauthorized" in err


def test_publish_without_any_current_model_is_a_usage_error(tmp_path: Path) -> None:
    code, _, err = run(publish_args("--config", "missing.yaml"), tmp_path)
    assert code == 2
    assert "no current model" in err


def test_bitbucket_without_its_variables_is_a_usage_error(version: str, tmp_path: Path) -> None:
    root = workspace(version, "regression", tmp_path)
    code, _, err = run(publish_args("--ci", "bitbucket", "--dry-run"), root)
    assert code == 2
    assert "BITBUCKET_WORKSPACE" in err


def test_auto_detects_local_outside_ci(version: str, tmp_path: Path) -> None:
    root = workspace(version, "regression", tmp_path)
    args = ["publish", "--exit-code", "1", "--since", str(int(SINCE)), "--to", "demo-model-v2", "--dry-run"]
    code, out, _ = run(args, root, {})
    assert code == 0
    assert json.loads(out)["source"]["ci"] == "local"


def test_publish_watch(version: str, tmp_path: Path, sent: list[dict[str, Any]]) -> None:
    (tmp_path / "watch.json").write_bytes((fixtures_dir(version) / "watch" / "stdout.txt").read_bytes())
    code, out, _ = run(["publish-watch", "--input", "watch.json", "--ci", "local", "--dry-run"], tmp_path)
    assert code == 0
    event = json.loads(out)
    assert event["kind"] == "watch"
    assert event["watch"]["exit_code"] == 1
    assert [m["id"] for m in event["watch"]["models"]] == [
        "gpt-5.4-nano-2026-03-17",
        "claude-sonnet-4-5-20250929",
        "gpt-6-luna",
    ]
    first = event["watch"]["models"][0]
    assert "branch" not in first and "decides_exit" not in first and "modality" not in first
    assert first["affected"] is True and first["retired_at"] == "2027-04-01"


def test_publish_watch_with_a_bad_input_is_a_usage_error(tmp_path: Path) -> None:
    (tmp_path / "watch.json").write_text("not json", encoding="utf-8")
    assert run(["publish-watch", "--input", "watch.json", "--ci", "local"], tmp_path)[0] == 2
    assert run(["publish-watch", "--input", "missing.json", "--ci", "local"], tmp_path)[0] == 2


def test_dry_run_output_is_utf8_whatever_the_console_code_page(version: str, tmp_path: Path) -> None:
    # Found on Windows: printing went out in cp1252, so the registry note's "’" arrived as byte 0x92.
    (tmp_path / "watch.json").write_bytes((fixtures_dir(version) / "watch" / "stdout.txt").read_bytes())
    script = shutil.which("modelpin-relay", path=str(Path(sys.executable).parent))
    assert script is not None
    env = {k: v for k, v in os.environ.items() if k not in ("PYTHONUTF8", "PYTHONIOENCODING")}
    done = subprocess.run(
        [script, "publish-watch", "--input", "watch.json", "--ci", "local", "--dry-run"],
        cwd=tmp_path,
        env=env,
        capture_output=True,
        check=False,
    )
    assert done.returncode == 0
    text = done.stdout.decode("utf-8")
    assert "’" in text
    assert json.loads(text)["kind"] == "watch"


def test_the_console_script_is_installed() -> None:
    script = shutil.which("modelpin-relay", path=str(Path(sys.executable).parent))
    assert script is not None, "pip install -e . puts modelpin-relay next to the venv's python"
    done = subprocess.run([script, "version"], capture_output=True, text=True, check=False)
    assert done.returncode == 0
    assert done.stdout == "modelpin-relay 0.2.1\n"


BITBUCKET_ENV = {
    "BITBUCKET_BUILD_NUMBER": "52",
    "BITBUCKET_WORKSPACE": "modelpin-demo",
    "BITBUCKET_REPO_SLUG": "support-bot",
    "BITBUCKET_COMMIT": "0123456789abcdef0123456789abcdef01234567",
    "BITBUCKET_BRANCH": "SUP-4-switch-model",
    "BITBUCKET_PR_ID": "14",
    "BITBUCKET_GIT_HTTP_ORIGIN": "http://bitbucket.org/modelpin-demo/support-bot",
}


@pytest.fixture
def posted(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    from modelpin_relay import insights

    calls: list[dict[str, Any]] = []

    def fake_post(target: Any, report: Any, notes: Any = None, *, replace: bool = False, **_: Any) -> Any:
        calls.append({"target": target, "report": report, "notes": notes or [], "replace": replace})
        return insights.Posted(True, [f"report PUT {report['result']} 200"])

    monkeypatch.setattr(insights, "post", fake_post)
    return calls


def test_pending_outside_bitbucket_posts_nothing(tmp_path: Path, posted: list[dict[str, Any]]) -> None:
    code, _, err = run(["pending"], tmp_path, {})
    assert code == 0
    assert posted == []
    assert "not running in Bitbucket Pipelines" in err


def test_pending_replaces_the_report_with_a_pending_one(version: str, tmp_path: Path, posted: list[dict[str, Any]]) -> None:
    root = workspace(version, "regression", tmp_path)
    code, _, err = run(["pending"], root, BITBUCKET_ENV)
    assert code == 0
    assert posted[0]["replace"] is True
    assert posted[0]["report"]["result"] == "PENDING"
    assert posted[0]["target"].commit == BITBUCKET_ENV["BITBUCKET_COMMIT"]
    assert posted[0]["report"]["link"].endswith("/pipelines/results/52")
    assert "Code Insights: report PUT PENDING 200" in err


def test_skip_posts_a_passed_report_with_the_reason(version: str, tmp_path: Path, posted: list[dict[str, Any]]) -> None:
    root = workspace(version, "regression", tmp_path)
    code, _, _ = run(["skip", "--reason", "No model or scenario change in this pull request"], root, BITBUCKET_ENV)
    assert code == 0
    report = posted[0]["report"]
    assert report["result"] == "PASSED"
    assert report["details"] == "No model or scenario change in this pull request"
    assert posted[0]["replace"] is True


def test_publish_in_bitbucket_posts_the_final_report_and_annotations(version: str, tmp_path: Path, posted: list[dict[str, Any]]) -> None:
    root = workspace(version, "regression", tmp_path)
    code, _, _ = run(publish_args("--ci", "bitbucket", "--no-event", "--out", "out"), root, BITBUCKET_ENV)
    assert code == 0
    assert posted[0]["report"]["result"] == "FAILED"
    assert posted[0]["replace"] is False
    assert len(posted[0]["notes"]) == 3
    event = json.loads((root / "out" / "event.json").read_text(encoding="utf-8"))
    assert event["source"]["pr_url"] == "https://bitbucket.org/modelpin-demo/support-bot/pull-requests/14"
    assert event["source"]["jira_keys"] == ["SUP-4"]  # from the branch; the workspace isn't a git repository
    assert (root / "out" / "insights-report.json").is_file()
    assert (root / "out" / "insights-annotations.json").is_file()


def test_publish_dry_run_in_bitbucket_posts_nothing(version: str, tmp_path: Path, posted: list[dict[str, Any]]) -> None:
    root = workspace(version, "regression", tmp_path)
    code, out, err = run(publish_args("--ci", "bitbucket", "--dry-run"), root, BITBUCKET_ENV)
    assert code == 0
    assert posted == []
    assert json.loads(out)["kind"] == "check"
    assert "Code Insights report (not posted)" in err


def test_publish_no_insights(version: str, tmp_path: Path, posted: list[dict[str, Any]]) -> None:
    root = workspace(version, "regression", tmp_path)
    assert run(publish_args("--ci", "bitbucket", "--no-insights", "--no-event"), root, BITBUCKET_ENV)[0] == 0
    assert posted == []


def test_a_failed_report_post_exits_5_but_the_event_still_goes(
    version: str,
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, sent: list[dict[str, Any]]
) -> None:
    from modelpin_relay import insights

    monkeypatch.setattr(insights, "post", lambda *a, **k: insights.Posted(False, ["report PUT FAILED 500"]))
    root = workspace(version, "regression", tmp_path)
    env = {**BITBUCKET_ENV, "MODELPIN_WEBHOOK_URL": URL, "MODELPIN_WEBHOOK_SECRET": SECRET}
    code, _, err = run(publish_args("--ci", "bitbucket"), root, env)
    assert code == 5
    assert len(sent) == 1
    assert "report PUT FAILED 500" in err


def test_a_url_with_a_line_break_is_refused_without_printing_it(version: str, tmp_path: Path, sent: list[dict[str, Any]]) -> None:
    """A wrapped paste used to raise InvalidURL and print the URL's path in the traceback (defect review)."""
    root = workspace(version, "regression", tmp_path)
    env = {"MODELPIN_WEBHOOK_URL": "https://example.invalid/x1/secret-\npath", "MODELPIN_WEBHOOK_SECRET": SECRET}
    code, out, err = run(publish_args(), root, env)
    assert code == 2
    assert sent == []
    assert "secret-" not in out + err
    assert "MODELPIN_WEBHOOK_URL must be one https:// URL" in err
