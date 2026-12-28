/**
 * ============================================================
 * FILE: src/registry/attributionRegistry.ts
 * PURPOSE:
 *   Centralized canonical registry mapping third-party and South African
 *   government spatial data source IDs to mandatory copyright strings and
 *   dataset licence metadata. Shared by interactive MapLibre canvases,
 *   PDF export pipelines, and solar evidence manifests.
 *
 * RESPONSIBILITIES:
 *   - Define canonical AttributionSourceId union and AttributionEntry contract
 *   - Map Esri, OpenStreetMap ODbL, OpenFreeMap, CARTO, Google Maps,
 *     Chief Surveyor-General, City of Cape Town, Western Cape Government,
 *     and Copernicus to canonical copyright notices and licence names
 *   - Format deterministic, deduplicated attribution lines for PDFs and UI
 *   - Resolve active map layer IDs to their required attribution source IDs
 *   - Align solar manifest dataset licence entries with canonical registry metadata
 *
 * ARCHITECTURE ROLE:
 *   Zero-dependency shared registry consumed by map components, PDF services,
 *   and solarManifestGenerator.ts. Safe for both browser and Node bundles.
 *
 * KEY ELEMENTS:
 *   - AttributionSourceId, AttributionEntry, ATTRIBUTION_REGISTRY
 *   - getAttributionEntry, getAttributionText, formatAttributionLine
 *   - resolveAttributionSourcesForLayers, resolveDatasetLicenceMetadata
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript module)
 *
 * DATA FLOW:
 *   Input: Source IDs, active layer IDs, or dataset licence records.
 *   Output: Canonical copyright notices and normalized licence metadata.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created centralized attribution registry covering all 9
 *     required third-party and statutory spatial data providers.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of pdf-lib, DOM, or Node-only imports so both
 *     eager browser chunks and server routes can import it safely.
 *   - All attribution strings must use WinAnsi-safe characters so pdf-lib
 *     StandardFonts render them without encoding errors.
 * ============================================================
 */

export type AttributionSourceId =
  | 'esri'
  | 'osm'
  | 'openfreemap'
  | 'carto'
  | 'google_maps'
  | 'csg'
  | 'coct'
  | 'wcg'
  | 'copernicus';

export interface AttributionEntry {
  readonly id: AttributionSourceId;
  readonly name: string;
  readonly attribution: string;
  readonly licenceType: string;
  readonly attributionRequired: boolean;
  readonly aliases: readonly string[];
}

export interface DatasetLicenceInput {
  dataset: string;
  licenceType: string;
  attributionRequired: boolean;
}

export interface ResolvedDatasetLicence {
  dataset: string;
  licenceType: string;
  attributionRequired: boolean;
}

export const CANONICAL_SOURCE_ORDER: readonly AttributionSourceId[] = [
  'coct',
  'csg',
  'wcg',
  'esri',
  'osm',
  'openfreemap',
  'carto',
  'google_maps',
  'copernicus',
] as const;

export const ATTRIBUTION_REGISTRY: Readonly<Record<AttributionSourceId, AttributionEntry>> = {
  esri: {
    id: 'esri',
    name: 'Esri World Basemap & Imagery',
    attribution: '© Esri, Maxar, Earthstar Geographics, and the GIS User Community',
    licenceType: 'Esri Master License Agreement',
    attributionRequired: true,
    aliases: ['esri', 'esri-dark-gray', 'esri-dark-gray-labels', 'esri-imagery', 'arcgis', 'arcgisonline'],
  },
  osm: {
    id: 'osm',
    name: 'OpenStreetMap',
    attribution: '© OpenStreetMap contributors (ODbL)',
    licenceType: 'OpenStreetMap ODbL 1.0',
    attributionRequired: true,
    aliases: ['osm', 'openstreetmap', 'open street map', 'osm-odbl'],
  },
  openfreemap: {
    id: 'openfreemap',
    name: 'OpenFreeMap',
    attribution: '© OpenFreeMap · © OpenStreetMap contributors',
    licenceType: 'OpenFreeMap / OpenStreetMap ODbL 1.0',
    attributionRequired: true,
    aliases: ['openfreemap', 'openfreemap-buildings', 'open free map'],
  },
  carto: {
    id: 'carto',
    name: 'CARTO Basemaps',
    attribution: '© CARTO',
    licenceType: 'CARTO Basemap Terms (CC BY 3.0 / ODbL)',
    attributionRequired: true,
    aliases: ['carto', 'cartodb', 'carto-basemap', 'positron', 'dark-matter'],
  },
  google_maps: {
    id: 'google_maps',
    name: 'Google Maps & Street View',
    attribution: 'Imagery © Google Maps',
    licenceType: 'Google Maps Platform Terms of Service',
    attributionRequired: true,
    aliases: ['google_maps', 'google-maps', 'google maps', 'google street view', 'streetview'],
  },
  csg: {
    id: 'csg',
    name: 'Chief Surveyor-General (South Africa)',
    attribution: 'Chief Surveyor-General (SA) Cadastre (SDI Act 54 of 2003)',
    licenceType: 'Spatial Data Infrastructure Act 54 of 2003 (CSG)',
    attributionRequired: true,
    aliases: ['csg', 'chief surveyor-general', 'surveyor-general', 'sg26', 'cadastre', 'erf_boundaries'],
  },
  coct: {
    id: 'coct',
    name: 'City of Cape Town Open Data',
    attribution: 'City of Cape Town Open Data (Policy 27781)',
    licenceType: 'City of Cape Town Open Data Policy 27781',
    attributionRequired: true,
    aliases: ['coct', 'city of cape town', 'coct open data', 'coct dms', 'coct-odp'],
  },
  wcg: {
    id: 'wcg',
    name: 'Western Cape Government',
    attribution: '© Western Cape Government',
    licenceType: 'Western Cape Government Open Spatial Data',
    attributionRequired: true,
    aliases: ['wcg', 'western cape government', 'cape farm mapper', 'western cape'],
  },
  copernicus: {
    id: 'copernicus',
    name: 'Copernicus / EU JRC PVGIS',
    attribution: 'Contains modified Copernicus Sentinel / PVGIS data',
    licenceType: 'Copernicus Open Data / EU JRC PVGIS',
    attributionRequired: true,
    aliases: [
      'copernicus',
      'copernicus sentinel',
      'sentinel-2',
      'pvgis',
      'pvgis tmy',
      'pvgis tmy sarah2',
      'pvgis_tmy_sarah2',
      'sarah2',
    ],
  },
};

const ALIAS_INDEX: ReadonlyMap<string, AttributionSourceId> = (() => {
  const index = new Map<string, AttributionSourceId>();
  for (const id of CANONICAL_SOURCE_ORDER) {
    const entry = ATTRIBUTION_REGISTRY[id];
    index.set(id.toLowerCase(), id);
    index.set(entry.name.toLowerCase(), id);
    for (const alias of entry.aliases) {
      index.set(alias.toLowerCase(), id);
    }
  }
  return index;
})();

/**
 * Returns the canonical attribution entry for a registered source ID.
 */
export function getAttributionEntry(id: AttributionSourceId): AttributionEntry {
  return ATTRIBUTION_REGISTRY[id];
}

/**
 * Returns the canonical copyright string for a registered source ID.
 */
export function getAttributionText(id: AttributionSourceId): string {
  return ATTRIBUTION_REGISTRY[id].attribution;
}

/**
 * Resolves a free-text source ID, dataset name, or alias to a canonical AttributionSourceId.
 */
export function resolveAttributionSourceId(identifier: string): AttributionSourceId | null {
  const normalized = identifier.trim().toLowerCase();
  if (!normalized) return null;
  const exact = ALIAS_INDEX.get(normalized);
  if (exact) return exact;

  if (normalized.includes('pvgis') || normalized.includes('copernicus') || normalized.includes('sentinel')) {
    return 'copernicus';
  }
  if (normalized.includes('openfreemap')) {
    return 'openfreemap';
  }
  if (normalized.includes('openstreetmap') || normalized.includes('osm')) {
    return 'osm';
  }
  if (normalized.includes('esri') || normalized.includes('arcgis')) {
    return 'esri';
  }
  if (normalized.includes('carto')) {
    return 'carto';
  }
  if (normalized.includes('google') || normalized.includes('streetview')) {
    return 'google_maps';
  }
  if (normalized.includes('surveyor-general') || normalized.includes('sg26') || normalized.includes('csg')) {
    return 'csg';
  }
  if (normalized.includes('western cape') || normalized.includes('wcg')) {
    return 'wcg';
  }
  if (normalized.includes('cape town') || normalized.includes('coct')) {
    return 'coct';
  }
  return null;
}

/**
 * Deduplicates and orders source IDs canonically, returning a formatted
 * attribution credit line joined by " | ".
 */
export function formatAttributionLine(
  sourceIds: readonly AttributionSourceId[],
  separator = ' | '
): string {
  const unique = new Set<AttributionSourceId>(sourceIds);
  const ordered = CANONICAL_SOURCE_ORDER.filter((id) => unique.has(id));
  return ordered.map((id) => ATTRIBUTION_REGISTRY[id].attribution).join(separator);
}

/**
 * Maps active map layer IDs (plus optional explicit source IDs) to the
 * canonical deduplicated set of AttributionSourceIds required for export.
 */
export function resolveAttributionSourcesForLayers(
  activeLayers: readonly string[] = [],
  baseSourceIds: readonly AttributionSourceId[] = ['esri', 'osm', 'carto', 'coct', 'csg']
): AttributionSourceId[] {
  const resolved = new Set<AttributionSourceId>(baseSourceIds);

  for (const rawLayer of activeLayers) {
    const id = rawLayer.trim().toLowerCase();
    if (!id) continue;

    const direct = resolveAttributionSourceId(id);
    if (direct) {
      resolved.add(direct);
    }

    if (id.includes('ndvi') || id.includes('vegetation') || id.includes('wildfire') || id.includes('solar')) {
      resolved.add('copernicus');
    }
    if (
      id.includes('heritage') ||
      id.includes('wetland') ||
      id.includes('biodiversity') ||
      id.includes('flood') ||
      id.includes('coastal') ||
      id.includes('agriculture') ||
      id.includes('provincial')
    ) {
      resolved.add('wcg');
    }
    if (id.includes('zoning') || id.includes('valuation') || id.includes('urban') || id.includes('suburb')) {
      resolved.add('coct');
    }
    if (id.includes('erf') || id.includes('parcel') || id.includes('cadast') || id.includes('sg26')) {
      resolved.add('csg');
    }
    if (id.includes('building') || id.includes('3d')) {
      resolved.add('openfreemap');
      resolved.add('osm');
    }
  }

  return CANONICAL_SOURCE_ORDER.filter((id) => resolved.has(id));
}

const GENERIC_LICENCE_PLACEHOLDERS = new Set(['', 'open-data', 'open_data', 'default', 'registry']);

/**
 * Aligns a dataset licence record with the canonical attribution registry.
 * Preserves specific caller-provided dataset names (e.g. "PVGIS TMY SARAH2")
 * while normalizing raw source IDs and generic licence placeholders to canonical
 * registry values so solar manifests and PDF reports share consistent metadata.
 */
export function resolveDatasetLicenceMetadata(
  entry: DatasetLicenceInput
): ResolvedDatasetLicence {
  const trimmedDataset = entry.dataset.trim();
  const matchedId = resolveAttributionSourceId(trimmedDataset);
  if (!matchedId) {
    return {
      dataset: trimmedDataset,
      licenceType: entry.licenceType.trim(),
      attributionRequired: entry.attributionRequired,
    };
  }

  const canonical = ATTRIBUTION_REGISTRY[matchedId];
  const isRawId = trimmedDataset.toLowerCase() === matchedId;
  const trimmedLicence = entry.licenceType.trim();
  const useCanonicalLicence = GENERIC_LICENCE_PLACEHOLDERS.has(trimmedLicence.toLowerCase());

  return {
    dataset: isRawId ? canonical.name : trimmedDataset,
    licenceType: useCanonicalLicence ? canonical.licenceType : trimmedLicence,
    attributionRequired: entry.attributionRequired || canonical.attributionRequired,
  };
}
