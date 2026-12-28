/**
 * ============================================================
 * FILE: src/server/routes/cascadingDeletionRoutes.test.ts
 * PURPOSE:
 *   Unit and contract tests for Phase 1 cascading account/tenant deletion,
 *   Firestore TTL configuration, Azure Blob lifecycle rules, and PrivacyPage /
 *   ProfilePage / TenantsPage wiring.
 *
 * RESPONSIBILITIES:
 *   - Verify DELETE /api/account auth, confirmation, and multi-store cascade
 *   - Verify DELETE /api/tenants/:tenantId role/tenant scoping and multi-store cascade
 *   - Verify firestore.indexes.json TTL fieldOverrides for expiring collections
 *   - Verify infra/azure-blob-lifecycle-policy.json rules for users/ and tenants/
 *   - Verify ProfilePage, TenantsPage, PrivacyPage, and server.ts contract wiring
 *
 * ARCHITECTURE ROLE:
 *   Node test runner suite discovered automatically by npm run test:all.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createDeleteAccountHandler,
  createDeleteTenantHandler,
  isValidTenantId,
} from './cascadingDeletionRoutes.ts';
import type { CascadingDeletionDeps } from '../services/cascadingDeletionService.ts';

interface StoredDoc {
  data: Record<string, unknown>;
  subcollections: Map<string, Map<string, StoredDoc>>;
}

function createFakeFirestore() {
  const collections = new Map<string, Map<string, StoredDoc>>();

  const ensureCollection = (name: string): Map<string, StoredDoc> => {
    let col = collections.get(name);
    if (!col) {
      col = new Map<string, StoredDoc>();
      collections.set(name, col);
    }
    return col;
  };

  const makeDocRef = (map: Map<string, StoredDoc>, id: string): any => ({
    id,
    async get() {
      const entry = map.get(id);
      return {
        id,
        exists: Boolean(entry),
        data: () => (entry ? { ...entry.data } : undefined),
        ref: makeDocRef(map, id),
      };
    },
    async set(patch: Record<string, unknown>, opts?: { merge?: boolean }) {
      const existing = map.get(id);
      if (existing && opts?.merge) {
        existing.data = { ...existing.data, ...patch };
      } else {
        map.set(id, {
          data: { ...patch },
          subcollections: existing?.subcollections ?? new Map(),
        });
      }
    },
    async delete() {
      map.delete(id);
    },
    collection(subName: string) {
      const entry = map.get(id);
      const getSubMap = (): Map<string, StoredDoc> => {
        let parent = map.get(id);
        if (!parent) {
          parent = { data: {}, subcollections: new Map() };
          map.set(id, parent);
        }
        let sub = parent.subcollections.get(subName);
        if (!sub) {
          sub = new Map<string, StoredDoc>();
          parent.subcollections.set(subName, sub);
        }
        return sub;
      };
      const existingSub = entry?.subcollections.get(subName);
      return makeCollectionRef(existingSub ?? getSubMap());
    },
  });

  const makeCollectionRef = (map: Map<string, StoredDoc>): any => ({
    doc(id: string) {
      return makeDocRef(map, id);
    },
    async listDocuments() {
      return Array.from(map.keys()).map((id) => makeDocRef(map, id));
    },
    limit(n: number) {
      return {
        async get() {
          const docs = Array.from(map.entries())
            .slice(0, n)
            .map(([id, entry]) => ({
              id,
              exists: true,
              data: () => ({ ...entry.data }),
              ref: makeDocRef(map, id),
            }));
          return { docs, empty: docs.length === 0 };
        },
      };
    },
    async get() {
      const docs = Array.from(map.entries()).map(([id, entry]) => ({
        id,
        exists: true,
        data: () => ({ ...entry.data }),
        ref: makeDocRef(map, id),
      }));
      return { docs, empty: docs.length === 0 };
    },
    where(field: string, _op: string, value: unknown) {
      const filterDocs = () =>
        Array.from(map.entries())
          .filter(([, entry]) => entry.data[field] === value)
          .map(([id, entry]) => ({
            id,
            exists: true,
            data: () => ({ ...entry.data }),
            ref: makeDocRef(map, id),
          }));
      return {
        limit(n: number) {
          return {
            async get() {
              const docs = filterDocs().slice(0, n);
              return { docs, empty: docs.length === 0 };
            },
          };
        },
        async get() {
          const docs = filterDocs();
          return { docs, empty: docs.length === 0 };
        },
      };
    },
  });

  return {
    collections,
    seed(collectionName: string, docId: string, data: Record<string, unknown>) {
      const col = ensureCollection(collectionName);
      col.set(docId, { data: { ...data }, subcollections: new Map() });
      return makeDocRef(col, docId);
    },
    seedSub(
      collectionName: string,
      docId: string,
      subName: string,
      subDocId: string,
      data: Record<string, unknown>,
    ) {
      const col = ensureCollection(collectionName);
      let parent = col.get(docId);
      if (!parent) {
        parent = { data: {}, subcollections: new Map() };
        col.set(docId, parent);
      }
      let sub = parent.subcollections.get(subName);
      if (!sub) {
        sub = new Map<string, StoredDoc>();
        parent.subcollections.set(subName, sub);
      }
      sub.set(subDocId, { data: { ...data }, subcollections: new Map() });
    },
    collection(name: string) {
      return makeCollectionRef(ensureCollection(name));
    },
    batch() {
      const ops: Array<() => Promise<void>> = [];
      return {
        delete(ref: any) {
          ops.push(() => ref.delete());
        },
        set(ref: any, data: Record<string, unknown>, opts?: { merge?: boolean }) {
          ops.push(() => ref.set(data, opts));
        },
        async commit() {
          for (const op of ops) {
            await op();
          }
        },
      };
    },
  };
}

function createFakeAzureSdk(initialBlobs: string[]) {
  const blobs = new Set(initialBlobs);
  const deletedBlobs: string[] = [];

  const sdk = {
    BlobServiceClient: {
      fromConnectionString() {
        return {
          getContainerClient() {
            return {
              async *listBlobsFlat({ prefix }: { prefix: string }) {
                for (const name of Array.from(blobs)) {
                  if (name.startsWith(prefix)) {
                    yield { name };
                  }
                }
              },
              getBlockBlobClient(name: string) {
                return {
                  async deleteIfExists() {
                    const existed = blobs.delete(name);
                    if (existed) deletedBlobs.push(name);
                    return { succeeded: existed };
                  },
                };
              },
            };
          },
        };
      },
    },
  };

  return { sdk: sdk as unknown as typeof import('@azure/storage-blob'), blobs, deletedBlobs };
}

function createMockRes() {
  let statusCode = 200;
  let body: any = null;
  const res: any = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: any) {
      body = payload;
      return res;
    },
    getStatus: () => statusCode,
    getBody: () => body,
  };
  return res;
}

describe('DELETE /api/account cascading deletion handler', () => {
  it('rejects requests without explicit confirm: true', async () => {
    const db = createFakeFirestore();
    const deps: CascadingDeletionDeps = {
      getDb: () => db,
      getAdminAuth: () => ({ deleteUser: async () => {} }),
      getAzureStorageConfig: () => null,
      deleteUserSqlRecords: async () => ({ skipped: true, deletedRows: 0 }),
      deleteTenantSqlRecords: async () => ({ skipped: true, deletedRows: 0 }),
    };

    const handler = createDeleteAccountHandler(deps);
    const req: any = {
      auth: {
        decodedToken: { uid: 'user-1' },
        identity: { uid: 'user-1', role: 'standard_user', isSuperAdmin: false, tenantId: null },
      },
      body: {},
    };
    const res = createMockRes();
    await handler(req, res, () => {});

    assert.strictEqual(res.getStatus(), 400);
    assert.strictEqual(res.getBody().code, 'DELETION_CONFIRMATION_REQUIRED');
  });

  it('cascades deletion across Firestore, PostgreSQL, Azure Blob Storage, and Firebase Auth', async () => {
    const db = createFakeFirestore();
    db.seed('users', 'user-1', { uid: 'user-1', tenantId: 'tenant-a' });
    db.seed('users', 'user-2', { uid: 'user-2', tenantId: 'tenant-a' });
    db.seed('user_profiles', 'user-1', { uid: 'user-1' });
    db.seed('userPreferences', 'user-1', { zoom: 12 });
    db.seed('layer_preferences', 'user-1', { defaultViews: ['zoning'] });
    db.seed('saved_projects', 'proj-1', { ownerUid: 'user-1', tenantId: 'tenant-a' });
    db.seed('saved_projects', 'proj-2', { ownerUid: 'user-2', tenantId: 'tenant-a' });
    db.seed('bookmarks', 'bm-1', { ownerUid: 'user-1' });
    db.seed('import_jobs', 'job-1', { ownerId: 'user-1', tenantId: 'tenant-a' });
    db.seedSub('import_jobs', 'job-1', 'rows', 'chunk-0', { ownerId: 'user-1' });

    const { sdk, blobs, deletedBlobs } = createFakeAzureSdk([
      'users/user-1/parcels.geojson',
      'users/user-1/avatar.png',
      'users/user-2/other.geojson',
    ]);

    const deletedAuthUids: string[] = [];
    const deletedSqlUids: string[] = [];

    const deps: CascadingDeletionDeps = {
      getDb: () => db,
      getAdminAuth: () => ({
        async deleteUser(uid: string) {
          deletedAuthUids.push(uid);
        },
      }),
      getAzureStorageConfig: () => ({
        connectionString: 'DefaultEndpointsProtocol=https;AccountName=test;AccountKey=abc==',
        account: 'test',
        container: 'app-uploads',
      }),
      loadAzureBlobSdk: async () => sdk,
      deleteUserSqlRecords: async (uid: string) => {
        deletedSqlUids.push(uid);
        return { skipped: false, deletedRows: 4 };
      },
      deleteTenantSqlRecords: async () => ({ skipped: true, deletedRows: 0 }),
    };

    const handler = createDeleteAccountHandler(deps);
    const req: any = {
      auth: {
        decodedToken: { uid: 'user-1' },
        identity: { uid: 'user-1', role: 'standard_user', isSuperAdmin: false, tenantId: 'tenant-a' },
      },
      body: { confirm: true },
    };
    const res = createMockRes();
    await handler(req, res, () => {});

    assert.strictEqual(res.getStatus(), 200);
    const body = res.getBody();
    assert.strictEqual(body.success, true);
    assert.strictEqual(body.deleted.firebaseAuthDeleted, true);
    assert.strictEqual(body.deleted.sql.deletedRows, 4);
    assert.strictEqual(body.deleted.azureBlobs.deletedCount, 2);

    assert.deepStrictEqual(deletedAuthUids, ['user-1']);
    assert.deepStrictEqual(deletedSqlUids, ['user-1']);
    assert.deepStrictEqual(deletedBlobs.sort(), [
      'users/user-1/avatar.png',
      'users/user-1/parcels.geojson',
    ]);
    assert.strictEqual(blobs.has('users/user-2/other.geojson'), true);

    assert.strictEqual(db.collections.get('users')?.has('user-1'), false);
    assert.strictEqual(db.collections.get('users')?.has('user-2'), true);
    assert.strictEqual(db.collections.get('userPreferences')?.has('user-1'), false);
    assert.strictEqual(db.collections.get('saved_projects')?.has('proj-1'), false);
    assert.strictEqual(db.collections.get('saved_projects')?.has('proj-2'), true);
    assert.strictEqual(db.collections.get('import_jobs')?.has('job-1'), false);
  });
});

describe('DELETE /api/tenants/:tenantId cascading deletion handler', () => {
  it('validates tenantId format and rejects path traversal', () => {
    assert.strictEqual(isValidTenantId('tenant-alpha_01'), true);
    assert.strictEqual(isValidTenantId('../other'), false);
    assert.strictEqual(isValidTenantId(''), false);
  });

  it('rejects cross-tenant deletion by a tenant_admin with 403', async () => {
    const deps: CascadingDeletionDeps = {
      getDb: () => createFakeFirestore(),
      getAdminAuth: () => ({}),
      getAzureStorageConfig: () => null,
      deleteUserSqlRecords: async () => ({ skipped: true, deletedRows: 0 }),
      deleteTenantSqlRecords: async () => ({ skipped: true, deletedRows: 0 }),
    };

    const handler = createDeleteTenantHandler(deps);
    const req: any = {
      params: { tenantId: 'tenant-beta' },
      auth: {
        decodedToken: { uid: 'admin-a' },
        identity: { uid: 'admin-a', role: 'tenant_admin', isSuperAdmin: false, tenantId: 'tenant-alpha' },
      },
    };
    const res = createMockRes();
    await handler(req, res, () => {});

    assert.strictEqual(res.getStatus(), 403);
    assert.strictEqual(res.getBody().code, 'TENANT_DELETION_FORBIDDEN');
  });

  it('cascades deletion across tenant subcollections, tenant-scoped docs, member claims, SQL, and Azure blobs', async () => {
    const db = createFakeFirestore();
    db.seed('tenants', 'tenant-alpha', { name: 'Alpha Org' });
    db.seedSub('tenants', 'tenant-alpha', 'roles', 'analyst', { name: 'Analyst' });
    db.seedSub('tenants', 'tenant-alpha', 'config', 'branding', { primary: '#0e98d9' });
    db.seedSub('tenants', 'tenant-alpha', 'api_keys', 'key-1', { hash: 'abc' });
    db.seed('subscriptions', 'tenant-alpha', { tier: 'pro' });
    db.seed('saved_projects', 'p-alpha', { tenantId: 'tenant-alpha', ownerUid: 'u-1' });
    db.seed('saved_projects', 'p-beta', { tenantId: 'tenant-beta', ownerUid: 'u-2' });
    db.seed('tenant_invites', 'INV-123', { tenantId: 'tenant-alpha' });
    db.seed('import_jobs', 'job-alpha', { tenantId: 'tenant-alpha', ownerId: 'u-1' });
    db.seedSub('import_jobs', 'job-alpha', 'rows', 'chunk-0', { tenantId: 'tenant-alpha' });
    db.seed('users', 'u-1', { uid: 'u-1', tenantId: 'tenant-alpha', role: 'tenant_admin' });
    db.seed('user_profiles', 'u-1', { uid: 'u-1', tenantId: 'tenant-alpha', role: 'tenant_admin' });
    db.seed('users', 'u-super', { uid: 'u-super', tenantId: 'tenant-alpha', role: 'super_admin', isSuperAdmin: true });

    const { sdk, blobs, deletedBlobs } = createFakeAzureSdk([
      'tenants/tenant-alpha/overlays/properties-v1.geojson',
      'tenants/tenant-beta/overlays/properties-v1.geojson',
    ]);

    const updatedClaims: Record<string, Record<string, unknown>> = {};
    const deletedSqlTenants: string[] = [];

    const deps: CascadingDeletionDeps = {
      getDb: () => db,
      getAdminAuth: () => ({
        async getUser(uid: string) {
          if (uid === 'u-1') {
            return { uid, customClaims: { tenantId: 'tenant-alpha', role: 'tenant_admin' } };
          }
          return { uid, customClaims: { tenantId: 'tenant-alpha', role: 'super_admin', isSuperAdmin: true } };
        },
        async setCustomUserClaims(uid: string, claims: Record<string, unknown>) {
          updatedClaims[uid] = claims;
        },
      }),
      getAzureStorageConfig: () => ({
        connectionString: 'DefaultEndpointsProtocol=https;AccountName=test;AccountKey=abc==',
        account: 'test',
        container: 'app-uploads',
      }),
      loadAzureBlobSdk: async () => sdk,
      deleteUserSqlRecords: async () => ({ skipped: true, deletedRows: 0 }),
      deleteTenantSqlRecords: async (tenantId: string) => {
        deletedSqlTenants.push(tenantId);
        return { skipped: false, deletedRows: 7 };
      },
    };

    const handler = createDeleteTenantHandler(deps);
    const req: any = {
      params: { tenantId: 'tenant-alpha' },
      auth: {
        decodedToken: { uid: 'u-super' },
        identity: { uid: 'u-super', role: 'super_admin', isSuperAdmin: true, tenantId: null },
      },
    };
    const res = createMockRes();
    await handler(req, res, () => {});

    assert.strictEqual(res.getStatus(), 200);
    const body = res.getBody();
    assert.strictEqual(body.success, true);
    assert.strictEqual(body.tenantId, 'tenant-alpha');
    assert.strictEqual(body.deleted.detachedMembers, 2);
    assert.strictEqual(body.deleted.sql.deletedRows, 7);
    assert.strictEqual(body.deleted.azureBlobs.deletedCount, 1);

    assert.deepStrictEqual(deletedSqlTenants, ['tenant-alpha']);
    assert.deepStrictEqual(deletedBlobs, ['tenants/tenant-alpha/overlays/properties-v1.geojson']);
    assert.strictEqual(blobs.has('tenants/tenant-beta/overlays/properties-v1.geojson'), true);

    assert.strictEqual(db.collections.get('tenants')?.has('tenant-alpha'), false);
    assert.strictEqual(db.collections.get('subscriptions')?.has('tenant-alpha'), false);
    assert.strictEqual(db.collections.get('saved_projects')?.has('p-alpha'), false);
    assert.strictEqual(db.collections.get('saved_projects')?.has('p-beta'), true);
    assert.strictEqual(db.collections.get('tenant_invites')?.has('INV-123'), false);
    assert.strictEqual(db.collections.get('import_jobs')?.has('job-alpha'), false);

    // Member detachment: regular tenant_admin downgraded to standard_user, super_admin preserved
    assert.strictEqual(db.collections.get('users')?.get('u-1')?.data.tenantId, null);
    assert.strictEqual(db.collections.get('users')?.get('u-1')?.data.role, 'standard_user');
    assert.strictEqual(db.collections.get('users')?.get('u-super')?.data.tenantId, null);
    assert.strictEqual(db.collections.get('users')?.get('u-super')?.data.role, 'super_admin');
    assert.deepStrictEqual(updatedClaims['u-1'], { tenantId: null, role: 'standard_user' });
    assert.deepStrictEqual(updatedClaims['u-super'], {
      tenantId: null,
      role: 'super_admin',
      isSuperAdmin: true,
    });
  });
});

describe('Phase 1 Firestore TTL, Azure Blob Lifecycle, and UI/Policy contracts', () => {
  it('firestore.indexes.json declares TTL fieldOverrides for support_tickets, tenant_invites, import_jobs, and rows', () => {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'firestore.indexes.json'), 'utf8');
    const parsed = JSON.parse(raw);
    assert.ok(Array.isArray(parsed.fieldOverrides), 'fieldOverrides must be an array');

    for (const collectionGroup of ['support_tickets', 'tenant_invites', 'import_jobs', 'rows']) {
      const override = parsed.fieldOverrides.find(
        (entry: any) => entry.collectionGroup === collectionGroup && entry.fieldPath === 'ttlExpiresAt',
      );
      assert.ok(override, `missing ttlExpiresAt fieldOverride for ${collectionGroup}`);
      assert.strictEqual(override.ttl, true, `${collectionGroup} fieldOverride must enable ttl: true`);
    }
  });

  it('infra/azure-blob-lifecycle-policy.json covers users/ and tenants/ prefixes', () => {
    const raw = fs.readFileSync(
      path.resolve(process.cwd(), 'infra/azure-blob-lifecycle-policy.json'),
      'utf8',
    );
    const parsed = JSON.parse(raw);
    assert.ok(Array.isArray(parsed.rules) && parsed.rules.length >= 2);
    const allPrefixes = parsed.rules.flatMap((r: any) => r?.definition?.filters?.prefixMatch ?? []);
    assert.ok(
      allPrefixes.some((p: string) => p.includes('/users/')),
      'Azure Blob lifecycle rules must include users/ prefix',
    );
    assert.ok(
      allPrefixes.some((p: string) => p.includes('/tenants/')),
      'Azure Blob lifecycle rules must include tenants/ prefix',
    );
  });

  it('ProfilePage invokes DELETE /api/account and TenantsPage invokes DELETE /api/tenants/', () => {
    const profileSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/app/ProfilePage.tsx'),
      'utf8',
    );
    assert.ok(profileSrc.includes("fetch('/api/account'"), 'ProfilePage must invoke DELETE /api/account');
    assert.ok(!profileSrc.includes("category: 'account_deletion'"), 'ProfilePage must not log a support ticket for account deletion');

    const tenantsSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/app/TenantsPage.tsx'),
      'utf8',
    );
    assert.ok(tenantsSrc.includes('/api/tenants/'), 'TenantsPage must invoke DELETE /api/tenants/:tenantId');
    assert.ok(!tenantsSrc.includes('firestoreDeleteDoc'), 'TenantsPage must not delete only the top-level tenant doc client-side');
  });

  it('PrivacyPage discloses cascading deletion, TTL windows, and interim manual POPIA Section 23 / 11(3) support workflow', () => {
    const privacySrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/PrivacyPage.tsx'),
      'utf8',
    );
    assert.ok(privacySrc.includes('Firestore TTL'), 'PrivacyPage must disclose Firestore TTL retention');
    assert.ok(privacySrc.includes('Section 23'), 'PrivacyPage must explain interim POPIA Section 23 workflow');
    assert.ok(privacySrc.includes('Section 11(3)'), 'PrivacyPage must explain interim POPIA Section 11(3) workflow');
    assert.ok(
      privacySrc.includes('not yet live'),
      'PrivacyPage must not claim automated DSAR export or objection handling in Phase 1',
    );
  });
});
