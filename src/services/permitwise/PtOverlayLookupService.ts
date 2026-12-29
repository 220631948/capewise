/**
 * ============================================================
 * FILE: src/services/permitwise/PtOverlayLookupService.ts
 * PURPOSE:
 *   Resolves City of Cape Town Public Transport (PT1 / PT2) parking
 *   overlay status with explicit provenance badges (`AUTHORITATIVE_OVERLAY`,
 *   `DEMO_FIXTURE`, or `CALLER_SUPPLIED`) and bounded-latency graceful
 *   degradation to `STANDARD`.
 *
 * RESPONSIBILITIES:
 *   - Inspect parcel-store PT1/PT2 attributes without inflating demo fixtures
 *     to authoritative provenance
 *   - Query the registered CoCT Open Data Portal PT1/PT2 overlay endpoint
 *     (`ODP_PARKING_FEATURE_URL` / `odp_parking_pt1`) when valid EPSG:4326
 *     coordinates are present
 *   - Reject Null Island `[0, 0]` and out-of-range coordinates before querying
 *   - Timeout and degrade gracefully to `STANDARD` with an unverified advisory
 *     notice if the municipal ArcGIS endpoint is unreachable
 *   - Never emit `AUTHORITATIVE_OVERLAY` for caller-supplied or demo-fixture data
 *
 * ARCHITECTURE ROLE:
 *   Shared PT overlay resolution adapter consumed by DepartureDeltaService and
 *   OpportunityScoringService route handlers.
 *
 * KEY ELEMENTS:
 *   - ParkingZoneProvenance
 *   - PtOverlayResolution
 *   - PtOverlayLookupInput
 *   - PtOverlayLookupOptions
 *   - PtOverlayLookupService.resolve()
 *
 * DEPENDENCIES:
 *   - ./dms2015RulesMatrix (ParkingZone)
 *   - ../../sources/OdpAmenitySources (ODP_PARKING_FEATURE_URL, OdpParkingSource)
 *
 * DATA FLOW:
 *   Input:  Optional parcel-store record, EPSG:4326 [lng, lat] coordinates,
 *           and caller-supplied parkingZone
 *   Output: PtOverlayResolution { parkingZone, parkingZoneProvenance, verified,
 *           sourceId, advisoryNotice? }
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for fail-closed DMS Chapter 15 Item 137 parking
 *     and PT1/PT2 overlay provenance verification.
 *
 * AI AGENT NOTES:
 *   - Coordinates are strictly EPSG:4326 [longitude, latitude]. Reject [0, 0].
 *   - Never claim AUTHORITATIVE_OVERLAY for caller-supplied or demo-fixture inputs.
 *   - Keep tests hermetic by injecting fetchImpl rather than calling live ODP endpoints.
 * ============================================================
 */

import type { ParkingZone } from './dms2015RulesMatrix';
import { ODP_PARKING_FEATURE_URL, OdpParkingSource } from '../../sources/OdpAmenitySources';

export type ParkingZoneProvenance =
  | 'AUTHORITATIVE_OVERLAY'
  | 'DEMO_FIXTURE'
  | 'CALLER_SUPPLIED';

export interface PtOverlayResolution {
  parkingZone: ParkingZone;
  parkingZoneProvenance: ParkingZoneProvenance;
  verified: boolean;
  sourceId: string;
  advisoryNotice?: string;
}

export interface PtOverlayLookupInput {
  callerParkingZone?: ParkingZone;
  parcelRecord?: Record<string, unknown> | null;
  parcelsStoreProvenance?: 'AUTHORITATIVE_CADASTRE' | 'DEMO_FIXTURE_CADASTRE' | 'USER_SUPPLIED_UNVERIFIED';
  coordinates?: [number, number] | null;
}

export interface PtOverlayLookupOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  enableLiveLookup?: boolean;
}

const DEFAULT_TIMEOUT_MS = 2500;

function normalizeParkingZoneToken(value: unknown): ParkingZone | undefined {
  if (typeof value !== 'string') return undefined;
  const upper = value.trim().toUpperCase();
  if (!upper) return undefined;
  if (upper === 'PT2' || /\bPT\s*2\b/.test(upper)) return 'PT2';
  if (upper === 'PT1' || /\bPT\s*1\b/.test(upper)) return 'PT1';
  if (upper === 'STANDARD' || upper === 'STD' || upper === 'NONE') return 'STANDARD';
  return undefined;
}

function isValidEpsg4326Coord(coord: unknown): coord is [number, number] {
  if (!Array.isArray(coord) || coord.length < 2) return false;
  const lng = Number(coord[0]);
  const lat = Number(coord[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  // Reject Null Island [0, 0]
  if (lng === 0 && lat === 0) return false;
  return lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90;
}

export function extractParcelCoordinates(
  parcelRecord?: Record<string, unknown> | null,
  explicitCoordinates?: [number, number] | null
): [number, number] | null {
  if (isValidEpsg4326Coord(explicitCoordinates)) {
    return [Number(explicitCoordinates[0]), Number(explicitCoordinates[1])];
  }
  if (!parcelRecord || typeof parcelRecord !== 'object') return null;

  const center =
    parcelRecord.center && typeof parcelRecord.center === 'object'
      ? (parcelRecord.center as Record<string, unknown>)
      : null;

  const candidates: unknown[] = [
    parcelRecord.lngLat,
    parcelRecord.coordinates,
    center ? [center.lng, center.lat] : null,
    parcelRecord.longitude !== undefined && parcelRecord.latitude !== undefined
      ? [parcelRecord.longitude, parcelRecord.latitude]
      : null,
    parcelRecord.lng !== undefined && parcelRecord.lat !== undefined
      ? [parcelRecord.lng, parcelRecord.lat]
      : null,
  ];

  for (const candidate of candidates) {
    if (isValidEpsg4326Coord(candidate)) {
      return [Number(candidate[0]), Number(candidate[1])];
    }
  }
  return null;
}

function extractParcelStoreParkingZone(parcelRecord?: Record<string, unknown> | null): ParkingZone | undefined {
  if (!parcelRecord || typeof parcelRecord !== 'object') return undefined;
  const props: Record<string, unknown> =
    parcelRecord.properties && typeof parcelRecord.properties === 'object'
      ? (parcelRecord.properties as Record<string, unknown>)
      : {};
  const candidates = [
    parcelRecord.parkingZone,
    parcelRecord.ptZone,
    parcelRecord.ptArea,
    props.parkingZone,
    props.ptZone,
    props.ptArea,
    props.PT_ZONE,
    props.PT_AREA,
    props.PARKING_ZONE,
  ];
  for (const raw of candidates) {
    const normalized = normalizeParkingZoneToken(raw);
    if (normalized) return normalized;
  }
  return undefined;
}

function parseOdpFeatureParkingZone(features: unknown[]): ParkingZone | undefined {
  let detected: ParkingZone | undefined;
  for (const feature of features) {
    if (!feature || typeof feature !== 'object') continue;
    const record = feature as Record<string, unknown>;
    const attrs =
      (record.attributes && typeof record.attributes === 'object'
        ? (record.attributes as Record<string, unknown>)
        : null) ||
      (record.properties && typeof record.properties === 'object'
        ? (record.properties as Record<string, unknown>)
        : null) ||
      {};
    const values = [
      attrs.PT_ZONE,
      attrs.PT_AREA,
      attrs.PARKING_ZONE,
      attrs.ZONE,
      attrs.CLASS,
      attrs.CATEGORY,
      attrs.DESCRIPTION,
      attrs.NAME,
      attrs.LABEL,
      attrs.TYPE,
    ];
    for (const val of values) {
      const parsed = normalizeParkingZoneToken(val);
      if (parsed === 'PT2') return 'PT2';
      if (parsed === 'PT1') detected = 'PT1';
    }
  }
  return detected;
}

function isTestEnvironment(): boolean {
  return (
    process.env.NODE_ENV === 'test' ||
    Boolean(process.env.VITEST) ||
    Boolean(process.env.NODE_TEST_CONTEXT) ||
    process.execArgv.some((arg) => arg === '--test' || arg.startsWith('--test-')) ||
    process.argv.some((arg) => arg === '--test' || /\.test\.[cm]?[jt]sx?$/i.test(arg))
  );
}

export class PtOverlayLookupService {
  /**
   * Resolves PT1/PT2 parking overlay regime and explicit provenance.
   */
  public static async resolve(
    input: PtOverlayLookupInput,
    options?: PtOverlayLookupOptions
  ): Promise<PtOverlayResolution> {
    const callerZone = normalizeParkingZoneToken(input.callerParkingZone);

    // 1. Check parcel-store PT attributes first
    const storeZone = extractParcelStoreParkingZone(input.parcelRecord);
    if (storeZone) {
      if (input.parcelsStoreProvenance === 'AUTHORITATIVE_CADASTRE') {
        return {
          parkingZone: storeZone,
          parkingZoneProvenance: 'AUTHORITATIVE_OVERLAY',
          verified: true,
          sourceId: OdpParkingSource.id,
        };
      }
      return {
        parkingZone: storeZone,
        parkingZoneProvenance: 'DEMO_FIXTURE',
        verified: false,
        sourceId: 'parcel_store_fixture',
        advisoryNotice:
          'PT parking zone was read from demonstration parcel fixture data and has not been verified against the live CoCT PT1/PT2 overlay.',
      };
    }

    // 2. Query CoCT Open Data Portal PT1/PT2 overlay source when valid coordinates are present
    const coord = extractParcelCoordinates(input.parcelRecord, input.coordinates);
    const shouldQueryLive =
      Boolean(coord) &&
      (Boolean(options?.fetchImpl) ||
        options?.enableLiveLookup === true ||
        (options?.enableLiveLookup !== false && !isTestEnvironment()));

    if (coord && shouldQueryLive) {
      const fetchFn = options?.fetchImpl ?? globalThis.fetch;
      const timeoutMs =
        typeof options?.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
          ? options.timeoutMs
          : DEFAULT_TIMEOUT_MS;

      try {
        const [lng, lat] = coord;
        const params = new URLSearchParams({
          geometry: `${lng},${lat}`,
          geometryType: 'esriGeometryPoint',
          inSR: '4326',
          spatialRel: 'esriSpatialRelIntersects',
          outFields: '*',
          outSR: '4326',
          f: 'json',
        });
        const url = `${ODP_PARKING_FEATURE_URL}/query?${params.toString()}`;
        const response = await fetchFn(url, {
          method: 'GET',
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (!response.ok) {
          throw new Error(`CoCT ODP PT overlay returned HTTP ${response.status}`);
        }

        const payload = (await response.json()) as {
          features?: unknown[];
          error?: { message?: string };
        };

        if (payload?.error) {
          throw new Error(payload.error.message || 'CoCT ODP PT overlay returned an ArcGIS error');
        }

        const features = Array.isArray(payload?.features) ? payload.features : [];
        if (features.length === 0) {
          return {
            parkingZone: 'STANDARD',
            parkingZoneProvenance: 'AUTHORITATIVE_OVERLAY',
            verified: true,
            sourceId: OdpParkingSource.id,
          };
        }

        const resolvedZone = parseOdpFeatureParkingZone(features);
        if (resolvedZone) {
          return {
            parkingZone: resolvedZone,
            parkingZoneProvenance: 'AUTHORITATIVE_OVERLAY',
            verified: true,
            sourceId: OdpParkingSource.id,
          };
        }

        // Feature intersected but lacked a recognizable PT1/PT2 attribute: fail safe to STANDARD
        return {
          parkingZone: 'STANDARD',
          parkingZoneProvenance: 'CALLER_SUPPLIED',
          verified: false,
          sourceId: OdpParkingSource.id,
          advisoryNotice:
            'CoCT PT overlay feature lacked an explicit PT1/PT2 classification; defaulted to STANDARD pending municipal verification.',
        };
      } catch {
        // Bounded graceful degradation: never apply unverified PT1/PT2 relief on overlay failure
        return {
          parkingZone: 'STANDARD',
          parkingZoneProvenance: 'CALLER_SUPPLIED',
          verified: false,
          sourceId: OdpParkingSource.id,
          advisoryNotice:
            'CoCT Open Data Portal PT1/PT2 overlay lookup was unavailable or timed out; defaulted to STANDARD parking requirements rather than applying unverified PT relief.',
        };
      }
    }

    // 3. Caller-supplied parkingZone (unverified)
    if (callerZone) {
      return {
        parkingZone: callerZone,
        parkingZoneProvenance: 'CALLER_SUPPLIED',
        verified: false,
        sourceId: 'caller_input',
        advisoryNotice:
          callerZone === 'STANDARD'
            ? 'STANDARD parking regime supplied by caller; PT1/PT2 overlay status was not independently verified.'
            : `${callerZone} parking regime supplied by caller without authoritative CoCT PT1/PT2 overlay verification.`,
      };
    }

    // 4. Default to STANDARD with unverified advisory notice
    return {
      parkingZone: 'STANDARD',
      parkingZoneProvenance: 'CALLER_SUPPLIED',
      verified: false,
      sourceId: 'default_standard',
      advisoryNotice:
        'No PT1/PT2 overlay was resolved for this parcel; defaulted to STANDARD DMS Item 137 parking requirements (unverified).',
    };
  }
}
