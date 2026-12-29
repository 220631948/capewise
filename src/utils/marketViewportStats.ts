/**
 * ============================================================
 * FILE: src/utils/marketViewportStats.ts
 * PURPOSE:
 *   Scoped parcel/zoning viewport query, deduplication, POPIA-safe
 *   property scrubbing, and deterministic aggregate computation for
 *   Market Chat and local fallback analysis.
 *
 * RESPONSIBILITIES:
 *   - Query rendered parcel and zoning features via
 *     queryScopedRenderedFeatures with mode 'parcel-zoning'.
 *   - Exclude basemap-only styles when no parcel/zoning layers exist.
 *   - Deduplicate rendered features by parcel or erf identifier and
 *     scrub protected owner/financial PII keys client-side.
 *   - Compute visible parcel count, municipal valuation min/median/max,
 *     top zoning codes with counts, and top suburbs with counts.
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by MapPage.tsx (rightRailViewportStats
 *   and handleGetVisibleFeatures) and geminiService.ts (scrubParcelData,
 *   streamMarketChat prompt budgeting, and streamLocalMarketChat).
 *
 * KEY ELEMENTS:
 *   - CLIENT_SCRUB_KEYS: POPIA/PII denylist mirrored from server scrubber.
 *   - scrubParcelProperties(): recursive non-mutating PII scrubber.
 *   - getScopedVisibleParcelFeatures(): scoped query + dedupe + scrub.
 *   - computeViewportAggregates(): deterministic metric aggregation.
 *   - buildViewportStatsSnapshot(): full viewport stats payload for chat.
 *
 * DEPENDENCIES:
 *   - ./scopedViewportQuery (MapQueryableLike, queryScopedRenderedFeatures,
 *     resolveActiveAnalysisLayers)
 *
 * DATA FLOW:
 *   Input:
 *     MapLibre-compatible map instance, active layer list, or feature
 *     property arrays.
 *   Output:
 *     Scrubbed parcel property records and structured ViewportStatsSnapshot.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation to ground Market Chat viewport stats,
 *     remove basemap noise, and power deterministic local fallback replies.
 *
 * AI AGENT NOTES:
 *   - Keep CLIENT_SCRUB_KEYS synchronized with SCRUB_KEYS in
 *     src/server/middleware/llmPayloadScrubber.ts.
 *   - Never mutate caller-owned feature property objects in place.
 * ============================================================
 */

import {
  queryScopedRenderedFeatures,
  resolveActiveAnalysisLayers,
  type MapQueryableLike,
} from './scopedViewportQuery';

/**
 * POPIA & sensitive financial/owner keys stripped client-side before
 * any parcel payload is serialized into an LLM prompt.
 * Mirrors SCRUB_KEYS in src/server/middleware/llmPayloadScrubber.ts.
 */
export const CLIENT_SCRUB_KEYS: ReadonlySet<string> = new Set([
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
]);

export interface CountEntry {
  label: string;
  count: number;
}

export interface ValuationSummary {
  count: number;
  min: number;
  median: number;
  max: number;
}

export interface ViewportAggregates {
  visibleParcelCount: number;
  valuation: ValuationSummary | null;
  topZoning: CountEntry[];
  topSuburbs: CountEntry[];
  hasRenderedParcels: boolean;
  summary: string;
}

export interface ViewportStatsSnapshot extends ViewportAggregates {
  center: [number | undefined, number | undefined];
  zoom: number | undefined;
  visibleBounds: [[number, number], [number, number]] | undefined;
  activeLayers: string[];
  message: string;
}

export interface MapViewportReadable extends MapQueryableLike {
  getCenter?: () => { lng: number; lat: number } | undefined;
  getZoom?: () => number | undefined;
  getBounds?: () => { toArray: () => [[number, number], [number, number]] } | undefined;
}

/**
 * Recursively strips all CLIENT_SCRUB_KEYS from a value without mutating the input.
 */
export function scrubPayloadValue<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => scrubPayloadValue(item)) as unknown as T;
  }

  const clean: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (CLIENT_SCRUB_KEYS.has(key)) continue;
    clean[key] =
      entry !== null && typeof entry === 'object' ? scrubPayloadValue(entry) : entry;
  }
  return clean as T;
}

/**
 * Non-mutating client-side POPIA scrubber for parcel property records.
 */
export function scrubParcelProperties<T extends Record<string, unknown>>(parcel: T): T {
  return scrubPayloadValue(parcel);
}

/**
 * Deterministic ZAR formatter (locale-independent comma grouping).
 */
export function formatZar(amount: number): string {
  const rounded = Math.round(amount);
  const sign = rounded < 0 ? '-' : '';
  const digits = Math.abs(rounded).toString();
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}R${grouped}`;
}

function readCleanString(
  props: Record<string, unknown>,
  keys: readonly string[]
): string | null {
  for (const key of keys) {
    const raw = props[key];
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (
        trimmed.length > 0 &&
        trimmed.toLowerCase() !== 'n/a' &&
        trimmed.toLowerCase() !== 'null' &&
        trimmed.toLowerCase() !== 'undefined' &&
        trimmed.toLowerCase() !== 'unknown'
      ) {
        return trimmed;
      }
    } else if (typeof raw === 'number' && Number.isFinite(raw)) {
      return String(raw);
    }
  }
  return null;
}

function readPositiveNumber(
  props: Record<string, unknown>,
  keys: readonly string[]
): number | null {
  for (const key of keys) {
    const raw = props[key];
    if (raw === null || raw === undefined || raw === '') continue;
    const num = typeof raw === 'number' ? raw : Number(String(raw).replace(/[R,\s]/gi, ''));
    if (Number.isFinite(num) && num > 0) {
      return num;
    }
  }
  return null;
}

const SUBURB_KEYS = [
  'SUBURB',
  'OFFICIAL_SUBURB',
  'suburb',
  'allotmentArea',
  'ALLOTMENT_AREA',
  'OFC_SBRB_NAME',
] as const;

const ZONING_KEYS = [
  'ZONING_CODE',
  'zoningCode',
  'ZONING',
  'zoning',
  'INT_ZONING',
  'PRIMARY_ZONING',
  'ZONE_CODE',
] as const;

const VALUATION_KEYS = [
  'VALUATION',
  'valuationZar',
  'municipalValuationZar',
  'municipalValuation',
  'lastValuation',
  'valuation',
  'GV_VALUATION',
  'TOTAL_VAL',
] as const;

function resolveParcelDedupeKey(
  props: Record<string, unknown>,
  featureId: unknown
): string {
  const sg = readCleanString(props, ['sg26Code', 'SG26_CODE', 'SG_CODE', 'SL_LAND_PRCL_KEY']);
  if (sg) return `sg:${sg.toUpperCase()}`;

  const parcelId = readCleanString(props, ['parcelId', 'PARCEL_ID']);
  if (parcelId) return `parcel:${parcelId.toLowerCase()}`;

  const erf = readCleanString(props, ['erfNumber', 'ERF_NO', 'ERF_NUMBER', 'PRTY_NMBR']);
  if (erf) {
    const suburb = readCleanString(props, SUBURB_KEYS);
    return suburb ? `erf:${suburb.toLowerCase()}::${erf.toLowerCase()}` : `erf:${erf.toLowerCase()}`;
  }

  const objectId = readCleanString(props, ['OBJECTID', 'objectid', 'id']);
  if (objectId) return `obj:${objectId.toLowerCase()}`;

  if (featureId !== undefined && featureId !== null && String(featureId).trim().length > 0) {
    return `fid:${String(featureId).trim().toLowerCase()}`;
  }

  const sortedEntries = Object.keys(props)
    .sort()
    .map((k) => `${k}=${String(props[k])}`)
    .join('|');
  return `props:${sortedEntries}`;
}

/**
 * Queries rendered parcel/zoning features from the map, deduplicates by
 * parcel/erf identifier, and scrubs every property object for POPIA safety.
 */
export function getScopedVisibleParcelFeatures(
  map: MapQueryableLike | null | undefined,
  scrubber: (props: Record<string, unknown>) => Record<string, unknown> = scrubParcelProperties
): Record<string, unknown>[] {
  if (!map || typeof map.queryRenderedFeatures !== 'function') {
    return [];
  }

  // If the map style exposes layers and none match parcel/zoning, do not
  // fall back to unfiltered basemap layers (roads, water, POIs).
  const styleLayers = map.getStyle?.()?.layers;
  if (Array.isArray(styleLayers) && styleLayers.length > 0) {
    const scopedLayers = resolveActiveAnalysisLayers(map, { mode: 'parcel-zoning' });
    if (scopedLayers.length === 0) {
      return [];
    }
  }

  const rawFeatures = queryScopedRenderedFeatures(map, { mode: 'parcel-zoning' });
  if (!Array.isArray(rawFeatures) || rawFeatures.length === 0) {
    return [];
  }

  const seen = new Set<string>();
  const results: Record<string, unknown>[] = [];

  for (const feature of rawFeatures) {
    if (!feature || typeof feature !== 'object') continue;
    const rawProps = (feature as { properties?: unknown }).properties;
    if (!rawProps || typeof rawProps !== 'object' || Array.isArray(rawProps)) continue;

    const propsRecord = rawProps as Record<string, unknown>;
    if (Object.keys(propsRecord).length === 0) continue;

    const dedupeKey = resolveParcelDedupeKey(propsRecord, (feature as { id?: unknown }).id);
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const scrubbed = scrubber(propsRecord);
    if (scrubbed && typeof scrubbed === 'object' && Object.keys(scrubbed).length > 0) {
      results.push(scrubbed);
    }
  }

  return results;
}

function toTopCounts(map: Map<string, number>, limit = 5): CountEntry[] {
  return Array.from(map.entries())
    .sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : a[0].localeCompare(b[0])))
    .slice(0, limit)
    .map(([label, count]) => ({ label, count }));
}

/**
 * Computes deterministic viewport aggregates from scrubbed parcel/zoning feature properties.
 */
export function computeViewportAggregates(
  features: ReadonlyArray<Record<string, unknown>>
): ViewportAggregates {
  const visibleParcelCount = features.length;
  const valuations: number[] = [];
  const zoningCounts = new Map<string, number>();
  const suburbCounts = new Map<string, number>();

  for (const props of features) {
    if (!props || typeof props !== 'object') continue;

    const val = readPositiveNumber(props, VALUATION_KEYS);
    if (val !== null) {
      valuations.push(val);
    }

    const zoning = readCleanString(props, ZONING_KEYS);
    if (zoning) {
      zoningCounts.set(zoning, (zoningCounts.get(zoning) ?? 0) + 1);
    }

    const suburb = readCleanString(props, SUBURB_KEYS);
    if (suburb) {
      suburbCounts.set(suburb, (suburbCounts.get(suburb) ?? 0) + 1);
    }
  }

  let valuation: ValuationSummary | null = null;
  if (valuations.length > 0) {
    valuations.sort((a, b) => a - b);
    const mid = Math.floor(valuations.length / 2);
    const median =
      valuations.length % 2 === 1
        ? valuations[mid]
        : Math.round((valuations[mid - 1] + valuations[mid]) / 2);
    valuation = {
      count: valuations.length,
      min: valuations[0],
      median,
      max: valuations[valuations.length - 1],
    };
  }

  const topZoning = toTopCounts(zoningCounts, 5);
  const topSuburbs = toTopCounts(suburbCounts, 5);
  const hasRenderedParcels = visibleParcelCount > 0;

  let summary: string;
  if (!hasRenderedParcels) {
    summary =
      'No parcel or zoning features are currently rendered in the viewport. Zoom in to parcel tile visibility or enable a parcel/zoning layer.';
  } else {
    const parts: string[] = [`${visibleParcelCount} visible parcel${visibleParcelCount === 1 ? '' : 's'}`];
    if (valuation) {
      parts.push(
        `valuations ${formatZar(valuation.min)}–${formatZar(valuation.max)} (median ${formatZar(valuation.median)}, n=${valuation.count})`
      );
    }
    if (topZoning.length > 0) {
      parts.push(
        `top zoning: ${topZoning.slice(0, 3).map((z) => `${z.label} (${z.count})`).join(', ')}`
      );
    }
    if (topSuburbs.length > 0) {
      parts.push(
        `top suburbs: ${topSuburbs.slice(0, 3).map((s) => `${s.label} (${s.count})`).join(', ')}`
      );
    }
    summary = parts.join('; ') + '.';
  }

  return {
    visibleParcelCount,
    valuation,
    topZoning,
    topSuburbs,
    hasRenderedParcels,
    summary,
  };
}

/**
 * Builds the full viewport stats snapshot passed to MapRightRail / MarketChatPanel.
 */
export function buildViewportStatsSnapshot(options: {
  map: MapViewportReadable | null | undefined;
  activeLayers: string[];
  features?: ReadonlyArray<Record<string, unknown>>;
  scrubber?: (props: Record<string, unknown>) => Record<string, unknown>;
}): ViewportStatsSnapshot {
  const { map, activeLayers, scrubber } = options;
  const centerObj = map?.getCenter?.();
  const zoom = map?.getZoom?.();
  const visibleBounds = map?.getBounds?.()?.toArray();
  const resolvedFeatures =
    options.features ?? getScopedVisibleParcelFeatures(map, scrubber);
  const aggregates = computeViewportAggregates(resolvedFeatures);

  return {
    center: [centerObj?.lng, centerObj?.lat],
    zoom,
    visibleBounds,
    activeLayers,
    message: aggregates.summary,
    ...aggregates,
  };
}
