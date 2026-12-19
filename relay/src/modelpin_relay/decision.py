"""`modelpin-relay decision`: Bitbucket's merge gate reads the decision recorded in Jira (DECISIONS, 10 Dec 2026).

After a person records a decision on a failed check in Jira, a custom pipeline runs this step on the same commit. It
reads this commit's `modelpin-check` report, asks Modelpin for Jira through the same web trigger and signature as
the events (packages/contract/schema/modelpin-decision-query.v1.schema.json) whether a go was recorded on the very
check the report is from (its run key, kept on the end of the report's link since relay 0.2.1), still the switch's
latest, on this commit, and writes the answer onto the report as a `Decision` data item. Modelpin's
merge check allows a failed check only with `Decision` go. The report's result stays FAILED: the check did find what
it found; a person decided to ship anyway, and the report says so.

Nothing is sent but the repository key, the commit and the two model IDs. The URL and the secret are never printed.
"""

from __future__ import annotations

import json
import re
import uuid
from datetime import UTC, datetime
from typing import Any, Literal

from modelpin_relay import __version__

SCHEMA = "modelpin.atlassian/decision-query/v1"
Answer = Literal["go", "no-go", "none"]
ANSWERS: dict[str, Answer] = {"decision-go": "go", "decision-no-go": "no-go", "decision-none": "none"}
#: Outcomes a person can decide on. A clean check passes on its own; a skip has nothing to decide.
DECIDABLE = frozenset({"regression", "unmeasurable"})
RUN_KEY = re.compile(r"^[0-9a-f]{64}$")
#: Where `publish` keeps the run key: the end of the report's link, after this. Not `external_id`: that is the report's
#: id in the request path (`modelpin-check`), and Bitbucket answers HTTP 400 to a body that names another (relay 0.2.0,
#: pipeline #6 of support-bot-switch, 10 Dec 2026). A fragment doesn't change where the link goes.
RUN_FRAGMENT = "#modelpin-run-"
_RUN_IN_LINK = re.compile(r"#modelpin-run-([0-9a-f]{64})$")
#: Fields a report PUT accepts; the rest of a GET's body (uuid, external_id, created_on, ...) is the server's own.
WRITABLE = ("title", "details", "reporter", "link", "logo_url", "report_type", "result", "data")
MAX_DATA = 10
DECISION_TITLE = "Decision"
#: Dropped to make room for the decision when the report already has ten items; the details still name the version.
ROOM_FROM = "Modelpin version"

SENTENCES: dict[Answer, str] = {
    "go": "A person recorded a go on this check in Jira, so Modelpin's merge check allows the merge.",
    "no-go": "A person recorded a no-go on this check in Jira.",
    "none": "",
}


def data_value(report: dict[str, Any], title: str) -> Any:
    data = report.get("data")
    if not isinstance(data, list):
        return None
    for item in data:
        if isinstance(item, dict) and item.get("title") == title:
            return item.get("value")
    return None


def run_key_of(report: dict[str, Any]) -> str | None:
    """The run key `publish` put on the end of the report's link (relay 0.2.1 on), or None."""
    link = report.get("link")
    found = _RUN_IN_LINK.search(link) if isinstance(link, str) else None
    return found.group(1) if found else None


def query(
    repo_key: str, commit: str, run_key: str, from_model: str, to_model: str, *, now: datetime | None = None
) -> dict[str, str]:
    moment = (now or datetime.now(UTC)).astimezone(UTC)
    return {
        "schema": SCHEMA,
        "event_id": str(uuid.uuid4()),
        "sent_at": moment.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "relay_version": __version__,
        "repo_key": repo_key,
        "commit": commit,
        "run_key": run_key,
        "from_model": from_model,
        "to_model": to_model,
    }


def encode(body: dict[str, str]) -> bytes:
    return json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def _without_sentences(details: str) -> str:
    for sentence in SENTENCES.values():
        if sentence and details.startswith(sentence + " "):
            return details[len(sentence) + 1 :]
    return details


def with_decision(report: dict[str, Any], answer: Answer) -> dict[str, Any]:
    """The report to PUT back: its own writable fields, the `Decision` item set (or removed for none) and the
    details led by one sentence saying who decided what. Applying it twice gives the same report."""
    out = {key: report[key] for key in WRITABLE if key in report}
    data = [d for d in out.get("data", []) if isinstance(d, dict) and d.get("title") != DECISION_TITLE]
    details = _without_sentences(str(out.get("details", "")))
    if answer != "none":
        if len(data) >= MAX_DATA:
            data = [d for d in data if d.get("title") != ROOM_FROM]
        data = data[: MAX_DATA - 1] + [{"title": DECISION_TITLE, "type": "TEXT", "value": answer}]
        details = f"{SENTENCES[answer]} {details}"
    out["data"] = data
    out["details"] = details[:2000]
    return out
