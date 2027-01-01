/**
 * ============================================================
 * FILE: src/types/dossier.ts
 * PURPOSE:
 *   Domain type definitions and contracts for the CapeWise Cryptographic
 *   Due Diligence Dossier Center and Spatial Multi-Criteria Suitability
 *   evaluations. Defines immutable data schemas for tamper-proof report
 *   fingerprinting, SHA-256 digital attestation, and verification ledgers.
 *
 * RESPONSIBILITIES:
 *   - Define structured types for property due diligence metadata
 *   - Define contracts for cryptographic verification certificates and status
 *   - Define API request and response envelopes for server geoprocessing
 *   - Define verification registry records for audit and compliance checks
 *
 * ARCHITECTURE ROLE:
 *   Core domain contract shared between backend Express routes (server.ts),
 *   client-side suitability dossier service, and map studio UI components.
 *
 * KEY ELEMENTS:
 *   - DossierMetadata interface (canonical property & planning facts)
 *   - CryptographicVerificationCertificate interface (SHA-256 seal & attestation)
 *   - DossierEvaluationPayload interface (client input for evaluation)
 *   - DossierGenerationResponse interface (base64 PDF, digest, filename)
 *   - VerificationLedgerRecord interface (server-side tamper detection record)
 *
 * DEPENDENCIES:
 *   - @/types/spatial (Wgs84Coord, LngLatTuple)
 *   - @/types/planning (HousingSuitabilityScore, HousingSuitabilityWeights)
 *
 * DATA FLOW:
 *   Input:
 *     Parcel parameters, statutory valuation records, and MCDA weights
 *   Output:
 *     Typed immutable payloads passed to PDF generator and verification endpoints
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added per-field provenance contracts (cadastral | user_override)
 *     for DossierEvaluationPayload, DossierMetadata, and CryptographicVerificationCertificate.
 *   - Initialized 2026-09-04 for CapeWise Suitability Studio & Cryptographic Dossier wave.
 *   - Enforces EPSG:4326 coordinates and CoCT statutory municipal schemas.
 *   - SHA-256 hash guarantees zero tamper risk across client and third-party audits.
 *
 * AI AGENT NOTES:
 *   - Never alter property field order in canonical hash computation
 *   - Coordinates must remain [longitude, latitude] in EPSG:4326 format
 *   - All currency values must represent South African Rand (ZAR)
 * ============================================================
 */

import type { Wgs84Coord, LngLatTuple } from './spatial';
import type { HousingSuitabilityScore, HousingSuitabilityWeights } from './planning';

export type DossierVerificationStatus = 'valid' | 'tampered' | 'unregistered';

export type DossierFieldProvenance = 'cadastral' | 'user_override';

export type DossierOverridableField = 'zoningCode' | 'extentM2' | 'valuationZar';

export interface DossierFieldProvenanceMap {
  erfNumber: 'cadastral';
  suburb: 'cadastral';
  coordinates: 'cadastral';
  zoningCode: DossierFieldProvenance;
  extentM2: DossierFieldProvenance;
  valuationZar: DossierFieldProvenance;
}

export interface DossierMetadata {
  dossierId: string;
  parcelId: string;
  erfNumber: string;
  suburb: string;
  municipality: string;
  allotmentArea?: string;
  extentM2: number;
  zoningCode: string;
  zoningDescription: string;
  valuationZar: number;
  monthlyRatesZar: number;
  utilityEstimateZar?: number;
  suitabilityScore: number;
  suitabilityTier: string;
  estimatedHousingYieldUnits?: number;
  coordinates: LngLatTuple | Wgs84Coord;
  provenance?: DossierFieldProvenanceMap;
  hasUserOverrides?: boolean;
  overriddenFields?: DossierOverridableField[];
  generatedAt: string;
  tenantId: string;
  issuer: string;
  sha256Digest: string;
  verificationUrl?: string;
}

export interface CryptographicVerificationCertificate {
  sha256Digest: string;
  dossierId: string;
  status: DossierVerificationStatus;
  verifiedAt: string;
  payloadFingerprint: string;
  attestationText: string;
  hasUserOverrides?: boolean;
  overriddenFields?: DossierOverridableField[];
  provenance?: DossierFieldProvenanceMap;
  metadata?: DossierMetadata;
}

export interface DossierEvaluationPayload {
  parcelId?: string;
  erfNumber?: string;
  suburb?: string;
  extentM2?: number;
  zoningCode?: string;
  valuationZar?: number;
  coordinates?: LngLatTuple | { lng: number; lat: number };
  provenance?: Partial<Record<keyof DossierFieldProvenanceMap, DossierFieldProvenance>>;
  weights?: Partial<HousingSuitabilityWeights>;
  tenantId?: string;
}

export interface DossierGenerationResponse {
  success: boolean;
  dossierId: string;
  sha256Digest: string;
  filename: string;
  certificate: CryptographicVerificationCertificate;
  metadata: DossierMetadata;
  suitabilityScore: HousingSuitabilityScore;
  pdfBase64?: string;
}

export interface VerificationLedgerRecord {
  dossierId: string;
  sha256Digest: string;
  canonicalPayload: string;
  metadata: DossierMetadata;
  createdAt: string;
  tenantId: string;
}
