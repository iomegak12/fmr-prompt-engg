"""Pydantic models describing tickets and tool payloads.

The ``description=`` on each field is not documentation for humans only - FastMCP
copies it into the JSON Schema it publishes to MCP clients, so these strings are
what the calling LLM actually reads.
"""

from __future__ import annotations

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

from .constants import TicketPriority, TicketStatus


class Ticket(BaseModel):
    """A single developer ticket."""

    model_config = ConfigDict(extra="forbid")

    ticket_id: str = Field(description="Unique ticket identifier, e.g. 'FMR-TKT-0000001'.")
    registered_date: str = Field(description="ISO-8601 UTC timestamp of when the ticket was raised.")
    registered_by: str = Field(description="Name of the developer who raised the ticket.")
    title: str = Field(description="Short one-line summary of the issue.")
    description: str = Field(description="Full description of the issue, including reproduction steps.")
    priority: TicketPriority = Field(description="Urgency of the ticket.")
    status: TicketStatus = Field(description="Current lifecycle state of the ticket.")
    handled_by: str | None = Field(
        default=None,
        description="Name of the developer currently assigned to the ticket, or null if unassigned.",
    )
    remarks: str | None = Field(
        default=None,
        description="Running notes, progress updates and closure commentary.",
    )
    updated_date: str | None = Field(
        default=None,
        description="ISO-8601 UTC timestamp of the most recent update, or null if never updated.",
    )
    closed_date: str | None = Field(
        default=None,
        description="ISO-8601 UTC timestamp of closure, or null if the ticket is still open.",
    )


class TicketCreate(BaseModel):
    """Fields accepted when registering a new ticket."""

    model_config = ConfigDict(extra="forbid")

    title: Annotated[str, Field(min_length=3, max_length=200)]
    description: Annotated[str, Field(min_length=3)]
    registered_by: Annotated[str, Field(min_length=1, max_length=100)]
    priority: TicketPriority = "MEDIUM"
    handled_by: str | None = None
    remarks: str | None = None


class TicketUpdate(BaseModel):
    """Partial update payload. Every field is optional; ``None`` means 'leave unchanged'."""

    model_config = ConfigDict(extra="forbid")

    title: str | None = None
    description: str | None = None
    priority: TicketPriority | None = None
    status: TicketStatus | None = None
    handled_by: str | None = None
    remarks: str | None = None

    def changes(self) -> dict[str, object]:
        """Return only the fields that were explicitly provided."""
        return {key: value for key, value in self.model_dump().items() if value is not None}


class SearchResult(BaseModel):
    """Paginated result of a ticket search."""

    model_config = ConfigDict(extra="forbid")

    total: int = Field(description="Total number of tickets matching the filters, ignoring pagination.")
    returned: int = Field(description="Number of tickets included in this response.")
    offset: int = Field(description="Zero-based index of the first returned ticket within the full result set.")
    tickets: list[Ticket] = Field(description="The matching tickets, newest first.")


class TicketStatistics(BaseModel):
    """Aggregate counts across the whole ticket store."""

    model_config = ConfigDict(extra="forbid")

    total: int = Field(description="Total number of tickets in the system.")
    by_status: dict[str, int] = Field(description="Ticket count keyed by status. Includes statuses with zero tickets.")
    by_priority: dict[str, int] = Field(description="Ticket count keyed by priority. Includes priorities with zero tickets.")
    by_developer: dict[str, int] = Field(description="Count of currently assigned tickets keyed by developer name.")
    unassigned: int = Field(description="Number of tickets with no developer assigned.")
    open_tickets: int = Field(description="Number of tickets not yet closed (status OPEN or IN_PROGRESS).")
