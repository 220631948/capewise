/**
 * ============================================================
 * FILE: src/config/gisHostConfig.ts
 * PURPOSE:
 *   Zero-dependency host configuration and failover resolver for
 *   City of Cape Town (CoCT) ArcGIS REST services. Routes traffic
 *   to citymaps.capetown.gov.za first with automatic failover to
 *   esapqa.capetown.gov.za and optional environment overrides.
 *
 * RESPONSIBILITIES:
 *   - Export canonical primary and fallback CoCT GIS host constants
 *   - Support optional environment overrides (COCT_GIS_PRIMARY_HOST /
 *     VITE_COCT_GIS_PRIMARY_HOST and COCT_GIS_FALLBACK_HOST /
 *     VITE_COCT_GIS_FALLBACK_HOST)
 *   - Resolve relative CoCT REST service paths against the primary host
 *   - Build ordered failover URL lists for CoCT GIS requests
 *
 * ARCHITECTURE ROLE:
 *   Shared zero-dependency configuration consumed by cctOpenDataConfig,
 *   mapLayerRegistry, useVectorLayer, OdpAmenitySources, openDataCatalogService,
 *   hpozLiveAdapter, cctOpenDataClient, and arcgisPayloadGuard.
 *
 * KEY ELEMENTS:
 *   - COCT_PRIMARY_GIS_HOSTNAME, COCT_FALLBACK_GIS_HOSTNAME
 *   - COCT_PRIMARY_GIS_HOST, COCT_FALLBACK_GIS_HOST
 *   - getCoctGisHosts(), resolveCoctGisUrl(), isCoctGisUrl(), buildCoctFailoverUrls()
 *
 * DEPENDENCIES:
 *   - None (zero external dependencies; safe for root browser and Node bundles)
 *
 * DATA FLOW:
 *   Input:  Relative CoCT service path or full CoCT URL, optional env overrides
 *   Output: Normalized primary URL or ordered failover URL array
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to centralize CoCT host selection and failover,
 *     replacing hardcoded esapqa.capetown.gov.za runtime endpoints.
 *
 * AI AGENT NOTES:
 *   - Must remain zero-dependency. Do not import @turf/*, maplibre-gl, or react here.
 * ============================================================
 */

export const COCT_PRIMARY_GIS_HOSTNAME = 'citymaps.capetown.gov.za' as const;
export const COCT_FALLBACK_GIS_HOSTNAME = 'esapqa.capetown.gov.za' as const;

export const DEFAULT_COCT_PRIMARY_GIS_HOST = `https://${COCT_PRIMARY_GIS_HOSTNAME}` as const;
export const DEFAULT_COCT_FALLBACK_GIS_HOST = `https://${COCT_FALLBACK_GIS_HOSTNAME}` as const;

const KNOWN_COCT_HOSTNAMES = new Set<string>([
  COCT_PRIMARY_GIS_HOSTNAME,
  COCT_FALLBACK_GIS_HOSTNAME,
]);

function readEnvVar(key: string): string | undefined {
  if (typeof process !== 'undefined' && process.env && typeof process.env[key] === 'string') {
    const val = process.env[key]?.trim();
    if (val) return val;
  }
  try {
    const metaEnv = (import.meta as { env?: Record<string, unknown> }).env;
    if (metaEnv && typeof metaEnv[key] === 'string') {
      const val = (metaEnv[key] as string).trim();
      if (val) return val;
    }
  } catch {
    // Ignore environments where import.meta.env is unavailable
  }
  return undefined;
}

function normalizeHostOrigin(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const candidate = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return fallback;
    }
    return parsed.origin;
  } catch {
    return fallback;
  }
}

export function getCoctPrimaryGisHost(): string {
  const override =
    readEnvVar('COCT_GIS_PRIMARY_HOST') ?? readEnvVar('VITE_COCT_GIS_PRIMARY_HOST');
  return normalizeHostOrigin(override, DEFAULT_COCT_PRIMARY_GIS_HOST);
}

export function getCoctFallbackGisHost(): string {
  const override =
    readEnvVar('COCT_GIS_FALLBACK_HOST') ?? readEnvVar('VITE_COCT_GIS_FALLBACK_HOST');
  return normalizeHostOrigin(override, DEFAULT_COCT_FALLBACK_GIS_HOST);
}

export const COCT_PRIMARY_GIS_HOST: string = getCoctPrimaryGisHost();
export const COCT_FALLBACK_GIS_HOST: string = getCoctFallbackGisHost();

/**
 * Returns the ordered CoCT GIS host origins: primary first, fallback second
 * (deduplicated if primary and fallback resolve to the same origin).
 */
export function getCoctGisHosts(): readonly string[] {
  const primary = getCoctPrimaryGisHost();
  const fallback = getCoctFallbackGisHost();
  return primary === fallback ? [primary] : [primary, fallback];
}

/**
 * Resolves a CoCT ArcGIS REST service path against the configured primary host
 * (or an explicit host origin).
 */
export function resolveCoctGisUrl(servicePath: string, host?: string): string {
  const baseHost = normalizeHostOrigin(host, getCoctPrimaryGisHost());
  const normalizedPath = servicePath.startsWith('/') ? servicePath : `/${servicePath}`;
  return `${baseHost}${normalizedPath}`;
}

/**
 * Returns true if the given absolute URL targets a configured or known CoCT GIS host.
 */
export function isCoctGisUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (KNOWN_COCT_HOSTNAMES.has(parsed.hostname.toLowerCase())) {
      return true;
    }
    const configuredOrigins = getCoctGisHosts();
    return configuredOrigins.includes(parsed.origin);
  } catch {
    return false;
  }
}

/**
 * Given a CoCT service path or full URL, returns the ordered list of failover
 * URLs starting with the primary CoCT host and falling back to the secondary host.
 * Non-CoCT absolute URLs (e.g. services6.arcgis.com, gis.westerncape.gov.za)
 * are returned unchanged as a single-element array.
 */
export function buildCoctFailoverUrls(urlOrPath: string): string[] {
  const hosts = getCoctGisHosts();
  if (urlOrPath.startsWith('/')) {
    return hosts.map((host) => `${host}${urlOrPath}`);
  }

  let parsed: URL;
  try {
    parsed = new URL(urlOrPath);
  } catch {
    return [urlOrPath];
  }

  if (!isCoctGisUrl(urlOrPath)) {
    return [urlOrPath];
  }

  const suffix = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  const urls: string[] = [];
  for (const host of hosts) {
    const candidate = `${host}${suffix}`;
    if (!urls.includes(candidate)) {
      urls.push(candidate);
    }
  }
  return urls;
}
