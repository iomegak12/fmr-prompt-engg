"""Liveness and component health."""

from __future__ import annotations

import time
from typing import Any

from fastapi import APIRouter, Request
from sqlalchemy import text

from app.agent.factory import get_agent_bundle, is_ready
from app.core.config import get_settings
from app.core.rate_limit import rate_limited
from app.db.base import engine
from app.schemas.common import HealthResponse

router = APIRouter(tags=["health"])

_started_at = time.time()


async def _database_health() -> dict[str, Any]:
    try:
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
        return {"status": "ready"}
    except Exception as exc:  # noqa: BLE001
        return {"status": "error", "detail": str(exc)}


@router.get(
    "/health",
    response_model=HealthResponse,
    summary="Service and component health",
    description=(
        "Reports the status of the database, the agent, the document corpus and the "
        "MCP ticketing server. The service intentionally starts and stays up when MCP "
        "is unreachable, so `mcp.status` may be `unavailable` while `status` is `ok`."
    ),
)
@rate_limited()
async def health(request: Request) -> HealthResponse:
    settings = get_settings()
    components: dict[str, Any] = {"database": await _database_health()}

    if is_ready():
        bundle = get_agent_bundle()
        agent_health = bundle.health()
        components["agent"] = {
            "status": "ready",
            "tools": agent_health["tools"],
            "tool_names": agent_health["tool_names"],
            "hitl_gated": agent_health["hitl_gated"],
        }
        components["corpus"] = agent_health["corpus"]
        components["mcp"] = agent_health["mcp"]
    else:
        components["agent"] = {"status": "unavailable"}
        components["corpus"] = {"status": "unknown"}
        components["mcp"] = {"status": "unknown"}

    # MCP being down is a documented degradation, not an outage.
    critical_ok = (
        components["database"]["status"] == "ready"
        and components["agent"]["status"] == "ready"
    )

    return HealthResponse(
        status="ok" if critical_ok else "degraded",
        service=settings.service_name,
        version=settings.service_version,
        environment=settings.app_env,
        uptime_seconds=round(time.time() - _started_at, 2),
        components=components,
    )
