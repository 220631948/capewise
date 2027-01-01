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

export class SuitabilityDossierService {
  private static readonly API_BASE = '/api/planning';

  /**
   * Evaluates parcel suitability via server geoprocessing with local fallback.
   * Never substitutes synthetic parcel defaults when required attributes are absent.
   */
  public static async evaluateSuitability(
    payload: DossierEvaluationPayload
  ): Promise<{ score: HousingSuitabilityScore; metadata: Partial<DossierMetadata> }> {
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
      console.warn('[SuitabilityDossierService] Server evaluation failed, using deterministic local engine:', err);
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
      const errorText = await response.text();
      throw new Error(`Dossier generation failed: ${response.status} ${errorText}`);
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
