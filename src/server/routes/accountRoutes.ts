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
 *     user_profiles/{uid}, layer_preferences/{uid}, tenant-scoped saved_projects
 *     and bookmarks (current tenant or personal records), watchlists,
 *     user-linked support_tickets, and users/{uid}/ Azure Blob metadata inventory
 *   - Evaluate pre-flight deletion blockers (SOLE_WORKSPACE_ADMIN and
 *     ACTIVE_PAID_SUBSCRIPTION) for the authenticated user's tenant
 *   - Enforce recent authentication (auth_time <= 5 minutes) and pre-flight
 *     blockers (HTTP 409) before executing account deletion
 *   - Atomically and idempotently remove users/{uid} and decrement
 *     tenants/{tenantId}.currentUsers (clamped at 0) in a Firestore transaction
 *   - Preserve shared multi-member tenant saved_projects and bookmarks by
 *     reassigning ownerUid to a surviving workspace admin (or surviving member)
 *     while deleting personal or solo-tenant records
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
 *   - 2027-01-01: Reassign shared multi-member tenant saved_projects and
 *     bookmarks to a surviving tenant member on account deletion instead of
 *     deleting them, and scope account export saved_projects/bookmarks to the
 *     user's current tenant or personal records.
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
    ref: {
      delete: () => Promise<unknown>;
      update?: (data: Record<string, unknown>) => Promise<unknown>;
    };
    data: () => Record<string, unknown>;
  }>;
}

export interface FirestoreDocRefLike {
  get: () => Promise<FirestoreDocSnapLike>;
  delete: () => Promise<unknown>;
  update?: (data: Record<string, unknown>) => Promise<unknown>;
}

export interface FirestoreTransactionLike {
  get: (docRef: FirestoreDocRefLike) => Promise<FirestoreDocSnapLike>;
  delete: (docRef: FirestoreDocRefLike) => unknown;
  update: (docRef: FirestoreDocRefLike, data: Record<string, unknown>) => unknown;
}

export interface FirestoreDbLike {
  collection: (name: string) => {
    doc: (id: string) => FirestoreDocRefLike;
    where: (field: string, op: '==', value: string) => {
      get: () => Promise<FirestoreQuerySnapLike>;
    };
  };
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

function isRecordInExportScope(
  docData: Record<string, unknown>,
  uid: string,
  currentTenantId: string,
): boolean {
  const docTenantId = typeof docData.tenantId === 'string' ? docData.tenantId.trim() : '';
  if (!docTenantId || docTenantId === uid) {
    return true;
  }
  return currentTenantId !== '' && docTenantId === currentTenantId;
}

function serializeScopedQueryDocs(
  snap: FirestoreQuerySnapLike,
  uid: string,
  currentTenantId: string,
): Array<Record<string, unknown>> {
  if (!snap || snap.empty || !Array.isArray(snap.docs)) return [];
  return snap.docs
    .filter((docSnap) => isRecordInExportScope(docSnap.data() ?? {}, uid, currentTenantId))
    .map((docSnap) => serializeValue({ id: docSnap.id, ...docSnap.data() }) as Record<string, unknown>);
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

async function resolveTenantSuccessorUid(
  db: FirestoreDbLike,
  tenantId: string,
  departingUid: string,
  cache: Map<string, string | null>,
): Promise<string | null> {
  if (cache.has(tenantId)) {
    return cache.get(tenantId) ?? null;
  }

  const membersSnap = await db.collection('users').where('tenantId', '==', tenantId).get();
  const survivingMembers =
    membersSnap && !membersSnap.empty && Array.isArray(membersSnap.docs)
      ? membersSnap.docs.filter((docSnap) => docSnap.id !== departingUid)
      : [];

  if (survivingMembers.length === 0) {
    cache.set(tenantId, null);
    return null;
  }

  const survivingAdmin = survivingMembers.find((docSnap) => {
    const role = docSnap.data()?.role;
    return typeof role === 'string' && WORKSPACE_ADMIN_ROLES.has(role.trim());
  });

  const successorUid = survivingAdmin ? survivingAdmin.id : survivingMembers[0].id;
  cache.set(tenantId, successorUid);
  return successorUid;
}

async function cleanupOrReassignTenantCollectionDocs(
  db: FirestoreDbLike,
  collectionName: string,
  ownerField: string,
  uid: string,
  successorCache: Map<string, string | null>,
): Promise<{ deleted: number; reassigned: number }> {
  const snap = await db.collection(collectionName).where(ownerField, '==', uid).get();
  if (!snap || snap.empty || !Array.isArray(snap.docs)) {
    return { deleted: 0, reassigned: 0 };
  }

  let deleted = 0;
  let reassigned = 0;

  for (const docSnap of snap.docs) {
    const data = docSnap.data() ?? {};
    const docTenantId = typeof data.tenantId === 'string' ? data.tenantId.trim() : '';

    if (docTenantId && docTenantId !== uid) {
      const successorUid = await resolveTenantSuccessorUid(db, docTenantId, uid, successorCache);
      if (successorUid) {
        if (typeof docSnap.ref.update === 'function') {
          await docSnap.ref.update({ [ownerField]: successorUid });
        } else {
          const docRef = db.collection(collectionName).doc(docSnap.id);
          if (typeof docRef.update !== 'function') {
            throw new Error(`Unable to reassign ${collectionName}/${docSnap.id}: update not supported`);
          }
          await docRef.update({ [ownerField]: successorUid });
        }
        reassigned += 1;
        continue;
      }
    }

    await docSnap.ref.delete();
    deleted += 1;
  }

  return { deleted, reassigned };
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

      const authedReq = req as AuthedRequest;
      const claimTenantId =
        typeof authedReq.auth?.identity?.tenantId === 'string' && authedReq.auth.identity.tenantId.trim()
          ? authedReq.auth.identity.tenantId.trim()
          : typeof authedReq.auth?.decodedToken?.tenantId === 'string' && authedReq.auth.decodedToken.tenantId.trim()
            ? authedReq.auth.decodedToken.tenantId.trim()
            : '';
      const profileTenantId =
        userSnap && userSnap.exists && typeof userSnap.data()?.tenantId === 'string'
          ? String(userSnap.data()?.tenantId).trim()
          : '';
      const currentTenantId = claimTenantId || profileTenantId;

      const exportedAt = new Date().toISOString();
      const archive: AccountExportArchive = {
        schemaVersion: '1.0',
        exportedAt,
        uid,
        account: serializeDocData(userSnap),
        profile: serializeDocData(profileSnap),
        layerPreferences: serializeDocData(layerPrefsSnap),
        savedProjects: serializeScopedQueryDocs(projectsSnap, uid, currentTenantId),
        bookmarks: serializeScopedQueryDocs(bookmarksSnap, uid, currentTenantId),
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
        savedProjectsReassigned: 0,
        bookmarksDeleted: 0,
        bookmarksReassigned: 0,
        watchlistsDeleted: 0,
        azureBlobsDeleted: 0,
        avatarsDeleted: 0,
        authDeleted: false,
      };

      // Step 1a: Atomically remove users/{uid} and decrement tenants/{tenantId}.currentUsers (clamped at 0).
      // Idempotent on retry: if users/{uid} was already deleted, currentUsers is not decremented twice.
      try {
        const userResult = await deleteUserDocAndDecrementTenantSeat(db, uid);
        if (userResult.userDocDeleted) summary.firestoreDocsDeleted += 1;
        summary.tenantSeatDecremented = userResult.tenantSeatDecremented;
      } catch {
        failedSteps.push('firestore:users');
      }

      // Step 1b: Remove remaining primary user documents (idempotent).
      for (const collectionName of ['user_profiles', 'layer_preferences'] as const) {
        try {
          const removed = await deleteDocIfExists(db, collectionName, uid);
          if (removed) summary.firestoreDocsDeleted += 1;
        } catch {
          failedSteps.push(`firestore:${collectionName}`);
        }
      }

      // Step 2: Reassign shared multi-member tenant collections or delete personal/solo-tenant docs (idempotent).
      const successorCache = new Map<string, string | null>();
      try {
        const projectsResult = await cleanupOrReassignTenantCollectionDocs(
          db,
          'saved_projects',
          'ownerUid',
          uid,
          successorCache,
        );
        summary.savedProjectsDeleted = projectsResult.deleted;
        summary.savedProjectsReassigned = projectsResult.reassigned;
      } catch {
        failedSteps.push('firestore:saved_projects');
      }
      try {
        const bookmarksResult = await cleanupOrReassignTenantCollectionDocs(
          db,
          'bookmarks',
          'ownerUid',
          uid,
          successorCache,
        );
        summary.bookmarksDeleted = bookmarksResult.deleted;
        summary.bookmarksReassigned = bookmarksResult.reassigned;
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
        `[ACCOUNT] account deletion completed docs=${summary.firestoreDocsDeleted} projects=${summary.savedProjectsDeleted} projectsReassigned=${summary.savedProjectsReassigned} bookmarks=${summary.bookmarksDeleted} bookmarksReassigned=${summary.bookmarksReassigned} watchlists=${summary.watchlistsDeleted} blobs=${summary.azureBlobsDeleted} avatars=${summary.avatarsDeleted}`,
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
