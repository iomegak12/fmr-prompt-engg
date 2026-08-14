"""Login, profile and logout."""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, Request, status

from app.api.deps import BearerToken, CurrentUser, DbSession
from app.core.rate_limit import LOGIN_RATE_LIMIT, rate_limited
from app.schemas.auth import LoginRequest, LogoutResponse, TokenResponse, UserProfile
from app.schemas.common import ErrorEnvelope
from app.services import auth_service

router = APIRouter(prefix="/auth", tags=["authentication"])


@router.post(
    "/login",
    response_model=TokenResponse,
    summary="Exchange email and password for a JWT",
    description=(
        "Demo accounts are seeded on first boot. Use `analyst@fmr.example.com` with the "
        "password from `DEMO_USER_PASSWORD` (default `Demo@12345`). Send the returned "
        "token as `Authorization: Bearer <token>` on every other endpoint."
    ),
    responses={401: {"model": ErrorEnvelope, "description": "Invalid credentials"}},
)
@rate_limited(LOGIN_RATE_LIMIT)
async def login(request: Request, payload: LoginRequest, session: DbSession) -> TokenResponse:
    user = await auth_service.authenticate(
        session, email=payload.email, password=payload.password
    )
    token, expires_at = auth_service.issue_token(user)
    return TokenResponse(
        access_token=token,
        expires_at=expires_at,
        expires_in=int((expires_at - datetime.now(UTC)).total_seconds()),
    )


@router.get(
    "/me",
    response_model=UserProfile,
    summary="The authenticated user's profile",
    responses={401: {"model": ErrorEnvelope, "description": "Missing, invalid or revoked token"}},
)
@rate_limited()
async def me(request: Request, user: CurrentUser) -> UserProfile:
    return UserProfile.model_validate(user)


@router.post(
    "/logout",
    response_model=LogoutResponse,
    status_code=status.HTTP_200_OK,
    summary="Revoke the presented token",
    description=(
        "Adds the token's `jti` to the revocation list. The token is rejected from the "
        "next request onwards, even though it has not yet expired."
    ),
    responses={401: {"model": ErrorEnvelope, "description": "Missing or invalid token"}},
)
@rate_limited()
async def logout(request: Request, _: CurrentUser, token: BearerToken, session: DbSession) -> LogoutResponse:
    await auth_service.revoke_token(session, token)
    return LogoutResponse()
