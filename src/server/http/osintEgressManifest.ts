/**
 * ============================================================
 * FILE: src/server/http/osintEgressManifest.ts
 * PURPOSE:
 *   Single typed source of truth for all CapeWise OSINT external egress hosts,
 *   their egress boundary (browser `/api/proxy` vs direct server-side route),
 *   default per-request timeout budgets, and required license attribution.
 *
 * RESPONSIBILITIES:
 *   - Enumerate every browser-proxy and direct-server OSINT egress host.
 *   - Derive the exact-host `allowedDomains` Set consumed by `/api/proxy` in `server.ts`.
 *   - Exclude dead (`citymaps.capetown.gov.za`), removed (`s3.amazonaws.com`),
 *     and direct-server (`places.googleapis.com`, `solar.googleapis.com`,
 *     `maps.googleapis.com`) hosts from the browser proxy allowlist.
 *   - Provide manifest-driven license attribution helpers for agent-core tools
 *     and server routes so ODbL, Copernicus/ESA CC-BY, WCG, CoCT, and Google
 *     credits are never dropped.
 *
 * ARCHITECTURE ROLE:
 *   Pure, framework-free TypeScript module imported by `server.ts`,
 *   `src/server/http/osintFetch.ts`, `src/server/routes/placesRoutes.ts`, and
 *   `src/agent-core/tools/*`. Contains zero Express or Firebase dependencies.
 *
 * KEY ELEMENTS:
 *   - OsintEgressBoundary, OsintEgressEntry
 *   - OSINT_EGRESS_MANIFEST, OSINT_EGRESS_BY_HOST
 *   - getBrowserProxyAllowedDomains(), getDirectServerHosts()
 *   - getOsintEgressEntry(), getOsintAttribution(), withManifestAttribution()
 *
 * DEPENDENCIES:
 *   - Standard Web URL API only (no Node-only or framework imports)
 *
 * DATA FLOW:
 *   Input:  Hostname or URL string
 *   Output: Typed manifest entry, proxy allowlist Set, or attribution strings
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to unify OSINT egress allowlists, timeout budgets,
 *     and attribution credits across server.ts, placesRoutes.ts, agent-core
 *     tools, and docs/engineering/domains/agent-core.md.
 *
 * AI AGENT NOTES:
 *   - Never add `places.googleapis.com`, `solar.googleapis.com`, or
 *     `maps.googleapis.com` with `boundary: 'browser_proxy'`; they must remain
 *     `direct_server` so browser callers cannot proxy arbitrary requests with
 *     server-held keys.
 *   - Never re-add dead `citymaps.capetown.gov.za` or removed `s3.amazonaws.com`.
 *   - Any change to `OSINT_EGRESS_MANIFEST` must be mirrored in
 *     `docs/engineering/domains/agent-core.md` (enforced by CI parity test).
 * ============================================================
 */

export type OsintEgressBoundary = 'browser_proxy' | 'direct_server';

export interface OsintEgressEntry {
  readonly host: string;
  readonly boundary: OsintEgressBoundary;
  readonly defaultTimeoutMs: number;
  readonly attribution: string;
  readonly description: string;
}

export const OSINT_EGRESS_MANIFEST: readonly OsintEgressEntry[] = [
  // ---------------------------------------------------------------------------
  // Browser-gateway hosts (/api/proxy exact-host allowlist)
  // ---------------------------------------------------------------------------
  {
    host: 'gis.westerncape.gov.za',
    boundary: 'browser_proxy',
    defaultTimeoutMs: 15_000,
    attribution:
      'Western Cape Government — Department of Agriculture & Environmental Affairs (Western Cape Open Data Policy)',
    description: 'Western Cape Provincial Spatial Data Warehouse (ArcGIS REST)',
  },
  {
    host: 'services6.arcgis.com',
    boundary: 'browser_proxy',
    defaultTimeoutMs: 15_000,
    attribution: 'City of Cape Town Open Data Portal (ArcGIS FeatureServer)',
    description: 'City of Cape Town Open Data Portal Property & Zoning FeatureServers',
  },
  {
    host: 'esapqa.capetown.gov.za',
    boundary: 'browser_proxy',
    defaultTimeoutMs: 15_000,
    attribution: 'City of Cape Town Open Data Portal (ODP_SPLIT)',
    description: 'City of Cape Town ODP_SPLIT ArcGIS FeatureServers (HPOZ, overlays)',
  },
  {
    host: 'opendata.arcgis.com',
    boundary: 'browser_proxy',
    defaultTimeoutMs: 15_000,
    attribution: 'ArcGIS Open Data Portal',
    description: 'ArcGIS Hub open data catalog metadata & downloads',
  },
  {
    host: 'nominatim.openstreetmap.org',
    boundary: 'browser_proxy',
    defaultTimeoutMs: 15_000,
    attribution: 'OSM data is © OpenStreetMap contributors (ODbL)',
    description: 'OpenStreetMap Nominatim forward/reverse geocoder',
  },
  {
    host: 'overpass-api.de',
    boundary: 'browser_proxy',
    defaultTimeoutMs: 30_000,
    attribution: 'OSM data is © OpenStreetMap contributors (ODbL)',
    description: 'OpenStreetMap Overpass API primary endpoint',
  },
  {
    host: 'overpass.kumi.systems',
    boundary: 'browser_proxy',
    defaultTimeoutMs: 30_000,
    attribution: 'OSM data is © OpenStreetMap contributors (ODbL)',
    description: 'OpenStreetMap Overpass API fallback mirror',
  },
  {
    host: 'api.opencagedata.com',
    boundary: 'browser_proxy',
    defaultTimeoutMs: 10_000,
    attribution: '© OpenCage GmbH & OpenStreetMap contributors (ODbL)',
    description: 'OpenCage geocoding API',
  },
  {
    host: 'earth-search.aws.element84.com',
    boundary: 'browser_proxy',
    defaultTimeoutMs: 15_000,
    attribution:
      'Copernicus Sentinel-2 data processed by ESA (CC BY 4.0) via Element84 Earth Search',
    description: 'Element84 Earth Search STAC API (primary Sentinel-2 L2A catalog)',
  },
  {
    host: 'planetarycomputer.microsoft.com',
    boundary: 'browser_proxy',
    defaultTimeoutMs: 15_000,
    attribution:
      'Copernicus Sentinel-2 data processed by ESA (CC BY 4.0) via Microsoft Planetary Computer',
    description: 'Microsoft Planetary Computer STAC API (fallback Sentinel-2 L2A catalog)',
  },
  {
    host: 'api.open-meteo.com',
    boundary: 'browser_proxy',
    defaultTimeoutMs: 10_000,
    attribution: 'Weather & solar data by Open-Meteo (CC BY 4.0)',
    description: 'Open-Meteo weather and solar irradiance API',
  },
  {
    host: 'air-quality-api.open-meteo.com',
    boundary: 'browser_proxy',
    defaultTimeoutMs: 10_000,
    attribution: 'Air quality data by Open-Meteo / CAMS Copernicus (CC BY 4.0)',
    description: 'Open-Meteo CAMS air quality API',
  },
  {
    host: 'api.openaq.org',
    boundary: 'browser_proxy',
    defaultTimeoutMs: 10_000,
    attribution: 'Air quality measurements via OpenAQ (CC BY 4.0)',
    description: 'OpenAQ ground air-quality station measurements',
  },
  {
    host: 'earthquake.usgs.gov',
    boundary: 'browser_proxy',
    defaultTimeoutMs: 10_000,
    attribution: 'Seismic data courtesy of U.S. Geological Survey (USGS Public Domain)',
    description: 'USGS Earthquake Hazards GeoJSON feed',
  },
  {
    host: 'firms.modaps.eosdis.nasa.gov',
    boundary: 'browser_proxy',
    defaultTimeoutMs: 10_000,
    attribution: 'NASA FIRMS Active Fire Data (EOSDIS / Open Data)',
    description: 'NASA FIRMS active wildfire detection feed',
  },
  {
    host: 'tiles.openfreemap.org',
    boundary: 'browser_proxy',
    defaultTimeoutMs: 10_000,
    attribution: '© OpenFreeMap & © OpenStreetMap contributors (ODbL)',
    description: 'OpenFreeMap vector basemap tiles',
  },
  {
    host: 'demotiles.maplibre.org',
    boundary: 'browser_proxy',
    defaultTimeoutMs: 10_000,
    attribution: 'MapLibre Demo Tiles',
    description: 'MapLibre fallback demo vector tiles',
  },
  {
    host: 'basemaps.cartocdn.com',
    boundary: 'browser_proxy',
    defaultTimeoutMs: 10_000,
    attribution: '© CARTO, © OpenStreetMap contributors (ODbL)',
    description: 'CARTO basemap tiles',
  },

  // ---------------------------------------------------------------------------
  // Direct server-side egress hosts (excluded from /api/proxy allowlist)
  // ---------------------------------------------------------------------------
  {
    host: 'places.googleapis.com',
    boundary: 'direct_server',
    defaultTimeoutMs: 10_000,
    attribution: 'Places data © Google',
    description: 'Google Places API (New) via dedicated server routes',
  },
  {
    host: 'solar.googleapis.com',
    boundary: 'direct_server',
    defaultTimeoutMs: 10_000,
    attribution: 'Solar potential data © Google',
    description: 'Google Solar API via POST /api/maps/solar',
  },
  {
    host: 'maps.googleapis.com',
    boundary: 'direct_server',
    defaultTimeoutMs: 10_000,
    attribution: 'Street View & Maps metadata © Google',
    description: 'Google Maps Platform Street View metadata & static maps via server routes',
  },
] as const;

export const OSINT_EGRESS_BY_HOST: ReadonlyMap<string, OsintEgressEntry> = new Map(
  OSINT_EGRESS_MANIFEST.map((entry) => [entry.host, entry])
);

export function extractOsintHost(hostOrUrl: string): string {
  const trimmed = hostOrUrl.trim();
  if (!trimmed) {
    return '';
  }
  if (trimmed.includes('://')) {
    try {
      return new URL(trimmed).hostname.toLowerCase();
    } catch {
      return '';
    }
  }
  return trimmed.toLowerCase();
}

export function getBrowserProxyAllowedDomains(): Set<string> {
  return new Set(
    OSINT_EGRESS_MANIFEST.filter((entry) => entry.boundary === 'browser_proxy').map(
      (entry) => entry.host
    )
  );
}

export function getDirectServerHosts(): string[] {
  return OSINT_EGRESS_MANIFEST.filter((entry) => entry.boundary === 'direct_server').map(
    (entry) => entry.host
  );
}

export function getOsintEgressEntry(hostOrUrl: string): OsintEgressEntry | undefined {
  const host = extractOsintHost(hostOrUrl);
  return host ? OSINT_EGRESS_BY_HOST.get(host) : undefined;
}

export function getOsintAttribution(hostOrUrl: string): string {
  const entry = getOsintEgressEntry(hostOrUrl);
  if (!entry) {
    throw new Error(`Unregistered OSINT egress host for attribution lookup: "${hostOrUrl}"`);
  }
  return entry.attribution;
}

export function withManifestAttribution(
  assertions: readonly string[],
  hostOrUrl: string
): string[] {
  const attribution = getOsintAttribution(hostOrUrl);
  if (assertions.includes(attribution)) {
    return [...assertions];
  }
  return [...assertions, attribution];
}
