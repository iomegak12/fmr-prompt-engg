"""Entrypoint for the FMR Developer Ticket Management MCP server.

``mcp`` is exposed at module level so the FastMCP CLI can discover it:

    uv run fastmcp inspect main.py
    uv run fastmcp run main.py
"""

from fmr_ticketing.server import create_server, run

mcp = create_server()

if __name__ == "__main__":
    run(mcp)
