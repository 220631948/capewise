/**
 * ============================================================
 * FILE: src/server/routes/dsrRoutes.ts
 * PURPOSE:
 *   Express route handlers for POPIA Data Subject Rights (self-service
 *   account deletion, Section 23 export, Section 11(3) processing
 *   objection), super-admin cascading tenant deletion, and on-demand
 *   retention purge execution.
 *
 * RESPONSIBILITIES:
 *   - createAccountDeleteHandler (DELETE /api/account)
 *   - createPrivacyExportHandler (GET /api/privacy/export)
 *   - createPrivacyObjectionGetHandler (GET /api/privacy/objection)
 *   - createPrivacyObjectionPutHandler (PUT /api/privacy/objection)
 *   - createAdminTenantDeleteHandler (DELETE /api/admin/tenants/:tenantId)
 *   - createAdminRetentionPurgeHandler (POST /api/admin/retention/purge)
 *
 * ARCHITECTURE ROLE:
 *   HTTP boundary mounted in server.ts behind rate limiters and
 *   requireAuth / adminRequireRole guards; delegates all multi-store
 *   work to src/server/services/dsrService.ts.
 *
 * KEY ELEMENTS:
 *   - Route handler factories accepting DsrServiceDeps
 *   - Structured JSON error handling without PII leakage
 *
 * DEPENDENCIES:
 *   - express (Request, Response)
 *   - ../authGuard (AuthedRequest)
 *   - ../services/dsrService
 *
 * DATA FLOW:
 *   Input: Authenticated Express requests with req.auth
 *   Output: JSON status payloads or POPIA Section 23 JSON attachment
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for unified multi-store DSR and automated
 *     data retention platform.
 *
 * AI AGENT NOTES:
 *   - Auth middleware (requireAuth / adminRequireRole) and express-rate-limit
 *     must be mounted inline at registration sites in server.ts.
 * ============================================================
 */

import type { Request, Response } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import {
  DsrError,
  deleteTenantCascade,
  deleteUserAccount,
  exportUserPersonalData,
  getProcessingObjection,
  purgeExpiredRelationalAndBlobRecords,
  setProcessingObjection,
  type DsrServiceDeps,
} from '../services/dsrService.ts';

function handleDsrError(res: Response, err: unknown): void {
  if (err instanceof DsrError) {
    res.status(err.status).json({
      success: false,
      error: err.message,
      code: err.code,
    });
    return;
  }
  const message = err instanceof Error ? err.message : 'An internal error occurred.';
  console.error('[DSR-ROUTE] Unexpected error:', message);
  res.status(500).json({
    success: false,
    error: 'Request could not be completed. Please try again later.',
    code: 'DSR_INTERNAL_ERROR',
  });
}

/**
 * DELETE /api/account — Self-service multi-store account deletion.
 * Requires explicit `{ confirm: true }` in body and fresh auth_time.
 */
export function createAccountDeleteHandler(deps: DsrServiceDeps) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const uid = identity.uid || decodedToken.uid;
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (body.confirm !== true) {
        res.status(400).json({
          success: false,
          error: 'Explicit confirmation (confirm: true) is required to delete your account.',
          code: 'CONFIRMATION_REQUIRED',
        });
        return;
      }

      const result = await deleteUserAccount(
        {
          uid,
          tenantId: typeof identity.tenantId === 'string' ? identity.tenantId : null,
          authTimeSeconds: decodedToken.auth_time,
        },
        deps,
      );

      res.status(200).json({
        success: true,
        ...result,
      });
    } catch (err) {
      handleDsrError(res, err);
    }
  };
}

/**
 * GET /api/privacy/export — POPIA Section 23 Data Subject Access Export.
 */
export function createPrivacyExportHandler(deps: DsrServiceDeps) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const uid = identity.uid || decodedToken.uid;
      const bundle = await exportUserPersonalData({ uid }, deps);
      const dateSlug = bundle.exportedAt.slice(0, 10);

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="capewise-popia-s23-export-${dateSlug}.json"`,
      );
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(JSON.stringify(bundle, null, 2));
    } catch (err) {
      handleDsrError(res, err);
    }
  };
}

/**
 * GET /api/privacy/objection — Read POPIA Section 11(3) processing objection state.
 */
export function createPrivacyObjectionGetHandler(deps: DsrServiceDeps) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const uid = identity.uid || decodedToken.uid;
      const objection = await getProcessingObjection(uid, deps);
      res.status(200).json({
        success: true,
        ...objection,
      });
    } catch (err) {
      handleDsrError(res, err);
    }
  };
}

/**
 * PUT /api/privacy/objection — Update POPIA Section 11(3) processing objection preference.
 */
export function createPrivacyObjectionPutHandler(deps: DsrServiceDeps) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const uid = identity.uid || decodedToken.uid;
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (typeof body.objected !== 'boolean') {
        res.status(400).json({
          success: false,
          error: 'Field "objected" must be a boolean.',
          code: 'INVALID_OBJECTION_PAYLOAD',
        });
        return;
      }

      const result = await setProcessingObjection({ uid, objected: body.objected }, deps);
      res.status(200).json({
        success: true,
        actionId: result.actionId,
        ...result.objection,
      });
    } catch (err) {
      handleDsrError(res, err);
    }
  };
}

/**
 * DELETE /api/admin/tenants/:tenantId — Super-admin cascading tenant deletion.
 */
export function createAdminTenantDeleteHandler(deps: DsrServiceDeps) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      if (!identity.isSuperAdmin) {
        res.status(403).json({
          success: false,
          error: 'Only platform super administrators can delete organizations.',
          code: 'FORBIDDEN',
        });
        return;
      }

      const tenantId = typeof req.params.tenantId === 'string' ? req.params.tenantId.trim() : '';
      if (!tenantId) {
        res.status(400).json({
          success: false,
          error: 'tenantId path parameter is required.',
          code: 'INVALID_TENANT_ID',
        });
        return;
      }

      const result = await deleteTenantCascade(
        { tenantId, actorUid: identity.uid || decodedToken.uid },
        deps,
      );

      res.status(200).json({
        success: true,
        ...result,
      });
    } catch (err) {
      handleDsrError(res, err);
    }
  };
}

/**
 * POST /api/admin/retention/purge — Super-admin trigger for relational & blob retention purge.
 */
export function createAdminRetentionPurgeHandler(deps: DsrServiceDeps) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      if (!identity.isSuperAdmin) {
        res.status(403).json({
          success: false,
          error: 'Only platform super administrators can execute retention purges.',
          code: 'FORBIDDEN',
        });
        return;
      }

      const result = await purgeExpiredRelationalAndBlobRecords(
        { actorUid: identity.uid || decodedToken.uid },
        deps,
      );

      res.status(200).json({
        success: true,
        ...result,
      });
    } catch (err) {
      handleDsrError(res, err);
    }
  };
}
