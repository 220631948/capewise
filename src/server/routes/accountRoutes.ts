/**
 * ============================================================
 * FILE: src/server/routes/accountRoutes.ts
 * PURPOSE:
 *   Self-serve POPIA personal data export (GET /api/account/export),
 *   account deletion pre-flight checks (GET /api/account/deletion-preflight),
 *   and immediate re-authenticated account deletion (DELETE /api/account) route
 *   handlers for CapeWise authenticated users.
 *
 * RESPONSIBILITIES:
 *   - Compile a strictly uid-scoped JSON archive covering users/{uid},
 *     user_profiles/{uid}, layer_preferences/{uid}, saved_projects,
 *     bookmarks, watchlists, user-linked support_tickets, and users/{uid}/
 *     Azure Blob metadata inventory
 *   - Evaluate pre-flight deletion blockers (SOLE_WORKSPACE_ADMIN and
 *     ACTIVE_PAID_SUBSCRIPTION) for the authenticated user's tenant
 *   - Enforce recent authentication (auth_time <= 5 minutes) and pre-flight
 *     blockers (HTTP 409) before executing account deletion
 *   - Atomically and idempotently remove users/{uid} and decrement
 *     tenants/{tenantId}.currentUsers (clamped at 0) in a Firestore transaction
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
 *   - createAccountDeletionPreflightHandler(deps)
 *   - createAccountDeleteHandler(deps)
 *
 * DEPENDENCIES:
 *   - express (type imports only)
 *   - @/server/authGuard (AuthedRequest type)
 *   - @/services/billing/planCatalog (PLAN_CATALOG)
 *   - @/services/billing/types (isPlanTier)
 *
 * DATA FLOW:
 *   Input: Authenticated Express request (req.auth.decodedToken)
 *   Output:
 *     GET /api/account/export -> downloadable JSON attachment (Cache-Control: no-store)
 *     GET /api/account/deletion-preflight -> JSON pre-flight blocker status (Cache-Control: no-store)
 *     DELETE /api/account -> JSON summary of deleted resources or 403/409/500 structured error
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Parallelized independent cleanup stages with Promise.allSettled,
 *     replaced serial per-document collection deletes with paginated 500-op
 *     Firestore WriteBatch commits, and added runBoundedAsyncPool for bounded
 *     storage deletion concurrency.
 *   - 2026-12-31: Added GET /api/account/deletion-preflight, HTTP 409 blocker
 *     enforcement for SOLE_WORKSPACE_ADMIN and ACTIVE_PAID_SUBSCRIPTION, and
 *     atomic transactional decrement of tenants/{tenantId}.currentUsers.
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
import { PLAN_CATALOG } from '../../services/billing/planCatalog';
import { isPlanTier } from '../../services/billing/types';

export type AccountRouteHandler = (req: Request, res: Response) => Promise<Response>;

export const RECENT_AUTH_WINDOW_SECONDS = 5 * 60;
export const FIRESTORE_DELETE_BATCH_SIZE = 500;
export const STORAGE_DELETE_CONCURRENCY = 10;

const WORKSPACE_ADMIN_ROLES = new Set(['tenant_admin', 'owner']);

export type AccountDeletionBlockerCode = 'SOLE_WORKSPACE_ADMIN' | 'ACTIVE_PAID_SUBSCRIPTION';

export interface AccountDeletionBlocker {
  code: AccountDeletionBlockerCode;
  title: string;
  message: string;
  remediationPath: '/app/team' | '/app/services/billing';
  remediationLabel: string;
  planId?: string;
  planName?: string;
  billingCycle?: string;
}

export interface AccountDeletionPreflightResult {
  canDelete: boolean;
  blockers: AccountDeletionBlocker[];
}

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

export interface FirestoreDocRefLike {
  get: () => Promise<FirestoreDocSnapLike>;
  delete: () => Promise<unknown>;
  update?: (data: Record<string, unknown>) => Promise<unknown>;
}

export interface FirestoreQueryLike {
  select: (...fields: string[]) => FirestoreQueryLike;
  limit: (limit: number) => FirestoreQueryLike;
  get: () => Promise<FirestoreQuerySnapLike>;
}

export interface FirestoreWriteBatchLike {
  delete: (docRef: { delete: () => Promise<unknown> }) => unknown;
  commit: () => Promise<unknown>;
}

export interface FirestoreTransactionLike {
  get: (docRef: FirestoreDocRefLike) => Promise<FirestoreDocSnapLike>;
  delete: (docRef: FirestoreDocRefLike) => unknown;
  update: (docRef: FirestoreDocRefLike, data: Record<string, unknown>) => unknown;
}

export interface FirestoreDbLike {
  collection: (name: string) => {
    doc: (id: string) => FirestoreDocRefLike;
    where: (field: string, op: '==', value: string) => FirestoreQueryLike;
  };
  batch: () => FirestoreWriteBatchLike;
  runTransaction: <T>(updateFunction: (transaction: FirestoreTransactionLike) => Promise<T>) => Promise<T>;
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

export async function runBoundedAsyncPool<T, R>(
  items: Iterable<T> | AsyncIterable<T>,
  worker: (item: T) => Promise<R>,
  concurrency: number = STORAGE_DELETE_CONCURRENCY,
): Promise<R[]> {
  const limit = Math.max(1, Math.floor(concurrency));
  const results: R[] = [];
  const inFlight = new Set<Promise<void>>();
  let firstError: unknown = null;
  let hasError = false;

  try {
    for await (const item of items) {
      if (hasError) break;
      const task = Promise.resolve()
        .then(() => worker(item))
        .then(
          (res) => {
            results.push(res);
          },
          (err: unknown) => {
            if (!hasError) {
              hasError = true;
              firstError = err;
            }
          },
        )
        .finally(() => {
          inFlight.delete(task);
        });

      inFlight.add(task);
      if (inFlight.size >= limit) {
        await Promise.race(inFlight);
      }
    }
  } finally {
    await Promise.all(inFlight);
  }

  if (hasError) {
    throw firstError;
  }
  return results;
}

async function deleteOwnedCollectionDocs(
  db: FirestoreDbLike,
  collectionName: string,
  ownerField: string,
  uid: string,
): Promise<number> {
  const pageQuery = db
    .collection(collectionName)
    .where(ownerField, '==', uid)
    .select()
    .limit(FIRESTORE_DELETE_BATCH_SIZE);

  let deleted = 0;
  while (true) {
    const snap = await pageQuery.get();
    if (!snap || snap.empty || !Array.isArray(snap.docs) || snap.docs.length === 0) {
      break;
    }

    const batch = db.batch();
    for (const docSnap of snap.docs) {
      batch.delete(docSnap.ref);
    }
    await batch.commit();
    deleted += snap.docs.length;

    if (snap.docs.length < FIRESTORE_DELETE_BATCH_SIZE) {
      break;
    }
  }
  return deleted;
}

function resolvePlanDisplayName(planId: string): string {
  if (isPlanTier(planId)) {
    return PLAN_CATALOG[planId].name;
  }
  return planId;
}

export async function evaluateAccountDeletionPreflight(
  db: FirestoreDbLike,
  uid: string,
): Promise<AccountDeletionPreflightResult> {
  const blockers: AccountDeletionBlocker[] = [];
  const userSnap = await db.collection('users').doc(uid).get();
  if (!userSnap || !userSnap.exists) {
    return { canDelete: true, blockers };
  }

  const userData = userSnap.data() ?? {};
  const tenantId = typeof userData.tenantId === 'string' ? userData.tenantId.trim() : '';
  if (!tenantId) {
    return { canDelete: true, blockers };
  }

  const userRole = typeof userData.role === 'string' ? userData.role.trim() : '';
  const membersSnap = await db.collection('users').where('tenantId', '==', tenantId).get();
  const otherMembers =
    membersSnap && !membersSnap.empty && Array.isArray(membersSnap.docs)
      ? membersSnap.docs.filter((docSnap) => docSnap.id !== uid)
      : [];

  if (WORKSPACE_ADMIN_ROLES.has(userRole) && otherMembers.length > 0) {
    const hasAnotherAdmin = otherMembers.some((docSnap) => {
      const role = docSnap.data()?.role;
      return typeof role === 'string' && WORKSPACE_ADMIN_ROLES.has(role.trim());
    });

    if (!hasAnotherAdmin) {
      blockers.push({
        code: 'SOLE_WORKSPACE_ADMIN',
        title: 'Assign another workspace admin first',
        message:
          'You are the only workspace administrator for a team with other active members. Promote another teammate to Workspace Admin before deleting your account.',
        remediationPath: '/app/team',
        remediationLabel: 'Manage Team Roles',
      });
    }
  }

  if (otherMembers.length === 0) {
    const subSnap = await db.collection('subscriptions').doc(tenantId).get();
    if (subSnap && subSnap.exists) {
      const subData = subSnap.data() ?? {};
      const planId = typeof subData.planId === 'string' ? subData.planId.trim() : '';
      const status = typeof subData.status === 'string' ? subData.status.trim() : '';
      const cancelAtPeriodEnd = subData.cancelAtPeriodEnd === true;

      if (planId && planId !== 'free' && status === 'active' && !cancelAtPeriodEnd) {
        const planName = resolvePlanDisplayName(planId);
        const billingCycle =
          typeof subData.billingCycle === 'string' && subData.billingCycle.trim()
            ? subData.billingCycle.trim()
            : undefined;
        blockers.push({
          code: 'ACTIVE_PAID_SUBSCRIPTION',
          title: `Cancel your ${planName} subscription first`,
          message: `Your workspace is on an active ${planName} plan with recurring PayFast billing. Cancel your subscription in Billing before deleting your account so you are not charged again.`,
          remediationPath: '/app/services/billing',
          remediationLabel: 'Go to Billing to Cancel Plan',
          planId,
          planName,
          ...(billingCycle ? { billingCycle } : {}),
        });
      }
    }
  }

  return {
    canDelete: blockers.length === 0,
    blockers,
  };
}

async function deleteUserDocAndDecrementTenantSeat(
  db: FirestoreDbLike,
  uid: string,
): Promise<{ userDocDeleted: boolean; tenantSeatDecremented: boolean }> {
  return db.runTransaction(async (tx) => {
    const userRef = db.collection('users').doc(uid);
    const userSnap = await tx.get(userRef);
    if (!userSnap || !userSnap.exists) {
      return { userDocDeleted: false, tenantSeatDecremented: false };
    }

    const userData = userSnap.data() ?? {};
    const tenantId = typeof userData.tenantId === 'string' ? userData.tenantId.trim() : '';
    const tenantRef = tenantId ? db.collection('tenants').doc(tenantId) : null;
    const tenantSnap = tenantRef ? await tx.get(tenantRef) : null;

    tx.delete(userRef);

    let tenantSeatDecremented = false;
    if (tenantRef && tenantSnap && tenantSnap.exists) {
      const rawCurrent = tenantSnap.data()?.currentUsers;
      const currentUsers = typeof rawCurrent === 'number' && Number.isFinite(rawCurrent) ? rawCurrent : 0;
      const nextUsers = Math.max(0, currentUsers - 1);
      tx.update(tenantRef, { currentUsers: nextUsers });
      tenantSeatDecremented = true;
    }

    return { userDocDeleted: true, tenantSeatDecremented };
  });
}

export function createAccountDeletionPreflightHandler(deps: AccountRoutesDeps): AccountRouteHandler {
  const log = deps.logger ?? console;

  return async (req: Request, res: Response) => {
    try {
      const uid = (req as AuthedRequest).auth?.decodedToken?.uid;
      if (!uid) {
        return res.status(401).json({
          success: false,
          code: 'UNAUTHENTICATED',
          error: 'Authentication required to check account deletion eligibility.',
        });
      }

      const db = deps.getDb();
      if (!db) {
        return res.status(503).json({
          success: false,
          code: 'ACCOUNT_STORE_UNAVAILABLE',
          error: 'Account service is temporarily unavailable.',
        });
      }

      const preflight = await evaluateAccountDeletionPreflight(db, uid);
      res.setHeader('Cache-Control', 'no-store');

      // PII discipline: log only non-PII blocker count/codes.
      log.log(
        `[ACCOUNT] deletion preflight checked canDelete=${preflight.canDelete} blockers=${preflight.blockers.map((b) => b.code).join(',') || 'none'}`,
      );

      return res.status(200).json({
        success: true,
        canDelete: preflight.canDelete,
        blockers: preflight.blockers,
      });
    } catch (err: unknown) {
      log.error('[ACCOUNT] deletion preflight failed:', err instanceof Error ? err.message : 'unknown error');
      return res.status(500).json({
        success: false,
        code: 'ACCOUNT_PREFLIGHT_FAILED',
        error: 'Unable to check billing and workspace eligibility right now. Please try again shortly.',
      });
    }
  };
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

      // Enforce server-side billing and sole-admin blockers before any destructive cleanup.
      const preflight = await evaluateAccountDeletionPreflight(db, uid);
      if (preflight.blockers.length > 0) {
        const primaryCode =
          preflight.blockers.length === 1 ? preflight.blockers[0].code : 'ACCOUNT_DELETION_BLOCKED';
        log.warn(
          `[ACCOUNT] account deletion blocked blockers=${preflight.blockers.map((b) => b.code).join(',')}`,
        );
        return res.status(409).json({
          success: false,
          code: primaryCode,
          error: preflight.blockers[0].message,
          canDelete: false,
          blockers: preflight.blockers,
        });
      }

      const failedSteps: string[] = [];
      const summary = {
        firestoreDocsDeleted: 0,
        tenantSeatDecremented: false,
        savedProjectsDeleted: 0,
        bookmarksDeleted: 0,
        watchlistsDeleted: 0,
        azureBlobsDeleted: 0,
        avatarsDeleted: 0,
        authDeleted: false,
      };

      // Steps 1-4: Launch all 8 independent Firestore and storage cleanup units concurrently.
      // users/{uid} removal and tenants/{tenantId}.currentUsers decrement remain atomic and idempotent.
      const [
        usersResult,
        userProfilesResult,
        layerPreferencesResult,
        savedProjectsResult,
        bookmarksResult,
        watchlistsResult,
        azureBlobsResult,
        firebaseAvatarsResult,
      ] = await Promise.allSettled([
        deleteUserDocAndDecrementTenantSeat(db, uid),
        deleteDocIfExists(db, 'user_profiles', uid),
        deleteDocIfExists(db, 'layer_preferences', uid),
        deleteOwnedCollectionDocs(db, 'saved_projects', 'ownerUid', uid),
        deleteOwnedCollectionDocs(db, 'bookmarks', 'ownerUid', uid),
        deleteOwnedCollectionDocs(db, 'watchlists', 'ownerUid', uid),
        deps.purgeUserBlobs(uid),
        deps.purgeUserAvatars(uid),
      ]);

      if (usersResult.status === 'fulfilled') {
        if (usersResult.value.userDocDeleted) summary.firestoreDocsDeleted += 1;
        summary.tenantSeatDecremented = usersResult.value.tenantSeatDecremented;
      } else {
        failedSteps.push('firestore:users');
      }

      if (userProfilesResult.status === 'fulfilled') {
        if (userProfilesResult.value) summary.firestoreDocsDeleted += 1;
      } else {
        failedSteps.push('firestore:user_profiles');
      }

      if (layerPreferencesResult.status === 'fulfilled') {
        if (layerPreferencesResult.value) summary.firestoreDocsDeleted += 1;
      } else {
        failedSteps.push('firestore:layer_preferences');
      }

      if (savedProjectsResult.status === 'fulfilled') {
        summary.savedProjectsDeleted = savedProjectsResult.value;
      } else {
        failedSteps.push('firestore:saved_projects');
      }

      if (bookmarksResult.status === 'fulfilled') {
        summary.bookmarksDeleted = bookmarksResult.value;
      } else {
        failedSteps.push('firestore:bookmarks');
      }

      if (watchlistsResult.status === 'fulfilled') {
        summary.watchlistsDeleted = watchlistsResult.value;
      } else {
        failedSteps.push('firestore:watchlists');
      }

      if (azureBlobsResult.status === 'fulfilled') {
        summary.azureBlobsDeleted = azureBlobsResult.value.deletedCount;
      } else {
        failedSteps.push('storage:azure_blobs');
      }

      if (firebaseAvatarsResult.status === 'fulfilled') {
        summary.avatarsDeleted = firebaseAvatarsResult.value.deletedCount;
      } else {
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
