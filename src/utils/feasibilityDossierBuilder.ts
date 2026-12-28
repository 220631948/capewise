/**
 * ============================================================
 * FILE: src/utils/feasibilityDossierBuilder.ts
 * PURPOSE:
 *   Pure, browser-safe base feasibility dossier payload builder shared by
 *   FeasibilityDossierService (server compilation) and dossierPdfService
 *   (headless/offline Tier 1 PDF fallback).
 *
 * RESPONSIBILITIES:
 *   - Compute dual-model City of Cape Town municipal rates (coctFY2025 sliding
 *     scale vs post-judgment interim uniform rate) and attach SAPOA judicial notice
 *   - Handle unvalued parcels with optional explanatoryNote for caller parity
 *   - Resolve DMS 2015 statutory zoning rights via getDmsZoningRules and getDmsZoningParams
 *   - Seal canonical payloads with browser-safe Web Crypto SHA-256 and CW- short codes
 *   - Centralize statutory disclaimer, data license attribution, and cadastral provenance
 *
 * ARCHITECTURE ROLE:
 *   Browser-safe utility module decoupled from server-only modules, pdf-lib, and
 *   node:crypto so client PDF chunks never pull FeasibilityDossierService or ReportSealEngine.
 *
 * KEY ELEMENTS:
 *   - BaseFeasibilityDossierInput
 *   - buildBaseFeasibilityDossierPayload
 *   - SAPOA_JUDICIAL_NOTICE
 *   - UNVALUED_PARCEL_EXPLANATORY_NOTE
 *   - DOSSIER_LEGAL_STATUTORY_DISCLAIMER
 *   - DOSSIER_DATA_LICENSE_ATTRIBUTION
 *   - DOSSIER_CADASTRAL_SOURCE
 *
 * DEPENDENCIES:
 *   - @/utils/municipalRatesCalculator (calculateDualModelMunicipalRates, SAPOA_JUDICIAL_NOTICE, UNVALUED_PARCEL_EXPLANATORY_NOTE)
 *   - @/utils/dmsZoningRightsMapper (mapDmsZoningRights)
 *   - @/services/dossierStatutoryConstants (DOSSIER_PROVENANCE_STATUTORY_DISCLAIMER, DOSSIER_DATA_LICENSE_ATTRIBUTION, DOSSIER_CADASTRAL_SOURCE)
 *   - @/services/reports/browserSealDigest (computeCanonicalPayloadDigestAsync, deriveShortCode)
 *   - @/services/permitwise/FeasibilityDossierService (type-only: DossierProfile, FeasibilityDossierPayload)
 *   - @/services/reports/types (type-only: CanonicalSealPayload)
 *
 * DATA FLOW:
 *   Input:
 *     Caller-normalized parcel fields, profile, tenantId, generatedAt, optional address,
 *     optional pdfBinarySha256, and includeUnvaluedExplanatoryNote flag
 *   Output:
 *     Cryptographically sealed base FeasibilityDossierPayload
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Delegated dual-model rates calculation, DMS 2015 zoning rights mapping,
 *     and statutory provenance strings to municipalRatesCalculator.ts,
 *     dmsZoningRightsMapper.ts, and dossierStatutoryConstants.ts.
 *   - 2026-12-27: Extracted from FeasibilityDossierService.ts and dossierPdfService.ts
 *     to eliminate 135-line duplication while preserving bundle isolation and exact
 *     caller-specific defaults (fail-closed missing zoning vs fallback SR1; unvalued
 *     explanatoryNote presence).
 *
 * AI AGENT NOTES:
 *   - Never runtime-import node:crypto, ReportSealEngine, FeasibilityDossierService,
 *     or pdf-lib from this module; type-only imports are permitted.
 *   - Never hardcode CoCT sliding-scale valuation tariffs; always delegate to coctFY2025().
 * ============================================================
 */

import {
  calculateDualModelMunicipalRates,
  SAPOA_JUDICIAL_NOTICE,
  UNVALUED_PARCEL_EXPLANATORY_NOTE,
} from '@/utils/municipalRatesCalculator';
import { mapDmsZoningRights } from '@/utils/dmsZoningRightsMapper';
import {
  DOSSIER_CADASTRAL_SOURCE,
  DOSSIER_DATA_LICENSE_ATTRIBUTION,
  DOSSIER_PROVENANCE_STATUTORY_DISCLAIMER as DOSSIER_LEGAL_STATUTORY_DISCLAIMER,
} from '@/services/dossierStatutoryConstants';
import {
  computeCanonicalPayloadDigestAsync,
  deriveShortCode,
} from '@/services/reports/browserSealDigest';
import type {
  DossierProfile,
  FeasibilityDossierPayload,
} from '@/services/permitwise/FeasibilityDossierService';
import type { CanonicalSealPayload } from '@/services/reports/types';

export {
  SAPOA_JUDICIAL_NOTICE,
  UNVALUED_PARCEL_EXPLANATORY_NOTE,
  DOSSIER_LEGAL_STATUTORY_DISCLAIMER,
  DOSSIER_DATA_LICENSE_ATTRIBUTION,
  DOSSIER_CADASTRAL_SOURCE,
};

const DEFAULT_CAPE_TOWN_COORDINATES: [number, number] = [18.4241, -33.9249];

function resolveCanonicalCoordinates(coords?: [number, number] | null): [number, number] {
  if (
    Array.isArray(coords) &&
    coords.length === 2 &&
    Number.isFinite(coords[0]) &&
    Number.isFinite(coords[1]) &&
    !(coords[0] === 0 && coords[1] === 0) &&
    coords[0] >= -180 &&
    coords[0] <= 180 &&
    coords[1] >= -90 &&
    coords[1] <= 90
  ) {
    return [coords[0], coords[1]];
  }
  return DEFAULT_CAPE_TOWN_COORDINATES;
}

export interface BaseFeasibilityDossierInput {
  erfNumber: string;
  sg26Code: string;
  suburb: string;
  municipality?: string;
  extentM2: number;
  /** Caller-normalized zoning code (e.g. '' for fail-closed server compilation or 'SR1' for local fallback). */
  zoningCode: string;
  municipalValuationZar: number;
  coordinates?: [number, number] | null;
  profile: DossierProfile;
  tenantId?: string;
  generatedAt?: string;
  dossierId?: string;
  address?: string;
  pdfBinarySha256?: string;
  includeUnvaluedExplanatoryNote: boolean;
}

/**
 * Builds the cryptographically sealed base FeasibilityDossierPayload shared across
 * Tier 1 and Tier 2 server dossiers as well as headless/offline Tier 1 PDF fallbacks.
 */
export async function buildBaseFeasibilityDossierPayload(
  input: BaseFeasibilityDossierInput
): Promise<FeasibilityDossierPayload> {
  const erf = input.erfNumber;
  const sg26Code = input.sg26Code;
  const suburb = input.suburb;
  const municipality = input.municipality ?? 'City of Cape Town';
  const extentM2 = input.extentM2;
  const zoningCode = input.zoningCode.toUpperCase().trim();
  const rawValuation = Number(input.municipalValuationZar) || 0;
  const hasValuation = rawValuation > 0;
  const profile = input.profile;
  const generatedIso = input.generatedAt ?? new Date().toISOString();
  const dossierId = input.dossierId ?? `DOS-${erf}-${Date.now().toString(36).toUpperCase()}`;
  const tenantId = input.tenantId || 'public';
  const coordinates = resolveCanonicalCoordinates(input.coordinates);

  // 1. Statutory Zoning Rights Table (resolved first so unresolved zones fail closed consistently)
  const { zoning } = mapDmsZoningRights(zoningCode);

  // 2. Municipal Rates Calculation (Dual-Model Engine)
  const municipalRates = calculateDualModelMunicipalRates({
    valuationZar: rawValuation,
    zoningCode: zoning.code,
    includeUnvaluedExplanatoryNote: input.includeUnvaluedExplanatoryNote,
  });

  // 3. Canonical Payload Serialization & SHA-256 Sealing (POPIA Separable Identity)
  const canonicalPayload: CanonicalSealPayload = {
    erfNumber: erf,
    allotmentArea: String(suburb || '').slice(0, 80),
    valuationZar: hasValuation ? rawValuation : 0,
    monthlyRatesZar: Number(municipalRates.promulgatedModel.monthlyRatesZar ?? 0),
    zoningCode: String(zoning.code || '').toUpperCase(),
    coordinates,
    generatedAt: generatedIso,
    tenantId,
    extentM2,
    sg26Code,
    dossierProfile: profile,
  };

  const seal = await computeCanonicalPayloadDigestAsync(canonicalPayload);
  const shortCode = deriveShortCode(seal);

  // 4. Assemble Dossier Base
  return {
    dossierId,
    dossierProfile: profile,
    generatedAt: generatedIso,
    property: {
      erfNumber: erf,
      sg26Code,
      suburb,
      municipality,
      extentM2,
      ...(input.address !== undefined ? { address: input.address } : {}),
      registeredOwner: 'Private Individual (POPIA Protected)',
    },
    municipalRates,
    zoning,
    legalAndProvenance: {
      cryptographicSealSha256: seal,
      shortCode,
      statutoryDisclaimer: DOSSIER_LEGAL_STATUTORY_DISCLAIMER,
      dataLicenseAttribution: DOSSIER_DATA_LICENSE_ATTRIBUTION,
      cadastralSource: DOSSIER_CADASTRAL_SOURCE,
      ...(input.pdfBinarySha256 ? { pdfBinarySha256: input.pdfBinarySha256 } : {}),
    },
  };
}
