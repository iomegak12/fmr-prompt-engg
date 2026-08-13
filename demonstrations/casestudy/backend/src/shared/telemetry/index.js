// @ts-check
/**
 * OpenTelemetry wiring.
 *
 * Traces are exported over OTLP/HTTP to the collector; metrics are NOT sent
 * this way. `prom-client` owns metrics and Prometheus scrapes them directly
 * (decision D-05) — one pipeline per signal, each using the transport its
 * consumer already speaks.
 *
 * IMPORTANT: `start()` must run before `express`, `http` or `pg` are imported.
 * Instrumentation works by patching those modules as they load; anything
 * imported earlier is never patched and silently produces no spans. That is why
 * `main.js` awaits this module and only then dynamically imports the bootstrap.
 *
 * @module shared/telemetry
 */

import { trace } from '@opentelemetry/api';

import config from '../config/index.js';
import { childLogger } from '../logging/index.js';

const log = childLogger('telemetry');

/** @type {import('@opentelemetry/sdk-node').NodeSDK | null} */
let sdk = null;

/**
 * Initialise tracing. A no-op when `OTEL_ENABLED` is false, so local
 * development does not need a collector running.
 *
 * @returns {Promise<void>}
 */
export async function startTelemetry() {
  if (!config.observability.otelEnabled) {
    log.debug('OpenTelemetry disabled by configuration');
    return;
  }

  try {
    const [
      { NodeSDK },
      { Resource },
      semconv,
      { OTLPTraceExporter },
      { HttpInstrumentation },
      { ExpressInstrumentation },
      { PgInstrumentation },
    ] = await Promise.all([
      import('@opentelemetry/sdk-node'),
      import('@opentelemetry/resources'),
      import('@opentelemetry/semantic-conventions'),
      import('@opentelemetry/exporter-trace-otlp-http'),
      import('@opentelemetry/instrumentation-http'),
      import('@opentelemetry/instrumentation-express'),
      import('@opentelemetry/instrumentation-pg'),
    ]);

    sdk = new NodeSDK({
      resource: new Resource({
        [semconv.SEMRESATTRS_SERVICE_NAME]: config.observability.otelServiceName,
        [semconv.SEMRESATTRS_SERVICE_VERSION]: config.service.version,
        [semconv.SEMRESATTRS_DEPLOYMENT_ENVIRONMENT]: config.service.env,
      }),
      traceExporter: new OTLPTraceExporter({
        url: `${config.observability.otelEndpoint}/v1/traces`,
      }),
      instrumentations: [
        new HttpInstrumentation({
          // Probes and scrapes would otherwise dominate the trace volume at a
          // 10-second scrape interval, for no diagnostic value.
          ignoreIncomingRequestHook: (req) => {
            const url = req.url ?? '';
            return (
              url.startsWith('/health') || url.startsWith(config.observability.metricsPath)
            );
          },
        }),
        new ExpressInstrumentation(),
        new PgInstrumentation({ enhancedDatabaseReporting: false }),
      ],
    });

    sdk.start();
    log.info({ endpoint: config.observability.otelEndpoint }, 'OpenTelemetry tracing started');
  } catch (err) {
    // Telemetry is diagnostic. A collector that is down must not stop the
    // service from serving customers.
    log.error({ err }, 'OpenTelemetry failed to start — continuing without tracing');
    sdk = null;
  }
}

/**
 * Flush and shut down the exporter. Registered as a shutdown hook so spans
 * buffered at the moment of SIGTERM are not lost.
 *
 * @returns {Promise<void>}
 */
export async function stopTelemetry() {
  if (!sdk) return;
  await sdk.shutdown();
  sdk = null;
}

/**
 * Trace id of the active span, when there is one.
 *
 * `@opentelemetry/api` is a no-op shim until an SDK registers itself, so this
 * is safe to call whether or not tracing is enabled — it simply returns
 * undefined and the caller falls back to a generated request id.
 *
 * @returns {string | undefined}
 */
export function currentTraceId() {
  const ctx = trace.getActiveSpan()?.spanContext();
  return ctx?.traceId;
}
