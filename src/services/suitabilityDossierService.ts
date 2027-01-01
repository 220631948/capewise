/**
 * ============================================================
 * FILE: src/services/suitabilityDossierService.ts
 * PURPOSE:
 *   Client-side coordinating service for the CapeWise Spatial Multi-Criteria
 *   Suitability Studio and Cryptographic Due Diligence Dossier Center.
 *   Provides resilient API interfacing for server geoprocessing, MCDA scoring,
 *   tamper-proof SHA-256 PDF dossier generation, and cryptographic verification.
 *
 * RESPONSIBILITIES:
 *   - Dispatch parcel parameters and customized criteria weights for server-side MCDA scoring
 *   - Request cryptographic due diligence dossier generation and handle binary PDF payloads
 *   - Provide deterministic fallback evaluations via HousingSuitabilityService if offline
 *   - Trigger client-side browser downloads for certified dossier PDFs
 *   - Verify SHA-256 digests against the server-side audit ledger
 *
 * ARCHITECTURE ROLE:
 *   Service boundary connecting the Map Studio UI (SpatialSuitabilityStudioDrawer)
 *   and property workspaces with Express backend geoprocessing endpoints.
 *
 * KEY ELEMENTS:
 *   - SuitabilityDossierService class
 *   - evaluateSuitability(): calls /api/planning/suitability/evaluate
 *   - generateCryptographicDossier(): calls /api/planning/dossier/generate
 *   - verifyDossierHash(): calls /api/planning/dossier/verify/:sha256
 *   - downloadDossierPdf(): converts base64 to Blob and triggers browser download
 *
 * DEPENDENCIES:
 *   - @/types/dossier (DossierMetadata, CryptographicVerificationCertificate, ...)
 *   - @/types/planning (HousingSuitabilityScore, HousingSuitabilityWeights)
 *   - @/services/planning/HousingSuitabilityService (fallback evaluation)
 *
 * DATA FLOW:
 *   Input:
 *     DossierEvaluationPayload (erfNumber, suburb, extentM2, zoningCode, valuation, coordinates, weights)
 *   Output:
 *     HousingSuitabilityScore, CryptographicVerificationCertificate, PDF download triggers
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added optional AbortSignal forwarding and immediate abort rethrow to
 *     evaluateSuitability (preventing silent local fallbacks on canceled edits), and
 *     added structured DossierGenerationError JSON parsing (status, code, error,
 *     upgradeUrl) to generateCryptographicDossier so callers never receive raw JSON.
 *   - 2026-12-31: Removed silent synthetic parcel defaults (Erf 1042, GB1, 750 m2, R3.5M).
 *     Enforced shared fail-closed parcel validation on both 400 responses and offline
 *     local evaluation, propagating per-field provenance metadata.
 *   - Initialized 2026-09-04 for CapeWise Suitability Studio & Cryptographic Dossier wave.
 *   - Resilient offline fallback preserves client continuity while transparently noting provenance.
 *   - Coordinates guarded against Null-Island [0,0] failure.
 *
 * AI AGENT NOTES:
 *   - Coordinate arrays must remain [lng, lat] EPSG:4326
 *   - PDF downloads use standard HTML5 Blob anchor download pattern
 * ============================================================
 */

import type { 
  DossierEvaluationPayload, 
  DossierGenerationResponse, 
  CryptographicVerificationCertificate,
  DossierMetadata 
} from '@/types/dossier';
import type { HousingSuitabilityScore, HousingSuitabilityWeights } from '@/types/planning';
import { HousingSuitabilityService, DEFAULT_HOUSING_WEIGHTS } from '@/services/planning/HousingSuitabilityService';
import {
  ParcelValidationError,
  validateParcelSuitabilityInput,
  type ParcelValidationErrorCode,
  type RequiredParcelField,
} from '@/services/planning/parcelInputValidation';
import { ErfRecord } from '@/types/spatial';
import { downloadBlob } from '@/utils/blobDownload';

export type DossierEntitlementErrorCode =
  | 'QUOTA_EXHAUSTED'
  | 'SUBSCRIPTION_INACTIVE'
  | 'SUBSCRIPTION_REQUIRED';

export interface EvaluateSuitabilityOptions {
  signal?: AbortSignal;
}

export interface DossierGenerationErrorMetadata {
  status: number;
  code?: string;
  upgradeUrl?: string;
  planId?: string;
  exportsUsed?: number;
  exportQuota?: number;
  subscriptionStatus?: string;
}

export class DossierGenerationError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly upgradeUrl?: string;
  public readonly planId?: string;
  public readonly exportsUsed?: number;
  public readonly exportQuota?: number;
  public readonly subscriptionStatus?: string;

  constructor(message: string, metadata: DossierGenerationErrorMetadata) {
    super(message);
    this.name = 'DossierGenerationError';
    this.status = metadata.status;
    this.code = metadata.code;
    this.upgradeUrl = metadata.upgradeUrl;
    this.planId = metadata.planId;
    this.exportsUsed = metadata.exportsUsed;
    this.exportQuota = metadata.exportQuota;
    this.subscriptionStatus = metadata.subscriptionStatus;
  }
}

export function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof Error && err.name === 'AbortError') return true;
  return false;
}

function createAbortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error) {
    return signal.reason;
  }
  return new DOMException('The suitability evaluation was aborted.', 'AbortError');
}

export class SuitabilityDossierService {
  private static readonly API_BASE = '/api/planning';

  /**
   * Evaluates parcel suitability via server geoprocessing with local fallback.
   * Never substitutes synthetic parcel defaults when required attributes are absent.
   * Immediately rethrows abort errors without falling back to the local engine.
   */
  public static async evaluateSuitability(
    payload: DossierEvaluationPayload,
    options?: EvaluateSuitabilityOptions
  ): Promise<{ score: HousingSuitabilityScore; metadata: Partial<DossierMetadata> }> {
    const signal = options?.signal;
    if (signal?.aborted) {
      throw createAbortError(signal);
    }

    const localValidation = validateParcelSuitabilityInput(payload);
    if (localValidation.ok === false) {
      throw new ParcelValidationError(
        localValidation.code,
        localValidation.error,
        localValidation.missingFields
      );
    }

    try {
      const response = await fetch(`${this.API_BASE}/suitability/evaluate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        ...(signal ? { signal } : {}),
      });

      if (response.ok) {
        const data = await response.json();
        if (data.success && data.score) {
          return { score: data.score, metadata: data.metadata || {} };
        }
      } else if (response.status === 400) {
        let errBody: { code?: string; error?: string; missingFields?: RequiredParcelField[] } = {};
        try {
          errBody = await response.json();
        } catch {
          // ignore malformed error JSON
        }
        const code: ParcelValidationErrorCode =
          errBody.code === 'NULL_ISLAND' || errBody.code === 'INVALID_PROVENANCE'
            ? errBody.code
            : 'MISSING_PARCEL_ATTRIBUTES';
        throw new ParcelValidationError(
          code,
          errBody.error || 'Required parcel attributes are missing or invalid.',
          Array.isArray(errBody.missingFields) ? errBody.missingFields : []
        );
      }
    } catch (err) {
      if (err instanceof ParcelValidationError) {
        throw err;
      }
      if (isAbortError(err, signal)) {
        throw err;
      }
      console.warn('[SuitabilityDossierService] Server evaluation failed, using deterministic local engine:', err);
    }

    if (signal?.aborted) {
      throw createAbortError(signal);
    }

    const validated = localValidation.value;
    const verifiedRecord: ErfRecord = {
      id: validated.parcelId,
      erfNumber: validated.erfNumber,
      suburb: validated.suburb,
      allotmentArea: validated.suburb,
      address: `${validated.erfNumber} ${validated.suburb}`,
      areaSqm: validated.extentM2,
      zoning: validated.zoningCode,
      zoningCategory: validated.zoningCode,
      lastValuation: validated.valuationZar,
      properties: {
        currentValuationZar: validated.valuationZar,
      },
      center: {
        lng: validated.coordinates[0],
        lat: validated.coordinates[1],
      },
    };

    const mergedWeights: HousingSuitabilityWeights = {
      ...DEFAULT_HOUSING_WEIGHTS,
      ...(payload.weights || {}),
    };

    const localScore = HousingSuitabilityService.evaluateParcelSuitability(
      verifiedRecord,
      mergedWeights
    );

    return {
      score: localScore,
      metadata: {
        parcelId: validated.parcelId,
        erfNumber: validated.erfNumber,
        suburb: validated.suburb,
        extentM2: validated.extentM2,
        zoningCode: validated.zoningCode,
        valuationZar: validated.valuationZar,
        coordinates: validated.coordinates,
        provenance: validated.provenance,
        hasUserOverrides: validated.hasUserOverrides,
        overriddenFields: validated.overriddenFields,
        suitabilityScore: localScore.compositeScore,
        suitabilityTier: localScore.tier,
      },
    };
  }

  /**
   * Requests cryptographic dossier generation and signed verification certificate.
   * Parses structured JSON error responses before falling back to plain text.
   */
  public static async generateCryptographicDossier(
    payload: DossierEvaluationPayload
  ): Promise<DossierGenerationResponse> {
    const response = await fetch(`${this.API_BASE}/dossier/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      let parsedBody: Record<string, unknown> | null = null;
      let fallbackText = '';

      try {
        if (typeof response.text === 'function') {
          const rawText = await response.text();
          const trimmed = rawText.trim();
          if (trimmed) {
            try {
              const maybeJson = JSON.parse(trimmed);
              if (maybeJson && typeof maybeJson === 'object' && !Array.isArray(maybeJson)) {
                parsedBody = maybeJson as Record<string, unknown>;
              } else {
                fallbackText = trimmed;
              }
            } catch {
              fallbackText = trimmed;
            }
          }
        } else if (typeof response.json === 'function') {
          const maybeJson = await response.json();
          if (maybeJson && typeof maybeJson === 'object' && !Array.isArray(maybeJson)) {
            parsedBody = maybeJson as Record<string, unknown>;
          }
        }
      } catch {
        // ignore body read failures
      }

      const serverCode =
        typeof parsedBody?.code === 'string' && parsedBody.code.trim().length > 0
          ? parsedBody.code.trim()
          : null;
      const serverError =
        typeof parsedBody?.error === 'string' && parsedBody.error.trim().length > 0
          ? parsedBody.error.trim()
          : typeof parsedBody?.message === 'string' && parsedBody.message.trim().length > 0
            ? parsedBody.message.trim()
            : null;
      const upgradeUrl =
        typeof parsedBody?.upgradeUrl === 'string' && parsedBody.upgradeUrl.trim().length > 0
          ? parsedBody.upgradeUrl.trim()
          : null;
      const planId =
        typeof parsedBody?.planId === 'string' && parsedBody.planId.trim().length > 0
          ? parsedBody.planId.trim()
          : null;
      const exportsUsed =
        typeof parsedBody?.exportsUsed === 'number' && Number.isFinite(parsedBody.exportsUsed)
          ? parsedBody.exportsUsed
          : null;
      const exportQuota =
        typeof parsedBody?.exportQuota === 'number' && Number.isFinite(parsedBody.exportQuota)
          ? parsedBody.exportQuota
          : null;
      const subscriptionStatus =
        typeof parsedBody?.status === 'string' && parsedBody.status.trim().length > 0
          ? parsedBody.status.trim()
          : null;

      const userMessage =
        serverError ||
        (response.status === 401
          ? 'Sign in to generate a certified cryptographic due diligence dossier.'
          : response.status === 402
            ? 'An active workspace plan or available dossier quota is required to generate a certified dossier.'
            : fallbackText && !fallbackText.startsWith('{') && !fallbackText.startsWith('[')
              ? fallbackText
              : 'Unable to generate the cryptographic dossier right now. Please try again.');

      throw new DossierGenerationError(userMessage, {
        status: response.status,
        ...(serverCode ? { code: serverCode } : {}),
        ...(upgradeUrl ? { upgradeUrl } : {}),
        ...(planId ? { planId } : {}),
        ...(exportsUsed !== null ? { exportsUsed } : {}),
        ...(exportQuota !== null ? { exportQuota } : {}),
        ...(subscriptionStatus ? { subscriptionStatus } : {}),
      });
    }

    const data: DossierGenerationResponse = await response.json();
    return data;
  }

  /**
   * Verifies any SHA-256 digest against the server audit ledger.
   */
  public static async verifyDossierHash(
    sha256Digest: string
  ): Promise<CryptographicVerificationCertificate> {
    const cleanDigest = encodeURIComponent(sha256Digest.trim().toLowerCase());
    const response = await fetch(`${this.API_BASE}/dossier/verify/${cleanDigest}`);

    if (!response.ok) {
      if (response.status === 404) {
        return {
          sha256Digest,
          dossierId: 'unregistered',
          status: 'unregistered',
          verifiedAt: new Date().toISOString(),
          payloadFingerprint: 'none',
          attestationText: 'Digest not registered in CapeWise cryptographic registry.',
        };
      }
      throw new Error(`Verification endpoint error: ${response.status}`);
    }

    return await response.json();
  }

  /**
   * Decodes a base64-encoded PDF and triggers client browser file download.
   */
  public static downloadDossierPdf(base64Data: string, filename: string): void {
    const binaryString = window.atob(base64Data);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: 'application/pdf' });
    downloadBlob(blob, filename);
  }
}
