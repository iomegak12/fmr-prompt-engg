"""Colourful startup banner.

Rendered once, synchronously, just before the transport starts. Component counts
are read from the server's local provider, which is async, so we drive it with
``asyncio.run`` - safe here because no event loop is running yet.
"""

from __future__ import annotations

import asyncio

from fastmcp import FastMCP
from rich.align import Align
from rich.console import Console, Group
from rich.panel import Panel
from rich.table import Table
from rich.text import Text

from .config import PROJECT_ROOT, Settings

WORDMARK = r"""
 ______ __  __ ____
|  ____|  \/  |  _ \    Developer
| |__  | \  / | |_) |   Ticket
|  __| | |\/| |  _ <    Management
| |    | |  | | | \ \
|_|    |_|  |_|_|  \_\
"""


def _short_path(path) -> str:
    """Show the database path relative to the project root when possible.

    Absolute Windows paths are long enough to wrap mid-word inside the panel.
    """
    try:
        return str(path.relative_to(PROJECT_ROOT))
    except ValueError:
        return str(path)


def _component_counts(mcp: FastMCP) -> dict[str, int]:
    """Count registered tools, resources, templates and prompts."""
    provider = mcp.local_provider

    async def gather() -> dict[str, int]:
        return {
            "Tools": len(await provider.list_tools()),
            "Resources": len(await provider.list_resources()),
            "Resource templates": len(await provider.list_resource_templates()),
            "Prompts": len(await provider.list_prompts()),
        }

    try:
        return asyncio.run(gather())
    except Exception:  # never let cosmetics block startup
        return {}


def print_banner(settings: Settings, mcp: FastMCP, ticket_count: int | None = None) -> None:
    """Print the startup panel to stdout."""
    console = Console()

    table = Table.grid(padding=(0, 2))
    table.add_column(style="bright_black", justify="right")
    table.add_column(style="bold white")

    table.add_row("Server", f"{settings.server_name}  [green]v{settings.server_version}[/green]")
    table.add_row("Transport", "[cyan]Streamable HTTP[/cyan]")
    table.add_row("MCP endpoint", f"[bold cyan]{settings.mcp_url}[/bold cyan]")
    table.add_row("Health check", f"[cyan]{settings.health_url}[/cyan]")
    table.add_row("Database", f"[yellow]{_short_path(settings.database_path)}[/yellow]")
    if ticket_count is not None:
        table.add_row("Tickets stored", f"[magenta]{ticket_count}[/magenta]")

    counts = _component_counts(mcp)
    if counts:
        table.add_row("", "")
        for label, value in counts.items():
            table.add_row(label, f"[green]{value}[/green]")

    body = Group(
        Align.center(Text(WORDMARK.strip("\n"), style="bold cyan")),
        Text(""),
        table,
    )

    console.print(
        Panel(
            body,
            title="[bold white]FMR Developer Ticket Management[/bold white]",
            subtitle="[bright_black]FastMCP v3 · press Ctrl+C to stop[/bright_black]",
            border_style="cyan",
            padding=(1, 3),
        )
    )
