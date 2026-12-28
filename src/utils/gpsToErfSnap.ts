/**
 * ============================================================
 * FILE: src/utils/gpsToErfSnap.ts
 * PURPOSE:
 *   Snaps live browser GPS [longitude, latitude] readings to the containing
 *   Erf parcel polygon using loaded MapLibre vector features first, then
 *   falling back to offlineCadastreService geometries.
 *
 * RESPONSIBILITIES:
 *   - Enforce EPSG:4326 [lng, lat], Null Island rejection, and Western Cape bounds
 *   - Execute point-in-polygon matching via @turf/boolean-point-in-polygon
 *   - Extract canonical parcelId, erfNumber, suburb, and address from matched features
 *   - Fall back to offlineCadastreService.findContainingOfflineParcel when offline
 *
 * ARCHITECTURE ROLE:
 *   Pure spatial snapping helper used by MapPage Field Capture mode.
 *
 * KEY ELEMENTS:
 *   - GpsSnapCandidateFeature, GpsToErfSnapResult
 *   - snapGpsToErf()
 *
 * DEPENDENCIES:
 *   - @turf/boolean-point-in-polygon
 *   - @/services/surveyClient (validateWesternCapeLngLat)
 *   - @/services/offlineCadastreService (findContainingOfflineParcel)
 *
 * DATA FLOW:
 *   Input: [lng, lat] GPS fix + optional candidate GeoJSON Polygon/MultiPolygon features
 *   Output: Structured GpsToErfSnapResult (matched Erf, unmatched in-bounds, or rejected invalid)
 *
 * AI AGENT NOTES:
 *   - Always use granular @turf/boolean-point-in-polygon (never @turf/turf).
 *   - Reject Null Island and out-of-Western-Cape points before spatial lookup.
 * ============================================================
 */

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { validateWesternCapeLngLat } from '@/services/surveyClient';
import {
  findContainingOfflineParcel,
  type OfflineParcelMetadata,
} from '@/services/offlineCadastreService';

export interface GpsSnapCandidateFeature {
  id?: string | number;
  geometry?: {
    type?: string;
    coordinates?: unknown;
  } | null;
  properties?: Record<string, unknown> | null;
}

export interface SnappedErfInfo {
  parcelId: string;
  erfNumber: string;
  suburb: string;
  address: string;
  zoningCode?: string;
  source: 'vector_layer' | 'offline_cadastre';
}

export type GpsToErfSnapResult =
  | {
      status: 'matched';
      coordinates: [number, number];
      erf: SnappedErfInfo;
    }
  | {
      status: 'unmatched';
      coordinates: [number, number];
      reason: string;
    }
  | {
      status: 'invalid';
      coordinates: [number, number];
      code: 'NON_NUMERIC' | 'NULL_ISLAND' | 'OUT_OF_WESTERN_CAPE_BOUNDS';
      error: string;
    };

function extractFeatureErfInfo(feature: GpsSnapCandidateFeature): SnappedErfInfo | null {
  const props = feature.properties ?? {};
  const rawErf =
    props.PRTY_NMBR ??
    props.ERF_NO ??
    props.ERF_NUM ??
    props.erfNumber ??
    props.erf_number ??
    props.ERF ??
    '';
  const rawObjectId =
    props.OBJECTID ??
    props.SL_LAND_PRCL_KEY ??
    props.parcel_id ??
    props.parcelId ??
    props.id ??
    feature.id ??
    '';

  const erfNumber = String(rawErf || rawObjectId || '').trim();
  const rawId = String(rawObjectId || erfNumber || '').trim();
  if (!rawId) return null;

  const parcelId =
    rawId.startsWith('cct-') || rawId.startsWith('wcgp-') || rawId.startsWith('PRCL_')
      ? rawId
      : `cct-${rawId}`;

  const suburb = String(
    props.OFC_SBRB_NAME ?? props.SUBURB ?? props.ALLOTMENT_AREA ?? props.suburb ?? 'Cape Town'
  ).trim();

  const streetNo = String(props.ADR_NO ?? '').trim();
  const streetName = String(props.STR_NAME ?? '').trim();
  const composedAddress = [streetNo, streetName].filter(Boolean).join(' ').trim();
  const address = String(props.ADDRESS ?? props.address ?? composedAddress ?? '').trim();
  const zoningCode = String(props.ZONING ?? props.zoningCode ?? props.INT_ZONE_DESC ?? '').trim();

  return {
    parcelId,
    erfNumber: erfNumber || rawId,
    suburb: suburb || 'Cape Town',
    address,
    zoningCode: zoningCode || undefined,
    source: 'vector_layer',
  };
}

/**
 * Validates a GPS [lng, lat] reading and snaps it to the containing Erf polygon
 * from loaded vector features or the offline cadastre store.
 */
export async function snapGpsToErf(
  coordinates: [number, number],
  options?: {
    vectorFeatures?: GpsSnapCandidateFeature[];
    offlineLookup?: (lng: number, lat: number) => Promise<OfflineParcelMetadata | null>;
  }
): Promise<GpsToErfSnapResult> {
  const [lng, lat] = coordinates;
  const validation = validateWesternCapeLngLat(lng, lat);
  if (!validation.valid) {
    return {
      status: 'invalid',
      coordinates: [lng, lat],
      code: validation.code ?? 'NON_NUMERIC',
      error: validation.error ?? 'Invalid GPS coordinates.',
    };
  }

  const point = {
    type: 'Point' as const,
    coordinates: [lng, lat] as [number, number],
  };

  // 1. Check loaded MapLibre vector features first
  const candidates = options?.vectorFeatures ?? [];
  for (const feat of candidates) {
    const geomType = feat?.geometry?.type;
    if (geomType !== 'Polygon' && geomType !== 'MultiPolygon') continue;
    try {
      const inside = booleanPointInPolygon(point, feat.geometry as any, {
        ignoreBoundary: false,
      });
      if (inside) {
        const erf = extractFeatureErfInfo(feat);
        if (erf) {
          return {
            status: 'matched',
            coordinates: [lng, lat],
            erf,
          };
        }
      }
    } catch {
      // Skip malformed geometry and keep scanning
    }
  }

  // 2. Fallback to offline cadastre IndexedDB/in-memory geometries
  const offlineLookup = options?.offlineLookup ?? findContainingOfflineParcel;
  try {
    const offlineHit = await offlineLookup(lng, lat);
    if (offlineHit) {
      return {
        status: 'matched',
        coordinates: [lng, lat],
        erf: {
          parcelId: offlineHit.id,
          erfNumber: offlineHit.erfNumber,
          suburb: offlineHit.suburb,
          address: offlineHit.address,
          zoningCode: offlineHit.zoningCode,
          source: 'offline_cadastre',
        },
      };
    }
  } catch {
    // Offline lookup failure degrades gracefully to unmatched
  }

  return {
    status: 'unmatched',
    coordinates: [lng, lat],
    reason:
      'No loaded or cached Erf polygon contains this GPS fix. Zoom in to load parcels or enter the Erf / Parcel ID manually.',
  };
}
