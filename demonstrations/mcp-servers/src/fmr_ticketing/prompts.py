"""MCP prompts - reusable, pre-filled workflows over the ticket store.

Prompts that need ticket data are plain synchronous functions: FastMCP runs sync
prompt functions in a threadpool, which keeps the blocking SQLite reads off the
event loop without any manual thread juggling.

Argument types stay simple (str / int) because MCP transmits prompt arguments as
strings and FastMCP coerces them back using these hints.
"""

import json
from datetime import datetime, timedelta, timezone

from fastmcp import FastMCP
from fastmcp.prompts import Message, PromptResult

from .constants import TICKET_PRIORITIES, TICKET_STATUSES
from .repository import TicketNotFoundError, repository

PROMPT_TAGS = {"tickets"}


def _ticket_brief(ticket_id: str) -> str:
    """Render a ticket as a readable block, or explain that it is missing."""
    try:
        ticket = repository.get_by_id(ticket_id)
    except TicketNotFoundError:
        return f"(No ticket found with id '{ticket_id}'. Ask the user to confirm the identifier.)"

    return "\n".join(
        [
            f"Ticket:        {ticket.ticket_id}",
            f"Title:         {ticket.title}",
            f"Status:        {ticket.status}",
            f"Priority:      {ticket.priority}",
            f"Registered by: {ticket.registered_by} on {ticket.registered_date}",
            f"Handled by:    {ticket.handled_by or '(unassigned)'}",
            f"Remarks:       {ticket.remarks or '(none)'}",
            "",
            "Description:",
            ticket.description,
        ]
    )


def register_prompts(mcp: FastMCP) -> None:
    """Attach every ticket prompt to the server."""

    @mcp.prompt(
        name="triage_ticket",
        title="Triage a ticket",
        tags=PROMPT_TAGS,
    )
    def triage_ticket(ticket_id: str) -> list[Message]:
        """Review one ticket and recommend a priority, an owner and next steps.

        Args:
            ticket_id: The ticket to triage, e.g. 'FMR-TKT-0000001'.
        """
        return [
            Message(
                "You are triaging a ticket in the FMR Developer Ticket Management system.\n\n"
                f"{_ticket_brief(ticket_id)}\n\n"
                "Please provide:\n"
                f"1. A recommended priority ({' / '.join(TICKET_PRIORITIES)}) with a one-line justification.\n"
                "2. Whether the current assignment is appropriate, and who should own it if not.\n"
                "3. The two or three concrete next steps a developer should take.\n"
                "4. Any missing information you would ask the reporter for.\n\n"
                "If you decide the priority or owner should change, call the update_ticket "
                "tool to apply it."
            ),
            Message(
                "Understood. I'll review the ticket and give you a priority recommendation, "
                "an ownership call, next steps, and any follow-up questions.",
                role="assistant",
            ),
        ]

    @mcp.prompt(
        name="draft_bug_report",
        title="Draft a bug report",
        tags=PROMPT_TAGS,
    )
    def draft_bug_report(component: str, symptom: str, environment: str = "dev") -> str:
        """Turn a rough bug observation into a well-formed ticket, then register it.

        Args:
            component: The affected component or service, e.g. 'auth-service'.
            symptom: What the reporter observed going wrong.
            environment: Where it was observed - dev, staging or production.
        """
        return (
            "Help me write a high-quality bug ticket from the following rough notes.\n\n"
            f"Component:   {component}\n"
            f"Environment: {environment}\n"
            f"Symptom:     {symptom}\n\n"
            "Produce:\n"
            "- A title under 80 characters that names the component and the failure.\n"
            "- A description covering expected behaviour, actual behaviour, reproduction "
            "steps, and environment details.\n"
            f"- A suggested priority from {', '.join(TICKET_PRIORITIES)}.\n\n"
            "Ask me for any detail you need that is missing. Once I confirm the wording, "
            "call the register_ticket tool with the final title, description and priority."
        )

    @mcp.prompt(
        name="daily_standup_summary",
        title="Daily standup summary",
        tags=PROMPT_TAGS,
    )
    def daily_standup_summary(developer: str, days: int = 1) -> PromptResult:
        """Summarise a developer's recent ticket activity as a standup update.

        Args:
            developer: Name of the developer to report on.
            days: How many days back to look. Defaults to 1 (since yesterday).
        """
        window = max(1, days)
        since = (datetime.now(timezone.utc) - timedelta(days=window)).date().isoformat()

        raised = repository.search(registered_by=developer, from_date=since, limit=50)
        assigned = repository.search(handled_by=developer, limit=50)
        open_assigned = [t for t in assigned.tickets if t.status != "CLOSED"]

        payload = {
            "developer": developer,
            "window_days": window,
            "raised_in_window": [t.model_dump() for t in raised.tickets],
            "currently_assigned_open": [t.model_dump() for t in open_assigned],
        }

        return PromptResult(
            messages=[
                Message(
                    f"Write a standup update for {developer} covering the last {window} day(s).\n\n"
                    "Here is their ticket activity as JSON:\n\n"
                    f"```json\n{json.dumps(payload, indent=2)}\n```\n\n"
                    "Structure the update as three short sections: what moved recently, "
                    "what is in flight now, and anything blocked or at risk. Reference "
                    "tickets by id. Keep it under 150 words."
                ),
            ],
            description=f"Standup summary for {developer} over the last {window} day(s)",
            meta={
                "developer": developer,
                "window_days": window,
                "raised_count": raised.total,
                "open_assigned_count": len(open_assigned),
            },
        )

    @mcp.prompt(
        name="ticket_closure_review",
        title="Review and close a ticket",
        tags=PROMPT_TAGS,
    )
    def ticket_closure_review(ticket_id: str, resolution: str) -> list[Message]:
        """Draft a closure note for a ticket and then close it.

        Args:
            ticket_id: The ticket to close, e.g. 'FMR-TKT-0000001'.
            resolution: A rough description of how the issue was resolved.
        """
        return [
            Message(
                "I am about to close a ticket in the FMR Developer Ticket Management system.\n\n"
                f"{_ticket_brief(ticket_id)}\n\n"
                f"Rough resolution notes: {resolution}\n\n"
                "Please:\n"
                "1. Confirm the resolution actually addresses the reported problem, and say "
                "so plainly if it does not.\n"
                "2. Rewrite the notes as a concise closure remark (two or three sentences) "
                "covering the root cause and the fix.\n"
                "3. Flag any follow-up work that deserves its own ticket.\n\n"
                "Then call the close_ticket tool with the polished remark. Note that closing "
                f"is only valid while the ticket is not already CLOSED "
                f"(valid states: {', '.join(TICKET_STATUSES)})."
            ),
            Message(
                "I'll verify the resolution, draft the closure remark, and note any "
                "follow-up work before closing the ticket.",
                role="assistant",
            ),
        ]
