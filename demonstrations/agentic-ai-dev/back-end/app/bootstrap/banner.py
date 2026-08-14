"""The startup banner.

Printed once the agent is built, so the numbers it shows are real rather than
intended: the actual tool count, the actual MCP status, the actual corpus size.
"""

from __future__ import annotations

from typing import Any

from rich.align import Align
from rich.panel import Panel
from rich.table import Table
from rich.text import Text

from app.bootstrap.logging import console
from app.core.config import Settings

ASCII_TITLE = r"""
 ___ __  __ ___     _                    _     _   ___ ___
| __|  \/  | _ \   /_\  __ _ ___ _ _  __| |_  /_\ | _ \_ _|
| _|| |\/| |   /  / _ \/ _` / -_) ' \/ _|  _|/ _ \|  _/| |
|_| |_|  |_|_|_\ /_/ \_\__, \___|_||_\__|\__/_/ \_\_| |___|
                       |___/
"""

ENV_STYLE = {
    "development": "bold yellow",
    "staging": "bold magenta",
    "production": "bold red",
}


def _status_text(status: str) -> Text:
    palette = {
        "ready": ("green", "ready"),
        "connected": ("green", "connected"),
        "ok": ("green", "ok"),
        "unavailable": ("yellow", "unavailable"),
        "degraded": ("yellow", "degraded"),
        "error": ("red", "error"),
    }
    style, label = palette.get(status, ("white", status))
    return Text(label, style=style)


def print_banner(settings: Settings, agent_health: dict[str, Any]) -> None:
    """Render the startup panel."""
    console.print(Text(ASCII_TITLE, style="bold cyan"))

    table = Table.grid(padding=(0, 2))
    table.add_column(justify="right", style="bold white", no_wrap=True)
    table.add_column(style="green")

    def row(key: str, value: Any, style: str = "green") -> None:
        table.add_row(key, Text(str(value), style=style))

    row("Service", settings.service_name, "bold cyan")
    row("Description", settings.service_description, "white")
    row("Version", settings.service_version)
    table.add_row(
        "Environment",
        Text(settings.app_env.upper(), style=ENV_STYLE.get(settings.app_env, "white")),
    )
    row("Listening on", f"http://{settings.host}:{settings.port}", "bold green")

    table.add_row("", "")
    row("Swagger UI", f"http://localhost:{settings.port}/docs", "cyan")
    row("ReDoc", f"http://localhost:{settings.port}/redoc", "cyan")
    row("OpenAPI", f"http://localhost:{settings.port}/openapi.json", "cyan")
    row("Health", f"http://localhost:{settings.port}/health", "cyan")

    table.add_row("", "")
    row("Reasoning model", settings.openai_model)
    row("Guardrail model", settings.openai_guardrail_model)
    row("Embeddings", settings.openai_embedding_model)

    corpus = agent_health.get("corpus", {})
    mcp = agent_health.get("mcp", {})

    table.add_row("", "")
    table.add_row("Tools", Text(f"{agent_health.get('tools', 0)} bound", style="green"))
    table.add_row(
        "Approval gated",
        Text(", ".join(agent_health.get("hitl_gated", [])) or "none", style="bold yellow"),
    )
    table.add_row(
        "Document corpus",
        Text(
            f"{corpus.get('chunks', 0)} chunks / {corpus.get('funds', 0)} funds",
            style="green" if corpus.get("status") == "ready" else "yellow",
        ),
    )

    mcp_line = Text.assemble(
        _status_text(mcp.get("status", "unknown")),
        Text(f"  {mcp.get('url', '')}", style="dim"),
    )
    table.add_row("MCP ticketing", mcp_line)

    table.add_row("", "")
    table.add_row(
        "Authentication",
        Text("JWT required on all endpoints except /health and docs", style="green"),
    )
    table.add_row(
        "Rate limiting",
        Text(
            f"enabled ({settings.rate_limit} per IP)" if settings.rate_limit_enabled
            else "disabled",
            style="green" if settings.rate_limit_enabled else "dim",
        ),
    )
    table.add_row(
        "Telemetry",
        Text(
            f"OTLP -> {settings.otel_exporter_otlp_endpoint}" if settings.otel_enabled
            else "console only",
            style="green" if settings.otel_enabled else "dim",
        ),
    )

    console.print(
        Panel(
            Align.left(table),
            title="[banner.title]FMR Enterprise Agent API[/banner.title]",
            border_style="cyan",
            padding=(1, 2),
        )
    )

    if mcp.get("status") != "connected":
        console.print(
            Panel(
                Text(
                    "Ticket management is UNAVAILABLE.\n"
                    f"Could not reach {mcp.get('url', 'the MCP server')}.\n"
                    "Fund research, weather, location and time still work.",
                    style="yellow",
                ),
                title="[banner.warn]Degraded[/banner.warn]",
                border_style="yellow",
                padding=(0, 2),
            )
        )

    console.print(
        Text("  Press CTRL+C to shut down gracefully.\n", style="dim italic")
    )


def print_shutdown(settings: Settings) -> None:
    console.print()
    console.print(
        Panel(
            Text(f"{settings.service_name} stopped cleanly.", style="bold green"),
            border_style="green",
            padding=(0, 2),
        )
    )
