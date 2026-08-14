"""Application settings.

Every tunable in the service is declared here and nowhere else. Modules import
``get_settings()`` rather than reading ``os.environ`` directly, so there is a
single place to look when something is misconfigured.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
PROJECT_ROOT = BACKEND_DIR.parent


class Settings(BaseSettings):
    """Runtime configuration, loaded from ``back-end/.env`` and the environment."""

    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # --- service identity --------------------------------------------------
    service_name: str = "fmr-agent-api"
    service_description: str = "Enterprise agent for mutual fund research and ticketing"
    service_version: str = "1.0.0"
    app_env: Literal["development", "staging", "production"] = "development"
    host: str = "0.0.0.0"
    port: int = 9890

    # --- OpenAI ------------------------------------------------------------
    openai_api_key: str = ""
    openai_model: str = "gpt-5.1"
    openai_guardrail_model: str = "gpt-5-mini"
    openai_embedding_model: str = "text-embedding-3-small"

    # --- web search --------------------------------------------------------
    serper_api_key: str = ""

    # --- MCP ---------------------------------------------------------------
    fmr_mcp_url: str = "http://localhost:8005/mcp"
    mcp_connect_timeout: int = 10

    # --- auth --------------------------------------------------------------
    jwt_secret: str = "change-me-to-a-long-random-string"
    jwt_algorithm: str = "HS256"
    jwt_expiry_minutes: int = 60
    seed_demo_users: bool = True
    demo_user_password: str = "Demo@12345"

    # --- rate limiting -----------------------------------------------------
    rate_limit_enabled: bool = False
    rate_limit: str = "100/minute"

    # --- CORS --------------------------------------------------------------
    cors_origins: str = "*"

    # --- storage -----------------------------------------------------------
    app_db: Path = Path("../data/app.sqlite")
    checkpoint_db: Path = Path("../data/checkpoints.sqlite")
    chroma_persist_dir: Path = Path("../data/chroma_db")
    chroma_collection: str = "mf_products"
    mf_docs_dir: Path = Path("../data/mf_documents")

    # --- guardrails --------------------------------------------------------
    guardrail_harm_threshold: float = Field(default=0.5, ge=0.0, le=1.0)

    # --- observability -----------------------------------------------------
    otel_enabled: bool = True
    otel_exporter_otlp_endpoint: str = "http://localhost:4318"
    otel_service_name: str = "fmr-agent-api"

    # --- logging -----------------------------------------------------------
    log_level: str = "INFO"
    log_rich: bool = True

    @field_validator("app_db", "checkpoint_db", "chroma_persist_dir", "mf_docs_dir")
    @classmethod
    def _resolve_path(cls, value: Path) -> Path:
        """Anchor relative paths to back-end/ so the cwd never matters."""
        return value if value.is_absolute() else (BACKEND_DIR / value).resolve()

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def docs_enabled(self) -> bool:
        """Swagger stays on in every environment - it is part of the deliverable."""
        return True


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Cached accessor. One Settings instance per process."""
    return Settings()
