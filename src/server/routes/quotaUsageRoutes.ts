/**
 * ============================================================
 * FILE: src/server/routes/quotaUsageRoutes.ts
 * PURPOSE:
 *   Server-side handler for POST /api/quota/maps/increment. Atomically
 *   increments the authenticated tenant's daily Google Maps Platform usage
 *   counter under /tenants/{tenantId}/system_internal/quotaUsage via the
 *   Firebase Admin SDK.
 *
 * RESPONSIBILITIES:
 *   - Fail closed with 500 when Firebase Admin or Firestore is unavailable
 *   - Derive tenantId strictly from verified custom claims (never trusting
 *     a caller-supplied foreign tenantId)
 *   - Validate increment amount as a bounded positive integer so clients
 *     cannot reset counters or overwrite quota limits
 *   - Atomically increment the UTC date key using FieldValue.increment
 *
 * ARCHITECTURE ROLE:
 *   Handler factory consumed by server.ts, which owns registration and the
 *   inline requireAuth() middleware. Replaces direct browser writes to
 *   /tenants/{tenantId}/system_internal/quotaUsage after firestore.rules
 *   locked that document to server-only writes.
 *
 * KEY ELEMENTS:
 *   - QuotaUsageRouteDependencies
 *   - createIncrementMapsQuotaHandler
 *
 * DEPENDENCIES:
 *   - express RequestHandler (type only)
 *   - ../authGuard.ts AuthedRequest (type only)
 *   - ../http/sendSafeError.ts
 *   - injected at registration: getDb, getAdminApp, increment
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated POST { amount?: number, tenantId?: string }
 *   Output: { success: true, tenantId, date, incrementedBy }; 400/403/500 JSON errors
 *
 * CHANGE NOTES:
 *   - 2026-12-21 SECURITY: Created to move quotaUsage writes off the browser
 *     client SDK into an Admin SDK server endpoint using FieldValue.increment.
 *
 * AI AGENT NOTES:
 *   - Keep requireAuth() inline at the server.ts registration site.
 *   - Never accept `limit` or negative `amount` from req.body.
 * ============================================================
 */

import { sendSafeError } from '../http/sendSafeError.ts';
import type { RequestHandler } from 'express';
import type { App } from 'firebase-admin/app';
import type { AuthedRequest } from '../authGuard.ts';

export const MAX_QUOTA_INCREMENT_PER_REQUEST = 100;

export interface QuotaUsageRouteDependencies {
  getDb: () => any;
  getAdminApp: () => App | null;
  increment: (n: number) => unknown;
  now?: () => Date;
}

function isValidTenantId(value: string): boolean {
  return value.length > 0 && value.length <= 128 && !value.includes('/');
}

/** POST /api/quota/maps/increment — atomically increment daily Maps quota for the caller's tenant. */
export function createIncrementMapsQuotaHandler(deps: QuotaUsageRouteDependencies): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const { identity } = (req as AuthedRequest).auth;
    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};

    const requestedTenant = typeof body.tenantId === 'string' ? body.tenantId.trim() : '';

    let tenantId: string;
    if (identity.isSuperAdmin) {
      const candidate =
        requestedTenant || (typeof identity.tenantId === 'string' ? identity.tenantId.trim() : '');
      if (!isValidTenantId(candidate)) {
        return res
          .status(400)
          .json({ error: 'A valid tenantId is required to record quota usage.' });
      }
      tenantId = candidate;
    } else {
      const claimTenant = typeof identity.tenantId === 'string' ? identity.tenantId.trim() : '';
      if (!isValidTenantId(claimTenant)) {
        return res
          .status(403)
          .json({ error: 'A verified tenant identity is required to record quota usage.' });
      }
      if (requestedTenant && requestedTenant !== claimTenant) {
        return res.status(403).json({ error: 'Cross-tenant quota updates are not permitted.' });
      }
      tenantId = claimTenant;
    }

    const rawAmount = body.amount === undefined ? 1 : body.amount;
    if (
      typeof rawAmount !== 'number' ||
      !Number.isInteger(rawAmount) ||
      rawAmount < 1 ||
      rawAmount > MAX_QUOTA_INCREMENT_PER_REQUEST
    ) {
      return res.status(400).json({
        error: `amount must be an integer between 1 and ${MAX_QUOTA_INCREMENT_PER_REQUEST}.`,
      });
    }

    const now = deps.now ? deps.now() : new Date();
    const todayKey = now.toISOString().split('T')[0];

    try {
      const quotaDocRef = db
        .collection('tenants')
        .doc(tenantId)
        .collection('system_internal')
        .doc('quotaUsage');

      await quotaDocRef.set(
        {
          [todayKey]: deps.increment(rawAmount),
          lastUpdatedAt: now.toISOString(),
        },
        { merge: true }
      );

      return res.json({
        success: true,
        tenantId,
        date: todayKey,
        incrementedBy: rawAmount,
      });
    } catch (err: unknown) {
      console.error('[API] Maps quota increment failed:', err);
      sendSafeError(res, err, { message: 'Failed to record quota usage.' });
    }
  };
}
