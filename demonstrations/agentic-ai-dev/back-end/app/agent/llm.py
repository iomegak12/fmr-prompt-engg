"""Factory helpers for the OpenAI clients.

The API key lives in :class:`~app.core.config.Settings`, not in ``os.environ``.
LangChain's OpenAI wrappers fall back to the environment when no key is passed,
which silently fails in a container that only has a mounted ``.env``. These
helpers pass the key explicitly so there is exactly one source of truth.
"""

from __future__ import annotations

from langchain_openai import ChatOpenAI, OpenAIEmbeddings

from app.core.config import get_settings


class MissingAPIKeyError(RuntimeError):
    """Raised when OPENAI_API_KEY has not been configured."""


def _require_key() -> str:
    key = get_settings().openai_api_key
    if not key:
        msg = "OPENAI_API_KEY is not set. Configure it in back-end/.env."
        raise MissingAPIKeyError(msg)
    return key


def build_chat_model(*, model: str | None = None) -> ChatOpenAI:
    """The reasoning model. Defaults to ``OPENAI_MODEL``."""
    settings = get_settings()
    return ChatOpenAI(model=model or settings.openai_model, api_key=_require_key())


def build_guardrail_model() -> ChatOpenAI:
    """The small, fast model used by the safety classifier."""
    settings = get_settings()
    return ChatOpenAI(model=settings.openai_guardrail_model, api_key=_require_key())


def build_embeddings() -> OpenAIEmbeddings:
    settings = get_settings()
    return OpenAIEmbeddings(model=settings.openai_embedding_model, api_key=_require_key())
