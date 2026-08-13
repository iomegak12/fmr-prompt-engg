"""MCP tools - the actions an LLM can invoke against the ticket store.

Each tool carries a Google-style docstring with an ``Args:`` block; FastMCP parses
it into per-parameter descriptions in the published JSON Schema, which is the single
biggest lever on how accurately a model calls these tools.

Note: this module deliberately avoids ``from __future__ import annotations``.
Tools are defined inside ``register_tools`` and FastMCP resolves their annotations
at registration time; keeping annotations as real objects avoids any string
resolution surprises.
"""

import logging
from typing import Annotated

from fastmcp import FastMCP
from fastmcp.exceptions import ToolError
from mcp.types import ToolAnnotations
from pydantic import Field

from .config import get_settings
from .constants import CLOSED_STATUS, TicketPriority, TicketStatus
from .models import SearchResult, Ticket, TicketCreate, TicketStatistics, TicketUpdate
from .repository import (
    TicketAlreadyClosedError,
    TicketNotFoundError,
    repository,
)

logger = logging.getLogger(__name__)

READ_TAGS = {"tickets", "read"}
WRITE_TAGS = {"tickets", "write"}


def register_tools(mcp: FastMCP) -> None:
    """Attach every ticket tool to the server."""
    settings = get_settings()

    # -- create ------------------------------------------------------------

    @mcp.tool(
        name="register_ticket",
        tags=WRITE_TAGS,
        annotations=ToolAnnotations(
            title="Register Ticket",
            readOnlyHint=False,
            destructiveHint=False,
            idempotentHint=False,
            openWorldHint=False,
        ),
    )
    def register_ticket(
        title: Annotated[str, Field(min_length=3, max_length=200)],
        description: Annotated[str, Field(min_length=3)],
        registered_by: Annotated[str, Field(min_length=1, max_length=100)],
        priority: TicketPriority = "MEDIUM",
        handled_by: str | None = None,
        remarks: str | None = None,
    ) -> Ticket:
        """Register a new developer ticket and return it with its generated id.

        The ticket id is allocated by the server in the form FMR-TKT-0000001 and
        cannot be supplied by the caller. New tickets always start with status OPEN.

        Args:
            title: Short one-line summary of the issue.
            description: Full details, including reproduction steps or acceptance criteria.
            registered_by: Name of the developer raising the ticket.
            priority: Urgency of the ticket. Defaults to MEDIUM.
            handled_by: Developer to assign the ticket to. Leave empty to keep it unassigned.
            remarks: Optional initial notes.
        """
        try:
            payload = TicketCreate(
                title=title,
                description=description,
                registered_by=registered_by,
                priority=priority,
                handled_by=handled_by,
                remarks=remarks,
            )
        except ValueError as exc:
            raise ToolError(f"Invalid ticket details: {exc}") from exc

        ticket = repository.create(payload)
        logger.info("Registered %s by %s", ticket.ticket_id, ticket.registered_by)
        return ticket

    # -- read --------------------------------------------------------------

    @mcp.tool(
        name="get_ticket",
        tags=READ_TAGS,
        annotations=ToolAnnotations(
            title="Get Ticket By Id",
            readOnlyHint=True,
            idempotentHint=True,
            openWorldHint=False,
        ),
    )
    def get_ticket(ticket_id: str) -> Ticket:
        """Retrieve a single ticket by its identifier.

        Args:
            ticket_id: The ticket identifier, e.g. 'FMR-TKT-0000001'.
        """
        try:
            return repository.get_by_id(ticket_id)
        except TicketNotFoundError as exc:
            raise ToolError(f"No ticket found with id '{ticket_id}'.") from exc

    @mcp.tool(
        name="search_tickets",
        tags=READ_TAGS,
        annotations=ToolAnnotations(
            title="Search Tickets",
            readOnlyHint=True,
            idempotentHint=True,
            openWorldHint=False,
        ),
    )
    def search_tickets(
        query: str | None = None,
        registered_by: str | None = None,
        handled_by: str | None = None,
        status: TicketStatus | None = None,
        priority: TicketPriority | None = None,
        from_date: str | None = None,
        to_date: str | None = None,
        limit: Annotated[int, Field(ge=1, le=500)] = 20,
        offset: Annotated[int, Field(ge=0)] = 0,
    ) -> SearchResult:
        """Search tickets by developer, status, priority, date range and free text.

        All supplied filters are combined with AND. Omit a filter to ignore it.
        Results are ordered newest first.

        Args:
            query: Case-insensitive partial text matched against both title and description.
            registered_by: Exact developer name (case-insensitive) who raised the ticket.
            handled_by: Exact developer name (case-insensitive) currently assigned the ticket.
            status: Restrict to one lifecycle state.
            priority: Restrict to one urgency level.
            from_date: Inclusive start of the registration date range, as 'YYYY-MM-DD' or ISO-8601.
            to_date: Inclusive end of the registration date range, as 'YYYY-MM-DD' or ISO-8601.
            limit: Maximum tickets to return. Values above the server maximum are reduced to it.
            offset: Number of matching tickets to skip, for paging through large result sets.
        """
        effective_limit = min(limit, settings.max_search_results)
        try:
            return repository.search(
                query=query,
                registered_by=registered_by,
                handled_by=handled_by,
                status=status,
                priority=priority,
                from_date=from_date,
                to_date=to_date,
                limit=effective_limit,
                offset=offset,
            )
        except ValueError as exc:
            raise ToolError(
                f"Invalid date filter: {exc}. Use 'YYYY-MM-DD' or a full ISO-8601 timestamp."
            ) from exc

    @mcp.tool(
        name="get_ticket_statistics",
        tags=READ_TAGS,
        annotations=ToolAnnotations(
            title="Ticket Statistics",
            readOnlyHint=True,
            idempotentHint=True,
            openWorldHint=False,
        ),
    )
    def get_ticket_statistics() -> TicketStatistics:
        """Summarise the whole ticket store: counts by status, priority and assignee.

        Useful for standup summaries, backlog reviews and workload balancing.
        """
        return repository.statistics()

    # -- update / close ----------------------------------------------------

    @mcp.tool(
        name="update_ticket",
        tags=WRITE_TAGS,
        annotations=ToolAnnotations(
            title="Update Ticket",
            readOnlyHint=False,
            destructiveHint=False,
            idempotentHint=False,
            openWorldHint=False,
        ),
    )
    def update_ticket(
        ticket_id: str,
        title: str | None = None,
        description: str | None = None,
        priority: TicketPriority | None = None,
        status: TicketStatus | None = None,
        handled_by: str | None = None,
        remarks: str | None = None,
    ) -> Ticket:
        """Update one or more fields of an existing ticket and return the new state.

        Only the fields you supply are changed; omitted fields keep their current
        values. To close a ticket prefer the dedicated close_ticket tool, which
        records who closed it and why.

        Args:
            ticket_id: The ticket identifier, e.g. 'FMR-TKT-0000001'.
            title: New one-line summary.
            description: Replacement description.
            priority: New urgency level.
            status: New lifecycle state. Set to OPEN to reopen a closed ticket.
            handled_by: Developer to assign or reassign the ticket to.
            remarks: Replacement remarks text.
        """
        try:
            existing = repository.get_by_id(ticket_id)
        except TicketNotFoundError as exc:
            raise ToolError(f"No ticket found with id '{ticket_id}'.") from exc

        if existing.status == CLOSED_STATUS and status is None:
            raise ToolError(
                f"Ticket '{ticket_id}' is CLOSED and cannot be edited. "
                "Reopen it first by calling update_ticket with status='OPEN'."
            )

        try:
            payload = TicketUpdate(
                title=title,
                description=description,
                priority=priority,
                status=status,
                handled_by=handled_by,
                remarks=remarks,
            )
            ticket = repository.update(ticket_id, payload)
        except TicketNotFoundError as exc:
            raise ToolError(f"No ticket found with id '{ticket_id}'.") from exc
        except ValueError as exc:
            raise ToolError(str(exc)) from exc

        logger.info("Updated %s", ticket.ticket_id)
        return ticket

    @mcp.tool(
        name="close_ticket",
        tags=WRITE_TAGS,
        annotations=ToolAnnotations(
            title="Close Ticket",
            readOnlyHint=False,
            destructiveHint=True,
            idempotentHint=False,
            openWorldHint=False,
        ),
    )
    def close_ticket(
        ticket_id: str,
        closed_by: Annotated[str, Field(min_length=1, max_length=100)],
        remarks: Annotated[str, Field(min_length=3)],
    ) -> Ticket:
        """Close a ticket, recording who closed it and the resolution.

        The closure note is timestamped and appended to the ticket's existing
        remarks rather than replacing them. Closing an already-closed ticket is
        an error.

        Args:
            ticket_id: The ticket identifier, e.g. 'FMR-TKT-0000001'.
            closed_by: Name of the developer closing the ticket.
            remarks: Resolution summary explaining how the issue was resolved.
        """
        try:
            ticket = repository.close(ticket_id, closed_by, remarks)
        except TicketNotFoundError as exc:
            raise ToolError(f"No ticket found with id '{ticket_id}'.") from exc
        except TicketAlreadyClosedError as exc:
            raise ToolError(f"Ticket '{ticket_id}' is already closed.") from exc

        logger.info("Closed %s by %s", ticket.ticket_id, closed_by)
        return ticket
