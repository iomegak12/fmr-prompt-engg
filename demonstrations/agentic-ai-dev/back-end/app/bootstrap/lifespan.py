"""Startup and shutdown sequencing.

Startup order matters: telemetry first so everything after it is traced, then the
database, then the agent (which needs Chroma and MCP), then the banner - printed
last so it reports what actually happened rather than what was intended.

Shutdown runs in reverse, and every step is individually guarded: one failing
teardown must not prevent the rest from running.
"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.agent.factory import build_agent, shutdown_agent
from app.agent.telemetry import setup_telemetry, shutdown_telemetry
from app.bootstrap.banner import print_banner, print_shutdown
from app.core.config import get_settings
from app.db.base import dispose_database, init_database
from app.db.seed import seed_demo_users

log = logging.getLogger("fmr.api")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()

    log.info("starting %s v%s (%s)", settings.service_name, settings.service_version, settings.app_env)

    setup_telemetry()

    await init_database()
    await seed_demo_users()

    try:
        bundle = await build_agent()
        agent_health = bundle.health()
    except Exception as exc:  # noqa: BLE001
        # The agent failing is serious, but the service should still answer
        # /health so an operator can see *why* rather than reading a crash log.
        log.exception("agent construction failed - starting in a degraded state: %s", exc)
        agent_health = {
            "tools": 0, "hitl_gated": [],
            "corpus": {"status": "error"},
            "mcp": {"status": "unknown", "url": settings.fmr_mcp_url},
        }

    print_banner(settings, agent_health)

    try:
        yield
    finally:
        log.info("shutting down...")
        for step, action in (
            ("agent", shutdown_agent),
            ("database", dispose_database),
        ):
            try:
                await action()
            except Exception as exc:  # noqa: BLE001
                log.warning("error during %s shutdown: %s", step, exc)

        try:
            shutdown_telemetry()
        except Exception as exc:  # noqa: BLE001
            log.warning("error flushing telemetry: %s", exc)

        print_shutdown(settings)
