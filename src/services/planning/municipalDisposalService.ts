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
 *   and FY2026/27 post-SAPOA computeCoctRates() rates underwriting strictly
 *   on verified General Valuation Roll values.
 *
 * RESPONSIBILITIES:
 *   - Parse and normalize raw ArcGIS table rows from `cct-property-disposals`,
 *     extracting structured MFMA s14 / MATR 2008 / public-place closure gates
 *     without inventing missing Council resolution numbers or dates
 *   - Filter disposal rows by suburb, disposal method, reserve price band, and search query
 *   - Resolve a single selected erf on demand via resolveParcelByErf with EPSG:4326
 *     and Null-Island [0, 0] validation
 *   - Mark unmatched erven explicitly as UNMATCHED_CADASTRE with Unavailable metrics
 *   - Query `cct-myciti-stations` and `cct-parking-zones` within a local bbox via
 *     queryOpenDatasetGeoJson and surface partial failures without dropping results
 *   - Compute permissible GFA (failing closed on public/unverified zones), parking relief,
 *     Section 13quat UDZ eligibility, FY2026/27 post-SAPOA rates via computeCoctRates()
 *     strictly on verified GV roll values, and reserve price per bulk m²
 *   - Build pre-filled AddDealDialog initialData for promotion into /app/deals
 *     with accurate confidence tiers and statutory gate findings
 *
 * ARCHITECTURE ROLE:
 *   Domain orchestration service consumed by MunicipalDisposalsPanel inside PlanningPage.
 *
 * KEY ELEMENTS:
 *   - MunicipalDisposalRecord, MunicipalDisposalScreeningResult, MunicipalDisposalStatutoryGates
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
 *   - 2026-12-29: Fail-closed municipal disposal underwriting — separated GV roll valuation
 *     from auction reserve price, migrated rates to FY2026/27 post-SAPOA computeCoctRates(),
 *     blocked fallback/public-zone bulk and reserve/bulk m², added structured MFMA s14(2) /
 *     MATR 2008 / public-place closure statutory gates, and downgraded unconfirmed confidence tiers.
 *   - Created 2026-12-29 to embed municipal disposal screening inside /app/planning
 *     and /app/deals without adding new backend endpoints or top-level routes.
 *
 * AI AGENT NOTES:
 *   - Strictly enforce EPSG:4326 [longitude, latitude] and reject [0, 0] Null Island.
 *   - Always delegate FY2026/27 municipal rates to computeCoctRates() strictly on verified
 *     GV roll values (MPRA Act 6 of 2004 Sections 30 & 46); never pass auction reserve prices.
 *   - Never fabricate zoning, extent, reserve price, Council resolutions, or public-zone bulk.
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
  isPublicRezoningRequiredZone,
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

export type StatutoryGateStatus = 'confirmed' | 'unverified' | 'not_applicable';

export interface MunicipalDisposalStatutoryGates {
  /** MFMA Act 56 of 2003 Section 14(2) Council determination gate */
  mfmaSection14CouncilDetermination: StatutoryGateStatus;
  /** Explicit Council resolution reference from source attributes, or null when omitted */
  councilResolutionRef: string | null;
  /** MATR 2008 (GN R.878) public participation and fair-market valuation gate */
  matrPublicParticipation: StatutoryGateStatus;
  /** Statutory public-place closure & rezoning gate (applicable for OS/TR/CO/UT public zones) */
  publicPlaceClosureStatus: StatutoryGateStatus;
}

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
  statutoryGates: MunicipalDisposalStatutoryGates;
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
  municipalValuationZar: number | null;
  statutoryGates: MunicipalDisposalStatutoryGates;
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

function parseExplicitGateConfirmation(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    return (
      normalized === 'confirmed' ||
      normalized === 'approved' ||
      normalized === 'completed' ||
      normalized === 'closed' ||
      normalized === 'yes' ||
      normalized === 'true'
    );
  }
  return false;
}

function mapZoningToCoctRatesCategory(zoningCode: string): CoctRatesCategory {
  const zoningUpper = zoningCode.trim().toUpperCase();
  const zoningLower = zoningUpper.toLowerCase();
  const codeToken = zoningUpper.split(/[\s-]+/)[0] || '';

  if (
    zoningLower.includes('industrial') ||
    codeToken.startsWith('GI') ||
    codeToken === 'LI' ||
    codeToken.startsWith('IN')
  ) {
    return 'industrial';
  }

  if (
    zoningLower.includes('business') ||
    zoningLower.includes('mixed') ||
    zoningLower.includes('commercial') ||
    codeToken.startsWith('GB') ||
    codeToken.startsWith('LB') ||
    codeToken.startsWith('MU')
  ) {
    return 'commercial';
  }

  return 'residential';
}

export function areStatutoryGatesConfirmed(gates: MunicipalDisposalStatutoryGates): boolean {
  return (
    gates.mfmaSection14CouncilDetermination === 'confirmed' &&
    gates.matrPublicParticipation === 'confirmed' &&
    gates.publicPlaceClosureStatus !== 'unverified'
  );
}

/**
 * Normalizes a raw ArcGIS table row from `cct-property-disposals` into a typed
 * MunicipalDisposalRecord without fabricating missing reserve prices, erf numbers,
 * or statutory approval dates / Council resolution numbers.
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

  const councilResolutionRaw = pickField(row, [
    'COUNCIL_RESOLUTION',
    'COUNCIL_RES_NO',
    'COUNCIL_RESOLUTION_NO',
    'MFMA_S14_RESOLUTION',
  ]);
  const mfmaS14Raw = pickField(row, [
    'MFMA_S14_STATUS',
    'MFMA_SECTION_14',
    'COUNCIL_APPROVAL_STATUS',
  ]);
  const matrPublicPartRaw = pickField(row, [
    'MATR_PUBLIC_PARTICIPATION',
    'PUBLIC_PARTICIPATION_STATUS',
    'MATR_STATUS',
  ]);
  const publicClosureRaw = pickField(row, [
    'PUBLIC_PLACE_CLOSURE',
    'PUBLIC_CLOSURE_STATUS',
    'CLOSURE_STATUS',
  ]);

  let auctionDate: string | null = null;
  if (typeof auctionDateRaw === 'number' && Number.isFinite(auctionDateRaw) && auctionDateRaw > 0) {
    const parsedDate = new Date(auctionDateRaw);
    if (!Number.isNaN(parsedDate.getTime())) {
      auctionDate = parsedDate.toISOString().split('T')[0];
    }
  } else if (typeof auctionDateRaw === 'string' && auctionDateRaw.trim()) {
    auctionDate = auctionDateRaw.trim();
  }

  const zoningCode = zoningRaw ? String(zoningRaw).trim() : null;
  const councilResolutionRef = councilResolutionRaw ? String(councilResolutionRaw).trim() : null;
  const mfmaSection14CouncilDetermination: StatutoryGateStatus =
    councilResolutionRef || parseExplicitGateConfirmation(mfmaS14Raw)
      ? 'confirmed'
      : 'unverified';
  const matrPublicParticipation: StatutoryGateStatus = parseExplicitGateConfirmation(
    matrPublicPartRaw
  )
    ? 'confirmed'
    : 'unverified';
  const publicPlaceClosureStatus: StatutoryGateStatus = parseExplicitGateConfirmation(
    publicClosureRaw
  )
    ? 'confirmed'
    : isPublicRezoningRequiredZone(zoningCode)
      ? 'unverified'
      : 'not_applicable';

  return {
    id: objectId !== null ? `disposal-${String(objectId).trim()}` : `disposal-row-${index + 1}`,
    erfNumber,
    suburb: suburbRaw ? String(suburbRaw).trim() : 'Unspecified Suburb',
    disposalMethod: methodRaw ? String(methodRaw).trim() : 'Unspecified',
    reservePriceZar,
    extentM2,
    zoningCode,
    address: addressRaw ? String(addressRaw).trim() : null,
    status: statusRaw ? String(statusRaw).trim() : null,
    auctionDate,
    statutoryGates: {
      mfmaSection14CouncilDetermination,
      councilResolutionRef,
      matrPublicParticipation,
      publicPlaceClosureStatus,
    },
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
    municipalValuationZar: null,
    statutoryGates: { ...disposal.statutoryGates },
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
 * bounded local bbox, and computes live bulk rights, UDZ eligibility, FY2025 rates,
 * reserve price per bulk m², and HousingSuitabilityService scores.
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
    zoningCode && extentM2 && extentM2 > 0
      ? DevelopmentRightsService.evaluateDevelopmentRights({
          zoningCode,
          erfAreaSqm: extentM2,
          parkingZone: parking.zone,
          failClosedPublicZones: true,
        })
      : null;

  let udzEligibility: UdzEligibilityResult | null = null;
  try {
    udzEligibility = UdzTaxService.checkEligibility(coords);
  } catch {
    partialFailures.push('SARS Section 13quat UDZ boundary evaluation unavailable');
  }

  // MPRA Act 6 of 2004 Sections 30 & 46: municipal property rates apply strictly to
  // the General Valuation Roll market value, never to an auction reserve price.
  const municipalValuationZar =
    typeof resolvedParcel.municipalValuationZar === 'number' &&
    Number.isFinite(resolvedParcel.municipalValuationZar) &&
    resolvedParcel.municipalValuationZar > 0
      ? resolvedParcel.municipalValuationZar
      : null;

  const municipalRates =
    municipalValuationZar !== null && zoningCode
      ? computeCoctRates({
          marketValueZar: municipalValuationZar,
          category: mapZoningToCoctRatesCategory(zoningCode),
          includeFixedUtilities: false,
        })
      : null;

  const isBulkBlocked =
    !developmentRights ||
    developmentRights.rightsSource === 'fallback_unverified' ||
    developmentRights.requiresRezoning ||
    developmentRights.maxGfaSqm <= 0;

  const reservePricePerBulkSqmZar =
    !isBulkBlocked &&
    disposal.reservePriceZar &&
    disposal.reservePriceZar > 0 &&
    developmentRights &&
    developmentRights.maxGfaSqm > 0
      ? Math.round(disposal.reservePriceZar / developmentRights.maxGfaSqm)
      : null;

  const requiresPublicClosure =
    Boolean(developmentRights?.requiresRezoning) || isPublicRezoningRequiredZone(zoningCode);
  const statutoryGates: MunicipalDisposalStatutoryGates = {
    ...disposal.statutoryGates,
    publicPlaceClosureStatus:
      disposal.statutoryGates.publicPlaceClosureStatus === 'confirmed'
        ? 'confirmed'
        : requiresPublicClosure
          ? 'unverified'
          : 'not_applicable',
  };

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
    municipalValuationZar,
    statutoryGates,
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
  const effectiveGates: MunicipalDisposalStatutoryGates =
    screening?.statutoryGates ?? disposal.statutoryGates;
  const gatesConfirmed = areStatutoryGatesConfirmed(effectiveGates);
  const isBlockedBulk = Boolean(
    screening?.developmentRights &&
      (screening.developmentRights.rightsSource === 'fallback_unverified' ||
        screening.developmentRights.requiresRezoning)
  );
  const requiresPublicZoneRezoning =
    isBlockedBulk ||
    effectiveGates.publicPlaceClosureStatus === 'unverified' ||
    isPublicRezoningRequiredZone(screening?.zoningCode ?? disposal.zoningCode);

  const gateStatusSummary = [
    `MFMA Section 14(2) Council determination: ${effectiveGates.mfmaSection14CouncilDetermination}${
      effectiveGates.councilResolutionRef ? ` (${effectiveGates.councilResolutionRef})` : ''
    }`,
    `MATR 2008 (GN R.878) public participation: ${effectiveGates.matrPublicParticipation}`,
    effectiveGates.publicPlaceClosureStatus !== 'not_applicable'
      ? `Public-place closure: ${effectiveGates.publicPlaceClosureStatus}`
      : null,
  ]
    .filter(Boolean)
    .join('; ');

  const spatialFindings: SpatialFindingSnapshot[] = [
    {
      id: `matr-disposal-${disposal.id}`,
      title: 'Municipal Land Disposal (MATR)',
      tier: gatesConfirmed ? DataConfidenceTier.VERIFIED : DataConfidenceTier.ESTIMATED,
      source: 'City of Cape Town — Property Management Directorate (cct-property-disposals)',
      details: `Method: ${disposal.disposalMethod}. Reserve price: ${
        disposal.reservePriceZar
          ? `R ${disposal.reservePriceZar.toLocaleString('en-ZA')}`
          : 'Unavailable'
      }. Statutory gates — ${gateStatusSummary}.`,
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
    if (isBlockedBulk) {
      spatialFindings.push({
        id: `matr-rezoning-${disposal.id}`,
        title: 'Rezoning Required (Public Zone)',
        tier: DataConfidenceTier.UNAVAILABLE,
        source: 'CoCT Development Management Scheme (DMS 2015)',
        details: `Zone ${screening.developmentRights.zoningCode} carries zero as-of-right developable bulk. Public-place closure and formal rezoning required prior to commercial underwriting; reserve price per bulk m² omitted.`,
        timestamp: nowIso,
      });
    } else {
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
    `Municipal Valuation Roll (GV): ${
      screening?.municipalValuationZar
        ? `R ${screening.municipalValuationZar.toLocaleString('en-ZA')}`
        : 'Unavailable (auction reserve price is not a GV roll valuation)'
    }`,
    `Statutory Gates: ${gateStatusSummary}`,
    `Cadastre Status: ${screening?.matchStatus ?? 'UNSCREENED'}`,
  ];

  if (screening?.developmentRights) {
    if (isBlockedBulk) {
      notesLines.push(
        `Bulk Rights: Rezoning Required (Public Zone) — ${screening.developmentRights.zoningCode} has zero as-of-right developable GFA; reserve/bulk m² omitted`
      );
    } else {
      notesLines.push(
        `Permissible GFA: ${screening.developmentRights.maxGfaSqm.toLocaleString('en-ZA')} m² (${screening.developmentRights.zoningCode}, Parking: ${screening.developmentRights.parkingStandard.zone})`
      );
    }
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
    'Disclaimer: Advisory screening under City of Cape Town Open Data Policy, FY2026/27 post-SAPOA tariffs (General Valuation Roll required per MPRA Sections 30 & 46), MFMA Act 56 of 2003 Section 14(2), and MATR 2008 (GN R.878).'
  );

  const isHighPriority =
    Boolean(screening?.udzEligibility?.isEligible) ||
    screening?.suitabilityScore?.tier === 'High Priority';

  const hasVerifiedGvRoll =
    typeof screening?.municipalValuationZar === 'number' &&
    Number.isFinite(screening.municipalValuationZar) &&
    screening.municipalValuationZar > 0;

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
    valuationTier: hasVerifiedGvRoll
      ? DataConfidenceTier.VERIFIED
      : DataConfidenceTier.UNAVAILABLE,
    isMunicipalDisposal: true,
    requiresPublicZoneRezoning,
    spatialFindings,
    notes: notesLines.join('\n'),
  };
}
