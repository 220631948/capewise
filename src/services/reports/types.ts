/**
 * ============================================================
 * FILE: src/services/reports/types.ts
 * PURPOSE:
 *   Domain models and interfaces for Cryptographic Report Sealing & Verification (PBI-006, PBI-032).
 *
 * INVARIANTS:
 *   - SHA-256 canonical hash across statutory payload fields.
 *   - Collection: /report_seals/{sha256Digest}
 *   - Short-code format: "CW-" + 8-char uppercase hex.
 *   - Public verification payload excludes PII and internal tenant metadata.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added 'energy_wheeling_dossier' to ReportType and optional
 *     wheeling attestation fields to CanonicalSealPayload for persistent sealing.
 *   - 2027-01-01: Added optional provenance, hasUserOverrides, and overriddenFields
 *     to CanonicalPlanningSealMetrics so urban planning seals hash field provenance.
 *   - 2026-12-30: Added optional domain payload extensions (solarMetrics,
 *     planningMetrics) to CanonicalSealPayload without modifying canonicalization.
 *   - 2026-12-29: Added optional strAppendixIncluded and strApplicableUseCategory
 *     fields to CanonicalSealPayload for sealed Tier 2 STR hospitality appendices.
 *   - 2026-10-24 (PBI-032): Added 'feasibility_dossier' to reportType union.
 * ============================================================
 */

import type {
  DossierFieldProvenanceMap,
  DossierOverridableField,
} from '../../types/dossier.js';

export type ReportType =
  | 'due_diligence_dossier'
  | 'valuation_objection_pack'
  | 'site_assembly_memo'
  | 'feasibility_dossier'
  | 'solar_insights_report'
  | 'epc_energy_compliance_pack'
  | 'liquor_siting_dossier'
  | 'energy_wheeling_dossier';

export type ReportSealType = ReportType;

export interface CanonicalSolarSealMetrics {
  manifestSha256Digest: string;
  simulationHash: string;
  pvCapacityKwp: number;
  systemCapexZar: number;
  year1SavingsZar: number;
  solarRadiationKwhM2Year: number;
  mainCircuitBreakerRatingKva: number;
}

export interface CanonicalPlanningSealMetrics {
  dossierId: string;
  extentM2: number;
  suitabilityScore: number;
  suitabilityTier: string;
  provenance?: DossierFieldProvenanceMap;
  hasUserOverrides?: boolean;
  overriddenFields?: DossierOverridableField[];
}

export interface CanonicalEoNdviSummary {
  sceneId: string | null;
  acquisitionDate: string | null;
  cloudCoverPercent: number | null;
  ndviScore: number | null;
  sceneCount: number | null;
  previousAcquisitionDate: string | null;
  retrievedAt: string | null;
}

export interface CanonicalEoWildfireSummary {
  riskTier: string | null;
  activeFiresWithin10km: number | null;
  historicalFiresWithin5km: number | null;
  nearestFireDistanceMeters: number | null;
  wuiDistanceMeters: number | null;
  queriedAt: string | null;
}

export interface CanonicalSalaComplianceSummary {
  status: string;
  requiresMinisterialVerification: boolean;
  triggeredCount: number;
}

export interface CanonicalWarmsComplianceSummary {
  overallStatus: string;
  verifiedCount: number;
  totalCount: number;
}

export interface CanonicalSealPayload {
  erfNumber: string;
  allotmentArea: string;
  valuationZar: number;
  monthlyRatesZar: number;
  zoningCode: string;
  coordinates: [number, number]; // [lng, lat]
  generatedAt: string;           // ISO 8601
  tenantId: string;
  /** Optional Tier 2 STR hospitality appendix attestation metadata (omitted when not included). */
  strAppendixIncluded?: boolean;
  strApplicableUseCategory?: string;
  /** Optional solar screening dossier domain metrics (omitted for non-solar dossiers). */
  solarMetrics?: CanonicalSolarSealMetrics;
  /** Optional urban planning dossier domain metrics (omitted for non-planning dossiers). */
  planningMetrics?: CanonicalPlanningSealMetrics;
  /** Optional advisory EPC & SANS 10400-XA screening metadata (indicative only, not a SANAS EPC). */
  epcAdvisoryIncluded?: boolean;
  epcOccupancyClass?: 'A1' | 'A2' | 'A3' | 'G1';
  epcOwnershipType?: 'public' | 'private';
  epcIndicativeBand?: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G';
  epcMandatoryTriggered?: boolean;
  epcEnergyIntensityKwhM2Yr?: number;
  /** Optional Solar Screening Dossier canonical fields (omitted for non-solar seals). */
  solarManifestSha256?: string;
  solarSimulationHash?: string;
  solarPvCapacityKwp?: number;
  solarSystemCapexZar?: number;
  solarYear1SavingsZar?: number;
  solarRadiationKwhM2Year?: number;
  solarMainCircuitBreakerRatingKva?: number;
  /** Optional EO provenance marker for provincial farm dossiers (omitted on urban dossiers). */
  eoSource?: 'client_submitted';
  /** Optional validated Sentinel-2 NDVI snapshot summary for provincial farm dossiers. */
  eoNdviSummary?: CanonicalEoNdviSummary | null;
  /** Optional validated NASA FIRMS wildfire snapshot summary for provincial farm dossiers. */
  eoWildfireSummary?: CanonicalEoWildfireSummary | null;
  /** Optional SALA Act 70 of 1970 compliance status summary for provincial farm dossiers. */
  salaComplianceStatus?: CanonicalSalaComplianceSummary;
  /** Optional DWS WARMS / National Water Act Section 21 compliance status summary for provincial farm dossiers. */
  warmsComplianceStatus?: CanonicalWarmsComplianceSummary;
  /** Optional WCLA liquor siting dossier attestation metadata (omitted when not included). */
  liquorLicenceCategory?: string;
  liquorSensitiveSiteCount500m?: number;
  liquorScreeningCompleteness?: string;
  /** Optional municipal energy wheeling qualification dossier attestation metadata (omitted when not included). */
  wheelingEligibilityStatus?: string;
  wheelingSupplyAuthority?: string;
  wheelingApplicableDistributor?: string | null;
  wheelingNearestSubstationName?: string | null;
  wheelingRecommendedTariffPlanId?: string | null;
  wheelingNetAnnualSavingsExVat?: number | null;
  wheelingNetAnnualSavingsInclVat?: number | null;
}

export interface ReportSealRecord {
  id: string;                    // Full 64-char lowercase SHA-256 Hex Digest
  shortCode: string;             // e.g. "CW-A1B2C3D4"
  parcelId: string;
  erfNumber: string;
  allotmentArea: string;
  valuationZar: number;
  monthlyRatesZar: number;
  zoningCode: string;
  coordinates: [number, number]; // [lng, lat]
  tenantId: string;
  generatedByUserId?: string;
  generatedAt: string;
  expiresAt: string | null;
  reportType: ReportType;
  canonicalJson: string;
  pdfBinarySha256?: string;      // SHA-256 of final PDF artefact bytes (PBI-042)
  supersedesSealId?: string;     // Link to historical baseline that this report replaces (PBI-035)
  supersededBySealId?: string;   // Link to newer report that superseded this report (PBI-035)
  statutorySchemeVersion?: string;// Version string at sealing (e.g. "DMS-2015-v2.4") (PBI-035)
  zoningRuleHash?: string;        // Hash of zoning rule table applied (PBI-035)
}

export interface PublicVerificationResult {
  status: 'verified' | 'tampered' | 'unregistered';
  sealId: string;
  shortCode?: string;
  erfNumber?: string;
  allotmentArea?: string;
  valuationZar?: number;
  monthlyRatesZar?: number;
  zoningCode?: string;
  coordinates?: [number, number];
  generatedAt?: string;
  verifiedAt: string;
  attestationText: string;
  // Separate claim fields (PBI-042 AC-042-06) — each reported independently
  // so that integrity, authenticity, source truth, and professional approval
  // are never conflated into a single "verified" boolean.
  integrityClaim?: string;              // SHA-256 artefact digest matches sealed record
  issuerAuthenticityClaim?: string;     // Seal issued by CapeWise ReportSealEngine
  sourceTruthClaim?: string;            // Underlying data provenance and reliability
  professionalApprovalClaim?: string;   // Not a substitute for registered professional advice
}
