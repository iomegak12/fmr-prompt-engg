"""Console logging.

Two modes, chosen by ``LOG_RICH``: colourised human-readable output via rich for
local work, or single-line JSON for log shippers. Both inject the active
OpenTelemetry ``trace_id`` and ``span_id``, so any log line can be pivoted
straight to its trace in Jaeger.
"""

from __future__ import annotations

import json
import logging
from typing import Any

from opentelemetry import trace
from rich.console import Console
from rich.logging import RichHandler
from rich.theme import Theme

CONSOLE_THEME = Theme(
    {
        "logging.level.debug": "dim cyan",
        "logging.level.info": "bold green",
        "logging.level.warning": "bold yellow",
        "logging.level.error": "bold red",
        "logging.level.critical": "bold white on red",
        "banner.title": "bold cyan",
        "banner.key": "bold white",
        "banner.value": "green",
        "banner.warn": "bold yellow",
        "banner.bad": "bold red",
    }
)

console = Console(theme=CONSOLE_THEME)

# Loggers this service owns. Third-party noise is turned down separately.
APP_LOGGERS = ("fmr", "fmr.api", "fmr.agent", "uvicorn", "uvicorn.error", "uvicorn.access")

NOISY_LOGGERS = {
    "httpx": logging.WARNING,
    "httpcore": logging.WARNING,
    "openai": logging.WARNING,
    "chromadb": logging.WARNING,
    "urllib3": logging.WARNING,
    "opentelemetry.sdk.metrics._internal": logging.ERROR,
    "opentelemetry.exporter.otlp.proto.http": logging.ERROR,
    "mcp": logging.WARNING,
    "sqlalchemy.engine": logging.WARNING,
}


class TraceContextFilter(logging.Filter):
    """Stamp every record with the currently active trace and span id."""

    def filter(self, record: logging.LogRecord) -> bool:
        ctx = trace.get_current_span().get_span_context()
        record.trace_id = format(ctx.trace_id, "032x") if ctx.is_valid else "-"
        record.span_id = format(ctx.span_id, "016x") if ctx.is_valid else "-"
        return True


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "ts": self.formatTime(record, "%Y-%m-%dT%H:%M:%S"),
            "level": record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
            "trace_id": getattr(record, "trace_id", "-"),
            "span_id": getattr(record, "span_id", "-"),
        }
        if record.exc_info:
            payload["exc"] = self.formatException(record.exc_info)
        return json.dumps(payload)


def setup_logging(*, level: str = "INFO", rich_output: bool = True) -> None:
    """Install the root handler. Idempotent - existing handlers are replaced."""
    root = logging.getLogger()
    root.setLevel(level.upper())
    for existing in list(root.handlers):
        root.removeHandler(existing)

    handler: logging.Handler
    if rich_output:
        handler = RichHandler(
            console=console,
            rich_tracebacks=True,
            tracebacks_suppress=["uvicorn", "starlette", "fastapi", "anyio"],
            show_path=False,
            markup=False,
            log_time_format="[%H:%M:%S]",
        )
        handler.setFormatter(logging.Formatter("%(name)-12s %(message)s"))
    else:
        handler = logging.StreamHandler()
        handler.setFormatter(JsonFormatter())

    handler.addFilter(TraceContextFilter())
    root.addHandler(handler)

    for name in APP_LOGGERS:
        logger = logging.getLogger(name)
        logger.setLevel(level.upper())
        logger.handlers.clear()
        logger.propagate = True

    for name, noisy_level in NOISY_LOGGERS.items():
        logging.getLogger(name).setLevel(noisy_level)

    # uvicorn.access is verbose and duplicates what the metrics already record.
    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
