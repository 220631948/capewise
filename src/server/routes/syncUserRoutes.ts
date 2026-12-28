/**
 * ============================================================
 * FILE: src/server/routes/syncUserRoutes.ts
 * PURPOSE:
 *   Extracted POST /api/db/sync-user handler, moved verbatim out of the
 *   startServer() closure so the user-profile sync path is testable without
 *   booting the server. URL, guard order, identity source and error contract are
 *   unchanged by design.
 * RESPONSIBILITIES:
 *   - POST /api/db/sync-user — mirror the verified caller into Cloud SQL and the
 *     backup Firestore profile via syncUser()
 *   - Fail closed with 500 when Firebase Admin or Firestore is unavailable
 * ARCHITECTURE ROLE:
 *   Handler factory consumed by server.ts, which owns registration and the
 *   requireAuth() guard. Consumers: server.ts, syncUserRoutes.test.ts.
 * KEY ELEMENTS:
 *   - SyncUserRouteDependencies
 *   - createSyncUserHandler
 * DEPENDENCIES:
 *   - express RequestHandler (type only)
 *   - ../authGuard.ts AuthedRequest (type only)
 *   - ../../db/operations.ts syncUser (type only)
 *   - injected at registration: getDb, getAdminApp, syncUser
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated request. The body is never read.
 *   Output: { success: true, user }; 500 JSON errors.
 *
 * CHANGE NOTES:
 *   - The admin/db guard runs before anything else, and getDb() is called first
 *     with both accessors required truthy — preserved exactly, so a misconfigured
 *     server never reaches a write.
 *   - Identity comes ONLY from the verified token. Unlike the note families, this
 *     handler does not touch req.body at all, which is why a bodyless POST
 *     succeeds here while the property-leads POST throws; that difference is the
 *     contract and is pinned by tests on both sides.
 *   - decodedToken.email falls back to '' when the token carries no email, and
 *     that empty string is what reaches syncUser, not undefined.
 *
 * AI AGENT NOTES:
 *   - Do not drop requireAuth() from the registration site in server.ts — the
 *     parity test and the fail-closed contract both depend on it staying there.
 *   - Never introduce body-supplied uid or email. If syncUser ever needs a target
 *     user other than the caller, that is an authorization design change, not a
 *     refactor.
 *   - This route writes to two stores (Cloud SQL + Firestore backup) through
 *     syncUser; do not add a second write path here.
 * ============================================================
 */

import { sendSafeError } from '../http/sendSafeError.ts';
import type { RequestHandler } from 'express';
import type { App } from 'firebase-admin/app';
import type { AuthedRequest } from '../authGuard.ts';
import type { syncUser as SyncUser } from '../../db/operations.ts';

export interface SyncUserRouteDependencies {
  getDb: () => any;
  getAdminApp: () => App | null;
  syncUser: typeof SyncUser;
}

/** POST /api/db/sync-user — sync the verified caller's profile. */
export function createSyncUserHandler(
  deps: SyncUserRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) return void sendSafeError(res, new Error('Firebase Admin not initialized'), { body: { error: 'Firebase Admin not initialized' } });

    try {
      // Bearer verify + identity resolution handled by requireAuth (Phase 2);
      // the caller may only sync their own verified uid/email.
      const { decodedToken } = (req as AuthedRequest).auth;
      const uid = decodedToken.uid;
      const email = decodedToken.email || '';

      const syncedRecord = await deps.syncUser(uid, email, db);
      res.json({ success: true, user: syncedRecord });
    } catch (err: any) {
      console.error('[API] User sync failed:', err);
      sendSafeError(res, err, { message: 'Failed to sync user.' });
    }
  };
}
