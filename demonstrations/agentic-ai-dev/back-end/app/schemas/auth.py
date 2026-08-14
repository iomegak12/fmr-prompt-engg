"""Authentication request and response models."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, EmailStr, Field


class LoginRequest(BaseModel):
    email: EmailStr = Field(examples=["priya.narayan@fmr.example.com"])
    password: str = Field(min_length=1, examples=["Demo@12345"])


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_at: datetime
    expires_in: int = Field(description="Seconds until the token expires")


class UserProfile(BaseModel):
    id: str
    email: EmailStr
    full_name: str
    is_active: bool
    created_at: datetime

    model_config = {"from_attributes": True}


class LogoutResponse(BaseModel):
    revoked: bool = True
    message: str = "Token revoked. Log in again to obtain a new one."
