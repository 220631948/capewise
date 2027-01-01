/**
 * ============================================================
 * FILE: src/server/routes/accountRoutes.ts
 * PURPOSE:
 *   Self-serve POPIA personal data export (GET /api/account/export) and
 *   immediate re-authenticated account deletion (DELETE /api/account) route
 *   handlers for CapeWise authenticated users.
 *
 * RESPONSIBILITIES:
 *   - Compile a strictly uid-scoped JSON archive covering users/{uid},
 *     user_profiles/{uid}, layer_preferences/{uid}, saved_projects,
 *     bookmarks, watchlists, user-linked support_tickets, and users/{uid}/
 *     Azure Blob metadata inventory
 *   - Enforce recent authentication (auth_time <= 5 minutes) before executing
 *     account deletion
 *   - Idempotently purge Firestore user documents, user-owned collections,
 *     Azure Blob users/{uid}/ files, Firebase Storage avatars/{uid}/ objects,
 *     revoke refresh tokens, and delete the Firebase Auth user
 *   - Preserve PII log discipline: never log emails, tokens, or exported payloads
 *
 * ARCHITECTURE ROLE:
 *   Pure dependency-injected Express handler module mounted in server.ts
 *   behind accountLimiter and inline requireAuth().
 *
 * KEY ELEMENTS:
 *   - RECENT_AUTH_WINDOW_SECONDS (300)
 *   - createAccountExportHandler(deps)
 *   - createAccountDeleteHandler(deps)
 *
 * DEPENDENCIES:
 *   - express (type imports only)
 *   - @/server/authGuard (AuthedRequest type)
 *
 * DATA FLOW:
 *   Input: Authenticated Express request (req.auth.decodedToken)
 *   Output:
 *     GET /api/account/export -> downloadable JSON attachment (Cache-Control: no-store)
 *     DELETE /api/account -> JSON summary of deleted resources or 403/500 structured error
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created self-serve POPIA export and re-authenticated account
 *     deletion handlers to align runtime behavior with PrivacyPage.tsx.
 *
 * AI AGENT NOTES:
 *   - Never accept a caller-supplied uid from query/body; always derive uid
 *     from req.auth.decodedToken.uid set by requireAuth().
 *   - Never log email addresses, tokens, or exported record payloads.
 * ============================================================
 */

import type { Request, Response } from 'express';
import type { AuthedRequest } from '../authGuard';

export type AccountRouteHandler = (req: Request, res: Response) => Promise<Response>;

export const RECENT_AUTH_WINDOW_SECONDS = 5 * 60;

export interface AccountBlobItem {
  name: string;
  sizeBytes: number | null;
  contentType: string | null;
  lastModified: string | null;
}

export interface AccountExportArchive {
  schemaVersion: '1.0';
  exportedAt: string;
  uid: string;
  account: Record<string, unknown> | null;
  profile: Record<string, unknown> | null;
  layerPreferences: Record<string, unknown> | null;
  savedProjects: Array<Record<string, unknown>>;
  bookmarks: Array<Record<string, unknown>>;
  watchlists: Array<Record<string, unknown>>;
  supportTickets: Array<Record<string, unknown>>;
  uploadedFiles: AccountBlobItem[];
}

export interface FirestoreDocSnapLike {
  id: string;
  exists: boolean;
  ref?: { delete: () => Promise<unknown> };
  data: () => Record<string, unknown> | undefined;
}

export interface FirestoreQuerySnapLike {
  empty: boolean;
  docs: Array<{
    id: string;
    ref: { delete: () => Promise<unknown> };
    data: () => Record<string, unknown>;
  }>;
}

export interface FirestoreDbLike {
  collection: (name: string) => {
    doc: (id: string) => {
      get: () => Promise<FirestoreDocSnapLike>;
      delete: () => Promise<unknown>;
    };
    where: (field: string, op: '==', value: string) => {
      get: () => Promise<FirestoreQuerySnapLike>;
    };
  };
}

export interface AdminAuthLike {
  revokeRefreshTokens: (uid: string) => Promise<void>;
  deleteUser: (uid: string) => Promise<void>;
}

export interface AccountRoutesDeps {
  getDb: () => FirestoreDbLike | null;
  getAdminAuth: () => AdminAuthLike | null;
  listUserBlobs: (uid: string) => Promise<AccountBlobItem[]>;
  purgeUserBlobs: (uid: string) => Promise<{ deletedCount: number; configured: boolean }>;
  purgeUserAvatars: (uid: string) => Promise<{ deletedCount: number; configured: boolean }>;
  nowSeconds?: () => number;
  logger?: Pick<Console, 'log' | 'warn' | 'error'>;
}

function serializeValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    const maybeTimestamp = value as { toDate?: () => Date; _seconds?: number; seconds?: number };
    if (typeof maybeTimestamp.toDate === 'function') {
      try {
        return maybeTimestamp.toDate().toISOString();
      } catch {
        return null;
      }
    }
    if (Array.isArray(value)) {
      return value.map((item) => serializeValue(item));
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = serializeValue(v);
    }
    return out;
  }
  return value;
}

function serializeDocData(snap: FirestoreDocSnapLike): Record<string, unknown> | null {
  if (!snap || !snap.exists) return null;
  const raw = snap.data();
  if (!raw) return null;
  return serializeValue({ id: snap.id, ...raw }) as Record<string, unknown>;
}

function serializeQueryDocs(snap: FirestoreQuerySnapLike): Array<Record<string, unknown>> {
  if (!snap || snap.empty || !Array.isArray(snap.docs)) return [];
  return snap.docs.map((docSnap) => serializeValue({ id: docSnap.id, ...docSnap.data() }) as Record<string, unknown>);
}

async function deleteDocIfExists(db: FirestoreDbLike, collectionName: string, docId: string): Promise<boolean> {
  try {
    await db.collection(collectionName).doc(docId).delete();
    return true;
  } catch (err: unknown) {
    const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
    if (code === '5' || code === 'not-found' || /NOT_FOUND/i.test(String(err))) {
      return false;
    }
    throw err;
  }
}

async function deleteOwnedCollectionDocs(
  db: FirestoreDbLike,
  collectionName: string,
  ownerField: string,
  uid: string,
): Promise<number> {
  const snap = await db.collection(collectionName).where(ownerField, '==', uid).get();
  if (!snap || snap.empty || !Array.isArray(snap.docs)) return 0;

  let deleted = 0;
  for (const docSnap of snap.docs) {
    await docSnap.ref.delete();
    deleted += 1;
  }
  return deleted;
}

export function createAccountExportHandler(deps: AccountRoutesDeps): AccountRouteHandler {
  const log = deps.logger ?? console;

  return async (req: Request, res: Response) => {
    try {
      const uid = (req as AuthedRequest).auth?.decodedToken?.uid;
      if (!uid) {
        return res.status(401).json({
          success: false,
          code: 'UNAUTHENTICATED',
          error: 'Authentication required to export account data.',
        });
      }

      const db = deps.getDb();
      if (!db) {
        return res.status(503).json({
          success: false,
          code: 'ACCOUNT_STORE_UNAVAILABLE',
          error: 'Account data store is temporarily unavailable.',
        });
      }

      const [
        userSnap,
        profileSnap,
        layerPrefsSnap,
        projectsSnap,
        bookmarksSnap,
        watchlistsSnap,
        ticketsSnap,
        uploadedFiles,
      ] = await Promise.all([
        db.collection('users').doc(uid).get(),
        db.collection('user_profiles').doc(uid).get(),
        db.collection('layer_preferences').doc(uid).get(),
        db.collection('saved_projects').where('ownerUid', '==', uid).get(),
        db.collection('bookmarks').where('ownerUid', '==', uid).get(),
        db.collection('watchlists').where('ownerUid', '==', uid).get(),
        db.collection('support_tickets').where('uid', '==', uid).get(),
        deps.listUserBlobs(uid).catch(() => [] as AccountBlobItem[]),
      ]);

      const exportedAt = new Date().toISOString();
      const archive: AccountExportArchive = {
        schemaVersion: '1.0',
        exportedAt,
        uid,
        account: serializeDocData(userSnap),
        profile: serializeDocData(profileSnap),
        layerPreferences: serializeDocData(layerPrefsSnap),
        savedProjects: serializeQueryDocs(projectsSnap),
        bookmarks: serializeQueryDocs(bookmarksSnap),
        watchlists: serializeQueryDocs(watchlistsSnap),
        supportTickets: serializeQueryDocs(ticketsSnap),
        uploadedFiles,
      };

      const dateSlug = exportedAt.slice(0, 10);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="capewise-data-export-${dateSlug}.json"`);
      res.setHeader('Cache-Control', 'no-store');

      // PII discipline: log only record counts, never email, tokens, or archive content.
      log.log(
        `[ACCOUNT] POPIA data export compiled projects=${archive.savedProjects.length} bookmarks=${archive.bookmarks.length} watchlists=${archive.watchlists.length} tickets=${archive.supportTickets.length} files=${archive.uploadedFiles.length}`,
      );

      return res.status(200).send(JSON.stringify(archive, null, 2));
    } catch (err: unknown) {
      log.error('[ACCOUNT] POPIA data export failed:', err instanceof Error ? err.message : 'unknown error');
      return res.status(500).json({
        success: false,
        code: 'ACCOUNT_EXPORT_FAILED',
        error: 'Unable to compile your data export right now. Please try again shortly.',
      });
    }
  };
}

export function createAccountDeleteHandler(deps: AccountRoutesDeps): AccountRouteHandler {
  const log = deps.logger ?? console;
  const nowSeconds = deps.nowSeconds ?? (() => Math.floor(Date.now() / 1000));

  return async (req: Request, res: Response) => {
    try {
      const decoded = (req as AuthedRequest).auth?.decodedToken;
      const uid = decoded?.uid;
      if (!uid) {
        return res.status(401).json({
          success: false,
          code: 'UNAUTHENTICATED',
          error: 'Authentication required to delete your account.',
        });
      }

      const authTime = typeof decoded.auth_time === 'number' ? decoded.auth_time : 0;
      const ageSeconds = nowSeconds() - authTime;
      if (!authTime || ageSeconds < 0 || ageSeconds > RECENT_AUTH_WINDOW_SECONDS) {
        return res.status(403).json({
          success: false,
          code: 'REAUTH_REQUIRED',
          error: 'Recent sign-in required. Please re-authenticate and confirm account deletion again.',
        });
      }

      const db = deps.getDb();
      const adminAuth = deps.getAdminAuth();
      if (!db || !adminAuth) {
        return res.status(503).json({
          success: false,
          code: 'ACCOUNT_DELETE_UNAVAILABLE',
          error: 'Account deletion service is temporarily unavailable.',
        });
      }

      const failedSteps: string[] = [];
      const summary = {
        firestoreDocsDeleted: 0,
        savedProjectsDeleted: 0,
        bookmarksDeleted: 0,
        watchlistsDeleted: 0,
        azureBlobsDeleted: 0,
        avatarsDeleted: 0,
        authDeleted: false,
      };

      // Step 1: Remove primary user documents (idempotent).
      for (const collectionName of ['users', 'user_profiles', 'layer_preferences'] as const) {
        try {
          const removed = await deleteDocIfExists(db, collectionName, uid);
          if (removed) summary.firestoreDocsDeleted += 1;
        } catch {
          failedSteps.push(`firestore:${collectionName}`);
        }
      }

      // Step 2: Remove user-owned collections (idempotent).
      try {
        summary.savedProjectsDeleted = await deleteOwnedCollectionDocs(db, 'saved_projects', 'ownerUid', uid);
      } catch {
        failedSteps.push('firestore:saved_projects');
      }
      try {
        summary.bookmarksDeleted = await deleteOwnedCollectionDocs(db, 'bookmarks', 'ownerUid', uid);
      } catch {
        failedSteps.push('firestore:bookmarks');
      }
      try {
        summary.watchlistsDeleted = await deleteOwnedCollectionDocs(db, 'watchlists', 'ownerUid', uid);
      } catch {
        failedSteps.push('firestore:watchlists');
      }

      // Step 3: Purge private Azure Blob uploads under users/{uid}/.
      try {
        const blobResult = await deps.purgeUserBlobs(uid);
        summary.azureBlobsDeleted = blobResult.deletedCount;
      } catch {
        failedSteps.push('storage:azure_blobs');
      }

      // Step 4: Purge Firebase Storage avatars under avatars/{uid}/.
      try {
        const avatarResult = await deps.purgeUserAvatars(uid);
        summary.avatarsDeleted = avatarResult.deletedCount;
      } catch {
        failedSteps.push('storage:firebase_avatars');
      }

      // Do not delete Auth credentials if storage or Firestore cleanup partially failed,
      // so the caller can safely retry without leaving orphaned data or credentials.
      if (failedSteps.length > 0) {
        log.error(`[ACCOUNT] account deletion partial failure steps=${failedSteps.join(',')}`);
        return res.status(500).json({
          success: false,
          code: 'PARTIAL_CLEANUP_FAILURE',
          error: 'Some account data could not be removed automatically. Please retry or contact support.',
          failedSteps,
          summary,
        });
      }

      // Step 5: Revoke refresh tokens and delete the Firebase Auth user (idempotent).
      try {
        await adminAuth.revokeRefreshTokens(uid);
      } catch (err: unknown) {
        const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
        if (code !== 'auth/user-not-found') {
          log.warn('[ACCOUNT] refresh token revocation warning before user delete');
        }
      }

      try {
        await adminAuth.deleteUser(uid);
        summary.authDeleted = true;
      } catch (err: unknown) {
        const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
        if (code === 'auth/user-not-found') {
          summary.authDeleted = true;
        } else {
          log.error('[ACCOUNT] Firebase Auth deleteUser failed');
          return res.status(500).json({
            success: false,
            code: 'PARTIAL_CLEANUP_FAILURE',
            error: 'Account records were removed, but sign-in credential deletion failed. Please retry.',
            failedSteps: ['auth:delete_user'],
            summary,
          });
        }
      }

      // PII discipline: log only non-PII deletion counts.
      log.log(
        `[ACCOUNT] account deletion completed docs=${summary.firestoreDocsDeleted} projects=${summary.savedProjectsDeleted} bookmarks=${summary.bookmarksDeleted} watchlists=${summary.watchlistsDeleted} blobs=${summary.azureBlobsDeleted} avatars=${summary.avatarsDeleted}`,
      );

      return res.status(200).json({
        success: true,
        deleted: true,
        summary,
      });
    } catch (err: unknown) {
      log.error('[ACCOUNT] account deletion failed:', err instanceof Error ? err.message : 'unknown error');
      return res.status(500).json({
        success: false,
        code: 'ACCOUNT_DELETE_FAILED',
        error: 'Unable to complete account deletion right now. Please try again shortly.',
      });
    }
  };
}
