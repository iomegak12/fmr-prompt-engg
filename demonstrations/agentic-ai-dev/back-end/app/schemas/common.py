"""Shared response models."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field


class ErrorDetail(BaseModel):
    code: str = Field(examples=["guardrail_blocked"])
    message: str = Field(examples=["Request blocked - outside my supported topics."])
    details: dict[str, Any] | None = None


class ErrorEnvelope(BaseModel):
    """Every failure in this API leaves through this shape."""

    error: ErrorDetail


class ComponentHealth(BaseModel):
    status: str = Field(examples=["ready"])
    detail: dict[str, Any] | None = None


class HealthResponse(BaseModel):
    status: str = Field(description="ok when every critical component is usable")
    service: str
    version: str
    environment: str
    uptime_seconds: float
    components: dict[str, Any] = Field(
        description="Per-component status: database, agent, corpus, mcp"
    )
