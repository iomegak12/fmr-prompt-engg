"""Conversation request and response models."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field


class CreateConversationRequest(BaseModel):
    title: str = Field(
        default="New conversation", max_length=300, examples=["Debt fund research"]
    )


class ConversationOut(BaseModel):
    id: str
    title: str
    created_at: datetime
    last_active_at: datetime
    turn_count: int
    awaiting_approval: bool = Field(
        default=False, description="True while a turn is paused at a human-approval gate"
    )

    model_config = {"from_attributes": True}


class ConversationListResponse(BaseModel):
    total: int
    limit: int
    offset: int
    items: list[ConversationOut]
