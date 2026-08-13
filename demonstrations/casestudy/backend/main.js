#!/usr/bin/env node
// @ts-check
/**
 * PortGate back-end entrypoint.
 *
 * Intentionally minimal. Everything — configuration, logging, the banner,
 * signal handling and application assembly — lives under `src/`.
 *
 * The one piece of ordering that cannot move: telemetry starts BEFORE the
 * bootstrap is imported. OpenTelemetry instruments `http`, `express` and `pg`
 * by patching them as they load, so anything imported earlier is never patched
 * and silently emits no spans. The dynamic import below is what guarantees it.
 */

import { startTelemetry } from './src/shared/telemetry/index.js';

await startTelemetry();

const { startService } = await import('./src/bootstrap/index.js');
await startService();
