/**
 * ============================================================
 * FILE: src/server/routes/dsrRoutes.test.ts
 * PURPOSE:
 *   Unit tests for multi-store DSR routes (self-service account deletion,
 *   super-admin cascading tenant deletion, POPIA Section 23 data export,
 *   POPIA Section 11(3) processing objection) and automated retention
 *   configuration contracts (firestore.indexes.json TTL + Azure Blob policy).
 *
 * RESPONSIBILITIES:
 *   - Verify fresh-auth enforcement and idempotency for DELETE /api/account
 *   - Verify super_admin authorization and full multi-store cascade for
 *     DELETE /api/admin/tenants/:tenantId
 *   - Verify POPIA s23 JSON export attachment and s11(3) objection persistence
 *   - Verify minimal non-PII compliance audit logging (no emails or bodies)
 *   - Verify firestore.indexes.json TTL overrides and Azure lifecycle JSON
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite for src/server/routes/dsrRoutes.ts and
 *   src/server/services/dsrService.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ./dsrRoutes, ../services/dsrService
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial test suite for unified multi-store DSR and
 *     automated data retention platform.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response } from 'express';
import {
  createAccountDeleteHandler,
  createAdminRetentionPurgeHandler,
  createAdminTenantDeleteHandler,
  createPrivacyExportHandler,
  createPrivacyObjectionGetHandler,
  createPrivacyObjectionPutHandler,
} from './dsrRoutes.ts';
import type {
  DsrAuthLike,
  DsrBlobAdapter,
  DsrFirestoreCollectionRef,
  DsrFirestoreDocRef,
  DsrFirestoreDocSnapshot,
  DsrFirestoreLike,
  DsrFirestoreQuery,
  DsrServiceDeps,
  DsrSqlAdapter,
} from '../services/dsrService.ts';

class InMemoryFirestore implements DsrFirestoreLike {
  readonly store = new Map<string, Record<string, unknown>>();

  private makeDocRef(docPath: string): DsrFirestoreDocRef {
    const id = docPath.split('/').pop() ?? '';
    return {
      id,
      path: docPath,
      get: async (): Promise<DsrFirestoreDocSnapshot> => {
        const data = this.store.get(docPath);
        return {
          id,
          exists: data !== undefined,
          ref: this.makeDocRef(docPath),
          data: () => (data ? { ...data } : undefined),
        };
      },
      set: async (data: Record<string, unknown>, options?: { merge?: boolean }) => {
        const existing = options?.merge ? (this.store.get(docPath) ?? {}) : {};
        this.store.set(docPath, { ...existing, ...data });
      },
      update: async (data: Record<string, unknown>) => {
        const existing = this.store.get(docPath) ?? {};
        this.store.set(docPath, { ...existing, ...data });
      },
      delete: async () => {
        this.store.delete(docPath);
      },
      collection: (sub: string) => this.makeCollectionRef(`${docPath}/${sub}`),
    };
  }

  private makeQuery(
    colPath: string,
    filters: Array<{ field: string; value: unknown }> = [],
    maxLimit = 500,
  ): DsrFirestoreQuery {
    return {
      where: (field: string, _op: string, value: unknown) =>
        this.makeQuery(colPath, [...filters, { field, value }], maxLimit),
      limit: (n: number) => this.makeQuery(colPath, filters, n),
      get: async () => {
        const prefix = `${colPath}/`;
        const docs: DsrFirestoreDocSnapshot[] = [];
        for (const [docPath, data] of this.store.entries()) {
          if (!docPath.startsWith(prefix)) continue;
          const remainder = docPath.slice(prefix.length);
          if (remainder.includes('/')) continue;
          const matches = filters.every((f) => data[f.field] === f.value);
          if (!matches) continue;
          docs.push({
            id: remainder,
            exists: true,
            ref: this.makeDocRef(docPath),
            data: () => ({ ...data }),
          });
          if (docs.length >= maxLimit) break;
        }
        return { empty: docs.length === 0, docs };
      },
    };
  }

  private makeCollectionRef(colPath: string): DsrFirestoreCollectionRef {
    const query = this.makeQuery(colPath);
    return {
      ...query,
      doc: (id?: string) => this.makeDocRef(`${colPath}/${id ?? `auto-${this.store.size + 1}`}`),
    };
  }

  collection(name: string): DsrFirestoreCollectionRef {
    return this.makeCollectionRef(name);
  }

  batch() {
    const ops: Array<() => Promise<unknown>> = [];
    return {
      delete: (ref: DsrFirestoreDocRef) => {
        ops.push(() => ref.delete());
      },
      update: (ref: DsrFirestoreDocRef, data: Record<string, unknown>) => {
        ops.push(() => (ref.update ? ref.update(data) : ref.set(data, { merge: true })));
      },
      commit: async () => {
        for (const op of ops) {
          await op();
        }
      },
    };
  }
}

function createMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = null;
  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
    send(payload: unknown) {
      body = payload;
      return res;
    },
  } as unknown as Response;

  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
    getHeaders: () => headers,
  };
}

function createDeps(overrides: {
  db?: InMemoryFirestore;
  authUsers?: Set<string>;
  blobs?: Set<string>;
  now?: Date;
} = {}) {
  const db = overrides.db ?? new InMemoryFirestore();
  const authUsers = overrides.authUsers ?? new Set<string>(['user-1']);
  const blobs = overrides.blobs ?? new Set<string>(['users/user-1/upload.geojson', 'tenants/tenant-a/file.pdf']);
  const sqlCalls: string[] = [];

  const auth: DsrAuthLike = {
    async getUser(uid: string) {
      if (!authUsers.has(uid)) return null;
      return {
        uid,
        email: 'user-1@example.com',
        displayName: 'Test Analyst',
        emailVerified: true,
        creationTime: '2026-01-01T00:00:00.000Z',
        lastSignInTime: '2026-12-28T00:00:00.000Z',
      };
    },
    async deleteUser(uid: string) {
      if (!authUsers.has(uid)) {
        const err = new Error('User not found') as Error & { code: string };
        err.code = 'auth/user-not-found';
        throw err;
      }
      authUsers.delete(uid);
    },
    async revokeRefreshTokens() {},
  };

  const sql: DsrSqlAdapter = {
    isActive: async () => true,
    deleteUserRows: async (uid: string) => {
      sqlCalls.push(`deleteUserRows:${uid}`);
      return { usersDeleted: 1, surveyBatchesDeleted: 1, inspectionsDeleted: 2 };
    },
    deleteTenantRows: async (tenantId: string) => {
      sqlCalls.push(`deleteTenantRows:${tenantId}`);
      return {
        propertyNotesDeleted: 3,
        fieldObservationsDeleted: 1,
        propertyLeadsDeleted: 2,
        fieldInspectionsDeleted: 1,
        fieldImportBatchesDeleted: 1,
        assessmentsDeleted: 1,
        usersDetached: 2,
      };
    },
    exportUserRows: async (uid: string) => {
      sqlCalls.push(`exportUserRows:${uid}`);
      return {
        user: { uid, email: 'user-1@example.com' },
        propertyNotes: [{ id: 1, title: 'Erf 101 note' }],
        fieldObservations: [],
        propertyLeads: [],
        fieldImportBatches: [],
        fieldInspections: [],
      };
    },
    purgeExpiredRows: async () => {
      sqlCalls.push('purgeExpiredRows');
      return { expiredBatchesDeleted: 4 };
    },
  };

  const blob: DsrBlobAdapter = {
    isConfigured: () => true,
    listByPrefix: async (prefix: string) =>
      Array.from(blobs)
        .filter((name) => name.startsWith(prefix))
        .map((name) => ({ name, contentLength: 1024, lastModified: '2026-12-01T00:00:00.000Z' })),
    deleteByPrefix: async (prefix: string) => {
      let deletedCount = 0;
      for (const name of Array.from(blobs)) {
        if (name.startsWith(prefix)) {
          blobs.delete(name);
          deletedCount += 1;
        }
      }
      return { deletedCount };
    },
    purgeExpiredByPrefix: async (prefix: string) => {
      let deletedCount = 0;
      for (const name of Array.from(blobs)) {
        if (name.startsWith(prefix)) {
          blobs.delete(name);
          deletedCount += 1;
        }
      }
      return { deletedCount };
    },
  };

  const fixedNow = overrides.now ?? new Date('2026-12-28T10:00:00.000Z');
  const deps: DsrServiceDeps = {
    getDb: () => db,
    getAuth: () => auth,
    sql,
    blob,
    now: () => fixedNow,
  };

  return { deps, db, authUsers, blobs, sqlCalls, fixedNow };
}

describe('DSR Routes — Account Deletion, Tenant Cascade, POPIA s23 & s11(3)', () => {
  it('DELETE /api/account rejects stale auth_time with 403 REAUTHENTICATION_REQUIRED', async () => {
    const { deps, fixedNow } = createDeps();
    const handler = createAccountDeleteHandler(deps);
    const staleAuthTime = Math.floor(fixedNow.getTime() / 1000) - 600; // 10 min ago

    const req = {
      body: { confirm: true },
      auth: {
        decodedToken: { uid: 'user-1', auth_time: staleAuthTime },
        identity: { uid: 'user-1', role: 'standard_user', isSuperAdmin: false, tenantId: null, email: null },
      },
    } as unknown as Request;
    const mock = createMockRes();

    await handler(req, mock.res);
    assert.strictEqual(mock.getStatus(), 403);
    assert.strictEqual((mock.getBody() as { code: string }).code, 'REAUTHENTICATION_REQUIRED');
  });

  it('DELETE /api/account deletes Auth, Firestore, SQL, Azure blobs, logs non-PII audit, and is idempotent on retry', async () => {
    const { deps, db, authUsers, blobs, sqlCalls, fixedNow } = createDeps();
    db.store.set('users/user-1', { uid: 'user-1', email: 'user-1@example.com', tenantId: 'tenant-a' });
    db.store.set('user_profiles/user-1', { uid: 'user-1', fullName: 'Test Analyst' });
    db.store.set('userPreferences/user-1', { theme: 'dark' });
    db.store.set('saved_projects/proj-1', { ownerUid: 'user-1', name: 'Sea Point' });
    db.store.set('bookmarks/bm-1', { ownerUid: 'user-1', erf: '1234' });
    db.store.set('import_jobs/job-1', { ownerId: 'user-1', status: 'completed' });
    db.store.set('import_jobs/job-1/rows/chunk-0', { ownerId: 'user-1', rowsJson: '[]' });
    db.store.set('tenants/tenant-a/users/user-1', { role: 'standard_user' });
    db.store.set('tenants/tenant-a/users/user-1/mapPresets/p-1', { name: 'Default' });

    const handler = createAccountDeleteHandler(deps);
    const freshAuthTime = Math.floor(fixedNow.getTime() / 1000) - 30;
    const req = {
      body: { confirm: true },
      auth: {
        decodedToken: { uid: 'user-1', auth_time: freshAuthTime },
        identity: { uid: 'user-1', role: 'standard_user', isSuperAdmin: false, tenantId: 'tenant-a', email: 'user-1@example.com' },
      },
    } as unknown as Request;

    const first = createMockRes();
    await handler(req, first.res);
    assert.strictEqual(first.getStatus(), 200);
    const firstBody = first.getBody() as Record<string, unknown>;
    assert.strictEqual(firstBody.success, true);
    assert.strictEqual(firstBody.authDeleted, true);
    assert.strictEqual(firstBody.blobsDeletedCount, 1);
    assert.strictEqual(authUsers.has('user-1'), false);
    assert.strictEqual(blobs.has('users/user-1/upload.geojson'), false);
    assert.strictEqual(db.store.has('users/user-1'), false);
    assert.strictEqual(db.store.has('import_jobs/job-1/rows/chunk-0'), false);
    assert.strictEqual(db.store.has('tenants/tenant-a/users/user-1/mapPresets/p-1'), false);
    assert.ok(sqlCalls.includes('deleteUserRows:user-1'));

    // Verify non-PII compliance audit event was written without email/message body
    const auditEntries = Array.from(db.store.entries()).filter(([k]) =>
      k.startsWith('platform/auditLogs/entries/dsr-del-acct-'),
    );
    assert.strictEqual(auditEntries.length, 1);
    const auditJson = JSON.stringify(auditEntries[0][1]);
    assert.strictEqual(auditJson.includes('user-1@example.com'), false);

    // Retry must be idempotent
    const retry = createMockRes();
    await handler(req, retry.res);
    assert.strictEqual(retry.getStatus(), 200);
    assert.strictEqual((retry.getBody() as { authDeleted: boolean }).authDeleted, false);
  });

  it('DELETE /api/admin/tenants/:tenantId cascades across Firestore subcollections, tenant collections, SQL, and Azure blobs', async () => {
    const { deps, db, blobs, sqlCalls } = createDeps({
      blobs: new Set(['tenants/tenant-a/doc.pdf', 'tenant-overlays/tenant-a/layer.pmtiles', 'users/other/file.txt']),
    });
    db.store.set('tenants/tenant-a', { name: 'Alpha Org' });
    db.store.set('tenants/tenant-a/roles/admin', { name: 'admin' });
    db.store.set('tenants/tenant-a/users/u1', { role: 'tenant_admin' });
    db.store.set('tenants/tenant-a/users/u1/mapPresets/m1', { zoom: 14 });
    db.store.set('saved_projects/p1', { tenantId: 'tenant-a' });
    db.store.set('import_jobs/j1', { tenantId: 'tenant-a' });
    db.store.set('import_jobs/j1/rows/chunk-0', { tenantId: 'tenant-a' });
    db.store.set('subscriptions/tenant-a', { plan: 'enterprise' });
    db.store.set('users/u1', { uid: 'u1', tenantId: 'tenant-a', tenantName: 'Alpha Org' });

    const handler = createAdminTenantDeleteHandler(deps);

    // Non-super-admin rejected
    const denied = createMockRes();
    await handler(
      {
        params: { tenantId: 'tenant-a' },
        auth: {
          decodedToken: { uid: 'u1' },
          identity: { uid: 'u1', role: 'tenant_admin', isSuperAdmin: false, tenantId: 'tenant-a', email: null },
        },
      } as unknown as Request,
      denied.res,
    );
    assert.strictEqual(denied.getStatus(), 403);

    // Super-admin succeeds
    const ok = createMockRes();
    await handler(
      {
        params: { tenantId: 'tenant-a' },
        auth: {
          decodedToken: { uid: 'super-1' },
          identity: { uid: 'super-1', role: 'super_admin', isSuperAdmin: true, tenantId: null, email: null },
        },
      } as unknown as Request,
      ok.res,
    );
    assert.strictEqual(ok.getStatus(), 200);
    assert.strictEqual(db.store.has('tenants/tenant-a'), false);
    assert.strictEqual(db.store.has('tenants/tenant-a/roles/admin'), false);
    assert.strictEqual(db.store.has('tenants/tenant-a/users/u1/mapPresets/m1'), false);
    assert.strictEqual(db.store.has('saved_projects/p1'), false);
    assert.strictEqual(db.store.has('import_jobs/j1/rows/chunk-0'), false);
    assert.strictEqual(db.store.has('subscriptions/tenant-a'), false);
    assert.strictEqual(db.store.get('users/u1')?.tenantId, null);
    assert.strictEqual(blobs.has('tenants/tenant-a/doc.pdf'), false);
    assert.strictEqual(blobs.has('tenant-overlays/tenant-a/layer.pmtiles'), false);
    assert.strictEqual(blobs.has('users/other/file.txt'), true);
    assert.ok(sqlCalls.includes('deleteTenantRows:tenant-a'));

    // Reject tenantId containing newline characters (log-injection hardening)
    const injected = createMockRes();
    await handler(
      {
        params: { tenantId: 'tenant-a\nforged=true' },
        auth: {
          decodedToken: { uid: 'super-1' },
          identity: { uid: 'super-1', role: 'super_admin', isSuperAdmin: true, tenantId: null, email: null },
        },
      } as unknown as Request,
      injected.res,
    );
    assert.strictEqual(injected.getStatus(), 400);
    assert.strictEqual((injected.getBody() as Record<string, unknown>).code, 'INVALID_TENANT_ID');
  });

  it('GET /api/privacy/export returns downloadable POPIA Section 23 JSON bundle and records audit entry', async () => {
    const { deps, db } = createDeps();
    db.store.set('user_profiles/user-1', { uid: 'user-1', fullName: 'Test Analyst' });
    db.store.set('bookmarks/bm-1', { ownerUid: 'user-1', erf: '4421' });

    const handler = createPrivacyExportHandler(deps);
    const mock = createMockRes();
    await handler(
      {
        auth: {
          decodedToken: { uid: 'user-1' },
          identity: { uid: 'user-1', role: 'standard_user', isSuperAdmin: false, tenantId: null, email: null },
        },
      } as unknown as Request,
      mock.res,
    );

    assert.strictEqual(mock.getStatus(), 200);
    assert.match(mock.getHeaders()['content-disposition'] ?? '', /capewise-popia-s23-export-2026-12-28\.json/);
    const parsed = JSON.parse(String(mock.getBody()));
    assert.strictEqual(parsed.legalBasis, 'POPIA Section 23');
    assert.strictEqual(parsed.subjectUid, 'user-1');
    assert.strictEqual(parsed.data.firestoreCollections.bookmarks.length, 1);
    assert.strictEqual(parsed.data.relationalRecords.propertyNotes.length, 1);
    assert.strictEqual(parsed.data.uploadedFiles.length, 1);
  });

  it('PUT and GET /api/privacy/objection persist POPIA Section 11(3) objection and record audit entry', async () => {
    const { deps, db } = createDeps();
    const putHandler = createPrivacyObjectionPutHandler(deps);
    const getHandler = createPrivacyObjectionGetHandler(deps);

    const reqAuth = {
      decodedToken: { uid: 'user-1' },
      identity: { uid: 'user-1', role: 'standard_user', isSuperAdmin: false, tenantId: null, email: null },
    };

    const putMock = createMockRes();
    await putHandler({ body: { objected: true }, auth: reqAuth } as unknown as Request, putMock.res);
    assert.strictEqual(putMock.getStatus(), 200);
    assert.strictEqual((putMock.getBody() as { objected: boolean }).objected, true);

    const getMock = createMockRes();
    await getHandler({ auth: reqAuth } as unknown as Request, getMock.res);
    assert.strictEqual(getMock.getStatus(), 200);
    assert.strictEqual((getMock.getBody() as { objected: boolean }).objected, true);

    const auditEntries = Array.from(db.store.keys()).filter((k) =>
      k.startsWith('platform/auditLogs/entries/dsr-obj-'),
    );
    assert.strictEqual(auditEntries.length, 1);
  });

  it('POST /api/admin/retention/purge cleans expired relational rows and transient blobs', async () => {
    const { deps, blobs } = createDeps({
      blobs: new Set(['temp/old.csv', 'exports/stale.json', 'users/u1/keep.geojson']),
    });
    const handler = createAdminRetentionPurgeHandler(deps);
    const mock = createMockRes();

    await handler(
      {
        auth: {
          decodedToken: { uid: 'super-1' },
          identity: { uid: 'super-1', role: 'super_admin', isSuperAdmin: true, tenantId: null, email: null },
        },
      } as unknown as Request,
      mock.res,
    );

    assert.strictEqual(mock.getStatus(), 200);
    const body = mock.getBody() as { expiredBatchesDeleted: number; expiredBlobsDeleted: number };
    assert.strictEqual(body.expiredBatchesDeleted, 4);
    assert.strictEqual(body.expiredBlobsDeleted, 2);
    assert.strictEqual(blobs.has('users/u1/keep.geojson'), true);
  });

  it('firestore.indexes.json declares TTL fieldOverrides and Azure Blob lifecycle policy is valid', () => {
    const indexesPath = path.resolve(process.cwd(), 'firestore.indexes.json');
    const indexes = JSON.parse(fs.readFileSync(indexesPath, 'utf8')) as {
      fieldOverrides: Array<{ collectionGroup: string; fieldPath: string; ttl?: boolean }>;
    };
    const ttlCollections = new Set(
      indexes.fieldOverrides.filter((o) => o.ttl === true && o.fieldPath === 'ttlExpiresAt').map((o) => o.collectionGroup),
    );
    assert.ok(ttlCollections.has('support_tickets'));
    assert.ok(ttlCollections.has('tenant_invites'));
    assert.ok(ttlCollections.has('import_jobs'));
    assert.ok(ttlCollections.has('placeCache'));
    assert.ok(ttlCollections.has('diagnostics'));

    const lifecyclePath = path.resolve(process.cwd(), 'scripts/azure-blob-lifecycle-policy.json');
    const lifecycle = JSON.parse(fs.readFileSync(lifecyclePath, 'utf8')) as {
      rules: Array<{ enabled: boolean; name: string }>;
    };
    assert.ok(Array.isArray(lifecycle.rules) && lifecycle.rules.length >= 2);
    assert.ok(lifecycle.rules.every((r) => r.enabled === true));
  });
});
