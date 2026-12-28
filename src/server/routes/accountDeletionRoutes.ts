/**
 * ============================================================
 * FILE: src/server/routes/accountDeletionRoutes.ts
 * PURPOSE:
 *   Automated, idempotent, auditable self-service account erasure handler for
 *   DELETE /api/account (POPIA Section 24 erasure commitment). Enforces a
 *   recent-authentication check (auth_time within 15 minutes), cleans up all
 *   user-scoped data across Firestore, PostgreSQL, and Azure Blob Storage,
 *   records a minimal PII-free audit entry, and revokes/deletes the Firebase
 *   Auth user record last so retries remain authorized on partial failure.
 *
 * RESPONSIBILITIES:
 *   - Reject requests with missing or stale auth_time (> 15 minutes) with
 *     HTTP 403 and code 'REAUTH_REQUIRED' before mutating any store.
 *   - Delete user-owned Firestore documents (user_profiles/{uid}, users/{uid},
 *     userPreferences/{uid}, layer_preferences/{uid}, tenants/{tenantId}/users/{uid},
 *     and matching bookmarks, saved_projects, and support_tickets).
 *   - Delete or anonymize user-owned PostgreSQL rows when PostgreSQL is active.
 *   - Delete all Azure Blob Storage objects under users/{uid}/ when configured.
 *   - Record a minimal, PII-scrubbed audit log entry via AuditLogService
 *     containing only the scrypt-hashed UID, ISO timestamp, and store counts.
 *   - Revoke Firebase Auth refresh tokens and delete the Auth user record last
 *     (treating auth/user-not-found as idempotent success).
 *
 * ARCHITECTURE ROLE:
 *   Express route handler factory mounted in server.ts behind
 *   accountDeletionLimiter + requireAuth(). All external dependencies are
 *   injected via AccountDeletionDependencies so unit tests run hermetically
 *   without live Firebase, PostgreSQL, or Azure credentials.
 *
 * KEY ELEMENTS:
 *   - REAUTH_MAX_AGE_SECONDS (900 seconds / 15 minutes)
 *   - isRecentAuth, hashAccountUid
 *   - AccountDeletionDependencies, AccountDeletionSummary
 *   - createAccountDeletionHandler
 *
 * DEPENDENCIES:
 *   - node:crypto (scryptSync)
 *   - express (RequestHandler, type-only)
 *   - ../authGuard.ts (AuthedRequest, type-only)
 *   - ../../services/audit/AuditLogService.ts (AuditLogService, AuditActor, type-only)
 *   - ../http/sendSafeError.ts (sendSafeError)
 *
 * DATA FLOW:
 *   Input: Authenticated DELETE /api/account request with fresh Firebase ID token
 *   Output: HTTP 200 { success: true, deletedAt, summary } or 403 REAUTH_REQUIRED / 500
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created automated multi-store account erasure endpoint with
 *     15-minute recent-auth enforcement and PII-free audit logging.
 *   - 2026-12-28: Switched hashAccountUid to scryptSync (key-stretching KDF)
 *     and declared _next on the Express RequestHandler closure to satisfy
 *     CodeQL js/insufficient-password-hash and js/superfluous-trailing-arguments.
 *
 * AI AGENT NOTES:
 *   - Never delete Firebase Auth before Firestore, PostgreSQL, and Azure Blob
 *     cleanup succeed; partial failures must remain retryable by the caller.
 *   - Never log raw email, display name, or unhashed UID in audit entries or
 *     console output for account erasure.
 * ============================================================
 */

import { scryptSync } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import type { AuditActor, AuditLogService } from '../../services/audit/AuditLogService.ts';
import { sendSafeError } from '../http/sendSafeError.ts';

export const REAUTH_MAX_AGE_SECONDS = 15 * 60;

export interface AzureStorageConfigLike {
  connectionString: string;
  account: string;
  container: string;
}

export interface AzureBlobSdkLike {
  BlobServiceClient: {
    fromConnectionString: (connectionString: string) => {
      getContainerClient: (container: string) => {
        listBlobsFlat: (options?: { prefix?: string }) => AsyncIterable<{ name: string }>;
        getBlockBlobClient: (blobName: string) => {
          deleteIfExists: () => Promise<{ succeeded: boolean }>;
        };
      };
    };
  };
}

export interface AccountDeletionAuthLike {
  revokeRefreshTokens: (uid: string) => Promise<void>;
  deleteUser: (uid: string) => Promise<void>;
}

export interface SqlDeletionResult {
  deletedUsers: number;
  anonymizedSurveyRecords: number;
  skipped?: boolean;
}

export interface AccountDeletionSummary {
  firestoreDeletedDocs: number;
  sqlDeletedUsers: number;
  sqlAnonymizedRecords: number;
  sqlSkipped: boolean;
  azureBlobsDeleted: number;
  azureSkipped: boolean;
  authRevoked: boolean;
  authDeleted: boolean;
  auditRecorded: boolean;
}

export interface FirestoreDocRefLike {
  delete: () => Promise<unknown>;
  collection?: (subcollection: string) => {
    doc: (id: string) => FirestoreDocRefLike;
  };
}

export interface FirestoreQuerySnapshotLike {
  docs?: Array<{
    ref?: FirestoreDocRefLike;
  }>;
}

export interface FirestoreLike {
  collection: (name: string) => {
    doc: (id: string) => FirestoreDocRefLike;
    where: (field: string, op: string, value: string) => {
      get: () => Promise<FirestoreQuerySnapshotLike>;
    };
  };
}

export interface AccountDeletionDependencies {
  getDb: () => FirestoreLike | null;
  getAdminAuth: () => AccountDeletionAuthLike | null;
  getAuditLogService: () => AuditLogService | null;
  getAzureStorageConfig: () => AzureStorageConfigLike | null;
  loadAzureBlobSdk: () => Promise<AzureBlobSdkLike | null>;
  deleteSqlUserData?: (uid: string) => Promise<SqlDeletionResult>;
  now?: () => Date;
  auditHashSalt?: string;
}

/**
 * Check whether the Firebase ID token's `auth_time` (Unix epoch seconds)
 * occurred within REAUTH_MAX_AGE_SECONDS of `nowSeconds`.
 * Fails closed when `auth_time` is absent, non-finite, or older than 15 minutes.
 */
export function isRecentAuth(
  authTimeSeconds: unknown,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  if (typeof authTimeSeconds !== 'number' || !Number.isFinite(authTimeSeconds) || authTimeSeconds <= 0) {
    return false;
  }
  const ageSeconds = nowSeconds - authTimeSeconds;
  return ageSeconds <= REAUTH_MAX_AGE_SECONDS;
}

/**
 * Produce a one-way, domain-separated scrypt digest of a user's UID for
 * PII-free audit metadata.
 */
export function hashAccountUid(uid: string, salt?: string): string {
  const effectiveSalt = salt || process.env.AUDIT_IP_SALT || 'capewise-erasure-uid-v1';
  return scryptSync(
    `account-erasure:${uid}`,
    `capewise-account-erasure:${effectiveSalt}`,
    32,
  ).toString('hex');
}

async function deleteFirestoreDocIfPresent(docRef: FirestoreDocRefLike | undefined): Promise<number> {
  if (!docRef || typeof docRef.delete !== 'function') return 0;
  try {
    await docRef.delete();
    return 1;
  } catch (err: unknown) {
    const code = (err as { code?: unknown })?.code;
    if (code === 5 || code === 'not-found') {
      return 0;
    }
    throw err;
  }
}

async function deleteFirestoreQueryMatches(
  db: FirestoreLike,
  collectionName: string,
  field: string,
  uid: string,
): Promise<number> {
  const snapshot = await db.collection(collectionName).where(field, '==', uid).get();
  const docs = Array.isArray(snapshot?.docs) ? snapshot.docs : [];
  let deleted = 0;
  for (const docSnap of docs) {
    if (docSnap?.ref && typeof docSnap.ref.delete === 'function') {
      await docSnap.ref.delete();
      deleted += 1;
    }
  }
  return deleted;
}

async function deleteFirestoreUserData(
  db: FirestoreLike,
  uid: string,
  tenantId: string | null,
): Promise<number> {
  let deletedDocs = 0;

  // 1. Direct user-keyed documents
  const directPaths: Array<[string, string]> = [
    ['user_profiles', uid],
    ['users', uid],
    ['userPreferences', uid],
    ['layer_preferences', uid],
  ];

  for (const [collectionName, docId] of directPaths) {
    deletedDocs += await deleteFirestoreDocIfPresent(db.collection(collectionName).doc(docId));
  }

  // 2. Optional tenant membership mirror under tenants/{tenantId}/users/{uid}
  if (tenantId) {
    const tenantDoc = db.collection('tenants').doc(tenantId);
    if (typeof tenantDoc.collection === 'function') {
      deletedDocs += await deleteFirestoreDocIfPresent(
        tenantDoc.collection('users').doc(uid),
      );
    }
  }

  // 3. Query-owned user collections
  deletedDocs += await deleteFirestoreQueryMatches(db, 'bookmarks', 'ownerUid', uid);
  deletedDocs += await deleteFirestoreQueryMatches(db, 'saved_projects', 'ownerUid', uid);
  deletedDocs += await deleteFirestoreQueryMatches(db, 'support_tickets', 'uid', uid);

  return deletedDocs;
}

async function deleteAzureUserBlobs(
  uid: string,
  getAzureStorageConfig: () => AzureStorageConfigLike | null,
  loadAzureBlobSdk: () => Promise<AzureBlobSdkLike | null>,
): Promise<{ deletedCount: number; skipped: boolean }> {
  const cfg = getAzureStorageConfig();
  if (!cfg) {
    return { deletedCount: 0, skipped: true };
  }

  const sdk = await loadAzureBlobSdk();
  if (!sdk) {
    throw new Error('Azure Storage SDK unavailable on this server.');
  }

  const prefix = `users/${uid}/`;
  const service = sdk.BlobServiceClient.fromConnectionString(cfg.connectionString);
  const containerClient = service.getContainerClient(cfg.container);

  let deletedCount = 0;
  for await (const blob of containerClient.listBlobsFlat({ prefix })) {
    if (!blob?.name || !blob.name.startsWith(prefix)) {
      continue;
    }
    const result = await containerClient.getBlockBlobClient(blob.name).deleteIfExists();
    if (result?.succeeded !== false) {
      deletedCount += 1;
    }
  }

  return { deletedCount, skipped: false };
}

function isAuthUserNotFoundError(err: unknown): boolean {
  const code = (err as { code?: unknown })?.code;
  return code === 'auth/user-not-found';
}

/**
 * Express handler for DELETE /api/account.
 * Must be mounted behind a rate limiter and `requireAuth()`.
 */
export function createAccountDeletionHandler(
  deps: AccountDeletionDependencies,
): RequestHandler {
  return async (req, res, _next) => {
    const authContext = (req as AuthedRequest).auth;
    const decodedToken = authContext?.decodedToken;
    const identity = authContext?.identity;
    const uid = typeof decodedToken?.uid === 'string' ? decodedToken.uid.trim() : '';

    if (!uid) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required.',
        code: 'UNAUTHENTICATED',
      });
    }

    const nowDate = deps.now ? deps.now() : new Date();
    const nowSeconds = Math.floor(nowDate.getTime() / 1000);
    if (!isRecentAuth(decodedToken.auth_time, nowSeconds)) {
      return res.status(403).json({
        success: false,
        error: 'Recent sign-in required before deleting your account. Please sign in again and retry.',
        code: 'REAUTH_REQUIRED',
      });
    }

    const db = deps.getDb();
    const adminAuth = deps.getAdminAuth();
    if (!db || !adminAuth) {
      return res.status(503).json({
        success: false,
        error: 'Account erasure service is temporarily unavailable.',
        code: 'ERASURE_SERVICE_UNAVAILABLE',
      });
    }

    const tenantId =
      typeof identity?.tenantId === 'string' && identity.tenantId.trim()
        ? identity.tenantId.trim()
        : null;

    try {
      // Step 1: Delete user-owned Firestore documents
      const firestoreDeletedDocs = await deleteFirestoreUserData(db, uid, tenantId);

      // Step 2: Delete or anonymize user-owned PostgreSQL rows (if configured)
      let sqlResult: SqlDeletionResult = {
        deletedUsers: 0,
        anonymizedSurveyRecords: 0,
        skipped: true,
      };
      if (deps.deleteSqlUserData) {
        sqlResult = await deps.deleteSqlUserData(uid);
      }

      // Step 3: Delete Azure Blob Storage objects under users/{uid}/ (if configured)
      const azureResult = await deleteAzureUserBlobs(
        uid,
        deps.getAzureStorageConfig,
        deps.loadAzureBlobSdk,
      );

      // Step 4: Revoke Firebase Auth refresh tokens and delete the Auth record LAST
      // so any failure in Steps 1–3 leaves the caller authorized to retry idempotently.
      let authRevoked = false;
      let authDeleted = false;
      try {
        await adminAuth.revokeRefreshTokens(uid);
        authRevoked = true;
      } catch (err) {
        if (!isAuthUserNotFoundError(err)) {
          throw err;
        }
      }

      try {
        await adminAuth.deleteUser(uid);
        authDeleted = true;
      } catch (err) {
        if (!isAuthUserNotFoundError(err)) {
          throw err;
        }
      }

      // Step 5: Record a minimal, PII-scrubbed completion entry via AuditLogService.
      // Only logs hashed UID, timestamp, and non-PII store counts (never email or name).
      const deletedAt = nowDate.toISOString();
      const hashedUid = hashAccountUid(uid, deps.auditHashSalt);
      const summary: AccountDeletionSummary = {
        firestoreDeletedDocs,
        sqlDeletedUsers: sqlResult.deletedUsers,
        sqlAnonymizedRecords: sqlResult.anonymizedSurveyRecords,
        sqlSkipped: Boolean(sqlResult.skipped),
        azureBlobsDeleted: azureResult.deletedCount,
        azureSkipped: azureResult.skipped,
        authRevoked,
        authDeleted,
        auditRecorded: false,
      };

      const auditService = deps.getAuditLogService();
      if (auditService) {
        try {
          const actor: AuditActor = {
            uid: hashedUid,
            ipHash: 'redacted',
          };
          await auditService.logEvent(
            {
              tenantId: 'platform',
              action: 'account.erasure',
              outcome: 'success',
              actor,
              resourceType: 'account',
              resourceId: hashedUid,
              timestamp: deletedAt,
              metadata: {
                deletedAt,
                firestoreDeletedDocs,
                sqlDeletedUsers: sqlResult.deletedUsers,
                sqlAnonymizedRecords: sqlResult.anonymizedSurveyRecords,
                azureBlobsDeleted: azureResult.deletedCount,
                authDeleted,
              },
            },
            { strict: false },
          );
          summary.auditRecorded = true;
        } catch (auditErr) {
          console.warn('[ACCOUNT_ERASURE] Failed to record PII-free audit entry:', auditErr);
        }
      }

      return res.status(200).json({
        success: true,
        deletedAt,
        summary,
      });
    } catch (err) {
      console.error('[ACCOUNT_ERASURE] Erasure workflow failed before completion:', err);
      return sendSafeError(res, err, {
        message: 'Could not complete account deletion. Please try again.',
      });
    }
  };
}
