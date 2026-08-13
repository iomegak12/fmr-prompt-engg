"""Domain vocabulary for the ticketing system.

These are declared as ``Literal`` aliases rather than ``Enum`` classes on purpose:
FastMCP inlines ``Literal`` members straight into the generated JSON Schema, so an
LLM client sees the exact set of legal values and cannot invent a status.
"""

from __future__ import annotations

from typing import Final, Literal, get_args

TicketStatus = Literal["OPEN", "IN_PROGRESS", "CLOSED"]
"""Lifecycle states a ticket can occupy."""

TicketPriority = Literal["LOW", "MEDIUM", "HIGH"]
"""Urgency levels a ticket can carry."""

TICKET_STATUSES: Final[tuple[str, ...]] = get_args(TicketStatus)
TICKET_PRIORITIES: Final[tuple[str, ...]] = get_args(TicketPriority)

DEFAULT_STATUS: Final[str] = "OPEN"
DEFAULT_PRIORITY: Final[str] = "MEDIUM"

CLOSED_STATUS: Final[str] = "CLOSED"

TICKET_ID_PATTERN: Final[str] = r"^FMR-TKT-\d{7}$"
"""Shape of a ticket identifier, e.g. ``FMR-TKT-0000001``."""
