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
 *   - Zero-PII POPIA Sanitization: private tenantId, user uid, and owner name
 *     are strictly stripped before serialization.
 *   - Decoupled Claims: integrity, issuer authenticity, source truth, and SACPLAN
 *     advisory are presented separately, never conflated into a generic approval.
 * ============================================================
 */

import type { Request, Response } from 'express';
import { computeArtifactDigest } from './ReportSealEngine.ts';
import type { ReportSealStore } from './ReportSealStore.ts';
import type { ReportSealRecord, PublicVerificationResult } from './types.ts';
import {
  StatutoryCurrencyService,
  type RegulatoryCurrencyReport,
} from '../permitwise/StatutoryCurrencyService.ts';
import { getCurrentSchemeVersion } from '../permitwise/statutoryVersions.ts';

// ---------------------------------------------------------------------------
// Constants & Types
// ---------------------------------------------------------------------------

/**
 * Promulgation date of City of Cape Town Municipal Planning By-Law (MPBL) amendment.
 * Reports sealed prior to this date receive an ADR-0022 statutory scheme currency notice.
 */
export const STATUTORY_SCHEME_AMENDMENT_THRESHOLD = '2026-03-01T00:00:00.000Z';

export interface StatutoryCurrencyResult {
  schemeCurrent: boolean;
  statutoryEffectiveDate: string;
  advisoryNotice?: string;
  discountedReassessmentAvailable: boolean;
  discountedPriceZar: number;
  amendmentTitle?: string;
  amendmentDate?: string;
  summaryOfChanges?: string;
  affectedFields?: string[];
  supersededBySealId?: string;
  currentSchemeVersion?: string;
  assessedSchemeVersion?: string;
}

export interface DecoupledClaims {
  integrityClaim: string;
  issuerAuthenticityClaim: string;
  sourceTruthClaim: string;
  professionalApprovalClaim: string;
}

export interface SanitizedPublicVerification {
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
  profileType: 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';
  artifactVerified?: boolean;
  supersedesSealId?: string;
  supersededBySealId?: string;
  claims: DecoupledClaims;
  statutoryCurrency: StatutoryCurrencyResult;
}

export interface ReportVerificationDeps {
  getSeal: (sealIdOrShortCode: string) => Promise<ReportSealRecord | null>;
  getSupersedingSeal?: (originalSealId: string) => Promise<ReportSealRecord | null>;
  sealStore?: ReportSealStore;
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

export interface EvaluateStatutoryCurrencyOptions {
  zoningCode?: string;
  assessedSchemeVersion?: string;
  supersededBySealId?: string;
  currencyReport?: RegulatoryCurrencyReport;
}

/**
 * Evaluates whether the report's generation date or zoning scheme version precedes
 * the latest municipal by-law scheme amendments.
 */
export function evaluateStatutoryCurrency(
  generatedAtIso?: string,
  options?: EvaluateStatutoryCurrencyOptions
): StatutoryCurrencyResult {
  const effectiveDate = STATUTORY_SCHEME_AMENDMENT_THRESHOLD;
  const currentVersion = getCurrentSchemeVersion();
  const report = options?.currencyReport;
  const supersededBySealId = report?.supersededBySealId || options?.supersededBySealId;
  const normZone = (options?.zoningCode || report?.zoningCode || 'SR1').trim().toUpperCase();

  const defaultSummary =
    currentVersion.summaryOfChanges[normZone] ||
    currentVersion.summaryOfChanges['ALL'] ||
    'City of Cape Town Municipal Planning By-Law amended since report generation. Cryptographic byte integrity intact; verify current statutory provisions against latest scheme.';

  if (supersededBySealId) {
    return {
      schemeCurrent: false,
      statutoryEffectiveDate: report?.amendmentDate || currentVersion.effectiveFrom || effectiveDate,
      advisoryNotice: `This dossier has been superseded by newer verified seal ${supersededBySealId}.`,
      discountedReassessmentAvailable: false,
      discountedPriceZar: 99,
      amendmentTitle: report?.amendmentTitle || currentVersion.byLawName,
      amendmentDate: report?.amendmentDate || currentVersion.effectiveFrom,
      summaryOfChanges: report?.summaryOfChanges || defaultSummary,
      affectedFields: report?.affectedFields,
      supersededBySealId,
      currentSchemeVersion: report?.currentSchemeVersion || currentVersion.versionId,
      assessedSchemeVersion: report?.assessedSchemeVersion || options?.assessedSchemeVersion,
    };
  }

  if (report && !report.isCurrent) {
    return {
      schemeCurrent: false,
      statutoryEffectiveDate: report.amendmentDate || effectiveDate,
      advisoryNotice:
        report.summaryOfChanges ||
        'City of Cape Town Municipal Planning By-Law amended since report generation. Cryptographic byte integrity intact; verify current statutory provisions against latest scheme.',
      discountedReassessmentAvailable: true,
      discountedPriceZar: report.discountedPriceZar || 99,
      amendmentTitle: report.amendmentTitle || currentVersion.byLawName,
      amendmentDate: report.amendmentDate || currentVersion.effectiveFrom,
      summaryOfChanges: report.summaryOfChanges || defaultSummary,
      affectedFields: report.affectedFields,
      currentSchemeVersion: report.currentSchemeVersion,
      assessedSchemeVersion: report.assessedSchemeVersion,
    };
  }

  // If the seal was explicitly stamped with the current statutory scheme version, trust the currency report
  const hasExplicitCurrentScheme =
    Boolean(options?.assessedSchemeVersion) &&
    options?.assessedSchemeVersion?.toUpperCase() === currentVersion.versionId.toUpperCase() &&
    (!report || report.isCurrent);

  if (hasExplicitCurrentScheme) {
    return {
      schemeCurrent: true,
      statutoryEffectiveDate: effectiveDate,
      discountedReassessmentAvailable: false,
      discountedPriceZar: 99,
      currentSchemeVersion: report?.currentSchemeVersion || currentVersion.versionId,
      assessedSchemeVersion: report?.assessedSchemeVersion || options?.assessedSchemeVersion,
    };
  }

  if (!generatedAtIso) {
    return {
      schemeCurrent: false,
      statutoryEffectiveDate: effectiveDate,
      advisoryNotice: 'Report generation date missing; verify current zoning and by-law status.',
      discountedReassessmentAvailable: true,
      discountedPriceZar: 99,
      amendmentTitle: currentVersion.byLawName,
      amendmentDate: currentVersion.effectiveFrom,
      summaryOfChanges: defaultSummary,
      currentSchemeVersion: currentVersion.versionId,
    };
  }

  const generatedTime = new Date(generatedAtIso).getTime();
  const amendmentTime = new Date(effectiveDate).getTime();

  if (isNaN(generatedTime) || generatedTime < amendmentTime) {
    return {
      schemeCurrent: false,
      statutoryEffectiveDate: effectiveDate,
      advisoryNotice: 'City of Cape Town Municipal Planning By-Law amended since report generation. Cryptographic byte integrity intact; verify current statutory provisions against latest scheme.',
      discountedReassessmentAvailable: true,
      discountedPriceZar: 99,
      amendmentTitle: currentVersion.byLawName,
      amendmentDate: currentVersion.effectiveFrom,
      summaryOfChanges: defaultSummary,
      affectedFields: report?.affectedFields,
      currentSchemeVersion: currentVersion.versionId,
      assessedSchemeVersion: report?.assessedSchemeVersion || options?.assessedSchemeVersion,
    };
  }

  return {
    schemeCurrent: true,
    statutoryEffectiveDate: effectiveDate,
    discountedReassessmentAvailable: false,
    discountedPriceZar: 99,
    currentSchemeVersion: report?.currentSchemeVersion || currentVersion.versionId,
    assessedSchemeVersion: report?.assessedSchemeVersion || options?.assessedSchemeVersion,
  };
}

/**
 * Strips all internal tenant IDs, user UIDs, and PII owner names while preserving
 * public factual and verification fields (POPIA §5/§6 & Pattern 2 compliance).
 */
export function sanitizePublicVerification(
  record: ReportSealRecord,
  verification: PublicVerificationResult,
  options?: {
    artifactSha256?: string;
    artifactMatches?: boolean;
    currencyReport?: RegulatoryCurrencyReport;
    supersededBySealId?: string;
  }
): SanitizedPublicVerification {
  const supersededBySealId =
    options?.currencyReport?.supersededBySealId ||
    options?.supersededBySealId ||
    record.supersededBySealId;

  const statutoryCurrency = evaluateStatutoryCurrency(record.generatedAt, {
    zoningCode: record.zoningCode,
    assessedSchemeVersion: record.statutorySchemeVersion,
    supersededBySealId,
    currencyReport: options?.currencyReport,
  });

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

  // Determine artifact verification status if artifact digest was evaluated
  let artifactVerified: boolean | undefined = undefined;
  if (options?.artifactSha256) {
    const cleanArtifactSha = options.artifactSha256.toLowerCase().trim();
    artifactVerified = Boolean(
      record.pdfBinarySha256 &&
      record.pdfBinarySha256.toLowerCase() === cleanArtifactSha
    );
  } else if (verification.status === 'tampered') {
    artifactVerified = false;
  }
  // Metadata-only lookups never claim byte verification: artifactVerified
  // stays undefined unless bytes were actually compared against pdfBinarySha256.

  const claims: DecoupledClaims = {
    integrityClaim: verification.integrityClaim || (record.pdfBinarySha256
      ? `SHA-256 of artefact digest (${record.pdfBinarySha256.slice(0, 16)}…) registered in CapeWise trust ledger`
      : 'Metadata only: artifact bytes not registered'),
    issuerAuthenticityClaim: verification.issuerAuthenticityClaim || 'Seal issued by CapeWise ReportSealEngine (PBI-042)',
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
    attestationText: verification.attestationText || 'Cryptographically verified against the CapeWise immutable trust ledger',
    profileType,
    artifactVerified,
    ...(record.supersedesSealId ? { supersedesSealId: record.supersedesSealId } : {}),
    ...(statutoryCurrency.supersededBySealId ? { supersededBySealId: statutoryCurrency.supersededBySealId } : {}),
    claims,
    statutoryCurrency,
  };
}

async function resolveRecordCurrencyReport(
  record: ReportSealRecord,
  deps: ReportVerificationDeps
): Promise<RegulatoryCurrencyReport | undefined> {
  try {
    const adapterStore =
      deps.sealStore ??
      ({
        getSealByIdOrShortCode: async (id: string) =>
          id === record.id || id === record.shortCode ? record : deps.getSeal(id),
        getSupersedingSeal: async (originalSealId: string) =>
          deps.getSupersedingSeal ? deps.getSupersedingSeal(originalSealId) : null,
      } as unknown as ReportSealStore);

    return await StatutoryCurrencyService.evaluateCurrency(
      {
        sg26: record.parcelId || 'UNKNOWN',
        zoningCode: record.zoningCode,
        sealedAt: record.generatedAt,
        sealId: record.id,
        assessedSchemeVersion: record.statutorySchemeVersion,
      },
      adapterStore
    );
  } catch {
    return undefined;
  }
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

    // Check if client provided artifactSha256 query parameter
    const queryArtifactSha = req.query.artifactSha256 ? String(req.query.artifactSha256).trim() : undefined;
    let verification: PublicVerificationResult;

    if (queryArtifactSha && queryArtifactSha.length === 64) {
      // Evaluate artifact SHA query directly
      const cleanSha = queryArtifactSha.toLowerCase();
      const matches = Boolean(record.pdfBinarySha256 && record.pdfBinarySha256.toLowerCase() === cleanSha);
      verification = {
        status: matches ? 'verified' : 'tampered',
        sealId: record.id,
        shortCode: record.shortCode,
        verifiedAt: new Date().toISOString(),
        attestationText: matches
          ? 'Artefact digest matches sealed record — document intact'
          : 'Artefact digest does NOT match sealed record — document may have been altered',
        integrityClaim: matches
          ? `SHA-256 of PDF bytes (${cleanSha.slice(0, 16)}…) matches sealed record digest`
          : `SHA-256 of queried bytes (${cleanSha.slice(0, 16)}…) does NOT match sealed record digest`,
        issuerAuthenticityClaim: 'Seal issued by CapeWise ReportSealEngine (PBI-042)',
        sourceTruthClaim: matches
          ? 'Data sourced from CoCT DMS 2015 and GV2025 roll'
          : 'Cannot confirm source truth — artefact bytes have been modified post-seal',
        professionalApprovalClaim: matches
          ? 'Not a substitute for SACPLAN-registered professional advice'
          : 'Not applicable — artefact integrity failed, professional approval void',
      };

      const currencyReport = await resolveRecordCurrencyReport(record, deps);
      const sanitized = sanitizePublicVerification(record, verification, {
        artifactSha256: cleanSha,
        artifactMatches: matches,
        currencyReport,
      });
      res.json(sanitized);
      return;
    }

    // Default metadata lookup without artifact bytes
    verification = {
      status: 'verified',
      sealId: record.id,
      shortCode: record.shortCode,
      verifiedAt: new Date().toISOString(),
      attestationText: 'Cryptographically registered and verified in CapeWise Trust Ledger',
      integrityClaim: record.pdfBinarySha256
        ? `Sealed artefact digest on record: ${record.pdfBinarySha256.slice(0, 16)}… Submit document bytes for full verification.`
        : 'Metadata registered on CapeWise ledger (pre-PBI-042 format)',
      issuerAuthenticityClaim: 'Seal issued by CapeWise ReportSealEngine',
      sourceTruthClaim: 'Data sourced from City of Cape Town DMS 2015 and GV2025 roll',
      professionalApprovalClaim: 'Not a substitute for SACPLAN-registered professional advice',
    };

    const currencyReport = await resolveRecordCurrencyReport(record, deps);
    const sanitized = sanitizePublicVerification(record, verification, { currencyReport });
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

    const matches = Boolean(record.pdfBinarySha256 && record.pdfBinarySha256.toLowerCase() === artifactDigest);

    const verification: PublicVerificationResult = {
      status: matches ? 'verified' : 'tampered',
      sealId: record.id,
      shortCode: record.shortCode,
      verifiedAt: new Date().toISOString(),
      attestationText: matches
        ? 'Artefact digest matches sealed record — document intact'
        : 'Artefact digest does NOT match sealed record — document may have been altered',
      integrityClaim: matches
        ? `SHA-256 of PDF bytes (${artifactDigest.slice(0, 16)}…) matches sealed record digest`
        : `SHA-256 of submitted bytes (${artifactDigest.slice(0, 16)}…) does NOT match sealed record digest`,
      issuerAuthenticityClaim: 'Seal issued by CapeWise ReportSealEngine (PBI-042)',
      sourceTruthClaim: matches
        ? 'Data sourced from CoCT DMS 2015 and GV2025 roll'
        : 'Cannot confirm source truth — artefact bytes have been modified post-seal',
      professionalApprovalClaim: matches
        ? 'Not a substitute for SACPLAN-registered professional advice'
        : 'Not applicable — artefact integrity failed, professional approval void',
    };

    const currencyReport = await resolveRecordCurrencyReport(record, deps);
    const sanitized = sanitizePublicVerification(record, verification, {
      artifactSha256: artifactDigest,
      artifactMatches: matches,
      currencyReport,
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
