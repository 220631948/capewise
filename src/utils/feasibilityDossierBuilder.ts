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
 *   - @/services/SpatialComputationService (coctFY2025)
 *   - @/services/permitwise/dms2015RulesMatrix (getDmsZoningRules)
 *   - @/services/ZoningEnvelopeMassingService (getDmsZoningParams)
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

import { coctFY2025 } from '@/services/SpatialComputationService';
import { getDmsZoningRules } from '@/services/permitwise/dms2015RulesMatrix';
import { getDmsZoningParams } from '@/services/ZoningEnvelopeMassingService';
import {
  computeCanonicalPayloadDigestAsync,
  deriveShortCode,
} from '@/services/reports/browserSealDigest';
import type {
  DossierProfile,
  FeasibilityDossierPayload,
} from '@/services/permitwise/FeasibilityDossierService';
import type { CanonicalSealPayload } from '@/services/reports/types';

export const SAPOA_JUDICIAL_NOTICE =
  'NOTICE: Municipal property rates tariffs for the City of Cape Town remain subject to High Court litigation (SAPOA v City of Cape Town, 30 April 2026) declaring differential value-band sliding tariffs unlawful. Figures are displayed under both the promulgated sliding scale and the post-judgment interim uniform rate.';

export const UNVALUED_PARCEL_EXPLANATORY_NOTE =
  'Property not individually valued on current General Valuation Roll (common on state-owned land, newly subdivided erven, or unlinked sectional titles). Valuation and monthly rates require Supplementary Roll inspection or formal valuation.';

export const DOSSIER_LEGAL_STATUTORY_DISCLAIMER =
  'STATUTORY NOTICE: This dossier provides automated spatial intelligence compiled from City of Cape Town open spatial datasets. It does not constitute statutory land use approval or professional town planning representation under the Planning Profession Act 36 of 2002.';

export const DOSSIER_DATA_LICENSE_ATTRIBUTION =
  'Data derived under City of Cape Town Council Open Data Policy 27781 (Sections 2.1.3, 7.2) and Chief Surveyor-General cadastral feeds under the Spatial Data Infrastructure Act 54 of 2003.';

export const DOSSIER_CADASTRAL_SOURCE =
  'Surveyor-General SG26 Cadastre • CoCT Development Management Scheme (DMS 2015)';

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

  // 1. Municipal Rates Calculation (Dual-Model Engine)
  const isCommercial =
    zoningCode.includes('GB') ||
    zoningCode.includes('MU') ||
    zoningCode.includes('CO') ||
    zoningCode.includes('IN') ||
    zoningCode.includes('GI');

  let municipalRates: FeasibilityDossierPayload['municipalRates'];

  if (hasValuation) {
    const promulgated = coctFY2025(rawValuation, zoningCode);
    const promulgatedRateFactor = promulgated.isCommercial
      ? promulgated.band.commercialRateFactor
      : promulgated.band.residentialRateFactor;
    const interimFactor = isCommercial ? 0.01308 : 0.00654;
    const residentialRebate = isCommercial ? 0 : promulgated.exemptValueZar;
    const interimTaxable = Math.max(0, rawValuation - residentialRebate);
    const interimMonthly = (interimTaxable * interimFactor) / 12;

    municipalRates = {
      valuationStatus: 'VALUED',
      valuationZar: rawValuation,
      promulgatedModel: {
        monthlyRatesZar: promulgated.monthlyPropertyRatesZar,
        rateFactor: promulgatedRateFactor,
        annualRatesZar: promulgated.monthlyPropertyRatesZar * 12,
        description: `City of Cape Town Promulgated Sliding Scale Tariff (coctFY2025 - ${promulgated.band.tier})`,
      },
      interimUniformModel: {
        monthlyRatesZar: interimMonthly,
        rateFactor: interimFactor,
        annualRatesZar: interimMonthly * 12,
        description: isCommercial
          ? 'Post-Judgment Interim Uniform Rate (1.308% Commercial Base)'
          : 'Post-Judgment Interim Uniform Rate (0.654% Residential Base)',
      },
      judicialNotice: SAPOA_JUDICIAL_NOTICE,
    };
  } else {
    municipalRates = {
      valuationStatus: 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED',
      valuationZar: null,
      promulgatedModel: {
        monthlyRatesZar: null,
        rateFactor: 0,
        annualRatesZar: null,
        description: 'Not Assessed on General Valuation Roll',
      },
      interimUniformModel: {
        monthlyRatesZar: null,
        rateFactor: 0,
        annualRatesZar: null,
        description: 'Not Assessed on General Valuation Roll',
      },
      judicialNotice: SAPOA_JUDICIAL_NOTICE,
      ...(input.includeUnvaluedExplanatoryNote
        ? { explanatoryNote: UNVALUED_PARCEL_EXPLANATORY_NOTE }
        : {}),
    };
  }

  // 2. Statutory Zoning Rights Table
  const rules = getDmsZoningRules(zoningCode);
  const baseParams = getDmsZoningParams(zoningCode);
  // An unresolved zone (absent code, or a code the DMS matrix does not carry) must never be
  // sealed as if it were a real entitlement: `category === 'OTHER'` is the matrix's own
  // "unrecognised" marker, so it is treated here as unavailable rather than as rights.
  const zoningResolved = zoningCode.length > 0 && rules.category !== 'OTHER';

  // 3. Canonical Payload Serialization & SHA-256 Sealing (POPIA Separable Identity)
  const canonicalPayload = {
    erf,
    extentM2,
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
    zoning: {
      code: zoningResolved ? zoningCode : 'UNAVAILABLE',
      schemeName: zoningResolved
        ? rules.name
        : 'Not confirmed against the CoCT DMS 2015 scheme map',
      category: zoningResolved ? rules.category || baseParams.category : 'UNAVAILABLE',
      primaryRights: zoningResolved ? rules.primaryUses.map((u) => u.useName) : [],
      consentUses: zoningResolved ? rules.consentUses.map((u) => u.useName) : [],
      prohibitedUses: zoningResolved
        ? rules.prohibitedUses || ['Prohibited uses per DMS 2015 schedule']
        : ['Not determined — zoning unavailable'],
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
