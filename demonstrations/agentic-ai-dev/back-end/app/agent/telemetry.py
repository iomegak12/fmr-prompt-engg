"""OpenTelemetry wiring and the agent's metric instruments.

Two layers, as in the notebook:

* **Auto** - ``LangChainInstrumentor`` turns every model, tool and retriever call
  into a span with GenAI semantic attributes, including token counts.
* **Manual** - the instruments below record what generic instrumentation cannot
  know: guardrail outcomes, human approval decisions, retrieval sizes.
"""

from __future__ import annotations

import functools
import logging
import time
from typing import Any

from opentelemetry import metrics, trace
from opentelemetry.exporter.otlp.proto.http.metric_exporter import OTLPMetricExporter
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import (
    ConsoleMetricExporter,
    PeriodicExportingMetricReader,
)
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor, ConsoleSpanExporter

from app.core.config import get_settings

log = logging.getLogger("fmr.agent")

_tracer_provider: TracerProvider | None = None
_meter_provider: MeterProvider | None = None
_initialised = False


def setup_telemetry() -> None:
    """Install trace and metric pipelines. Safe to call more than once."""
    global _tracer_provider, _meter_provider, _initialised
    if _initialised:
        return

    settings = get_settings()
    resource = Resource.create(
        {
            "service.name": settings.otel_service_name,
            "service.version": settings.service_version,
            "deployment.environment": settings.app_env,
        }
    )

    if settings.otel_enabled:
        endpoint = settings.otel_exporter_otlp_endpoint.rstrip("/")
        span_exporter = OTLPSpanExporter(endpoint=f"{endpoint}/v1/traces")
        metric_exporter = OTLPMetricExporter(endpoint=f"{endpoint}/v1/metrics")
    else:
        span_exporter, metric_exporter = ConsoleSpanExporter(), ConsoleMetricExporter()

    _tracer_provider = TracerProvider(resource=resource)
    _tracer_provider.add_span_processor(BatchSpanProcessor(span_exporter))
    trace.set_tracer_provider(_tracer_provider)

    reader = PeriodicExportingMetricReader(metric_exporter, export_interval_millis=5_000)
    _meter_provider = MeterProvider(resource=resource, metric_readers=[reader])
    metrics.set_meter_provider(_meter_provider)

    try:
        from openinference.instrumentation.langchain import LangChainInstrumentor

        LangChainInstrumentor().instrument(
            tracer_provider=_tracer_provider, skip_dep_check=True
        )
    except Exception as exc:  # noqa: BLE001 - instrumentation must never block startup
        log.warning("LangChain auto-instrumentation unavailable: %s", exc)

    _initialised = True
    log.info(
        "telemetry ready (otlp=%s endpoint=%s)",
        settings.otel_enabled,
        settings.otel_exporter_otlp_endpoint,
    )


def shutdown_telemetry() -> None:
    """Flush and close the pipelines so nothing is lost on exit."""
    global _initialised
    for provider, label in ((_tracer_provider, "traces"), (_meter_provider, "metrics")):
        if provider is None:
            continue
        try:
            provider.shutdown()
        except Exception as exc:  # noqa: BLE001
            log.warning("error flushing %s: %s", label, exc)
    _initialised = False
    log.info("telemetry flushed")


def get_tracer() -> trace.Tracer:
    return trace.get_tracer("fmr.agent")


def current_trace_id() -> str | None:
    ctx = trace.get_current_span().get_span_context()
    return format(ctx.trace_id, "032x") if ctx.is_valid else None


# --- metric instruments ----------------------------------------------------
# Bound lazily: the meter provider must be installed before these are created.

_instruments: dict[str, Any] = {}


def instrument(name: str) -> Any:
    """Fetch (and memoise) one of the agent's metric instruments."""
    if name in _instruments:
        return _instruments[name]

    meter = metrics.get_meter("fmr.agent")
    factories = {
        "turns": lambda: meter.create_counter(
            "agent.turns", unit="1", description="Conversation turns submitted"),
        "turn_duration": lambda: meter.create_histogram(
            "agent.turn.duration", unit="s", description="Full agent turn latency"),
        "tool_calls": lambda: meter.create_counter(
            "agent.tool.invocations", unit="1", description="Tool invocations"),
        "tool_duration": lambda: meter.create_histogram(
            "agent.tool.duration", unit="s", description="Tool execution latency"),
        "guardrail_blocks": lambda: meter.create_counter(
            "agent.guardrail.blocks", unit="1", description="Turns blocked by a guardrail"),
        "guardrail_score": lambda: meter.create_histogram(
            "agent.guardrail.score", unit="1", description="Harm score per category"),
        "hitl_decisions": lambda: meter.create_counter(
            "agent.hitl.decisions", unit="1", description="Human decisions at approval gates"),
        "retrieval_results": lambda: meter.create_histogram(
            "agent.retrieval.results", unit="1", description="Documents per retrieval call"),
        "http_requests": lambda: meter.create_counter(
            "api.requests", unit="1", description="HTTP requests by route and status"),
    }

    _instruments[name] = factories[name]()
    return _instruments[name]


def instrumented(fn):
    """Wrap a tool so it gets a span, a latency histogram and a call counter.

    Applied *under* ``@tool`` so the decorator runs on the raw function and the
    tool schema is still derived from the original signature and docstring.
    """

    @functools.wraps(fn)
    def wrapper(*args: Any, **kwargs: Any) -> Any:
        started = time.perf_counter()
        status = "ok"
        with get_tracer().start_as_current_span(f"tool.{fn.__name__}") as span:
            try:
                return fn(*args, **kwargs)
            except Exception as exc:  # noqa: BLE001 - surface to the model, not the client
                status = "error"
                span.record_exception(exc)
                log.exception("tool failed: %s", fn.__name__)
                return f"Tool '{fn.__name__}' failed: {exc}"
            finally:
                elapsed = time.perf_counter() - started
                instrument("tool_calls").add(1, {"tool": fn.__name__, "status": status})
                instrument("tool_duration").record(elapsed, {"tool": fn.__name__})
                span.set_attribute("tool.status", status)
                log.debug("tool=%s status=%s duration=%.3fs", fn.__name__, status, elapsed)

    return wrapper
