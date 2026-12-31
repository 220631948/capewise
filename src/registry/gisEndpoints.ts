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
 *   - COCT_AGSEXT_THEME_BASE, WCG_SERVER2_BASE, WCG_HEALTH_PROBE_URL
 *   - COCT_AGOL_SERVICES, COCT_AGOL_LAYERS
 *   - COCT_ODP_SPLIT_SERVERS, COCT_ODP_LAYERS
 *   - WCG_SERVICES
 *
 * DEPENDENCIES:
 *   - None (zero external dependencies)
 *
 * DATA FLOW:
 *   Input: none (static canonical endpoint definitions)
 *   Output: Readonly endpoint descriptors and URL builder helpers
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to consolidate drifted CoCT /agsext/ and WCG /server2/
 *     endpoints into a single registry and eliminate retired /arcgis/Hosted/ and
 *     /server/ paths.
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
  | 'suburbWaterBilling'
  | 'valuations2022_2025'
  | 'buildingPlans'
  | 'propertyDisposals';

/** Known CoCT ArcGIS Hub Item IDs for resilient endpoint discovery against date-stamped URL rot. */
export const COCT_HUB_ITEM_IDS: Readonly<Record<CoctHubItemKey, string | null>> = Object.freeze({
  serviceRequests: 'da3b6d46845e4671bde500e8de7e1d3e',
  suburbWaterBilling: 'a3e3fda17c1e4ab8b94fa8cf3d2e2328',
  valuations2022_2025: 'a4c2a0c4bff74874b1c0e6105c50b516',
  buildingPlans: 'a9a32e2ecc074b318ee0ad136fb7e2af',
  propertyDisposals: '0ca31b7dbba247fda5660d26616f5dcc',
});

const COCT_FAILOVER_COOLDOWN_MS = 5 * 60 * 1000;
let esapqaCircuitOpenUntilMs = 0;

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

export function resetCoctFailoverState(): void {
  esapqaCircuitOpenUntilMs = 0;
}

const COCT_HUB_POSITIVE_TTL_MS = 6 * 3600 * 1000;
const COCT_HUB_NEGATIVE_TTL_MS = 15 * 60 * 1000;
const resolvedHubUrlCache = new Map<string, { url: string; expiresAtMs: number }>();

export function resetResolvedHubUrlCache(): void {
  resolvedHubUrlCache.clear();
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

/**
 * Fetches a CoCT ArcGIS URL with automatic 5-minute esapqa <-> citymaps failover
 * on 5xx responses or network timeouts.
 */
export async function fetchWithCoctFailover(
  url: string,
  init?: RequestInit,
  fetchImpl: typeof fetch = fetch,
  nowMs = Date.now(),
): Promise<Response> {
  const mirror = getCoctFailoverMirrorUrl(url);
  if (!mirror) {
    return fetchImpl(url, init);
  }
  const primary =
    nowMs < esapqaCircuitOpenUntilMs && url.startsWith(COCT_AGSEXT_THEME_BASE)
      ? mirror
      : url;
  const secondary = primary === url ? mirror : url;

  try {
    const res = await fetchImpl(primary, init);
    if (res.status >= 500 && res.status <= 599) {
      if (primary.startsWith(COCT_AGSEXT_THEME_BASE)) {
        tripCoctEsapqaFailover(nowMs);
      }
      return fetchImpl(secondary, init);
    }
    return res;
  } catch (err) {
    if (init?.signal?.aborted) throw err;
    if (primary.startsWith(COCT_AGSEXT_THEME_BASE)) {
      tripCoctEsapqaFailover(nowMs);
    }
    return fetchImpl(secondary, init);
  }
}

/**
 * Resolves a CoCT service URL via ArcGIS Hub Item metadata with static fallback
 * so date-stamped service URLs degrade cleanly when CoCT republishes datasets.
 */
export async function resolveCoctHubServiceUrl(
  key: keyof typeof COCT_HUB_ITEM_IDS,
  staticFallbackUrl: string,
  fetchImpl: typeof fetch = fetch,
  nowMs = Date.now(),
  itemIds: Readonly<Record<CoctHubItemKey, string | null>> = COCT_HUB_ITEM_IDS,
): Promise<string> {
  const itemId = itemIds[key];
  if (!itemId) {
    return staticFallbackUrl;
  }
  const cached = resolvedHubUrlCache.get(key);
  if (cached && cached.expiresAtMs > nowMs) {
    return cached.url;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3_500);
  try {
    const res = await fetchImpl(
      `https://www.arcgis.com/sharing/rest/content/items/${itemId}?f=json`,
      { signal: controller.signal, headers: { Accept: 'application/json' } },
    );
    if (res.ok) {
      const json = (await res.json()) as {
        url?: unknown;
        error?: { code?: unknown; message?: unknown };
      };
      if (
        !json.error &&
        typeof json.url === 'string' &&
        /^https:\/\/services6\.arcgis\.com\//i.test(json.url)
      ) {
        const normalized = json.url.replace(/\/+$/, '');
        resolvedHubUrlCache.set(key, {
          url: normalized,
          expiresAtMs: nowMs + COCT_HUB_POSITIVE_TTL_MS,
        });
        return normalized;
      }
    }
  } catch {
    // Fall back silently to canonical static URL
  } finally {
    clearTimeout(timer);
  }
  resolvedHubUrlCache.set(key, {
    url: staticFallbackUrl,
    expiresAtMs: nowMs + COCT_HUB_NEGATIVE_TTL_MS,
  });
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

/** Canonical CoCT ArcGIS Online FeatureServer roots. */
export const COCT_AGOL_SERVICES = Object.freeze({
  property: coctAgolFeatureServer('Property'),
  zoning: coctAgolFeatureServer('Zoning'),
  valuations2022_2025: coctAgolFeatureServer('Valuations_Suburbs_for_2022_and_2025'),
  treeCanopies: coctAgolFeatureServer('Tree_Canopies'),
  wetlands: coctAgolFeatureServer('Wetlands'),
  buildingPlans: coctAgolFeatureServer('Building_Plan_Approvals_2014_to_2025'),
  serviceRequests: coctAgolFeatureServer('Service_Requests_2023_until_20_May_2026'),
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
  split12: coctOdpSplitFeatureServer(12),
});

/** Canonical CoCT /agsext/ Theme_Based layer endpoints. */
export const COCT_ODP_LAYERS = Object.freeze({
  electricitySubstations: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split1, 0),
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
  parkingPt1: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split6, 6),
  roadCenterline: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split6, 8),
  mycitiStops: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split6, 10),
  taxiRoutes: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split6, 11),
  railway: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split12, 5),
  trainStations: makeLayerEndpoint(COCT_ODP_SPLIT_SERVERS.split12, 6),
  schools: makeLayerEndpoint(coctThemeMapServer('Community_Services'), 6),
});

/** Canonical Western Cape Government /server2/ endpoints. */
export const WCG_SERVICES = Object.freeze({
  root: WCG_SERVER2_BASE,
  healthProbeUrl: WCG_HEALTH_PROBE_URL,
  planningCadastre: makeLayerEndpoint(
    wcgMapServer('SpatialDataWarehouse/SG_PlanningCadastre'),
    2,
  ),
});
