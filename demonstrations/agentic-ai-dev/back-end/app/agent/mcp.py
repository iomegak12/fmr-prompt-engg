"""Connection to the FMR Developer Ticket Management MCP server.

The API must start whether or not the ticketing server is reachable. If the
connection fails, :func:`connect_mcp` logs loudly, returns no tools, and the
service comes up with local tools only - ``/health`` then reports the degradation
rather than the process refusing to boot.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from typing import Any

from app.core.config import get_settings

log = logging.getLogger("fmr.agent")


@dataclass
class MCPConnection:
    """Result of a connection attempt, whether or not it succeeded."""

    status: str = "unavailable"  # "connected" | "unavailable"
    server_name: str = ""
    instructions: str = ""
    tools: list[Any] = field(default_factory=list)
    error: str | None = None
    url: str = ""

    @property
    def is_connected(self) -> bool:
        return self.status == "connected"

    def health(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "status": self.status,
            "url": self.url,
            "tools": len(self.tools),
        }
        if self.server_name:
            payload["server"] = self.server_name
        if self.error:
            payload["error"] = self.error
        return payload


_client: Any | None = None


async def connect_mcp() -> MCPConnection:
    """Load the ticketing tools. Never raises - degradation is a valid outcome."""
    global _client

    settings = get_settings()
    result = MCPConnection(url=settings.fmr_mcp_url)

    try:
        from langchain_mcp_adapters.client import MultiServerMCPClient

        _client = MultiServerMCPClient(
            {"fmr": {"transport": "streamable_http", "url": settings.fmr_mcp_url}}
        )

        async with asyncio.timeout(settings.mcp_connect_timeout):
            result.tools = await _client.get_tools()
            # Ask the server how it wants to be used, rather than duplicating its
            # rules in our prompt where they would drift.
            async with _client.session("fmr") as session:
                init = await session.initialize()
                result.instructions = (init.instructions or "").strip()
                result.server_name = init.serverInfo.name

        result.status = "connected"
        log.info(
            "MCP connected: %s (%d tools) at %s",
            result.server_name, len(result.tools), settings.fmr_mcp_url,
        )
    except Exception as exc:  # noqa: BLE001 - any failure means "run degraded"
        result.status = "unavailable"
        result.error = f"{type(exc).__name__}: {exc}"
        result.tools = []
        log.warning(
            "MCP server unreachable at %s (%s). Starting WITHOUT ticket management tools.",
            settings.fmr_mcp_url, result.error,
        )

    return result


async def disconnect_mcp() -> None:
    """Release the client on shutdown."""
    global _client
    if _client is None:
        return
    try:
        close = getattr(_client, "aclose", None) or getattr(_client, "close", None)
        if close is not None:
            maybe = close()
            if asyncio.iscoroutine(maybe):
                await maybe
    except Exception as exc:  # noqa: BLE001
        log.warning("error closing MCP client: %s", exc)
    finally:
        _client = None
        log.info("MCP client released")
