"""Environment-driven configuration.

Every setting is read from the process environment or a ``.env`` file using the
``FMR_`` prefix. ``get_settings()`` is cached so the whole application shares one
immutable ``Settings`` instance.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Runtime configuration for the FMR ticketing MCP server."""

    model_config = SettingsConfigDict(
        env_prefix="FMR_",
        env_file=PROJECT_ROOT / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # --- Server identity ---------------------------------------------------
    server_name: str = "FMR Developer Ticket Management"
    server_version: str = "1.0.0"

    # --- Streamable HTTP transport -----------------------------------------
    host: str = "127.0.0.1"
    port: int = Field(default=8005, ge=1, le=65535)
    mcp_path: str = "/mcp"

    # --- Storage -----------------------------------------------------------
    database_path: Path = Path("./data/fmr_tickets.db")

    # --- Ticket identifiers -------------------------------------------------
    ticket_id_prefix: str = "FMR-TKT-"
    ticket_id_width: int = Field(default=7, ge=1, le=12)

    # --- Behaviour ---------------------------------------------------------
    max_search_results: int = Field(default=50, ge=1, le=500)
    seed_demo_data: bool = True
    mask_error_details: bool = False
    log_level: str = "INFO"

    @field_validator("database_path", mode="after")
    @classmethod
    def _resolve_database_path(cls, value: Path) -> Path:
        """Anchor relative database paths to the project root, not the CWD."""
        return value if value.is_absolute() else (PROJECT_ROOT / value).resolve()

    @field_validator("mcp_path", mode="after")
    @classmethod
    def _normalise_mcp_path(cls, value: str) -> str:
        return value if value.startswith("/") else f"/{value}"

    @property
    def base_url(self) -> str:
        """Root URL the HTTP transport binds to."""
        return f"http://{self.host}:{self.port}"

    @property
    def mcp_url(self) -> str:
        """Full URL an MCP client should connect to."""
        return f"{self.base_url}{self.mcp_path}"

    @property
    def health_url(self) -> str:
        """Full URL of the health-check endpoint."""
        return f"{self.base_url}/health"

    def format_ticket_id(self, sequence: int) -> str:
        """Render a sequence number as a padded ticket id (``FMR-TKT-0000001``)."""
        return f"{self.ticket_id_prefix}{sequence:0{self.ticket_id_width}d}"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return the process-wide settings instance."""
    return Settings()
