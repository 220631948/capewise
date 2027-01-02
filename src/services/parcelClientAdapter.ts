/**
 * ============================================================
 * FILE: src/services/parcelClientAdapter.ts
 * PURPOSE:
 *   Shared internal browser adapter for parcel-intelligence HTTP clients:
 *   ErfRecord identity extraction, lazy Firebase token lookup, bounded
 *   AbortController JSON requests, guest /summary previews, and HTTP outcome
 *   mapping. Zero server-only or geotiff imports.
 * ============================================================
 */

import type { ErfRecord } from '@/types/spatial';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '@/utils/coordinateGuards';

export interface ExtractParcelSg26Options {
  includeFeatureId?: boolean;
  includeShortKeys?: boolean;
  includePropertyId?: boolean;
  uppercase?: boolean;
  validate?: (value: string) => boolean;
}

export interface ExtractParcelCenterOptions {
  includeLngLatArray?: boolean;
}

export interface BoundedJsonFetchOptions {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  fetchImpl?: typeof fetch;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface BoundedJsonFetchResult<TBody = Record<string, unknown>> {
  ok: boolean;
  status: number;
  body: TBody | null;
  response: Response | null;
  timedOut: boolean;
  aborted: boolean;
  error: unknown;
}

export type GuestPreviewOutcome<TSummary> =
  | { kind: 'preview'; summary: TSummary }
  | { kind: 'unauthorized' };

export type GuestOrAuthedParcelOutcome<TResult, TSummary> =
  | { kind: 'ok'; result: TResult }
  | { kind: 'preview'; summary: TSummary }
  | { kind: 'unavailable'; result: TResult }
  | { kind: 'unauthorized' }
  | { kind: 'forbidden' }
  | { kind: 'offline' }
  | { kind: 'error'; status: number | null; message: string };

export interface MapParcelHttpOutcomeOptions<TOutcome, TBody> {
  accept2xx?: boolean;
  onOk: (body: TBody | null) => TOutcome | null;
  mapUnavailable?: (status: number, body: TBody | null) => TOutcome | null;
  onUnauthorized?: (body: TBody | null) => TOutcome;
  onForbidden?: (body: TBody | null) => TOutcome;
  formatErrorMessage: (status: number, body: TBody | null) => string;
}

export function extractTrimmedString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

export function extractPositiveNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

export function extractPositiveInt(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(parsed) && Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function extractParcelSg26(
  feature: ErfRecord,
  options: ExtractParcelSg26Options = {},
): string | null {
  const anyFeat = feature as unknown as Record<string, unknown>;
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const candidates: unknown[] = [anyFeat.sg26Code, anyFeat.SG26_CODE];

  if (options.includeShortKeys) candidates.push(anyFeat.sg26, anyFeat.SG26);
  candidates.push(props.sg26Code, props.SG26_CODE);
  if (options.includeShortKeys) candidates.push(props.sg26, props.SG26);
  if (options.includePropertyId) candidates.push(feature.propertyId);
  if (options.includeFeatureId !== false) candidates.push(feature.id);

  for (const candidate of candidates) {
    const trimmed = extractTrimmedString(candidate);
    if (!trimmed) continue;
    const normalized = options.uppercase ? trimmed.toUpperCase() : trimmed;
    if (options.validate && !options.validate(normalized)) continue;
    return normalized;
  }
  return null;
}

export function extractParcelCenter(
  feature: ErfRecord,
  options: ExtractParcelCenterOptions = {},
): [number, number] | null {
  const anyFeat = feature as unknown as Record<string, unknown>;
  const centerCandidate =
    anyFeat.center ??
    (anyFeat.centroidLng !== undefined && anyFeat.centroidLat !== undefined
      ? [anyFeat.centroidLng, anyFeat.centroidLat]
      : options.includeLngLatArray && Array.isArray(anyFeat.lngLat)
        ? anyFeat.lngLat
        : null);
  return extractValidLngLat(centerCandidate, NULL_ISLAND_EPSILON_1E4);
}

export async function getDefaultFirebaseIdToken(): Promise<string | null> {
  try {
    const { auth } = await import('@/lib/firebase');
    return (await auth.currentUser?.getIdToken()) ?? null;
  } catch {
    return null;
  }
}

export async function fetchBoundedJson<TBody = Record<string, unknown>>(
  options: BoundedJsonFetchOptions,
): Promise<BoundedJsonFetchResult<TBody>> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (options.signal?.aborted) {
    controller.abort();
  } else {
    options.signal?.addEventListener('abort', onExternalAbort, { once: true });
  }

  let response: Response;
  try {
    const init: RequestInit = { method: options.method ?? 'GET', signal: controller.signal };
    if (options.headers) init.headers = options.headers;
    if (options.body !== undefined) init.body = options.body;
    response = await fetchImpl(options.url, init);
  } catch (error) {
    return {
      ok: false,
      status: 0,
      body: null,
      response: null,
      timedOut: timedOut || (controller.signal.aborted && !options.signal?.aborted),
      aborted: controller.signal.aborted,
      error,
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }

  let body: TBody | null = null;
  try {
    body = (await response.json()) as TBody;
  } catch {
    body = null;
  }
  return {
    ok: true,
    status: response.status,
    body,
    response,
    timedOut: false,
    aborted: false,
    error: null,
  };
}

export async function fetchGuestPreviewSummary<
  TSummary extends { evidenceTier?: string },
>(options: {
  url: string;
  fetchImpl?: typeof fetch;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<GuestPreviewOutcome<TSummary>> {
  const fetched = await fetchBoundedJson<{ data?: TSummary }>({
    url: options.url,
    method: 'GET',
    headers: { Accept: 'application/json' },
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs,
    signal: options.signal,
  });
  if (!fetched.ok || fetched.status !== 200) return { kind: 'unauthorized' };
  const summary = fetched.body?.data;
  if (!summary || summary.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
    return { kind: 'unauthorized' };
  }
  return { kind: 'preview', summary };
}

export function mapStandardFetchFailure(
  result: { timedOut: boolean },
  timeoutMessage: string,
): { kind: 'error'; status: 504; message: string } | { kind: 'offline' } {
  return result.timedOut
    ? { kind: 'error', status: 504, message: timeoutMessage }
    : { kind: 'offline' };
}

export function isEvidenceTierUnavailable(
  status: number,
  body: { data?: { evidenceTier?: string } } | null,
): boolean {
  return (status === 502 || status === 504) && body?.data?.evidenceTier === 'UPSTREAM_UNAVAILABLE';
}

export function mapParcelHttpOutcome<TOutcome, TBody = Record<string, unknown>>(
  status: number,
  body: TBody | null,
  options: MapParcelHttpOutcomeOptions<TOutcome, TBody>,
): TOutcome {
  const isOkStatus = options.accept2xx ? status >= 200 && status < 300 : status === 200;
  if (isOkStatus) {
    const okOutcome = options.onOk(body);
    if (okOutcome !== null) return okOutcome;
  }
  if (options.mapUnavailable) {
    const unavailableOutcome = options.mapUnavailable(status, body);
    if (unavailableOutcome !== null) return unavailableOutcome;
  }
  if (status === 401) {
    return options.onUnauthorized ? options.onUnauthorized(body) : ({ kind: 'unauthorized' } as TOutcome);
  }
  if (status === 403) {
    return options.onForbidden ? options.onForbidden(body) : ({ kind: 'forbidden' } as TOutcome);
  }
  return { kind: 'error', status, message: options.formatErrorMessage(status, body) } as TOutcome;
}

export async function fetchParcelWithGuestPreview<
  TResult extends { evidenceTier?: string },
  TSummary extends { evidenceTier?: string },
>(options: {
  url: string;
  summaryUrl: string;
  deps: {
    fetchImpl?: typeof fetch;
    getToken?: () => Promise<string | null>;
    timeoutMs?: number;
    signal?: AbortSignal;
  };
  defaultTimeoutMs: number;
  timeoutMessage: string;
  failurePrefix: string;
}): Promise<GuestOrAuthedParcelOutcome<TResult, TSummary>> {
  const timeoutMs = options.deps.timeoutMs ?? options.defaultTimeoutMs;
  const token = await (options.deps.getToken ?? getDefaultFirebaseIdToken)();
  const trimmedToken = token?.trim() ?? '';

  if (!trimmedToken) {
    return fetchGuestPreviewSummary<TSummary>({
      url: options.summaryUrl,
      fetchImpl: options.deps.fetchImpl,
      timeoutMs,
      signal: options.deps.signal,
    });
  }

  const fetched = await fetchBoundedJson<{ data?: TResult; message?: string }>({
    url: options.url,
    method: 'GET',
    headers: { Accept: 'application/json', Authorization: `Bearer ${trimmedToken}` },
    fetchImpl: options.deps.fetchImpl,
    timeoutMs,
    signal: options.deps.signal,
  });

  if (!fetched.ok) return mapStandardFetchFailure(fetched, options.timeoutMessage);

  return mapParcelHttpOutcome<
    GuestOrAuthedParcelOutcome<TResult, TSummary>,
    { data?: TResult; message?: string }
  >(fetched.status, fetched.body, {
    onOk: (body) => (body?.data ? { kind: 'ok', result: body.data } : null),
    mapUnavailable: (status, body) =>
      isEvidenceTierUnavailable(status, body) && body?.data
        ? { kind: 'unavailable', result: body.data }
        : null,
    formatErrorMessage: (status, body) =>
      body?.message ?? `${options.failurePrefix} (HTTP ${status}).`,
  });
}
