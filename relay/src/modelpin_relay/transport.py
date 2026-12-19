"""Sends the signed event to Modelpin for Jira's web trigger (BUILD_BRIEF 8.1).

At most 2 retries, on network errors and 5xx responses only, with the same event_id and a fresh timestamp and
signature, after 2 s and then 5 s. 20 s timeout per request. A 4xx is never retried. The URL and the secret are
never printed or logged: anyone with the URL can call the trigger (DECISIONS P4).
"""

from __future__ import annotations

import http.client
import json
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass

from modelpin_relay import __version__
from modelpin_relay.signing import HEADER, header_value

RETRY_WAITS = (2.0, 5.0)
TIMEOUT_SECONDS = 20.0


@dataclass(frozen=True)
class SendResult:
    ok: bool
    status: int | None
    app_status: str | None
    attempts: int
    error: str | None


def _app_status(raw: bytes) -> str | None:
    """App B's static outputs carry `{"status": "<output key>"}`; anything else is ignored."""
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        return None
    status = data.get("status") if isinstance(data, dict) else None
    return status[:40] if isinstance(status, str) else None


def send_event(
    url: str,
    secret: str,
    body: bytes,
    *,
    opener: urllib.request.OpenerDirector | None = None,
    sleep: Callable[[float], None] = time.sleep,
    clock: Callable[[], float] = time.time,
) -> SendResult:
    director = opener or urllib.request.build_opener()
    status: int | None = None
    app_status: str | None = None
    error: str | None = None
    attempts = 0
    for attempt in range(len(RETRY_WAITS) + 1):
        if attempt:
            sleep(RETRY_WAITS[attempt - 1])
        attempts += 1
        timestamp = str(int(clock()))
        request = urllib.request.Request(
            url,
            data=body,
            method="POST",
            headers={
                "Content-Type": "application/json",
                HEADER: header_value(secret, timestamp, body),
                "User-Agent": f"modelpin-relay/{__version__}",
            },
        )
        try:
            with director.open(request, timeout=TIMEOUT_SECONDS) as response:
                status = int(response.status)
                app_status = _app_status(response.read(4096))
            return SendResult(200 <= status < 300, status, app_status, attempts, None)
        except urllib.error.HTTPError as exc:
            status = exc.code
            try:
                app_status = _app_status(exc.read(4096))
            except OSError:
                app_status = None
            error = None
            if status < 500:
                return SendResult(False, status, app_status, attempts, None)
        except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException, ValueError) as exc:
            # The class name only: a URLError's or InvalidURL's text can contain the host or the path, which are
            # part of the secret URL (defect review, 9 Nov 2026).
            status, app_status, error = None, None, type(exc).__name__
    return SendResult(False, status, app_status, attempts, error)
