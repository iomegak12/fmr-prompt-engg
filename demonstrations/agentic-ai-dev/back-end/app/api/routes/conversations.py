"""Conversation listing, creation, and human-approval resumption."""

from __future__ import annotations

import logging

from fastapi import APIRouter, Query, Request, status
from sse_starlette.sse import EventSourceResponse

from app.api.deps import CurrentUser, DbSession, Runner
from app.core.errors import ConflictError, GuardrailBlockedError, NotFoundError
from app.core.rate_limit import rate_limited
from app.schemas.chat import ApprovalDecisionRequest, ChatResponse
from app.schemas.common import ErrorEnvelope
from app.schemas.conversation import (
    ConversationListResponse,
    ConversationOut,
    CreateConversationRequest,
)
from app.services import conversation_service

log = logging.getLogger("fmr.api")

router = APIRouter(prefix="/conversations", tags=["conversations"])


def _to_out(conversation) -> ConversationOut:
    return ConversationOut(
        id=conversation.id,
        title=conversation.title,
        created_at=conversation.created_at,
        last_active_at=conversation.last_active_at,
        turn_count=conversation.turn_count,
        awaiting_approval=conversation.pending_approval is not None,
    )


@router.get(
    "",
    response_model=ConversationListResponse,
    summary="List the caller's conversations",
    description="Newest activity first. Only conversations owned by the caller are returned.",
)
@rate_limited()
async def list_conversations(
    request: Request,
    user: CurrentUser,
    session: DbSession,
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
) -> ConversationListResponse:
    total, rows = await conversation_service.list_for_user(
        session, user=user, limit=limit, offset=offset
    )
    return ConversationListResponse(
        total=total, limit=limit, offset=offset, items=[_to_out(c) for c in rows]
    )


@router.post(
    "",
    response_model=ConversationOut,
    status_code=status.HTTP_201_CREATED,
    summary="Start a new conversation",
    description=(
        "Optional: posting to `/chat` without a `conversation_id` creates one implicitly. "
        "Use this when you want to name the thread up front."
    ),
)
@rate_limited()
async def create_conversation(
    request: Request,
    payload: CreateConversationRequest,
    user: CurrentUser,
    session: DbSession,
) -> ConversationOut:
    conversation = await conversation_service.create(session, user=user, title=payload.title)
    return _to_out(conversation)


# --------------------------------------------------------------------------
# Human-in-the-loop resumption
# --------------------------------------------------------------------------


def _decision_payload(request: ApprovalDecisionRequest, pending: dict) -> dict:
    """Translate the API's decision into the shape LangGraph's HITL expects."""
    if request.decision == "approve":
        return {"type": "approve"}
    if request.decision == "reject":
        return {
            "type": "reject",
            "message": request.message or "The reviewer rejected this action.",
        }
    # edit
    if not request.edited_args:
        msg = "edited_args is required when decision is 'edit'."
        raise ConflictError(msg)
    return {
        "type": "edit",
        "edited_action": {"name": pending["tool_name"], "args": request.edited_args},
    }


async def _load_pending(session, user, conversation_id: str, approval_id: str):
    conversation = await conversation_service.get_owned(
        session, user=user, conversation_id=conversation_id
    )
    pending = conversation.pending_approval
    if not pending:
        msg = f"Conversation '{conversation_id}' has no turn awaiting approval."
        raise NotFoundError(msg)
    if pending.get("approval_id") != approval_id:
        msg = (
            "approval_id does not match the outstanding approval for this conversation. "
            f"Expected '{pending.get('approval_id')}'."
        )
        raise ConflictError(msg)
    return conversation, pending


@router.post(
    "/{conversation_id}/approvals",
    response_model=ChatResponse,
    summary="Resume a paused turn with a human decision",
    description=(
        "Only `register_ticket` pauses. Send `approve` to execute as proposed, `edit` with "
        "`edited_args` to change the arguments first, or `reject` with an optional `message` "
        "explaining why. The turn resumes on the same thread and the completed envelope is "
        "returned."
    ),
    responses={
        403: {"model": ErrorEnvelope, "description": "Blocked by a guardrail"},
        404: {"model": ErrorEnvelope, "description": "No conversation or no pending approval"},
        409: {"model": ErrorEnvelope, "description": "approval_id mismatch or missing edited_args"},
    },
)
@rate_limited()
async def submit_approval(
    request: Request,
    conversation_id: str,
    payload: ApprovalDecisionRequest,
    user: CurrentUser,
    session: DbSession,
    runner: Runner,
) -> ChatResponse:
    conversation, pending = await _load_pending(
        session, user, conversation_id, payload.approval_id
    )
    decision = _decision_payload(payload, pending)
    log.info(
        "approval decision conversation=%s tool=%s decision=%s",
        conversation_id, pending["tool_name"], payload.decision,
    )

    from app.agent.telemetry import instrument

    instrument("hitl_decisions").add(
        1, {"tool": pending["tool_name"], "decision": payload.decision}
    )

    result = await runner.run(conversation_id=conversation.id, decision=decision)

    await conversation_service.set_pending_approval(
        session,
        conversation=conversation,
        pending=result.approval.public() if result.approval else None,
    )

    if result.blocked:
        raise GuardrailBlockedError(result.answer, details=result.guardrail)
    return ChatResponse.model_validate(result.public())


@router.post(
    "/{conversation_id}/approvals/stream",
    summary="Resume a paused turn, streaming the continuation over SSE",
    description="Same decision payload as the JSON variant; emits the same SSE events as /chat/stream.",
    response_class=EventSourceResponse,
    responses={200: {"content": {"text/event-stream": {}}, "description": "SSE event stream"}},
)
@rate_limited()
async def submit_approval_stream(
    request: Request,
    conversation_id: str,
    payload: ApprovalDecisionRequest,
    user: CurrentUser,
    session: DbSession,
    runner: Runner,
) -> EventSourceResponse:
    conversation, pending = await _load_pending(
        session, user, conversation_id, payload.approval_id
    )
    decision = _decision_payload(payload, pending)

    from app.agent.telemetry import instrument

    instrument("hitl_decisions").add(
        1, {"tool": pending["tool_name"], "decision": payload.decision}
    )

    # Clear the gate now: the decision has been accepted, and the stream itself
    # will report any *new* interrupt via its own interrupt event.
    await conversation_service.set_pending_approval(
        session, conversation=conversation, pending=None
    )

    async def events():
        async for frame in runner.stream(conversation_id=conversation.id, decision=decision):
            yield frame

    return EventSourceResponse(events())
