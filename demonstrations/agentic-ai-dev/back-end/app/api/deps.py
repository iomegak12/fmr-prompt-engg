"""Shared FastAPI dependencies."""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.agent.factory import get_agent_bundle, is_ready
from app.agent.runner import AgentRunner
from app.core.errors import AgentUnavailableError, AuthenticationError
from app.db.base import get_session
from app.db.models import User
from app.services import auth_service

# auto_error=False so a missing header produces our error envelope rather than
# Starlette's bare {"detail": ...}.
bearer_scheme = HTTPBearer(auto_error=False, description="JWT from POST /auth/login")

DbSession = Annotated[AsyncSession, Depends(get_session)]


async def get_current_user(
    session: DbSession,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
) -> User:
    """Resolve the bearer token to an active, non-revoked user."""
    if credentials is None or not credentials.credentials:
        raise AuthenticationError("Missing bearer token. Authenticate via POST /auth/login.")
    return await auth_service.resolve_token(session, credentials.credentials)


async def get_bearer_token(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
) -> str:
    """The raw token, for logout."""
    if credentials is None or not credentials.credentials:
        raise AuthenticationError("Missing bearer token.")
    return credentials.credentials


def get_runner() -> AgentRunner:
    """The shared agent, wrapped in a runner. 503 if startup left it unbuilt."""
    if not is_ready():
        raise AgentUnavailableError(
            "The agent is not available. Check /health for component status."
        )
    return AgentRunner(get_agent_bundle())


CurrentUser = Annotated[User, Depends(get_current_user)]
BearerToken = Annotated[str, Depends(get_bearer_token)]
Runner = Annotated[AgentRunner, Depends(get_runner)]
