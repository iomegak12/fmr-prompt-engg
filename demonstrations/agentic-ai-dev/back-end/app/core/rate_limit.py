"""Per-IP rate limiting, off unless ``RATE_LIMIT_ENABLED=true``.

**Why decorators and not SlowAPIMiddleware.** slowapi's middleware applies its
``default_limits`` by resolving the matched route through ``app.routes``. On
FastAPI 0.141 routes added via ``include_router`` are wrapped in an internal
``_IncludedRouter`` that the resolver cannot see through, so global default
limits silently never fire - the limiter looks configured and does nothing.
Verified: a direct ``@app.get`` route is limited, the same route behind
``include_router`` is not.

Decorating each route avoids that path entirely: ``@limiter.limit`` registers
the limit against the endpoint function and checks it from inside the wrapper,
which works regardless of how the route was mounted.

When rate limiting is disabled the limiter is constructed with ``enabled=False``
and every decorator becomes a no-op, so there is still exactly one code path.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

from app.core.config import get_settings

log = logging.getLogger("fmr.api")

_settings = get_settings()

# Login is deliberately tighter than the general limit: it is the one unauthenticated
# endpoint that touches password hashing.
LOGIN_RATE_LIMIT = "20/minute"

# headers_enabled stays False: slowapi injects X-RateLimit-* by mutating the
# endpoint's return value, which only works when the endpoint returns a real
# starlette Response. Ours return Pydantic models, and slowapi raises
# "parameter `response` must be an instance of starlette.responses.Response".
# The 429 still carries Retry-After, set explicitly in the handler below.
limiter = Limiter(
    key_func=get_remote_address,
    enabled=_settings.rate_limit_enabled,
    headers_enabled=False,
)


def rate_limited(limit: str | None = None) -> Callable[..., Any]:
    """Apply the configured per-IP limit to a route.

    ``@rate_limited()`` uses ``RATE_LIMIT`` from the environment; pass an explicit
    value for endpoints that need a different budget.
    """
    return limiter.limit(limit or _settings.rate_limit)


async def rate_limit_handler(request: Request, exc: RateLimitExceeded) -> JSONResponse:
    """429 in the standard error envelope, with Retry-After."""
    retry_after = str(getattr(exc, "retry_after", 60) or 60)
    log.warning(
        "rate limit exceeded ip=%s path=%s", get_remote_address(request), request.url.path
    )
    return JSONResponse(
        status_code=429,
        content={
            "error": {
                "code": "rate_limit_exceeded",
                "message": f"Rate limit exceeded: {exc.detail}",
                "details": {
                    "limit": _settings.rate_limit,
                    "retry_after_seconds": retry_after,
                },
            }
        },
        headers={"Retry-After": retry_after},
    )


def install_rate_limiting(app: FastAPI) -> None:
    app.state.limiter = limiter
    app.add_exception_handler(RateLimitExceeded, rate_limit_handler)
    if _settings.rate_limit_enabled:
        log.info("rate limiting enabled: %s per IP", _settings.rate_limit)
    else:
        log.info("rate limiting disabled")
