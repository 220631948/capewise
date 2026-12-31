/**
 * ============================================================
 * FILE: src/services/cadastreProvenance.ts
 * PURPOSE:
 *   Lightweight shared provenance constants, synthetic/demo feature
 *   detectors, and Tier-2 fixture fingerprints used by both
 *   `cctOpenDataClient.ts` and `offlineCadastreService.ts` without
 *   creating a circular runtime import cycle.
 *
 * RESPONSIBILITIES:
 *   - Export canonical `CADASTRE_PARCELS_STORE_PROVENANCE` constant.
 *   - Export `OfflineCadastreRecordProvenance` enum.
 *   - Export `LAUNDERED_TIER2_FIXTURE_FINGERPRINTS` for warm-load
 *     purge detection of previously laundered `cct-<OBJECTID>` rows.
 *   - Provide fail-closed `isSyntheticFeatureOrRecord` detection across
 *     GeoJSON features, parcel records, and cadastre seed inputs.
 *
 * ARCHITECTURE ROLE:
 *   Shared leaf module imported by `offlineCadastreService.ts`,
 *   `cctOpenDataClient.ts`, and `useErfSearch.ts`.
 *
 * KEY ELEMENTS:
 *   - CADASTRE_PARCELS_STORE_PROVENANCE
 *   - OfflineCadastreRecordProvenance
 *   - LAUNDERED_TIER2_FIXTURE_FINGERPRINTS
 *   - isSyntheticFeatureOrRecord
 *
 * DEPENDENCIES:
 *   - None (zero runtime dependencies)
 *
 * DATA FLOW:
 *   Input: GeoJSON feature, parcel record, or CadastreSeedInput
 *   Output: Provenance tags and boolean synthetic-fixture classification
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Extracted shared provenance constants, detector, and
 *     Tier-2 fixture fingerprints to prevent circular imports between
 *     cctOpenDataClient.ts and offlineCadastreService.ts.
 *
 * AI AGENT NOTES:
 *   - Keep this module dependency-free so both connector and cache
 *     layers can import it safely.
 * ============================================================
 */

/**
 * P0 TRUST: synthetic fixture provenance tag for `CADASTRE_PARCELS_STORE`.
 * Any consumer resolving parcel facts from demo fixtures must preserve this
 * tag and never treat the record as an authoritative municipal match.
 */
export const CADASTRE_PARCELS_STORE_PROVENANCE = 'DEMO_FIXTURE_CADASTRE' as const;

export enum OfflineCadastreRecordProvenance {
  SYNTHETIC_SEED = 'synthetic_seed',
  LIVE_SYNCED_CACHE = 'live_synced_cache',
}

export interface LaunderedTier2FixtureFingerprint {
  readonly cctId: string;
  readonly objectId: number;
  readonly erfNumber: string;
  readonly address: string;
  readonly center: { readonly lng: number; readonly lat: number };
}

/**
 * Fingerprints of the six hardcoded `CADASTRE_PARCELS_STORE` fixtures that
 * could previously be laundered into `capewise-cadastre-offline-v2` under
 * `cct-<OBJECTID>` IDs with `LIVE_SYNCED_CACHE` provenance.
 */
export const LAUNDERED_TIER2_FIXTURE_FINGERPRINTS: ReadonlyMap<string, LaunderedTier2FixtureFingerprint> =
  new Map<string, LaunderedTier2FixtureFingerprint>([
    [
      'cct-1029',
      {
        cctId: 'cct-1029',
        objectId: 1029,
        erfNumber: '1029',
        address: '5 Retreat Road, Cafda Village, Cape Town',
        center: { lng: 18.4720, lat: -34.0580 },
      },
    ],
    [
      'cct-2045',
      {
        cctId: 'cct-2045',
        objectId: 2045,
        erfNumber: '2045',
        address: '42 Somerset Road, Green Point',
        center: { lng: 18.4110, lat: -33.9080 },
      },
    ],
    [
      'cct-3112',
      {
        cctId: 'cct-3112',
        objectId: 3112,
        erfNumber: '3112',
        address: '180 Albert Road, Woodstock',
        center: { lng: 18.4480, lat: -33.9270 },
      },
    ],
    [
      'cct-4501',
      {
        cctId: 'cct-4501',
        objectId: 4501,
        erfNumber: '4501',
        address: '12 Camp Ground Road, Rondebosch',
        center: { lng: 18.4610, lat: -33.9620 },
      },
    ],
    [
      'cct-5890',
      {
        cctId: 'cct-5890',
        objectId: 5890,
        erfNumber: '5890',
        address: '240 Main Road, Claremont',
        center: { lng: 18.4650, lat: -33.9840 },
      },
    ],
    [
      'cct-6721',
      {
        cctId: 'cct-6721',
        objectId: 6721,
        erfNumber: '6721',
        address: '80 Buitengracht Street, Cape Town CBD',
        center: { lng: 18.4200, lat: -33.9250 },
      },
    ],
  ]);

function hasSyntheticMarker(obj: Record<string, unknown> | null | undefined): boolean {
  if (!obj || typeof obj !== 'object') return false;
  if (obj.isDemoFixture === true) return true;
  if (obj.dataProvenance === CADASTRE_PARCELS_STORE_PROVENANCE) return true;
  if (obj.sourceProvenance === CADASTRE_PARCELS_STORE_PROVENANCE) return true;
  if (obj.provenance === CADASTRE_PARCELS_STORE_PROVENANCE) return true;
  if (obj.recordProvenance === OfflineCadastreRecordProvenance.SYNTHETIC_SEED) return true;
  if (obj.recordProvenance === CADASTRE_PARCELS_STORE_PROVENANCE) return true;
  if (obj.status === 'demo') return true;
  return false;
}

/**
 * Returns true if a GeoJSON feature, parcel record, or cadastre seed carries
 * any synthetic/demo provenance marker on itself or its `properties` bag.
 */
export function isSyntheticFeatureOrRecord(input: unknown): boolean {
  if (!input || typeof input !== 'object') return false;
  const rec = input as Record<string, unknown>;
  if (hasSyntheticMarker(rec)) return true;
  const props = rec.properties;
  if (props && typeof props === 'object' && hasSyntheticMarker(props as Record<string, unknown>)) {
    return true;
  }
  const nestedProv = rec.provenance;
  if (nestedProv && typeof nestedProv === 'object') {
    const provObj = nestedProv as Record<string, unknown>;
    if (
      provObj.verificationStatus === 'demo-unverified' ||
      provObj.sourceId === 'synthetic-fixture-tier2' ||
      provObj.sourceId === 'synthetic-fixture-fallback'
    ) {
      return true;
    }
  }
  return false;
}
