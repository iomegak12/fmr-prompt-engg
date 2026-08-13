"""Idempotent demo data.

Seeding only happens when the ``tickets`` table is empty, so restarting the server
never duplicates rows. Dates are computed relative to "now" so the demo set always
looks recent, whenever it is first run.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

from .config import get_settings
from .database import connection

logger = logging.getLogger(__name__)

# (days_ago, registered_by, title, description, priority, status, handled_by, remarks)
DEMO_TICKETS: tuple[tuple[int, str, str, str, str, str, str | None, str | None], ...] = (
    (
        21,
        "priya.narayan",
        "Login page returns 500 on expired session",
        "Reproduced on staging: when a session token expires mid-request the login "
        "handler raises a KeyError instead of redirecting to the sign-in page.",
        "HIGH",
        "CLOSED",
        "arun.mehta",
        "Root cause was an unguarded session lookup. Patched in release 4.2.1.",
    ),
    (
        19,
        "arun.mehta",
        "Slow query on customer holdings dashboard",
        "The holdings aggregation query takes 8-11 seconds for accounts with more "
        "than 5000 positions. Needs an index on (account_id, as_of_date).",
        "HIGH",
        "IN_PROGRESS",
        "arun.mehta",
        "Index drafted; running EXPLAIN QUERY PLAN against the staging snapshot.",
    ),
    (
        17,
        "sneha.kapoor",
        "Add pagination to the audit log API",
        "The /api/audit endpoint returns the entire history in one payload. "
        "Introduce limit/offset parameters with a sensible default page size.",
        "MEDIUM",
        "OPEN",
        None,
        None,
    ),
    (
        15,
        "vikram.rao",
        "Docker build fails on ARM64 runners",
        "The CI image pins an amd64-only base layer, so builds on the new ARM64 "
        "runners fail during the wheel compilation step.",
        "HIGH",
        "CLOSED",
        "vikram.rao",
        "Switched to a multi-arch base image and enabled buildx in the pipeline.",
    ),
    (
        13,
        "priya.narayan",
        "Timezone drift in scheduled report emails",
        "Nightly reports are generated in server local time rather than UTC, so "
        "the daily cut-off shifts by an hour after the DST change.",
        "MEDIUM",
        "IN_PROGRESS",
        "sneha.kapoor",
        "Migrating all scheduler timestamps to timezone-aware UTC datetimes.",
    ),
    (
        11,
        "rahul.iyer",
        "Flaky integration test in payments suite",
        "test_refund_settlement fails roughly one run in six, always on the "
        "assertion that the ledger balance has been written.",
        "MEDIUM",
        "OPEN",
        "rahul.iyer",
        "Suspect a race between the settlement worker and the test assertion.",
    ),
    (
        9,
        "sneha.kapoor",
        "Upgrade project to Python 3.12",
        "Move the service off 3.10. Blocked on two dependencies that still pin "
        "an older typing-extensions release.",
        "LOW",
        "OPEN",
        None,
        None,
    ),
    (
        7,
        "arun.mehta",
        "Password reset email links expire too quickly",
        "Reset links are valid for only 5 minutes, which support says is the "
        "single largest source of inbound tickets. Extend to 30 minutes.",
        "MEDIUM",
        "CLOSED",
        "priya.narayan",
        "Token TTL is now configurable and defaults to 30 minutes.",
    ),
    (
        5,
        "vikram.rao",
        "Memory leak in the websocket gateway",
        "RSS grows by roughly 40 MB per hour under steady load. Disconnected "
        "client sessions appear to be retained in the subscription registry.",
        "HIGH",
        "IN_PROGRESS",
        "vikram.rao",
        "Heap snapshots point at the subscription map never dropping closed sockets.",
    ),
    (
        4,
        "rahul.iyer",
        "Add dark mode to the admin console",
        "Design has signed off on the palette. Needs a theme toggle persisted to "
        "user preferences and a CSS custom-property refactor.",
        "LOW",
        "OPEN",
        "sneha.kapoor",
        None,
    ),
    (
        2,
        "priya.narayan",
        "API rate limiter rejects valid burst traffic",
        "The token bucket refills per minute rather than per second, so legitimate "
        "bursts from the batch importer are rejected with HTTP 429.",
        "HIGH",
        "OPEN",
        None,
        None,
    ),
    (
        1,
        "sneha.kapoor",
        "Document the deployment rollback procedure",
        "The runbook covers deploys but not rollbacks. Capture the exact steps, "
        "including database migration reversal, in the ops handbook.",
        "LOW",
        "OPEN",
        None,
        None,
    ),
)


def seed_demo_tickets() -> int:
    """Insert the demo ticket set if the store is empty.

    Returns:
        The number of tickets inserted (zero when the store already had data).
    """
    settings = get_settings()

    with connection() as conn:
        existing = conn.execute("SELECT COUNT(*) AS n FROM tickets").fetchone()["n"]
        if existing:
            logger.debug("Skipping seed - %d tickets already present", existing)
            return 0

        now = datetime.now(timezone.utc)
        for days_ago, registered_by, title, description, priority, status, handled_by, remarks in DEMO_TICKETS:
            registered_date = (now - timedelta(days=days_ago)).isoformat(timespec="seconds")
            closed_date = (
                (now - timedelta(days=max(days_ago - 3, 0))).isoformat(timespec="seconds")
                if status == "CLOSED"
                else None
            )
            sequence = conn.execute(
                "UPDATE ticket_counter SET next_value = next_value + 1 WHERE id = 1 RETURNING next_value"
            ).fetchone()["next_value"]

            conn.execute(
                """
                INSERT INTO tickets (
                    ticket_id, registered_date, registered_by, title, description,
                    priority, status, handled_by, remarks, updated_date, closed_date
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    settings.format_ticket_id(sequence),
                    registered_date,
                    registered_by,
                    title,
                    description,
                    priority,
                    status,
                    handled_by,
                    remarks,
                    closed_date,
                    closed_date,
                ),
            )

    logger.info("Seeded %d demo tickets", len(DEMO_TICKETS))
    return len(DEMO_TICKETS)
