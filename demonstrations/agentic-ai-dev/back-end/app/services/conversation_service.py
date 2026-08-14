"""Conversation ownership and lifecycle.

The conversation id doubles as the LangGraph ``thread_id``, so these records are
the only thing standing between a user and someone else's thread. Every read
goes through :func:`get_owned`, which scopes by ``user_id``.
"""

from __future__ import annotations

import logging
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import NotFoundError
from app.db.models import Conversation, User

log = logging.getLogger("fmr.api")

TITLE_MAX = 60


def derive_title(message: str) -> str:
    """First line of the opening message, trimmed - good enough to scan a list by."""
    first = message.strip().split("\n", 1)[0].strip()
    if len(first) <= TITLE_MAX:
        return first or "New conversation"
    return first[: TITLE_MAX - 1].rstrip() + "…"


async def create(session: AsyncSession, *, user: User, title: str) -> Conversation:
    conversation = Conversation(user_id=user.id, title=title[:300])
    session.add(conversation)
    await session.commit()
    await session.refresh(conversation)
    log.info("conversation created id=%s user=%s", conversation.id, user.email)
    return conversation


async def get_owned(session: AsyncSession, *, user: User, conversation_id: str) -> Conversation:
    """Fetch a conversation the caller owns, or raise 404.

    Someone else's conversation is reported as *not found* rather than
    *forbidden*, so the endpoint cannot confirm that an id exists.
    """
    conversation = await session.scalar(
        select(Conversation).where(
            Conversation.id == conversation_id, Conversation.user_id == user.id
        )
    )
    if conversation is None:
        raise NotFoundError(f"Conversation '{conversation_id}' was not found.")
    return conversation


async def list_for_user(
    session: AsyncSession, *, user: User, limit: int = 20, offset: int = 0
) -> tuple[int, list[Conversation]]:
    total = await session.scalar(
        select(func.count(Conversation.id)).where(Conversation.user_id == user.id)
    )
    rows = await session.scalars(
        select(Conversation)
        .where(Conversation.user_id == user.id)
        .order_by(Conversation.last_active_at.desc())
        .limit(limit)
        .offset(offset)
    )
    return int(total or 0), list(rows)


async def ensure(
    session: AsyncSession, *, user: User, conversation_id: str | None, message: str
) -> Conversation:
    """Return the named conversation, or create one titled from the message."""
    if conversation_id:
        return await get_owned(session, user=user, conversation_id=conversation_id)
    return await create(session, user=user, title=derive_title(message))


async def record_turn(
    session: AsyncSession,
    *,
    conversation: Conversation,
    pending_approval: dict[str, Any] | None,
) -> None:
    """Bump the turn counter and store (or clear) the outstanding approval."""
    conversation.turn_count += 1
    conversation.pending_approval = pending_approval
    await session.commit()


async def set_pending_approval(
    session: AsyncSession, *, conversation: Conversation, pending: dict[str, Any] | None
) -> None:
    conversation.pending_approval = pending
    await session.commit()
