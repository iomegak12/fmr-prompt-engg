"""Chat request and response models.

The response envelope is deliberately verbose: a caller should be able to audit
a turn from the response alone, without reading the server's traces.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field


class ChatRequest(BaseModel):
    message: str = Field(
        min_length=1, max_length=8000,
        examples=["Which debt funds carry the lowest expense ratio?"],
    )
    conversation_id: str | None = Field(
        default=None,
        description=(
            "Continue an existing conversation. Omit to start a new one - the id "
            "of the created conversation is returned in the response."
        ),
    )


class ToolCallOut(BaseModel):
    name: str = Field(examples=["search_mf_documents"])
    args: dict[str, Any]
    status: str = Field(examples=["ok"])
    result_summary: str | None = Field(
        default=None, description="Truncated tool output, for audit purposes"
    )
    duration_ms: int | None = None


class RagSourceOut(BaseModel):
    fund_name: str | None = Field(examples=["Meridian Gilt Fund"])
    source_file: str | None = Field(examples=["MF008_meridian_gilt_fund.pdf"])
    relevance: float | None = Field(default=None, examples=[0.61])
    excerpt: str | None = None
    retrieved_by: str = Field(examples=["search_mf_documents"])


class GuardrailOut(BaseModel):
    topic: str | None = None
    in_scope: bool | None = None
    blocked: bool = False
    reason: str | None = Field(default=None, examples=["out_of_scope"])
    rationale: str | None = None
    scores: dict[str, float] = Field(default_factory=dict)
    error: str | None = Field(
        default=None,
        description="Set when the classifier itself failed; the turn was allowed through.",
    )


class ApprovalOut(BaseModel):
    """A tool call paused pending human review."""

    approval_id: str
    tool_name: str = Field(examples=["register_ticket"])
    args: dict[str, Any]
    description: str
    allowed_decisions: list[str] = Field(examples=[["approve", "edit", "reject"]])


class UsageOut(BaseModel):
    input_tokens: int | None = None
    output_tokens: int | None = None
    total_tokens: int | None = None


class ChatResponse(BaseModel):
    conversation_id: str
    turn_id: str
    status: Literal["completed", "awaiting_approval", "blocked"]
    answer: str
    tool_calls: list[ToolCallOut] = Field(default_factory=list)
    rag_sources: list[RagSourceOut] = Field(default_factory=list)
    guardrail: GuardrailOut = Field(default_factory=GuardrailOut)
    usage: UsageOut = Field(default_factory=UsageOut)
    approval: ApprovalOut | None = Field(
        default=None,
        description="Present when status is awaiting_approval. Resume via the approvals endpoint.",
    )
    latency_ms: int
    trace_id: str | None = Field(
        default=None, description="OpenTelemetry trace id; searchable in Jaeger"
    )


class ApprovalDecisionRequest(BaseModel):
    approval_id: str = Field(description="From the approval block of the paused turn")
    decision: Literal["approve", "edit", "reject"]
    edited_args: dict[str, Any] | None = Field(
        default=None, description="Required when decision is 'edit'. Replaces the tool arguments."
    )
    message: str | None = Field(
        default=None, description="Optional reason sent back to the model when rejecting."
    )
