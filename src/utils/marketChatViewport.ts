/**
 * ============================================================
 * FILE: src/utils/marketChatViewport.ts
 * PURPOSE:
 *   Scoped parcel/zoning feature extraction, deduplication, client-side PII
 *   scrubbing, viewport aggregate computation, and bounded prompt
 *   serialization for Market Analyst AI chat.
 *
 * RESPONSIBILITIES:
 *   - Query rendered MapLibre features scoped via `queryScopedRenderedFeatures`
 *     with `mode: 'parcel-zoning'` while excluding basemap roads, water, and
 *     POI labels.
 *   - Deduplicate visible parcel features by canonical parcel/erf identifier
 *     and scrub every feature property object via a supplied scrubber
 *     (`geminiService.scrubParcelData`).
 *   - Compute typed viewport aggregates: parcel count, valuation min/median/
 *     max, top zoning categories with counts, and top suburbs with counts.
 *   - Cache parcel geometry/centroid and suburb centroid metadata in EPSG:4326
 *     `[lng, lat]` (rejecting Null Island `[0, 0]`) for click-to-focus chips.
 *   - Build bounded prompt payloads strictly within the 8000-character limit
 *     enforced by `src/server/routes/geminiRoutes.ts`.
 *
 * ARCHITECTURE ROLE:
 *   Pure spatial/aggregation adapter shared by `MapPage.tsx`,
 *   `MapRightRail.tsx`, `MarketChatPanel.tsx`, and `geminiService.ts`.
 *   Zero Turf or React runtime imports to preserve lazy-chunk budgets.
 *
 * KEY ELEMENTS:
 *   - MarketChatViewportStats / ValuationSummary / CategoryCount
 *   - CachedParcelFocusTarget
 *   - extractScopedParcelFeatures()
 *   - computeViewportAggregates()
 *   - buildBoundedMarketChatPrompt()
 *   - normalizeParcelLookupKey() / normalizeSuburbLookupKey()
 *
 * DEPENDENCIES:
 *   - @/utils/scopedViewportQuery (queryScopedRenderedFeatures, resolveActiveAnalysisLayers)
 *
 * DATA FLOW:
 *   Input: MapLibre map instance + activeLayers + scrubber function
 *   Output: Deduplicated scrubbed feature properties, typed viewport stats,
 *           and focus target caches
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation to replace unfiltered queryRenderedFeatures
 *     and placeholder rightRailViewportStats in MapPage.tsx.
 *
 * AI AGENT NOTES:
 *   - All coordinates are EPSG:4326 [longitude, latitude] with Null-Island
 *     ([0, 0]) rejection.
 *   - Keep prompt serialization strictly <= 8000 characters.
 * ============================================================
 */

import {
  queryScopedRenderedFeatures,
  resolveActiveAnalysisLayers,
  type MapQueryableLike,
} from '@/utils/scopedViewportQuery';

export interface CategoryCount {
  name: string;
  count: number;
}

export interface ValuationSummary {
  count: number;
  minZar: number | null;
  medianZar: number | null;
  maxZar: number | null;
}

export interface MarketChatViewportStats {
  center: [number | undefined, number | undefined];
  zoom: number | undefined;
  visibleBounds: number[][] | undefined;
  activeLayers: string[];
  parcelCount: number;
  valuationSummary: ValuationSummary;
  topZoningCategories: CategoryCount[];
  topSuburbs: CategoryCount[];
  /** Legacy optional message field preserved only for backward compatibility with older tests. */
  message?: string;
}

export interface CachedParcelFocusTarget {
  key: string;
  id: string;
  erfNumber: string;
  suburb: string;
  zoning: string;
  address: string;
  valuationZar: number | null;
  areaSqm: number | null;
  center: [number, number] | null;
  geometry: GeoJSON.Geometry | null;
  properties: Record<string, unknown>;
}

export interface ScopedViewportExtractionResult {
  features: Record<string, unknown>[];
  parcelTargets: Map<string, CachedParcelFocusTarget>;
  suburbCentroids: Map<string, [number, number]>;
}

const BASEMAP_LAYER_PATTERNS: RegExp[] = [
  /(^|[-_])(road|street|highway|motorway|transport|transportation|bridge|tunnel|rail|ferry|aeroway)([-_]|$)/i,
  /(^|[-_])(water|waterway|ocean|river|lake|canal|coastline|bathymetry)([-_]|$)/i,
  /(^|[-_])(poi|place|label|symbol|country|state|city|town|village|park|landcover|natural|mountain|contour)([-_]|$)/i,
  /^background$/i,
  /^open-mapgl-/i,
];

const BASEMAP_CLASSES = new Set([
  'road',
  'street',
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'path',
  'rail',
  'water',
  'river',
  'ocean',
  'lake',
  'canal',
  'poi',
  'park',
  'forest',
  'wood',
  'grass',
  'hospital',
  'school',
  'restaurant',
  'cafe',
  'shop',
  'transit',
  'airport',
  'place',
  'city',
  'town',
  'village',
]);

export const POPIA_SCRUB_KEYS = [
  'owner',
  'ownerName',
  'ownerType',
  'ownershipCategory',
  'idNumber',
  'owner_id',
  'owner_email',
  'titleDeedNumber',
  'bondAmount',
  'marketValue',
  'purchasePrice',
  'OWNER',
  'OWNER_NAME',
  'OWNER_TYPE',
  'OWNERSHIP_CATEGORY',
  'ID_NUMBER',
  'OWNER_ID',
  'OWNER_EMAIL',
  'TITLE_DEED_NUMBER',
  'BOND_AMOUNT',
  'MARKET_VALUE',
  'PURCHASE_PRICE',
] as const;

const POPIA_SCRUB_KEY_SET: ReadonlySet<string> = new Set(POPIA_SCRUB_KEYS);

function scrubPayloadValue<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubPayloadValue(item)) as unknown as T;
  }
  const clean: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (POPIA_SCRUB_KEY_SET.has(key)) continue;
    clean[key] =
      entry !== null && typeof entry === 'object' ? scrubPayloadValue(entry) : entry;
  }
  return clean as T;
}

/**
 * Client-side POPIA scrubber recursively removing protected owner/deed/financial
 * keys before parcel properties are serialized into prompt text.
 */
export function scrubParcelProperties<T extends Record<string, unknown>>(parcel: T): T {
  return scrubPayloadValue(parcel);
}

export function normalizeParcelLookupKey(value: string): string {
  return value.trim().replace(/^erf\s+/i, '').toLowerCase();
}

export function normalizeSuburbLookupKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function toCleanString(value: unknown): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return '';
}

function toPositiveFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string') {
    const cleaned = value.replace(/[Rr,\s]/g, '');
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

export function isValidWgs84Point(lng: number, lat: number): boolean {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return false;
  if (Math.abs(lng) < 0.001 && Math.abs(lat) < 0.001) return false;
  return true;
}

/**
 * Extracts a validated EPSG:4326 [lng, lat] centroid from a GeoJSON Geometry
 * without requiring Turf, rejecting Null Island [0, 0].
 */
export function extractGeometryCentroid(geometry: unknown): [number, number] | null {
  if (!geometry || typeof geometry !== 'object') return null;
  const geom = geometry as { type?: string; coordinates?: unknown };

  if (geom.type === 'Point' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
    const lng = Number(geom.coordinates[0]);
    const lat = Number(geom.coordinates[1]);
    return isValidWgs84Point(lng, lat) ? [lng, lat] : null;
  }

  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let count = 0;

  const visit = (node: unknown): void => {
    if (!Array.isArray(node) || node.length === 0) return;
    if (typeof node[0] === 'number' && typeof node[1] === 'number') {
      const lng = node[0];
      const lat = node[1];
      if (isValidWgs84Point(lng, lat)) {
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        count += 1;
      }
      return;
    }
    for (const child of node) {
      visit(child);
    }
  };

  visit(geom.coordinates);
  if (count === 0) return null;

  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;
  return isValidWgs84Point(centerLng, centerLat) ? [centerLng, centerLat] : null;
}

export function extractParcelId(
  props: Record<string, unknown>,
  featureId?: unknown
): string {
  const candidates = [
    props.SL_LAND_PRCL_KEY,
    props.SG26_CODE,
    props.sg26Code,
    props.PRTY_NMBR,
    props.ERF_NMBR,
    props.ERF_NO,
    props.erfNumber,
    props.erf_number,
    props.TAG_VALUE,
    props.parcelId,
    props.OBJECTID,
    props.objectId,
    props.id,
    featureId,
  ];
  for (const candidate of candidates) {
    const str = toCleanString(candidate);
    if (str) return str;
  }
  return '';
}

export function extractErfNumber(props: Record<string, unknown>, fallbackId: string): string {
  const candidates = [
    props.erfNumber,
    props.erf_number,
    props.PRTY_NMBR,
    props.ERF_NMBR,
    props.ERF_NO,
    props.TAG_VALUE,
    fallbackId,
  ];
  for (const candidate of candidates) {
    const str = toCleanString(candidate);
    if (str) return str;
  }
  return '';
}

export function extractValuationZar(props: Record<string, unknown>): number | null {
  const candidates = [
    props.valuationZar,
    props.marketValuation,
    props.officialValue,
    props.lastValuation,
    props.MARKET_VALUATION,
    props.VALUATION,
    props.OFFICIAL_VALUE,
    props.VAL_AMT,
    props.GV2022_VAL,
    props.estimatedValueAvm,
  ];
  for (const candidate of candidates) {
    const num = toPositiveFiniteNumber(candidate);
    if (num !== null) return num;
  }
  return null;
}

export function extractZoningLabel(props: Record<string, unknown>): string {
  const candidates = [
    props.zoning,
    props.zoningCode,
    props.ZONING,
    props.ZONE_CODE,
    props.INT_ZONE_DESC,
    props.LU_IZNG_CD_KEY,
    props.zoningCategory,
    props.LAND_USE,
  ];
  for (const candidate of candidates) {
    const str = toCleanString(candidate);
    if (str) return str;
  }
  return '';
}

export function extractSuburbName(props: Record<string, unknown>): string {
  const candidates = [
    props.suburb,
    props.OFC_SBRB_NAME,
    props.SUBURB,
    props.ADRS_SBRB,
    props.allotmentArea,
    props.ALLOTMENT_AREA,
    props.Town_name,
    props.WARD_NAME,
  ];
  for (const candidate of candidates) {
    const str = toCleanString(candidate);
    if (str) return str;
  }
  return '';
}

export function extractAreaSqm(props: Record<string, unknown>): number | null {
  const candidates = [
    props.areaSqm,
    props.extentSqm,
    props.extentM2,
    props.Shape__Area,
    props.SHAPE_Area,
    props.AREA_SQM,
  ];
  for (const candidate of candidates) {
    const num = toPositiveFiniteNumber(candidate);
    if (num !== null) return num;
  }
  return null;
}

function extractAddress(props: Record<string, unknown>): string {
  const direct = toCleanString(props.address ?? props.ADDRESS ?? props.FULL_ADR);
  if (direct) return direct;
  const num = toCleanString(props.ADR_NO);
  const street = toCleanString(props.STR_NAME);
  return [num, street].filter(Boolean).join(' ').trim();
}

function isBasemapFeature(
  feature: { layer?: { id?: unknown } } | null | undefined,
  props: Record<string, unknown>
): boolean {
  const layerId = toCleanString(feature?.layer?.id);
  if (layerId && BASEMAP_LAYER_PATTERNS.some((re) => re.test(layerId))) {
    return true;
  }

  const cls = toCleanString(props.class ?? props.maki ?? props.subclass).toLowerCase();
  const hasParcelOrZoningSignal = Boolean(
    extractErfNumber(props, '') ||
      extractZoningLabel(props) ||
      extractValuationZar(props) !== null ||
      toCleanString(props.SL_LAND_PRCL_KEY) ||
      toCleanString(props.SG26_CODE) ||
      toCleanString(props.sg26Code) ||
      toCleanString(props.OFC_SBRB_NAME) ||
      toCleanString(props.suburb) ||
      toCleanString(props.ALLOTMENT_AREA)
  );

  if (!hasParcelOrZoningSignal) {
    if (cls && BASEMAP_CLASSES.has(cls)) return true;
    return true;
  }

  return false;
}

function extractCenterFromPropsOrGeometry(
  props: Record<string, unknown>,
  geometry: unknown
): [number, number] | null {
  const geomCenter = extractGeometryCentroid(geometry);
  if (geomCenter) return geomCenter;

  const center = props.center;
  if (Array.isArray(center) && center.length >= 2) {
    const lng = Number(center[0]);
    const lat = Number(center[1]);
    if (isValidWgs84Point(lng, lat)) return [lng, lat];
  } else if (center && typeof center === 'object') {
    const obj = center as { lng?: unknown; lat?: unknown };
    const lng = Number(obj.lng);
    const lat = Number(obj.lat);
    if (isValidWgs84Point(lng, lat)) return [lng, lat];
  }

  const lng = Number(props.longitude ?? props.lng ?? props.LON);
  const lat = Number(props.latitude ?? props.lat ?? props.LAT);
  if (isValidWgs84Point(lng, lat)) return [lng, lat];

  return null;
}

/**
 * Queries rendered parcel/zoning features via `queryScopedRenderedFeatures`
 * with `mode: 'parcel-zoning'`, excludes basemap roads/water/POI features,
 * deduplicates by parcel/erf identifier, scrubs every property object via
 * `scrubParcelData`, and returns cached focus targets for map navigation.
 */
export function extractScopedParcelFeatures(
  map: MapQueryableLike | null | undefined,
  scrubParcelData: (parcel: Record<string, unknown>) => Record<string, unknown>
): ScopedViewportExtractionResult {
  const parcelTargets = new Map<string, CachedParcelFocusTarget>();
  const suburbCentroids = new Map<string, [number, number]>();

  if (!map || typeof map.queryRenderedFeatures !== 'function') {
    return { features: [], parcelTargets, suburbCentroids };
  }

  // If the map style explicitly lists layers and none match parcel-zoning,
  // avoid falling back to unfiltered basemap layers.
  const styleLayers = map.getStyle?.()?.layers;
  if (Array.isArray(styleLayers) && styleLayers.length > 0) {
    const activeParcelLayers = resolveActiveAnalysisLayers(map, { mode: 'parcel-zoning' });
    if (activeParcelLayers.length === 0) {
      return { features: [], parcelTargets, suburbCentroids };
    }
  }

  const rawFeatures = queryScopedRenderedFeatures(map, { mode: 'parcel-zoning' });
  const seenKeys = new Set<string>();
  const scrubbedFeatures: Record<string, unknown>[] = [];
  const suburbAccum = new Map<string, { sumLng: number; sumLat: number; count: number }>();

  for (const raw of rawFeatures) {
    if (!raw || typeof raw !== 'object') continue;
    const rawProps = (raw.properties && typeof raw.properties === 'object'
      ? raw.properties
      : {}) as Record<string, unknown>;

    if (isBasemapFeature(raw, rawProps)) {
      continue;
    }

    const parcelId = extractParcelId(rawProps, raw.id);
    const erfNumber = extractErfNumber(rawProps, parcelId);
    const suburb = extractSuburbName(rawProps);
    const dedupeKey = parcelId
      ? normalizeParcelLookupKey(parcelId)
      : erfNumber
        ? `${normalizeParcelLookupKey(erfNumber)}|${normalizeSuburbLookupKey(suburb)}`
        : '';

    if (dedupeKey && seenKeys.has(dedupeKey)) {
      continue;
    }
    if (dedupeKey) {
      seenKeys.add(dedupeKey);
    }

    const scrubbed = scrubParcelData({ ...rawProps });
    scrubbedFeatures.push(scrubbed);

    const center = extractCenterFromPropsOrGeometry(scrubbed, raw.geometry);
    const geometry =
      raw.geometry && typeof raw.geometry === 'object'
        ? (raw.geometry as GeoJSON.Geometry)
        : null;

    if (erfNumber || parcelId) {
      const target: CachedParcelFocusTarget = {
        key: dedupeKey || normalizeParcelLookupKey(erfNumber || parcelId),
        id: parcelId || erfNumber,
        erfNumber: erfNumber || parcelId,
        suburb,
        zoning: extractZoningLabel(scrubbed),
        address: extractAddress(scrubbed),
        valuationZar: extractValuationZar(scrubbed),
        areaSqm: extractAreaSqm(scrubbed),
        center,
        geometry,
        properties: scrubbed,
      };
      if (parcelId) {
        parcelTargets.set(normalizeParcelLookupKey(parcelId), target);
      }
      if (erfNumber) {
        parcelTargets.set(normalizeParcelLookupKey(erfNumber), target);
      }
    }

    if (suburb && center) {
      const sKey = normalizeSuburbLookupKey(suburb);
      const prev = suburbAccum.get(sKey) ?? { sumLng: 0, sumLat: 0, count: 0 };
      prev.sumLng += center[0];
      prev.sumLat += center[1];
      prev.count += 1;
      suburbAccum.set(sKey, prev);
    }
  }

  for (const [sKey, acc] of suburbAccum.entries()) {
    if (acc.count > 0) {
      const avgLng = acc.sumLng / acc.count;
      const avgLat = acc.sumLat / acc.count;
      if (isValidWgs84Point(avgLng, avgLat)) {
        suburbCentroids.set(sKey, [avgLng, avgLat]);
      }
    }
  }

  return {
    features: scrubbedFeatures,
    parcelTargets,
    suburbCentroids,
  };
}

function computeMedian(sortedValues: number[]): number | null {
  if (sortedValues.length === 0) return null;
  const mid = Math.floor(sortedValues.length / 2);
  if (sortedValues.length % 2 === 1) {
    return sortedValues[mid];
  }
  return Math.round((sortedValues[mid - 1] + sortedValues[mid]) / 2);
}

function topCounts(counts: Map<string, number>, limit: number): CategoryCount[] {
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name, count]) => ({ name, count }));
}

/**
 * Computes typed viewport aggregate statistics from scrubbed parcel/zoning
 * feature property objects.
 */
export function computeViewportAggregates(
  features: Record<string, unknown>[],
  meta: {
    center: [number | undefined, number | undefined];
    zoom: number | undefined;
    visibleBounds: number[][] | undefined;
    activeLayers: string[];
  }
): MarketChatViewportStats {
  const valuations: number[] = [];
  const zoningCounts = new Map<string, number>();
  const suburbCounts = new Map<string, number>();

  for (const props of features) {
    const val = extractValuationZar(props);
    if (val !== null) {
      valuations.push(val);
    }

    const zoning = extractZoningLabel(props);
    if (zoning) {
      zoningCounts.set(zoning, (zoningCounts.get(zoning) ?? 0) + 1);
    }

    const suburb = extractSuburbName(props);
    if (suburb) {
      suburbCounts.set(suburb, (suburbCounts.get(suburb) ?? 0) + 1);
    }
  }

  valuations.sort((a, b) => a - b);

  return {
    center: meta.center,
    zoom: meta.zoom,
    visibleBounds: meta.visibleBounds,
    activeLayers: meta.activeLayers,
    parcelCount: features.length,
    valuationSummary: {
      count: valuations.length,
      minZar: valuations.length > 0 ? valuations[0] : null,
      medianZar: computeMedian(valuations),
      maxZar: valuations.length > 0 ? valuations[valuations.length - 1] : null,
    },
    topZoningCategories: topCounts(zoningCounts, 6),
    topSuburbs: topCounts(suburbCounts, 6),
  };
}

function compactFeatureForPrompt(
  rawProps: Record<string, unknown>,
  scrubParcelData: (parcel: Record<string, unknown>) => Record<string, unknown>
): Record<string, unknown> {
  const scrubbed = scrubParcelData({ ...rawProps });
  const compact: Record<string, unknown> = {};

  const id = extractParcelId(scrubbed);
  const erf = extractErfNumber(scrubbed, id);
  const suburb = extractSuburbName(scrubbed);
  const zoning = extractZoningLabel(scrubbed);
  const valuationZar = extractValuationZar(scrubbed);
  const areaSqm = extractAreaSqm(scrubbed);
  const address = extractAddress(scrubbed);

  if (id) compact.id = id;
  if (erf && erf !== id) compact.erf = erf;
  if (suburb) compact.suburb = suburb;
  if (zoning) compact.zoning = zoning;
  if (valuationZar !== null) compact.valuationZar = valuationZar;
  if (areaSqm !== null) compact.areaSqm = Math.round(areaSqm);
  if (address) compact.address = address;
  if (typeof scrubbed.floodHazardArea === 'boolean') {
    compact.floodHazardArea = scrubbed.floodHazardArea;
  }
  if (Array.isArray(scrubbed.planningRestrictions) && scrubbed.planningRestrictions.length > 0) {
    compact.planningRestrictions = scrubbed.planningRestrictions.slice(0, 3);
  }

  return compact;
}

/**
 * Serializes market chat viewport context + user question into a prompt
 * guaranteed to stay within the server's 8000-character limit while ensuring
 * all feature properties are scrubbed before JSON stringification.
 */
export function buildBoundedMarketChatPrompt(
  query: string,
  viewportStats: Record<string, unknown>,
  scrubParcelData: (parcel: Record<string, unknown>) => Record<string, unknown>,
  maxChars = 7800
): string {
  const hardLimit = Math.min(Math.max(maxChars, 500), 8000);
  const rawFeatures = Array.isArray(viewportStats.features)
    ? (viewportStats.features as Record<string, unknown>[])
    : [];

  const compactFeatures = rawFeatures
    .filter((f) => f && typeof f === 'object')
    .slice(0, 25)
    .map((f) => compactFeatureForPrompt(f, scrubParcelData))
    .filter((f) => Object.keys(f).length > 0);

  const safeQuestion = query.trim().slice(0, 1200);
  const rawHistory = typeof viewportStats.chatHistory === 'string'
    ? viewportStats.chatHistory.slice(-1000)
    : '';

  const baseSummary: Record<string, unknown> = {
    center: viewportStats.center ?? null,
    zoom: viewportStats.zoom ?? null,
    activeLayers: Array.isArray(viewportStats.activeLayers) ? viewportStats.activeLayers : [],
    parcelCount:
      typeof viewportStats.parcelCount === 'number'
        ? viewportStats.parcelCount
        : compactFeatures.length,
    valuationSummary: viewportStats.valuationSummary ?? null,
    topZoningCategories: Array.isArray(viewportStats.topZoningCategories)
      ? viewportStats.topZoningCategories
      : [],
    topSuburbs: Array.isArray(viewportStats.topSuburbs)
      ? viewportStats.topSuburbs
      : [],
  };

  const renderPrompt = (featureCount: number, historyText: string): string => {
    const payloadObj: Record<string, unknown> = {
      ...baseSummary,
      sampleParcels: compactFeatures.slice(0, featureCount),
    };
    if (historyText) {
      payloadObj.chatHistory = historyText;
    }
    return `Viewport Aggregates & Scrubbed Parcels: ${JSON.stringify(payloadObj)}\n\nUser Question: ${safeQuestion}`;
  };

  let prompt = renderPrompt(compactFeatures.length, rawHistory);
  if (prompt.length <= hardLimit) return prompt;

  // Step 1: trim chat history
  prompt = renderPrompt(compactFeatures.length, rawHistory.slice(-400));
  if (prompt.length <= hardLimit) return prompt;

  // Step 2: drop chat history and progressively reduce sample parcels
  for (let count = compactFeatures.length; count >= 0; count -= 5) {
    prompt = renderPrompt(Math.max(count, 0), '');
    if (prompt.length <= hardLimit) return prompt;
  }

  // Step 3: final safety slice
  prompt = renderPrompt(0, '');
  if (prompt.length <= hardLimit) return prompt;
  return prompt.slice(0, hardLimit);
}
