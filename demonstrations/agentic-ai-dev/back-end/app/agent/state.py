"""Agent state extended with what the API has to report.

The notebook's guardrail hook returned ``None`` on a pass, which is fine when a
human is reading the log. The API must *report* the verdict on every turn, so
the hook writes it into state and the runner reads it back off the final
snapshot. That requires a state schema of our own.
"""

from __future__ import annotations

from typing import Any

from langchain.agents import AgentState
from typing_extensions import NotRequired


class APIAgentState(AgentState):
    """``AgentState`` plus the safety verdict for the current turn."""

    guardrail: NotRequired[dict[str, Any]]
