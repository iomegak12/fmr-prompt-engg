"""Password hashing and JWT issue/verify.

bcrypt is used directly rather than through passlib: passlib's bcrypt backend
is broken against bcrypt 5.x, and the direct API is three functions wide.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import bcrypt
import jwt
from jwt.exceptions import InvalidTokenError

from app.core.config import get_settings

# bcrypt truncates silently past 72 bytes; reject rather than surprise the user.
MAX_PASSWORD_BYTES = 72


class TokenError(Exception):
    """Raised when a token is malformed, expired, or fails signature checks."""


def hash_password(password: str) -> str:
    encoded = password.encode("utf-8")
    if len(encoded) > MAX_PASSWORD_BYTES:
        msg = f"Password must be at most {MAX_PASSWORD_BYTES} bytes"
        raise ValueError(msg)
    return bcrypt.hashpw(encoded, bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except (ValueError, TypeError):
        # Malformed hash in the database - treat as a failed login, not a crash.
        return False


def create_access_token(*, user_id: str, email: str) -> tuple[str, str, datetime]:
    """Mint an access token. Returns ``(token, jti, expires_at)``.

    The ``jti`` is what logout revokes, so it is returned rather than buried.
    """
    settings = get_settings()
    now = datetime.now(UTC)
    expires_at = now + timedelta(minutes=settings.jwt_expiry_minutes)
    jti = str(uuid.uuid4())

    payload: dict[str, Any] = {
        "sub": user_id,
        "email": email,
        "jti": jti,
        "iat": int(now.timestamp()),
        "exp": int(expires_at.timestamp()),
        "iss": settings.service_name,
    }
    token = jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)
    return token, jti, expires_at


def decode_access_token(token: str) -> dict[str, Any]:
    """Verify signature, issuer and expiry. Raises :class:`TokenError` on failure."""
    settings = get_settings()
    try:
        return jwt.decode(
            token,
            settings.jwt_secret,
            algorithms=[settings.jwt_algorithm],
            issuer=settings.service_name,
            options={"require": ["exp", "sub", "jti"]},
        )
    except InvalidTokenError as exc:
        raise TokenError(str(exc)) from exc
