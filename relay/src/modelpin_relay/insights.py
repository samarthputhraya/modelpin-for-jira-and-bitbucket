"""The `modelpin-check` Code Insights report (BUILD_BRIEF 5.3), Bitbucket Pipelines only.

Posted through the Pipelines proxy (`http://localhost:29418`, plain http, which adds the credentials; S3 showed PUT
200 for PENDING and PASSED reports). `pending` and `skip` delete the old report first, which removes its
annotations, so a re-run never leaves annotations from an earlier run. Only `clean` and a skip are `PASSED`.
"""

from __future__ import annotations

import http.client
import json
import re
import time
import urllib.error
import urllib.request
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from modelpin_relay.decision import RUN_FRAGMENT

REPORT_ID = "modelpin-check"
PROXY = "http://localhost:29418"
API = "http://api.bitbucket.org/2.0/repositories"
TIMEOUT_SECONDS = 20.0
MAX_ANNOTATIONS_PER_POST = 100
_SAFE_ID = re.compile(r"[^A-Za-z0-9_.-]")


@dataclass(frozen=True)
class Target:
    workspace: str
    repo_slug: str
    commit: str

    @property
    def report_url(self) -> str:
        return f"{API}/{self.workspace}/{self.repo_slug}/commit/{self.commit}/reports/{REPORT_ID}"


def _plural(count: int, word: str) -> str:
    return f"{count} {word}" if count == 1 else f"{count} {word}s"


def unmeasurable_count(check: dict[str, Any]) -> int:
    """5.2: insufficient_evidence results plus not-compared scenarios."""
    return int(check["counts"]["insufficient_evidence"]) + len(check["not_compared"])


def compared_count(check: dict[str, Any]) -> int:
    return sum(int(v) for v in check["counts"].values())


def runs_per_scenario(check: dict[str, Any], config_runs: int | None) -> int | None:
    """The most common `candidate_runs` signal in the results, else `runs` in modelpin.yaml (5.3)."""
    seen = [r["signals"]["candidate_runs"] for r in check["results"] if isinstance(r["signals"]["candidate_runs"], int)]
    if seen:
        return Counter(seen).most_common(1)[0][0]
    return config_runs


def details_sentence(check: dict[str, Any], runs: int | None) -> str:
    """One sentence from the event (5.3 and docs/DESIGN_SPEC.md section 5)."""
    to_model = check["to_model"]
    outcome = check["outcome"]
    counts = check["counts"]
    total = compared_count(check)
    if outcome == "regression":
        regressions = [r for r in check["results"] if r["verdict"] == "regression"]
        size = f"{_plural(total, 'scenario')}, {runs} runs each" if runs else _plural(total, "scenario")
        sentence = f"{_plural(int(counts['regression']), 'regression')} moving from {check['from_model']} to {to_model} ({size})"
        if regressions and all(r["confirmed"] is True for r in regressions):
            sentence += ", confirmed on a second set of runs"
        return sentence + "."
    if outcome == "clean":
        minor = int(counts["changed_minor"])
        return f"No regression on {_plural(total, 'scenario')}" + (f" ({_plural(minor, 'minor change')})." if minor else ".")
    if outcome == "unmeasurable":
        missing = unmeasurable_count(check)
        if missing:
            of = total + len(check["not_compared"])
            return (
                f"Modelpin couldn't measure {missing} of {_plural(of, 'scenario')} moving to {to_model}, "
                "so it can't say whether it behaves the same."
            )
        sentence = f"Modelpin couldn't compare any scenario moving to {to_model}, so it can't say whether it behaves the same."
        # Say why when Modelpin did (relay payload: the not-replayed notes come first), e.g. the key was refused.
        why = next((n for n in check.get("coverage_notes", []) if "couldn't be replayed (" in n), None)
        return f"{sentence} {why}" if why else sentence
    return f"The check didn't produce a result, so nothing about {to_model} was measured. The pipeline log has the details."


def _text(title: str, value: str) -> dict[str, Any]:
    return {"title": title, "type": "TEXT", "value": value}


def _number(title: str, value: int) -> dict[str, Any]:
    return {"title": title, "type": "NUMBER", "value": value}


def _report(details: str, result: str, data: list[dict[str, Any]], link: str | None) -> dict[str, Any]:
    report: dict[str, Any] = {
        "title": "Modelpin model check",
        "details": details[:2000],
        "report_type": "TEST",
        "reporter": "Modelpin",
        "result": result,
        "data": data[:10],
    }
    if link:
        report["link"] = link
    return report


def check_report(check: dict[str, Any], modelpin_version: str | None, runs: int | None, link: str | None) -> dict[str, Any]:
    counts = check["counts"]
    confirmed = sum(1 for r in check["results"] if r["verdict"] == "regression" and r["confirmed"] is True)
    data = [
        _text("From model", check["from_model"]),
        _text("To model", check["to_model"]),
        _text("Outcome", check["outcome"]),
        _number("Regressions", int(counts["regression"])),
        _number("Confirmed regressions", confirmed),
        _number("Minor changes", int(counts["changed_minor"])),
        _number("Unchanged", int(counts["unchanged"])),
        _number("Unmeasurable", unmeasurable_count(check)),
    ]
    if runs:
        data.append(_number("Runs per scenario", runs))
    data.append(_text("Modelpin version", modelpin_version or "unknown"))
    result = "PASSED" if check["outcome"] == "clean" else "FAILED"
    report = _report(details_sentence(check, runs), result, data, link)
    # The run this report is from: `decision` sends it, so a go recorded in Jira opens only this run's report
    # (decision.RUN_FRAGMENT says why it rides on the link).
    if link:
        report["link"] = f"{link}{RUN_FRAGMENT}{check['run_key']}"
    return report


def pending_report(from_model: str | None, modelpin_version: str | None, link: str | None) -> dict[str, Any]:
    data = [_text("From model", from_model or "unknown"), _text("Outcome", "pending"), _text("Modelpin version", modelpin_version or "unknown")]
    return _report("Modelpin check is running on this commit.", "PENDING", data, link)


def skip_report(reason: str, from_model: str | None, modelpin_version: str | None, link: str | None) -> dict[str, Any]:
    data = [_text("From model", from_model or "unknown"), _text("Outcome", "skipped"), _text("Modelpin version", modelpin_version or "unknown")]
    return _report(reason.strip() or "No model or scenario change in this pull request.", "PASSED", data, link)


def annotations_for(check: dict[str, Any]) -> list[dict[str, Any]]:
    """One per regression (HIGH, FAILED) and minor change (MEDIUM), pointing at the scenario file (5.3)."""
    found: list[dict[str, Any]] = []
    for result in check["results"]:
        verdict = result["verdict"]
        if verdict not in ("regression", "changed_minor"):
            continue
        scenario = result["scenario_id"]
        label = "Regression" if verdict == "regression" else "Changed"
        annotation: dict[str, Any] = {
            "external_id": f"modelpin-{_SAFE_ID.sub('_', scenario)}"[:200],
            "annotation_type": "BUG",
            "title": f"Modelpin: {scenario}"[:200],
            "summary": f"{label} in {scenario} moving to {check['to_model']}"[:300],
            "details": result["explanation"][:1000],
            "severity": "HIGH" if verdict == "regression" else "MEDIUM",
        }
        if verdict == "regression":
            annotation["result"] = "FAILED"
        if result.get("scenario_path"):
            annotation["path"] = result["scenario_path"]
        found.append(annotation)
    return found


@dataclass(frozen=True)
class Posted:
    ok: bool
    steps: list[str]




def proxy_opener() -> urllib.request.OpenerDirector:
    return urllib.request.build_opener(urllib.request.ProxyHandler({"http": PROXY}))


def _send(opener: urllib.request.OpenerDirector, method: str, url: str, body: Any | None, sleep: Callable[[float], None]) -> int | None:
    """One request, retried once on a network error or 5xx. Returns the HTTP status or None."""
    data = json.dumps(body).encode("utf-8") if body is not None else None
    status: int | None = None
    for attempt in range(2):
        if attempt:
            sleep(2.0)
        request = urllib.request.Request(url, data=data, method=method, headers={"Content-Type": "application/json"})
        try:
            with opener.open(request, timeout=TIMEOUT_SECONDS) as response:
                return int(response.status)
        except urllib.error.HTTPError as exc:
            status = exc.code
            if status < 500:
                return status
        except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException, ValueError):
            status = None
    return status


def read(
    target: Target,
    *,
    opener: urllib.request.OpenerDirector | None = None,
    sleep: Callable[[float], None] = time.sleep,
) -> tuple[int | None, dict[str, Any] | None]:
    """GETs this commit's report through the proxy: (status, body), the body only for a 200 with a JSON object.
    Retried once on a network error or 5xx, as the writes are."""
    director = opener or proxy_opener()
    status: int | None = None
    for attempt in range(2):
        if attempt:
            sleep(2.0)
        request = urllib.request.Request(target.report_url, method="GET", headers={"Accept": "application/json"})
        try:
            with director.open(request, timeout=TIMEOUT_SECONDS) as response:
                status = int(response.status)
                body = json.loads(response.read(1_000_000).decode("utf-8"))
            return status, body if isinstance(body, dict) else None
        except urllib.error.HTTPError as exc:
            status = exc.code
            if status < 500:
                return status, None
        except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException, ValueError):
            status = None
    return status, None


def put(
    target: Target,
    report: dict[str, Any],
    *,
    opener: urllib.request.OpenerDirector | None = None,
    sleep: Callable[[float], None] = time.sleep,
) -> int | None:
    """PUTs the report alone: no DELETE, so its annotations stay."""
    return _send(opener or proxy_opener(), "PUT", target.report_url, report, sleep)


def post(
    target: Target,
    report: dict[str, Any],
    notes: list[dict[str, Any]] | None = None,
    *,
    replace: bool = False,
    opener: urllib.request.OpenerDirector | None = None,
    sleep: Callable[[float], None] = time.sleep,
) -> Posted:
    """PUTs the report (after deleting the old one when `replace`), then POSTs the annotations in batches."""
    director = opener or proxy_opener()
    steps: list[str] = []
    ok = True
    if replace:
        status = _send(director, "DELETE", target.report_url, None, sleep)
        steps.append(f"report DELETE {status}")
        ok = ok and status in (200, 204, 404)
    status = _send(director, "PUT", target.report_url, report, sleep)
    steps.append(f"report PUT {report['result']} {status}")
    ok = ok and status == 200
    for start in range(0, len(notes or []), MAX_ANNOTATIONS_PER_POST):
        batch = (notes or [])[start : start + MAX_ANNOTATIONS_PER_POST]
        status = _send(director, "POST", f"{target.report_url}/annotations", batch, sleep)
        steps.append(f"annotations POST {len(batch)} {status}")
        ok = ok and status == 200
    return Posted(ok, steps)
