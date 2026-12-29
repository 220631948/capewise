/**
 * ============================================================
 * FILE: src/services/reports/ReportVerificationService.ts
 * PURPOSE:
 *   Authoritative service and route handler logic for PBI-033:
 *   Cryptographic Feasibility Seal & Verification Endpoint.
 *
 * SPECIFICATION:
 *   - FEAT-PERM-004 (Immutable Feasibility Dossier)
 *   - ADR-0018 (Assessment Execution Orchestration)
 *   - ADR-0021 (Report Seal Engine & Commercial Entitlement)
 *   - ADR-0022 (Regulatory Change & Report Validity)
 *   - ADR-0027 (A7: Byte-level artifact hashing)
 *   - QDR-094 through QDR-100 (Socratic Decisions)
 *
 * INVARIANTS:
 *   - Dual Verification: metadata lookup + artifact byte integrity evaluation.
 *   - Cryptographic Signature Verification: verifies server-signed seals via
 *     keyId lookup and distinguishes legacy unsigned entries from invalid signatures.
 *   - Zero-PII POPIA Sanitization: private tenantId, user uid, and owner name
 *     are strictly stripped before serialization.
 *   - Decoupled Claims: integrity, issuer authenticity, source truth, and SACPLAN
 *     advisory are presented separately, never conflated into a generic approval.
 *   - Legal Boundary: explicitly disclaims ECTA Section 13 accredited advanced
 *     electronic signature status.
 * ============================================================
 */

import type { Request, Response } from 'express';
import {
  computeArtifactDigest,
  verifyReportSealSignature,
  type SealSignatureVerificationResult,
} from './ReportSealEngine.ts';
import type {
  ReportSealRecord,
  PublicVerificationResult,
  SealSignatureAlgorithm,
  SealSignatureStatus,
} from './types.ts';

// ---------------------------------------------------------------------------
// Constants & Types
// ---------------------------------------------------------------------------

/**
 * Promulgation date of City of Cape Town Municipal Planning By-Law (MPBL) amendment.
 * Reports sealed prior to this date receive an ADR-0022 statutory scheme currency notice.
 */
export const STATUTORY_SCHEME_AMENDMENT_THRESHOLD = '2026-03-01T00:00:00.000Z';

export const NON_ECTA_SECTION_13_DISCLAIMER =
  'This is a CapeWise cryptographic attestation and is NOT an accredited advanced electronic signature under ECTA Section 13 (Act 25 of 2002).';

export interface StatutoryCurrencyResult {
  schemeCurrent: boolean;
  statutoryEffectiveDate: string;
  advisoryNotice?: string;
}

export interface DecoupledClaims {
  integrityClaim: string;
  issuerAuthenticityClaim: string;
  sourceTruthClaim: string;
  professionalApprovalClaim: string;
}

export interface SanitizedPublicVerification {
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
  profileType: 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';
  artifactVerified?: boolean;
  claims: DecoupledClaims;
  statutoryCurrency: StatutoryCurrencyResult;
}

export interface ReportVerificationDeps {
  getSeal: (sealIdOrShortCode: string) => Promise<ReportSealRecord | null>;
}

/**
 * Formats the issuerAuthenticityClaim consistently based on server signature verification.
 */
export function buildIssuerAuthenticityClaim(
  sigResult: SealSignatureVerificationResult,
  options?: { artifactTampered?: boolean }
): string {
  const tamperedSuffix = options?.artifactTampered
    ? ' However, submitted PDF bytes failed integrity verification.'
    : '';

  switch (sigResult.status) {
    case 'valid':
      return `Server-signed by CapeWise ReportSealEngine (${sigResult.algorithm}, key ${sigResult.keyId}).${tamperedSuffix} ${NON_ECTA_SECTION_13_DISCLAIMER}`;
    case 'invalid':
      return `Cryptographic signature verification FAILED for CapeWise ReportSealEngine (key ${sigResult.keyId ?? 'unknown'}) — issuer authenticity cannot be confirmed. ${NON_ECTA_SECTION_13_DISCLAIMER}`;
    case 'unverifiable':
      return `Signed by CapeWise ReportSealEngine (${sigResult.algorithm ?? 'unknown'}, key ${sigResult.keyId ?? 'unknown'}), but the signing key is not present in the active verification keyring.${tamperedSuffix} ${NON_ECTA_SECTION_13_DISCLAIMER}`;
    case 'unsigned':
    default:
      return `Legacy unsigned ledger entry recorded by CapeWise ReportSealEngine prior to server cryptographic signing.${tamperedSuffix} ${NON_ECTA_SECTION_13_DISCLAIMER}`;
  }
}

// ---------------------------------------------------------------------------
// Pure Helper Functions
// ---------------------------------------------------------------------------

/**
 * Validates whether a query string conforms to a valid seal identifier:
 * - 8-character alphanumeric shortcode (with or without 'CW-' prefix)
 * - 64-character hexadecimal SHA-256 digest
 */
export function isValidSealIdentifier(query: string): boolean {
  if (!query || typeof query !== 'string') return false;
  const clean = query.trim();
  if (clean.length < 6) return false;

  // 64-char hex SHA-256
  if (/^[0-9a-fA-F]{64}$/.test(clean)) {
    return true;
  }

  // CW-XXXXXXXX format
  if (/^CW-[0-9a-zA-Z]{8}$/i.test(clean)) {
    return true;
  }

  // Raw 8-character hex/alphanumeric shortcode
  if (/^[0-9a-zA-Z]{8}$/.test(clean)) {
    return true;
  }

  return false;
}

/**
 * Normalizes a seal identifier to its canonical representation:
 * - Shortcodes -> uppercase 'CW-XXXXXXXX'
 * - SHA-256 digests -> lowercase 64-char hex
 */
export function normalizeSealIdentifier(query: string): { type: 'SHORT_CODE' | 'SHA256'; value: string } | null {
  if (!isValidSealIdentifier(query)) return null;
  const clean = query.trim();

  if (clean.length === 64 && /^[0-9a-fA-F]{64}$/.test(clean)) {
    return { type: 'SHA256', value: clean.toLowerCase() };
  }

  const upper = clean.toUpperCase();
  const value = upper.startsWith('CW-') ? upper : `CW-${upper}`;
  return { type: 'SHORT_CODE', value };
}

/**
 * Evaluates whether the report's generation date precedes the latest municipal
 * by-law scheme amendments (ADR-0022).
 */
export function evaluateStatutoryCurrency(generatedAtIso?: string): StatutoryCurrencyResult {
  const effectiveDate = STATUTORY_SCHEME_AMENDMENT_THRESHOLD;
  if (!generatedAtIso) {
    return {
      schemeCurrent: false,
      statutoryEffectiveDate: effectiveDate,
      advisoryNotice: 'Report generation date missing; verify current zoning and by-law status.',
    };
  }

  const generatedTime = new Date(generatedAtIso).getTime();
  const amendmentTime = new Date(effectiveDate).getTime();

  if (isNaN(generatedTime) || generatedTime < amendmentTime) {
    return {
      schemeCurrent: false,
      statutoryEffectiveDate: effectiveDate,
      advisoryNotice: 'City of Cape Town Municipal Planning By-Law amended since report generation. Cryptographic byte integrity intact; verify current statutory provisions against latest scheme.',
    };
  }

  return {
    schemeCurrent: true,
    statutoryEffectiveDate: effectiveDate,
  };
}

/**
 * Strips all internal tenant IDs, user UIDs, and PII owner names while preserving
 * public factual and verification fields (POPIA §5/§6 & Pattern 2 compliance).
 */
export function sanitizePublicVerification(
  record: ReportSealRecord,
  verification: PublicVerificationResult,
  options?: { artifactSha256?: string; artifactMatches?: boolean }
): SanitizedPublicVerification {
  const statutoryCurrency = evaluateStatutoryCurrency(record.generatedAt);

  // Derive profile type from record or canonical json
  let profileType: 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY' = 'TIER_2_FEASIBILITY';
  try {
    if (record.canonicalJson) {
      const parsed = JSON.parse(record.canonicalJson);
      if (parsed.dossierProfile === 'TIER_1_FACTUAL') {
        profileType = 'TIER_1_FACTUAL';
      }
    }
  } catch {
    // fallback default
  }

  const sigResult = verifyReportSealSignature(record);
  const signatureStatus = verification.signatureStatus ?? sigResult.status;
  const signatureAlgorithm = verification.signatureAlgorithm ?? sigResult.algorithm;
  const keyId = verification.keyId ?? sigResult.keyId;

  // Determine artifact verification status if artifact digest was evaluated
  let artifactVerified: boolean | undefined = undefined;
  if (options?.artifactSha256) {
    if (record.pdfBinarySha256) {
      const cleanArtifactSha = options.artifactSha256.toLowerCase().trim();
      artifactVerified = record.pdfBinarySha256.toLowerCase() === cleanArtifactSha;
    } else {
      // Legacy record without pdfBinarySha256: cannot verify or refute bytes
      artifactVerified = undefined;
    }
  } else if (verification.status === 'tampered' && record.pdfBinarySha256) {
    artifactVerified = false;
  }
  // Metadata-only lookups never claim byte verification: artifactVerified
  // stays undefined unless bytes were actually compared against pdfBinarySha256.

  const claims: DecoupledClaims = {
    integrityClaim: verification.integrityClaim || (record.pdfBinarySha256
      ? `SHA-256 of artefact digest (${record.pdfBinarySha256.slice(0, 16)}…) registered in CapeWise trust ledger`
      : 'Metadata only: legacy seal has no registered PDF byte hash'),
    issuerAuthenticityClaim:
      verification.issuerAuthenticityClaim ||
      buildIssuerAuthenticityClaim(sigResult, { artifactTampered: artifactVerified === false }),
    sourceTruthClaim: verification.sourceTruthClaim || 'Data sourced from City of Cape Town DMS 2015 and GV2025 General Valuation Roll',
    professionalApprovalClaim: verification.professionalApprovalClaim || 'Advisory pre-feasibility insight only. Not a substitute for statutory approval or SACPLAN-registered professional town planner certificate (Planning Profession Act 36 of 2002).',
  };

  return {
    status: verification.status,
    sealId: record.id,
    shortCode: record.shortCode,
    erfNumber: record.erfNumber,
    allotmentArea: record.allotmentArea,
    valuationZar: record.valuationZar,
    monthlyRatesZar: record.monthlyRatesZar,
    zoningCode: record.zoningCode,
    coordinates: record.coordinates,
    generatedAt: record.generatedAt,
    verifiedAt: verification.verifiedAt || new Date().toISOString(),
    attestationText:
      verification.attestationText ||
      `Registered in CapeWise trust ledger. ${NON_ECTA_SECTION_13_DISCLAIMER}`,
    signatureStatus,
    ...(signatureAlgorithm ? { signatureAlgorithm } : {}),
    ...(keyId ? { keyId } : {}),
    profileType,
    artifactVerified,
    claims,
    statutoryCurrency,
  };
}

function buildArtifactEvaluationVerification(
  record: ReportSealRecord,
  artifactDigest: string,
  sigResult: SealSignatureVerificationResult
): PublicVerificationResult {
  const now = new Date().toISOString();

  if (sigResult.status === 'invalid') {
    return {
      status: 'tampered',
      sealId: record.id,
      shortCode: record.shortCode,
      verifiedAt: now,
      signatureStatus: sigResult.status,
      signatureAlgorithm: sigResult.algorithm,
      keyId: sigResult.keyId,
      attestationText: `Seal cryptographic signature verification failed — record integrity cannot be trusted. ${NON_ECTA_SECTION_13_DISCLAIMER}`,
      integrityClaim: `Submitted PDF digest (${artifactDigest.slice(0, 16)}…) cannot be trusted because the seal signature is invalid`,
      issuerAuthenticityClaim: buildIssuerAuthenticityClaim(sigResult),
      sourceTruthClaim: 'Cannot confirm source truth — seal cryptographic signature failed',
      professionalApprovalClaim: 'Not applicable — seal signature verification failed',
    };
  }

  if (!record.pdfBinarySha256) {
    return {
      status: 'artifact_unregistered',
      sealId: record.id,
      shortCode: record.shortCode,
      verifiedAt: now,
      signatureStatus: sigResult.status,
      signatureAlgorithm: sigResult.algorithm,
      keyId: sigResult.keyId,
      attestationText: `Legacy seal record has no registered PDF byte hash — byte-level tamper verification is unavailable for this older record. ${NON_ECTA_SECTION_13_DISCLAIMER}`,
      integrityClaim: `No pdfBinarySha256 registered on this legacy seal record; submitted PDF digest (${artifactDigest.slice(0, 16)}…) cannot be compared (not marked tampered).`,
      issuerAuthenticityClaim: buildIssuerAuthenticityClaim(sigResult),
      sourceTruthClaim: 'Data metadata sourced from CoCT DMS 2015 and GV2025 roll (PDF byte hash unavailable on legacy seal)',
      professionalApprovalClaim: 'Not a substitute for SACPLAN-registered professional advice',
    };
  }

  const matches = record.pdfBinarySha256.toLowerCase() === artifactDigest;

  return {
    status: matches ? 'verified' : 'tampered',
    sealId: record.id,
    shortCode: record.shortCode,
    verifiedAt: now,
    signatureStatus: sigResult.status,
    signatureAlgorithm: sigResult.algorithm,
    keyId: sigResult.keyId,
    attestationText: matches
      ? sigResult.status === 'valid'
        ? `Artefact digest matches server-signed CapeWise seal — document intact. ${NON_ECTA_SECTION_13_DISCLAIMER}`
        : `Artefact digest matches legacy CapeWise ledger record — document intact. ${NON_ECTA_SECTION_13_DISCLAIMER}`
      : `Artefact digest does NOT match sealed record — document may have been altered. ${NON_ECTA_SECTION_13_DISCLAIMER}`,
    integrityClaim: matches
      ? `SHA-256 of PDF bytes (${artifactDigest.slice(0, 16)}…) matches sealed record digest`
      : `SHA-256 of submitted bytes (${artifactDigest.slice(0, 16)}…) does NOT match sealed record digest`,
    issuerAuthenticityClaim: buildIssuerAuthenticityClaim(sigResult, { artifactTampered: !matches }),
    sourceTruthClaim: matches
      ? 'Data sourced from CoCT DMS 2015 and GV2025 roll'
      : 'Cannot confirm source truth — artefact bytes have been modified post-seal',
    professionalApprovalClaim: matches
      ? 'Not a substitute for SACPLAN-registered professional advice'
      : 'Not applicable — artefact integrity failed, professional approval void',
  };
}

// ---------------------------------------------------------------------------
// Express Route Handlers
// ---------------------------------------------------------------------------

/**
 * Handles GET /api/reports/verify/:sealId
 * Supports optional ?artifactSha256=... query parameter for instantaneous byte verification.
 */
export async function handleReportVerification(
  req: Request,
  res: Response,
  deps: ReportVerificationDeps
): Promise<void> {
  try {
    const rawId = String(req.params.sealId || '').trim();
    if (!isValidSealIdentifier(rawId)) {
      res.status(400).json({
        status: 'unregistered',
        error: 'A valid SHA-256 digest (64 hex characters) or CW-XXXXXXXX shortcode is required',
        code: 'INVALID_SEAL_IDENTIFIER',
      });
      return;
    }

    const normalized = normalizeSealIdentifier(rawId);
    if (!normalized) {
      res.status(400).json({
        status: 'unregistered',
        error: 'Invalid seal identifier format',
        code: 'INVALID_SEAL_IDENTIFIER',
      });
      return;
    }

    const record = await deps.getSeal(normalized.value);
    if (!record) {
      res.status(404).json({
        status: 'unregistered',
        sealId: normalized.value,
        verifiedAt: new Date().toISOString(),
        attestationText: 'Digest or shortcode not registered in CapeWise cryptographic registry.',
        code: 'SEAL_NOT_FOUND',
        guidance: 'Check that the shortcode matches the document footer or request an authoritative export from the issuer.',
      });
      return;
    }

    const sigResult = verifyReportSealSignature(record);

    // Check if client provided artifactSha256 query parameter
    const queryArtifactSha = req.query.artifactSha256 ? String(req.query.artifactSha256).trim() : undefined;

    if (queryArtifactSha && /^[0-9a-fA-F]{64}$/.test(queryArtifactSha)) {
      const cleanSha = queryArtifactSha.toLowerCase();
      const verification = buildArtifactEvaluationVerification(record, cleanSha, sigResult);
      const sanitized = sanitizePublicVerification(record, verification, {
        artifactSha256: cleanSha,
        artifactMatches: verification.status === 'verified',
      });
      res.json(sanitized);
      return;
    }

    // Default metadata lookup without artifact bytes
    const isSigInvalid = sigResult.status === 'invalid';
    const verification: PublicVerificationResult = {
      status: isSigInvalid ? 'tampered' : 'verified',
      sealId: record.id,
      shortCode: record.shortCode,
      verifiedAt: new Date().toISOString(),
      signatureStatus: sigResult.status,
      signatureAlgorithm: sigResult.algorithm,
      keyId: sigResult.keyId,
      attestationText: isSigInvalid
        ? `Seal cryptographic signature verification failed — ledger entry may have been altered. ${NON_ECTA_SECTION_13_DISCLAIMER}`
        : sigResult.status === 'valid'
          ? `Server-signed seal registered in CapeWise Trust Ledger (${sigResult.algorithm}, key ${sigResult.keyId}). ${NON_ECTA_SECTION_13_DISCLAIMER}`
          : `Legacy unsigned entry registered in CapeWise Trust Ledger. ${NON_ECTA_SECTION_13_DISCLAIMER}`,
      integrityClaim: record.pdfBinarySha256
        ? `Sealed artefact digest on record: ${record.pdfBinarySha256.slice(0, 16)}… Submit document bytes for full verification.`
        : 'Metadata registered on CapeWise ledger (legacy format without PDF byte hash)',
      issuerAuthenticityClaim: buildIssuerAuthenticityClaim(sigResult),
      sourceTruthClaim: isSigInvalid
        ? 'Cannot confirm source truth — seal cryptographic signature failed'
        : 'Data sourced from City of Cape Town DMS 2015 and GV2025 roll',
      professionalApprovalClaim: isSigInvalid
        ? 'Not applicable — seal signature verification failed'
        : 'Not a substitute for SACPLAN-registered professional advice',
    };

    const sanitized = sanitizePublicVerification(record, verification);
    res.json(sanitized);
  } catch (err: any) {
    res.status(500).json({
      status: 'error',
      error: 'An internal error occurred during report seal verification',
      code: 'VERIFICATION_ERROR',
      detail: err?.message || String(err),
    });
  }
}

/**
 * Handles POST /api/reports/verify/:sealId/artifact
 * Accepts JSON { artifactSha256?: string; pdfBase64?: string } or raw binary body.
 */
export async function handleArtifactVerification(
  req: Request,
  res: Response,
  deps: ReportVerificationDeps
): Promise<void> {
  try {
    const rawId = String(req.params.sealId || '').trim();
    if (!isValidSealIdentifier(rawId)) {
      res.status(400).json({
        status: 'unregistered',
        error: 'A valid SHA-256 digest or CW-XXXXXXXX shortcode is required',
        code: 'INVALID_SEAL_IDENTIFIER',
      });
      return;
    }

    const normalized = normalizeSealIdentifier(rawId);
    if (!normalized) {
      res.status(400).json({
        status: 'unregistered',
        error: 'Invalid seal identifier format',
        code: 'INVALID_SEAL_IDENTIFIER',
      });
      return;
    }

    const record = await deps.getSeal(normalized.value);
    if (!record) {
      res.status(404).json({
        status: 'unregistered',
        sealId: normalized.value,
        verifiedAt: new Date().toISOString(),
        attestationText: 'Seal identifier not found in CapeWise cryptographic registry.',
        code: 'SEAL_NOT_FOUND',
      });
      return;
    }

    let artifactDigest: string | null = null;

    // Check for artifactSha256 in request body
    if (req.body?.artifactSha256 && typeof req.body.artifactSha256 === 'string') {
      const candidateSha = req.body.artifactSha256.trim().toLowerCase();
      if (/^[0-9a-f]{64}$/.test(candidateSha)) {
        artifactDigest = candidateSha;
      }
    }

    // Check for base64 encoded PDF in request body
    if (!artifactDigest && req.body?.pdfBase64 && typeof req.body.pdfBase64 === 'string') {
      try {
        const buffer = Buffer.from(req.body.pdfBase64, 'base64');
        artifactDigest = computeArtifactDigest(buffer);
      } catch {
        res.status(400).json({
          status: 'error',
          error: 'Failed to decode base64 PDF bytes',
          code: 'INVALID_PDF_BASE64',
        });
        return;
      }
    }

    // Check for binary buffer body
    if (!artifactDigest && Buffer.isBuffer(req.body) && req.body.length > 0) {
      artifactDigest = computeArtifactDigest(req.body);
    }

    if (!artifactDigest) {
      res.status(400).json({
        status: 'error',
        error: 'No valid artifact digest or PDF bytes provided for verification',
        code: 'MISSING_ARTIFACT_PAYLOAD',
      });
      return;
    }

    const sigResult = verifyReportSealSignature(record);
    const verification = buildArtifactEvaluationVerification(record, artifactDigest, sigResult);

    const sanitized = sanitizePublicVerification(record, verification, {
      artifactSha256: artifactDigest,
      artifactMatches: verification.status === 'verified',
    });

    res.json(sanitized);
  } catch (err: any) {
    res.status(500).json({
      status: 'error',
      error: 'An internal error occurred during artifact verification',
      code: 'VERIFICATION_ERROR',
      detail: err?.message || String(err),
    });
  }
}
