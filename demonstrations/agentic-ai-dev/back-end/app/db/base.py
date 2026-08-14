"""Async engine, session factory, and schema creation."""

from __future__ import annotations

import logging
from collections.abc import AsyncGenerator

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.db.models import Base

log = logging.getLogger("fmr.api")

_settings = get_settings()
_settings.app_db.parent.mkdir(parents=True, exist_ok=True)

DATABASE_URL = f"sqlite+aiosqlite:///{_settings.app_db}"

engine = create_async_engine(
    DATABASE_URL,
    echo=False,
    future=True,
    # SQLite + async: a single connection is serialised by the driver, so keep
    # the pool small and let aiosqlite's own thread do the work.
    pool_pre_ping=True,
)

SessionFactory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)


async def init_database() -> None:
    """Create tables if they do not exist, and enable WAL for concurrent reads."""
    async with engine.begin() as conn:
        await conn.exec_driver_sql("PRAGMA journal_mode=WAL")
        await conn.exec_driver_sql("PRAGMA foreign_keys=ON")
        await conn.run_sync(Base.metadata.create_all)
    log.info("database ready at %s", _settings.app_db)


async def dispose_database() -> None:
    await engine.dispose()
    log.info("database connections closed")


async def get_session() -> AsyncGenerator[AsyncSession, None]:
    """FastAPI dependency yielding a session that rolls back on error."""
    async with SessionFactory() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise
