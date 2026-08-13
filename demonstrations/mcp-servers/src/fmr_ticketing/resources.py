"""MCP resources - read-only, URI-addressable views over the ticket store.

URI namespaces are deliberately disjoint (``tickets://ticket/...``,
``tickets://summary/...``, ``tickets://meta/...``). A flat ``tickets://all``
alongside a ``tickets://{ticket_id}`` template would be ambiguous, because the
template would also match the literal segment ``all``.
"""

import json
from typing import Any

from fastmcp import FastMCP
from fastmcp.exceptions import ResourceError

from .config import get_settings
from .constants import (
    DEFAULT_PRIORITY,
    DEFAULT_STATUS,
    TICKET_ID_PATTERN,
    TICKET_PRIORITIES,
    TICKET_STATUSES,
)
from .models import Ticket
from .repository import TicketNotFoundError, repository

JSON_MIME = "application/json"
READ_ANNOTATIONS = {"readOnlyHint": True, "idempotentHint": True}
RESOURCE_TAGS = {"tickets"}


def _dump(payload: Any) -> str:
    """Serialise a payload as pretty JSON."""
    return json.dumps(payload, indent=2, ensure_ascii=False)


def _dump_tickets(tickets: list[Ticket]) -> str:
    return _dump({"count": len(tickets), "tickets": [t.model_dump() for t in tickets]})


def register_resources(mcp: FastMCP) -> None:
    """Attach every ticket resource to the server."""
    settings = get_settings()

    @mcp.resource(
        "tickets://ticket/{ticket_id}",
        name="Ticket By Id",
        mime_type=JSON_MIME,
        tags=RESOURCE_TAGS,
        annotations=READ_ANNOTATIONS,
    )
    def ticket_by_id(ticket_id: str) -> str:
        """A single ticket as JSON, addressed by its identifier."""
        try:
            return _dump(repository.get_by_id(ticket_id).model_dump())
        except TicketNotFoundError as exc:
            raise ResourceError(f"No ticket found with id '{ticket_id}'.") from exc

    @mcp.resource(
        "tickets://status/{status}",
        name="Tickets By Status",
        mime_type=JSON_MIME,
        tags=RESOURCE_TAGS,
        annotations=READ_ANNOTATIONS,
    )
    def tickets_by_status(status: str) -> str:
        """All tickets in a given lifecycle state (OPEN, IN_PROGRESS or CLOSED)."""
        normalised = status.strip().upper()
        if normalised not in TICKET_STATUSES:
            raise ResourceError(
                f"Unknown status '{status}'. Valid values: {', '.join(TICKET_STATUSES)}."
            )
        return _dump_tickets(repository.by_status(normalised))

    @mcp.resource(
        "tickets://developer/{developer}",
        name="Tickets By Developer",
        mime_type=JSON_MIME,
        tags=RESOURCE_TAGS,
        annotations=READ_ANNOTATIONS,
    )
    def tickets_by_developer(developer: str) -> str:
        """Every ticket a developer either raised or is currently assigned to."""
        return _dump_tickets(repository.by_developer(developer))

    @mcp.resource(
        "tickets://list/recent{?limit,status}",
        name="Recent Tickets",
        mime_type=JSON_MIME,
        tags=RESOURCE_TAGS,
        annotations=READ_ANNOTATIONS,
    )
    def recent_tickets(limit: int = 20, status: str = "") -> str:
        """The most recently registered tickets, optionally filtered by status.

        Args:
            limit: Maximum number of tickets to return.
            status: Optional lifecycle state filter; empty means no filter.
        """
        normalised = status.strip().upper()
        if normalised and normalised not in TICKET_STATUSES:
            raise ResourceError(
                f"Unknown status '{status}'. Valid values: {', '.join(TICKET_STATUSES)}."
            )
        capped = max(1, min(limit, settings.max_search_results))
        return _dump_tickets(repository.recent(limit=capped, status=normalised or None))

    @mcp.resource(
        "tickets://summary/stats",
        name="Ticket Statistics",
        mime_type=JSON_MIME,
        tags=RESOURCE_TAGS,
        annotations=READ_ANNOTATIONS,
    )
    def ticket_statistics() -> str:
        """Aggregate ticket counts by status, priority and assigned developer."""
        return _dump(repository.statistics().model_dump())

    @mcp.resource(
        "tickets://meta/schema",
        name="Ticket Schema",
        mime_type=JSON_MIME,
        tags=RESOURCE_TAGS,
        annotations=READ_ANNOTATIONS,
    )
    def ticket_schema() -> str:
        """The ticket field list, legal status and priority values, and id format.

        Read this first to discover the exact vocabulary the server accepts.
        """
        return _dump(
            {
                "ticket_id_format": f"{settings.ticket_id_prefix}{'0' * settings.ticket_id_width}",
                "ticket_id_pattern": TICKET_ID_PATTERN,
                "statuses": list(TICKET_STATUSES),
                "priorities": list(TICKET_PRIORITIES),
                "defaults": {"status": DEFAULT_STATUS, "priority": DEFAULT_PRIORITY},
                "fields": {
                    name: field.description
                    for name, field in Ticket.model_fields.items()
                },
                "search": {
                    "text_match": "Case-insensitive partial match on title and description.",
                    "date_format": "YYYY-MM-DD or full ISO-8601; both range bounds are inclusive.",
                    "max_results": settings.max_search_results,
                },
            }
        )
