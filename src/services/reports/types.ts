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
 *   - 2026-12-28: Added server cryptographic signature fields (signature, signatureAlgorithm, keyId)
 *     and 'artifact_unregistered' verification status for legacy seals lacking pdfBinarySha256.
 * ============================================================
 */

export type SealSignatureAlgorithm = 'Ed25519' | 'HMAC-SHA256';
export type SealSignatureStatus = 'valid' | 'invalid' | 'unsigned' | 'unverifiable';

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
  reportType: 'due_diligence_dossier' | 'valuation_objection_pack' | 'site_assembly_memo' | 'feasibility_dossier' | 'solar_insights_report';
  canonicalJson: string;
  pdfBinarySha256?: string;      // SHA-256 of final PDF artefact bytes (PBI-042)
  signature?: string;            // Server-side cryptographic signature over id and pdfBinarySha256
  signatureAlgorithm?: SealSignatureAlgorithm;
  keyId?: string;                // Key identifier for safe key rotation
  supersedesSealId?: string;     // Link to historical baseline that this report replaces (PBI-035)
  supersededBySealId?: string;   // Link to newer report that superseded this report (PBI-035)
  statutorySchemeVersion?: string;// Version string at sealing (e.g. "DMS-2015-v2.4") (PBI-035)
  zoningRuleHash?: string;        // Hash of zoning rule table applied (PBI-035)
}

export interface PublicVerificationResult {
  status: 'verified' | 'tampered' | 'unregistered' | 'artifact_unregistered';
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
  signatureStatus?: SealSignatureStatus;
  signatureAlgorithm?: SealSignatureAlgorithm;
  keyId?: string;
  // Separate claim fields (PBI-042 AC-042-06) — each reported independently
  // so that integrity, authenticity, source truth, and professional approval
  // are never conflated into a single "verified" boolean.
  integrityClaim?: string;              // SHA-256 artefact digest matches sealed record
  issuerAuthenticityClaim?: string;     // Server signature verification and ECTA Section 13 boundary
  sourceTruthClaim?: string;            // Underlying data provenance and reliability
  professionalApprovalClaim?: string;   // Not a substitute for registered professional advice
}
