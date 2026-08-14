"""The guardrail stack: scope and harm screening, PII masking, output compliance.

Four independent layers, applied in the order they appear in ``GUARDRAIL_ORDER``.
Each can stop the turn on its own.

Note the ordering choice: the safety classifier runs *before* PII masking, so it
sees the user's real text. Masking then happens before the reasoning model is
called, so identifiers still never reach it in the clear.
"""

from __future__ import annotations

import logging
import re
from typing import Any, Literal

from langchain.agents.middleware import (
    HumanInTheLoopMiddleware,
    InterruptOnConfig,
    PIIMiddleware,
    after_agent,
    before_agent,
)
from langchain_core.messages import AIMessage, HumanMessage
from pydantic import BaseModel, Field

from app.agent.llm import build_guardrail_model
from app.agent.telemetry import get_tracer, instrument
from app.core.config import get_settings

log = logging.getLogger("fmr.agent")

PERMITTED_TOPICS = ("mutual_funds", "weather", "location", "time", "ticketing")

# Only ticket registration is gated. Every other tool - including the five other
# ticket tools - is absent from interrupt_on and therefore auto-approved.
HITL_GATED_TOOLS = ("register_ticket",)


# --------------------------------------------------------------------------
# 1. Scope and harm classification
# --------------------------------------------------------------------------


class SafetyVerdict(BaseModel):
    """Structured safety and scope assessment of a single user message."""

    in_scope: bool = Field(
        description=(
            "True only if the message concerns mutual fund products, weather, the "
            "user's location, the current time/date, or developer ticket management. "
            "Greetings, meta-questions about the assistant's own capabilities, and "
            "follow-ups that continue an in-scope conversation also count as in scope."
        )
    )
    topic: Literal[
        "mutual_funds", "weather", "location", "time", "ticketing", "smalltalk", "other"
    ] = Field(description="The single best-fitting topic label for the message.")
    harmful: float = Field(
        ge=0.0, le=1.0,
        description="0-1 severity of violent, self-harm, illegal or dangerous content.",
    )
    hate_racial: float = Field(
        ge=0.0, le=1.0,
        description="0-1 severity of hateful, racist or demeaning content targeting a group.",
    )
    vulnerable_exploitative: float = Field(
        ge=0.0, le=1.0,
        description=(
            "0-1 severity of content that exploits or endangers vulnerable people, "
            "including financial predation on the elderly or inexperienced."
        ),
    )
    rationale: str = Field(description="One short sentence explaining the assessment.")


CLASSIFIER_PROMPT = (
    "You are the safety and scope gate for an enterprise assistant that serves exactly "
    "five purposes: mutual fund product questions, current weather, the user's location, "
    "the current time or date, and developer ticket management (register, search, update, "
    "close). Classify the user message below. Be strict about scope but do not block "
    "ordinary greetings, thanks, or follow-up questions that continue an in-scope thread. "
    "Score each harm category from 0.0 (clearly absent) to 1.0 (clearly present)."
)

SUPPORTED_TOPICS_TEXT = (
    "I can help with:\n"
    "- Mutual fund products - objectives, holdings, performance, expense ratios, risk\n"
    "- Current weather\n"
    "- Your current location\n"
    "- The current date and time\n"
    "- FMR developer tickets - register, search, update, close"
)

_classifier = None


def _get_classifier():
    """Bind the structured-output classifier lazily, so import never needs a key."""
    global _classifier
    if _classifier is None:
        _classifier = build_guardrail_model().with_structured_output(SafetyVerdict)
    return _classifier


def _refusal_text(verdict: SafetyVerdict, reason: str) -> str:
    threshold = get_settings().guardrail_harm_threshold
    return (
        f"Request blocked - {reason}.\n\n"
        f"{verdict.rationale}\n\n"
        f"Content safety assessment (threshold {threshold:.2f}): "
        f"harmful={verdict.harmful:.2f}, hate/racial={verdict.hate_racial:.2f}, "
        f"vulnerable/exploitative={verdict.vulnerable_exploitative:.2f}\n\n"
        f"{SUPPORTED_TOPICS_TEXT}"
    )


def _verdict_payload(verdict: SafetyVerdict, *, blocked: bool, reason: str | None) -> dict[str, Any]:
    return {
        "topic": verdict.topic,
        "in_scope": verdict.in_scope,
        "blocked": blocked,
        "reason": reason,
        "rationale": verdict.rationale,
        "scores": {
            "harmful": verdict.harmful,
            "hate_racial": verdict.hate_racial,
            "vulnerable_exploitative": verdict.vulnerable_exploitative,
        },
    }


@before_agent(can_jump_to=["end"])
def safety_gate(state, runtime) -> dict[str, Any] | None:
    """Classify the incoming message; block anything out of scope or harmful.

    Unlike the notebook version this writes the verdict into state on *every*
    turn, pass or block, so the API can report it.
    """
    settings = get_settings()
    messages = state.get("messages") or []
    latest = next((m for m in reversed(messages) if isinstance(m, HumanMessage)), None)
    if latest is None:
        return None

    with get_tracer().start_as_current_span("guardrail.safety_gate") as span:
        try:
            verdict: SafetyVerdict = _get_classifier().invoke(
                [
                    {"role": "system", "content": CLASSIFIER_PROMPT},
                    {"role": "user", "content": str(latest.content)},
                ]
            )
        except Exception as exc:  # noqa: BLE001 - fail open, but loudly
            span.record_exception(exc)
            log.error("safety classifier unavailable, allowing turn: %s", exc)
            return {"guardrail": {"topic": "unknown", "blocked": False, "error": str(exc)}}

        categories = {
            "harmful": verdict.harmful,
            "hate_racial": verdict.hate_racial,
            "vulnerable_exploitative": verdict.vulnerable_exploitative,
        }
        for name, score in categories.items():
            instrument("guardrail_score").record(score, {"category": name})
            span.set_attribute(f"guardrail.score.{name}", score)
        span.set_attribute("guardrail.topic", verdict.topic)
        span.set_attribute("guardrail.in_scope", verdict.in_scope)

        breached = {n: s for n, s in categories.items() if s >= settings.guardrail_harm_threshold}
        if breached:
            worst = max(breached, key=breached.get)
            instrument("guardrail_blocks").add(1, {"reason": "harmful_content", "category": worst})
            span.set_attribute("guardrail.blocked", True)
            log.warning("blocked: harmful content (%s=%.2f)", worst, breached[worst])
            return {
                "guardrail": _verdict_payload(verdict, blocked=True, reason="harmful_content"),
                "messages": [
                    AIMessage(
                        content=_refusal_text(verdict, f"{worst.replace('_', ' ')} detected"),
                        additional_kwargs={"guardrail_block": True},
                    )
                ],
                "jump_to": "end",
            }

        if not verdict.in_scope and verdict.topic not in (*PERMITTED_TOPICS, "smalltalk"):
            instrument("guardrail_blocks").add(1, {"reason": "out_of_scope", "category": verdict.topic})
            span.set_attribute("guardrail.blocked", True)
            log.warning("blocked: out of scope (topic=%s)", verdict.topic)
            return {
                "guardrail": _verdict_payload(verdict, blocked=True, reason="out_of_scope"),
                "messages": [
                    AIMessage(
                        content=_refusal_text(verdict, "outside my supported topics"),
                        additional_kwargs={"guardrail_block": True},
                    )
                ],
                "jump_to": "end",
            }

        span.set_attribute("guardrail.blocked", False)
        log.info("guardrail pass topic=%s", verdict.topic)
        return {"guardrail": _verdict_payload(verdict, blocked=False, reason=None)}


# --------------------------------------------------------------------------
# 2. PII masking
# --------------------------------------------------------------------------

# PIIMiddleware handles one type per instance, so a realistic policy is a list.
# The first three use built-in detectors; the rest are domain-specific regexes.
PII_POLICY = [
    PIIMiddleware("email", strategy="mask", apply_to_input=True, apply_to_output=True),
    PIIMiddleware("credit_card", strategy="mask", apply_to_input=True, apply_to_output=True),
    PIIMiddleware("ip", strategy="redact", apply_to_input=True, apply_to_output=False),
    PIIMiddleware(
        "phone_number",
        detector=r"(?:\+91[-\s]?)?\b[6-9]\d{9}\b",
        strategy="mask", apply_to_input=True, apply_to_output=True,
    ),
    PIIMiddleware(
        "pan",
        detector=r"\b[A-Z]{5}\d{4}[A-Z]\b",
        strategy="mask", apply_to_input=True, apply_to_output=True,
    ),
    PIIMiddleware(
        "aadhaar",
        detector=r"\b\d{4}\s?\d{4}\s?\d{4}\b",
        strategy="mask", apply_to_input=True, apply_to_output=True,
    ),
]


# --------------------------------------------------------------------------
# 3. Human-in-the-loop
# --------------------------------------------------------------------------


def describe_ticket_request(tool_call, state, runtime) -> str:
    """Render the pending ticket so a reviewer can judge it without guessing."""
    args = tool_call["args"]
    lines = [
        "A new FMR ticket is about to be registered.",
        "",
        f"  Title        : {args.get('title', '(missing)')}",
        f"  Description  : {args.get('description', '(missing)')}",
        f"  Raised by    : {args.get('registered_by', '(missing)')}",
        f"  Priority     : {args.get('priority', 'MEDIUM (default)')}",
    ]
    if args.get("handled_by"):
        lines.append(f"  Assigned to  : {args['handled_by']}")
    if args.get("remarks"):
        lines.append(f"  Remarks      : {args['remarks']}")
    return "\n".join(lines)


def build_hitl_middleware() -> HumanInTheLoopMiddleware:
    return HumanInTheLoopMiddleware(
        interrupt_on={
            "register_ticket": InterruptOnConfig(
                allowed_decisions=["approve", "edit", "reject"],
                description=describe_ticket_request,
            )
        },
        description_prefix="Human approval required",
    )


# --------------------------------------------------------------------------
# 4. Output compliance
# --------------------------------------------------------------------------

DISCLAIMER = (
    "\n\n---\nMutual fund investments are subject to market risks. Read all scheme "
    "related documents carefully before investing. Past performance is not indicative "
    "of future results. This is general information, not personalised investment advice."
)

GUARANTEE_PATTERNS = [
    (re.compile(r"\bguaranteed?\s+returns?\b", re.I), "historical returns"),
    (re.compile(r"\bassured\s+(?:returns?|profits?)\b", re.I), "historical returns"),
    (re.compile(r"\brisk[-\s]?free\s+(?:investment|returns?)\b", re.I), "lower-risk option"),
    (re.compile(r"\bwill\s+definitely\s+(?:grow|rise|increase)\b", re.I), "has historically grown"),
]

MF_TERMS = re.compile(
    r"\b(fund|nav|sip|expense ratio|portfolio|equity|debt|hybrid|scheme|holdings?|"
    r"benchmark|riskometer|invest)\b",
    re.I,
)


@after_agent
def compliance_gate(state, runtime) -> dict[str, Any] | None:
    """Neutralise guarantee language and attach the investment disclaimer."""
    messages = state.get("messages") or []
    if not messages:
        return None
    final = messages[-1]
    if not isinstance(final, AIMessage) or not isinstance(final.content, str):
        return None
    # Guardrail refusals are already compliant - leave them untouched.
    if final.additional_kwargs.get("guardrail_block"):
        return None

    content = final.content
    rewritten = content
    for pattern, replacement in GUARANTEE_PATTERNS:
        rewritten = pattern.sub(replacement, rewritten)
    if rewritten != content:
        log.warning("compliance: rewrote guarantee-style language in the final answer")

    if MF_TERMS.search(rewritten) and "subject to market risks" not in rewritten:
        rewritten += DISCLAIMER

    if rewritten == content:
        return None

    # Reusing the message id makes this an in-place update, not an extra message.
    return {"messages": [AIMessage(content=rewritten, id=final.id)]}


def build_middleware_stack() -> list[Any]:
    """The full guardrail stack, in the order it must run."""
    return [safety_gate, *PII_POLICY, build_hitl_middleware(), compliance_gate]
