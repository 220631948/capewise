/**
 * ============================================================
 * FILE: src/services/permitwise/DossierReassessmentService.ts
 * PURPOSE:
 *   Handles automated, discounted dossier reassessment after municipal
 *   scheme amendments (PBI-035 / ADR-0022).
 *
 * INVARIANTS:
 *   - Verifies original seal existence before authorizing discounted reassessment.
 *   - Enforces tenant ownership (caller verified identity tenantId === seal.tenantId)
 *     or verified super_admin privileges before reading supersession state or enqueuing jobs.
 *   - Links supersedesSealId immutably in job queue metadata.
 *   - Never falls back to historicalSeal.tenantId or 'tenant_default' for non-super-admin callers.
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Enforced verified identity resolution (req.auth.identity) and fail-closed
 *     tenant ownership checks on dossier reassessment to prevent cross-tenant IDOR.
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
    user: { uid: string; tenantId?: string | null; isSuperAdmin?: boolean; isTokenEntitled?: boolean },
    deps?: {
      sealStore?: ReportSealStore;
      recordExportUsage?: (tenantId: string) => Promise<{ allowed: boolean; remaining: number }>;
    },
  ): Promise<ReassessmentResult> {
    const store = deps?.sealStore || new ReportSealStore({ db: db as any });
    const cleanSealId = sealId.trim();
    const isSuperAdmin = user.isSuperAdmin === true;
    const callerTenantId = typeof user.tenantId === 'string' ? user.tenantId.trim() : '';

    if (!isSuperAdmin && !callerTenantId) {
      throw new Error('TENANT_REQUIRED: Tenant context is required to trigger dossier reassessment.');
    }

    // 1. Resolve historical seal
    const historicalSeal = await store.getSealByIdOrShortCode(cleanSealId);
    if (!historicalSeal) {
      throw new Error(`NOT_FOUND: Historical report seal "${cleanSealId}" was not found.`);
    }

    // 2. Enforce tenant ownership before inspecting supersession state or enqueuing jobs
    const sealTenantId = typeof historicalSeal.tenantId === 'string' ? historicalSeal.tenantId.trim() : '';
    const isAuthorizedOwner =
      isSuperAdmin || (Boolean(callerTenantId) && Boolean(sealTenantId) && sealTenantId === callerTenantId);
    if (!isAuthorizedOwner) {
      throw new Error(`FORBIDDEN: Caller is not authorized to reassess report seal "${cleanSealId}".`);
    }

    // 3. Check if already superseded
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

    // 4. Resolve tenant context (caller's verified tenantId, or seal's tenantId strictly for super admin)
    const effectiveTenantId = isSuperAdmin ? (callerTenantId || sealTenantId) : callerTenantId;
    if (!effectiveTenantId) {
      throw new Error('TENANT_REQUIRED: A valid tenant context is required to enqueue dossier reassessment.');
    }

    // 5. Verify and deduct export quota for subscription-entitled non-super-admin callers before enqueuing
    const isTokenEntitled = user.isTokenEntitled === true;
    if (!isSuperAdmin && !isTokenEntitled && deps?.recordExportUsage) {
      const usage = await deps.recordExportUsage(effectiveTenantId);
      if (!usage.allowed) {
        throw new Error(
          'QUOTA_EXHAUSTED: Monthly dossier export quota has been exhausted. Upgrade your workspace plan in Billing & Plans or purchase a single-parcel unlock.'
        );
      }
    }

    // 6. Enqueue assessment job with supersedesSealId metadata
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
  recordExportUsage?: (tenantId: string) => Promise<{ allowed: boolean; remaining: number }>;
}

/**
 * Express handler for POST /api/permitwise/dossiers/:sealId/reassess.
 * Guarded behind planningLimiter, requireAuth(), and dossierEntitlementMiddleware in server.ts.
 */
export async function handleDossierReassessmentRequest(
  req: {
    params: { sealId?: string };
    isTokenEntitled?: unknown;
    entitlementSource?: unknown;
    auth?: {
      decodedToken?: { uid?: unknown; tenantId?: unknown };
      identity?: {
        uid?: unknown;
        tenantId?: unknown;
        isSuperAdmin?: unknown;
        role?: unknown;
      };
    };
  },
  res: {
    status: (code: number) => { json: (body: unknown) => unknown };
    json: (body: unknown) => unknown;
  },
  deps?: DossierReassessmentRouteDeps | ReportSealStore,
): Promise<void> {
  const isDepsObject = Boolean(deps && ('sealStore' in deps || 'recordExportUsage' in deps));
  const sealStore = isDepsObject
    ? (deps as DossierReassessmentRouteDeps).sealStore
    : (deps as ReportSealStore | undefined);
  const recordExportUsage = isDepsObject
    ? (deps as DossierReassessmentRouteDeps).recordExportUsage
    : undefined;
  const identityUid = typeof req.auth?.identity?.uid === 'string' ? req.auth.identity.uid.trim() : '';
  const tokenUid = typeof req.auth?.decodedToken?.uid === 'string' ? req.auth.decodedToken.uid.trim() : '';
  const uid = identityUid || tokenUid;
  if (!uid) {
    res.status(401).json({
      success: false,
      code: 'UNAUTHENTICATED',
      error: 'Authentication is required to trigger dossier reassessment.',
    });
    return;
  }

  const isSuperAdmin = req.auth?.identity?.isSuperAdmin === true || req.auth?.identity?.role === 'super_admin';
  const isTokenEntitled = Boolean(
    req.isTokenEntitled === true || req.entitlementSource === 'per_parcel_token'
  );
  const rawTenantId = req.auth?.identity?.tenantId;
  const tenantId = typeof rawTenantId === 'string' ? rawTenantId.trim() : '';
  if (!isSuperAdmin && !tenantId) {
    res.status(403).json({
      success: false,
      code: 'TENANT_REQUIRED',
      error: 'Tenant context is required to trigger dossier reassessment.',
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

  try {
    const result = await DossierReassessmentService.handleReassessment(
      sealId,
      { uid, tenantId: tenantId || null, isSuperAdmin, isTokenEntitled },
      { sealStore, recordExportUsage },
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
    if (message.startsWith('FORBIDDEN')) {
      res.status(403).json({
        success: false,
        code: 'FORBIDDEN',
        error: message,
      });
      return;
    }
    if (message.startsWith('TENANT_REQUIRED')) {
      res.status(403).json({
        success: false,
        code: 'TENANT_REQUIRED',
        error: message,
      });
      return;
    }
    if (message.startsWith('QUOTA_EXHAUSTED')) {
      res.status(402).json({
        success: false,
        code: 'QUOTA_EXHAUSTED',
        error: message,
        upgradeUrl: '/app/settings?tab=billing',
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
