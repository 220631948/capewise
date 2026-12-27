/**
 * ============================================================
 * FILE: src/utils/dealMapHandoff.ts
 * PURPOSE:
 *   Pure multi-parcel map handoff and EPSG:4326 bounding-box computation
 *   utility connecting DealsPage batch selection to MapPage viewport fitting
 *   and spatial selection highlighting.
 *
 * RESPONSIBILITIES:
 *   - Resolve WGS84 EPSG:4326 coordinates and optional polygon geometry for
 *     each selected deal from cadastre records or persisted deal coordinates
 *   - Strictly reject Null-Island [0, 0], NaN, and out-of-range coordinates
 *   - Compute combined EPSG:4326 bounding box [[minLng, minLat], [maxLng, maxLat]]
 *   - Track validCount and missingCoordinatesCount so callers can surface clear notices
 *   - Convert handoff items into GeoJSON Features for MapPage spatialSelection highlighting
 *
 * ARCHITECTURE ROLE:
 *   Shared pure domain utility imported by DealsPage.tsx (handleBatchLocate)
 *   and MapPage.tsx (location.state.focusDeals handler).
 *
 * KEY ELEMENTS:
 *   - DealMapFocusItem, DealBatchMapHandoff interfaces
 *   - buildDealBatchMapHandoff(deals, cadastreStore)
 *   - buildDealBatchSelectionFeatures(handoff)
 *   - computeViewportFromBounds(bounds)
 *
 * DEPENDENCIES:
 *   - @/types/domain (DealRecord, isValidLngLat)
 *   - @/source_connectors/cctOpenDataClient (CadastreParcelRecord)
 *
 * DATA FLOW:
 *   Input:
 *     Selected DealRecord[] and optional CadastreParcelRecord[] store
 *   Output:
 *     DealBatchMapHandoff with validated items, combined EPSG:4326 bounds, and counts
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to support multi-parcel batch "View on Map" from DealsPage.
 *
 * AI AGENT NOTES:
 *   - Interchange coordinates are strictly WGS84 EPSG:4326 [longitude, latitude]
 *   - Never allow [0, 0] Null Island into bounds or selection features
 * ============================================================
 */

import type { DealRecord } from '@/types/domain';
import { isValidLngLat } from '@/types/domain';
import type { CadastreParcelRecord } from '@/source_connectors/cctOpenDataClient';

export interface DealMapFocusItem {
  dealId: string;
  parcelId: string;
  erfNumber?: string;
  projectName: string;
  address?: string;
  zoningCode?: string;
  value?: number;
  extentM2?: number;
  coordinates?: [number, number];
  geometry?: {
    type: 'Polygon';
    coordinates: number[][][];
  };
}

export interface DealBatchMapHandoff {
  items: DealMapFocusItem[];
  bounds: [[number, number], [number, number]] | null;
  validCount: number;
  missingCoordinatesCount: number;
  totalSelected: number;
}

function normalizeParcelLookupKey(raw: string | undefined): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^erf\s*/i, '')
    .replace(/^mock-/i, '')
    .replace(/^wcgp-/i, '')
    .replace(/^cct-/i, '');
}

function extractSafeLngLat(raw: unknown): [number, number] | undefined {
  if (Array.isArray(raw) && raw.length === 2) {
    const lng = Number(raw[0]);
    const lat = Number(raw[1]);
    const tuple: [number, number] = [lng, lat];
    return isValidLngLat(tuple) ? tuple : undefined;
  }
  if (raw && typeof raw === 'object' && 'lng' in raw && 'lat' in raw) {
    const lng = Number((raw as { lng: unknown }).lng);
    const lat = Number((raw as { lat: unknown }).lat);
    const tuple: [number, number] = [lng, lat];
    return isValidLngLat(tuple) ? tuple : undefined;
  }
  return undefined;
}

function extractValidPolygonCoordinates(rawRings: unknown): number[][][] | undefined {
  if (!Array.isArray(rawRings) || rawRings.length === 0) return undefined;
  const cleanedRings: number[][][] = [];
  for (const ring of rawRings) {
    if (!Array.isArray(ring) || ring.length < 4) continue;
    const validRing: number[][] = [];
    let ringValid = true;
    for (const pt of ring) {
      if (!Array.isArray(pt) || pt.length < 2) {
        ringValid = false;
        break;
      }
      const lng = Number(pt[0]);
      const lat = Number(pt[1]);
      if (!isValidLngLat([lng, lat])) {
        ringValid = false;
        break;
      }
      validRing.push([lng, lat]);
    }
    if (ringValid && validRing.length >= 4) {
      cleanedRings.push(validRing);
    }
  }
  return cleanedRings.length > 0 ? cleanedRings : undefined;
}

function extendBounds(
  acc: { minLng: number; minLat: number; maxLng: number; maxLat: number } | null,
  lng: number,
  lat: number,
): { minLng: number; minLat: number; maxLng: number; maxLat: number } {
  if (!acc) {
    return { minLng: lng, minLat: lat, maxLng: lng, maxLat: lat };
  }
  return {
    minLng: Math.min(acc.minLng, lng),
    minLat: Math.min(acc.minLat, lat),
    maxLng: Math.max(acc.maxLng, lng),
    maxLat: Math.max(acc.maxLat, lat),
  };
}

/**
 * Builds a multi-parcel map focus payload from selected deals, validating all
 * WGS84 EPSG:4326 coordinates and rejecting Null Island [0, 0].
 */
export function buildDealBatchMapHandoff(
  deals: DealRecord[],
  cadastreStore: readonly CadastreParcelRecord[] = [],
): DealBatchMapHandoff {
  const items: DealMapFocusItem[] = [];
  let boundsAcc: { minLng: number; minLat: number; maxLng: number; maxLat: number } | null = null;
  let validCount = 0;
  let missingCoordinatesCount = 0;

  for (const deal of deals) {
    const rawId = String(deal.parcelId || '').trim();
    const lowerId = rawId.toLowerCase();
    const normalizedKey = normalizeParcelLookupKey(deal.erfNumber || rawId);

    const matched = cadastreStore.find(
      (p) =>
        p.id.toLowerCase() === lowerId ||
        (normalizedKey.length > 0 && normalizeParcelLookupKey(p.erfNumber) === normalizedKey),
    );

    const validPolygon = matched ? extractValidPolygonCoordinates(matched.coordinates) : undefined;
    const matchedCenter = matched ? extractSafeLngLat(matched.center) : undefined;
    const dealCoord =
      extractSafeLngLat(deal.coordinates) ??
      extractSafeLngLat(deal.evidenceDossier?.coordinates);

    const resolvedCoord = matchedCenter ?? dealCoord;
    const hasSpatialData = Boolean(validPolygon || resolvedCoord);

    if (hasSpatialData) {
      validCount += 1;
      if (validPolygon) {
        for (const ring of validPolygon) {
          for (const [lng, lat] of ring) {
            boundsAcc = extendBounds(boundsAcc, lng, lat);
          }
        }
      }
      if (resolvedCoord) {
        boundsAcc = extendBounds(boundsAcc, resolvedCoord[0], resolvedCoord[1]);
      }

      items.push({
        dealId: deal.id,
        parcelId: rawId || matched?.id || deal.id,
        erfNumber: deal.erfNumber || matched?.erfNumber || normalizedKey || undefined,
        projectName: deal.projectName || rawId || 'Deal Parcel',
        address: deal.address || matched?.address,
        zoningCode:
          deal.evidenceDossier?.zoningEnvelope?.zoningCode ||
          deal.zoningCode ||
          matched?.zoningCode,
        value: deal.value,
        extentM2: deal.evidenceDossier?.areaSqm ?? matched?.extentM2,
        ...(resolvedCoord ? { coordinates: resolvedCoord } : {}),
        ...(validPolygon ? { geometry: { type: 'Polygon', coordinates: validPolygon } } : {}),
      });
    } else {
      missingCoordinatesCount += 1;
    }
  }

  const bounds: [[number, number], [number, number]] | null = boundsAcc
    ? [
        [boundsAcc.minLng, boundsAcc.minLat],
        [boundsAcc.maxLng, boundsAcc.maxLat],
      ]
    : null;

  return {
    items,
    bounds,
    validCount,
    missingCoordinatesCount,
    totalSelected: deals.length,
  };
}

/**
 * Converts a DealBatchMapHandoff into GeoJSON Features compatible with
 * MapPage's `spatialSelection.replaceWithMany(...)` highlighting layer.
 */
export function buildDealBatchSelectionFeatures(handoff: DealBatchMapHandoff): Array<{
  type: 'Feature';
  id: string;
  geometry:
    | { type: 'Polygon'; coordinates: number[][][] }
    | { type: 'Point'; coordinates: [number, number] };
  properties: Record<string, unknown>;
}> {
  const features: Array<{
    type: 'Feature';
    id: string;
    geometry:
      | { type: 'Polygon'; coordinates: number[][][] }
      | { type: 'Point'; coordinates: [number, number] };
    properties: Record<string, unknown>;
  }> = [];

  for (const item of handoff.items) {
    const geometry = item.geometry
      ? item.geometry
      : item.coordinates && isValidLngLat(item.coordinates)
        ? ({ type: 'Point' as const, coordinates: item.coordinates })
        : null;

    if (!geometry) continue;

    features.push({
      type: 'Feature',
      id: item.parcelId || item.dealId,
      geometry,
      properties: {
        id: item.parcelId || item.dealId,
        dealId: item.dealId,
        ERF_NO: item.erfNumber || item.parcelId,
        erfNumber: item.erfNumber || item.parcelId,
        projectName: item.projectName,
        address: item.address || '',
        SUBURB: item.address || 'Cape Town',
        ZONING_CODE: item.zoningCode || 'UNVERIFIED',
        ZONING: item.zoningCode || 'UNVERIFIED',
        EXTENT: item.extentM2 ?? 0,
        VALUATION: item.value ?? 0,
      },
    });
  }

  return features;
}

/**
 * Computes a safe center + approximate zoom fallback from an EPSG:4326 bounding
 * box for initial MapPage viewState before MapLibre's fitBounds is mounted.
 */
export function computeViewportFromBounds(
  bounds: [[number, number], [number, number]],
): { longitude: number; latitude: number; zoom: number } {
  const [[minLng, minLat], [maxLng, maxLat]] = bounds;
  const longitude = (minLng + maxLng) / 2;
  const latitude = (minLat + maxLat) / 2;
  const lngDelta = Math.abs(maxLng - minLng);
  const latDelta = Math.abs(maxLat - minLat);
  const maxDelta = Math.max(lngDelta, latDelta);

  if (maxDelta < 0.0005) return { longitude, latitude, zoom: 17 };
  if (maxDelta < 0.003) return { longitude, latitude, zoom: 15 };
  if (maxDelta < 0.015) return { longitude, latitude, zoom: 13.5 };
  if (maxDelta < 0.05) return { longitude, latitude, zoom: 12 };
  if (maxDelta < 0.15) return { longitude, latitude, zoom: 10.5 };
  return { longitude, latitude, zoom: 9.5 };
}
