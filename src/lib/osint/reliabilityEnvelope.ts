/**
 * ============================================================
 * FILE: src/lib/osint/reliabilityEnvelope.ts
 * PURPOSE:
 *   Shared, framework-free OSINT reliability and provenance envelope,
 *   timeout-bounded fetch wrapper, upstream health probe utility, and
 *   structured error normalizer for CapeWise geospatial providers,
 *   agent tools, server routes, and map components.
 *
 * RESPONSIBILITIES:
 *   - Define canonical OSINT statuses ('ok' | 'empty' | 'degraded' | 'unavailable')
 *     and measurement states ('measured' | 'unmeasured' | 'empty' | 'unavailable')
 *   - Wrap injected or global fetch with AbortSignal timeouts and structured errors
 *   - Probe one or more upstream mirrors with real measured latency
 *   - Convert DataGovernor GovernedResponse payloads into unified envelopes
 *   - Parse HTTP 503 / upstream error payloads consistently for UI banners
 *
 * ARCHITECTURE ROLE:
 *   Pure TypeScript leaf module imported by src/services/geospatialProviders/,
 *   src/agent-core/tools/, src/services/PropertySpatialContextService.ts,
 *   src/components/map/, and server.ts. Zero Express or Firebase imports.
 *
 * KEY ELEMENTS:
 *   - OsintStatus, OsintMeasurementState, OsintProvenance, OsintErrorDetail
 *   - OsintReliabilityEnvelope<T>
 *   - OsintUpstreamError
 *   - fetchWithOsintTimeout()
 *   - probeUpstreamHealth()
 *   - createOkEnvelope(), createEmptyEnvelope(), createDegradedEnvelope(), createUnavailableEnvelope()
 *   - envelopeFromGovernedResponse()
 *   - parseOsintErrorResponse()
 *
 * DEPENDENCIES:
 *   - None at runtime (pure TypeScript / Web Fetch & AbortSignal APIs)
 *
 * DATA FLOW:
 *   Input:
 *     Upstream URLs, injected fetch implementations, GovernedResponse objects, or HTTP responses
 *   Output:
 *     OsintReliabilityEnvelope<T>, ProviderHealthStatus, or structured OsintUpstreamError
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to standardize error propagation, provenance tracking,
 *     and timeout enforcement across all OSINT providers and widgets.
 *
 * AI AGENT NOTES:
 *   - Keep strictly free of Express, Firebase, and Node-only imports so
 *     src/agent-core/ and browser Vite bundles remain standalone.
 *   - Never fabricate latencyMs or synthetic metric values when upstream fails.
 * ============================================================
 */

export type OsintStatus = 'ok' | 'empty' | 'degraded' | 'unavailable';

export type OsintMeasurementState =
  | 'measured'
  | 'unmeasured'
  | 'empty'
  | 'unavailable';

export type OsintLifecycleState =
  | 'LIVE'
  | 'RECENT'
  | 'CACHED'
  | 'STALE'
  | 'STATIC'
  | 'SIMULATED'
  | 'UNAVAILABLE';

export interface OsintProvenance {
  providerId: string;
  source: string;
  sourceUrl?: string;
  attribution: string;
  license?: string;
  retrievedAt: string;
  lifecycleState?: OsintLifecycleState;
  fromCache?: boolean;
  latencyMs?: number;
}

export interface OsintErrorDetail {
  code: string;
  message: string;
  statusCode?: number;
  retryable?: boolean;
  endpoint?: string;
}

export interface OsintReliabilityEnvelope<T> {
  status: OsintStatus;
  measurementState: OsintMeasurementState;
  data: T | null;
  provenance: OsintProvenance;
  error?: OsintErrorDetail;
  warnings?: string[];
}

export interface OsintHealthProbeResult {
  status: 'ready' | 'unconfigured' | 'offline' | 'degraded';
  message: string;
  lastChecked: string;
  latencyMs?: number;
  details?: Record<string, unknown>;
}

export class OsintUpstreamError extends Error {
  public readonly code: string;
  public readonly statusCode?: number;
  public readonly providerId?: string;
  public readonly endpoint?: string;
  public readonly retryable: boolean;

  public constructor(
    message: string,
    options: {
      code: string;
      statusCode?: number;
      providerId?: string;
      endpoint?: string;
      retryable?: boolean;
      cause?: unknown;
    }
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'OsintUpstreamError';
    this.code = options.code;
    this.statusCode = options.statusCode;
    this.providerId = options.providerId;
    this.endpoint = options.endpoint;
    this.retryable = options.retryable ?? true;
  }
}

export interface FetchWithOsintTimeoutOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  providerId?: string;
  endpoint?: string;
  throwOnHttpError?: boolean;
}

function buildCombinedSignal(
  timeoutMs: number,
  callerSignal?: AbortSignal
): { signal: AbortSignal; cleanup: () => void; didTimeout: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  const onCallerAbort = () => {
    controller.abort(callerSignal?.reason);
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      clearTimeout(timer);
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    },
    didTimeout: () => timedOut,
  };
}

/**
 * Wraps fetch (injected or global) with a bounded AbortSignal timeout and
 * structured OsintUpstreamError reporting.
 */
export async function fetchWithOsintTimeout(
  input: string | URL,
  init: RequestInit = {},
  options: FetchWithOsintTimeoutOptions = {}
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? 8000;
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const endpoint = options.endpoint ?? String(input);
  const combined = buildCombinedSignal(timeoutMs, options.signal ?? init.signal ?? undefined);

  try {
    const response = await fetchFn(input, {
      ...init,
      signal: combined.signal,
    });

    if (options.throwOnHttpError && !response.ok) {
      throw new OsintUpstreamError(
        `${options.providerId ?? 'osint'} upstream returned HTTP ${response.status}`,
        {
          code: response.status === 429 ? 'OSINT_RATE_LIMITED' : 'OSINT_UPSTREAM_HTTP_ERROR',
          statusCode: response.status,
          providerId: options.providerId,
          endpoint,
          retryable: response.status >= 500 || response.status === 429,
        }
      );
    }

    return response;
  } catch (err: unknown) {
    if (err instanceof OsintUpstreamError) {
      throw err;
    }

    if (combined.didTimeout()) {
      throw new OsintUpstreamError(
        `${options.providerId ?? 'osint'} request timed out after ${timeoutMs}ms`,
        {
          code: 'OSINT_TIMEOUT',
          providerId: options.providerId,
          endpoint,
          retryable: true,
          cause: err,
        }
      );
    }

    if (options.signal?.aborted || init.signal?.aborted) {
      throw new OsintUpstreamError(
        `${options.providerId ?? 'osint'} request was aborted`,
        {
          code: 'OSINT_ABORTED',
          providerId: options.providerId,
          endpoint,
          retryable: false,
          cause: err,
        }
      );
    }

    const message = err instanceof Error ? err.message : String(err);
    throw new OsintUpstreamError(
      `${options.providerId ?? 'osint'} upstream request failed: ${message}`,
      {
        code: 'OSINT_NETWORK_ERROR',
        providerId: options.providerId,
        endpoint,
        retryable: true,
        cause: err,
      }
    );
  } finally {
    combined.cleanup();
  }
}

export interface ProbeUpstreamHealthOptions {
  providerId: string;
  providerName: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  method?: 'GET' | 'HEAD' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  okMessage?: string;
  /** When true, probe all endpoints in parallel and report degraded if only a subset succeed. */
  probeAll?: boolean;
}

/**
 * Probes one or more upstream endpoints/mirrors with real latency measurement.
 * Never fabricates ready status or latency when endpoints are unreachable.
 */
export async function probeUpstreamHealth(
  endpoints: readonly string[],
  options: ProbeUpstreamHealthOptions
): Promise<OsintHealthProbeResult> {
  const checkedAt = new Date().toISOString();
  if (endpoints.length === 0) {
    return {
      status: 'unconfigured',
      message: `${options.providerName} has no configured upstream endpoints`,
      lastChecked: checkedAt,
    };
  }

  const probeOne = async (endpoint: string): Promise<{
    endpoint: string;
    ok: boolean;
    statusCode?: number;
    latencyMs?: number;
    error?: string;
  }> => {
    const started = Date.now();
    try {
      const response = await fetchWithOsintTimeout(
        endpoint,
        {
          method: options.method ?? 'GET',
          headers: options.headers ?? { Accept: 'application/json, text/plain;q=0.9' },
          body: options.body,
        },
        {
          timeoutMs: options.timeoutMs ?? 5000,
          fetchImpl: options.fetchImpl,
          providerId: options.providerId,
          endpoint,
        }
      );
      const latencyMs = Math.max(0, Date.now() - started);
      if (response.ok) {
        return {
          endpoint,
          ok: true,
          statusCode: response.status,
          latencyMs,
        };
      }
      return {
        endpoint,
        ok: false,
        statusCode: response.status,
        latencyMs,
        error: `HTTP ${response.status}`,
      };
    } catch (err: unknown) {
      return {
        endpoint,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  };

  if (options.probeAll) {
    const mirrorResults = await Promise.all(endpoints.map((ep) => probeOne(ep)));
    const healthy = mirrorResults.filter((m) => m.ok);
    const totalCount = endpoints.length;

    if (healthy.length === totalCount) {
      return {
        status: 'ready',
        latencyMs: healthy[0]?.latencyMs,
        message: options.okMessage ?? `All ${totalCount} ${options.providerName} mirrors operational`,
        lastChecked: checkedAt,
        details: {
          activeEndpoint: healthy[0]?.endpoint,
          mirrorsChecked: mirrorResults.length,
          mirrorResults,
        },
      };
    }

    if (healthy.length > 0) {
      return {
        status: 'degraded',
        latencyMs: healthy[0]?.latencyMs,
        message: `${healthy.length}/${totalCount} ${options.providerName} mirrors operational`,
        lastChecked: checkedAt,
        details: {
          activeEndpoint: healthy[0]?.endpoint,
          mirrorsChecked: mirrorResults.length,
          mirrorResults,
        },
      };
    }

    return {
      status: 'offline',
      message: `${options.providerName} unreachable across ${totalCount} endpoint(s): ${mirrorResults[0]?.error ?? 'network failure'}`,
      lastChecked: checkedAt,
      details: {
        mirrorsChecked: mirrorResults.length,
        mirrorResults,
      },
    };
  }

  const mirrorResults: Array<{
    endpoint: string;
    ok: boolean;
    statusCode?: number;
    latencyMs?: number;
    error?: string;
  }> = [];

  for (let i = 0; i < endpoints.length; i++) {
    const endpoint = endpoints[i];
    const result = await probeOne(endpoint);
    mirrorResults.push(result);

    if (result.ok) {
      return {
        status: i === 0 ? 'ready' : 'degraded',
        latencyMs: result.latencyMs,
        message:
          i === 0
            ? (options.okMessage ?? `${options.providerName} operational`)
            : `${options.providerName} operational via fallback mirror (${endpoint})`,
        lastChecked: checkedAt,
        details: {
          activeEndpoint: endpoint,
          mirrorsChecked: mirrorResults.length,
          mirrorResults,
        },
      };
    }
  }

  const anyHttpResponse = mirrorResults.find((m) => typeof m.statusCode === 'number');
  if (anyHttpResponse) {
    return {
      status: 'degraded',
      latencyMs: anyHttpResponse.latencyMs,
      message: `${options.providerName} returned HTTP ${anyHttpResponse.statusCode} across checked mirrors`,
      lastChecked: checkedAt,
      details: {
        mirrorsChecked: mirrorResults.length,
        mirrorResults,
      },
    };
  }

  return {
    status: 'offline',
    message: `${options.providerName} unreachable across ${endpoints.length} endpoint(s): ${mirrorResults[0]?.error ?? 'network failure'}`,
    lastChecked: checkedAt,
    details: {
      mirrorsChecked: mirrorResults.length,
      mirrorResults,
    },
  };
}

export function createOkEnvelope<T>(
  data: T,
  provenance: OsintProvenance,
  measurementState: 'measured' | 'unmeasured' = 'measured',
  warnings?: string[]
): OsintReliabilityEnvelope<T> {
  return {
    status: 'ok',
    measurementState,
    data,
    provenance,
    ...(warnings && warnings.length > 0 ? { warnings } : {}),
  };
}

export function createEmptyEnvelope<T>(
  data: T | null,
  provenance: OsintProvenance,
  warnings?: string[]
): OsintReliabilityEnvelope<T> {
  return {
    status: 'empty',
    measurementState: 'empty',
    data,
    provenance,
    ...(warnings && warnings.length > 0 ? { warnings } : {}),
  };
}

export function createDegradedEnvelope<T>(
  data: T | null,
  provenance: OsintProvenance,
  error?: OsintErrorDetail,
  measurementState: OsintMeasurementState = 'measured',
  warnings?: string[]
): OsintReliabilityEnvelope<T> {
  return {
    status: 'degraded',
    measurementState,
    data,
    provenance,
    ...(error ? { error } : {}),
    ...(warnings && warnings.length > 0 ? { warnings } : {}),
  };
}

export function createUnavailableEnvelope<T>(
  provenance: OsintProvenance,
  error: OsintErrorDetail
): OsintReliabilityEnvelope<T> {
  return {
    status: 'unavailable',
    measurementState: 'unavailable',
    data: null,
    provenance: {
      ...provenance,
      lifecycleState: 'UNAVAILABLE',
    },
    error,
  };
}

export interface GovernedLike<T> {
  data: T | null;
  state: OsintLifecycleState;
  retrievedAt: number;
  latencyMs: number;
  fromCache: boolean;
  error?: string;
  sourceAttribution?: string;
}

/**
 * Converts a DataGovernor GovernedResponse<T> into a unified OsintReliabilityEnvelope<T>.
 */
export function envelopeFromGovernedResponse<T>(
  governed: GovernedLike<T> | null,
  meta: {
    providerId: string;
    source: string;
    attribution: string;
    license?: string;
    sourceUrl?: string;
    fallbackError?: string;
    isUnmeasured?: (data: T) => boolean;
    isEmpty?: (data: T) => boolean;
  }
): OsintReliabilityEnvelope<T> {
  const retrievedAt = governed
    ? new Date(governed.retrievedAt).toISOString()
    : new Date().toISOString();

  const baseProvenance: OsintProvenance = {
    providerId: meta.providerId,
    source: meta.source,
    sourceUrl: meta.sourceUrl,
    attribution: governed?.sourceAttribution ?? meta.attribution,
    license: meta.license,
    retrievedAt,
    lifecycleState: governed?.state ?? 'UNAVAILABLE',
    fromCache: governed?.fromCache ?? false,
    latencyMs: governed?.latencyMs,
  };

  if (!governed || governed.state === 'UNAVAILABLE' || governed.data === null) {
    return createUnavailableEnvelope<T>(baseProvenance, {
      code: 'OSINT_PROVIDER_UNAVAILABLE',
      message: governed?.error ?? meta.fallbackError ?? `${meta.source} is currently unavailable`,
      retryable: true,
    });
  }

  const data = governed.data;
  const empty = meta.isEmpty ? meta.isEmpty(data) : false;
  const unmeasured = meta.isUnmeasured ? meta.isUnmeasured(data) : false;

  if (governed.state === 'STALE') {
    return createDegradedEnvelope<T>(
      data,
      baseProvenance,
      governed.error
        ? {
            code: 'OSINT_SERVING_STALE_CACHE',
            message: governed.error,
            retryable: true,
          }
        : undefined,
      empty ? 'empty' : unmeasured ? 'unmeasured' : 'measured'
    );
  }

  if (empty) {
    return createEmptyEnvelope<T>(data, baseProvenance);
  }

  return createOkEnvelope<T>(
    data,
    baseProvenance,
    unmeasured ? 'unmeasured' : 'measured'
  );
}

export interface ParsedOsintClientStatus {
  status: OsintStatus;
  errorMessage: string | null;
  statusCode?: number;
}

/**
 * Normalizes HTTP response status and optional JSON envelope payload for UI widgets.
 */
export function parseOsintErrorResponse(
  response: Pick<Response, 'ok' | 'status'>,
  payload: unknown,
  fallbackUnavailableMessage: string
): ParsedOsintClientStatus {
  const body =
    payload && typeof payload === 'object'
      ? (payload as Record<string, unknown>)
      : null;

  const reliability =
    body?.reliability && typeof body.reliability === 'object'
      ? (body.reliability as Record<string, unknown>)
      : null;

  const rawStatus =
    typeof reliability?.status === 'string'
      ? reliability.status
      : typeof body?.status === 'string'
        ? body.status
        : null;

  const errorObj =
    reliability?.error && typeof reliability.error === 'object'
      ? (reliability.error as Record<string, unknown>)
      : null;

  const serverMessage =
    typeof errorObj?.message === 'string'
      ? errorObj.message
      : typeof body?.error === 'string'
        ? body.error
        : null;

  if (!response.ok || rawStatus === 'unavailable') {
    return {
      status: 'unavailable',
      errorMessage: serverMessage || fallbackUnavailableMessage,
      statusCode: response.status,
    };
  }

  if (rawStatus === 'degraded') {
    return {
      status: 'degraded',
      errorMessage: serverMessage,
      statusCode: response.status,
    };
  }

  if (rawStatus === 'empty') {
    return {
      status: 'empty',
      errorMessage: null,
      statusCode: response.status,
    };
  }

  return {
    status: 'ok',
    errorMessage: null,
    statusCode: response.status,
  };
}
