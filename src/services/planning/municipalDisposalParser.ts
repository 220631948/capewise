/**
 * ============================================================
 * FILE: src/services/planning/municipalDisposalParser.ts
 * PURPOSE:
 *   Pure, zero-Turf parser, filter, and featured-lot selector for City of
 *   Cape Town MATR property disposal rows (`cct-property-disposals`).
 *   Shared between Studio 12 (`municipalDisposalService.ts`) and lightweight
 *   public teaser strips (`FeaturedMunicipalAuctionsStrip.tsx`) without
 *   pulling spatial or Turf.js dependencies into public route chunks.
 *
 * RESPONSIBILITIES:
 *   - Parse and normalize raw ArcGIS table rows from `cct-property-disposals`
 *     without fabricating missing reserve prices or erf numbers
 *   - Filter disposal rows by search query, suburb, disposal method, and
 *     reserve price band
 *   - Select and sort up to N active featured lots by upcoming auction date
 *     (ascending) or reserve price (descending)
 *
 * ARCHITECTURE ROLE:
 *   Pure domain helper module consumed by `municipalDisposalService.ts` and
 *   `FeaturedMunicipalAuctionsStrip.tsx`.
 *
 * KEY ELEMENTS:
 *   - ReservePriceBand, MunicipalDisposalRecord, MunicipalDisposalFilterState
 *   - parseDisposalRow, filterDisposalRecords, selectFeaturedMunicipalAuctions
 *
 * DEPENDENCIES:
 *   - @/types/openData (type-only: OpenDatasetTableRow)
 *
 * DATA FLOW:
 *   Input: Raw OpenDatasetTableRow records from `cct-property-disposals`
 *   Output: Normalized MunicipalDisposalRecord arrays and featured subsets
 *
 * CHANGE NOTES:
 *   - Created 2026-12-29 by extracting pure parsing/filtering from
 *     municipalDisposalService.ts and adding selectFeaturedMunicipalAuctions.
 *
 * AI AGENT NOTES:
 *   - Never import @turf/* or SpatialComputationService here so public
 *     chunks remain lightweight and pass qa:lazy-chunks.
 *   - Never fabricate zoning, extent, erf number, or reserve price.
 * ============================================================
 */

import type { OpenDatasetTableRow } from '@/types/openData';

export type ReservePriceBand =
  | 'all'
  | 'under_1m'
  | '1m_to_5m'
  | '5m_to_20m'
  | 'over_20m'
  | 'unavailable';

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

const INACTIVE_STATUS_RE =
  /\b(sold|closed|completed|cancelled|canceled|withdrawn|awarded|transferred)\b/i;

function pickField(row: OpenDatasetTableRow, candidates: string[]): unknown {
  for (const key of candidates) {
    if (
      key in row &&
      row[key] !== null &&
      row[key] !== undefined &&
      String(row[key]).trim() !== ''
    ) {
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

function parseAuctionTimestampMs(auctionDate: string | null): number | null {
  if (!auctionDate) return null;
  const parsed = Date.parse(auctionDate);
  return Number.isFinite(parsed) ? parsed : null;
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
        if (filters.priceBand === '1m_to_5m' && (price < 1_000_000 || price > 5_000_000)) {
          return false;
        }
        if (filters.priceBand === '5m_to_20m' && (price <= 5_000_000 || price > 20_000_000)) {
          return false;
        }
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
 * Selects up to `maxItems` active municipal disposal lots for public teaser strips.
 * Excludes closed/sold/withdrawn statuses, prioritizes lots with a valid erf number,
 * and sorts upcoming auction dates ascending first, then by reserve price descending.
 */
export function selectFeaturedMunicipalAuctions(
  records: MunicipalDisposalRecord[],
  maxItems = 5,
  nowMs: number = Date.now()
): MunicipalDisposalRecord[] {
  const limit = Math.max(1, Math.min(10, Math.floor(maxItems)));
  const active = records.filter(
    (rec) => !rec.status || !INACTIVE_STATUS_RE.test(rec.status)
  );

  // Start of current UTC day so auctions happening today remain "upcoming".
  const todayStart = new Date(nowMs);
  todayStart.setUTCHours(0, 0, 0, 0);
  const todayStartMs = todayStart.getTime();

  const sortFeatured = (a: MunicipalDisposalRecord, b: MunicipalDisposalRecord): number => {
    const dateA = parseAuctionTimestampMs(a.auctionDate);
    const dateB = parseAuctionTimestampMs(b.auctionDate);
    const upcomingA = dateA !== null && dateA >= todayStartMs;
    const upcomingB = dateB !== null && dateB >= todayStartMs;

    if (upcomingA && upcomingB && dateA !== dateB) {
      return dateA - dateB;
    }
    if (upcomingA !== upcomingB) {
      return upcomingA ? -1 : 1;
    }

    const priceA = a.reservePriceZar ?? -1;
    const priceB = b.reservePriceZar ?? -1;
    if (priceA !== priceB) {
      return priceB - priceA;
    }

    const suburbCmp = a.suburb.localeCompare(b.suburb);
    if (suburbCmp !== 0) return suburbCmp;
    return a.id.localeCompare(b.id);
  };

  const withErf = active.filter((rec) => Boolean(rec.erfNumber)).sort(sortFeatured);
  if (withErf.length >= limit) {
    return withErf.slice(0, limit);
  }

  const withoutErf = active.filter((rec) => !rec.erfNumber).sort(sortFeatured);
  return [...withErf, ...withoutErf].slice(0, limit);
}
