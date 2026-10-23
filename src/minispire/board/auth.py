"""One shared password, exchanged for a signed cookie.

The cookie is `<expiry>.<hmac>`, keyed by a hash of the password itself: changing the password
signs everyone out, and there is no second secret to manage. Nothing is stored server-side,
which is what a stateless serverless function needs.
"""

from __future__ import annotations

import hashlib
import hmac
import time

COOKIE = "ms_auth"
LIFETIME = 30 * 24 * 3600


def _key(password: str) -> bytes:
    return hashlib.sha256(b"mini-spire-board:" + password.encode()).digest()


def _sign(password: str, expiry: int) -> str:
    return hmac.new(_key(password), str(expiry).encode(), hashlib.sha256).hexdigest()


def password_matches(password: str, attempt: str) -> bool:
    return hmac.compare_digest(_key(password), _key(attempt))


def make_token(password: str, now: float | None = None) -> str:
    expiry = int(now if now is not None else time.time()) + LIFETIME
    return f"{expiry}.{_sign(password, expiry)}"


def token_valid(password: str, token: str | None, now: float | None = None) -> bool:
    if not token or "." not in token:
        return False
    expiry_s, sig = token.split(".", 1)
    if not expiry_s.isdigit():
        return False
    expiry = int(expiry_s)
    if expiry < (now if now is not None else time.time()):
        return False
    return hmac.compare_digest(sig, _sign(password, expiry))


def cookie_header(token: str, secure: bool, max_age: int = LIFETIME) -> str:
    parts = [f"{COOKIE}={token}", "Path=/", f"Max-Age={max_age}", "HttpOnly", "SameSite=Lax"]
    if secure:
        parts.append("Secure")
    return "; ".join(parts)
