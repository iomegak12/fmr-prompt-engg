"""Data-access layer. Every SQL statement in the application lives here.

The MCP layer above never touches ``sqlite3`` directly - it calls these functions
and receives validated ``Ticket`` models back.
"""

from __future__ import annotations

import sqlite3
from datetime import date, datetime, timedelta, timezone

from .config import get_settings
from .constants import CLOSED_STATUS, TICKET_PRIORITIES, TICKET_STATUSES
from .database import connection
from .models import SearchResult, Ticket, TicketCreate, TicketStatistics, TicketUpdate

TICKET_COLUMNS = (
    "ticket_id, registered_date, registered_by, title, description, "
    "priority, status, handled_by, remarks, updated_date, closed_date"
)

# Newest first, then by id so ordering is deterministic for same-second inserts.
DEFAULT_ORDER = "ORDER BY registered_date DESC, ticket_id DESC"


class TicketError(Exception):
    """Base class for ticket-domain failures."""


class TicketNotFoundError(TicketError):
    """Raised when a ticket id does not exist."""


class TicketAlreadyClosedError(TicketError):
    """Raised when an operation is invalid because the ticket is already closed."""


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def utc_now_iso() -> str:
    """Current UTC time as an ISO-8601 string with second precision."""
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _row_to_ticket(row: sqlite3.Row) -> Ticket:
    return Ticket.model_validate(dict(row))


def _like_term(term: str) -> str:
    """Build a case-insensitive ``LIKE`` pattern with wildcards escaped.

    Escaping matters: without it, searching for ``50%`` would match every ticket.
    """
    escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped.lower()}%"


def parse_date_bound(value: str, *, upper: bool) -> str:
    """Normalise a user-supplied date filter into a comparable ISO-8601 string.

    Accepts ``YYYY-MM-DD`` or a full ISO-8601 timestamp. For an upper bound given
    as a bare date, the bound becomes the start of the *next* day so the whole day
    is included - this keeps the comparison exclusive and index-friendly rather
    than relying on a fragile ``23:59:59`` cut-off.

    Raises:
        ValueError: if the value is not a recognisable date or timestamp.
    """
    text = value.strip()
    try:
        parsed_date = date.fromisoformat(text)
    except ValueError:
        # Not a bare date - must be a full timestamp.
        datetime.fromisoformat(text.replace("Z", "+00:00"))
        return text
    if upper:
        return (parsed_date + timedelta(days=1)).isoformat()
    return parsed_date.isoformat()


# ---------------------------------------------------------------------------
# Repository
# ---------------------------------------------------------------------------


class TicketRepository:
    """All persistence operations for tickets."""

    # --- writes ------------------------------------------------------------

    def create(self, payload: TicketCreate) -> Ticket:
        """Insert a new ticket and return it, with a freshly allocated id."""
        settings = get_settings()
        registered_date = utc_now_iso()

        with connection() as conn:
            # Allocating the id and inserting the row share one transaction, so
            # concurrent writers can never be handed the same sequence number.
            row = conn.execute(
                "UPDATE ticket_counter SET next_value = next_value + 1 WHERE id = 1 RETURNING next_value"
            ).fetchone()
            ticket_id = settings.format_ticket_id(row["next_value"])

            conn.execute(
                """
                INSERT INTO tickets (
                    ticket_id, registered_date, registered_by, title, description,
                    priority, status, handled_by, remarks, updated_date, closed_date
                ) VALUES (?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, NULL, NULL)
                """,
                (
                    ticket_id,
                    registered_date,
                    payload.registered_by,
                    payload.title,
                    payload.description,
                    payload.priority,
                    payload.handled_by,
                    payload.remarks,
                ),
            )
            created = conn.execute(
                f"SELECT {TICKET_COLUMNS} FROM tickets WHERE ticket_id = ?", (ticket_id,)
            ).fetchone()

        return _row_to_ticket(created)

    def update(self, ticket_id: str, payload: TicketUpdate) -> Ticket:
        """Apply a partial update and return the refreshed ticket.

        Raises:
            TicketNotFoundError: if the ticket does not exist.
            ValueError: if no fields were supplied.
        """
        changes = payload.changes()
        if not changes:
            raise ValueError("No fields provided to update.")

        with connection() as conn:
            existing = conn.execute(
                f"SELECT {TICKET_COLUMNS} FROM tickets WHERE ticket_id = ?", (ticket_id,)
            ).fetchone()
            if existing is None:
                raise TicketNotFoundError(ticket_id)

            assignments = [f"{column} = ?" for column in changes]
            values: list[object] = list(changes.values())

            assignments.append("updated_date = ?")
            values.append(utc_now_iso())

            # Keep closed_date consistent with any status transition.
            new_status = changes.get("status")
            if new_status == CLOSED_STATUS:
                assignments.append("closed_date = ?")
                values.append(utc_now_iso())
            elif new_status is not None:
                assignments.append("closed_date = NULL")

            values.append(ticket_id)
            conn.execute(
                f"UPDATE tickets SET {', '.join(assignments)} WHERE ticket_id = ?", values
            )
            updated = conn.execute(
                f"SELECT {TICKET_COLUMNS} FROM tickets WHERE ticket_id = ?", (ticket_id,)
            ).fetchone()

        return _row_to_ticket(updated)

    def close(self, ticket_id: str, closed_by: str, remarks: str) -> Ticket:
        """Close a ticket, appending an audit line to its remarks.

        Raises:
            TicketNotFoundError: if the ticket does not exist.
            TicketAlreadyClosedError: if the ticket is already closed.
        """
        timestamp = utc_now_iso()

        with connection() as conn:
            existing = conn.execute(
                f"SELECT {TICKET_COLUMNS} FROM tickets WHERE ticket_id = ?", (ticket_id,)
            ).fetchone()
            if existing is None:
                raise TicketNotFoundError(ticket_id)
            if existing["status"] == CLOSED_STATUS:
                raise TicketAlreadyClosedError(ticket_id)

            closure_note = f"[{timestamp}] Closed by {closed_by}: {remarks}"
            combined = f"{existing['remarks']}\n{closure_note}" if existing["remarks"] else closure_note

            conn.execute(
                """
                UPDATE tickets
                   SET status = 'CLOSED',
                       handled_by = COALESCE(handled_by, ?),
                       remarks = ?,
                       updated_date = ?,
                       closed_date = ?
                 WHERE ticket_id = ?
                """,
                (closed_by, combined, timestamp, timestamp, ticket_id),
            )
            closed = conn.execute(
                f"SELECT {TICKET_COLUMNS} FROM tickets WHERE ticket_id = ?", (ticket_id,)
            ).fetchone()

        return _row_to_ticket(closed)

    # --- reads -------------------------------------------------------------

    def get_by_id(self, ticket_id: str) -> Ticket:
        """Fetch one ticket.

        Raises:
            TicketNotFoundError: if the ticket does not exist.
        """
        with connection() as conn:
            row = conn.execute(
                f"SELECT {TICKET_COLUMNS} FROM tickets WHERE ticket_id = ?", (ticket_id.strip(),)
            ).fetchone()
        if row is None:
            raise TicketNotFoundError(ticket_id)
        return _row_to_ticket(row)

    def search(
        self,
        *,
        query: str | None = None,
        registered_by: str | None = None,
        handled_by: str | None = None,
        status: str | None = None,
        priority: str | None = None,
        from_date: str | None = None,
        to_date: str | None = None,
        limit: int = 20,
        offset: int = 0,
    ) -> SearchResult:
        """Search tickets across every supported filter.

        ``query`` performs a case-insensitive substring match against both the
        title and the description. All filters combine with AND.

        Raises:
            ValueError: if a date filter cannot be parsed.
        """
        clauses: list[str] = []
        params: list[object] = []

        if query:
            pattern = _like_term(query)
            clauses.append(
                "(LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(description) LIKE ? ESCAPE '\\')"
            )
            params.extend([pattern, pattern])

        if registered_by:
            clauses.append("LOWER(registered_by) = ?")
            params.append(registered_by.strip().lower())

        if handled_by:
            clauses.append("LOWER(handled_by) = ?")
            params.append(handled_by.strip().lower())

        if status:
            clauses.append("status = ?")
            params.append(status)

        if priority:
            clauses.append("priority = ?")
            params.append(priority)

        if from_date:
            clauses.append("registered_date >= ?")
            params.append(parse_date_bound(from_date, upper=False))

        if to_date:
            clauses.append("registered_date < ?")
            params.append(parse_date_bound(to_date, upper=True))

        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""

        with connection() as conn:
            total = conn.execute(f"SELECT COUNT(*) AS n FROM tickets {where}", params).fetchone()["n"]
            rows = conn.execute(
                f"SELECT {TICKET_COLUMNS} FROM tickets {where} {DEFAULT_ORDER} LIMIT ? OFFSET ?",
                [*params, limit, offset],
            ).fetchall()

        tickets = [_row_to_ticket(row) for row in rows]
        return SearchResult(total=total, returned=len(tickets), offset=offset, tickets=tickets)

    def recent(self, limit: int = 20, status: str | None = None) -> list[Ticket]:
        """Most recently registered tickets, optionally filtered by status."""
        where = "WHERE status = ?" if status else ""
        params: list[object] = [status] if status else []
        with connection() as conn:
            rows = conn.execute(
                f"SELECT {TICKET_COLUMNS} FROM tickets {where} {DEFAULT_ORDER} LIMIT ?",
                [*params, limit],
            ).fetchall()
        return [_row_to_ticket(row) for row in rows]

    def by_status(self, status: str) -> list[Ticket]:
        """All tickets in a given status."""
        with connection() as conn:
            rows = conn.execute(
                f"SELECT {TICKET_COLUMNS} FROM tickets WHERE status = ? {DEFAULT_ORDER}", (status,)
            ).fetchall()
        return [_row_to_ticket(row) for row in rows]

    def by_developer(self, developer: str) -> list[Ticket]:
        """Tickets a developer either raised or is assigned to."""
        name = developer.strip().lower()
        with connection() as conn:
            rows = conn.execute(
                f"""
                SELECT {TICKET_COLUMNS} FROM tickets
                 WHERE LOWER(registered_by) = ? OR LOWER(handled_by) = ?
                 {DEFAULT_ORDER}
                """,
                (name, name),
            ).fetchall()
        return [_row_to_ticket(row) for row in rows]

    def count(self) -> int:
        """Total number of tickets."""
        with connection() as conn:
            return conn.execute("SELECT COUNT(*) AS n FROM tickets").fetchone()["n"]

    def statistics(self) -> TicketStatistics:
        """Aggregate counts by status, priority and assignee."""
        with connection() as conn:
            total = conn.execute("SELECT COUNT(*) AS n FROM tickets").fetchone()["n"]
            status_rows = conn.execute(
                "SELECT status, COUNT(*) AS n FROM tickets GROUP BY status"
            ).fetchall()
            priority_rows = conn.execute(
                "SELECT priority, COUNT(*) AS n FROM tickets GROUP BY priority"
            ).fetchall()
            developer_rows = conn.execute(
                """
                SELECT handled_by, COUNT(*) AS n FROM tickets
                 WHERE handled_by IS NOT NULL AND TRIM(handled_by) <> ''
                 GROUP BY handled_by ORDER BY n DESC, handled_by
                """
            ).fetchall()
            unassigned = conn.execute(
                "SELECT COUNT(*) AS n FROM tickets WHERE handled_by IS NULL OR TRIM(handled_by) = ''"
            ).fetchone()["n"]

        # Seed every known key so consumers get a stable shape even at zero.
        by_status = {name: 0 for name in TICKET_STATUSES}
        by_status.update({row["status"]: row["n"] for row in status_rows})

        by_priority = {name: 0 for name in TICKET_PRIORITIES}
        by_priority.update({row["priority"]: row["n"] for row in priority_rows})

        return TicketStatistics(
            total=total,
            by_status=by_status,
            by_priority=by_priority,
            by_developer={row["handled_by"]: row["n"] for row in developer_rows},
            unassigned=unassigned,
            open_tickets=total - by_status.get(CLOSED_STATUS, 0),
        )


repository = TicketRepository()
"""Shared repository instance - it is stateless, so one instance is enough."""
