"""The X-Modelpin-Signature header (BUILD_BRIEF 5.1).

    X-Modelpin-Signature: t=<unix seconds>,v1=<hex>   v1 = HMAC_SHA256(secret, "<t>.<raw body>")

The key is the UTF-8 bytes of the secret exactly as Modelpin for Jira's Setup tab shows it, and the body is
signed exactly as sent (DECISIONS, 9 Nov 2026). The vectors in packages/contract/fixtures/hmac-vectors.json are
checked against this module and against App B's TypeScript.
"""

from __future__ import annotations

import hashlib
import hmac

HEADER = "X-Modelpin-Signature"


def signature(secret: str, timestamp: str, body: bytes) -> str:
    message = timestamp.encode("ascii") + b"." + body
    return hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()


def header_value(secret: str, timestamp: str, body: bytes) -> str:
    return f"t={timestamp},v1={signature(secret, timestamp, body)}"
