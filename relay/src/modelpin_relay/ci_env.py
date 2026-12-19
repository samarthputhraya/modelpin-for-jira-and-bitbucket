"""Which CI the relay runs in, and the event's `source` block (BUILD_BRIEF 8.2).

Bitbucket Pipelines is detected by `BITBUCKET_BUILD_NUMBER`, GitHub Actions by `GITHUB_ACTIONS=true`; anything
else is `local`. URL shapes for Bitbucket were confirmed in spike S3 (`<origin>/pipelines/results/<build>`,
`<origin>/pull-requests/<id>`). On GitHub `pull_request` events, `GITHUB_SHA` is a merge commit, so the head
commit, number and URL come from the event payload file.
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from modelpin_relay.git_context import current_branch, head_commit, local_repo_key
from modelpin_relay.payload import Source

CI_CHOICES = ("auto", "bitbucket", "github", "local")

_SEGMENT = re.compile(r"[A-Za-z0-9._-]+")
_FULL_HASH = re.compile(r"[0-9a-f]{40}(?:[0-9a-f]{24})?")
_HTTPS_URL = re.compile(r"https://[^\s]+")


class UnsupportedCI(Exception):
    """The environment doesn't describe the CI it claims to be (a usage problem, exit 2)."""


def detect_ci(env: Mapping[str, str]) -> str:
    if env.get("BITBUCKET_BUILD_NUMBER"):
        return "bitbucket"
    if env.get("GITHUB_ACTIONS") == "true":
        return "github"
    return "local"


def resolve_ci(choice: str, env: Mapping[str, str]) -> str:
    return detect_ci(env) if choice == "auto" else choice


def _https(url: str | None) -> str | None:
    """Bitbucket's documented origin example is http://; event URLs are always https://."""
    if not url:
        return None
    text = url.strip().rstrip("/")
    if text.startswith("http://"):
        text = "https://" + text[len("http://") :]
    return text if _HTTPS_URL.fullmatch(text) and len(text) <= 2000 else None


def _full_hash(value: str | None) -> str | None:
    return value if value and _FULL_HASH.fullmatch(value) else None


def _positive_int(value: object) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value if value > 0 else None
    if isinstance(value, str) and value.isdigit():
        number = int(value)
        return number if number > 0 else None
    return None


def bitbucket_source(env: Mapping[str, str]) -> Source:
    workspace = env.get("BITBUCKET_WORKSPACE", "")
    slug = env.get("BITBUCKET_REPO_SLUG", "")
    if not (_SEGMENT.fullmatch(workspace) and _SEGMENT.fullmatch(slug)):
        raise UnsupportedCI("BITBUCKET_WORKSPACE and BITBUCKET_REPO_SLUG are not both set")
    origin = _https(env.get("BITBUCKET_GIT_HTTP_ORIGIN")) or f"https://bitbucket.org/{workspace}/{slug}"
    build = env.get("BITBUCKET_BUILD_NUMBER") or None
    pr_id = _positive_int(env.get("BITBUCKET_PR_ID"))
    return Source(
        ci="bitbucket",
        repo_key=f"bitbucket:{workspace}/{slug}",
        repo_url=origin,
        commit=_full_hash(env.get("BITBUCKET_COMMIT")),
        branch=(env.get("BITBUCKET_BRANCH") or "")[:255] or None,
        pr_id=pr_id,
        pr_url=f"{origin}/pull-requests/{pr_id}" if pr_id else None,
        build_url=f"{origin}/pipelines/results/{build}" if build else None,
        build_number=build[:64] if build else None,
    )


def _event_payload(env: Mapping[str, str]) -> dict[str, Any]:
    path = env.get("GITHUB_EVENT_PATH")
    if not path:
        return {}
    try:
        file = Path(path)
        if file.stat().st_size > 5_000_000:
            return {}
        data = json.loads(file.read_text(encoding="utf-8"))
    except (OSError, ValueError, UnicodeDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def github_source(env: Mapping[str, str]) -> Source:
    repository = env.get("GITHUB_REPOSITORY", "")
    parts = repository.split("/")
    if len(parts) != 2 or not all(_SEGMENT.fullmatch(p) for p in parts):
        raise UnsupportedCI("GITHUB_REPOSITORY is not set to <owner>/<repo>")
    server = _https(env.get("GITHUB_SERVER_URL")) or "https://github.com"
    repo_url = f"{server}/{repository}"
    run_id = env.get("GITHUB_RUN_ID") or None
    commit = _full_hash(env.get("GITHUB_SHA"))
    branch = env.get("GITHUB_REF_NAME") or None
    pr_id: int | None = None
    pr_url: str | None = None
    if env.get("GITHUB_EVENT_NAME", "").startswith("pull_request"):
        pull = _event_payload(env).get("pull_request")
        if isinstance(pull, dict):
            head = pull.get("head")
            if isinstance(head, dict):
                commit = _full_hash(head.get("sha") if isinstance(head.get("sha"), str) else None)
            pr_id = _positive_int(pull.get("number"))
            pr_url = _https(pull.get("html_url") if isinstance(pull.get("html_url"), str) else None)
        branch = env.get("GITHUB_HEAD_REF") or None
    return Source(
        ci="github",
        repo_key=f"github:{repository}",
        repo_url=repo_url,
        commit=commit,
        branch=branch[:255] if branch else None,
        pr_id=pr_id,
        pr_url=pr_url,
        build_url=f"{repo_url}/actions/runs/{run_id}" if run_id else None,
        build_number=run_id[:64] if run_id else None,
    )


def build_source(ci: str, env: Mapping[str, str], cwd: Path) -> Source:
    if ci == "bitbucket":
        return bitbucket_source(env)
    if ci == "github":
        return github_source(env)
    return Source(ci="local", repo_key=local_repo_key(cwd), commit=head_commit(cwd), branch=current_branch(cwd))
