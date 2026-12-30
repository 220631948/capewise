/**
 * ============================================================
 * FILE: src/server/routes/schemeReconcileRoutes.ts
 * PURPOSE:
 *   Server-side handler for POST /api/schemes/reconcile. Enforces fail-closed
 *   tenant authorization via resolveTenantAccess before reconciling Deeds
 *   Office, CSOS, and CoCT GV2025 sectional title feeds and persisting them.
 *
 * RESPONSIBILITIES:
 *   - Validate the incoming reconciliation payload shape and optional tenantId type
 *   - Resolve and authorize the target tenantId via resolveTenantAccess
 *   - Fail closed with HTTP 403 TENANT_MISMATCH for non-super-admins lacking a
 *     verified tenantId claim or targeting a foreign tenant
 *   - Allow super_admin callers to target body.tenantId or fall back to their
 *     own tenantId claim, returning HTTP 400 TENANT_REQUIRED only when both are empty
 *   - Forward the trimmed resolved tenantId to syncReconciledScheme
 *
 * ARCHITECTURE ROLE:
 *   Handler factory consumed by server.ts, which owns route registration and
 *   mounts planningLimiter, requireAuth({ structuredErrors: true }), and
 *   adminRequireRole(['tenant_admin', 'super_admin']) inline.
 *
 * KEY ELEMENTS:
 *   - SchemeReconcileRouteDependencies
 *   - createSchemeReconcileHandler
 *
 * DEPENDENCIES:
 *   - express RequestHandler (type only)
 *   - ../authGuard.ts AuthedRequest (type only)
 *   - ../tenantAuthorization.ts (resolveTenantAccess)
 *   - ../http/sendSafeError.ts (safeErrorMessage)
 *   - ../../source_connectors/coctSectionalTitleConnector.ts (types only)
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated POST { tenantId?, idempotencyKey?, deedsPlan, csosMetadata?, coctRollRecords? }
 *   Output: 201 SyncReconciledSchemeResult; 400/403 JSON errors
 *
 * AI AGENT NOTES:
 *   - Keep planningLimiter, requireAuth(), and adminRequireRole() inline at
 *     the server.ts registration site for route-auth-parity.test.ts.
 *   - Always narrow TenantAccessResult via `resolution.ok === false` because
 *     root tsconfig.json has strictNullChecks: false.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import { safeErrorMessage } from '../http/sendSafeError.ts';
import { resolveTenantAccess } from '../tenantAuthorization.ts';
import type {
  ReconcileSectionalTitleInput,
  SyncReconciledSchemeResult,
} from '../../source_connectors/coctSectionalTitleConnector.ts';

export interface SchemeReconcileRouteDependencies {
  syncReconciledScheme: (input: ReconcileSectionalTitleInput) => Promise<SyncReconciledSchemeResult>;
}

/** POST /api/schemes/reconcile — reconcile Deeds Office + CoCT GV2025 feeds under an authorized tenant. */
export function createSchemeReconcileHandler(
  deps: SchemeReconcileRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    try {
      const body = req.body;
      if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        !body.deedsPlan ||
        !Array.isArray(body.deedsPlan?.sections)
      ) {
        return res.status(400).json({
          error: 'Invalid reconciliation payload: deedsPlan with sections array is required',
          code: 'INVALID_PAYLOAD',
        });
      }

      if (body.tenantId !== undefined && body.tenantId !== null && typeof body.tenantId !== 'string') {
        return res.status(400).json({
          error: 'Invalid reconciliation payload: tenantId must be a string when provided',
          code: 'INVALID_PAYLOAD',
        });
      }

      const auth = (req as Partial<AuthedRequest>).auth;
      const resolution = resolveTenantAccess(auth?.identity, body.tenantId);

      if (resolution.ok === false) {
        if (auth?.identity?.isSuperAdmin && resolution.reason === 'missing_tenant') {
          return res.status(400).json({
            error: 'Sectional title reconciliation requires a valid tenantId',
            code: 'TENANT_REQUIRED',
          });
        }
        if (resolution.reason === 'cross_tenant') {
          return res.status(403).json({
            error: 'Tenant isolation violation: cannot reconcile sectional schemes for differing tenant',
            code: 'TENANT_MISMATCH',
          });
        }
        return res.status(403).json({
          error: 'Tenant isolation violation: verified tenant identity is required to reconcile sectional schemes',
          code: 'TENANT_MISMATCH',
        });
      }

      const result = await deps.syncReconciledScheme({
        tenantId: resolution.tenantId,
        idempotencyKey: typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined,
        deedsPlan: body.deedsPlan,
        csosMetadata: body.csosMetadata ?? null,
        coctRollRecords: Array.isArray(body.coctRollRecords) ? body.coctRollRecords : [],
      });
      res.status(201).json(result);
    } catch (err: unknown) {
      const coded = err && typeof err === 'object' ? (err as { code?: unknown; message?: unknown }) : null;
      const code = typeof coded?.code === 'string' ? coded.code : undefined;
      const message = typeof coded?.message === 'string' ? coded.message : undefined;
      if (code === 'TENANT_MISMATCH') {
        return res.status(403).json({ error: message ?? 'Tenant mismatch', code });
      }
      if (
        code === 'PQ_SUM_INTEGRITY_VIOLATION' ||
        code === 'STA_S32_PROPORTIONALITY_VIOLATION' ||
        code === 'INVALID_SCHEME_NUMBER_FORMAT' ||
        code === 'TENANT_REQUIRED'
      ) {
        return res.status(400).json({ error: message ?? 'Reconciliation failed', code });
      }
      res.status(400).json({
        error: safeErrorMessage(err, { status: 400, message: 'Reconciliation failed' }),
        code: code || 'RECONCILIATION_ERROR',
      });
    }
  };
}
