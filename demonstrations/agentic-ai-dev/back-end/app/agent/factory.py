"""Builds the compiled agent graph and owns its lifetime.

One agent is constructed at startup and shared by every request. The pieces it
needs - Chroma, the MCP connection, the checkpointer - are expensive to build and
safe to share, so building them per request would be both slow and wasteful.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any

import aiosqlite
from langchain.agents import create_agent
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver

from app.agent.guardrails import HITL_GATED_TOOLS, build_middleware_stack
from app.agent.llm import build_chat_model
from app.agent.mcp import MCPConnection, connect_mcp, disconnect_mcp
from app.agent.state import APIAgentState
from app.agent.tools.ambient import AMBIENT_TOOLS
from app.agent.tools.rag import build_rag_tools, corpus_stats
from app.agent.tools.search import build_search_tool
from app.core.config import get_settings

log = logging.getLogger("fmr.agent")

SYSTEM_PROMPT_TEMPLATE = """\
You are the FMR Enterprise Assistant. You serve exactly five purposes and nothing else:

1. Mutual fund products - objectives, strategy, holdings, sector allocation, performance,
   expense ratios, risk profile, exit loads and taxation, answered from the indexed
   factsheet library.
2. Current weather, for the user's own location or a named place.
3. The user's current location.
4. The current date and time in any timezone.
5. FMR developer ticket management - registering, searching, updating and closing tickets.

Rules of engagement:

- For any fund question, search the document library first. Never answer from memory, and
  always name the specific funds your answer came from.
- Use `search_mf_documents` for topic and attribute questions; use
  `find_similar_mf_documents` when the user asks what is comparable to a fund they named.
- Use `web_search` only for information that genuinely falls outside the fund library, such
  as market news or regulatory changes. Do not use it for questions the library can answer.
- Present numbers exactly as retrieved. Do not extrapolate, rank, or compute figures that
  the documents do not state.
- Never promise or imply guaranteed returns. Frame all performance as historical.
- When the user asks to raise a ticket, gather a clear title, a useful description and the
  developer's name before calling `register_ticket`. Ticket registration requires human
  approval, so state plainly that you are submitting it for approval.
- If a tool fails, say so and explain what you could not determine. Do not fabricate a result.
{mcp_section}"""


@dataclass
class AgentBundle:
    """The compiled agent plus everything needed to describe and dispose of it."""

    agent: Any
    tools: list[Any] = field(default_factory=list)
    mcp: MCPConnection = field(default_factory=MCPConnection)
    checkpointer: Any = None
    _connection: Any = None

    @property
    def tool_names(self) -> list[str]:
        return [t.name for t in self.tools]

    def health(self) -> dict[str, Any]:
        return {
            "tools": len(self.tools),
            "tool_names": self.tool_names,
            "hitl_gated": list(HITL_GATED_TOOLS),
            "mcp": self.mcp.health(),
            "corpus": corpus_stats(),
        }


_bundle: AgentBundle | None = None


def get_agent_bundle() -> AgentBundle:
    """Accessor for request handlers. Raises if startup never completed."""
    if _bundle is None:
        msg = "Agent has not been initialised."
        raise RuntimeError(msg)
    return _bundle


def is_ready() -> bool:
    return _bundle is not None


async def build_agent() -> AgentBundle:
    """Construct the agent. Called once, from the application lifespan."""
    global _bundle

    settings = get_settings()

    # --- tools -------------------------------------------------------------
    tools: list[Any] = [*AMBIENT_TOOLS, *build_rag_tools()]

    if (search_tool := build_search_tool()) is not None:
        tools.append(search_tool)

    mcp = await connect_mcp()
    tools.extend(mcp.tools)

    # --- prompt ------------------------------------------------------------
    mcp_section = (
        f"\nThe ticket management server describes itself as follows:\n\n{mcp.instructions}\n"
        if mcp.is_connected and mcp.instructions
        else (
            "\nTicket management is currently UNAVAILABLE. If the user asks about tickets, "
            "say the ticketing service cannot be reached right now and do not invent ticket "
            "identifiers or statuses.\n"
        )
    )
    system_prompt = SYSTEM_PROMPT_TEMPLATE.format(mcp_section=mcp_section)

    # --- persistence -------------------------------------------------------
    settings.checkpoint_db.parent.mkdir(parents=True, exist_ok=True)
    connection = await aiosqlite.connect(str(settings.checkpoint_db))
    checkpointer = AsyncSqliteSaver(connection)

    # --- assemble ----------------------------------------------------------
    agent = create_agent(
        model=build_chat_model(),
        tools=tools,
        system_prompt=system_prompt,
        middleware=build_middleware_stack(),
        state_schema=APIAgentState,
        checkpointer=checkpointer,
        name="fmr-enterprise-agent",
    )

    _bundle = AgentBundle(
        agent=agent, tools=tools, mcp=mcp, checkpointer=checkpointer, _connection=connection
    )
    log.info(
        "agent ready: %d tools (%s), mcp=%s",
        len(tools), ", ".join(_bundle.tool_names), mcp.status,
    )
    return _bundle


async def shutdown_agent() -> None:
    """Release the checkpointer connection and the MCP client."""
    global _bundle
    if _bundle is None:
        return

    if _bundle._connection is not None:
        try:
            await _bundle._connection.close()
            log.info("checkpointer connection closed")
        except Exception as exc:  # noqa: BLE001
            log.warning("error closing checkpointer: %s", exc)

    await disconnect_mcp()
    _bundle = None
