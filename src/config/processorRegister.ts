/**
 * ============================================================
 * FILE: src/config/processorRegister.ts
 * PURPOSE:
 *   Single source of truth for CapeWise's third-party data processors
 *   and external service hosts disclosed in the POPIA Section 72
 *   cross-border processing register on /privacy.
 *
 * RESPONSIBILITIES:
 *   - Declare every active third-party processor with hosting region,
 *     data scope, Section 72 safeguard, and CSP host patterns.
 *   - Provide a helper to enumerate all declared CSP host patterns for
 *     automated parity checks against PRODUCTION_CONTENT_SECURITY_POLICY.
 *
 * ARCHITECTURE ROLE:
 *   Shared configuration manifest imported by src/pages/PrivacyPage.tsx
 *   (to render the Section 72 register table) and verified by
 *   src/config/__tests__/processorRegister.unit.test.ts against
 *   src/server/contentSecurityPolicy.ts.
 *
 * KEY ELEMENTS:
 *   - ProcessorRegisterEntry (readonly contract interface)
 *   - PROCESSOR_REGISTER (typed manifest of active processors)
 *   - getRegisteredCspOrigins() (flattened set of declared CSP origins)
 *
 * DEPENDENCIES:
 *   - None (pure data module; safe for lazy public chunks and server tests)
 *
 * DATA FLOW:
 *   Input: static typed manifest maintained alongside CSP changes.
 *   Output: rendered Section 72 table rows on /privacy and CSP parity assertions.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to unify POPIA Section 72 disclosures with
 *     PRODUCTION_CONTENT_SECURITY_POLICY external origins.
 *
 * AI AGENT NOTES:
 *   - Whenever a new external origin is added to script-src or connect-src
 *     in src/server/contentSecurityPolicy.ts, add or update its matching
 *     entry here so the CSP parity test stays green and /privacy stays truthful.
 *   - Keep copy factual; spell out Section 72 (never use §N markers).
 * ============================================================
 */

export interface ProcessorRegisterEntry {
  readonly id: string;
  readonly name: string;
  readonly hostingRegion: string;
  readonly dataScope: string;
  readonly section72Safeguard: string;
  readonly cspHostPatterns: readonly string[];
}

export const PROCESSOR_REGISTER: readonly ProcessorRegisterEntry[] = [
  {
    id: 'azure-app-storage',
    name: 'Azure App Service & Blob Storage',
    hostingRegion: 'Azure East US',
    dataScope: 'API runtime requests, logs & user-uploaded spatial files',
    section72Safeguard: 'Microsoft DPA / Standard Contractual Clauses & TLS encryption',
    cspHostPatterns: [
      'https://capewise-fd-dev-api.azurewebsites.net',
      'wss://capewise-fd-dev-api.azurewebsites.net',
      'https://*.blob.core.windows.net',
    ],
  },
  {
    id: 'firebase-auth',
    name: 'Firebase Authentication & Hosting',
    hostingRegion: 'us-west2 (Google Cloud)',
    dataScope: 'Sign-in identity, session tokens & verified role claims',
    section72Safeguard: 'Google Cloud Data Processing Addendum & adequate protection',
    cspHostPatterns: [
      'https://*.firebaseapp.com',
      'https://*.web.app',
      'https://www.gstatic.com',
      'https://www.google.com',
    ],
  },
  {
    id: 'cloud-firestore',
    name: 'Cloud Firestore',
    hostingRegion: 'asia-southeast1 (Google Cloud)',
    dataScope: 'User preferences, saved dossiers & workspace memberships',
    section72Safeguard: 'Tenant-scoped security rules & Google Cloud DPA',
    cspHostPatterns: [
      'https://*.googleapis.com',
    ],
  },
  {
    id: 'google-gemini',
    name: 'Google Gemini API',
    hostingRegion: 'Google Cloud global endpoints',
    dataScope: 'Scrubbed parcel attributes only (owner/contact PII stripped server-side)',
    section72Safeguard: 'Server-side PII scrubbing before inference & Google Cloud DPA',
    cspHostPatterns: [],
  },
  {
    id: 'algolia-search',
    name: 'Algolia Search',
    hostingRegion: 'Managed search cluster',
    dataScope: 'Non-personal parcel search index queries',
    section72Safeguard: 'Contractual DPA; search queries excluded from personal profiles',
    cspHostPatterns: [],
  },
  {
    id: 'google-analytics-ga4',
    name: 'Google Analytics (GA4)',
    hostingRegion: 'Google Cloud (opt-in only)',
    dataScope: 'Aggregated product telemetry only after explicit visitor consent',
    section72Safeguard: 'Script blocked and consent denied by default under POPIA controls',
    cspHostPatterns: [
      'https://www.googletagmanager.com',
    ],
  },
  {
    id: 'sentry',
    name: 'Sentry',
    hostingRegion: 'US / EU cloud (Sentry)',
    dataScope: 'Client & server error diagnostics with PII scrubbing applied',
    section72Safeguard: 'Sentry DPA & automated payload scrubbing before transmission',
    cspHostPatterns: [
      'https://*.sentry.io',
    ],
  },
  {
    id: 'google-maps-solar',
    name: 'Google Maps & Solar API',
    hostingRegion: 'Google Cloud global endpoints',
    dataScope: 'Map viewport tiles, geocoding & rooftop solar irradiance requests',
    section72Safeguard: 'Google Cloud DPA; no account profile or owner PII transmitted',
    cspHostPatterns: [
      'https://maps.googleapis.com',
    ],
  },
  {
    id: 'coct-arcgis',
    name: 'City of Cape Town & Esri ArcGIS Open Data',
    hostingRegion: 'South Africa / Global CDN',
    dataScope: 'Read-only public municipal cadastre, zoning & valuation map layers',
    section72Safeguard: 'Public open-data endpoints only; no personal user data sent',
    cspHostPatterns: [
      'https://*.arcgis.com',
      'https://*.arcgisonline.com',
    ],
  },
  {
    id: 'open-meteo',
    name: 'Open-Meteo',
    hostingRegion: 'European Union (Germany)',
    dataScope: 'Public site coordinates for weather & solar irradiance lookups',
    section72Safeguard: 'EU GDPR jurisdiction; non-personal geographic coordinates only',
    cspHostPatterns: [
      'https://*.open-meteo.com',
    ],
  },
  {
    id: 'opencage',
    name: 'OpenCage Geocoder',
    hostingRegion: 'European Union (Germany)',
    dataScope: 'Address & coordinate geocoding queries',
    section72Safeguard: 'EU GDPR jurisdiction & contractual data protection terms',
    cspHostPatterns: [
      'https://api.opencagedata.com',
    ],
  },
  {
    id: 'openaq',
    name: 'OpenAQ',
    hostingRegion: 'United States (AWS)',
    dataScope: 'Read-only ambient air-quality monitoring queries by area',
    section72Safeguard: 'Public environmental data only; no user identifiers transmitted',
    cspHostPatterns: [
      'https://api.openaq.org',
    ],
  },
  {
    id: 'openstreetmap-nominatim',
    name: 'OpenStreetMap & Nominatim',
    hostingRegion: 'European Union / Global CDN',
    dataScope: 'Public address lookup & open map reference queries',
    section72Safeguard: 'Open geographic lookup only; no user account data sent',
    cspHostPatterns: [
      'https://nominatim.openstreetmap.org',
      'https://www.openstreetmap.org',
    ],
  },
  {
    id: 'element84-stac',
    name: 'Element84 Earth Search STAC & AWS Open Data',
    hostingRegion: 'United States (AWS)',
    dataScope: 'Read-only Sentinel-2 satellite imagery metadata & public tiles',
    section72Safeguard: 'Public Earth observation datasets only; no personal data sent',
    cspHostPatterns: [
      'https://earth-search.aws.element84.com',
      'https://s3.amazonaws.com',
    ],
  },
  {
    id: 'carto-openfreemap',
    name: 'Carto, OpenFreeMap & MapLibre Basemaps',
    hostingRegion: 'Global CDN',
    dataScope: 'Read-only vector & raster basemap tile requests',
    section72Safeguard: 'Public map tiles only; no user profile or personal data sent',
    cspHostPatterns: [
      'https://basemaps.cartocdn.com',
      'https://tiles.openfreemap.org',
      'https://demotiles.maplibre.org',
    ],
  },
];

/** Return all declared external CSP host patterns across the processor register. */
export function getRegisteredCspOrigins(): ReadonlySet<string> {
  const origins = new Set<string>();
  for (const entry of PROCESSOR_REGISTER) {
    for (const pattern of entry.cspHostPatterns) {
      origins.add(pattern);
    }
  }
  return origins;
}
