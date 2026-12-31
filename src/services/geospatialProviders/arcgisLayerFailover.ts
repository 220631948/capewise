/**
 * ============================================================
 * FILE: src/services/geospatialProviders/arcgisLayerFailover.ts
 * PURPOSE:
 *   Framework-free sequential multi-host failover client for querying
 *   ArcGIS FeatureServer/MapServer layer query endpoints with per-request
 *   timeout enforcement, response byte caps, HTTP-200 Esri error detection,
 *   and features array validation.
 *
 * RESPONSIBILITIES:
 *   - Query configured ArcGIS hosts sequentially until one returns a valid
 *     features array.
 *   - Enforce AbortController timeouts and guarantee timer cleanup.
 *   - Enforce per-caller maximum response byte limits before JSON parsing.
 *   - Detect HTTP-200 Esri `{ error: ... }` payloads as upstream failures.
 *   - Classify failures as `timeout`, `upstream_error`, or `invalid_response`
 *     with an optional diagnostic `errorMessage`.
 *
 * ARCHITECTURE ROLE:
 *   Pure-TypeScript shared geospatial transport helper consumed by municipal
 *   domain services (gridCapacityService.ts, developmentPipelineService.ts)
 *   and indirectly by framework-free agent-core tools.
 *
 * KEY ELEMENTS:
 *   - ArcgisFailoverReason
 *   - ArcgisLayerFailoverOptions
 *   - ArcgisLayerFailoverOutcome
 *   - queryArcgisLayerWithFailover()
 *
 * DEPENDENCIES:
 *   - Standard Fetch API, URLSearchParams, URL, AbortController only.
 *
 * DATA FLOW:
 *   Input:  ArcgisLayerFailoverOptions { layerId, params, hosts, timeoutMs, maxResponseBytes, fetchImpl }
 *   Output: ArcgisLayerFailoverOutcome<TFeature>
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Extracted from gridCapacityService.ts and developmentPipelineService.ts.
 *   - 2026-12-31: Report exceededTransferLimit from top-level Esri JSON and GeoJSON properties for paginated callers.
 *
 * AI AGENT NOTES:
 *   - Keep free of Express, Firebase, and Node Buffer-only imports so
 *     src/agent-core/tools/* remains framework-free.
 * ============================================================
 */

export type ArcgisFailoverReason = 'timeout' | 'upstream_error' | 'invalid_response';

export interface ArcgisLayerFailoverOptions {
  layerId: number;
  params: URLSearchParams;
  hosts: readonly string[];
  timeoutMs: number;
  maxResponseBytes: number;
  fetchImpl: typeof fetch;
}

export interface ArcgisLayerFailoverOutcome<TFeature = unknown> {
  ok: boolean;
  features: TFeature[];
  exceededTransferLimit: boolean;
  reason?: ArcgisFailoverReason;
  errorMessage?: string;
}

function hasExceededTransferLimit(payload: {
  exceededTransferLimit?: unknown;
  properties?: unknown;
}): boolean {
  if (payload.exceededTransferLimit === true) return true;
  if (
    payload.properties &&
    typeof payload.properties === 'object' &&
    (payload.properties as { exceededTransferLimit?: unknown }).exceededTransferLimit === true
  ) {
    return true;
  }
  return false;
}

function safeHostname(host: string): string {
  try {
    return new URL(host).hostname;
  } catch {
    return host;
  }
}

function formatEsriError(error: unknown): string {
  if (error && typeof error === 'object') {
    const esriError = error as { code?: number; message?: string };
    return esriError.message ?? `Esri error ${esriError.code ?? 'unknown'}`;
  }
  return String(error);
}

/**
 * Queries an ArcGIS layer sequentially across configured hosts, failing over
 * on transport errors, timeouts, non-2xx HTTP statuses, oversized responses,
 * malformed JSON, HTTP-200 Esri error payloads, or missing features arrays.
 */
export async function queryArcgisLayerWithFailover<TFeature = unknown>(
  options: ArcgisLayerFailoverOptions,
): Promise<ArcgisLayerFailoverOutcome<TFeature>> {
  const { layerId, params, hosts, timeoutMs, maxResponseBytes, fetchImpl } = options;
  let lastReason: ArcgisFailoverReason = 'upstream_error';
  let lastMessage = 'All City of Cape Town hosts failed.';

  for (const host of hosts) {
    const url = `${host}/${layerId}/query?${params.toString()}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res.ok) {
        lastReason = 'upstream_error';
        lastMessage = `HTTP ${res.status} from ${safeHostname(host)}`;
        continue;
      }
      const text = await res.text();
      if (text.length > maxResponseBytes) {
        lastReason = 'invalid_response';
        lastMessage = 'Response exceeded maximum byte limit.';
        continue;
      }
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        lastReason = 'invalid_response';
        lastMessage = 'Malformed JSON response from upstream register.';
        continue;
      }
      if (!json || typeof json !== 'object') {
        lastReason = 'invalid_response';
        lastMessage = 'Unexpected response shape from upstream register.';
        continue;
      }
      const payload = json as {
        error?: unknown;
        features?: unknown;
        exceededTransferLimit?: unknown;
        properties?: unknown;
      };
      // Esri ArcGIS frequently signals errors inside HTTP 200 JSON bodies.
      if (payload.error) {
        lastReason = 'upstream_error';
        lastMessage = formatEsriError(payload.error);
        continue;
      }
      if (!Array.isArray(payload.features)) {
        lastReason = 'invalid_response';
        lastMessage = 'Missing features array in upstream response.';
        continue;
      }
      return {
        ok: true,
        features: payload.features as TFeature[],
        exceededTransferLimit: hasExceededTransferLimit(payload),
      };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      lastReason = isAbort ? 'timeout' : 'upstream_error';
      lastMessage = err instanceof Error ? err.message : String(err);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    ok: false,
    features: [],
    exceededTransferLimit: false,
    reason: lastReason,
    errorMessage: lastMessage,
  };
}
