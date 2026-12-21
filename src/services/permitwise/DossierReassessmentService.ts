/**
 * ============================================================
 * FILE: src/services/permitwise/DossierReassessmentService.ts
 * PURPOSE:
 *   Handles automated, discounted dossier reassessment after municipal
 *   scheme amendments (PBI-035 / ADR-0022).
 *
 * INVARIANTS:
 *   - Verifies original seal existence before authorizing discounted reassessment.
 *   - Links supersedesSealId immutably in job queue metadata.
 *   - Supports dual-path entitlement (purchasing tenant or third-party viewers).
 * ============================================================
 */

import { ReportSealStore } from '../reports/ReportSealStore';
import { PermitwiseJobService } from './PermitwiseJobService';
import { db } from '../../lib/firebase';

export interface ReassessmentResult {
  status: 'ACCEPTED' | 'ALREADY_SUPERSEDED';
  jobId?: string;
  pollUrl?: string;
  supersedesSealId: string;
  supersededBySealId?: string;
  discountedPriceZar: number;
  message?: string;
}

export class DossierReassessmentService {
  /**
   * Enqueues an asynchronous reassessment job with immutable supersession linking.
   */
  static async handleReassessment(
    sealId: string,
    user: { uid: string; tenantId?: string },
    deps?: { sealStore?: ReportSealStore }
  ): Promise<ReassessmentResult> {
    const store = deps?.sealStore || new ReportSealStore({ db: db as any });
    const cleanSealId = sealId.trim();

    // 1. Resolve historical seal
    const historicalSeal = await store.getSealByIdOrShortCode(cleanSealId);
    if (!historicalSeal) {
      throw new Error(`NOT_FOUND: Historical report seal "${cleanSealId}" was not found.`);
    }

    // 2. Check if already superseded
    const alreadySuperseded = await store.getSupersedingSeal(historicalSeal.id);
    if (alreadySuperseded) {
      return {
        status: 'ALREADY_SUPERSEDED',
        supersedesSealId: historicalSeal.shortCode || historicalSeal.id,
        supersededBySealId: alreadySuperseded.shortCode || alreadySuperseded.id,
        discountedPriceZar: 99,
        message: `Dossier has already been superseded by report ${alreadySuperseded.shortCode || alreadySuperseded.id}.`,
      };
    }

    // 3. Resolve tenant context (prefer caller tenantId, fallback to seal tenantId or default)
    const effectiveTenantId = user.tenantId || historicalSeal.tenantId || 'tenant_default';

    // 4. Enqueue assessment job with supersedesSealId metadata
    const jobResult = await PermitwiseJobService.enqueueJob({
      tenantId: effectiveTenantId,
      userId: user.uid,
      sg26: historicalSeal.parcelId,
      proposal: {
        supersedesSealId: historicalSeal.shortCode || historicalSeal.id,
        discountedReassessment: true,
        zoningCode: historicalSeal.zoningCode,
      },
      force: true, // Force fresh run for reassessment
    });

    return {
      status: 'ACCEPTED',
      jobId: jobResult.jobId,
      pollUrl: jobResult.pollUrl,
      supersedesSealId: historicalSeal.shortCode || historicalSeal.id,
      discountedPriceZar: 99,
    };
  }
}

export interface DossierReassessmentRouteDeps {
  sealStore?: ReportSealStore;
}

/**
 * Express handler for POST /api/permitwise/dossiers/:sealId/reassess.
 * Guarded behind planningLimiter and requireAuth() in server.ts.
 */
export async function handleDossierReassessmentRequest(
  req: {
    params: { sealId?: string };
    auth?: { decodedToken?: { uid?: unknown; tenantId?: unknown } };
  },
  res: {
    status: (code: number) => { json: (body: unknown) => unknown };
    json: (body: unknown) => unknown;
  },
  deps?: DossierReassessmentRouteDeps | ReportSealStore
): Promise<void> {
  const sealStore =
    deps && 'sealStore' in deps ? deps.sealStore : (deps as ReportSealStore | undefined);
  const uid = req.auth?.decodedToken?.uid;
  if (typeof uid !== 'string' || uid.trim() === '') {
    res.status(401).json({
      success: false,
      code: 'UNAUTHENTICATED',
      error: 'Authentication is required to trigger dossier reassessment.',
    });
    return;
  }

  const sealId = req.params.sealId?.trim();
  if (!sealId) {
    res.status(400).json({
      success: false,
      code: 'INVALID_SEAL_ID',
      error: 'A valid sealId or shortCode parameter is required.',
    });
    return;
  }

  const tenantId =
    typeof req.auth?.decodedToken?.tenantId === 'string'
      ? req.auth.decodedToken.tenantId
      : undefined;

  try {
    const result = await DossierReassessmentService.handleReassessment(
      sealId,
      { uid, tenantId },
      { sealStore }
    );

    if (result.status === 'ALREADY_SUPERSEDED') {
      res.status(200).json({
        success: true,
        data: result,
      });
      return;
    }

    res.status(202).json({
      success: true,
      data: result,
    });
  } catch (err: any) {
    const message = err?.message || '';
    if (message.startsWith('NOT_FOUND')) {
      res.status(404).json({
        success: false,
        code: 'SEAL_NOT_FOUND',
        error: message,
      });
      return;
    }

    res.status(500).json({
      success: false,
      code: 'REASSESSMENT_FAILED',
      error: 'An internal error occurred while processing dossier reassessment.',
    });
  }
}
