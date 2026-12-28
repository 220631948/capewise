/**
 * ============================================================
 * FILE: src/server/routes/propertyNotesRoutes.ts
 * PURPOSE:
 *   Handler factories for the authenticated Keep-Like property-notes family
 *   (list, save, delete). Extracted verbatim from server.ts as a
 *   behavior-preserving modularization slice. URL, method, path params,
 *   validation limits, ownership checks, status codes, and error bodies are
 *   unchanged, and `requireAuth()` stays at the registration site in server.ts.
 *
 * RESPONSIBILITIES:
 *   - Fail closed with 500 when Firebase Admin or the Firestore handle is absent
 *   - List notes for a property, scoped by the caller's identity
 *     (super_admin sees all, everyone else only their own rows)
 *   - Save/update a note with title/content length caps and field defaults
 *   - Delete a note, refusing cross-user deletion with 403 and a missing note
 *     with 404 before anything is written
 *
 * ARCHITECTURE ROLE:
 *   Backend route module for the Express host in server.ts. Handlers are
 *   factories over explicit dependencies; registration and the auth guard stay
 *   inline in server.ts so middleware order is untouched and
 *   scripts/route-auth-parity.test.ts can keep asserting against real source
 *   that DELETE /api/db/property-notes/:noteId carries requireAuth().
 *
 * KEY ELEMENTS:
 *   - PropertyNotesRouteDependencies
 *   - createListPropertyNotesHandler, createSavePropertyNoteHandler,
 *     createDeletePropertyNoteHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - type-only: AuthedRequest from ../authGuard.ts, the three operations
 *     signatures from ../../db/operations.ts (erased at runtime, so importing
 *     this module never constructs a Firestore client)
 *   - injected at registration: getDb, getAdminApp, getPropertyNotes,
 *     savePropertyNote, deletePropertyNote
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated request; propertyId/noteId path param, note
 *   fields in the body for save.
 *   Output: note rows, the saved note, or { success: true }; 400/403/404/500
 *   JSON errors.
 *
 * CHANGE NOTES:
 *   - The admin/db guard runs BEFORE reading params on all three handlers, so a
 *     misconfigured server never reaches a query. getDb() is called first and
 *     both must be truthy — preserved exactly.
 *   - Ownership is enforced twice on purpose: read scoping is delegated to
 *     getPropertyNotes via { uid, isSuperAdmin }, and delete re-checks
 *     noteData.userUid itself because deletePropertyNote does not scope.
 *   - Save defaults: title 'Untitled Note', content '', color 'white',
 *     isPinned coerced with !!. The caps reject only when the field is a
 *     non-empty string (falsy title skips the check).
 *   - req.body ?? {} guards a bodyless POST.
 *
 * AI AGENT NOTES:
 *   - Do not drop requireAuth() from the registration site in server.ts — the
 *     parity test and the fail-closed contract both depend on it staying there.
 *   - Never widen the delete ownership check to compare email, and never treat
 *     a missing userUid as owner-match: `noteData?.userUid !== uid` denies.
 *   - identity.isSuperAdmin is the only elevation path; it comes from verified
 *     custom claims resolved upstream, not from the request body.
 * ============================================================
 */

import { sendSafeError } from '../http/sendSafeError.ts';
import type { RequestHandler } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import type { App } from 'firebase-admin/app';
import type {
  getPropertyNotes as GetPropertyNotes,
  savePropertyNote as SavePropertyNote,
  deletePropertyNote as DeletePropertyNote,
} from '../../db/operations.ts';

export interface PropertyNotesRouteDependencies {
  getDb: () => any;
  getAdminApp: () => App | null;
  getPropertyNotes: typeof GetPropertyNotes;
  savePropertyNote: typeof SavePropertyNote;
  deletePropertyNote: typeof DeletePropertyNote;
}

/** GET /api/db/property-notes/:propertyId — list, scoped to the caller. */
export function createListPropertyNotesHandler(
  deps: PropertyNotesRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) return void sendSafeError(res, new Error('Firebase Admin not initialized'), { body: { error: 'Firebase Admin not initialized' } });

    const { propertyId } = req.params;

    try {
      // Bearer verify handled by requireAuth (Phase 2); ownership scoping via
      // RequesterScope (Phase C): super_admin sees all, others only own rows.
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const notes = await deps.getPropertyNotes(String(propertyId), db, { uid: decodedToken.uid, isSuperAdmin: identity.isSuperAdmin });
      res.json(notes);
    } catch (err: any) {
      console.error('[API] Fetching notes failed:', err);
      sendSafeError(res, err, { message: 'Failed to load property notes.' });
    }
  };
}

/** POST /api/db/property-notes/:propertyId — create or update a note. */
export function createSavePropertyNoteHandler(
  deps: PropertyNotesRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) return void sendSafeError(res, new Error('Firebase Admin not initialized'), { body: { error: 'Firebase Admin not initialized' } });
    const propertyId = String(req.params.propertyId);
    const { title, content, color, isPinned } = req.body ?? {};

    if (title && typeof title === 'string' && title.length > 200) {
      return res.status(400).json({ error: 'Note title too long (max 200 characters).' });
    }
    if (content && typeof content === 'string' && content.length > 10000) {
      return res.status(400).json({ error: 'Note content too long (max 10000 characters).' });
    }

    // Bearer verify handled by requireAuth (Phase 2).
    try {
      const uid = (req as AuthedRequest).auth.decodedToken.uid;
      const email = (req as AuthedRequest).auth.decodedToken.email || '';
      const tenantId = (req as AuthedRequest).auth.identity.tenantId || '';

      const savedNote = await deps.savePropertyNote(propertyId, {
        userUid: uid,
        userEmail: email,
        title: title || 'Untitled Note',
        content: content || '',
        color: color || 'white',
        isPinned: !!isPinned
      }, db, tenantId);

      res.json({ success: true, note: savedNote });
    } catch (err: any) {
      console.error('[API] Saving note failed:', err);
      sendSafeError(res, err, { message: 'Failed to save property note.' });
    }
  };
}

/** DELETE /api/db/property-notes/:noteId — owner-only, super_admin exempt. */
export function createDeletePropertyNoteHandler(
  deps: PropertyNotesRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) return void sendSafeError(res, new Error('Firebase Admin not initialized'), { body: { error: 'Firebase Admin not initialized' } });

    const noteId = String(req.params.noteId);

    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const isSuper = identity.isSuperAdmin;

      const noteDoc = await db.collection('property_notes').doc(noteId).get();
      if (!noteDoc.exists) {
        return res.status(404).json({ error: 'Property note not found' });
      }
      const noteData = noteDoc.data();
      if (!isSuper && noteData?.userUid !== decodedToken.uid) {
        return res.status(403).json({ error: 'Forbidden: Cannot delete property note belonging to another user' });
      }

      await deps.deletePropertyNote(noteId, db);
      res.json({ success: true });
    } catch (err: any) {
      console.error('[API] Note deletion failed:', err);
      sendSafeError(res, err, { message: 'Failed to delete note.' });
    }
  };
}
