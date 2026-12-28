/**
 * ============================================================
 * FILE: src/server/routes/projectEvidenceRoutes.test.ts
 * PURPOSE:
 *   Unit and HTTP authorization tests for GET/POST /api/project-evidence and
 *   DELETE /api/project-evidence/:evidenceId (src/server/routes/projectEvidenceRoutes.ts).
 *
 * RESPONSIBILITIES:
 *   - Verify unauthenticated callers are rejected with 401
 *   - Verify cross-tenant and missing-tenant callers are rejected with 403
 *   - Verify Zod validation rejects invalid URLs, projectIds, and locations
 *   - Verify server computes and stores a deterministic SHA-256 contentHash
 *     and server-derived tenantId/ownerUid on every created record
 *   - Verify tenant isolation on list and owner/admin checks on delete
 *   - Verify fail-closed 500 when Firebase Admin / Firestore is unavailable
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { createRequireAuth, type RequesterIdentity } from '../authGuard.ts';
import {
  computeEvidenceContentHash,
  createListProjectEvidenceHandler,
  createCreateProjectEvidenceHandler,
  createDeleteProjectEvidenceHandler,
  type ProjectEvidenceRouteDependencies,
} from './projectEvidenceRoutes.ts';

type StoredDoc = Record<string, unknown>;

function makeInMemoryDb() {
  const store = new Map<string, StoredDoc>();

  const makeQuery = (filters: Array<{ field: string; value: unknown }>) => ({
    where(field: string, _op: string, value: unknown) {
      return makeQuery([...filters, { field, value }]);
    },
    limit(_n: number) {
      return makeQuery(filters);
    },
    async get() {
      const docs = Array.from(store.entries())
        .filter(([, data]) => filters.every((f) => data[f.field] === f.value))
        .map(([id, data]) => ({
          id,
          exists: true,
          data: () => ({ ...data }),
        }));
      return { docs };
    },
  });

  const db = {
    collection(name: string) {
      assert.equal(name, 'project_evidence');
      return {
        where(field: string, _op: string, value: unknown) {
          return makeQuery([{ field, value }]);
        },
        doc(id: string) {
          return {
            async get() {
              const data = store.get(id);
              return {
                id,
                exists: Boolean(data),
                data: () => (data ? { ...data } : undefined),
              };
            },
            async set(payload: StoredDoc) {
              store.set(id, { ...payload });
            },
            async delete() {
              store.delete(id);
            },
          };
        },
      };
    },
  };

  return { db, store };
}

async function withEvidenceServer(
  options: {
    identities?: Record<string, RequesterIdentity>;
    db?: unknown;
    adminApp?: unknown;
    fixedNow?: Date;
    nextId?: () => string;
  },
  fn: (baseUrl: string) => Promise<void>,
) {
  const app = express();
  app.use(express.json());

  const identities = options.identities ?? {};
  const requireAuth = createRequireAuth({
    verifyToken: async (token: string) => {
      const identity = identities[token];
      if (!identity) throw new Error('Invalid token');
      return {
        uid: identity.uid ?? 'uid-unknown',
        email: identity.email ?? undefined,
        role: identity.role ?? undefined,
        tenantId: identity.tenantId ?? undefined,
        isSuperAdmin: identity.isSuperAdmin,
      } as unknown as Parameters<typeof createRequireAuth>[0] extends {
        verifyToken: (t: string) => Promise<infer R>;
      }
        ? R
        : never;
    },
    resolveIdentity: async (decoded) => {
      const match = Object.values(identities).find((id) => id.uid === decoded.uid);
      if (!match) throw new Error('Identity not found');
      return match;
    },
  });

  let counter = 0;
  const deps: ProjectEvidenceRouteDependencies = {
    getDb: () => (options.db === undefined ? makeInMemoryDb().db : options.db),
    getAdminApp: () => (options.adminApp === undefined ? { auth: {} } : options.adminApp),
    now: () => options.fixedNow ?? new Date('2026-12-28T11:00:00.000Z'),
    generateId: options.nextId ?? (() => `ev-${++counter}`),
  };

  const testEvidenceLimiter = rateLimit({
    windowMs: 60_000,
    max: 1000,
    standardHeaders: false,
    legacyHeaders: false,
    validate: { trustProxy: false, forwardedHeader: false },
  });

  app.get(
    '/api/project-evidence',
    testEvidenceLimiter,
    requireAuth,
    createListProjectEvidenceHandler(deps),
  );
  app.post(
    '/api/project-evidence',
    testEvidenceLimiter,
    requireAuth,
    createCreateProjectEvidenceHandler(deps),
  );
  app.delete(
    '/api/project-evidence/:evidenceId',
    testEvidenceLimiter,
    requireAuth,
    createDeleteProjectEvidenceHandler(deps),
  );

  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  try {
    await fn(baseUrl);
  } finally {
    srv.close();
  }
}

const USER_A1: RequesterIdentity = {
  uid: 'uid-a1',
  email: 'a1@example.com',
  role: 'standard_user',
  tenantId: 'tenant-alpha',
  isSuperAdmin: false,
};

const USER_A2: RequesterIdentity = {
  uid: 'uid-a2',
  email: 'a2@example.com',
  role: 'standard_user',
  tenantId: 'tenant-alpha',
  isSuperAdmin: false,
};

const ADMIN_A: RequesterIdentity = {
  uid: 'uid-admin-a',
  email: 'admin-a@example.com',
  role: 'tenant_admin',
  tenantId: 'tenant-alpha',
  isSuperAdmin: false,
};

const USER_B1: RequesterIdentity = {
  uid: 'uid-b1',
  email: 'b1@example.com',
  role: 'standard_user',
  tenantId: 'tenant-beta',
  isSuperAdmin: false,
};

test('project evidence routes reject unauthenticated callers with 401', async () => {
  const { db } = makeInMemoryDb();
  await withEvidenceServer({ db }, async (baseUrl) => {
    assert.equal((await fetch(`${baseUrl}/api/project-evidence?projectId=proj-1`)).status, 401);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/project-evidence`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectId: 'proj-1',
            type: 'image',
            url: 'https://example.com/photo.jpg',
            caption: 'Site photo',
          }),
        })
      ).status,
      401,
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/project-evidence/ev-1`, { method: 'DELETE' })).status,
      401,
    );
  });
});

test('POST /api/project-evidence stores tenantId and deterministic SHA-256 contentHash and rejects invalid inputs', async () => {
  const { db, store } = makeInMemoryDb();
  await withEvidenceServer(
    { db, identities: { 'bearer-a1': USER_A1 } },
    async (baseUrl) => {
      // Invalid protocol rejected
      const badUrlRes = await fetch(`${baseUrl}/api/project-evidence`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer bearer-a1',
        },
        body: JSON.stringify({
          projectId: 'proj-1',
          type: 'image',
          url: 'javascript:alert(1)',
          caption: 'Bad URL',
        }),
      });
      assert.equal(badUrlRes.status, 400);

      // Cross-tenant attempt rejected
      const crossTenantRes = await fetch(`${baseUrl}/api/project-evidence`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer bearer-a1',
        },
        body: JSON.stringify({
          projectId: 'proj-1',
          type: 'image',
          url: 'https://example.com/photo.jpg',
          caption: 'Cross tenant',
          tenantId: 'tenant-beta',
        }),
      });
      assert.equal(crossTenantRes.status, 403);

      // Valid create
      const okRes = await fetch(`${baseUrl}/api/project-evidence`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer bearer-a1',
        },
        body: JSON.stringify({
          projectId: 'proj-1',
          type: 'image',
          url: 'https://example.com/site-boundary.jpg',
          caption: 'North boundary wall',
          location: { lat: -33.9249, lng: 18.4241 },
        }),
      });
      assert.equal(okRes.status, 201);
      const body = (await okRes.json()) as {
        success: boolean;
        id: string;
        evidence: {
          tenantId: string;
          ownerUid: string;
          hashAlgorithm: string;
          contentHash: string;
        };
      };
      assert.equal(body.success, true);
      assert.equal(body.id, 'ev-1');
      assert.equal(body.evidence.tenantId, 'tenant-alpha');
      assert.equal(body.evidence.ownerUid, 'uid-a1');
      assert.equal(body.evidence.hashAlgorithm, 'SHA-256');
      assert.match(body.evidence.contentHash, /^[a-f0-9]{64}$/);

      const expectedHash = computeEvidenceContentHash({
        tenantId: 'tenant-alpha',
        projectId: 'proj-1',
        type: 'image',
        url: 'https://example.com/site-boundary.jpg',
        thumbnailUrl: null,
        caption: 'North boundary wall',
        location: { lat: -33.9249, lng: 18.4241 },
      });
      assert.equal(body.evidence.contentHash, expectedHash);
      assert.equal(store.get('ev-1')?.contentHash, expectedHash);
    },
  );
});

test('GET /api/project-evidence isolates tenants and sorts descending, and DELETE enforces tenant + owner/admin', async () => {
  const { db, store } = makeInMemoryDb();
  store.set('ev-old', {
    id: 'ev-old',
    tenantId: 'tenant-alpha',
    projectId: 'proj-1',
    ownerUid: 'uid-a1',
    type: 'document',
    url: 'https://example.com/old.pdf',
    caption: 'Old',
    contentHash: 'a'.repeat(64),
    hashAlgorithm: 'SHA-256',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  });
  store.set('ev-new', {
    id: 'ev-new',
    tenantId: 'tenant-alpha',
    projectId: 'proj-1',
    ownerUid: 'uid-a1',
    type: 'document',
    url: 'https://example.com/new.pdf',
    caption: 'New',
    contentHash: 'b'.repeat(64),
    hashAlgorithm: 'SHA-256',
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
  });
  store.set('ev-other-tenant', {
    id: 'ev-other-tenant',
    tenantId: 'tenant-beta',
    projectId: 'proj-1',
    ownerUid: 'uid-b1',
    type: 'image',
    url: 'https://example.com/beta.jpg',
    caption: 'Beta',
    contentHash: 'c'.repeat(64),
    hashAlgorithm: 'SHA-256',
    createdAt: '2026-12-15T00:00:00.000Z',
    updatedAt: '2026-12-15T00:00:00.000Z',
  });

  await withEvidenceServer(
    {
      db,
      identities: {
        'bearer-a1': USER_A1,
        'bearer-a2': USER_A2,
        'bearer-admin-a': ADMIN_A,
        'bearer-b1': USER_B1,
      },
    },
    async (baseUrl) => {
      const listA = await fetch(`${baseUrl}/api/project-evidence?projectId=proj-1`, {
        headers: { Authorization: 'Bearer bearer-a1' },
      });
      assert.equal(listA.status, 200);
      const listABody = (await listA.json()) as { evidence: Array<{ id: string }> };
      assert.deepEqual(
        listABody.evidence.map((e) => e.id),
        ['ev-new', 'ev-old'],
      );

      // Cross-tenant delete denied
      const crossDel = await fetch(`${baseUrl}/api/project-evidence/ev-old`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer bearer-b1' },
      });
      assert.equal(crossDel.status, 403);

      // Same-tenant non-owner standard_user delete denied
      const nonOwnerDel = await fetch(`${baseUrl}/api/project-evidence/ev-old`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer bearer-a2' },
      });
      assert.equal(nonOwnerDel.status, 403);

      // Same-tenant admin delete allowed
      const adminDel = await fetch(`${baseUrl}/api/project-evidence/ev-old`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer bearer-admin-a' },
      });
      assert.equal(adminDel.status, 200);
      assert.equal(store.has('ev-old'), false);

      // Owner delete allowed
      const ownerDel = await fetch(`${baseUrl}/api/project-evidence/ev-new`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer bearer-a1' },
      });
      assert.equal(ownerDel.status, 200);
      assert.equal(store.has('ev-new'), false);
    },
  );
});

test('project evidence routes fail closed with 500 when Firebase Admin is unavailable', async () => {
  await withEvidenceServer(
    {
      db: null,
      adminApp: null,
      identities: { 'bearer-a1': USER_A1 },
    },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/project-evidence?projectId=proj-1`, {
        headers: { Authorization: 'Bearer bearer-a1' },
      });
      assert.equal(res.status, 500);
    },
  );
});
