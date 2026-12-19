"""Bitbucket Pipelines and GitHub Actions environments (BUILD_BRIEF 8.2)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from modelpin_relay.ci_env import (
    UnsupportedCI,
    bitbucket_source,
    build_source,
    detect_ci,
    github_source,
    resolve_ci,
)

COMMIT = "0123456789abcdef0123456789abcdef01234567"
HEAD = "fedcba9876543210fedcba9876543210fedcba98"

BITBUCKET = {
    "BITBUCKET_BUILD_NUMBER": "52",
    "BITBUCKET_WORKSPACE": "modelpin-demo",
    "BITBUCKET_REPO_SLUG": "support-bot",
    "BITBUCKET_COMMIT": COMMIT,
    "BITBUCKET_BRANCH": "SUP-4-switch-model",
    "BITBUCKET_PR_ID": "14",
    "BITBUCKET_PR_DESTINATION_BRANCH": "main",
    "BITBUCKET_GIT_HTTP_ORIGIN": "http://bitbucket.org/modelpin-demo/support-bot",
}


def test_detection() -> None:
    assert detect_ci(BITBUCKET) == "bitbucket"
    assert detect_ci({"GITHUB_ACTIONS": "true"}) == "github"
    assert detect_ci({"GITHUB_ACTIONS": "false"}) == "local"
    assert detect_ci({}) == "local"
    assert resolve_ci("local", BITBUCKET) == "local"
    assert resolve_ci("auto", BITBUCKET) == "bitbucket"


def test_bitbucket_pull_request_build() -> None:
    source = bitbucket_source(BITBUCKET)
    assert source.repo_key == "bitbucket:modelpin-demo/support-bot"
    assert source.repo_url == "https://bitbucket.org/modelpin-demo/support-bot"  # http:// normalised (8.2)
    assert source.commit == COMMIT
    assert source.branch == "SUP-4-switch-model"
    assert source.pr_id == 14
    assert source.pr_url == "https://bitbucket.org/modelpin-demo/support-bot/pull-requests/14"
    assert source.build_url == "https://bitbucket.org/modelpin-demo/support-bot/pipelines/results/52"
    assert source.build_number == "52"


def test_bitbucket_branch_build_and_missing_values() -> None:
    env = {k: v for k, v in BITBUCKET.items() if k not in ("BITBUCKET_PR_ID", "BITBUCKET_BRANCH", "BITBUCKET_GIT_HTTP_ORIGIN")}
    env["BITBUCKET_COMMIT"] = "0123456789ab"  # never a short hash in the event
    source = bitbucket_source(env)
    assert source.pr_id is None and source.pr_url is None and source.branch is None
    assert source.commit is None
    assert source.repo_url == "https://bitbucket.org/modelpin-demo/support-bot"


def test_bitbucket_needs_workspace_and_slug() -> None:
    with pytest.raises(UnsupportedCI):
        bitbucket_source({"BITBUCKET_BUILD_NUMBER": "1"})
    with pytest.raises(UnsupportedCI):
        bitbucket_source({**BITBUCKET, "BITBUCKET_REPO_SLUG": "a/b"})


def github_env(tmp_path: Path, event_name: str, payload: dict[str, object] | None = None) -> dict[str, str]:
    env = {
        "GITHUB_ACTIONS": "true",
        "GITHUB_REPOSITORY": "owner/support-bot",
        "GITHUB_SERVER_URL": "https://github.com",
        "GITHUB_RUN_ID": "987654",
        "GITHUB_SHA": COMMIT,
        "GITHUB_REF_NAME": "14/merge" if event_name.startswith("pull_request") else "main",
        "GITHUB_HEAD_REF": "SUP-4-switch-model" if event_name.startswith("pull_request") else "",
        "GITHUB_EVENT_NAME": event_name,
    }
    if payload is not None:
        path = tmp_path / "event.json"
        path.write_text(json.dumps(payload), encoding="utf-8")
        env["GITHUB_EVENT_PATH"] = str(path)
    return env


def test_github_pull_request_reads_the_head_commit_from_the_event_payload(tmp_path: Path) -> None:
    payload = {
        "pull_request": {
            "number": 14,
            "html_url": "https://github.com/owner/support-bot/pull/14",
            "head": {"sha": HEAD},
        }
    }
    source = github_source(github_env(tmp_path, "pull_request", payload))
    assert source.commit == HEAD  # not GITHUB_SHA, the merge commit
    assert source.branch == "SUP-4-switch-model"  # GITHUB_HEAD_REF, not "14/merge"
    assert source.pr_id == 14
    assert source.pr_url == "https://github.com/owner/support-bot/pull/14"
    assert source.build_url == "https://github.com/owner/support-bot/actions/runs/987654"
    assert source.repo_key == "github:owner/support-bot"


def test_github_push(tmp_path: Path) -> None:
    source = github_source(github_env(tmp_path, "push"))
    assert source.commit == COMMIT
    assert source.branch == "main"
    assert source.pr_id is None


def test_github_with_an_unreadable_payload_keeps_nothing_from_it(tmp_path: Path) -> None:
    env = github_env(tmp_path, "pull_request")
    env["GITHUB_EVENT_PATH"] = str(tmp_path / "missing.json")
    source = github_source(env)
    assert source.pr_id is None
    assert source.branch == "SUP-4-switch-model"


def test_github_needs_owner_and_repo() -> None:
    with pytest.raises(UnsupportedCI):
        github_source({"GITHUB_ACTIONS": "true"})


def test_build_source_dispatch(tmp_path: Path) -> None:
    assert build_source("bitbucket", BITBUCKET, tmp_path).ci == "bitbucket"
    assert build_source("local", {}, tmp_path).ci == "local"
