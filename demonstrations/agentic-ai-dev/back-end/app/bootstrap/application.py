"""The FastAPI application factory."""

from __future__ import annotations

import logging
import time

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import auth, chat, conversations, health
from app.bootstrap.lifespan import lifespan
from app.core.config import get_settings
from app.core.errors import register_exception_handlers
from app.core.rate_limit import install_rate_limiting

log = logging.getLogger("fmr.api")

API_DESCRIPTION = """
REST API for the **FMR Enterprise Agent** - a LangChain 1.x / LangGraph 1.x agent with
retrieval over a mutual fund document library, live ambient tools, and MCP-backed
developer ticket management.

### Getting started

1. `POST /auth/login` with a seeded demo account, e.g. `analyst@fmr.example.com` /
   `Demo@12345`.
2. Click **Authorize** above and paste the `access_token`.
3. `POST /chat` with a question such as *"Which debt funds carry the lowest expense ratio?"*

### What the agent will and will not do

It answers on exactly five topics - mutual fund products, weather, your location, the
current time, and developer tickets. Anything else is refused with **403** and the
content-safety scores that drove the decision.

Registering a ticket pauses for human approval; every other tool runs unattended.

### Auditability

Every turn returns the tools that were called, the fund documents that backed the answer,
the guardrail verdict, token usage, and an OpenTelemetry trace id.
"""

TAGS_METADATA = [
    {"name": "health", "description": "Liveness and per-component status."},
    {"name": "authentication", "description": "JWT login, profile, and token revocation."},
    {"name": "chat", "description": "Run a conversational turn, streaming or not."},
    {
        "name": "conversations",
        "description": "List and create conversations, and resolve human-approval gates.",
    },
]


def create_app() -> FastAPI:
    """Build the application. Bootstrapping lives here, not in main.py."""
    settings = get_settings()

    app = FastAPI(
        title=settings.service_name,
        description=API_DESCRIPTION,
        version=settings.service_version,
        lifespan=lifespan,
        openapi_url="/openapi.json",
        docs_url="/docs",
        redoc_url="/redoc",
        openapi_tags=TAGS_METADATA,
        swagger_ui_parameters={"persistAuthorization": True, "displayRequestDuration": True},
        contact={"name": "FMR Platform Engineering"},
        license_info={"name": "Internal use"},
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Request-Duration-Ms", "Retry-After"],
    )

    install_rate_limiting(app)
    register_exception_handlers(app)

    @app.middleware("http")
    async def request_timing(request: Request, call_next):
        """Time every request, record it, and expose the duration to clients."""
        started = time.perf_counter()
        response = await call_next(request)
        elapsed_ms = (time.perf_counter() - started) * 1000
        response.headers["X-Request-Duration-Ms"] = f"{elapsed_ms:.1f}"

        # Imported here so the meter provider is guaranteed to be installed.
        from app.agent.telemetry import instrument

        route = request.scope.get("route")
        instrument("http_requests").add(
            1,
            {
                "method": request.method,
                "path": getattr(route, "path", request.url.path),
                "status": response.status_code,
            },
        )
        return response

    app.include_router(health.router)
    app.include_router(auth.router)
    app.include_router(chat.router)
    app.include_router(conversations.router)

    return app
