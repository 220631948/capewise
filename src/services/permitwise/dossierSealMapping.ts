/**
 * ============================================================
 * FILE: src/services/permitwise/dossierSealMapping.ts
 * PURPOSE:
 *   Pure, server-safe mapping from a client-computed FeasibilityDossierPayload
 *   to the canonical seal fields (CanonicalSealPayload) that ReportSealEngine
 *   hashes and ReportSealStore registers. Validation only: the server never
 *   recomputes rates here (the client dossier assembler owns coctFY2025 math,
 *   per server.ts header invariant).
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] coordinates and reject Null Island [0,0]
 *   - Map impersonal spatial/municipal attributes only (POPIA separable
 *     identity: owner names must never enter the canonical seal)
 *   - Return structured failures with stable machine-readable codes
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts `POST /api/permitwise/parcels/:sg26/dossier`
 *   (PBI-032 seal registration) and scripts/pbi032.routes.test.ts.
 * KEY ELEMENTS:
 *   - mapDossierToSealPayload(payload, coordinates, tenantId)
 *   - isSealMappingFailure(result) — explicit guard (boolean-literal
 *     discriminant narrowing is off under this repo tsconfig)
 * DEPENDENCIES:
 *   - type-only imports from ./FeasibilityDossierService and ../reports/types
 * DATA FLOW:
 *   Input: FeasibilityDossierPayload + [lng, lat] + tenantId.
 *   Output: { ok: true, canonical } or { ok: false, code, message }.
 * CHANGE NOTES:
 *   - Unvalued parcels seal with valuationZar 0 and monthlyRatesZar 0; the
 *     VALUED/UNVALUED status stays in the client payload, not the seal.
 *   - monthlyRatesZar binds the PROMULGATED model figure; the interim uniform
 *     model (SAPOA litigation display) is presentation-only, not sealed.
 * AI AGENT NOTES:
 *   - Do NOT add identity, owner, purchaser or tenant-name fields to the
 *     canonical payload: erasure must not corrupt seal integrity (POPIA §14/24).
 *   - Coordinate order is [longitude, latitude] EPSG:4326 at this boundary.
 * ============================================================
 */
import type { FeasibilityDossierPayload } from './FeasibilityDossierService';
import type { CanonicalSealPayload } from '../reports/types.js';

export type SealMappingResult =
  | { ok: true; canonical: CanonicalSealPayload }
  | { ok: false; code: 'INVALID_DOSSIER' | 'INVALID_COORDINATES' | 'NULL_ISLAND'; message: string };

export type SealMappingFailure = Extract<SealMappingResult, { ok: false }>;

export function isSealMappingFailure(result: SealMappingResult): result is SealMappingFailure {
  return result.ok === false;
}

export function mapDossierToSealPayload(
  payload: FeasibilityDossierPayload | null | undefined,
  coordinates: unknown,
  tenantId: string
): SealMappingResult {
  if (
    !payload ||
    typeof payload !== 'object' ||
    !payload.property ||
    !payload.municipalRates ||
    !payload.zoning ||
    !payload.generatedAt
  ) {
    return {
      ok: false,
      code: 'INVALID_DOSSIER',
      message: 'Dossier payload is missing property, municipalRates, zoning or generatedAt.',
    };
  }

  const erfNumber = String(payload.property.erfNumber || '').trim();
  if (!erfNumber) {
    return { ok: false, code: 'INVALID_DOSSIER', message: 'Dossier erfNumber is required.' };
  }

  if (!Array.isArray(coordinates) || coordinates.length !== 2) {
    return { ok: false, code: 'INVALID_COORDINATES', message: 'Coordinates must be a [lng, lat] pair.' };
  }
  const lng = Number(coordinates[0]);
  const lat = Number(coordinates[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    return {
      ok: false,
      code: 'INVALID_COORDINATES',
      message: 'Coordinates must be finite EPSG:4326 values within lng [-180,180], lat [-90,90].',
    };
  }
  if (lng === 0 && lat === 0) {
    return { ok: false, code: 'NULL_ISLAND', message: 'Spatial sealing cannot be anchored on Null Island [0,0].' };
  }

  const extentM2 =
    typeof payload.property.extentM2 === 'number' && Number.isFinite(payload.property.extentM2)
      ? payload.property.extentM2
      : undefined;
  const sg26Code = payload.property.sg26Code ? String(payload.property.sg26Code) : undefined;
  const dossierProfile =
    payload.dossierProfile === 'TIER_1_FACTUAL' || payload.dossierProfile === 'TIER_2_FEASIBILITY'
      ? payload.dossierProfile
      : undefined;

  return {
    ok: true,
    canonical: {
      erfNumber,
      allotmentArea: String(payload.property.suburb || '').slice(0, 80),
      valuationZar: Number(payload.municipalRates.valuationZar ?? 0),
      monthlyRatesZar: Number(payload.municipalRates.promulgatedModel?.monthlyRatesZar ?? 0),
      zoningCode: String(payload.zoning.code || '').toUpperCase(),
      coordinates: [lng, lat],
      generatedAt: String(payload.generatedAt),
      tenantId: String(tenantId || 'default-tenant'),
      ...(extentM2 !== undefined ? { extentM2 } : {}),
      ...(sg26Code ? { sg26Code } : {}),
      ...(dossierProfile ? { dossierProfile } : {}),
    },
  };
}
