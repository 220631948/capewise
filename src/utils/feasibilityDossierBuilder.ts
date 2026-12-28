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
 *   - Emit unsealed offline draft provenance by default (no client-minted CW- short codes),
 *     while allowing server-only callers to attach an authoritative seal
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
 *   - @/services/permitwise/FeasibilityDossierService (type-only: DossierProfile, FeasibilityDossierPayload)
 *
 * DATA FLOW:
 *   Input:
 *     Caller-normalized parcel fields, profile, tenantId, generatedAt, optional address,
 *     optional server-provided seal, optional pdfBinarySha256, and includeUnvaluedExplanatoryNote flag
 *   Output:
 *     Base FeasibilityDossierPayload (unsealed_draft when called without a server-issued seal)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Removed production SHA-256 and CW- short-code minting from this
 *     browser-safe utility so client/offline fallbacks cannot fabricate unregistered
 *     short codes. Sealing is centralized in ReportSealingGateway on the server.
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
 *     browserSealDigest, or pdf-lib from this module; type-only imports are permitted.
 *   - Never mint CW- short codes in this module; authoritative sealing happens only via
 *     ReportSealingGateway on the server.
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
import type {
  DossierProfile,
  FeasibilityDossierPayload,
} from '@/services/permitwise/FeasibilityDossierService';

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
  extentM2: number;
  /** Caller-normalized zoning code (e.g. '' for fail-closed server compilation or 'SR1' for local fallback). */
  zoningCode: string;
  municipalValuationZar: number;
  profile: DossierProfile;
  tenantId?: string;
  generatedAt?: string;
  dossierId?: string;
  address?: string;
  /** Optional server-issued seal metadata. When omitted (client/offline fallback),
   *  the payload is marked as an unsealed_draft with no CW- shortCode. */
  seal?: {
    cryptographicSealSha256: string;
    shortCode: string;
  };
  pdfBinarySha256?: string;
  includeUnvaluedExplanatoryNote: boolean;
}

/**
 * Builds the base FeasibilityDossierPayload shared across Tier 1 and Tier 2 server
 * dossiers as well as headless/offline Tier 1 PDF fallbacks.
 * Does not mint production CW- short codes; unsealed callers receive sealStatus: 'unsealed_draft'.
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
  const profile = input.profile;
  const generatedIso = input.generatedAt ?? new Date().toISOString();
  const dossierId = input.dossierId ?? `DOS-${erf}-${Date.now().toString(36).toUpperCase()}`;

  // 1. Municipal Rates Calculation (Dual-Model Engine)
  const municipalRates = calculateDualModelMunicipalRates({
    valuationZar: rawValuation,
    zoningCode,
    includeUnvaluedExplanatoryNote: input.includeUnvaluedExplanatoryNote,
  });

  // 2. Statutory Zoning Rights Table
  const { zoning } = mapDmsZoningRights(zoningCode);

  // 3. Provenance & Seal Status (authoritative sealing is server-only via ReportSealingGateway)
  const hasServerSeal = Boolean(
    input.seal?.cryptographicSealSha256 && input.seal?.shortCode
  );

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
      cryptographicSealSha256: hasServerSeal ? input.seal!.cryptographicSealSha256 : '',
      shortCode: hasServerSeal ? input.seal!.shortCode : '',
      sealStatus: hasServerSeal ? 'sealed' : 'unsealed_draft',
      statutoryDisclaimer: DOSSIER_LEGAL_STATUTORY_DISCLAIMER,
      dataLicenseAttribution: DOSSIER_DATA_LICENSE_ATTRIBUTION,
      cadastralSource: DOSSIER_CADASTRAL_SOURCE,
      ...(input.pdfBinarySha256 ? { pdfBinarySha256: input.pdfBinarySha256 } : {}),
    },
  };
}
