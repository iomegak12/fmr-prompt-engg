"""SQLite connection management and schema definition.

Thread-safety note
------------------
FastMCP executes synchronous tool functions in a threadpool (``run_in_thread=True``
is the default), so a module-level ``sqlite3.Connection`` would eventually be used
from a thread other than the one that created it and raise ``ProgrammingError``.
We therefore hand out a short-lived connection per operation instead of caching one.
WAL mode keeps concurrent readers from blocking the writer.
"""

from __future__ import annotations

import logging
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager

from .config import get_settings

logger = logging.getLogger(__name__)

SCHEMA_STATEMENTS: tuple[str, ...] = (
    """
    CREATE TABLE IF NOT EXISTS tickets (
        ticket_id       TEXT PRIMARY KEY,
        registered_date TEXT NOT NULL,
        registered_by   TEXT NOT NULL,
        title           TEXT NOT NULL,
        description     TEXT NOT NULL,
        priority        TEXT NOT NULL CHECK (priority IN ('LOW','MEDIUM','HIGH')),
        status          TEXT NOT NULL CHECK (status IN ('OPEN','IN_PROGRESS','CLOSED')),
        handled_by      TEXT,
        remarks         TEXT,
        updated_date    TEXT,
        closed_date     TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ticket_counter (
        id         INTEGER PRIMARY KEY CHECK (id = 1),
        next_value INTEGER NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_tickets_status        ON tickets(status)",
    "CREATE INDEX IF NOT EXISTS idx_tickets_registered_by ON tickets(registered_by)",
    "CREATE INDEX IF NOT EXISTS idx_tickets_handled_by    ON tickets(handled_by)",
    "CREATE INDEX IF NOT EXISTS idx_tickets_reg_date      ON tickets(registered_date)",
)


@contextmanager
def connection() -> Iterator[sqlite3.Connection]:
    """Yield a transactional SQLite connection, committing on success.

    The connection is opened and closed inside the ``with`` block so it never
    crosses a thread boundary.
    """
    settings = get_settings()
    conn = sqlite3.connect(settings.database_path, timeout=10.0, isolation_level="DEFERRED")
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA busy_timeout=10000")
        conn.execute("PRAGMA foreign_keys=ON")
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def initialize_database() -> None:
    """Create the database file, schema and counter row if they do not exist."""
    settings = get_settings()
    settings.database_path.parent.mkdir(parents=True, exist_ok=True)

    with connection() as conn:
        for statement in SCHEMA_STATEMENTS:
            conn.execute(statement)
        conn.execute("INSERT OR IGNORE INTO ticket_counter (id, next_value) VALUES (1, 0)")

    logger.info("Database ready at %s", settings.database_path)
