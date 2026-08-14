"""Web search via Serper.

The wrapper trims results to title / snippet / link. That trimming matters:
handing the model a raw search payload spends context on markup and tracking
parameters that contribute nothing to the answer.

If ``SERPER_API_KEY`` is absent, :func:`build_search_tool` returns ``None`` and
the tool is simply left out of the agent rather than failing at call time.
"""

from __future__ import annotations

import json
import logging
from typing import Any

from langchain.tools import tool

from app.agent.telemetry import instrumented
from app.core.config import get_settings

log = logging.getLogger("fmr.agent")


def build_search_tool() -> Any | None:
    """Construct the web search tool, or ``None`` when no API key is configured."""
    settings = get_settings()
    if not settings.serper_api_key:
        log.warning("SERPER_API_KEY not set - web_search will be omitted from the agent")
        return None

    from langchain_community.utilities import GoogleSerperAPIWrapper

    serper = GoogleSerperAPIWrapper(serper_api_key=settings.serper_api_key, k=6)

    @tool
    @instrumented
    def web_search(query: str) -> str:
        """Search the public web for current information.

        Use for facts that change over time or fall outside the mutual fund document
        corpus - market news, regulatory updates, general reference lookups.

        Args:
            query: A focused natural-language search query.
        """
        raw = serper.results(query)
        trimmed: dict[str, Any] = {}

        if answer := raw.get("answerBox"):
            trimmed["answer_box"] = {
                k: answer[k] for k in ("title", "answer", "snippet") if k in answer
            }
        if kg := raw.get("knowledgeGraph"):
            trimmed["knowledge_graph"] = {
                k: kg[k] for k in ("title", "type", "description") if k in kg
            }
        trimmed["results"] = [
            {"title": r.get("title"), "snippet": r.get("snippet"), "link": r.get("link")}
            for r in (raw.get("organic") or [])[:6]
        ]
        return json.dumps(trimmed, indent=2)

    return web_search
