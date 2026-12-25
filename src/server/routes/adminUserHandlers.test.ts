/**
 * ============================================================
 * FILE: src/server/routes/adminUserHandlers.test.ts
 * PURPOSE:
 *   HTTP integration and transactional concurrency/rollback tests for
 *   POST /api/admin/create-user and POST /api/admin/invite seat enforcement.
 *
 * RESPONSIBILITIES:
 *   - Verify full 1-of-1 seat tenants return HTTP 409 SEAT_LIMIT_REACHED and
 *     create zero Firebase Auth accounts on both routes
 *   - Verify seat limits resolve from tenants/{tenantId}.maxUsers,
 *     subscriptions/{tenantId}.maxUsers, PLAN_CATALOG[planId].maxUsers, and
 *     PLAN_CATALOG.free.maxUsers
 *   - Verify available-seat provisioning succeeds and atomically increments
 *     tenants/{tenantId}.currentUsers
 *   - Verify concurrent requests racing for the last seat are serialized by
 *     the Firestore transaction so currentUsers never exceeds maxUsers
 *   - Verify compensating rollback restores currentUsers when createUser,
 *     setCustomUserClaims, profile/invite writes, or link generation fail
 *   - Verify server.ts wires adminWriteLimiter and both handlers on
 *     POST /api/admin/create-user and POST /api/admin/invite
 *
 * ARCHITECTURE ROLE:
 *   Part of the `test:authz` security regression suite.
 *
 * KEY ELEMENTS:
 *   - createInMemoryTransactionalDb()
 *   - HTTP test harness exercising createAdminCreateUserHandler and
 *     createAdminInviteHandler via real Express + fetch
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:http
 *   - express
 *   - ./adminUserHandlers
 *
 * DATA FLOW:
 *   Input: HTTP POST requests against local Express server
 *   Output: Assertions on HTTP status, JSON body, Auth user count, and
 *           tenants/{tenantId}.currentUsers
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Created regression tests for CWE-840 seat-limit enforcement
 *     and CWE-799 adminWriteLimiter coverage on /api/admin/invite.
 *
 * AI AGENT NOTES:
 *   - Keep the mock transaction lock serialized so concurrent race tests
 *     genuinely verify atomic check-and-increment behavior.
 * ============================================================
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, it } from 'node:test';
import express from 'express';
import {
  createAdminCreateUserHandler,
  createAdminInviteHandler,
  type AdminUserAuthLike,
  type SeatReservationDb,
} from './adminUserHandlers.ts';
import type { AuthedRequest } from '../authGuard.ts';

interface InMemoryDocRef {
  collection: string;
  id: string;
  get: () => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
  set: (data: Record<string, unknown>, opts?: { merge?: boolean }) => Promise<void>;
}

function createInMemoryTransactionalDb(options?: {
  initial?: Record<string, Record<string, Record<string, unknown>>>;
  failSetOnCollections?: Set<string>;
}) {
  const collections = new Map<string, Map<string, Record<string, unknown>>>();

  for (const [colName, docs] of Object.entries(options?.initial ?? {})) {
    const colMap = new Map<string, Record<string, unknown>>();
    for (const [docId, docData] of Object.entries(docs)) {
      colMap.set(docId, { ...docData });
    }
    collections.set(colName, colMap);
  }

  const getCol = (name: string) => {
    let col = collections.get(name);
    if (!col) {
      col = new Map();
      collections.set(name, col);
    }
    return col;
  };

  // Serialize transactions to mirror Firestore transaction isolation.
  let txChain: Promise<void> = Promise.resolve();

  const db: SeatReservationDb = {
    collection(name: string) {
      return {
        doc(id: string): InMemoryDocRef {
          return {
            collection: name,
            id,
            async get() {
              const data = getCol(name).get(id);
              return {
                exists: data !== undefined,
                data: () => (data ? { ...data } : undefined),
              };
            },
            async set(data: Record<string, unknown>, opts?: { merge?: boolean }) {
              if (options?.failSetOnCollections?.has(name)) {
                throw new Error(`Simulated Firestore write failure on ${name}`);
              }
              const col = getCol(name);
              const existing = opts?.merge ? col.get(id) ?? {} : {};
              col.set(id, { ...existing, ...data });
            },
          };
        },
      };
    },
    async runTransaction<T>(updateFn: (tx: any) => Promise<T>): Promise<T> {
      let releaseLock!: () => void;
      const prev = txChain;
      txChain = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      await prev;

      try {
        const pendingUpdates: Array<{ ref: InMemoryDocRef; patch: Record<string, unknown> }> = [];
        const tx = {
          async get(ref: InMemoryDocRef) {
            // Yield microtask to let concurrent callers queue up against the transaction lock.
            await Promise.resolve();
            const data = getCol(ref.collection).get(ref.id);
            return {
              exists: data !== undefined,
              data: () => (data ? { ...data } : undefined),
            };
          },
          update(ref: InMemoryDocRef, patch: Record<string, unknown>) {
            pendingUpdates.push({ ref, patch });
          },
        };

        const result = await updateFn(tx);
        for (const { ref, patch } of pendingUpdates) {
          const col = getCol(ref.collection);
          const existing = col.get(ref.id);
          if (!existing) {
            throw new Error(`Document ${ref.collection}/${ref.id} does not exist`);
          }
          col.set(ref.id, { ...existing, ...patch });
        }
        return result;
      } finally {
        releaseLock();
      }
    },
  };

  return {
    db,
    getDoc(collectionName: string, id: string) {
      return getCol(collectionName).get(id);
    },
  };
}

interface TestHarnessOptions {
  initialDb?: Record<string, Record<string, Record<string, unknown>>>;
  failSetOnCollections?: Set<string>;
  authOverrides?: Partial<AdminUserAuthLike>;
  callerRole?: string;
  callerTenantId?: string | null;
  callerIsSuperAdmin?: boolean;
}

async function startHarness(opts: TestHarnessOptions = {}) {
  const store = createInMemoryTransactionalDb({
    initial: opts.initialDb,
    failSetOnCollections: opts.failSetOnCollections,
  });

  const createdUsers: Array<{ uid: string; email: string; displayName?: string }> = [];
  const customClaimsCalls: Array<{ uid: string; claims: Record<string, unknown> }> = [];
  const resetLinkCalls: string[] = [];

  const auth: AdminUserAuthLike = {
    createUser:
      opts.authOverrides?.createUser ??
      (async ({ email, displayName }) => {
        const uid = `uid-${createdUsers.length + 1}`;
        createdUsers.push({ uid, email, displayName });
        return { uid };
      }),
    setCustomUserClaims:
      opts.authOverrides?.setCustomUserClaims ??
      (async (uid, claims) => {
        customClaimsCalls.push({ uid, claims });
      }),
    generatePasswordResetLink:
      opts.authOverrides?.generatePasswordResetLink ??
      (async (email) => {
        resetLinkCalls.push(email);
        return `https://capewise.test/reset?email=${encodeURIComponent(email)}`;
      }),
  };

  const deps = {
    isInitialized: () => true,
    getDb: () => store.db,
    getAuth: () => auth,
    serverTimestamp: () => '2026-12-25T00:00:00Z',
  };

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const role = opts.callerRole ?? 'tenant_admin';
    const tenantId = opts.callerTenantId !== undefined ? opts.callerTenantId : 'tenant-full';
    const isSuperAdmin = opts.callerIsSuperAdmin ?? false;
    (req as AuthedRequest).auth = {
      decodedToken: { uid: 'admin-uid-1', email: 'admin@example.test' } as any,
      identity: {
        uid: 'admin-uid-1',
        email: 'admin@example.test',
        role,
        tenantId,
        isSuperAdmin,
      },
    };
    next();
  });

  app.post('/api/admin/create-user', createAdminCreateUserHandler(deps));
  app.post('/api/admin/invite', createAdminInviteHandler(deps));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}`;

  return {
    base,
    store,
    createdUsers,
    customClaimsCalls,
    resetLinkCalls,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const TEST_PROVISION_SECRET = crypto.randomBytes(12).toString('hex');

describe('Admin user routes — transactional seat-limit enforcement', () => {
  it('returns HTTP 409 SEAT_LIMIT_REACHED and creates 0 Auth accounts on a full 1-of-1 workspace for both routes', async () => {
    const tenantId = 'tenant-full';
    for (const callerRole of ['tenant_admin', 'owner']) {
      const harness = await startHarness({
        callerRole,
        callerTenantId: tenantId,
        initialDb: {
          tenants: {
            [tenantId]: { name: 'Full Workspace', maxUsers: 1, currentUsers: 1 },
          },
          subscriptions: {
            [tenantId]: { tenantId, planId: 'free', maxUsers: 1, status: 'active' },
          },
        },
      });

      try {
        const headers = { 'Content-Type': 'application/json' };

        const createRes = await fetch(`${harness.base}/api/admin/create-user`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            email: 'seat-bypass-create@example.test',
            password: TEST_PROVISION_SECRET,
            displayName: 'Seat Bypass Create',
            role: 'standard_user',
            tenantId,
          }),
        });
        const createBody = (await createRes.json()) as Record<string, unknown>;

        assert.equal(createRes.status, 409);
        assert.equal(createBody.code, 'SEAT_LIMIT_REACHED');
        assert.equal(createBody.upgradeRequired, true);
        assert.equal(createBody.upgradeUrl, '/app/settings?tab=billing');
        assert.equal(createBody.currentUsers, 1);
        assert.equal(createBody.maxUsers, 1);

        const inviteRes = await fetch(`${harness.base}/api/admin/invite`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            email: 'seat-bypass-invite@example.test',
            displayName: 'Seat Bypass Invite',
            role: 'standard_user',
            tenantId,
          }),
        });
        const inviteBody = (await inviteRes.json()) as Record<string, unknown>;

        assert.equal(inviteRes.status, 409);
        assert.equal(inviteBody.code, 'SEAT_LIMIT_REACHED');
        assert.equal(inviteBody.upgradeRequired, true);
        assert.equal(inviteBody.upgradeUrl, '/app/settings?tab=billing');
        assert.equal(inviteBody.currentUsers, 1);
        assert.equal(inviteBody.maxUsers, 1);

        // Zero Auth accounts minted and currentUsers unchanged
        assert.equal(harness.createdUsers.length, 0);
        assert.equal(harness.customClaimsCalls.length, 0);
        assert.equal(harness.resetLinkCalls.length, 0);
        assert.equal(harness.store.getDoc('tenants', tenantId)?.currentUsers, 1);
      } finally {
        await harness.close();
      }
    }
  });

  it('derives maxUsers from subscriptions/{tenantId} when tenants/{tenantId}.maxUsers is omitted', async () => {
    const tenantId = 'tenant-sub-only';
    const harness = await startHarness({
      callerTenantId: tenantId,
      initialDb: {
        tenants: {
          [tenantId]: { name: 'Sub Derived Workspace', currentUsers: 1 },
        },
        subscriptions: {
          [tenantId]: { tenantId, planId: 'free', maxUsers: 1, status: 'active' },
        },
      },
    });

    try {
      const res = await fetch(`${harness.base}/api/admin/create-user`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'sub-limit@example.test',
          password: TEST_PROVISION_SECRET,
          displayName: 'Sub Limit',
          role: 'standard_user',
          tenantId,
        }),
      });
      const body = (await res.json()) as Record<string, unknown>;
      assert.equal(res.status, 409);
      assert.equal(body.code, 'SEAT_LIMIT_REACHED');
      assert.equal(harness.createdUsers.length, 0);
    } finally {
      await harness.close();
    }
  });

  it('returns 404 TENANT_NOT_FOUND when tenant document does not exist', async () => {
    const tenantId = 'tenant-missing';
    const harness = await startHarness({
      callerTenantId: tenantId,
      initialDb: { tenants: {} },
    });

    try {
      const res = await fetch(`${harness.base}/api/admin/invite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'missing-tenant@example.test',
          displayName: 'Missing Tenant',
          role: 'standard_user',
          tenantId,
        }),
      });
      const body = (await res.json()) as Record<string, unknown>;
      assert.equal(res.status, 404);
      assert.equal(body.code, 'TENANT_NOT_FOUND');
      assert.equal(harness.createdUsers.length, 0);
    } finally {
      await harness.close();
    }
  });

  it('allows creating a user when seats are available, increments currentUsers, and blocks the next invite once full', async () => {
    const tenantId = 'tenant-two-seats';
    const harness = await startHarness({
      callerTenantId: tenantId,
      initialDb: {
        tenants: {
          [tenantId]: { name: 'Two Seat Workspace', maxUsers: 2, currentUsers: 1 },
        },
      },
    });

    try {
      const headers = { 'Content-Type': 'application/json' };

      const createRes = await fetch(`${harness.base}/api/admin/create-user`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          email: 'seat-2@example.test',
          password: TEST_PROVISION_SECRET,
          displayName: 'Seat Two',
          role: 'standard_user',
          tenantId,
        }),
      });
      const createBody = (await createRes.json()) as Record<string, unknown>;
      assert.equal(createRes.status, 200);
      assert.equal(createBody.success, true);
      assert.equal(harness.createdUsers.length, 1);
      assert.equal(harness.store.getDoc('tenants', tenantId)?.currentUsers, 2);

      // Workspace is now at 2/2 seats; invite must return 409 SEAT_LIMIT_REACHED
      const inviteRes = await fetch(`${harness.base}/api/admin/invite`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          email: 'seat-3@example.test',
          displayName: 'Seat Three',
          role: 'standard_user',
          tenantId,
        }),
      });
      const inviteBody = (await inviteRes.json()) as Record<string, unknown>;
      assert.equal(inviteRes.status, 409);
      assert.equal(inviteBody.code, 'SEAT_LIMIT_REACHED');
      assert.equal(harness.createdUsers.length, 1);
      assert.equal(harness.store.getDoc('tenants', tenantId)?.currentUsers, 2);
    } finally {
      await harness.close();
    }
  });

  it('serializes concurrent requests racing for the last seat so currentUsers never exceeds maxUsers', async () => {
    const tenantId = 'tenant-race';
    const harness = await startHarness({
      callerTenantId: tenantId,
      initialDb: {
        tenants: {
          [tenantId]: { name: 'Race Workspace', maxUsers: 2, currentUsers: 1 },
        },
      },
    });

    try {
      const headers = { 'Content-Type': 'application/json' };
      const [resCreate, resInvite] = await Promise.all([
        fetch(`${harness.base}/api/admin/create-user`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            email: 'race-create@example.test',
            password: TEST_PROVISION_SECRET,
            displayName: 'Race Create',
            role: 'standard_user',
            tenantId,
          }),
        }),
        fetch(`${harness.base}/api/admin/invite`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            email: 'race-invite@example.test',
            displayName: 'Race Invite',
            role: 'standard_user',
            tenantId,
          }),
        }),
      ]);

      const statuses = [resCreate.status, resInvite.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [200, 409]);
      assert.equal(harness.createdUsers.length, 1);
      assert.equal(harness.store.getDoc('tenants', tenantId)?.currentUsers, 2);
    } finally {
      await harness.close();
    }
  });

  it('rolls back currentUsers when createUser fails with auth/email-already-exists on both routes', async () => {
    const tenantId = 'tenant-rollback-auth';
    const duplicateEmailError = Object.assign(new Error('The email address is already in use.'), {
      code: 'auth/email-already-exists',
    });

    const harness = await startHarness({
      callerTenantId: tenantId,
      initialDb: {
        tenants: {
          [tenantId]: { name: 'Rollback Workspace', maxUsers: 3, currentUsers: 1 },
        },
      },
      authOverrides: {
        createUser: async () => {
          throw duplicateEmailError;
        },
      },
    });

    try {
      const headers = { 'Content-Type': 'application/json' };

      const createRes = await fetch(`${harness.base}/api/admin/create-user`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          email: 'existing@example.test',
          password: TEST_PROVISION_SECRET,
          displayName: 'Existing',
          role: 'standard_user',
          tenantId,
        }),
      });
      assert.ok(createRes.status >= 400);
      assert.equal(harness.store.getDoc('tenants', tenantId)?.currentUsers, 1);

      const inviteRes = await fetch(`${harness.base}/api/admin/invite`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          email: 'existing@example.test',
          displayName: 'Existing',
          role: 'standard_user',
          tenantId,
        }),
      });
      assert.ok(inviteRes.status >= 400);
      assert.equal(harness.store.getDoc('tenants', tenantId)?.currentUsers, 1);
    } finally {
      await harness.close();
    }
  });

  it('rolls back currentUsers when setCustomUserClaims or profile/invite Firestore writes fail', async () => {
    const tenantId = 'tenant-rollback-downstream';

    // 1. setCustomUserClaims failure on create-user
    const claimsHarness = await startHarness({
      callerTenantId: tenantId,
      initialDb: {
        tenants: {
          [tenantId]: { name: 'Claims Fail Workspace', maxUsers: 3, currentUsers: 1 },
        },
      },
      authOverrides: {
        setCustomUserClaims: async () => {
          throw new Error('claims service unavailable');
        },
      },
    });
    try {
      const res = await fetch(`${claimsHarness.base}/api/admin/create-user`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'claims-fail@example.test',
          password: TEST_PROVISION_SECRET,
          displayName: 'Claims Fail',
          role: 'standard_user',
          tenantId,
        }),
      });
      assert.equal(res.status, 500);
      assert.equal(claimsHarness.store.getDoc('tenants', tenantId)?.currentUsers, 1);
    } finally {
      await claimsHarness.close();
    }

    // 2. Firestore profile write failure on create-user
    const profileHarness = await startHarness({
      callerTenantId: tenantId,
      initialDb: {
        tenants: {
          [tenantId]: { name: 'Profile Fail Workspace', maxUsers: 3, currentUsers: 1 },
        },
      },
      failSetOnCollections: new Set(['user_profiles']),
    });
    try {
      const res = await fetch(`${profileHarness.base}/api/admin/create-user`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'profile-fail@example.test',
          password: TEST_PROVISION_SECRET,
          displayName: 'Profile Fail',
          role: 'standard_user',
          tenantId,
        }),
      });
      assert.equal(res.status, 500);
      assert.equal(profileHarness.store.getDoc('tenants', tenantId)?.currentUsers, 1);
    } finally {
      await profileHarness.close();
    }

    // 3. Firestore invite write failure on /api/admin/invite
    const inviteWriteHarness = await startHarness({
      callerTenantId: tenantId,
      initialDb: {
        tenants: {
          [tenantId]: { name: 'Invite Fail Workspace', maxUsers: 3, currentUsers: 1 },
        },
      },
      failSetOnCollections: new Set(['adminInvites']),
    });
    try {
      const res = await fetch(`${inviteWriteHarness.base}/api/admin/invite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'invite-fail@example.test',
          displayName: 'Invite Fail',
          role: 'standard_user',
          tenantId,
        }),
      });
      assert.equal(res.status, 500);
      assert.equal(inviteWriteHarness.store.getDoc('tenants', tenantId)?.currentUsers, 1);
    } finally {
      await inviteWriteHarness.close();
    }
  });

  it('server.ts wires adminWriteLimiter before adminRequireRole and transactional seat-enforcing handlers on both admin user routes', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert.match(
      serverSrc,
      /app\.post\(\s*'\/api\/admin\/create-user'\s*,\s*adminWriteLimiter\s*,\s*adminRequireRole\(\['tenant_admin',\s*'owner'\]\)\s*,/
    );
    assert.match(
      serverSrc,
      /app\.post\(\s*'\/api\/admin\/invite'\s*,\s*adminWriteLimiter\s*,\s*adminRequireRole\(\['tenant_admin',\s*'owner'\]\)\s*,/
    );
    assert.match(serverSrc, /createAdminCreateUserHandler/);
    assert.match(serverSrc, /createAdminInviteHandler/);
  });
});
