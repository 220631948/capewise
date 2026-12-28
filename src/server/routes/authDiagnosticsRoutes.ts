/**
 * ============================================================
 * FILE: src/server/routes/authDiagnosticsRoutes.ts
 * PURPOSE:
 *   Extracted auth-diagnostics pair: GET /api/admin/auth-diagnostics and GET
 *   /api/auth/status, moved verbatim out of the startServer() closure. The first
 *   compares an out-of-band expected-user list against Firebase Auth; the second
 *   is a public boolean probe for whether any user profile exists.
 * RESPONSIBILITIES:
 *   - GET /api/admin/auth-diagnostics — per-expected-user auth existence and
 *     email match report, super_admin only (guard stays at the registration site)
 *   - GET /api/auth/status — { exists: boolean } for the users collection
 *   - Fail closed with 500 when the accessor each route needs is unavailable
 * ARCHITECTURE ROLE:
 *   Handler factories consumed by server.ts. Consumers: server.ts,
 *   authDiagnosticsRoutes.test.ts.
 * KEY ELEMENTS:
 *   - AuthDiagnosticsRouteDependencies
 *   - createAuthDiagnosticsHandler
 *   - createAuthStatusHandler
 * DEPENDENCIES:
 *   - express RequestHandler (type only)
 *   - injected at registration: getAdminApp, getDb, parseJsonArrayEnv
 *     (parseJsonArrayEnv is closure-scoped in server.ts, so it must be injected)
 *
 * DATA FLOW:
 *   Input: no request parameters; the expected-user list comes from the
 *   DIAGNOSTIC_EXPECTED_USERS JSON array env var.
 *   Output: { diagnostics: [...] } or { exists: boolean }; 500 JSON errors.
 *
 * CHANGE NOTES:
 *   - The two routes fail closed with DIFFERENT messages and DIFFERENT accessors:
 *     diagnostics requires adminApp only and answers 'Firebase Admin not
 *     initialized', status requires db only and answers 'Firestore down'. Neither
 *     was harmonised with the other or with the rest of the /api/db family.
 *   - The per-user catch puts the raw caught value into the response as `error`.
 *     For a real Error this serializes to {} because message/stack are
 *     non-enumerable, so no text leaks today — the leak surface is the fact that
 *     a NON-Error throw (a string or object from the Admin SDK) would be
 *     serialized in full. Characterized by a test, not fixed: tightening it changes
 *     the response body, which is a contract decision.
 *   - The expected-user list is read INSIDE the try, so a malformed
 *     DIAGNOSTIC_EXPECTED_USERS value is reported as a 500 rather than crashing the
 *     process. Defaults to an empty list — there are no hardcoded users.
 *   - Per-user lookups run concurrently via Promise.all; one failing user does not
 *     fail the request.
 *
 * AI AGENT NOTES:
 *   - Do not remove adminRequireRole(['super_admin']) from the registration site in
 *     server.ts. docs/specifications/evidence/endpoints.tsv records this path as
 *     guard-class, and scripts/route-auth-parity.test.ts asserts the guard text
 *     beside the literal.
 *   - /api/auth/status is deliberately public and returns only a boolean. Never
 *     extend it to return emails, uids, or counts; it would turn a health probe into
 *     a user-enumeration oracle.
 *   - Never move DIAGNOSTIC_EXPECTED_USERS credentials into source; the env-based
 *     default of an empty list is the safe state.
 * ============================================================
 */

import { sendSafeError } from '../http/sendSafeError.ts';
import type { RequestHandler } from 'express';
import type { Auth } from 'firebase-admin/auth';
import {
  probeFirestoreReachability,
  type HealthRegistry,
} from '../health/healthRegistry.ts';

export interface AuthDiagnosticsRouteDependencies {
  getDb: () => any;
  getAdminAuth: () => Auth | null;
  parseJsonArrayEnv: <T>(key: string) => T[];
  healthRegistry?: HealthRegistry;
}

/** GET /api/admin/auth-diagnostics — super_admin only; guard stays at registration. */
export function createAuthDiagnosticsHandler(
  deps: AuthDiagnosticsRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const adminAuth = deps.getAdminAuth();
    if (!adminAuth) return res.status(500).json({ error: 'Firebase Admin not initialized' });

    // Guard enforces Bearer verification via verifyIdToken.
    // Rejection contract: Unauthorized: Missing authorization header.
    // RBAC: Only administrators can view auth diagnostics.
    try {
      // Dev/test expected users configured out of band via DIAGNOSTIC_EXPECTED_USERS
      // JSON array. Defaults to none — no hardcoded credentials in source.
      const expectedUsers = deps.parseJsonArrayEnv<{ email: string; uid: string }>(
        'DIAGNOSTIC_EXPECTED_USERS'
      );

      const diagnostics = await Promise.all(expectedUsers.map(async (u) => {
        try {
          const authUser = await adminAuth.getUser(u.uid);
          return { email: u.email, uid: u.uid, authExists: true, match: authUser.email === u.email };
        } catch (e) {
          return { email: u.email, uid: u.uid, authExists: false, error: e };
        }
      }));

      res.json({ diagnostics });
    } catch (err: any) {
      sendSafeError(res, err);
    }
  };
}

/** GET /api/auth/status — public status probe, no token required. */
export function createAuthStatusHandler(
  deps: AuthDiagnosticsRouteDependencies,
): RequestHandler {
  return async (_req, res) => {
      if (deps.healthRegistry?.hasProbe('firestore')) {
        const report = await deps.healthRegistry.runProbe('firestore');
        if (report.healthy) {
          // Cache-Control: public, max-age=60 — unauthenticated health probe; 1 read per 60s per client
          res.setHeader('Cache-Control', 'public, max-age=60');
          // VQ-004: never expose a boolean user-existence oracle; return generic status only.
          return res.json({ status: 'ok' });
        }
        if (report.internalCode === 'FIRESTORE_DOWN') {
          return res.status(500).json({ error: 'Firestore down' });
        }
        return sendSafeError(res, report.internalError ?? new Error(report.reason || 'Firestore unavailable'));
      }

      const probe = await probeFirestoreReachability(deps.getDb);
      if (probe.healthy) {
        // Cache-Control: public, max-age=60 — unauthenticated health probe; 1 read per 60s per client
        res.setHeader('Cache-Control', 'public, max-age=60');
        // VQ-004: never expose a boolean user-existence oracle; return generic status only.
        return res.json({ status: 'ok' });
      }
      if (probe.internalCode === 'FIRESTORE_DOWN') {
        return res.status(500).json({ error: 'Firestore down' });
      }
      return sendSafeError(res, probe.internalError ?? new Error('Firestore unavailable'));
  };
}
