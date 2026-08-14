"""Server entrypoint and graceful shutdown.

uvicorn already traps SIGINT and SIGTERM and stops accepting new connections
while it drains the in-flight ones. What it does not do is say anything about it,
so a Ctrl+C looks like a hang. The handler installed here logs the signal, sets a
flag the rest of the app can read, and then hands control back to uvicorn's own
handler rather than replacing it.
"""

from __future__ import annotations

import logging
import signal
import sys
import threading
from types import FrameType

import uvicorn

from app.bootstrap.application import create_app
from app.bootstrap.logging import console, setup_logging
from app.core.config import get_settings

log = logging.getLogger("fmr.api")

shutting_down = threading.Event()

SIGNAL_NAMES = {signal.SIGINT: "SIGINT (Ctrl+C)", signal.SIGTERM: "SIGTERM"}


def _install_signal_handlers() -> None:
    """Log incoming termination signals, then defer to uvicorn's handler."""
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            previous = signal.getsignal(sig)
        except (ValueError, OSError):
            continue

        def handler(
            signum: int, frame: FrameType | None, _previous=previous, _sig=sig
        ) -> None:
            name = SIGNAL_NAMES.get(_sig, str(_sig))
            if shutting_down.is_set():
                console.print(
                    f"\n[bold red]{name} received again - forcing exit.[/bold red]"
                )
                sys.exit(1)
            shutting_down.set()
            console.print(
                f"\n[bold yellow]{name} received. "
                "Draining in-flight requests...[/bold yellow]"
            )
            if callable(_previous):
                _previous(signum, frame)

        try:
            signal.signal(sig, handler)
        except (ValueError, OSError):
            # Not on the main thread, or unsupported on this platform.
            log.debug("could not install handler for %s", sig)


def build_server() -> uvicorn.Server:
    settings = get_settings()
    config = uvicorn.Config(
        app=create_app(),
        host=settings.host,
        port=settings.port,
        log_config=None,      # our rich handler owns the console
        access_log=False,     # covered by the request-timing middleware and metrics
        timeout_graceful_shutdown=20,
        server_header=False,
    )
    return uvicorn.Server(config)


def run() -> None:
    """Configure logging, install signal handlers, and serve."""
    settings = get_settings()
    setup_logging(level=settings.log_level, rich_output=settings.log_rich)
    _install_signal_handlers()

    server = build_server()
    try:
        server.run()
    except KeyboardInterrupt:  # pragma: no cover - belt and braces
        log.info("interrupted")
