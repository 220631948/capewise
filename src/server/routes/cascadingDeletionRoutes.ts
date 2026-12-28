/**
 * ============================================================
 * FILE: src/server/routes/cascadingDeletionRoutes.ts
 * PURPOSE:
 *   Express handler factories for Phase 1 self-service cascading account
 *   deletion (DELETE /api/account) and administrator cascading tenant
 *   deletion (DELETE /api/tenants/:tenantId).
 *
 * RESPONSIBILITIES:
 *   - Verify caller identity from requireAuth() / adminRequireRole()
 *   - Require explicit confirmation flag on DELETE /api/account
 *   - Enforce tenant_admin own-tenant scoping vs super_admin scope on DELETE /api/tenants/:tenantId
 *   - Delegate multi-store removal to cascadingDeletionService
 *   - Emit non-PII operational logs (never log email addresses or message content)
 *
 * ARCHITECTURE ROLE:
 *   Handler factories registered in server.ts alongside inline requireAuth()
 *   and adminRequireRole(['tenant_admin', 'super_admin']) middleware.
 *
 * KEY ELEMENTS:
 *   - createDeleteAccountHandler
 *   - createDeleteTenantHandler
 *   - isValidTenantId
 *
 * DEPENDENCIES:
 *   - express RequestHandler (type only)
 *   - ../authGuard.ts AuthedRequest (type only)
 *   - ../services/cascadingDeletionService.ts
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated DELETE requests
 *   Output: 200 JSON deletion summary or 400/403/500 structured JSON error
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for Phase 1 cascading deletion rollout.
 *
 * AI AGENT NOTES:
 *   - Keep requireAuth() and adminRequireRole() inline at server.ts registration sites.
 *   - Never accept a caller-supplied target uid on DELETE /api/account.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import {
  deleteTenantCascade,
  deleteUserAccountCascade,
  type CascadingDeletionDeps,
} from '../services/cascadingDeletionService.ts';

const SAFE_TENANT_ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export function isValidTenantId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_TENANT_ID_REGEX.test(value);
}

/**
 * DELETE /api/account — self-service cascading deletion for the authenticated caller.
 */
export function createDeleteAccountHandler(deps: CascadingDeletionDeps): RequestHandler {
  return async (req, res, _next) => {
    const auth = (req as AuthedRequest).auth;
    const uid = auth?.decodedToken?.uid || auth?.identity?.uid || '';
    if (!uid) {
      return res.status(401).json({
        success: false,
        error: 'Authentication is required to delete your account.',
        code: 'UNAUTHENTICATED',
      });
    }

    const confirmed = req.body?.confirm === true;
    if (!confirmed) {
      return res.status(400).json({
        success: false,
        error: 'Explicit confirmation ({ confirm: true }) is required to delete your account.',
        code: 'DELETION_CONFIRMATION_REQUIRED',
      });
    }

    try {
      const summary = await deleteUserAccountCascade(uid, auth.identity?.tenantId, deps);
      console.log(
        `[ACCOUNT_DELETE] completed firestoreDocs=${summary.firestoreDocsDeleted} sqlRows=${summary.sql.deletedRows} azureBlobs=${summary.azureBlobs.deletedCount} authDeleted=${summary.firebaseAuthDeleted}`,
      );
      return res.status(200).json({
        success: true,
        deleted: summary,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Account deletion failed.';
      console.error('[ACCOUNT_DELETE] failed:', message);
      return res.status(500).json({
        success: false,
        error: 'Could not complete account deletion. Please try again or contact support.',
        code: 'ACCOUNT_DELETION_FAILED',
      });
    }
  };
}

/**
 * DELETE /api/tenants/:tenantId — cascading organization deletion.
 * Requires super_admin (any tenant) or tenant_admin (own assigned tenant only).
 */
export function createDeleteTenantHandler(deps: CascadingDeletionDeps): RequestHandler {
  return async (req, res, _next) => {
    const auth = (req as AuthedRequest).auth;
    const identity = auth?.identity;
    if (!identity) {
      return res.status(401).json({
        success: false,
        error: 'Authentication is required.',
        code: 'UNAUTHENTICATED',
      });
    }

    const rawTenantId = req.params?.tenantId;
    if (!isValidTenantId(rawTenantId)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid organization identifier.',
        code: 'INVALID_TENANT_ID',
      });
    }

    const callerTenantId = typeof identity.tenantId === 'string' ? identity.tenantId.trim() : '';
    const isAuthorizedTenantAdmin =
      identity.role === 'tenant_admin' && callerTenantId !== '' && callerTenantId === rawTenantId;

    if (!identity.isSuperAdmin && !isAuthorizedTenantAdmin) {
      return res.status(403).json({
        success: false,
        error: 'Only platform administrators or administrators of this organization may delete it.',
        code: 'TENANT_DELETION_FORBIDDEN',
      });
    }

    try {
      const summary = await deleteTenantCascade(rawTenantId, deps);
      console.log(
        `[TENANT_DELETE] tenantId=${rawTenantId} firestoreDocs=${summary.firestoreDocsDeleted} detachedMembers=${summary.detachedMembers} sqlRows=${summary.sql.deletedRows} azureBlobs=${summary.azureBlobs.deletedCount}`,
      );
      return res.status(200).json({
        success: true,
        tenantId: rawTenantId,
        deleted: summary,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Organization deletion failed.';
      console.error(`[TENANT_DELETE] tenantId=${rawTenantId} failed:`, message);
      return res.status(500).json({
        success: false,
        error: 'Could not complete organization deletion. Please try again.',
        code: 'TENANT_DELETION_FAILED',
      });
    }
  };
}
