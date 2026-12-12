from __future__ import annotations

import logging
from urllib.parse import urlparse

from opentelemetry import metrics, trace
from opentelemetry.exporter.otlp.proto.grpc.metric_exporter import OTLPMetricExporter
from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import OTLPSpanExporter
from opentelemetry.instrumentation.asyncpg import AsyncPGInstrumentor
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
from opentelemetry.instrumentation.redis import RedisInstrumentor
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from prometheus_fastapi_instrumentator import Instrumentator

from settings import Settings

log = logging.getLogger("parkpal.bff.otel")


def _otlp_endpoint(raw: str) -> str:
    """OTLP gRPC exporter wants host:port; `.env` uses http://localhost:4317."""
    parsed = urlparse(raw)
    if parsed.scheme and parsed.netloc:
        return parsed.netloc
    return raw.removeprefix("http://").removeprefix("https://")


def setup_otel(app, settings: Settings) -> None:
    # Prometheus scrape of /metrics is independent of the collector (job parkpal-bff-direct :8000).
    Instrumentator(
        should_group_status_codes=True,
        should_ignore_untemplated=True,
        excluded_handlers=["/metrics", "/health"],
    ).instrument(app).expose(app, endpoint="/metrics", include_in_schema=False)

    endpoint = _otlp_endpoint(settings.otel_exporter_otlp_endpoint)
    try:
        resource = Resource.create(
            {
                "service.name": settings.otel_service_name,
                "service.namespace": settings.otel_service_namespace,
                "deployment.environment": "local",
            }
        )
        tracer_provider = TracerProvider(resource=resource)
        tracer_provider.add_span_processor(
            BatchSpanProcessor(
                OTLPSpanExporter(endpoint=endpoint, insecure=True),
                max_export_batch_size=64,
            )
        )
        trace.set_tracer_provider(tracer_provider)

        metric_reader = PeriodicExportingMetricReader(
            OTLPMetricExporter(endpoint=endpoint, insecure=True),
            export_interval_millis=15_000,
        )
        metrics.set_meter_provider(MeterProvider(resource=resource, metric_readers=[metric_reader]))

        AsyncPGInstrumentor().instrument()
        RedisInstrumentor().instrument()
        FastAPIInstrumentor.instrument_app(
            app,
            excluded_urls="health,metrics",
            tracer_provider=tracer_provider,
            meter_provider=metrics.get_meter_provider(),
        )
        log.info("otel exporting traces+metrics to %s (OTLP gRPC)", endpoint)
    except Exception:
        log.exception("otel setup failed; serving without OTLP export")
