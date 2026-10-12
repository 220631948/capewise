/**
 * ============================================================
 * FILE: src/services/reports/types.ts
 * PURPOSE:
 *   Domain models and interfaces for Cryptographic Report Sealing & Verification (PBI-006).
 *
 * INVARIANTS:
 *   - SHA-256 canonical hash across statutory payload fields.
 *   - Collection: /report_seals/{sha256Digest}
 *   - Short-code format: "CW-" + 8-char uppercase hex.
 *   - Public verification payload excludes PII and internal tenant metadata.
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
  reportType: 'due_diligence_dossier' | 'valuation_objection_pack' | 'site_assembly_memo';
  canonicalJson: string;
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
}
