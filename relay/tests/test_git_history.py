"""The git context of 8.2 against a temporary repository: keys, code_refs exclusions, the 180-day window, caps,
and a shallow clone."""

from __future__ import annotations

import os
import subprocess
from datetime import UTC, datetime, timedelta
from pathlib import Path

from modelpin_relay.git_context import (
    MAX_CODE_REFS,
    MAX_HISTORY_KEYS,
    MAX_JIRA_KEYS,
    code_refs,
    head_commit,
    history_folders,
    history_keys,
    is_shallow,
    jira_keys,
)

MODEL = "gpt-5.4-nano-2026-03-17"


def git(root: Path, *args: str, when: datetime | None = None) -> str:
    env = dict(os.environ)
    if when is not None:
        stamp = when.strftime("%Y-%m-%dT%H:%M:%S+00:00")
        env.update({"GIT_AUTHOR_DATE": stamp, "GIT_COMMITTER_DATE": stamp})
    done = subprocess.run(
        ["git", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", *args],
        cwd=root,
        env=env,
        check=True,
        capture_output=True,
        text=True,
    )
    return done.stdout.strip()


def commit(root: Path, path: str, text: str, subject: str, when: datetime | None = None) -> None:
    file = root / path
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(text, encoding="utf-8")
    git(root, "add", path)
    git(root, "commit", "-m", subject, when=when)


def repo(tmp_path: Path) -> Path:
    root = tmp_path / "repo"
    root.mkdir()
    git(root, "init", "-b", "main")
    return root


def test_keys_from_branch_and_the_checked_commit_subject(tmp_path: Path) -> None:
    root = repo(tmp_path)
    commit(root, "app/model.txt", MODEL, "SUP-4 Switch the model, see OPS-12")
    keys = jira_keys("SUP-4-switch-model", head_commit(root), root)
    assert keys == ["SUP-4", "OPS-12"]
    assert jira_keys(None, None, root) == []
    assert jira_keys("sup-4-lowercase", None, root) == []
    assert jira_keys("SUP-0-zero", None, root) == []


def test_jira_keys_are_capped(tmp_path: Path) -> None:
    branch = "-".join(f"K{i:02d}A-{i + 1}" for i in range(15))
    assert len(jira_keys(branch, None, tmp_path)) == MAX_JIRA_KEYS


def test_code_refs_exclude_store_scenarios_config_and_ci(tmp_path: Path) -> None:
    root = repo(tmp_path)
    for path in (
        "app/model.txt",
        "app/bot.py",
        ".modelpin/baseline.json",
        "scenarios/a.json",
        "modelpin.yaml",
        "bitbucket-pipelines.yml",
        ".github/workflows/ci.yml",
    ):
        commit(root, path, f"uses {MODEL}\n", f"add {path}")
    commit(root, "app/other.py", "no model here\n", "add other")
    refs = code_refs([MODEL, "gpt-6-luna"], root, excluded=[".modelpin", "scenarios", "modelpin.yaml"])
    assert refs == ["app/bot.py", "app/model.txt"]


def test_code_refs_are_capped_and_empty_without_models(tmp_path: Path) -> None:
    root = repo(tmp_path)
    for i in range(MAX_CODE_REFS + 5):
        (root / f"f{i:02d}.py").write_text(MODEL, encoding="utf-8")
    git(root, "add", ".")
    git(root, "commit", "-m", "many")
    assert len(code_refs([MODEL], root)) == MAX_CODE_REFS
    assert code_refs([], root) == []
    assert code_refs(["not-in-any-file"], root) == []


def test_history_keys_newest_first_inside_180_days_without_the_pr_keys(tmp_path: Path) -> None:
    root = repo(tmp_path)
    now = datetime.now(UTC)
    commit(root, "app/model.txt", MODEL, "SUP-1 Old work", when=now - timedelta(days=200))
    commit(root, "app/tools.py", "x", "SUP-2 Connect the refund tool", when=now - timedelta(days=20))
    commit(root, "app/tools.py", "y", "SUP-3 Escalate angry customers", when=now - timedelta(days=10))
    commit(root, "docs/readme.md", "z", "DOC-9 Elsewhere", when=now - timedelta(days=5))
    commit(root, "app/model.txt", "gpt-6-luna", "SUP-4 Switch support bot", when=now - timedelta(days=1))
    keys = history_keys(["app/model.txt"], ["SUP-4"], root)
    assert keys == ["SUP-3", "SUP-2"]  # SUP-1 is older than 180 days, DOC-9 is another folder, SUP-4 is the PR's


def test_history_keys_are_capped(tmp_path: Path) -> None:
    root = repo(tmp_path)
    for i in range(MAX_HISTORY_KEYS + 5):
        commit(root, "app/model.txt", f"{MODEL} {i}", f"SUP-{i + 1} Change {i}")
    assert len(history_keys(["app/model.txt"], [], root)) == MAX_HISTORY_KEYS


def test_a_root_file_stands_for_itself() -> None:
    assert history_folders(["app/model.txt", "app/bot.py", "MODEL"]) == ["MODEL", "app"]


def test_a_shallow_clone_is_detected(tmp_path: Path) -> None:
    source = repo(tmp_path)
    for i in range(3):
        commit(source, "app/model.txt", f"{MODEL} {i}", f"SUP-{i + 1} change")
    assert is_shallow(source) is False
    shallow = tmp_path / "shallow"
    subprocess.run(
        ["git", "clone", "--depth", "1", source.as_uri(), str(shallow)], check=True, capture_output=True
    )
    assert is_shallow(shallow) is True


def test_code_refs_keep_non_ascii_file_names_whole(tmp_path: Path) -> None:
    """git quotes such names unless core.quotePath is off, which used to mangle them (defect review)."""
    root = repo(tmp_path)
    name = "app/réglage modèle.py"
    (root / "app").mkdir()
    (root / name).write_text("MODEL = 'gpt-5.1-2025-11-13'\n", encoding="utf-8")
    git(root, "add", ".")
    git(root, "commit", "-m", "x")
    assert code_refs(["gpt-5.1-2025-11-13"], root) == [name]
