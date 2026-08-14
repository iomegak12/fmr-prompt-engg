"""The chat endpoints - one JSON, one SSE, both driven by the same runner."""

from __future__ import annotations

import logging

from fastapi import APIRouter, Request
from sse_starlette.sse import EventSourceResponse

from app.api.deps import CurrentUser, DbSession, Runner
from app.core.errors import GuardrailBlockedError
from app.core.rate_limit import rate_limited
from app.schemas.chat import ChatRequest, ChatResponse
from app.schemas.common import ErrorEnvelope
from app.services import conversation_service

log = logging.getLogger("fmr.api")

router = APIRouter(prefix="/chat", tags=["chat"])

_CHAT_DESCRIPTION = """
Run one conversational turn.

The response is a full audit envelope: the answer, every tool the agent called with its
arguments and duration, the mutual fund documents that backed the answer, the guardrail
verdict with category scores, token usage, and the OpenTelemetry trace id.

**Three outcomes:**

* `completed` - the agent answered.
* `awaiting_approval` - the agent wants to register a ticket and is paused. The `approval`
  block describes the pending call; resume with `POST /conversations/{id}/approvals`.
* HTTP **403** - a guardrail refused the request. The category scores are in the error details.

Omit `conversation_id` to start a new thread; the id is returned so you can continue it.
"""


@router.post(
    "",
    response_model=ChatResponse,
    summary="Send a message and get the full turn envelope",
    description=_CHAT_DESCRIPTION,
    responses={
        403: {"model": ErrorEnvelope, "description": "Blocked by a guardrail"},
        404: {"model": ErrorEnvelope, "description": "Conversation not found"},
        503: {"model": ErrorEnvelope, "description": "Agent unavailable"},
    },
)
@rate_limited()
async def chat(
    request: Request,
    payload: ChatRequest,
    user: CurrentUser,
    session: DbSession,
    runner: Runner,
) -> ChatResponse:
    conversation = await conversation_service.ensure(
        session, user=user, conversation_id=payload.conversation_id, message=payload.message
    )

    result = await runner.run(conversation_id=conversation.id, message=payload.message)

    await conversation_service.record_turn(
        session,
        conversation=conversation,
        pending_approval=result.approval.public() if result.approval else None,
    )

    if result.blocked:
        # 403: understood and deliberately not acted on. The turn is still recorded
        # against the conversation, so the refusal is auditable.
        raise GuardrailBlockedError(result.answer, details=result.guardrail)

    return ChatResponse.model_validate(result.public())


@router.post(
    "/stream",
    summary="Send a message and stream the turn over SSE",
    description=(
        "Server-Sent Events. Event names in order of appearance: `start`, `guardrail`, "
        "`progress`, `tool_call`, `tool_result`, `rag_sources`, `token`, `interrupt`, "
        "`error`, `done`.\n\n"
        "The final `done` frame carries the same envelope the non-streaming endpoint "
        "returns, so a client never needs a second call to reconcile.\n\n"
        "Guardrail blocks arrive as a `guardrail` event with `blocked: true` followed by "
        "`done` with `status: blocked` - the stream has already begun, so it cannot become "
        "a 403."
    ),
    response_class=EventSourceResponse,
    responses={200: {"content": {"text/event-stream": {}}, "description": "SSE event stream"}},
)
@rate_limited()
async def chat_stream(
    request: Request,
    payload: ChatRequest,
    user: CurrentUser,
    session: DbSession,
    runner: Runner,
) -> EventSourceResponse:
    conversation = await conversation_service.ensure(
        session, user=user, conversation_id=payload.conversation_id, message=payload.message
    )
    conversation_id = conversation.id

    async def events():
        pending = None
        async for frame in runner.stream(conversation_id=conversation_id, message=payload.message):
            if frame.get("event") == "interrupt":
                pending = frame["data"]
            yield frame

        # Persist the turn once the stream is exhausted. A dropped client still
        # leaves the conversation consistent, because the graph state itself was
        # checkpointed by LangGraph regardless.
        import json as _json

        await conversation_service.record_turn(
            session,
            conversation=conversation,
            pending_approval=_json.loads(pending) if pending else None,
        )

    return EventSourceResponse(events())
