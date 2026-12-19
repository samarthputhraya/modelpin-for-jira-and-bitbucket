"""Sending: retries, signatures and what is never retried (BUILD_BRIEF 8.1). No network: a fake opener."""

from __future__ import annotations

import io
import urllib.error
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any, cast

from modelpin_relay.signing import signature
from modelpin_relay.transport import send_event

URL = "https://example.invalid/public/test"
SECRET = "f" * 64
BODY = b'{"event_id":"same-for-every-attempt"}'


class FakeResponse:
    def __init__(self, status: int, body: bytes) -> None:
        self.status = status
        self._body = body

    def read(self, limit: int = -1) -> bytes:
        return self._body[:limit] if limit >= 0 else self._body


class FakeOpener:
    """Answers each request with the next planned reply: an HTTP status or an exception."""

    def __init__(self, replies: list[int | BaseException]) -> None:
        self.replies = replies
        self.requests: list[urllib.request.Request] = []
        self.timeouts: list[float] = []

    @contextmanager
    def _answer(self, reply: int) -> Iterator[FakeResponse]:
        yield FakeResponse(reply, b'{"status":"accepted"}' if reply == 202 else b'{"status":"duplicate"}')

    def open(self, request: urllib.request.Request, timeout: float) -> Any:
        self.requests.append(request)
        self.timeouts.append(timeout)
        reply = self.replies.pop(0)
        if isinstance(reply, BaseException):
            raise reply
        if reply >= 400:
            body = io.BytesIO(b'{"status":"unauthorized"}' if reply == 401 else b'{"status":"error"}')
            raise urllib.error.HTTPError(request.full_url, reply, "fail", {}, body)  # type: ignore[arg-type]
        return self._answer(reply)


def send(replies: list[int | BaseException]) -> tuple[Any, FakeOpener, list[float]]:
    opener = FakeOpener(replies)
    waits: list[float] = []
    ticks = iter(range(1_794_211_200, 1_794_211_300))
    result = send_event(
        URL,
        SECRET,
        BODY,
        opener=cast(urllib.request.OpenerDirector, opener),
        sleep=waits.append,
        clock=lambda: float(next(ticks)),
    )
    return result, opener, waits


def header(request: urllib.request.Request) -> str:
    value = request.get_header("X-modelpin-signature")
    assert isinstance(value, str)
    return value


def test_an_accepted_event_is_sent_once() -> None:
    result, opener, waits = send([202])
    assert (result.ok, result.status, result.app_status, result.attempts) == (True, 202, "accepted", 1)
    assert waits == []
    assert opener.timeouts == [20.0]
    request = opener.requests[0]
    assert request.get_method() == "POST"
    assert request.data == BODY
    assert request.get_header("Content-type") == "application/json"


def test_a_duplicate_counts_as_delivered() -> None:
    result, _, _ = send([200])
    assert (result.ok, result.app_status) == (True, "duplicate")


def test_the_signature_covers_the_exact_body() -> None:
    _, opener, _ = send([202])
    t, v1 = header(opener.requests[0]).removeprefix("t=").split(",v1=")
    assert v1 == signature(SECRET, t, BODY)


def test_5xx_is_retried_twice_with_a_fresh_signature_and_the_same_body() -> None:
    result, opener, waits = send([500, 503, 202])
    assert (result.ok, result.attempts) == (True, 3)
    assert waits == [2.0, 5.0]
    assert {r.data for r in opener.requests} == {BODY}
    timestamps = [header(r).split(",")[0] for r in opener.requests]
    assert len(set(timestamps)) == 3


def test_network_errors_are_retried_then_reported_by_class_name_only() -> None:
    failure = urllib.error.URLError("example.invalid: name resolution failed")
    result, _, waits = send([failure, TimeoutError(), OSError()])
    assert (result.ok, result.attempts, result.status) == (False, 3, None)
    assert result.error == "OSError"
    assert waits == [2.0, 5.0]


def test_4xx_is_never_retried() -> None:
    for status in (400, 401, 413):
        result, opener, waits = send([status, 202])
        assert (result.ok, result.status, result.attempts) == (False, status, 1)
        assert waits == []
        assert len(opener.requests) == 1


def test_three_5xx_give_up() -> None:
    result, _, _ = send([500, 500, 500])
    assert (result.ok, result.status, result.app_status, result.attempts) == (False, 500, "error", 3)
