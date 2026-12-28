/**
 * ============================================================
 * FILE: src/utils/verifyReportState.ts
 * PURPOSE:
 *   Browser-safe verification state machine, seal identifier validation,
 *   defensive HTTP response parsing, and display formatters for the
 *   public /verify report verification portal.
 *
 * RESPONSIBILITIES:
 *   - Define typed lookup and artifact verification states
 *   - Validate seal shortcodes (CW-XXXXXXXX / XXXXXXXX) and 64-char hex SHA-256 digests client-side
 *   - Encode route path segments safely with encodeURIComponent
 *   - Parse HTTP JSON payloads defensively (handling HTML 502/504 proxy responses)
 *   - Classify lookup and artifact POST outcomes strictly by HTTP status and payload status
 *   - Format municipal valuation safely (N/A when absent, R <amount> when numeric including 0)
 *
 * ARCHITECTURE ROLE:
 *   Pure browser-only utility consumed by src/pages/VerifyReportPage.tsx.
 *   Never imports Node or Express modules so the client bundle remains isolated.
 *
 * KEY ELEMENTS:
 *   - LookupStatus, ArtifactCheckStatus, VerificationAlertState
 *   - isValidClientSealIdentifier, buildVerifyPath, safeParseJsonResponse
 *   - classifyLookupResponse, classifyArtifactResponse, formatMunicipalValuation
 *
 * DEPENDENCIES:
 *   - Type-only import of SanitizedPublicVerification from ReportVerificationService
 *
 * DATA FLOW:
 *   Input:  Raw user seal queries, Fetch Response objects, numeric valuation fields
 *   Output: Typed state transitions, user-safe alert descriptors, formatted strings
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created typed verification state machine with inline validation,
 *     strict artifact response classification, and retry metadata.
 * ============================================================
 */

import type { SanitizedPublicVerification } from '@/services/reports/ReportVerificationService';

export type LookupStatus =
  | 'idle'
  | 'loading'
  | 'verified'
  | 'not_found'
  | 'invalid_input'
  | 'rate_limited'
  | 'service_unavailable';

export type ArtifactCheckStatus =
  | 'idle'
  | 'computing'
  | 'match'
  | 'tampered'
  | 'service_unavailable'
  | 'invalid_file';

export type VerificationAlertVariant = 'error' | 'warning';

export type VerificationAlertCode =
  | 'not_found'
  | 'invalid_input'
  | 'rate_limited'
  | 'service_unavailable'
  | 'invalid_file';

export interface VerificationAlertState {
  source: 'lookup' | 'artifact';
  status: VerificationAlertCode;
  variant: VerificationAlertVariant;
  title: string;
  message: string;
  guidance: string;
  retryable: boolean;
}

export interface ParsedJsonResponse {
  ok: boolean;
  data: Record<string, unknown> | null;
}

export interface LookupClassificationResult {
  lookupStatus: LookupStatus;
  verification: SanitizedPublicVerification | null;
  alert: VerificationAlertState | null;
}

export interface ArtifactClassificationResult {
  artifactStatus: ArtifactCheckStatus;
  updatedVerification: SanitizedPublicVerification | null;
  alert: VerificationAlertState | null;
}

const VALID_VERIFICATION_STATUSES = new Set(['verified', 'tampered', 'unregistered']);

/**
 * Browser-safe seal identifier validator matching ReportVerificationService.isValidSealIdentifier:
 * - 64-character hexadecimal SHA-256 digest
 * - 8-character alphanumeric shortcode with optional 'CW-' prefix
 */
export function isValidClientSealIdentifier(query: string): boolean {
  if (!query || typeof query !== 'string') return false;
  const clean = query.trim();
  if (clean.length < 6) return false;

  if (/^[0-9a-fA-F]{64}$/.test(clean)) {
    return true;
  }

  if (/^CW-[0-9a-zA-Z]{8}$/i.test(clean)) {
    return true;
  }

  if (/^[0-9a-zA-Z]{8}$/.test(clean)) {
    return true;
  }

  return false;
}

/**
 * Builds an encoded /verify/:sealId route path so special characters cannot break routing.
 */
export function buildVerifyPath(identifier: string): string {
  return `/verify/${encodeURIComponent(identifier.trim())}`;
}

/**
 * Formats an optional municipal valuation amount.
 * Returns 'N/A' when null, undefined, or non-finite; formats valid numbers (including 0) as 'R <amount>'.
 */
export function formatMunicipalValuation(valuationZar?: number | null): string {
  if (valuationZar === null || valuationZar === undefined || !Number.isFinite(valuationZar)) {
    return 'N/A';
  }
  return `R ${valuationZar.toLocaleString()}`;
}

/**
 * Defensively parses a JSON HTTP response so non-JSON proxy bodies (e.g. HTML 502/504 pages)
 * do not throw uncaught SyntaxErrors.
 */
export async function safeParseJsonResponse(res: Response): Promise<ParsedJsonResponse> {
  try {
    const data = await res.json();
    if (data && typeof data === 'object') {
      return { ok: true, data: data as Record<string, unknown> };
    }
    return { ok: false, data: null };
  } catch {
    return { ok: false, data: null };
  }
}

export function createInvalidInputAlert(customMessage?: string): VerificationAlertState {
  return {
    source: 'lookup',
    status: 'invalid_input',
    variant: 'error',
    title: 'Invalid Seal Identifier',
    message:
      customMessage ||
      'Enter an 8-character shortcode (e.g. CW-A1B2C3D4) or a 64-character SHA-256 digest.',
    guidance:
      'Expected format: CW-XXXXXXXX (8 alphanumeric characters) or a 64-character hexadecimal SHA-256 hash printed in your PDF footer.',
    retryable: false,
  };
}

export function createLookupNetworkErrorAlert(): VerificationAlertState {
  return {
    source: 'lookup',
    status: 'service_unavailable',
    variant: 'warning',
    title: 'Verification Service Temporarily Unavailable',
    message: 'We could not reach the CapeWise verification service.',
    guidance: 'Check your connection and select Retry to look up this seal again.',
    retryable: true,
  };
}

export function createArtifactNetworkErrorAlert(): VerificationAlertState {
  return {
    source: 'artifact',
    status: 'service_unavailable',
    variant: 'warning',
    title: 'PDF Verification Temporarily Unavailable',
    message:
      'We could not reach the verification service to compare your PDF digest. Your loaded certificate remains intact.',
    guidance: 'Check your connection and select Retry to compare your PDF again.',
    retryable: true,
  };
}

export function createInvalidFileAlert(): VerificationAlertState {
  return {
    source: 'artifact',
    status: 'invalid_file',
    variant: 'error',
    title: 'Unsupported File Type',
    message: 'Please upload a valid PDF dossier document.',
    guidance: 'Only PDF (.pdf) files can be hashed and verified against a CapeWise seal.',
    retryable: false,
  };
}

export function createDigestErrorAlert(detail?: string): VerificationAlertState {
  return {
    source: 'artifact',
    status: 'invalid_file',
    variant: 'error',
    title: 'Could Not Compute PDF Fingerprint',
    message: detail
      ? `Unable to compute the SHA-256 fingerprint for this file: ${detail}`
      : 'Unable to compute the SHA-256 fingerprint for this file in your browser.',
    guidance: 'Try selecting the PDF file again or using a browser with WebCrypto support.',
    retryable: false,
  };
}

function getStringField(data: Record<string, unknown> | null, key: string): string | null {
  if (!data) return null;
  const val = data[key];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
}

/**
 * Classifies GET /api/reports/verify/:sealId responses into typed LookupStatus transitions.
 */
export function classifyLookupResponse(
  res: Pick<Response, 'ok' | 'status'>,
  parsed: ParsedJsonResponse
): LookupClassificationResult {
  if (!parsed.ok || !parsed.data) {
    return {
      lookupStatus: 'service_unavailable',
      verification: null,
      alert: {
        source: 'lookup',
        status: 'service_unavailable',
        variant: 'warning',
        title: 'Verification Service Temporarily Unavailable',
        message: 'The verification service returned an unexpected response.',
        guidance: 'Please wait a moment and select Retry to check this seal again.',
        retryable: true,
      },
    };
  }

  const data = parsed.data;
  const code = getStringField(data, 'code');

  if (res.status === 429 || code === 'RATE_LIMITED') {
    return {
      lookupStatus: 'rate_limited',
      verification: null,
      alert: {
        source: 'lookup',
        status: 'rate_limited',
        variant: 'warning',
        title: 'Verification Rate Limit Reached',
        message:
          getStringField(data, 'error') ||
          'Too many verification requests were sent in a short period.',
        guidance: 'Please wait a moment and select Retry to check this seal again.',
        retryable: true,
      },
    };
  }

  if (res.status === 404) {
    return {
      lookupStatus: 'not_found',
      verification: null,
      alert: {
        source: 'lookup',
        status: 'not_found',
        variant: 'error',
        title: 'Seal Not Registered',
        message:
          getStringField(data, 'attestationText') ||
          'Digest or shortcode not registered in CapeWise cryptographic registry.',
        guidance:
          'Please double-check the 8-character code printed in your PDF footer or scan the QR code again.',
        retryable: false,
      },
    };
  }

  if (res.status === 400) {
    return {
      lookupStatus: 'invalid_input',
      verification: null,
      alert: createInvalidInputAlert(getStringField(data, 'error') || undefined),
    };
  }

  if (res.status === 200 && res.ok) {
    const payloadStatus = getStringField(data, 'status');
    if (payloadStatus && VALID_VERIFICATION_STATUSES.has(payloadStatus)) {
      return {
        lookupStatus: 'verified',
        verification: data as unknown as SanitizedPublicVerification,
        alert: null,
      };
    }
  }

  return {
    lookupStatus: 'service_unavailable',
    verification: null,
    alert: {
      source: 'lookup',
      status: 'service_unavailable',
      variant: 'warning',
      title: 'Verification Service Temporarily Unavailable',
      message:
        getStringField(data, 'error') ||
        'We could not complete the verification lookup right now.',
      guidance: 'Please wait a moment and select Retry to try again.',
      retryable: true,
    },
  };
}

/**
 * Classifies POST /api/reports/verify/:sealId/artifact responses strictly by HTTP status
 * and payload status so transient errors never render Byte Mismatch or overwrite loaded records.
 */
export function classifyArtifactResponse(
  res: Pick<Response, 'ok' | 'status'>,
  parsed: ParsedJsonResponse
): ArtifactClassificationResult {
  if (!parsed.ok || !parsed.data) {
    return {
      artifactStatus: 'service_unavailable',
      updatedVerification: null,
      alert: {
        source: 'artifact',
        status: 'service_unavailable',
        variant: 'warning',
        title: 'PDF Verification Temporarily Unavailable',
        message:
          'The verification service returned an unexpected response while checking your PDF. Your loaded certificate remains intact.',
        guidance: 'Please wait a moment and select Retry to compare your PDF again.',
        retryable: true,
      },
    };
  }

  const data = parsed.data;
  const code = getStringField(data, 'code');
  const payloadStatus = getStringField(data, 'status');

  if (res.status === 200 && res.ok && payloadStatus === 'verified') {
    return {
      artifactStatus: 'match',
      updatedVerification: data as unknown as SanitizedPublicVerification,
      alert: null,
    };
  }

  if (res.status === 200 && res.ok && payloadStatus === 'tampered') {
    return {
      artifactStatus: 'tampered',
      updatedVerification: data as unknown as SanitizedPublicVerification,
      alert: null,
    };
  }

  if (res.status === 429 || code === 'RATE_LIMITED') {
    return {
      artifactStatus: 'service_unavailable',
      updatedVerification: null,
      alert: {
        source: 'artifact',
        status: 'rate_limited',
        variant: 'warning',
        title: 'Verification Rate Limit Reached',
        message:
          getStringField(data, 'error') ||
          'Too many verification requests were sent in a short period. Your loaded certificate remains intact.',
        guidance: 'Please wait a moment and select Retry to compare your PDF again.',
        retryable: true,
      },
    };
  }

  if (res.status === 404) {
    return {
      artifactStatus: 'idle',
      updatedVerification: null,
      alert: {
        source: 'artifact',
        status: 'not_found',
        variant: 'error',
        title: 'Seal Not Registered',
        message:
          getStringField(data, 'attestationText') ||
          'Seal identifier not found in CapeWise cryptographic registry.',
        guidance:
          'Verify that the shortcode in your search box matches the code printed in your PDF footer.',
        retryable: false,
      },
    };
  }

  if (res.status === 400) {
    return {
      artifactStatus: 'invalid_file',
      updatedVerification: null,
      alert: {
        source: 'artifact',
        status: 'invalid_input',
        variant: 'error',
        title: 'Invalid Verification Request',
        message:
          getStringField(data, 'error') ||
          'The verification request could not be processed with the submitted seal or file digest.',
        guidance:
          'Check the seal identifier format and try selecting your PDF document again.',
        retryable: false,
      },
    };
  }

  return {
    artifactStatus: 'service_unavailable',
    updatedVerification: null,
    alert: {
      source: 'artifact',
      status: 'service_unavailable',
      variant: 'warning',
      title: 'PDF Verification Temporarily Unavailable',
      message:
        getStringField(data, 'error') ||
        'We could not complete the PDF byte comparison right now. Your loaded certificate remains intact.',
      guidance: 'Please wait a moment and select Retry to compare your PDF again.',
      retryable: true,
    },
  };
}
