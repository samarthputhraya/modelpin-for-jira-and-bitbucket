"""Read-only git commands (BUILD_BRIEF 8.2). Skipped quietly when git or the repository is unavailable.

The repository's identity for `--ci local` (origin, commit, branch), and the git context of every event: Jira keys
in the branch and the commit's subject, the files that name the model (`code_refs`), and the Jira keys in the
last 180 days of those files' folders (`history_keys`). Never authors, emails or messages beyond the keys.
"""

from __future__ import annotations

import re
import subprocess
from collections.abc import Iterable
from pathlib import Path, PurePosixPath

JIRA_KEY = re.compile(r"\b[A-Z][A-Z0-9_]+-[1-9][0-9]*\b")
MAX_JIRA_KEYS = 10
MAX_CODE_REFS = 20
MAX_HISTORY_KEYS = 20
HISTORY_DAYS = 180
#: CI configuration files never count as code that calls the model (8.2).
CI_PATHS = ("bitbucket-pipelines.yml", ".github")

_SEGMENT = re.compile(r"[A-Za-z0-9._-]+")
_URL_REMOTE = re.compile(r"^(?:https?|ssh|git)://(?:[^@/]+@)?(?P<host>[^/:]+)(?::[0-9]+)?/(?P<path>.+)$")
_SCP_REMOTE = re.compile(r"^(?:[^@/]+@)?(?P<host>[^:/]+):(?P<path>[^/].*)$")
_HOSTS = {"bitbucket.org": "bitbucket", "github.com": "github"}
_FULL_HASH = re.compile(r"[0-9a-f]{40}(?:[0-9a-f]{24})?")


def run_git(args: list[str], cwd: Path) -> str | None:
    """stdout of `git <args>` in `cwd`, or None if git is missing or the command fails."""
    try:
        done = subprocess.run(
            ["git", *args],
            cwd=cwd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=15,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    return done.stdout.strip() if done.returncode == 0 else None


def repo_key_from_remote(url: str | None) -> str | None:
    """`bitbucket:<workspace>/<slug>` or `github:<owner>/<repo>` from a remote URL, else None (5.2)."""
    if not url:
        return None
    text = url.strip()
    found = _URL_REMOTE.match(text) or _SCP_REMOTE.match(text)
    if found is None:
        return None
    prefix = _HOSTS.get(found.group("host").lower())
    if prefix is None:
        return None
    path = found.group("path").rstrip("/")
    path = path.removesuffix(".git")
    parts = path.split("/")
    if len(parts) != 2 or not all(_SEGMENT.fullmatch(p) for p in parts):
        return None
    return f"{prefix}:{parts[0]}/{parts[1]}"


def local_repo_key(cwd: Path) -> str:
    """5.2 `ci: local`: the normalised origin, else `local:<folder name>`."""
    from_remote = repo_key_from_remote(run_git(["remote", "get-url", "origin"], cwd))
    if from_remote:
        return from_remote
    top = run_git(["rev-parse", "--show-toplevel"], cwd)
    name = Path(top).name if top else cwd.resolve().name
    name = re.sub(r"[/\\]", "_", name)[:200] or "repository"
    return f"local:{name}"


def head_commit(cwd: Path) -> str | None:
    commit = run_git(["rev-parse", "HEAD"], cwd)
    return commit if commit and _FULL_HASH.fullmatch(commit) else None


def current_branch(cwd: Path) -> str | None:
    branch = run_git(["rev-parse", "--abbrev-ref", "HEAD"], cwd)
    return branch[:255] if branch and branch != "HEAD" else None


def _unique(items: Iterable[str]) -> list[str]:
    return list(dict.fromkeys(items))


def jira_keys(branch: str | None, commit: str | None, cwd: Path) -> list[str]:
    """Keys in the branch name and in the subject of the checked commit (never HEAD, a merge in PR builds)."""
    texts = [branch or ""]
    if commit:
        texts.append(run_git(["log", "-1", "--format=%s", commit], cwd) or "")
    keys = [k for k in JIRA_KEY.findall("\n".join(texts)) if len(k) <= 64]
    return _unique(keys)[:MAX_JIRA_KEYS]


def code_refs(model_ids: Iterable[str], cwd: Path, *, excluded: Iterable[str] = ()) -> list[str]:
    """Tracked files that contain any of the model ids, minus `excluded` paths and CI configuration (8.2)."""
    patterns: list[str] = []
    for model_id in _unique(m for m in model_ids if m):
        patterns += ["-e", model_id]
    if not patterns:
        return []
    exclusions = [f":(exclude){p}" for p in (*excluded, *CI_PATHS) if p and p != "."]
    found = run_git(["-c", "core.quotePath=false", "grep", "-l", "-z", "-F", *patterns, "--", ".", *exclusions], cwd)
    if not found:
        return []
    names = {name.replace("\\", "/")[:500] for name in found.split("\0") if name.strip()}
    return sorted(names)[:MAX_CODE_REFS]


def history_folders(refs: Iterable[str]) -> list[str]:
    """The folder of each file; a file at the root stands for itself, never for the whole repository."""
    folders = set()
    for ref in refs:
        path = PurePosixPath(ref)
        folders.add(str(path.parent) if str(path.parent) != "." else str(path))
    return sorted(folders)


def is_shallow(cwd: Path) -> bool:
    return run_git(["rev-parse", "--is-shallow-repository"], cwd) == "true"


def history_keys(refs: Iterable[str], exclude: Iterable[str], cwd: Path) -> list[str]:
    """Jira keys in the subjects of the last 180 days of commits that touched the folders, newest first (8.2)."""
    folders = history_folders(refs)
    if not folders:
        return []
    subjects = run_git(["log", f"--since={HISTORY_DAYS} days ago", "--format=%s", "--", *folders], cwd)
    if not subjects:
        return []
    skip = set(exclude)
    keys = [key for key in _unique(JIRA_KEY.findall(subjects)) if key not in skip and len(key) <= 64]
    return keys[:MAX_HISTORY_KEYS]
