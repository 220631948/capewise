/**
 * ============================================================
 * FILE: src/server/routes/accountDeletionRoutes.test.ts
 * PURPOSE:
 *   Unit tests for DELETE /api/account (createAccountDeletionHandler,
 *   isRecentAuth, hashAccountUid). Verifies multi-store cleanup across
 *   Firestore, PostgreSQL, Azure Blob Storage, and Firebase Auth, recent-auth
 *   enforcement (15-minute window -> 403 REAUTH_REQUIRED), partial-failure
 *   Auth preservation for idempotent retries, and PII-free audit logging.
 *
 * RESPONSIBILITIES:
 *   - Verify recent-auth check accepts fresh tokens and rejects stale/missing auth_time
 *   - Verify full multi-store cleanup order (stores cleaned before Auth revoke/delete)
 *   - Verify partial failure preserves Firebase Auth user for retry
 *   - Verify idempotent retry when docs/blobs/auth user are already absent
 *   - Verify audit log entry contains hashed UID and timestamp with zero PII
 *
 * ARCHITECTURE ROLE:
 *   Hermetic node:test suite for src/server/routes/accountDeletionRoutes.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./accountDeletionRoutes.ts
 *   - ../../services/audit/AuditLogService.ts (AuditLogService, InMemoryAuditLogStore)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created unit test suite for automated account erasure.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  REAUTH_MAX_AGE_SECONDS,
  createAccountDeletionHandler,
  hashAccountUid,
  isRecentAuth,
  type AccountDeletionDependencies,
  type AzureBlobSdkLike,
  type FirestoreDocRefLike,
  type FirestoreLike,
} from './accountDeletionRoutes.ts';
import {
  AuditLogService,
  InMemoryAuditLogStore,
} from '../../services/audit/AuditLogService.ts';

interface MockResponse {
  statusCode: number;
  body: Record<string, unknown> | null;
  status: (code: number) => MockResponse;
  json: (payload: Record<string, unknown>) => MockResponse;
}

function createMockRes(): MockResponse {
  const res: MockResponse = {
    statusCode: 200,
    body: null,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: Record<string, unknown>) {
      res.body = payload;
      return res;
    },
  };
  return res;
}

function createMockFirestore(
  events: string[],
  options: {
    queryDocs?: Record<string, string[]>;
    missingDirectDocs?: boolean;
  } = {},
): { db: FirestoreLike; deletedPaths: string[] } {
  const deletedPaths: string[] = [];
  const queryDocs = options.queryDocs ?? {};

  const makeDocRef = (path: string): FirestoreDocRefLike => ({
    delete: async () => {
      if (options.missingDirectDocs) {
        const err = new Error('NOT_FOUND') as Error & { code?: number };
        err.code = 5;
        throw err;
      }
      deletedPaths.push(path);
      events.push(`firestore:delete:${path}`);
    },
    collection: (sub: string) => ({
      doc: (subId: string) => makeDocRef(`${path}/${sub}/${subId}`),
    }),
  });

  const db: FirestoreLike = {
    collection: (colName: string) => ({
      doc: (docId: string) => makeDocRef(`${colName}/${docId}`),
      where: (field: string, _op: string, value: string) => ({
        get: async () => {
          const ids = queryDocs[`${colName}:${field}:${value}`] ?? [];
          return {
            docs: ids.map((id) => ({
              id,
              ref: makeDocRef(`${colName}/${id}`),
            })),
          };
        },
      }),
    }),
  };

  return { db, deletedPaths };
}

function createMockAzureSdk(
  events: string[],
  blobNames: string[],
  options: { failOnDelete?: boolean } = {},
): { sdk: AzureBlobSdkLike; deletedBlobs: string[] } {
  const deletedBlobs: string[] = [];
  const sdk: AzureBlobSdkLike = {
    BlobServiceClient: {
      fromConnectionString: () => ({
        getContainerClient: () => ({
          listBlobsFlat: async function* () {
            for (const name of blobNames) {
              yield { name };
            }
          },
          getBlockBlobClient: (blobName: string) => ({
            deleteIfExists: async () => {
              if (options.failOnDelete) {
                throw new Error('Azure blob delete transient failure');
              }
              deletedBlobs.push(blobName);
              events.push(`azure:delete:${blobName}`);
              return { succeeded: true };
            },
          }),
        }),
      }),
    },
  };
  return { sdk, deletedBlobs };
}

describe('accountDeletionRoutes', () => {
  it('enforces the 15-minute recent-auth window in isRecentAuth', () => {
    const nowSec = 1_800_000_000;
    assert.strictEqual(isRecentAuth(nowSec - 60, nowSec), true);
    assert.strictEqual(isRecentAuth(nowSec - REAUTH_MAX_AGE_SECONDS, nowSec), true);
    assert.strictEqual(isRecentAuth(nowSec - REAUTH_MAX_AGE_SECONDS - 1, nowSec), false);
    assert.strictEqual(isRecentAuth(undefined, nowSec), false);
    assert.strictEqual(isRecentAuth(0, nowSec), false);
    assert.strictEqual(isRecentAuth(Number.NaN, nowSec), false);
  });

  it('rejects stale auth_time (> 15 minutes) with HTTP 403 REAUTH_REQUIRED and touches zero stores', async () => {
    const events: string[] = [];
    const { db } = createMockFirestore(events);
    const { sdk } = createMockAzureSdk(events, ['users/uid-stale/file.geojson']);
    const auditStore = new InMemoryAuditLogStore();
    const auditService = new AuditLogService(auditStore, 'unit-test-audit-salt');

    const nowDate = new Date('2026-12-28T10:00:00.000Z');
    const nowSeconds = Math.floor(nowDate.getTime() / 1000);

    const handler = createAccountDeletionHandler({
      getDb: () => db,
      getAdminAuth: () => ({
        revokeRefreshTokens: async () => {
          events.push('auth:revoke');
        },
        deleteUser: async () => {
          events.push('auth:delete');
        },
      }),
      getAuditLogService: () => auditService,
      getAzureStorageConfig: () => ({
        connectionString: 'DefaultEndpointsProtocol=https;AccountName=test',
        account: 'test',
        container: 'uploads',
      }),
      loadAzureBlobSdk: async () => sdk,
      deleteSqlUserData: async () => {
        events.push('sql:delete');
        return { deletedUsers: 1, anonymizedSurveyRecords: 0, skipped: false };
      },
      now: () => nowDate,
      auditHashSalt: 'unit-test-audit-salt',
    });

    const req = {
      auth: {
        decodedToken: {
          uid: 'uid-stale',
          email: 'stale@example.com',
          auth_time: nowSeconds - (REAUTH_MAX_AGE_SECONDS + 10),
        },
        identity: {
          uid: 'uid-stale',
          email: 'stale@example.com',
          role: 'standard_user',
          isSuperAdmin: false,
          tenantId: 'tenant-1',
        },
      },
    } as unknown as Request;
    const res = createMockRes();

    await handler(req, res as unknown as Response, () => {});

    assert.strictEqual(res.statusCode, 403);
    assert.strictEqual(res.body?.code, 'REAUTH_REQUIRED');
    assert.strictEqual(res.body?.success, false);
    assert.deepStrictEqual(events, []);
    const logs = await auditStore.queryEntries({ scope: 'platform' });
    assert.strictEqual(logs.length, 0);
  });

  it('rejects missing auth_time with HTTP 403 REAUTH_REQUIRED', async () => {
    const events: string[] = [];
    const { db } = createMockFirestore(events);
    const handler = createAccountDeletionHandler({
      getDb: () => db,
      getAdminAuth: () => ({
        revokeRefreshTokens: async () => {},
        deleteUser: async () => {},
      }),
      getAuditLogService: () => null,
      getAzureStorageConfig: () => null,
      loadAzureBlobSdk: async () => null,
    });

    const req = {
      auth: {
        decodedToken: { uid: 'uid-no-auth-time' },
        identity: { uid: 'uid-no-auth-time', role: 'standard_user', isSuperAdmin: false },
      },
    } as unknown as Request;
    const res = createMockRes();

    await handler(req, res as unknown as Response, () => {});
    assert.strictEqual(res.statusCode, 403);
    assert.strictEqual(res.body?.code, 'REAUTH_REQUIRED');
  });

  it('deletes Firestore, PostgreSQL, Azure Blobs, and Firebase Auth (last) and logs PII-free audit metadata', async () => {
    const events: string[] = [];
    const uid = 'uid-erasure-123';
    const email = 'jane.doe@capewise.test';
    const displayName = 'Jane Doe';
    const tenantId = 'tenant-abc';

    const { db, deletedPaths } = createMockFirestore(events, {
      queryDocs: {
        [`bookmarks:ownerUid:${uid}`]: ['bm-1', 'bm-2'],
        [`saved_projects:ownerUid:${uid}`]: ['proj-1'],
        [`support_tickets:uid:${uid}`]: ['tkt-1'],
      },
    });
    const { sdk, deletedBlobs } = createMockAzureSdk(events, [
      `users/${uid}/parcels.geojson`,
      `users/${uid}/nested/report.pdf`,
      'users/other-user/keep.geojson',
    ]);
    const auditStore = new InMemoryAuditLogStore();
    const auditService = new AuditLogService(auditStore, 'unit-test-audit-salt');

    const nowDate = new Date('2026-12-28T10:30:00.000Z');
    const nowSeconds = Math.floor(nowDate.getTime() / 1000);

    const deps: AccountDeletionDependencies = {
      getDb: () => db,
      getAdminAuth: () => ({
        revokeRefreshTokens: async (targetUid) => {
          events.push(`auth:revoke:${targetUid}`);
        },
        deleteUser: async (targetUid) => {
          events.push(`auth:delete:${targetUid}`);
        },
      }),
      getAuditLogService: () => auditService,
      getAzureStorageConfig: () => ({
        connectionString: 'DefaultEndpointsProtocol=https;AccountName=test',
        account: 'test',
        container: 'uploads',
      }),
      loadAzureBlobSdk: async () => sdk,
      deleteSqlUserData: async (targetUid) => {
        events.push(`sql:delete:${targetUid}`);
        return { deletedUsers: 1, anonymizedSurveyRecords: 2, skipped: false };
      },
      now: () => nowDate,
      auditHashSalt: 'unit-test-audit-salt',
    };

    const handler = createAccountDeletionHandler(deps);
    const req = {
      auth: {
        decodedToken: {
          uid,
          email,
          name: displayName,
          auth_time: nowSeconds - 120,
        },
        identity: {
          uid,
          email,
          role: 'standard_user',
          isSuperAdmin: false,
          tenantId,
        },
      },
    } as unknown as Request;
    const res = createMockRes();

    await handler(req, res as unknown as Response, () => {});

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body?.success, true);
    assert.strictEqual(res.body?.deletedAt, nowDate.toISOString());

    // Verify all user-owned Firestore paths were deleted
    assert.ok(deletedPaths.includes(`user_profiles/${uid}`));
    assert.ok(deletedPaths.includes(`users/${uid}`));
    assert.ok(deletedPaths.includes(`userPreferences/${uid}`));
    assert.ok(deletedPaths.includes(`layer_preferences/${uid}`));
    assert.ok(deletedPaths.includes(`tenants/${tenantId}/users/${uid}`));
    assert.ok(deletedPaths.includes('bookmarks/bm-1'));
    assert.ok(deletedPaths.includes('bookmarks/bm-2'));
    assert.ok(deletedPaths.includes('saved_projects/proj-1'));
    assert.ok(deletedPaths.includes('support_tickets/tkt-1'));

    // Verify only caller's Azure blobs were deleted
    assert.deepStrictEqual(deletedBlobs, [
      `users/${uid}/parcels.geojson`,
      `users/${uid}/nested/report.pdf`,
    ]);

    // Verify Firebase Auth revoke + delete happened AFTER Firestore, SQL, and Azure Blob cleanup
    const authRevokeIndex = events.indexOf(`auth:revoke:${uid}`);
    const authDeleteIndex = events.indexOf(`auth:delete:${uid}`);
    const sqlIndex = events.indexOf(`sql:delete:${uid}`);
    const lastAzureIndex = events.indexOf(`azure:delete:users/${uid}/nested/report.pdf`);

    assert.ok(sqlIndex >= 0 && lastAzureIndex >= 0);
    assert.ok(authRevokeIndex > sqlIndex && authRevokeIndex > lastAzureIndex);
    assert.ok(authDeleteIndex > authRevokeIndex);

    // Verify PII-free audit entry
    const expectedHashedUid = hashAccountUid(uid, 'unit-test-audit-salt');
    const logs = await auditStore.queryEntries({ scope: 'platform', action: 'account.erasure' });
    assert.strictEqual(logs.length, 1);
    const entry = logs[0];
    assert.strictEqual(entry.actor.uid, expectedHashedUid);
    assert.strictEqual(entry.resourceId, expectedHashedUid);
    assert.strictEqual(entry.timestamp, nowDate.toISOString());
    assert.strictEqual(entry.actor.email, undefined);

    const serialized = JSON.stringify(entry);
    assert.ok(!serialized.includes(uid), 'Audit entry must not contain raw UID');
    assert.ok(!serialized.includes(email), 'Audit entry must not contain raw email');
    assert.ok(!serialized.includes(displayName), 'Audit entry must not contain display name');
  });

  it('preserves Firebase Auth user when a downstream store fails so retries remain authorized', async () => {
    const events: string[] = [];
    const uid = 'uid-partial-fail';
    const { db } = createMockFirestore(events);
    const { sdk } = createMockAzureSdk(events, [`users/${uid}/upload.geojson`], {
      failOnDelete: true,
    });

    const nowDate = new Date('2026-12-28T11:00:00.000Z');
    const nowSeconds = Math.floor(nowDate.getTime() / 1000);

    const handler = createAccountDeletionHandler({
      getDb: () => db,
      getAdminAuth: () => ({
        revokeRefreshTokens: async () => {
          events.push('auth:revoke');
        },
        deleteUser: async () => {
          events.push('auth:delete');
        },
      }),
      getAuditLogService: () => null,
      getAzureStorageConfig: () => ({
        connectionString: 'DefaultEndpointsProtocol=https;AccountName=test',
        account: 'test',
        container: 'uploads',
      }),
      loadAzureBlobSdk: async () => sdk,
      now: () => nowDate,
    });

    const req = {
      auth: {
        decodedToken: { uid, auth_time: nowSeconds - 30 },
        identity: { uid, role: 'standard_user', isSuperAdmin: false },
      },
    } as unknown as Request;
    const res = createMockRes();

    await handler(req, res as unknown as Response, () => {});

    assert.strictEqual(res.statusCode, 500);
    assert.ok(!events.includes('auth:revoke'), 'Auth tokens must not be revoked on partial failure');
    assert.ok(!events.includes('auth:delete'), 'Auth user must not be deleted on partial failure');
  });

  it('succeeds idempotently when documents, blobs, and auth record are already absent', async () => {
    const events: string[] = [];
    const uid = 'uid-idempotent';
    const { db } = createMockFirestore(events, { missingDirectDocs: true });
    const nowDate = new Date('2026-12-28T11:15:00.000Z');
    const nowSeconds = Math.floor(nowDate.getTime() / 1000);

    const handler = createAccountDeletionHandler({
      getDb: () => db,
      getAdminAuth: () => ({
        revokeRefreshTokens: async () => {
          const err = new Error('User not found') as Error & { code?: string };
          err.code = 'auth/user-not-found';
          throw err;
        },
        deleteUser: async () => {
          const err = new Error('User not found') as Error & { code?: string };
          err.code = 'auth/user-not-found';
          throw err;
        },
      }),
      getAuditLogService: () => null,
      getAzureStorageConfig: () => null,
      loadAzureBlobSdk: async () => null,
      now: () => nowDate,
    });

    const req = {
      auth: {
        decodedToken: { uid, auth_time: nowSeconds - 10 },
        identity: { uid, role: 'standard_user', isSuperAdmin: false },
      },
    } as unknown as Request;
    const res = createMockRes();

    await handler(req, res as unknown as Response, () => {});
    const summary = res.body?.summary as Record<string, unknown> | undefined;

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body?.success, true);
    assert.strictEqual(summary?.firestoreDeletedDocs, 0);
    assert.strictEqual(summary?.azureSkipped, true);
  });
});
