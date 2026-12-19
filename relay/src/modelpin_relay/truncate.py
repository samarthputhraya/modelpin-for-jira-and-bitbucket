"""Keeps the event body under 180,000 bytes (BUILD_BRIEF 5.2).

Order: shorten migration_report_markdown (down to nothing), then the example strings (then the examples
themselves), then drop unchanged results. Counts always describe the whole run. Whatever was cut is listed in
`truncated`.
"""

from __future__ import annotations

import json
from typing import Any

MAX_BODY_BYTES = 180_000
_SHORT_EXAMPLE = 200


class EventTooLarge(Exception):
    """Still over the cap after every allowed cut."""


def encode(event: dict[str, Any]) -> bytes:
    """Compact UTF-8 JSON, the exact bytes that are signed and sent."""
    return json.dumps(event, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def _mark(event: dict[str, Any], item: str) -> None:
    if item not in event["truncated"]:
        event["truncated"].append(item)


def _cut_to_bytes(text: str, max_bytes: int) -> str:
    data = text.encode("utf-8")[: max(max_bytes, 0)]
    return data.decode("utf-8", errors="ignore")


def _examples(event: dict[str, Any]) -> list[dict[str, Any]]:
    check = event.get("check")
    if not isinstance(check, dict):
        return []
    return [r["example"] for r in check["results"] if isinstance(r.get("example"), dict)]


def fit(event: dict[str, Any], max_bytes: int = MAX_BODY_BYTES) -> bytes:
    """Cuts `event` in place until it encodes to at most `max_bytes`, and returns the encoded body."""
    body = encode(event)
    if len(body) <= max_bytes:
        return body
    check = event.get("check")

    if isinstance(check, dict) and check.get("migration_report_markdown"):
        report = check["migration_report_markdown"]
        overflow = len(body) - max_bytes
        shortened = _cut_to_bytes(report, len(report.encode("utf-8")) - overflow - 64)
        check["migration_report_markdown"] = shortened or None
        _mark(event, "migration_report_markdown")
        body = encode(event)
        if len(body) > max_bytes and check["migration_report_markdown"] is not None:
            check["migration_report_markdown"] = None
            body = encode(event)
        if len(body) <= max_bytes:
            return body

    if _examples(event):
        _mark(event, "examples")
        for example in _examples(event):
            for side in (example.get("baseline"), example.get("candidate")):
                if isinstance(side, dict) and isinstance(side.get("output"), str):
                    side["output"] = side["output"][:_SHORT_EXAMPLE]
        body = encode(event)
        if len(body) > max_bytes:
            for result in check["results"] if isinstance(check, dict) else []:
                result["example"] = None
            body = encode(event)
        if len(body) <= max_bytes:
            return body

    if isinstance(check, dict) and any(r["verdict"] == "unchanged" for r in check["results"]):
        _mark(event, "unchanged_results")
        while len(body) > max_bytes and any(r["verdict"] == "unchanged" for r in check["results"]):
            last = max(i for i, r in enumerate(check["results"]) if r["verdict"] == "unchanged")
            del check["results"][last]
            body = encode(event)
        if len(body) <= max_bytes:
            return body

    raise EventTooLarge(f"the event is {len(body)} bytes after every allowed cut (limit {max_bytes})")
