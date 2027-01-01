/**
 * ============================================================
 * FILE: src/registry/gisEndpoints.ts
 * PURPOSE:
 *   Single canonical registry of verified upstream GIS REST endpoints
 *   for City of Cape Town (CoCT ArcGIS Online org + esapqa /agsext/
 *   Theme_Based services) and Western Cape Government (WCG /server2/).
 *
 * RESPONSIBILITIES:
 *   - Export canonical base URLs and typed builders for CoCT AGOL,
 *     CoCT /agsext/rest/services/Theme_Based/ODP_SPLIT_*, and WCG /server2/
 *   - Eliminate duplicate hardcoded municipal and provincial GIS URLs across
 *     openDataCatalogService, WesternCapeProvider, OdpAmenitySources, and
 *     mapLayerRegistry
 *   - Remain zero-dependency so both browser bundles and Node CLI verification
 *     scripts can import it without pulling in map or UI libraries
 *
 * ARCHITECTURE ROLE:
 *   Authoritative upstream endpoint source of truth consumed by:
 *   - src/services/openDataCatalogService.ts
 *   - src/services/geospatialProviders/WesternCapeProvider.ts
 *   - src/services/geospatialProviders/CityOfCapeTownProvider.ts
 *   - src/sources/OdpAmenitySources.ts
 *   - src/registry/mapLayerRegistry.ts
 *   - scripts/verify-open-data-catalog.ts
 *
 * KEY ELEMENTS:
 *   - COCT_AGOL_ORG_BASE, COCT_AGOL_SERVICES_CATALOG_URL
 *   - COCT_AGOL_CATALOG_MATCHERS, selectCoctCatalogServices, resolveCoctHubServiceUrl, resetCoctCatalogCache
 *   - COCT_AGSEXT_THEME_BASE, WCG_SERVER2_BASE, WCG_HEALTH_PROBE_URL
 *   - COCT_AGOL_SERVICES, COCT_AGOL_LAYERS
 *   - COCT_ODP_SPLIT_SERVERS, COCT_ODP_LAYERS
 *   - WCG_SERVICES
 *
 * DEPENDENCIES:
 *   - None (zero external dependencies)
 *
 * DATA FLOW:
 *   Input: none (static canonical endpoint definitions) or live CoCT AGOL catalog JSON
 *   Output: Readonly endpoint descriptors, URL builder helpers, and cached resolved service URLs
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Registered CoCT Scenic Routes (ODP_SPLIT_6/FeatureServer/5)
 *     and Scenic Drives (ODP_SPLIT_12/FeatureServer/34) in COCT_ODP_LAYERS for
 *     parcel-level signage Area of Control screening.
 *   - 2026-12-31: Replaced dead ArcGIS Hub item ID lookups in resolveCoctHubServiceUrl
 *     with live COCT_AGOL_SERVICES_CATALOG_URL discovery, deterministic tie-breaking,
 *     24-hour positive cache, 5-minute negative cache, single-flight coalescing, and
 *     structured fallback warnings.
 *   - 2026-12-30: Hardened CoCT catalog resolution in resolveCoctHubServiceUrl with
 *     redirect: 'manual' and 3xx/opaqueredirect fallback to staticFallbackUrl.
 *   - 2026-12-29: Created to consolidate drifted CoCT /agsext/ and WCG /server2/
 *     endpoints into a single registry and eliminate retired /arcgis/Hosted/ and
 *     /server/ paths.
 *   - 2026-12-31: Added per-attempt AbortController/timeout budgets to
 *     fetchWithCoctFailover so primary host hangs trip the 5-minute circuit
 *     breaker and retry the mirror cleanly while external caller aborts still
 *     propagate immediately.
 *   - 2026-12-31: Replaced invalid COCT_HUB_ITEM_IDS with verified live CoCT
 *     ArcGIS Online item IDs, added null short-circuiting, HTTP 200 json.error
 *     checks, 15-minute negative TTL caching, and resetResolvedHubUrlCache().
 *
 * AI AGENT NOTES:
 *   - Update upstream GIS migrations here first; do not duplicate raw
 *     esapqa.capetown.gov.za, gis.westerncape.gov.za, or services6.arcgis.com
 *     URLs in consumer modules.
 *   - All client requests to these endpoints must route through /api/proxy.
 * ============================================================
 */

export interface ArcGisLayerEndpoint {
  readonly serviceUrl: string;
  readonly layerId: number;
  readonly url: string;
}

export interface ArcGisMapServerExportEndpoint {
  readonly serviceUrl: string;
  readonly layerIds: readonly number[];
  readonly exportUrlTemplate: string;
}

/** City of Cape Town ArcGIS Online organization FeatureServer base. */
export const COCT_AGOL_ORG_BASE =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services';

/** City of Cape Town ArcGIS Online REST services directory probe URL. */
export const COCT_AGOL_SERVICES_CATALOG_URL = `${COCT_AGOL_ORG_BASE}?f=json`;

/** City of Cape Town public Theme_Based ArcGIS Server base (/agsext/). */
export const COCT_AGSEXT_THEME_BASE =
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based';

/** Failover mirror for City of Cape Town public Theme_Based ArcGIS Server (/agsext/). */
export const COCT_AGSEXT_FAILOVER_BASE =
  'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based';

export type CoctHubItemKey =
  | 'serviceRequests'
  | 'suburbElectricityBilling'
  | 'suburbWaterBilling'
  | 'valuations2022_2025'
  | 'buildingPlans'
  | 'propertyDisposals';

/**
 * Verified City of Cape Town ArcGIS Online item IDs for the 6 date-stamped
 * datasets. Runtime discovery queries `COCT_AGOL_SERVICES_CATALOG_URL` via
 * `COCT_AGOL_CATALOG_MATCHERS`; these IDs are retained for backwards-compatible
 * key typing and live Hub item drift probes.
 */
export const COCT_HUB_ITEM_IDS: Readonly<Record<CoctHubItemKey, string | null>> = Object.freeze({
  serviceRequests: 'da3b6d46845e4671bde500e8de7e1d3e',
  suburbElectricityBilling: 'f764cc3a7371414a914be4f64699618e',
  suburbWaterBilling: 'a3e3fda17c1e4ab8b94fa8cf3d2e2328',
  valuations2022_2025: 'a4c2a0c4bff74874b1c0e6105c50b516',
  buildingPlans: 'a9a32e2ecc074b318ee0ad136fb7e2af',
  propertyDisposals: '0ca31b7dbba247fda5660d26616f5dcc',
});

export type CoctCatalogDatasetKey = keyof typeof COCT_HUB_ITEM_IDS;

export interface CoctCatalogServiceEntry {
  readonly name: string;
  readonly type: string;
  readonly url?: string;
}

export interface CoctCatalogMatcher {
  readonly key: CoctCatalogDatasetKey;
  readonly pattern: RegExp;
  readonly excludePattern?: RegExp;
  readonly preferPattern?: RegExp;
}

export interface ResolvedCoctCatalogService {
  readonly name: string;
  readonly url: string;
}

/** Typed catalog matchers for all 6 date-stamped CoCT ArcGIS Online datasets. */
export const COCT_AGOL_CATALOG_MATCHERS: Readonly<Record<CoctCatalogDatasetKey, CoctCatalogMatcher>> =
  Object.freeze({
    serviceRequests: Object.freeze({
      key: 'serviceRequests',
      pattern: /^Service_Requests_/i,
      excludePattern: /(?:^|_)spatial$/i,
      preferPattern: /(?:_until_|_to_)/i,
    }),
    suburbElectricityBilling: Object.freeze({
      key: 'suburbElectricityBilling',
      pattern: /^Suburb_Level_Electricity_Billing_/i,
    }),
    suburbWaterBilling: Object.freeze({
      key: 'suburbWaterBilling',
      pattern: /^Suburb_Level_Water_Billing_/i,
    }),
    valuations2022_2025: Object.freeze({
      key: 'valuations2022_2025',
      pattern: /^Valuations?_Suburbs?_/i,
    }),
    buildingPlans: Object.freeze({
      key: 'buildingPlans',
      pattern: /^Building_Plan_Approvals_/i,
    }),
    propertyDisposals: Object.freeze({
      key: 'propertyDisposals',
      pattern: /^Property_Disposals_/i,
    }),
  });

export const COCT_CATALOG_POSITIVE_TTL_MS = 24 * 60 * 60 * 1000;
export const COCT_CATALOG_NEGATIVE_TTL_MS = 5 * 60 * 1000;
const COCT_CATALOG_FETCH_TIMEOUT_MS = 3_500;

const COCT_AGOL_ORG_PREFIX_RE =
  /^https:\/\/services6\.arcgis\.com\/nyYfO9SxHU2ChQd9\/(?:arcgis|ArcGIS)\/rest\/services\//;
const COCT_AGOL_FEATURE_SERVER_URL_RE =
  /^https:\/\/services6\.arcgis\.com\/nyYfO9SxHU2ChQd9\/arcgis\/rest\/services\/[^/?#]+\/FeatureServer$/;

const MONTH_NAME_TO_NUMBER: Readonly<Record<string, number>> = Object.freeze({
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
});

const COCT_FAILOVER_COOLDOWN_MS = 5 * 60 * 1000;
let esapqaCircuitOpenUntilMs = 0;
let citymapsCircuitOpenUntilMs = 0;

/** Returns the active Theme_Based base URL, switching to citymaps during the 5-minute failover window. */
export function getActiveCoctThemeBase(nowMs = Date.now()): string {
  return nowMs < esapqaCircuitOpenUntilMs
    ? COCT_AGSEXT_FAILOVER_BASE
    : COCT_AGSEXT_THEME_BASE;
}

/** Trips or resets the esapqa <-> citymaps 5-minute circuit breaker. */
export function tripCoctEsapqaFailover(nowMs = Date.now()): void {
  esapqaCircuitOpenUntilMs = nowMs + COCT_FAILOVER_COOLDOWN_MS;
}

/** Trips the 5-minute circuit breaker for citymaps.capetown.gov.za. */
export function tripCoctCitymapsFailover(nowMs = Date.now()): void {
  citymapsCircuitOpenUntilMs = nowMs + COCT_FAILOVER_COOLDOWN_MS;
}

/** Trips the 5-minute circuit breaker for whichever CoCT host matches `url`. */
export function tripCoctHostFailover(url: string, nowMs = Date.now()): void {
  if (url.startsWith(COCT_AGSEXT_THEME_BASE)) {
    tripCoctEsapqaFailover(nowMs);
  } else if (url.startsWith(COCT_AGSEXT_FAILOVER_BASE)) {
    tripCoctCitymapsFailover(nowMs);
  }
}

/** Returns true if the CoCT host for `url` is currently inside its 5-minute failover cooldown. */
export function isCoctHostCircuitOpen(url: string, nowMs = Date.now()): boolean {
  if (url.startsWith(COCT_AGSEXT_THEME_BASE)) {
    return nowMs < esapqaCircuitOpenUntilMs;
  }
  if (url.startsWith(COCT_AGSEXT_FAILOVER_BASE)) {
    return nowMs < citymapsCircuitOpenUntilMs;
  }
  return false;
}

/**
 * Orders candidate CoCT host URLs so hosts with closed circuits are tried before
 * hosts currently inside their 5-minute failover cooldown.
 */
export function orderCoctHostsByCircuit(
  hosts: readonly string[],
  nowMs = Date.now(),
): string[] {
  const healthy: string[] = [];
  const coolingDown: string[] = [];
  for (const host of hosts) {
    if (isCoctHostCircuitOpen(host, nowMs)) {
      coolingDown.push(host);
    } else {
      healthy.push(host);
    }
  }
  return healthy.length > 0 ? [...healthy, ...coolingDown] : [...hosts];
}

export function resetCoctFailoverState(): void {
  esapqaCircuitOpenUntilMs = 0;
  citymapsCircuitOpenUntilMs = 0;
}

/** Backwards-compatible alias for `resetCoctCatalogCache()` (for unit tests). */
export function resetResolvedHubUrlCache(): void {
  resetCoctCatalogCache();
}

/** Rewrites an esapqa Theme_Based URL to its citymaps mirror (or vice-versa). */
export function getCoctFailoverMirrorUrl(url: string): string | null {
  if (url.startsWith(COCT_AGSEXT_THEME_BASE)) {
    return `${COCT_AGSEXT_FAILOVER_BASE}${url.slice(COCT_AGSEXT_THEME_BASE.length)}`;
  }
  if (url.startsWith(COCT_AGSEXT_FAILOVER_BASE)) {
    return `${COCT_AGSEXT_THEME_BASE}${url.slice(COCT_AGSEXT_FAILOVER_BASE.length)}`;
  }
  return null;
}

export interface CoctFailoverOptions extends RequestInit {
  /** Per-attempt timeout in milliseconds. Each mirror attempt gets its own fresh budget. */
  attemptTimeoutMs?: number;
  /** External caller abort signal. Aborting this exits immediately without failover. */
  callerSignal?: AbortSignal;
  /** Optional fetch implementation override (defaults to globalThis.fetch). */
  fetchImpl?: typeof fetch;
  /** Optional clock timestamp in ms for circuit-breaker evaluation (defaults to Date.now()). */
  nowMs?: number;
}

function createAbortError(name: 'AbortError' | 'TimeoutError', message: string): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException(message, name);
  }
  const err = new Error(message);
  err.name = name;
  return err;
}

function toAbortError(reason?: unknown): Error {
  if (reason instanceof Error && reason.name === 'AbortError') {
    return reason;
  }
  const message =
    typeof reason === 'string' && reason.length > 0
      ? reason
      : 'The operation was aborted.';
  return createAbortError('AbortError', message);
}

interface AttemptSignalHandle {
  signal: AbortSignal | undefined;
  cleanup: () => void;
}

/**
 * Combines an optional per-attempt timeout signal with an optional caller abort
 * signal using a per-attempt AbortController + timer that is always cleared in
 * `cleanup()` (and keeps the event loop alive while a timeout is pending).
 */
function createAttemptSignal(
  attemptTimeoutMs?: number,
  callerSignal?: AbortSignal,
): AttemptSignalHandle {
  const hasTimeout =
    typeof attemptTimeoutMs === 'number' &&
    Number.isFinite(attemptTimeoutMs) &&
    attemptTimeoutMs > 0;

  if (!hasTimeout) {
    return { signal: callerSignal, cleanup: () => {} };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(
      createAbortError('TimeoutError', `CoCT attempt timed out after ${attemptTimeoutMs}ms`),
    );
  }, attemptTimeoutMs);

  const onCallerAbort = () => {
    clearTimeout(timer);
    controller.abort(toAbortError(callerSignal?.reason));
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      onCallerAbort();
      return { signal: controller.signal, cleanup: () => clearTimeout(timer) };
    }
    callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    },
  };
}

async function hasEsriErrorBody(res: Response): Promise<boolean> {
  if (!res.ok || typeof res.clone !== 'function') {
    return false;
  }
  try {
    const text = await res.clone().text();
    if (!text || text.trimStart()[0] !== '{') {
      return false;
    }
    const parsed = JSON.parse(text) as { error?: unknown };
    return Boolean(parsed && typeof parsed === 'object' && parsed.error);
  } catch {
    return false;
  }
}

/**
 * Fetches a CoCT ArcGIS URL with automatic 5-minute esapqa <-> citymaps failover
 * on 5xx responses, HTTP-200 Esri `{ error }` payloads, network errors, or per-attempt
 * timeouts. External caller aborts exit immediately without tripping the circuit breaker
 * or failing over.
 */
export async function fetchWithCoctFailover(
  url: string,
  options?: CoctFailoverOptions,
  fetchImplArg?: typeof fetch,
  nowMsArg?: number,
  perAttemptTimeoutMs?: number,
): Promise<Response> {
  const {
    attemptTimeoutMs: optionsAttemptTimeoutMs,
    callerSignal: explicitCallerSignal,
    fetchImpl: optionsFetchImpl,
    nowMs: optionsNowMs,
    signal: initSignal,
    ...restInit
  } = options ?? {};

  const callerSignal = explicitCallerSignal ?? (initSignal ?? undefined);
  const fetchImpl = fetchImplArg ?? optionsFetchImpl ?? fetch;
  const nowMs = nowMsArg ?? optionsNowMs ?? Date.now();
  const attemptTimeoutMs = optionsAttemptTimeoutMs ?? perAttemptTimeoutMs;

  if (callerSignal?.aborted) {
    throw toAbortError(callerSignal.reason);
  }

  const runAttempt = async (targetUrl: string): Promise<Response> => {
    if (callerSignal?.aborted) {
      throw toAbortError(callerSignal.reason);
    }
    const { signal, cleanup } = createAttemptSignal(attemptTimeoutMs, callerSignal);
    const attemptInit: RequestInit =
      signal !== undefined ? { ...restInit, signal } : { ...restInit };
    try {
      return await fetchImpl(targetUrl, attemptInit);
    } finally {
      cleanup();
    }
  };

  const mirror = getCoctFailoverMirrorUrl(url);
  if (!mirror) {
    return runAttempt(url);
  }
  const primary =
    isCoctHostCircuitOpen(url, nowMs) && !isCoctHostCircuitOpen(mirror, nowMs)
      ? mirror
      : url;
  const secondary = primary === url ? mirror : url;

  try {
    const res = await runAttempt(primary);
    if ((res.status >= 500 && res.status <= 599) || (await hasEsriErrorBody(res))) {
      if (callerSignal?.aborted) {
        throw toAbortError(callerSignal.reason);
      }
      tripCoctHostFailover(primary, nowMs);
      return await runAttempt(secondary);
    }
    return res;
  } catch (err) {
    if (callerSignal?.aborted) {
      throw err instanceof Error ? err : toAbortError(callerSignal.reason);
    }
    tripCoctHostFailover(primary, nowMs);
    return await runAttempt(secondary);
  }
}

interface CoctCatalogCacheState {
  readonly status: 'ok' | 'error';
  readonly resolvedServices: ReadonlyMap<CoctCatalogDatasetKey, ResolvedCoctCatalogService>;
  readonly expiresAtMs: number;
  readonly emptyMatchExpiresAtMs: number;
  readonly errorReason: string | null;
}

let coctCatalogCache: CoctCatalogCacheState | null = null;
let coctCatalogInFlight: Promise<CoctCatalogCacheState> | null = null;

/** Resets the in-memory CoCT AGOL catalog cache and in-flight promise (for unit tests). */
export function resetCoctCatalogCache(): void {
  coctCatalogCache = null;
  coctCatalogInFlight = null;
}

function normalizeAndValidateCoctAgolServiceUrl(entry: CoctCatalogServiceEntry): string | null {
  const rawName = typeof entry.name === 'string' ? entry.name.trim() : '';
  if (!rawName || rawName.includes('/') || rawName.includes('..')) {
    return null;
  }

  let candidate: string;
  if (typeof entry.url === 'string' && entry.url.trim().length > 0) {
    const trimmed = entry.url.trim().replace(/\/+$/, '');
    if (!COCT_AGOL_ORG_PREFIX_RE.test(trimmed)) {
      return null;
    }
    candidate = trimmed.replace(COCT_AGOL_ORG_PREFIX_RE, `${COCT_AGOL_ORG_BASE}/`);
  } else {
    candidate = coctAgolFeatureServer(rawName);
  }

  if (candidate.includes('..') || !COCT_AGOL_FEATURE_SERVER_URL_RE.test(candidate)) {
    return null;
  }
  return candidate;
}

interface ParsedServiceRecency {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

function parseServiceRecency(name: string): ParsedServiceRecency {
  const tokens = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
  let bestYear = 0;
  let bestMonth = 0;
  let bestDay = 0;

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (/^20\d{2}$/.test(token)) {
      const year = Number(token);
      let month = 0;
      let day = 0;
      const prev = i > 0 ? tokens[i - 1].toLowerCase() : '';
      const prevMonth = MONTH_NAME_TO_NUMBER[prev];
      if (prevMonth) {
        month = prevMonth;
        const prevPrev = i > 1 ? tokens[i - 2] : '';
        if (/^\d{1,2}$/.test(prevPrev)) {
          const parsedDay = Number(prevPrev);
          if (parsedDay >= 1 && parsedDay <= 31) {
            day = parsedDay;
          }
        }
      }
      if (
        year > bestYear ||
        (year === bestYear && month > bestMonth) ||
        (year === bestYear && month === bestMonth && day > bestDay)
      ) {
        bestYear = year;
        bestMonth = month;
        bestDay = day;
      }
      continue;
    }

    const shortMonthYear = /^([A-Za-z]{3,9})(\d{2})$/.exec(token);
    if (shortMonthYear) {
      const month = MONTH_NAME_TO_NUMBER[shortMonthYear[1].toLowerCase()];
      if (month) {
        const year = 2000 + Number(shortMonthYear[2]);
        if (year > bestYear || (year === bestYear && month > bestMonth)) {
          bestYear = year;
          bestMonth = month;
          bestDay = 0;
        }
      }
    }
  }

  return { year: bestYear, month: bestMonth, day: bestDay };
}

function compareCatalogCandidates(
  a: ResolvedCoctCatalogService,
  b: ResolvedCoctCatalogService,
  matcher: CoctCatalogMatcher,
): number {
  if (matcher.preferPattern) {
    const aPreferred = matcher.preferPattern.test(a.name) ? 1 : 0;
    const bPreferred = matcher.preferPattern.test(b.name) ? 1 : 0;
    if (aPreferred !== bPreferred) {
      return bPreferred - aPreferred;
    }
  }

  const aRecency = parseServiceRecency(a.name);
  const bRecency = parseServiceRecency(b.name);
  if (aRecency.year !== bRecency.year) return bRecency.year - aRecency.year;
  if (aRecency.month !== bRecency.month) return bRecency.month - aRecency.month;
  if (aRecency.day !== bRecency.day) return bRecency.day - aRecency.day;

  if (a.name === b.name) return 0;
  return a.name > b.name ? -1 : 1;
}
/** Alias for resetCoctCatalogCache kept for backwards compatibility with tests. */
export function resetCoctHubUrlCache(): void {
  resetCoctCatalogCache();
}

/**
 * Deterministically selects the canonical FeatureServer for each of the 6
 * date-stamped CoCT AGOL datasets from a raw catalog `services` list.
 */
export function selectCoctCatalogServices(
  services: readonly CoctCatalogServiceEntry[],
): Map<CoctCatalogDatasetKey, ResolvedCoctCatalogService> {
  const validFeatureServers: ResolvedCoctCatalogService[] = [];
  for (const entry of services) {
    if (!entry || entry.type !== 'FeatureServer') continue;
    const normalizedUrl = normalizeAndValidateCoctAgolServiceUrl(entry);
    if (!normalizedUrl) continue;
    validFeatureServers.push({ name: entry.name.trim(), url: normalizedUrl });
  }

  const selected = new Map<CoctCatalogDatasetKey, ResolvedCoctCatalogService>();
  for (const matcher of Object.values(COCT_AGOL_CATALOG_MATCHERS)) {
    const candidates = validFeatureServers.filter(
      (svc) =>
        matcher.pattern.test(svc.name) &&
        (!matcher.excludePattern || !matcher.excludePattern.test(svc.name)),
    );
    if (candidates.length === 0) continue;
    candidates.sort((a, b) => compareCatalogCandidates(a, b, matcher));
    selected.set(matcher.key, candidates[0]);
  }
  return selected;
}

function emitCoctCatalogFallbackWarning(payload: {
  readonly event: 'coct_agol_catalog_fetch_failed' | 'coct_agol_catalog_key_fallback';
  readonly reason: string;
  readonly key?: CoctCatalogDatasetKey;
  readonly fallbackUrl?: string;
}): void {
  const record: Record<string, string | number> = {
    event: payload.event,
    reason: payload.reason,
    catalogUrl: COCT_AGOL_SERVICES_CATALOG_URL,
  };
  if (payload.key) record.key = payload.key;
  if (payload.fallbackUrl) record.fallbackUrl = payload.fallbackUrl;
  console.warn(JSON.stringify(record));
}

async function fetchAndParseCoctCatalog(
  fetchImpl: typeof fetch,
  nowMs: number,
): Promise<CoctCatalogCacheState> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), COCT_CATALOG_FETCH_TIMEOUT_MS);

  const makeErrorState = (reason: string): CoctCatalogCacheState => {
    emitCoctCatalogFallbackWarning({
      event: 'coct_agol_catalog_fetch_failed',
      reason,
    });
    return {
      status: 'error',
      resolvedServices: new Map(),
      expiresAtMs: nowMs + COCT_CATALOG_NEGATIVE_TTL_MS,
      emptyMatchExpiresAtMs: nowMs + COCT_CATALOG_NEGATIVE_TTL_MS,
      errorReason: reason,
    };
  };

  try {
    const res = await fetchImpl(COCT_AGOL_SERVICES_CATALOG_URL, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
      redirect: 'manual',
    });
    if (
      (res.status >= 300 && res.status < 400) ||
      res.type === 'opaqueredirect'
    ) {
      void res.body?.cancel().catch(() => {});
      return makeErrorState(
        res.type === 'opaqueredirect' ? 'opaqueredirect' : `redirect_${res.status}`,
      );
    }
    if (!res.ok) {
      return makeErrorState(`http_${res.status}`);
    }
    const json = (await res.json()) as {
      error?: { code?: number; message?: string };
      services?: unknown;
    };
    if (json && typeof json === 'object' && json.error) {
      return makeErrorState(`arcgis_error_${json.error.code ?? 'unknown'}`);
    }
    if (!json || typeof json !== 'object' || !Array.isArray(json.services)) {
      return makeErrorState('invalid_catalog_payload');
    }

    const entries = json.services.filter(
      (item): item is CoctCatalogServiceEntry =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as { name?: unknown }).name === 'string' &&
        typeof (item as { type?: unknown }).type === 'string',
    );
    const resolvedServices = selectCoctCatalogServices(entries);

    return {
      status: 'ok',
      resolvedServices,
      expiresAtMs: nowMs + COCT_CATALOG_POSITIVE_TTL_MS,
      emptyMatchExpiresAtMs: nowMs + COCT_CATALOG_NEGATIVE_TTL_MS,
      errorReason: null,
    };
  } catch {
    return makeErrorState(controller.signal.aborted ? 'timeout' : 'network_error');
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Resolves a CoCT date-stamped FeatureServer URL from the live CoCT AGOL services
 * catalog (`COCT_AGOL_SERVICES_CATALOG_URL`) with 24-hour positive caching,
 * 5-minute negative caching, single-flight coalescing, and static fallback.
 */
export async function resolveCoctHubServiceUrl(
  key: CoctCatalogDatasetKey,
  staticFallbackUrl: string,
  fetchImpl: typeof fetch = fetch,
  nowMs = Date.now(),
): Promise<string> {
  if (coctCatalogCache) {
    if (coctCatalogCache.status === 'error' && nowMs < coctCatalogCache.expiresAtMs) {
      return staticFallbackUrl;
    }
    if (coctCatalogCache.status === 'ok') {
      const matched = coctCatalogCache.resolvedServices.get(key);
      if (matched && nowMs < coctCatalogCache.expiresAtMs) {
        return matched.url;
      }
      if (!matched && nowMs < coctCatalogCache.emptyMatchExpiresAtMs) {
        return staticFallbackUrl;
      }
    }
  }

  let freshFetch = false;
  if (!coctCatalogInFlight) {
    freshFetch = true;
    const loadPromise = fetchAndParseCoctCatalog(fetchImpl, nowMs)
      .then((state) => {
        coctCatalogCache = state;
        return state;
      })
      .finally(() => {
        if (coctCatalogInFlight === loadPromise) {
          coctCatalogInFlight = null;
        }
      });
    coctCatalogInFlight = loadPromise;
  }

  const state = await coctCatalogInFlight;
  const matched = state.resolvedServices.get(key);
  if (matched) {
    return matched.url;
  }

  if (freshFetch && state.status === 'ok') {
    emitCoctCatalogFallbackWarning({
      event: 'coct_agol_catalog_key_fallback',
      key,
      reason: 'no_matching_feature_server',
      fallbackUrl: staticFallbackUrl,
    });
  }
  return staticFallbackUrl;
}

/** Western Cape Government Spatial Data Warehouse REST services base (/server2/). */
export const WCG_SERVER2_BASE =
  'https://gis.westerncape.gov.za/server2/rest/services';

/** Western Cape Government REST directory health probe URL. */
export const WCG_HEALTH_PROBE_URL = `${WCG_SERVER2_BASE}?f=json`;

export function coctAgolFeatureServer(serviceName: string): string {
  return `${COCT_AGOL_ORG_BASE}/${serviceName}/FeatureServer`;
}

export function coctAgolFeatureLayer(serviceName: string, layerId: number): string {
  return `${coctAgolFeatureServer(serviceName)}/${layerId}`;
}

export function coctOdpSplitFeatureServer(splitNumber: number): string {
  return `${COCT_AGSEXT_THEME_BASE}/ODP_SPLIT_${splitNumber}/FeatureServer`;
}

export function coctOdpSplitFeatureLayer(splitNumber: number, layerId: number): string {
  return `${coctOdpSplitFeatureServer(splitNumber)}/${layerId}`;
}

export function coctThemeMapServer(serviceName: string): string {
  return `${COCT_AGSEXT_THEME_BASE}/${serviceName}/MapServer`;
}

export function coctThemeMapLayer(serviceName: string, layerId: number): string {
  return `${coctThemeMapServer(serviceName)}/${layerId}`;
}

export function wcgMapServer(servicePath: string): string {
  return `${WCG_SERVER2_BASE}/${servicePath}/MapServer`;
}

export function wcgMapLayer(servicePath: string, layerId: number): string {
  return `${wcgMapServer(servicePath)}/${layerId}`;
}

function makeLayerEndpoint(serviceUrl: string, layerId: number): ArcGisLayerEndpoint {
  return Object.freeze({
    serviceUrl,
    layerId,
    url: `${serviceUrl}/${layerId}`,
  });
}

function makeMapServerExportEndpoint(
  serviceUrl: string,
  layerIds: readonly number[],
): ArcGisMapServerExportEndpoint {
  const frozenIds = Object.freeze([...layerIds]);
  return Object.freeze({
    serviceUrl,
    layerIds: frozenIds,
    exportUrlTemplate: `${serviceUrl}/export?bbox={bbox-epsg-3857}&bboxSR=3857&layers=show:${frozenIds.join(',')}&size=256,256&format=png32&transparent=true&f=image`,
  });
}

/** Canonical CoCT ArcGIS Online FeatureServer roots. */
export const COCT_AGOL_SERVICES = Object.freeze({
  property: coctAgolFeatureServer('Property'),
  zoning: coctAgolFeatureServer('Zoning'),
  valuations2022_2025: coctAgolFeatureServer('Valuations_Suburbs_for_2022_and_2025'),
  treeCanopies: coctAgolFeatureServer('Tree_Canopies'),
  wetlands: coctAgolFeatureServer('Wetlands'),
  buildingPlans: coctAgolFeatureServer('Building_Plan_Approvals_2014_to_2025'),
  serviceRequests: coctAgolFeatureServer('Service_Requests_2023_until_20_May_2026'),
  suburbElectricityBilling: coctAgolFeatureServer('Suburb_Level_Electricity_Billing_2021_to_March_2026'),
  suburbWaterBilling: coctAgolFeatureServer('Suburb_Level_Water_Billing_2021_to_March_2026'),
  airQualityPm10: coctAgolFeatureServer('Air_Quality___Particulate_Matter(PM10)_2022_to_2024'),
  propertyDisposals: coctAgolFeatureServer('Property_Disposals_Jan_2025_to_June_2026'),
  floodLinesAndRiskAreas: coctAgolFeatureServer('Flood_Lines_and_Risk_Areas'),
});

/** Canonical CoCT ArcGIS Online layer endpoints. */
export const COCT_AGOL_LAYERS = Object.freeze({
  property: makeLayerEndpoint(COCT_AGOL_SERVICES.property, 0),
  zoning: makeLayerEndpoint(COCT_AGOL_SERVICES.zoning, 0),
  valuations2022_2025: makeLayerEndpoint(COCT_AGOL_SERVICES.valuations2022_2025, 0),
  treeCanopies: makeLayerEndpoint(COCT_AGOL_SERVICES.treeCanopies, 1),
  wetlands: makeLayerEndpoint(COCT_AGOL_SERVICES.wetlands, 0),
  buildingPlans: makeLayerEndpoint(COCT_AGOL_SERVICES.buildingPlans, 0),
  serviceRequests: makeLayerEndpoint(COCT_AGOL_SERVICES.serviceRequests, 0),
  suburbElectricityBilling: makeLayerEndpoint(COCT_AGOL_SERVICES.suburbElectricityBilling, 0),
  suburbWaterBilling: makeLayerEndpoint(COCT_AGOL_SERVICES.suburbWaterBilling, 0),
  airQualityPm10: makeLayerEndpoint(COCT_AGOL_SERVICES.airQualityPm10, 0),
  propertyDisposals: makeLayerEndpoint(COCT_AGOL_SERVICES.propertyDisposals, 0),
  floodLinesAndRiskAreas: makeLayerEndpoint(COCT_AGOL_SERVICES.floodLinesAndRiskAreas, 0),
});

/** Canonical CoCT /agsext/ Theme_Based ODP_SPLIT FeatureServer roots. */
export const COCT_ODP_SPLIT_SERVERS = Object.freeze({
  split1: coctOdpSplitFeatureServer(1),
  split2: coctOdpSplitFeatureServer(2),
  split3: coctOdpSplitFeatureServer(3),
  split4: coctOdpSplitFeatureServer(4),
  split5: coctOdpSplitFeatureServer(5),
  split6: coctOdpSplitFeatureServer(6),
  split11: coctOdpSplitFeatureServer(11),
  split12: coctOdpSplitFeatureServer(12),
});

/** Canonical CoCT /agsext/ Theme_Based layer endpoints. */
export const COCT_ODP_LAYERS = Object.freeze({
  electricityDistributionDistricts: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split1, 0),
  electricitySupplyAuthority: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split1, 3),
  libraries: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split1, 15),
  sportsGrounds: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split2, 1),
  parks: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split2, 3),
  informalTrading: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split2, 11),
  health: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split2, 13),
  heritage: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split3, 3),
  splitZoning: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split4, 1),
  suburbWards: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split5, 6),
  fireStations: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split5, 7),
  addressPoints: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split6, 1),
  scenicRoutes: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split6, 5),
  parkingPt1: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split6, 6),
  roadCenterline: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split6, 8),
  mycitiStops: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split6, 10),
  taxiRoutes: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split6, 11),
  railway: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split12, 5),
  trainStations: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split12, 6),
  scenicDrives: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split12, 34),
  electricityTransmissionCapacity: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split12, 36),
  electricityDistributionCapacity: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split12, 37),
  schools: makeLayerEndpoint(coctThemeMapServer('Community_Services'), 6),
});

export type CoctOdpLayerKey = keyof typeof COCT_ODP_LAYERS;

export interface OdpServiceContract {
  readonly id: string;
  readonly service: string;
  readonly endpointKey: CoctOdpLayerKey;
  readonly expectedGeometryType: 'Point' | 'LineString' | 'Polygon';
  readonly requiredFields: readonly string[];
}

/**
 * Declared downstream service contracts against COCT_ODP_LAYERS.
 * Verified offline against gisContractSnapshot.json and live by
 * scripts/verify-open-data-catalog.ts so upstream geometry or field drift
 * fails with clear diagnostics before breaking services.
 */
export const COCT_ODP_SERVICE_CONTRACTS: readonly OdpServiceContract[] = Object.freeze([
  Object.freeze({
    id: 'grid-capacity-transmission',
    service: 'src/services/infrastructure/gridCapacityService.ts',
    endpointKey: 'electricityTransmissionCapacity',
    expectedGeometryType: 'Polygon',
    requiredFields: Object.freeze([
      'OBJECTID',
      'Status',
      'Voltage_kV',
      'Instld_MVA',
      'NumSpreBkr',
      'Year',
      'Substation',
    ]),
  }),
  Object.freeze({
    id: 'grid-capacity-distribution',
    service: 'src/services/infrastructure/gridCapacityService.ts',
    endpointKey: 'electricityDistributionCapacity',
    expectedGeometryType: 'Polygon',
    requiredFields: Object.freeze([
      'OBJECTID',
      'MAINSUBSTATION',
      'VOLTAGE',
      'Instld_MVA',
      'Firm_MVA',
      'Firm',
      'Spare',
      'Trfr',
      'NumSpreBkr',
      'TX_DX',
      'I3ph_kA1',
      'I3ph_kA2',
      'Year',
    ]),
  }),
  Object.freeze({
    id: 'grid-capacity-supply-authority',
    service: 'src/services/infrastructure/gridCapacityService.ts',
    endpointKey: 'electricitySupplyAuthority',
    expectedGeometryType: 'Polygon',
    requiredFields: Object.freeze(['OBJECTID', 'SUPPLY_AUTHORITY']),
  }),
  Object.freeze({
    id: 'suburb-supply-authority-jurisdiction',
    service: 'src/services/infrastructure/suburbSupplyAuthorityService.ts',
    endpointKey: 'electricitySupplyAuthority',
    expectedGeometryType: 'Polygon',
    requiredFields: Object.freeze(['OBJECTID', 'SUPPLY_AUTHORITY']),
  }),
  Object.freeze({
    id: 'suburb-supply-authority-distribution',
    service: 'src/services/infrastructure/suburbSupplyAuthorityService.ts',
    endpointKey: 'electricityDistributionCapacity',
    expectedGeometryType: 'Polygon',
    requiredFields: Object.freeze(['OBJECTID', 'MAINSUBSTATION', 'VOLTAGE']),
  }),
  Object.freeze({
    id: 'suburb-supply-authority-transmission',
    service: 'src/services/infrastructure/suburbSupplyAuthorityService.ts',
    endpointKey: 'electricityTransmissionCapacity',
    expectedGeometryType: 'Polygon',
    requiredFields: Object.freeze(['OBJECTID', 'Substation', 'Voltage_kV']),
  }),
  Object.freeze({
    id: 'corridor-wayleave-railway',
    service: 'src/services/corridor/corridorWayleaveService.ts',
    endpointKey: 'railway',
    expectedGeometryType: 'LineString',
    requiredFields: Object.freeze(['OBJECTID', 'NAME']),
  }),
  Object.freeze({
    id: 'corridor-wayleave-heritage',
    service: 'src/services/corridor/corridorWayleaveService.ts',
    endpointKey: 'heritage',
    expectedGeometryType: 'Polygon',
    requiredFields: Object.freeze(['OBJECTID']),
  }),
  Object.freeze({
    id: 'corridor-wayleave-roads',
    service: 'src/services/corridor/corridorWayleaveService.ts',
    endpointKey: 'roadCenterline',
    expectedGeometryType: 'LineString',
    requiredFields: Object.freeze(['OBJECTID']),
  }),
  Object.freeze({
    id: 'corridor-wayleave-addresses',
    service: 'src/services/corridor/corridorWayleaveService.ts',
    endpointKey: 'addressPoints',
    expectedGeometryType: 'Point',
    requiredFields: Object.freeze(['OBJECTID']),
  }),
  Object.freeze({
    id: 'infrastructure-siting-roads',
    service: 'src/services/infrastructure/infrastructureSitingService.ts',
    endpointKey: 'roadCenterline',
    expectedGeometryType: 'LineString',
    requiredFields: Object.freeze(['OBJECTID']),
  }),
  Object.freeze({
    id: 'infrastructure-siting-heritage',
    service: 'src/services/infrastructure/infrastructureSitingService.ts',
    endpointKey: 'heritage',
    expectedGeometryType: 'Polygon',
    requiredFields: Object.freeze(['OBJECTID']),
  }),
  Object.freeze({
    id: 'infrastructure-siting-schools',
    service: 'src/services/infrastructure/infrastructureSitingService.ts',
    endpointKey: 'schools',
    expectedGeometryType: 'Point',
    requiredFields: Object.freeze(['OBJECTID']),
  }),
  Object.freeze({
    id: 'infrastructure-siting-health',
    service: 'src/services/infrastructure/infrastructureSitingService.ts',
    endpointKey: 'health',
    expectedGeometryType: 'Point',
    requiredFields: Object.freeze(['OBJECTID']),
  }),
]);

const WCG_ADMIN_BOUNDARIES_MAP_SERVER = wcgMapServer(
  'SpatialDataWarehouse/AfriGIS_MainAdminBoundaries',
);
const WCG_PROVINCIAL_SDF_MAP_SERVER = wcgMapServer(
  'DEADP/WC_Provincial_Spatial_Development_Frameworks',
);

/** Canonical Western Cape Government /server2/ endpoints. */
export const WCG_SERVICES = Object.freeze({
  root: WCG_SERVER2_BASE,
  healthProbeUrl: WCG_HEALTH_PROBE_URL,
  planningCadastre: makeLayerEndpoint(
    wcgMapServer('SpatialDataWarehouse/SG_PlanningCadastre'),
    2,
  ),
  adminBoundariesMapServer: WCG_ADMIN_BOUNDARIES_MAP_SERVER,
  provincialSpatialDevelopmentFrameworksMapServer: WCG_PROVINCIAL_SDF_MAP_SERVER,
  adminBoundaries: makeMapServerExportEndpoint(
    WCG_ADMIN_BOUNDARIES_MAP_SERVER,
    [16, 18],
  ),
  provincialSpatialDevelopmentFrameworks: makeMapServerExportEndpoint(
    WCG_PROVINCIAL_SDF_MAP_SERVER,
    [24, 26, 28, 32, 33, 34],
  ),
  coastalManagementLine: makeLayerEndpoint(
    wcgMapServer('SpatialDataWarehouse/CoCT_Management_Boundaries'),
    0,
  ),
  officialSuburbs: makeLayerEndpoint(
    wcgMapServer('SpatialDataWarehouse/CoCT_Management_Boundaries'),
    23,
  ),
  schools: makeLayerEndpoint(
    wcgMapServer('SpatialDataWarehouse/WCED_Facilities'),
    8,
  ),
  healthFacilities: makeLayerEndpoint(
    wcgMapServer('SpatialDataWarehouse/DOH_Facilities'),
    10,
  ),
  libraries: makeLayerEndpoint(
    wcgMapServer('SpatialDataWarehouse/DCAS_Facilities'),
    2,
  ),
  sportsGroundsCapeTown: makeLayerEndpoint(
    wcgMapServer('SpatialDataWarehouse/Facilities_WCGMunicipal'),
    10,
  ),
  fireStationsCapeTown: makeLayerEndpoint(
    wcgMapServer('SpatialDataWarehouse/Facilities_WCGMunicipal'),
    7,
  ),
  trainStations: makeLayerEndpoint(
    wcgMapServer('SpatialDataWarehouse/Transportation'),
    3,
  ),
  mycitiStops: makeLayerEndpoint(
    wcgMapServer('SpatialDataWarehouse/Transportation'),
    10,
  ),
  taxiRoutes: makeLayerEndpoint(
    wcgMapServer('SpatialDataWarehouse/Transportation'),
    24,
  ),
  heritageSites: makeLayerEndpoint(
    wcgMapServer('SpatialDataWarehouse/Conservation'),
    4,
  ),
  biodiversityNetwork: makeLayerEndpoint(
    wcgMapServer('SpatialDataWarehouse/Conservation'),
    8,
  ),
});

/**
 * Secondary mirror URLs hosted on WCG SpatialDataWarehouse (`gis.westerncape.gov.za`)
 * keyed by canonical primary CoCT ODP/AGOL layer URL for automatic failover when
 * primary CoCT endpoints degrade or time out.
 */
export const WCG_MIRROR_FALLBACK_BY_PRIMARY_URL: Readonly<Record<string, string>> = Object.freeze({
  [COCT_ODP_LAYERS.suburbWards.url]: WCG_SERVICES.officialSuburbs.url,
  [COCT_ODP_LAYERS.heritage.url]: WCG_SERVICES.heritageSites.url,
  [COCT_ODP_LAYERS.schools.url]: WCG_SERVICES.schools.url,
  [COCT_ODP_LAYERS.health.url]: WCG_SERVICES.healthFacilities.url,
  [COCT_ODP_LAYERS.libraries.url]: WCG_SERVICES.libraries.url,
  [COCT_ODP_LAYERS.sportsGrounds.url]: WCG_SERVICES.sportsGroundsCapeTown.url,
  [COCT_ODP_LAYERS.fireStations.url]: WCG_SERVICES.fireStationsCapeTown.url,
  [COCT_ODP_LAYERS.taxiRoutes.url]: WCG_SERVICES.taxiRoutes.url,
  [COCT_ODP_LAYERS.trainStations.url]: WCG_SERVICES.trainStations.url,
  [COCT_ODP_LAYERS.mycitiStops.url]: WCG_SERVICES.mycitiStops.url,
});
