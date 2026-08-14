"""Authentication use-cases, kept out of the route handlers."""

from __future__ import annotations

import logging
from datetime import UTC, datetime

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AuthenticationError
from app.core.security import (
    TokenError,
    create_access_token,
    decode_access_token,
    verify_password,
)
from app.db.models import RevokedToken, User

log = logging.getLogger("fmr.api")


async def authenticate(session: AsyncSession, *, email: str, password: str) -> User:
    """Verify credentials. Raises :class:`AuthenticationError` on any failure.

    The same message is returned whether the account is missing or the password
    is wrong, so the endpoint cannot be used to enumerate registered emails.
    """
    user = await session.scalar(select(User).where(User.email == email.lower().strip()))
    generic = "Invalid email or password."

    if user is None or not verify_password(password, user.password_hash):
        log.warning("failed login attempt for %s", email)
        raise AuthenticationError(generic)
    if not user.is_active:
        raise AuthenticationError("This account is disabled.")

    log.info("login ok: %s", user.email)
    return user


def issue_token(user: User) -> tuple[str, datetime]:
    token, _jti, expires_at = create_access_token(user_id=user.id, email=user.email)
    return token, expires_at


async def resolve_token(session: AsyncSession, token: str) -> User:
    """Decode a bearer token, reject revoked ones, and return its user."""
    try:
        payload = decode_access_token(token)
    except TokenError as exc:
        raise AuthenticationError(f"Invalid or expired token: {exc}") from exc

    if await session.get(RevokedToken, payload["jti"]) is not None:
        raise AuthenticationError("This token has been revoked. Please log in again.")

    user = await session.get(User, payload["sub"])
    if user is None or not user.is_active:
        raise AuthenticationError("The account for this token no longer exists.")
    return user


async def revoke_token(session: AsyncSession, token: str) -> None:
    """Add a token's jti to the revocation list. Idempotent."""
    try:
        payload = decode_access_token(token)
    except TokenError:
        return  # Already unusable; nothing to revoke.

    if await session.get(RevokedToken, payload["jti"]) is None:
        session.add(
            RevokedToken(
                jti=payload["jti"],
                user_id=payload["sub"],
                expires_at=datetime.fromtimestamp(payload["exp"], tz=UTC),
            )
        )
        await session.commit()
        log.info("token revoked for user %s", payload["sub"])


async def purge_expired_revocations(session: AsyncSession) -> int:
    """Drop revocation rows for tokens that would have expired anyway."""
    result = await session.execute(
        delete(RevokedToken).where(RevokedToken.expires_at < datetime.now(UTC))
    )
    await session.commit()
    return result.rowcount or 0
