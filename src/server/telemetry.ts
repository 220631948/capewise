/**
 * ============================================================
 * FILE: src/server/telemetry.ts
 * PURPOSE:
 *   Optional Azure Monitor OpenTelemetry bootstrap and active W3C
 *   trace context utilities for CapeWise's Express 5 server runtime.
 *
 * RESPONSIBILITIES:
 *   - Resolve APPLICATIONINSIGHTS_CONNECTION_STRING safely from environment
 *   - Initialize @azure/monitor-opentelemetry when configured while remaining
 *     a clean no-op in local development and CI tests
 *   - Disable unredacted console auto-collection so raw console.* calls cannot
 *     leak POPIA PII into Azure Monitor telemetry
 *   - Expose active OpenTelemetry traceId/spanId helpers for Pino logs and
 *     Sentry 5xx scope correlation
 *   - Flush and shut down the Azure Monitor SDK cleanly on process termination
 *
 * ARCHITECTURE ROLE:
 *   Leaf server observability module under src/server/ imported by server.ts,
 *   src/server/logger.ts, and src/server/sentry.ts.
 *
 * KEY ELEMENTS:
 *   - getAzureMonitorConfig
 *   - initAzureMonitorTelemetry
 *   - shutdownAzureMonitorTelemetry
 *   - isAzureMonitorTelemetryInitialized
 *   - getActiveTraceContext
 *   - getActiveTraceId
 *
 * DEPENDENCIES:
 *   - @azure/monitor-opentelemetry
 *   - @opentelemetry/api
 *
 * DATA FLOW:
 *   Input:
 *     Process environment (APPLICATIONINSIGHTS_CONNECTION_STRING) and active
 *     OpenTelemetry span context
 *   Output:
 *     W3C distributed traces exported to Azure Application Insights and
 *     { traceId, spanId } correlation metadata for structured logs and Sentry
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation for Azure Monitor OpenTelemetry
 *     distro integration and W3C traceparent correlation.
 *
 * AI AGENT NOTES:
 *   - Never log APPLICATIONINSIGHTS_CONNECTION_STRING or instrumentation keys.
 *   - Keep telemetry strictly optional when APPLICATIONINSIGHTS_CONNECTION_STRING
 *     is unset so local dev and CI tests boot cleanly.
 * ============================================================
 */
import {
  shutdownAzureMonitor,
  useAzureMonitor,
  type AzureMonitorOpenTelemetryOptions,
} from '@azure/monitor-opentelemetry';
import { isSpanContextValid, trace } from '@opentelemetry/api';

export interface AzureMonitorTelemetryEnv {
  APPLICATIONINSIGHTS_CONNECTION_STRING?: string;
  OTEL_SERVICE_NAME?: string;
  NODE_ENV?: string;
}

export interface AzureMonitorTelemetryConfig {
  connectionString: string;
  enabled: boolean;
  serviceName: string;
}

export interface InitAzureMonitorOptions {
  /** Override useAzureMonitor registration for deterministic unit testing. */
  register?: (options: AzureMonitorOpenTelemetryOptions) => void;
  /** Override shutdown handler for deterministic unit testing. */
  shutdown?: () => Promise<void>;
  /** Bypass module-level idempotency guard in isolated unit tests. */
  force?: boolean;
}

export interface ActiveTraceContext {
  traceId?: string;
  spanId?: string;
}

let telemetryInitialized = false;
let activeShutdownFn: (() => Promise<void>) | null = null;

/**
 * Resolve Azure Monitor OpenTelemetry configuration from environment variables.
 */
export function getAzureMonitorConfig(
  env: AzureMonitorTelemetryEnv = process.env
): AzureMonitorTelemetryConfig {
  const connectionString = (env.APPLICATIONINSIGHTS_CONNECTION_STRING || '').trim();
  const serviceName = (env.OTEL_SERVICE_NAME || 'capewise-api').trim() || 'capewise-api';

  return {
    connectionString,
    enabled: Boolean(connectionString),
    serviceName,
  };
}

/**
 * Build Azure Monitor distro options that enable HTTP, Azure SDK, and
 * PostgreSQL dependency tracing while disabling unredacted console log
 * auto-collection (POPIA guardrail).
 */
export function buildAzureMonitorOptions(
  config: AzureMonitorTelemetryConfig
): AzureMonitorOpenTelemetryOptions {
  return {
    azureMonitorExporterOptions: {
      connectionString: config.connectionString,
    },
    instrumentationOptions: {
      http: { enabled: true },
      azureSdk: { enabled: true },
      postgreSql: { enabled: true },
      mongoDb: { enabled: false },
      mySql: { enabled: false },
      redis: { enabled: false },
      redis4: { enabled: false },
      console: { enabled: false },
    },
  };
}

/**
 * Initialize Azure Monitor OpenTelemetry at server startup when
 * APPLICATIONINSIGHTS_CONNECTION_STRING is configured. Strictly optional:
 * returns false and performs no side effects when unset.
 */
export function initAzureMonitorTelemetry(
  env: AzureMonitorTelemetryEnv = process.env,
  options: InitAzureMonitorOptions = {}
): boolean {
  const config = getAzureMonitorConfig(env);
  if (!config.enabled) {
    return false;
  }

  if (telemetryInitialized && !options.force) {
    return true;
  }

  const register = options.register ?? useAzureMonitor;
  try {
    register(buildAzureMonitorOptions(config));
    if (!options.force) {
      telemetryInitialized = true;
      activeShutdownFn = options.shutdown ?? shutdownAzureMonitor;
    }
    return true;
  } catch {
    // Telemetry failures must never block server boot or leak connection strings.
    return false;
  }
}

/**
 * Returns true when Azure Monitor OpenTelemetry has been initialized in this process.
 */
export function isAzureMonitorTelemetryInitialized(): boolean {
  return telemetryInitialized;
}

/**
 * Flush and shut down Azure Monitor OpenTelemetry cleanly during graceful shutdown.
 */
export async function shutdownAzureMonitorTelemetry(): Promise<void> {
  if (!telemetryInitialized || !activeShutdownFn) {
    return;
  }
  const shutdownFn = activeShutdownFn;
  telemetryInitialized = false;
  activeShutdownFn = null;
  try {
    await shutdownFn();
  } catch {
    // Shutdown errors must never block graceful process termination.
  }
}

/**
 * Read the active OpenTelemetry span's W3C traceId and spanId, if a valid
 * span context is currently active.
 */
export function getActiveTraceContext(): ActiveTraceContext {
  const span = trace.getActiveSpan();
  if (!span) {
    return {};
  }
  const spanContext = span.spanContext();
  if (!isSpanContextValid(spanContext)) {
    return {};
  }
  return {
    traceId: spanContext.traceId,
    spanId: spanContext.spanId,
  };
}

/**
 * Convenience helper returning the active OpenTelemetry W3C trace ID, if any.
 */
export function getActiveTraceId(): string | undefined {
  return getActiveTraceContext().traceId;
}
