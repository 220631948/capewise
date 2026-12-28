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
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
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

export interface BaseFeasibilityDossierInput {
  erfNumber: string;
  sg26Code: string;
  suburb: string;
  municipality?: string;
  extentM2: number | null;
  /** Caller-normalized zoning code (e.g. '' for fail-closed compilation when zoning is absent). */
  zoningCode: string;
  municipalValuationZar: number;
  profile: DossierProfile;
  tenantId?: string;
  generatedAt?: string;
  dossierId?: string;
  address?: string;
  pdfBinarySha256?: string;
  includeUnvaluedExplanatoryNote: boolean;
  /** Optional EPSG:4326 parcel coordinates for synchronous local flood & coastal hazard screening. */
  coordinates?: [number, number] | { lat: number; lng: number } | null;
  /** Optional caller-supplied flood risk tier label to preserve through PDF rendering. */
  floodRiskTier?: string | null;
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
  const rawExtentM2 = input.extentM2 !== null ? Number(input.extentM2) : NaN;
  const extentM2: number | null =
    Number.isFinite(rawExtentM2) && rawExtentM2 > 0 ? rawExtentM2 : null;
  const zoningCode = input.zoningCode.toUpperCase().trim();
  const rawValuation = Number(input.municipalValuationZar) || 0;
  const hasValuation = rawValuation > 0;
  const profile = input.profile;
  const generatedIso = input.generatedAt ?? new Date().toISOString();
  const dossierId = input.dossierId ?? `DOS-${erf}-${Date.now().toString(36).toUpperCase()}`;
  const tenantId = input.tenantId || 'public';

  // 1. Municipal Rates Calculation (Dual-Model Engine)
  const municipalRates = calculateDualModelMunicipalRates({
    valuationZar: rawValuation,
    zoningCode,
    includeUnvaluedExplanatoryNote: input.includeUnvaluedExplanatoryNote,
  });

  // 2. Statutory Zoning Rights Table
  const { zoningResolved, zoning } = mapDmsZoningRights(zoningCode);

  // 3. Synchronous local flood & coastal setback screening (never throws; fail-closed UNKNOWN)
  const rawHazardEval = EnvironmentalHazardService.evaluateCoordinate(input.coordinates ?? null);
  const hazardEval = {
    ...rawHazardEval,
    evaluatedAt: generatedIso,
  };
  const normalizedFloodRiskTier =
    typeof input.floodRiskTier === 'string' && input.floodRiskTier.trim() !== ''
      ? input.floodRiskTier.trim()
      : null;

  // 4. Canonical Payload Serialization & SHA-256 Sealing (POPIA Separable Identity)
  const canonicalPayload = {
    erf,
    extentM2: extentM2 ?? 0,
    zoningCode: zoningResolved ? zoningCode : 'ZONING_UNAVAILABLE',
    sg26Code,
    valuationZar: hasValuation ? rawValuation : 0,
    profile,
    generatedAt: generatedIso,
    tenantId,
  };

  const seal = await computeCanonicalPayloadDigestAsync(
    canonicalPayload as unknown as CanonicalSealPayload
  );
  const shortCode = deriveShortCode(seal);

  // 5. Assemble Dossier Base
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
    environmentalHazards: {
      evaluation: hazardEval,
      floodLineExposure: {
        status: hazardEval.verdict,
        verdict: hazardEval.verdict,
        primaryHazardType: hazardEval.primaryHazard?.hazardType ?? null,
        watercourseOrReach: hazardEval.primaryHazard?.watercourseOrReach ?? null,
        nearestDistanceMeters: hazardEval.nearestDistanceMeters,
        disclaimer: hazardEval.statutoryNotice,
      },
      ...(normalizedFloodRiskTier !== null ? { floodRiskTier: normalizedFloodRiskTier } : {}),
    },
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
