/**
 * ============================================================
 * FILE: src/services/planning/municipalDisposalService.ts
 * PURPOSE:
 *   On-demand single-parcel municipal land disposal screening service
 *   for City of Cape Town MATR property disposals (`cct-property-disposals`).
 *   Parses and filters tabular disposal rows, resolves a single selected erf
 *   via cctOpenDataClient, queries nearby MyCiTi stations and parking zones
 *   within a local EPSG:4326 bounding box, and orchestrates live
 *   HousingSuitabilityService, DevelopmentRightsService, UdzTaxService,
 *   and FY2026/27 post-SAPOA computeCoctRates() underwriting.
 *
 * RESPONSIBILITIES:
 *   - Parse and normalize raw ArcGIS table rows from `cct-property-disposals`
 *   - Filter disposal rows by suburb, disposal method, reserve price band, and search query
 *   - Resolve a single selected erf on demand via resolveParcelByErf with EPSG:4326
 *     and Null-Island [0, 0] validation
 *   - Mark unmatched erven explicitly as UNMATCHED_CADASTRE with Unavailable metrics
 *   - Query `cct-myciti-stations` and `cct-parking-zones` within a local bbox via
 *     queryOpenDatasetGeoJson and surface partial failures without dropping results
 *   - Compute permissible GFA (guarded by statutory DMS zone allowlist), parking relief,
 *     Section 13quat UDZ eligibility, FY2026/27 municipal rates via computeCoctRates()
 *     strictly on GV roll valuations, and reserve price per bulk m²
 *   - Build pre-filled AddDealDialog initialData for promotion into /app/deals
 *
 * ARCHITECTURE ROLE:
 *   Domain orchestration service consumed by MunicipalDisposalsPanel inside PlanningPage.
 *
 * KEY ELEMENTS:
 *   - MunicipalDisposalRecord, MunicipalDisposalScreeningResult
 *   - parseDisposalRow, filterDisposalRecords, buildLocalBbox
 *   - screenMunicipalDisposalParcel, buildDealInitialDataFromDisposal
 *
 * DEPENDENCIES:
 *   - @turf/distance, @turf/helpers (modular Turf imports only)
 *   - @/services/openDataCatalogService (getOpenDatasetById, queryOpenDatasetGeoJson)
 *   - @/source_connectors/cctOpenDataClient (resolveParcelByErf, isValidWgs84)
 *   - @/services/planning/HousingSuitabilityService
 *   - @/services/planning/DevelopmentRightsService
 *   - @/services/tax/UdzTaxService
 *   - @/services/municipalRatesService (computeCoctRates)
 *
 * DATA FLOW:
 *   Input:
 *     Tabular disposal attributes from cct-property-disposals + user selection
 *   Output:
 *     MunicipalDisposalScreeningResult and pre-filled AddDealDialog initialData
 *
 * CHANGE NOTES:
 *   - Updated 2026-12-29: Switched rates to computeCoctRates() FY2026/27 post-SAPOA strictly
 *     on GV roll municipalValuationZar (no reserve-price fallback), added statutory DMS zone
 *     allowlist to block public-zone fallback bulk rights, downgraded MATR finding to ESTIMATED,
 *     and gated valuationTier on positive municipalValuationZar.
 *   - Created 2026-12-29 to embed municipal disposal screening inside /app/planning
 *     and /app/deals without adding new backend endpoints or top-level routes.
 *
 * AI AGENT NOTES:
 *   - Strictly enforce EPSG:4326 [longitude, latitude] and reject [0, 0] Null Island.
 *   - Always delegate FY2026/27 municipal rates to computeCoctRates(); never hardcode factors
 *     or substitute auction reserve prices for General Valuation Roll values.
 *   - Never fabricate zoning, extent, bulk rights on public zones, or reserve price — emit null so UI shows Unavailable.
 * ============================================================
 */

import distance from '@turf/distance';
import { point } from '@turf/helpers';
import type { Feature } from 'geojson';
import {
  getOpenDatasetById,
  queryOpenDatasetGeoJson,
  type QueryDatasetOptions,
} from '@/services/openDataCatalogService';
import {
  resolveParcelByErf,
  isValidWgs84,
  type ResolvedStatutoryParcel,
} from '@/source_connectors/cctOpenDataClient';
import {
  HousingSuitabilityService,
  DEFAULT_HOUSING_WEIGHTS,
  type HousingSuitabilitySpatialContext,
} from '@/services/planning/HousingSuitabilityService';
import {
  DevelopmentRightsService,
  type DevelopmentRightsResult,
} from '@/services/planning/DevelopmentRightsService';
import { UdzTaxService } from '@/services/tax/UdzTaxService';
import {
  computeCoctRates,
  type CoctRatesCategory,
  type ComputeCoctRatesResult,
} from '@/services/municipalRatesService';
import type { OpenDatasetFeaturePayload, OpenDatasetItem, OpenDatasetTableRow } from '@/types/openData';
import type { HousingSuitabilityScore, HousingSuitabilityWeights } from '@/types/planning';
import type { UdzEligibilityResult } from '@/types/tax';
import type { AddDealDialogProps } from '@/components/deals/AddDealDialog';
import type { SpatialFindingSnapshot } from '@/types/domain';
import { DataConfidenceTier } from '@/types/confidence';

export type ReservePriceBand = 'all' | 'under_1m' | '1m_to_5m' | '5m_to_20m' | 'over_20m' | 'unavailable';

export interface MunicipalDisposalRecord {
  id: string;
  erfNumber: string | null;
  suburb: string;
  disposalMethod: string;
  reservePriceZar: number | null;
  extentM2: number | null;
  zoningCode: string | null;
  address: string | null;
  status: string | null;
  auctionDate: string | null;
  rawAttributes: OpenDatasetTableRow;
}

export interface MunicipalDisposalFilterState {
  searchQuery: string;
  suburb: string;
  disposalMethod: string;
  priceBand: ReservePriceBand;
}

export interface TransitProximitySummary {
  status: 'available' | 'unavailable';
  nearestStationName: string | null;
  nearestDistanceMeters: number | null;
  stopsWithin800m: number;
  stopsWithin1500m: number;
}

export interface ParkingZoneSummary {
  status: 'available' | 'unavailable';
  zone: 'Standard' | 'PT1' | 'PT2';
  matchedZoneName: string | null;
  tariffTier: string | null;
}

export interface MunicipalDisposalScreeningResult {
  disposal: MunicipalDisposalRecord;
  matchStatus: 'MATCHED' | 'UNMATCHED_CADASTRE';
  unmatchedReason: string | null;
  parcel: ResolvedStatutoryParcel | null;
  coordinates: [number, number] | null;
  zoningCode: string | null;
  extentM2: number | null;
  transit: TransitProximitySummary;
  parking: ParkingZoneSummary;
  developmentRights: DevelopmentRightsResult | null;
  udzEligibility: UdzEligibilityResult | null;
  municipalRates: ComputeCoctRatesResult | null;
  reservePricePerBulkSqmZar: number | null;
  suitabilityScore: HousingSuitabilityScore | null;
  partialFailures: string[];
  screenedAt: string;
}

export interface ScreenDisposalParcelDeps {
  resolveParcelFn?: (erfQuery: string) => Promise<ResolvedStatutoryParcel | null>;
  queryGeoJsonFn?: (
    dataset: OpenDatasetItem,
    options?: QueryDatasetOptions
  ) => Promise<OpenDatasetFeaturePayload>;
  weights?: HousingSuitabilityWeights;
  radiusMeters?: number;
  signal?: AbortSignal;
}

/**
 * Statutory CoCT DMS zones permitted to evaluate bulk development rights during
 * municipal disposal screening. Public/restricted zones (OS2, TR2, CO1, UT) and
 * unlisted zones are intentionally excluded to prevent fallback FAR fabrication.
 */
const STATUTORY_DMS_BULK_ZONE_ALLOWLIST = new Set<string>([
  'SR1',
  'SR2',
  'GR1',
  'GR2',
  'GR3',
  'GR4',
  'GR5',
  'GR6',
  'GB1',
  'GB2',
  'GB3',
  'GB4',
  'GB5',
  'GB6',
  'GB7',
  'MU1',
  'MU2',
  'MU3',
]);

function isAllowlistedDmsBulkZone(zoningCode: string | null): boolean {
  if (!zoningCode) return false;
  return STATUTORY_DMS_BULK_ZONE_ALLOWLIST.has(zoningCode.trim().toUpperCase());
}

/**
 * Maps a CoCT DMS zoning code to a canonical FY2026/27 rating category for
 * computeCoctRates(). Returns null for public/unmappable zones (e.g., OS2, TR2,
 * CO1, UT, AG) so municipal rates fail closed instead of defaulting to residential.
 */
function mapZoningToRatesCategory(zoningCode: string | null): CoctRatesCategory | null {
  if (!zoningCode) return null;
  const upper = zoningCode.trim().toUpperCase();
  if (!upper) return null;

  if (/^(GI[12]|RI)(?:\b|[\s\-_/])/.test(upper) || /\b(GENERAL\s+INDUSTRIAL|RISK\s+INDUSTRY|INDUSTRIAL)\b/.test(upper)) {
    return 'industrial';
  }
  if (
    /^(GB[1-7]|MU[1-3]|LB[12])(?:\b|[\s\-_/])/.test(upper) ||
    /\b(GENERAL\s+BUSINESS|LOCAL\s+BUSINESS|MIXED\s+USE|COMMERCIAL)\b/.test(upper)
  ) {
    return 'commercial';
  }
  if (/^(SR[12]|GR[1-6])(?:\b|[\s\-_/])/.test(upper) || /\b(SINGLE|GENERAL)\s+RESIDENTIAL\b/.test(upper)) {
    return 'residential';
  }

  return null;
}

function pickField(row: OpenDatasetTableRow, candidates: string[]): unknown {
  for (const key of candidates) {
    if (key in row && row[key] !== null && row[key] !== undefined && String(row[key]).trim() !== '') {
      return row[key];
    }
  }
  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(row)) {
    lowerMap.set(k.toLowerCase(), v);
  }
  for (const key of candidates) {
    const val = lowerMap.get(key.toLowerCase());
    if (val !== null && val !== undefined && String(val).trim() !== '') {
      return val;
    }
  }
  return null;
}

function parsePositiveZar(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string') {
    const cleaned = value.replace(/[^0-9.-]/g, '');
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function normalizeErfNumber(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim().replace(/^erf\s*/i, '').trim();
  if (!raw || raw === '0' || raw.toLowerCase() === 'n/a' || raw.toLowerCase() === 'null') {
    return null;
  }
  return raw;
}

/**
 * Normalizes a raw ArcGIS table row from `cct-property-disposals` into a typed
 * MunicipalDisposalRecord without fabricating missing reserve prices or erf numbers.
 */
export function parseDisposalRow(
  row: OpenDatasetTableRow,
  index: number
): MunicipalDisposalRecord {
  const objectId = pickField(row, ['OBJECTID', 'FID', 'ID', 'GLOBALID']);
  const erfNumber = normalizeErfNumber(
    pickField(row, ['ERF_NO', 'ERF_NUMBER', 'ERF', 'PRTY_NMBR', 'ERF_NUM'])
  );
  const suburbRaw = pickField(row, [
    'SUBURB',
    'OFC_SBRB_NAME',
    'ALLOTMENT_AREA',
    'SUBURB_NAME',
    'LOCALITY',
  ]);
  const methodRaw = pickField(row, [
    'DISPOSAL_METHOD',
    'METHOD',
    'DISPOSAL_TYPE',
    'TRANSACTION_TYPE',
    'TYPE',
  ]);
  const reservePriceZar = parsePositiveZar(
    pickField(row, [
      'RESERVE_PRICE_ZAR',
      'RESERVE_PRICE',
      'UPSET_PRICE_ZAR',
      'UPSET_PRICE',
      'PRICE_ZAR',
      'MARKET_VALUE_ZAR',
    ])
  );
  const extentM2 = parsePositiveZar(
    pickField(row, ['EXTENT_M2', 'AREA_SQM', 'EXTENT', 'SIZE_M2', 'LAND_EXTENT'])
  );
  const zoningRaw = pickField(row, ['ZONING', 'ZONING_CODE', 'DMS_ZONING']);
  const addressRaw = pickField(row, ['ADDRESS', 'STREET_ADDRESS', 'LOCATION', 'PROPERTY_DESC']);
  const statusRaw = pickField(row, ['STATUS', 'DISPOSAL_STATUS', 'STAGE']);
  const auctionDateRaw = pickField(row, ['AUCTION_DATE', 'CLOSING_DATE', 'DISPOSAL_DATE', 'DATE']);

  let auctionDate: string | null = null;
  if (typeof auctionDateRaw === 'number' && Number.isFinite(auctionDateRaw) && auctionDateRaw > 0) {
    const parsedDate = new Date(auctionDateRaw);
    if (!Number.isNaN(parsedDate.getTime())) {
      auctionDate = parsedDate.toISOString().split('T')[0];
    }
  } else if (typeof auctionDateRaw === 'string' && auctionDateRaw.trim()) {
    auctionDate = auctionDateRaw.trim();
  }

  return {
    id: objectId !== null ? `disposal-${String(objectId).trim()}` : `disposal-row-${index + 1}`,
    erfNumber,
    suburb: suburbRaw ? String(suburbRaw).trim() : 'Unspecified Suburb',
    disposalMethod: methodRaw ? String(methodRaw).trim() : 'Unspecified',
    reservePriceZar,
    extentM2,
    zoningCode: zoningRaw ? String(zoningRaw).trim() : null,
    address: addressRaw ? String(addressRaw).trim() : null,
    status: statusRaw ? String(statusRaw).trim() : null,
    auctionDate,
    rawAttributes: row,
  };
}

/**
 * Filters municipal disposal records by search query, suburb, disposal method, and reserve price band.
 */
export function filterDisposalRecords(
  records: MunicipalDisposalRecord[],
  filters: MunicipalDisposalFilterState
): MunicipalDisposalRecord[] {
  const query = filters.searchQuery.trim().toLowerCase();
  const suburbFilter = filters.suburb.trim().toLowerCase();
  const methodFilter = filters.disposalMethod.trim().toLowerCase();

  return records.filter((rec) => {
    if (suburbFilter && suburbFilter !== 'all' && rec.suburb.toLowerCase() !== suburbFilter) {
      return false;
    }

    if (methodFilter && methodFilter !== 'all' && rec.disposalMethod.toLowerCase() !== methodFilter) {
      return false;
    }

    if (filters.priceBand !== 'all') {
      const price = rec.reservePriceZar;
      if (filters.priceBand === 'unavailable') {
        if (price !== null) return false;
      } else {
        if (price === null) return false;
        if (filters.priceBand === 'under_1m' && price >= 1_000_000) return false;
        if (filters.priceBand === '1m_to_5m' && (price < 1_000_000 || price > 5_000_000)) return false;
        if (filters.priceBand === '5m_to_20m' && (price <= 5_000_000 || price > 20_000_000)) return false;
        if (filters.priceBand === 'over_20m' && price <= 20_000_000) return false;
      }
    }

    if (query) {
      const haystack = [
        rec.erfNumber ?? '',
        rec.suburb,
        rec.disposalMethod,
        rec.address ?? '',
        rec.status ?? '',
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }

    return true;
  });
}

/**
 * Validates EPSG:4326 [lng, lat] (rejecting Null Island [0, 0] and out-of-range values)
 * and builds a bounded local [minLng, minLat, maxLng, maxLat] envelope in degrees.
 */
export function buildLocalBbox(
  coord: [number, number],
  radiusMeters = 1500
): [number, number, number, number] {
  const [lng, lat] = coord;
  if (!isValidWgs84(lng, lat)) {
    throw new RangeError('Invalid EPSG:4326 coordinates: Null Island [0,0] or out-of-range values rejected.');
  }
  const safeRadius = Math.max(100, Math.min(25_000, radiusMeters));
  const latDelta = safeRadius / 111_320;
  const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  const lngDelta = safeRadius / (111_320 * cosLat);
  return [
    Number((lng - lngDelta).toFixed(6)),
    Number((lat - latDelta).toFixed(6)),
    Number((lng + lngDelta).toFixed(6)),
    Number((lat + latDelta).toFixed(6)),
  ];
}

function isCapeTownWgs84(coord: [number, number]): boolean {
  const [lng, lat] = coord;
  if (!isValidWgs84(lng, lat)) return false;
  return lng >= 16 && lng <= 21 && lat >= -36 && lat <= -30;
}

function extractPointLngLat(feature: Feature): [number, number] | null {
  if (!feature.geometry) return null;
  if (feature.geometry.type === 'Point') {
    const coords = feature.geometry.coordinates;
    if (Array.isArray(coords) && coords.length >= 2) {
      const pair: [number, number] = [Number(coords[0]), Number(coords[1])];
      return isCapeTownWgs84(pair) ? pair : null;
    }
  }
  return null;
}

function resolveParkingZoneFromFeatures(features: Feature[]): ParkingZoneSummary {
  if (features.length === 0) {
    return {
      status: 'available',
      zone: 'Standard',
      matchedZoneName: null,
      tariffTier: null,
    };
  }

  let detectedZone: 'Standard' | 'PT1' | 'PT2' = 'Standard';
  let matchedName: string | null = null;
  let tariffTier: string | null = null;

  for (const feat of features) {
    const props = (feat.properties ?? {}) as Record<string, unknown>;
    const zoneName = String(props.ZONE_NAME ?? props.PT_ZONE ?? props.NAME ?? '').trim();
    const tier = String(props.TARIFF_TIER ?? props.PT_AREA ?? props.CATEGORY ?? '').trim();
    const combined = `${zoneName} ${tier}`.toUpperCase();

    if (!matchedName && zoneName) matchedName = zoneName;
    if (!tariffTier && tier) tariffTier = tier;

    if (combined.includes('PT2') || combined.includes('PT 2')) {
      detectedZone = 'PT2';
      if (zoneName) matchedName = zoneName;
      if (tier) tariffTier = tier;
      break;
    }
    if (combined.includes('PT1') || combined.includes('PT 1')) {
      detectedZone = 'PT1';
      if (zoneName) matchedName = zoneName;
      if (tier) tariffTier = tier;
    }
  }

  return {
    status: 'available',
    zone: detectedZone,
    matchedZoneName: matchedName,
    tariffTier,
  };
}

function buildUnmatchedResult(
  disposal: MunicipalDisposalRecord,
  reason: string
): MunicipalDisposalScreeningResult {
  return {
    disposal,
    matchStatus: 'UNMATCHED_CADASTRE',
    unmatchedReason: reason,
    parcel: null,
    coordinates: null,
    zoningCode: disposal.zoningCode,
    extentM2: disposal.extentM2,
    transit: {
      status: 'unavailable',
      nearestStationName: null,
      nearestDistanceMeters: null,
      stopsWithin800m: 0,
      stopsWithin1500m: 0,
    },
    parking: {
      status: 'unavailable',
      zone: 'Standard',
      matchedZoneName: null,
      tariffTier: null,
    },
    developmentRights: null,
    udzEligibility: null,
    municipalRates: null,
    reservePricePerBulkSqmZar: null,
    suitabilityScore: null,
    partialFailures: [],
    screenedAt: new Date().toISOString(),
  };
}

/**
 * Resolves a single municipal disposal erf on demand via cctOpenDataClient, validates
 * EPSG:4326 coordinates, queries nearby MyCiTi stations and parking zones within a
 * bounded local bbox, and computes live bulk rights (for statutory DMS zones), UDZ eligibility,
 * FY2026/27 post-SAPOA rates on GV roll valuations, reserve price per bulk m², and
 * HousingSuitabilityService scores.
 */
export async function screenMunicipalDisposalParcel(
  disposal: MunicipalDisposalRecord,
  deps: ScreenDisposalParcelDeps = {}
): Promise<MunicipalDisposalScreeningResult> {
  if (!disposal.erfNumber) {
    return buildUnmatchedResult(
      disposal,
      'Disposal record does not contain a valid Erf identifier.'
    );
  }

  const resolveFn = deps.resolveParcelFn ?? ((term: string) => resolveParcelByErf(term));
  const queryGeoJson = deps.queryGeoJsonFn ?? queryOpenDatasetGeoJson;
  const radiusMeters = deps.radiusMeters ?? 1500;

  let resolvedParcel: ResolvedStatutoryParcel | null = null;
  try {
    resolvedParcel = await resolveFn(disposal.erfNumber);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Cadastre lookup failed';
    return buildUnmatchedResult(disposal, `Cadastre resolution failed: ${message}`);
  }

  if (!resolvedParcel || !isCapeTownWgs84(resolvedParcel.coordinates)) {
    return buildUnmatchedResult(
      disposal,
      `Erf ${disposal.erfNumber} could not be matched to a verified EPSG:4326 City of Cape Town cadastre parcel.`
    );
  }

  const coords: [number, number] = resolvedParcel.coordinates;
  const bbox = buildLocalBbox(coords, radiusMeters);
  const mycitiDataset = getOpenDatasetById('cct-myciti-stations');
  const parkingDataset = getOpenDatasetById('cct-parking-zones');

  const partialFailures: string[] = [];

  const [mycitiOutcome, parkingOutcome] = await Promise.allSettled([
    mycitiDataset
      ? queryGeoJson(mycitiDataset, {
          bbox,
          limit: 50,
          signal: deps.signal,
          throwOnError: true,
        })
      : Promise.reject(new Error('MyCiTi stations catalog entry not found')),
    parkingDataset
      ? queryGeoJson(parkingDataset, {
          bbox,
          limit: 25,
          signal: deps.signal,
          throwOnError: true,
        })
      : Promise.reject(new Error('Parking zones catalog entry not found')),
  ]);

  let transit: TransitProximitySummary = {
    status: 'unavailable',
    nearestStationName: null,
    nearestDistanceMeters: null,
    stopsWithin800m: 0,
    stopsWithin1500m: 0,
  };

  if (mycitiOutcome.status === 'fulfilled') {
    const origin = point(coords);
    let nearestMeters: number | null = null;
    let nearestName: string | null = null;
    let stopsWithin800m = 0;
    let stopsWithin1500m = 0;

    for (const feat of mycitiOutcome.value.featureCollection.features) {
      const pt = extractPointLngLat(feat);
      if (!pt) continue;
      const distMeters = Math.round(distance(origin, point(pt), { units: 'kilometers' }) * 1000);
      if (distMeters <= 800) stopsWithin800m += 1;
      if (distMeters <= 1500) stopsWithin1500m += 1;
      if (nearestMeters === null || distMeters < nearestMeters) {
        nearestMeters = distMeters;
        const props = (feat.properties ?? {}) as Record<string, unknown>;
        const rawName = props.STOP_NAME ?? props.STATION_NAME ?? props.NAME;
        nearestName = rawName ? String(rawName).trim() : 'MyCiTi Stop';
      }
    }

    transit = {
      status: nearestMeters !== null ? 'available' : 'unavailable',
      nearestStationName: nearestName,
      nearestDistanceMeters: nearestMeters,
      stopsWithin800m,
      stopsWithin1500m,
    };
  } else {
    partialFailures.push('MyCiTi transit stations query unavailable');
  }

  let parking: ParkingZoneSummary = {
    status: 'unavailable',
    zone: 'Standard',
    matchedZoneName: null,
    tariffTier: null,
  };

  if (parkingOutcome.status === 'fulfilled') {
    parking = resolveParkingZoneFromFeatures(parkingOutcome.value.featureCollection.features);
  } else {
    partialFailures.push('Public parking management zones query unavailable');
  }

  const zoningCode = resolvedParcel.zoningCode?.trim() || disposal.zoningCode?.trim() || null;
  const extentM2 =
    typeof resolvedParcel.extentM2 === 'number' && resolvedParcel.extentM2 > 0
      ? resolvedParcel.extentM2
      : disposal.extentM2;

  const developmentRights =
    zoningCode && isAllowlistedDmsBulkZone(zoningCode) && extentM2 && extentM2 > 0
      ? DevelopmentRightsService.evaluateDevelopmentRights({
          zoningCode,
          erfAreaSqm: extentM2,
          parkingZone: parking.zone,
        })
      : null;

  let udzEligibility: UdzEligibilityResult | null = null;
  try {
    udzEligibility = UdzTaxService.checkEligibility(coords);
  } catch {
    partialFailures.push('SARS Section 13quat UDZ boundary evaluation unavailable');
  }

  const municipalValuationZar =
    typeof resolvedParcel.municipalValuationZar === 'number' &&
    Number.isFinite(resolvedParcel.municipalValuationZar) &&
    resolvedParcel.municipalValuationZar > 0
      ? resolvedParcel.municipalValuationZar
      : null;
  const ratesCategory = mapZoningToRatesCategory(zoningCode);
  const municipalRates =
    municipalValuationZar !== null && ratesCategory !== null
      ? computeCoctRates({
          marketValueZar: municipalValuationZar,
          category: ratesCategory,
        })
      : null;

  const reservePricePerBulkSqmZar =
    disposal.reservePriceZar &&
    disposal.reservePriceZar > 0 &&
    developmentRights &&
    developmentRights.maxGfaSqm > 0
      ? Math.round(disposal.reservePriceZar / developmentRights.maxGfaSqm)
      : null;

  const spatialContext: HousingSuitabilitySpatialContext = {
    isMunicipalDisposal: true,
    disposalMethod: disposal.disposalMethod,
    reservePriceZar: disposal.reservePriceZar,
    nearestTransitDistanceMeters: transit.nearestDistanceMeters,
    nearestTransitStationName: transit.nearestStationName,
    transitStopsWithin800m: transit.status === 'available' ? transit.stopsWithin800m : null,
    parkingZone: parking.status === 'available' ? parking.zone : null,
    parkingZoneName: parking.matchedZoneName,
    inPriorityTransformationZone: udzEligibility ? udzEligibility.isEligible : null,
  };

  const suitabilityScore = HousingSuitabilityService.evaluateParcelSuitability(
    {
      id: resolvedParcel.parcelId,
      erfNumber: resolvedParcel.erfNumber,
      address: resolvedParcel.address,
      suburb: resolvedParcel.suburb || disposal.suburb,
      allotmentArea: resolvedParcel.suburb || disposal.suburb,
      areaSqm: extentM2 ?? 0,
      zoning: zoningCode ?? '',
      zoningCategory: zoningCode ?? '',
      owner: 'City of Cape Town (Municipal Disposal)',
      center: resolvedParcel.center,
    },
    deps.weights ?? DEFAULT_HOUSING_WEIGHTS,
    'municipal-disposal-screening',
    spatialContext
  );

  return {
    disposal,
    matchStatus: 'MATCHED',
    unmatchedReason: null,
    parcel: resolvedParcel,
    coordinates: coords,
    zoningCode,
    extentM2,
    transit,
    parking,
    developmentRights,
    udzEligibility,
    municipalRates,
    reservePricePerBulkSqmZar,
    suitabilityScore,
    partialFailures,
    screenedAt: new Date().toISOString(),
  };
}

/**
 * Builds pre-filled AddDealDialog initialData from a municipal disposal row and
 * its on-demand screening result so deals persist through useDeals and reuse
 * dealMemoPdfBuilder without a new PDF template.
 */
export function buildDealInitialDataFromDisposal(
  disposal: MunicipalDisposalRecord,
  screening?: MunicipalDisposalScreeningResult | null
): NonNullable<AddDealDialogProps['initialData']> {
  const erfLabel = disposal.erfNumber || disposal.id;
  const suburbLabel = screening?.parcel?.suburb || disposal.suburb;
  const address =
    screening?.parcel?.address ||
    disposal.address ||
    (disposal.erfNumber ? `Erf ${disposal.erfNumber}, ${suburbLabel}` : suburbLabel);

  const nowIso = screening?.screenedAt ?? new Date().toISOString();

  const spatialFindings: SpatialFindingSnapshot[] = [
    {
      id: `matr-disposal-${disposal.id}`,
      title: 'Municipal Land Disposal (MATR)',
      tier: DataConfidenceTier.ESTIMATED,
      source: 'City of Cape Town — Property Management Directorate (cct-property-disposals)',
      details: `Method: ${disposal.disposalMethod}. Reserve price: ${
        disposal.reservePriceZar
          ? `R ${disposal.reservePriceZar.toLocaleString('en-ZA')}`
          : 'Unavailable'
      }. MFMA Section 14(2) Council determinations and MATR 2008 approvals require verification.`,
      timestamp: nowIso,
    },
  ];

  if (screening?.matchStatus === 'UNMATCHED_CADASTRE') {
    spatialFindings.push({
      id: `matr-unmatched-${disposal.id}`,
      title: 'Cadastre Match Status: UNMATCHED_CADASTRE',
      tier: DataConfidenceTier.UNAVAILABLE,
      source: 'City of Cape Town Corporate GIS Cadastre',
      details:
        screening.unmatchedReason ||
        'Erf could not be matched to a verified cadastre polygon; verify SG diagram before bidding.',
      timestamp: nowIso,
    });
  }

  if (screening?.developmentRights) {
    spatialFindings.push({
      id: `matr-bulk-${disposal.id}`,
      title: `DMS Bulk Rights (${screening.developmentRights.zoningCode})`,
      tier: DataConfidenceTier.COMPUTED,
      source: 'CoCT Development Management Scheme (DMS 2015)',
      details: `Permissible GFA: ${screening.developmentRights.maxGfaSqm.toLocaleString('en-ZA')} m² | Parking zone: ${screening.developmentRights.parkingStandard.zone} (${screening.developmentRights.parkingStandard.totalBaysRequired} bays required)${
        screening.reservePricePerBulkSqmZar
          ? ` | Reserve / bulk m²: R ${screening.reservePricePerBulkSqmZar.toLocaleString('en-ZA')}`
          : ''
      }.`,
      timestamp: nowIso,
    });
  }

  if (screening?.udzEligibility) {
    spatialFindings.push({
      id: `matr-udz-${disposal.id}`,
      title: screening.udzEligibility.isEligible
        ? `Section 13quat UDZ Eligible (${screening.udzEligibility.zoneName})`
        : 'Outside Section 13quat UDZ Boundary',
      tier: DataConfidenceTier.COMPUTED,
      source: 'SARS / City of Cape Town UDZ Register',
      details: screening.udzEligibility.isEligible
        ? `Within promulgated UDZ (${screening.udzEligibility.zoneName}).`
        : `${screening.udzEligibility.distanceMeters.toLocaleString('en-ZA')}m to nearest UDZ (${screening.udzEligibility.nearestZoneName}).`,
      timestamp: nowIso,
    });
  }

  if (screening?.transit.status === 'available' && screening.transit.nearestDistanceMeters !== null) {
    spatialFindings.push({
      id: `matr-transit-${disposal.id}`,
      title: 'MyCiTi Transit Proximity',
      tier: DataConfidenceTier.VERIFIED,
      source: 'City of Cape Town — Urban Mobility Directorate (MyCiTi)',
      details: `Nearest stop: ${screening.transit.nearestStationName ?? 'MyCiTi Stop'} (${screening.transit.nearestDistanceMeters.toLocaleString('en-ZA')}m away; ${screening.transit.stopsWithin800m} stop(s) within 800m).`,
      timestamp: nowIso,
    });
  }

  const notesLines: string[] = [
    `Municipal Disposal Screening (MATR) — Erf ${erfLabel}, ${suburbLabel}`,
    `Disposal Method: ${disposal.disposalMethod}`,
    `Reserve Price: ${
      disposal.reservePriceZar
        ? `R ${disposal.reservePriceZar.toLocaleString('en-ZA')}`
        : 'Unavailable'
    }`,
    `Cadastre Status: ${screening?.matchStatus ?? 'UNSCREENED'}`,
  ];

  if (screening?.developmentRights) {
    notesLines.push(
      `Permissible GFA: ${screening.developmentRights.maxGfaSqm.toLocaleString('en-ZA')} m² (${screening.developmentRights.zoningCode}, Parking: ${screening.developmentRights.parkingStandard.zone})`
    );
  }
  if (screening?.reservePricePerBulkSqmZar) {
    notesLines.push(
      `Reserve Price / Bulk m²: R ${screening.reservePricePerBulkSqmZar.toLocaleString('en-ZA')} / m²`
    );
  }
  if (screening?.udzEligibility) {
    notesLines.push(
      `SARS Section 13quat UDZ: ${
        screening.udzEligibility.isEligible
          ? `Eligible (${screening.udzEligibility.zoneName})`
          : `Outside (${screening.udzEligibility.distanceMeters}m to ${screening.udzEligibility.nearestZoneName})`
      }`
    );
  }
  if (screening?.suitabilityScore) {
    notesLines.push(
      `Housing Suitability Score: ${screening.suitabilityScore.compositeScore}/100 (${screening.suitabilityScore.tier})`
    );
  }
  notesLines.push(
    'Disclaimer: Advisory screening under City of Cape Town Open Data Policy, FY2026/27 post-SAPOA property rates tariffs, and Municipal Asset Transfer Regulations (MATR 2008) / MFMA Section 14(2).'
  );

  const isHighPriority =
    Boolean(screening?.udzEligibility?.isEligible) ||
    screening?.suitabilityScore?.tier === 'High Priority';

  const hasVerifiedGvValuation =
    typeof screening?.parcel?.municipalValuationZar === 'number' &&
    Number.isFinite(screening.parcel.municipalValuationZar) &&
    screening.parcel.municipalValuationZar > 0;

  return {
    projectName: `MATR Disposal — Erf ${erfLabel} (${suburbLabel})`,
    parcelId: screening?.parcel?.parcelId || (disposal.erfNumber ? `erf-${disposal.erfNumber}` : disposal.id),
    erfNumber: disposal.erfNumber ?? undefined,
    address,
    zoningCode: screening?.zoningCode ?? undefined,
    stage: 'lead',
    priority: isHighPriority ? 'High' : 'Medium',
    value: disposal.reservePriceZar ?? undefined,
    coordinates: screening?.coordinates ?? undefined,
    areaSqm: screening?.extentM2 ?? undefined,
    areaTier: screening?.extentM2 ? DataConfidenceTier.COMPUTED : DataConfidenceTier.UNAVAILABLE,
    valuationTier: hasVerifiedGvValuation
      ? DataConfidenceTier.VERIFIED
      : DataConfidenceTier.UNAVAILABLE,
    spatialFindings,
    notes: notesLines.join('\n'),
  };
}
