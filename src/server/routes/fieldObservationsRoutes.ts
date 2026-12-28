/**
 * ============================================================
 * FILE: src/server/routes/fieldObservationsRoutes.ts
 * PURPOSE:
 *   Handler factories for the /api/db/field-observations/:propertyId route family,
 *   extracted verbatim from server.ts. GET lists geospatial field observations
 *   scoped to the caller; POST records a new observation authored by the caller.
 *
 * RESPONSIBILITIES:
 *   - Preserve the fail-closed Firebase Admin / Firestore availability guard
 *   - Delegate read-side tenancy scoping to the db operation (RequesterScope)
 *   - Preserve the create payload defaults and the success envelope
 *
 * ARCHITECTURE ROLE:
 *   Backend route module under src/server/routes. server.ts keeps the
 *   registration and the requireAuth() middleware inline, so the auth posture and
 *   middleware order stay visible in the host process and to
 *   scripts/route-auth-parity.test.ts.
 *
 * KEY ELEMENTS:
 *   - FieldObservationsRouteDependencies
 *   - createListFieldObservationsHandler(deps)
 *   - createSaveFieldObservationHandler(deps)
 *
 * DEPENDENCIES:
 *   - express (type-only: RequestHandler)
 *   - ../authGuard.ts (type-only: AuthedRequest)
 *   - ../../db/operations.ts (type-only, for the injected service signatures)
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated request; propertyId path param; for POST,
 *   observationText/riskRating/lat/lng in the body.
 *   Output: observation rows, or { success: true, observation }; 500 JSON errors.
 *
 * CHANGE NOTES:
 *   - The `!adminApp || !db` guard runs before any parameter is read, and getDb()
 *     is called first so a null Firestore handle cannot be dereferenced.
 *   - Read tenancy is delegated: the handler forwards { uid, isSuperAdmin } and
 *     getFieldObservations applies RequesterScope (super_admin sees all, others
 *     only their own rows). The handler adds no filter of its own.
 *   - riskRating defaults to 'low'; lat/lng are stringified only when truthy, so
 *     0 and '' are dropped (preserved from the original, see AI AGENT NOTES).
 *   - The POST destructures req.body WITHOUT a `?? {}` fallback. That is deliberate:
 *     the original inline handler had none, and the destructure sits outside the try,
 *     so a bodyless POST throws and Express 5 turns it into a 500. Adding the fallback
 *     would have quietly converted that request from 500 to 200 — a behavior change in
 *     a refactor slice. Property notes (propertyNotesRoutes.ts) legitimately use
 *     `req.body ?? {}` because the original code there already did.
 *   - Both error branches echo err.message when truthy, which is the pre-existing
 *     contract; the repo convention for new routes is a static user-safe message.
 *
 * AI AGENT NOTES:
 *   - Do not move requireAuth() into this module — the registration site in
 *     server.ts is where the parity test looks for it.
 *   - identity.isSuperAdmin must come from the verified-token resolver upstream,
 *     never from req.body or a header. Do not add a body-driven admin override.
 *   - This handler does NOT validate coordinates: no range check on lat/lng and no
 *     Null-Island rejection. That is pre-existing behavior, preserved deliberately
 *     so the refactor stays observable; adding validation would change the API
 *     contract and needs its own authorized change (root AGENTS.md §3).
 * ============================================================
 */

import { sendSafeError } from '../http/sendSafeError.ts';
import type { RequestHandler } from 'express';
import type { App } from 'firebase-admin/app';
import type { AuthedRequest } from '../authGuard.ts';
import type {
  getFieldObservations as GetFieldObservations,
  saveFieldObservation as SaveFieldObservation,
} from '../../db/operations.ts';

export interface FieldObservationsRouteDependencies {
  getDb: () => any;
  getAdminApp: () => App | null;
  getFieldObservations: typeof GetFieldObservations;
  saveFieldObservation: typeof SaveFieldObservation;
}

/** GET /api/db/field-observations/:propertyId — list, scoped to the caller. */
export function createListFieldObservationsHandler(
  deps: FieldObservationsRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) return void sendSafeError(res, new Error('Firebase Admin not initialized'), { body: { error: 'Firebase Admin not initialized' } });

    const { propertyId } = req.params;

    try {
      // Bearer verify handled by requireAuth (Phase 2); ownership scoping via
      // RequesterScope (Phase C): super_admin sees all, others only own rows.
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const observations = await deps.getFieldObservations(String(propertyId), db, { uid: decodedToken.uid, isSuperAdmin: identity.isSuperAdmin });
      res.json(observations);
    } catch (err: any) {
      console.error('[API] Loading observations failed:', err);
      sendSafeError(res, err, { message: 'Failed to fetch field observations.' });
    }
  };
}

/** POST /api/db/field-observations/:propertyId — record a new observation. */
export function createSaveFieldObservationHandler(
  deps: FieldObservationsRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) return void sendSafeError(res, new Error('Firebase Admin not initialized'), { body: { error: 'Firebase Admin not initialized' } });
    const propertyId = String(req.params.propertyId);
    // No `?? {}` here on purpose: the original inline handler destructured req.body
    // unguarded, so a bodyless POST threw before the try block. Preserved exactly —
    // see CHANGE NOTES.
    const { observationText, riskRating, lat, lng } = req.body;

    // Bearer verify handled by requireAuth (Phase 2).
    try {
      const uid = (req as AuthedRequest).auth.decodedToken.uid;
      const email = (req as AuthedRequest).auth.decodedToken.email || '';
      const tenantId = (req as AuthedRequest).auth.identity.tenantId || '';

      const savedObservation = await deps.saveFieldObservation(propertyId, {
        userUid: uid,
        userEmail: email,
        observationText: observationText || '',
        riskRating: riskRating || 'low',
        lat: lat ? String(lat) : undefined,
        lng: lng ? String(lng) : undefined
      }, db, tenantId);

      res.json({ success: true, observation: savedObservation });
    } catch (err: any) {
      console.error('[API] Registering observation failed:', err);
      sendSafeError(res, err, { message: 'Failed to record field observation.' });
    }
  };
}
