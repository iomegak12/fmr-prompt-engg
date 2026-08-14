"""Drives the agent and turns a graph run into something the API can return.

There is exactly one traversal of the stream, in :meth:`AgentRunner._drive`. It
yields normalised events; :meth:`AgentRunner.run` accumulates them into a
:class:`TurnResult`, and :meth:`AgentRunner.stream` maps them onto SSE frames.
One code path, two consumers - so the streaming and non-streaming endpoints can
never disagree about what happened.
"""

from __future__ import annotations

import json
import logging
import time
import uuid
from collections.abc import AsyncIterator
from dataclasses import asdict, dataclass, field
from typing import Any

from langchain_core.messages import AIMessage, AIMessageChunk, ToolMessage
from langgraph.types import Command

from app.agent.factory import AgentBundle
from app.agent.telemetry import current_trace_id, get_tracer, instrument
from app.agent.tools.rag import RAG_TOOL_NAMES

log = logging.getLogger("fmr.agent")

# Only the reasoning model's tokens belong in the answer stream. The guardrail
# classifier also runs inside the graph, and without this filter its tokens
# would leak into the user-visible output.
ANSWER_NODE = "model"

MAX_RESULT_SUMMARY = 400


@dataclass
class ToolCallRecord:
    name: str
    args: dict[str, Any]
    status: str = "pending"
    result_summary: str | None = None
    duration_ms: int | None = None
    _started: float = field(default=0.0, repr=False)

    def public(self) -> dict[str, Any]:
        data = asdict(self)
        data.pop("_started", None)
        return data


@dataclass
class RagSource:
    fund_name: str | None
    source_file: str | None
    relevance: float | None = None
    excerpt: str | None = None
    retrieved_by: str = "search_mf_documents"


@dataclass
class PendingApproval:
    approval_id: str
    tool_name: str
    args: dict[str, Any]
    description: str
    allowed_decisions: list[str]

    def public(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class TurnResult:
    conversation_id: str
    turn_id: str
    status: str = "completed"  # completed | awaiting_approval | blocked
    answer: str = ""
    tool_calls: list[ToolCallRecord] = field(default_factory=list)
    rag_sources: list[RagSource] = field(default_factory=list)
    guardrail: dict[str, Any] = field(default_factory=dict)
    usage: dict[str, int] = field(default_factory=dict)
    approval: PendingApproval | None = None
    latency_ms: int = 0
    trace_id: str | None = None

    @property
    def blocked(self) -> bool:
        return bool(self.guardrail.get("blocked"))

    def public(self) -> dict[str, Any]:
        return {
            "conversation_id": self.conversation_id,
            "turn_id": self.turn_id,
            "status": self.status,
            "answer": self.answer,
            "tool_calls": [t.public() for t in self.tool_calls],
            "rag_sources": [asdict(s) for s in self.rag_sources],
            "guardrail": self.guardrail,
            "usage": self.usage,
            "approval": self.approval.public() if self.approval else None,
            "latency_ms": self.latency_ms,
            "trace_id": self.trace_id,
        }


def _parse_rag_sources(tool_name: str, content: str) -> list[RagSource]:
    """Pull fund attribution out of a retrieval tool's JSON payload."""
    try:
        payload = json.loads(content)
    except (json.JSONDecodeError, TypeError):
        return []

    sources: list[RagSource] = []
    if isinstance(payload, list):  # search_mf_documents
        for item in payload:
            if not isinstance(item, dict):
                continue
            sources.append(
                RagSource(
                    fund_name=item.get("fund_name"),
                    source_file=item.get("source_file"),
                    relevance=item.get("relevance"),
                    excerpt=item.get("excerpt"),
                    retrieved_by=tool_name,
                )
            )
    elif isinstance(payload, dict):  # find_similar_mf_documents
        for item in payload.get("similar_funds", []):
            sources.append(
                RagSource(
                    fund_name=item.get("fund_name"),
                    source_file=item.get("source_file"),
                    relevance=None,
                    excerpt=None,
                    retrieved_by=tool_name,
                )
            )
    return sources


def _chunk_text(chunk: Any) -> str:
    text = getattr(chunk, "text", None)
    if callable(text):
        text = text()
    if text:
        return str(text)
    content = getattr(chunk, "content", "")
    return content if isinstance(content, str) else ""


class AgentRunner:
    """Executes turns against the shared agent."""

    def __init__(self, bundle: AgentBundle) -> None:
        self._bundle = bundle

    @property
    def agent(self) -> Any:
        return self._bundle.agent

    # -- core traversal ----------------------------------------------------

    async def _drive(self, payload: Any, thread_id: str) -> AsyncIterator[dict[str, Any]]:
        """Run the graph once, yielding normalised events."""
        config = {"configurable": {"thread_id": thread_id}}
        in_flight: dict[str, ToolCallRecord] = {}

        async for mode, chunk in self.agent.astream(
            payload, config=config, stream_mode=["updates", "messages", "custom"]
        ):
            if mode == "messages":
                message_chunk, meta = chunk
                if meta.get("langgraph_node") != ANSWER_NODE:
                    continue  # guardrail classifier tokens - not part of the answer
                if not isinstance(message_chunk, AIMessageChunk):
                    continue
                if text := _chunk_text(message_chunk):
                    yield {"type": "token", "text": text}

            elif mode == "custom":
                note = chunk.get("progress") if isinstance(chunk, dict) else str(chunk)
                if note:
                    yield {"type": "progress", "message": note}

            elif mode == "updates":
                if "__interrupt__" in chunk:
                    interrupts = chunk["__interrupt__"]
                    if interrupts:
                        yield {"type": "interrupt", "payload": interrupts[0].value}
                    return

                for _node, update in chunk.items():
                    if not isinstance(update, dict):
                        continue

                    if verdict := update.get("guardrail"):
                        yield {"type": "guardrail", "verdict": verdict}

                    for msg in update.get("messages", []) or []:
                        if isinstance(msg, AIMessage):
                            for call in msg.tool_calls or []:
                                record = ToolCallRecord(
                                    name=call["name"],
                                    args=call.get("args", {}),
                                    _started=time.perf_counter(),
                                )
                                in_flight[call["id"]] = record
                                yield {"type": "tool_call", "record": record}

                            if usage := getattr(msg, "usage_metadata", None):
                                yield {"type": "usage", "usage": usage}

                            if msg.content and not msg.tool_calls:
                                yield {"type": "answer", "text": str(msg.content)}

                        elif isinstance(msg, ToolMessage):
                            record = in_flight.pop(msg.tool_call_id, None)
                            body = str(msg.content)
                            if record is not None:
                                record.status = "error" if msg.status == "error" else "ok"
                                record.duration_ms = int(
                                    (time.perf_counter() - record._started) * 1000
                                )
                                record.result_summary = body[:MAX_RESULT_SUMMARY]
                            yield {
                                "type": "tool_result",
                                "name": msg.name,
                                "status": msg.status,
                                "summary": body[:MAX_RESULT_SUMMARY],
                            }
                            if msg.name in RAG_TOOL_NAMES:
                                if sources := _parse_rag_sources(msg.name, body):
                                    yield {"type": "rag_sources", "sources": sources}

    # -- payload helpers ---------------------------------------------------

    @staticmethod
    def _message_payload(message: str) -> dict[str, Any]:
        return {"messages": [{"role": "user", "content": message}]}

    @staticmethod
    def _resume_payload(decision: dict[str, Any]) -> Command:
        return Command(resume={"decisions": [decision]})

    @staticmethod
    def _to_pending_approval(payload: dict[str, Any]) -> PendingApproval | None:
        requests = payload.get("action_requests") or []
        if not requests:
            return None
        request = requests[0]
        configs = {c["action_name"]: c for c in payload.get("review_configs", [])}
        allowed = configs.get(request["name"], {}).get(
            "allowed_decisions", ["approve", "reject"]
        )
        return PendingApproval(
            approval_id=str(uuid.uuid4()),
            tool_name=request["name"],
            args=request.get("args", {}),
            description=request.get("description", ""),
            allowed_decisions=list(allowed),
        )

    # -- public API --------------------------------------------------------

    async def run(
        self,
        *,
        conversation_id: str,
        message: str | None = None,
        decision: dict[str, Any] | None = None,
    ) -> TurnResult:
        """Execute a turn (or resume a paused one) and return the full envelope."""
        if (message is None) == (decision is None):
            msg = "Provide exactly one of message or decision."
            raise ValueError(msg)

        payload: Any = (
            self._message_payload(message) if message is not None
            else self._resume_payload(decision)  # type: ignore[arg-type]
        )

        result = TurnResult(conversation_id=conversation_id, turn_id=str(uuid.uuid4()))
        started = time.perf_counter()
        streamed: list[str] = []

        instrument("turns").add(1, {"conversation": conversation_id})

        with get_tracer().start_as_current_span("agent.turn") as span:
            span.set_attribute("conversation.id", conversation_id)
            result.trace_id = current_trace_id()

            async for event in self._drive(payload, conversation_id):
                kind = event["type"]
                if kind == "token":
                    streamed.append(event["text"])
                elif kind == "answer":
                    result.answer = event["text"]
                elif kind == "tool_call":
                    result.tool_calls.append(event["record"])
                elif kind == "rag_sources":
                    result.rag_sources.extend(event["sources"])
                elif kind == "guardrail":
                    result.guardrail = event["verdict"]
                elif kind == "usage":
                    for key in ("input_tokens", "output_tokens", "total_tokens"):
                        if key in event["usage"]:
                            result.usage[key] = result.usage.get(key, 0) + event["usage"][key]
                elif kind == "interrupt":
                    result.approval = self._to_pending_approval(event["payload"])
                    result.status = "awaiting_approval"

            # Tokens are the more reliable source when the final message never
            # landed in an update (e.g. the run paused mid-answer).
            if not result.answer and streamed:
                result.answer = "".join(streamed)

            if result.blocked:
                result.status = "blocked"

            result.latency_ms = int((time.perf_counter() - started) * 1000)
            instrument("turn_duration").record(
                result.latency_ms / 1000, {"conversation": conversation_id}
            )
            span.set_attribute("turn.status", result.status)
            span.set_attribute("turn.tool_calls", len(result.tool_calls))

        log.info(
            "turn conversation=%s status=%s tools=%d sources=%d latency=%dms",
            conversation_id, result.status, len(result.tool_calls),
            len(result.rag_sources), result.latency_ms,
        )
        return result

    async def stream(
        self,
        *,
        conversation_id: str,
        message: str | None = None,
        decision: dict[str, Any] | None = None,
    ) -> AsyncIterator[dict[str, str]]:
        """Execute a turn, yielding SSE frames as they happen.

        Event names: ``token``, ``progress``, ``tool_call``, ``tool_result``,
        ``rag_sources``, ``guardrail``, ``interrupt``, ``error``, ``done``.
        """
        if (message is None) == (decision is None):
            msg = "Provide exactly one of message or decision."
            raise ValueError(msg)

        payload: Any = (
            self._message_payload(message) if message is not None
            else self._resume_payload(decision)  # type: ignore[arg-type]
        )

        result = TurnResult(conversation_id=conversation_id, turn_id=str(uuid.uuid4()))
        started = time.perf_counter()
        streamed: list[str] = []

        instrument("turns").add(1, {"conversation": conversation_id})

        def frame(event: str, data: Any) -> dict[str, str]:
            return {"event": event, "data": json.dumps(data, default=str)}

        with get_tracer().start_as_current_span("agent.turn.stream") as span:
            span.set_attribute("conversation.id", conversation_id)
            result.trace_id = current_trace_id()

            yield frame(
                "start",
                {
                    "conversation_id": conversation_id,
                    "turn_id": result.turn_id,
                    "trace_id": result.trace_id,
                },
            )

            try:
                async for event in self._drive(payload, conversation_id):
                    kind = event["type"]

                    if kind == "token":
                        streamed.append(event["text"])
                        yield frame("token", {"text": event["text"]})

                    elif kind == "progress":
                        yield frame("progress", {"message": event["message"]})

                    elif kind == "answer":
                        result.answer = event["text"]

                    elif kind == "tool_call":
                        record = event["record"]
                        result.tool_calls.append(record)
                        yield frame("tool_call", {"name": record.name, "args": record.args})

                    elif kind == "tool_result":
                        yield frame(
                            "tool_result",
                            {
                                "name": event["name"],
                                "status": event["status"],
                                "summary": event["summary"],
                            },
                        )

                    elif kind == "rag_sources":
                        result.rag_sources.extend(event["sources"])
                        yield frame(
                            "rag_sources", {"sources": [asdict(s) for s in event["sources"]]}
                        )

                    elif kind == "guardrail":
                        result.guardrail = event["verdict"]
                        yield frame("guardrail", event["verdict"])

                    elif kind == "usage":
                        for key in ("input_tokens", "output_tokens", "total_tokens"):
                            if key in event["usage"]:
                                result.usage[key] = (
                                    result.usage.get(key, 0) + event["usage"][key]
                                )

                    elif kind == "interrupt":
                        result.approval = self._to_pending_approval(event["payload"])
                        result.status = "awaiting_approval"
                        if result.approval:
                            yield frame("interrupt", result.approval.public())

            except Exception as exc:  # noqa: BLE001 - the stream must close cleanly
                span.record_exception(exc)
                log.exception("streaming turn failed: %s", exc)
                yield frame("error", {"code": "agent_error", "message": str(exc)})
                yield frame("done", {"status": "error"})
                return

            if not result.answer and streamed:
                result.answer = "".join(streamed)
            if result.blocked:
                result.status = "blocked"

            result.latency_ms = int((time.perf_counter() - started) * 1000)
            instrument("turn_duration").record(
                result.latency_ms / 1000, {"conversation": conversation_id}
            )
            span.set_attribute("turn.status", result.status)

            # The final frame repeats the whole envelope, so an SSE client ends
            # up with exactly what the non-streaming endpoint would have returned.
            yield frame("done", result.public())

        log.info(
            "stream conversation=%s status=%s tools=%d latency=%dms",
            conversation_id, result.status, len(result.tool_calls), result.latency_ms,
        )

    async def message_history(self, conversation_id: str) -> list[Any]:
        """Read the thread's messages back out of the checkpointer."""
        config = {"configurable": {"thread_id": conversation_id}}
        snapshot = await self.agent.aget_state(config)
        return snapshot.values.get("messages", []) if snapshot else []
