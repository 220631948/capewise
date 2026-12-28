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
 *   - 2026-10-24 (PBI-032): Added 'feasibility_dossier' to reportType union.
 * ============================================================
 */

export type ReportSealType =
  | 'due_diligence_dossier'
  | 'valuation_objection_pack'
  | 'site_assembly_memo'
  | 'feasibility_dossier'
  | 'solar_insights_report'
  | 'agent_osint_run'
  | 'field_inspection_evidence';

export interface CanonicalSealPayload {
  erfNumber: string;
  allotmentArea: string;
  valuationZar: number;
  monthlyRatesZar: number;
  zoningCode: string;
  coordinates: [number, number]; // [lng, lat]
  generatedAt: string;           // ISO 8601
  tenantId: string;
}

export interface AgentOsintRunSealPayload {
  traceId: string;
  query: string;
  intent: string;
  tenantId: string;
  userId: string;
  generatedAt: string;
  evidenceDigest: string;
  evidenceCount: number;
  evidenceIds: string[];
  coordinates?: [number, number];
  erfNumber?: string;
  suburb?: string;
  converged: boolean;
  badges: string[];
}

export interface FieldInspectionSealPayload {
  evidenceId: string;
  inspectionId: string;
  batchId: string;
  parcelId: string;
  tenantId: string;
  reviewerUid: string;
  verifiedAt: string;
  accessStatus: string;
  observedLandUse?: string;
  buildingCondition?: string;
  coordinates?: [number, number];
  provenance: Record<string, unknown>;
  rawPayload?: Record<string, unknown>;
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
  reportType: ReportSealType;
  canonicalJson: string;
  pdfBinarySha256?: string;      // SHA-256 of final PDF artefact bytes (PBI-042)
  supersedesSealId?: string;     // Link to historical baseline that this report replaces (PBI-035)
  supersededBySealId?: string;   // Link to newer report that superseded this report (PBI-035)
  statutorySchemeVersion?: string;// Version string at sealing (e.g. "DMS-2015-v2.4") (PBI-035)
  zoningRuleHash?: string;        // Hash of zoning rule table applied (PBI-035)
  evidenceDigest?: string;       // SHA-256 digest of compiled agent evidence bundle
  evidenceId?: string;           // Linked field inspection VerifiedEvidenceItem ID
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
