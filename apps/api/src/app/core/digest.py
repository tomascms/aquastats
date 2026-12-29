"""Constant-time comparison of secrets that may come from the caller: headers, cookies, links and OAuth states."""

from __future__ import annotations

import hmac


def compare(a: str | bytes, b: str | bytes) -> bool:
    """hmac.compare_digest raises TypeError on str with non-ASCII characters, so a forged header, cookie or link
    answered 500 instead of being refused (found by fuzzing the API contract). Both sides are compared as UTF-8
    bytes; a lone surrogate (possible in JSON) passes through instead of raising."""
    if isinstance(a, str):
        a = a.encode("utf-8", "surrogatepass")
    if isinstance(b, str):
        b = b.encode("utf-8", "surrogatepass")
    return hmac.compare_digest(a, b)
