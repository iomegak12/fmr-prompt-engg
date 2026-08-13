"""Plain HTTP routes served alongside the MCP endpoint.

Only meaningful under the HTTP transport - a health probe is what load balancers
and container orchestrators expect, and MCP itself offers no equivalent.
"""

from fastmcp import FastMCP
from starlette.requests import Request
from starlette.responses import JSONResponse

from .config import get_settings
from .repository import repository


def register_routes(mcp: FastMCP) -> None:
    """Attach custom HTTP routes to the server."""
    settings = get_settings()

    @mcp.custom_route("/health", methods=["GET"])
    async def health(request: Request) -> JSONResponse:
        """Liveness probe reporting server identity and ticket count."""
        try:
            ticket_count = repository.count()
        except Exception as exc:  # database not reachable
            return JSONResponse(
                {"status": "degraded", "server": settings.server_name, "error": str(exc)},
                status_code=503,
            )

        return JSONResponse(
            {
                "status": "ok",
                "server": settings.server_name,
                "version": settings.server_version,
                "mcp_endpoint": settings.mcp_path,
                "tickets": ticket_count,
            }
        )
