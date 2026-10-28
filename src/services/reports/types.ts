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

export interface CanonicalSealPayload {
  erfNumber: string;
  allotmentArea: string;
  valuationZar: number;
  monthlyRatesZar: number;
  zoningCode: string;
  coordinates: [number, number]; // [lng, lat]
  generatedAt: string;           // ISO 8601
  tenantId: string;
  /** Optional: SHA-256 of the final PDF artifact bytes. Set for artifact-bound seals. */
  pdfSha256?: string;
  /** Optional: byte length of the final PDF artifact. Set for artifact-bound seals. */
  pdfByteLength?: number;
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
  reportType: 'due_diligence_dossier' | 'valuation_objection_pack' | 'site_assembly_memo' | 'feasibility_dossier';
  canonicalJson: string;
  /** Optional: SHA-256 of the final PDF artifact bytes. Present only for artifact-bound seals. */
  artifactDigest?: string;
  /** Optional: byte length of the final PDF artifact. Present only for artifact-bound seals. */
  pdfByteLength?: number;
}

export interface PublicVerificationResult {
  status: 'verified' | 'unregistered';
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
  /** Whether the seal is bound to specific PDF artifact bytes ('bound') or only to canonical JSON ('payload-only'). */
  artifactIntegrity?: 'bound' | 'payload-only';
}
