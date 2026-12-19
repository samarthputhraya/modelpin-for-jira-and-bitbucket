"""Repository identity for `--ci local` (BUILD_BRIEF 5.2), against a throwaway git repository."""

from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

from modelpin_relay.git_context import current_branch, head_commit, local_repo_key, repo_key_from_remote


@pytest.mark.parametrize(
    ("url", "key"),
    [
        ("https://bitbucket.org/modelpin-demo/support-bot.git", "bitbucket:modelpin-demo/support-bot"),
        ("https://someone@bitbucket.org/modelpin-demo/support-bot", "bitbucket:modelpin-demo/support-bot"),
        ("git@bitbucket.org:modelpin-demo/support-bot.git", "bitbucket:modelpin-demo/support-bot"),
        ("ssh://git@bitbucket.org/modelpin-demo/support-bot.git", "bitbucket:modelpin-demo/support-bot"),
        ("http://bitbucket.org/modelpin-demo/support-bot", "bitbucket:modelpin-demo/support-bot"),
        ("https://github.com/owner/repo.git", "github:owner/repo"),
        ("git@github.com:owner/repo", "github:owner/repo"),
        ("https://user:token@github.com/owner/repo/", "github:owner/repo"),
        ("https://gitlab.com/owner/repo.git", None),
        ("https://bitbucket.org/only-one-part", None),
        ("https://bitbucket.org/a/b/c", None),
        ("", None),
        (None, None),
    ],
)
def test_repo_key_from_remote(url: str | None, key: str | None) -> None:
    assert repo_key_from_remote(url) == key


def git(root: Path, *args: str) -> None:
    subprocess.run(
        ["git", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", *args],
        cwd=root,
        check=True,
        capture_output=True,
    )


def test_identity_of_a_real_repository(tmp_path: Path) -> None:
    git(tmp_path, "init", "-b", "SUP-4-switch-model")
    (tmp_path / "f.txt").write_text("x", encoding="utf-8")
    git(tmp_path, "add", "f.txt")
    git(tmp_path, "commit", "-m", "SUP-4 Switch")
    assert local_repo_key(tmp_path) == f"local:{tmp_path.name}"
    git(tmp_path, "remote", "add", "origin", "git@bitbucket.org:modelpin-demo/support-bot.git")
    assert local_repo_key(tmp_path) == "bitbucket:modelpin-demo/support-bot"
    commit = head_commit(tmp_path)
    assert commit is not None and len(commit) == 40
    assert current_branch(tmp_path) == "SUP-4-switch-model"


def test_outside_a_repository_everything_degrades_quietly(tmp_path: Path) -> None:
    assert local_repo_key(tmp_path) == f"local:{tmp_path.name}"
    assert head_commit(tmp_path) is None
    assert current_branch(tmp_path) is None
