/**
 * ============================================================
 * FILE: src/server/routes/addMemberSeatQuota.test.ts
 * PURPOSE:
 *   Unit and HTTP-level endpoint tests for transactional seat-quota enforcement,
 *   rollback, existing-member role updates, and rate limiting on
 *   POST /api/add-member (CWE-770).
 *
 * RESPONSIBILITIES:
 *   - Verify full single-seat tenant (maxUsers: 1, currentUsers: 1) returns
 *     HTTP 409 SEAT_LIMIT_REACHED with 0 Auth users created
 *   - Verify >10 requests within 15 minutes return HTTP 429 RATE_LIMITED
 *   - Verify missing tenant returns HTTP 404 TENANT_NOT_FOUND before createUser
 *   - Verify atomic currentUsers increment on new member addition and rollback
 *     when createUser or setCustomUserClaims fails
 *   - Verify updating an existing tenant member's role does not consume an extra
 *     seat or fail when currentUsers === maxUsers
 *   - Verify SubscriptionStore / PLAN_CATALOG maxUsers fallback chain
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered test suite for addMemberSeatQuota.ts using node:test and an
 *   ephemeral Express server with express-rate-limit and in-memory Firestore stubs.
 *
 * KEY ELEMENTS:
 *   - createInMemoryDb
 *   - createTestAddMemberApp
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express, express-rate-limit
 *   - ./addMemberSeatQuota.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial test suite for POST /api/add-member rate limit and seat quota.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { PLAN_CATALOG } from '../../services/billing/planCatalog.ts';

import {
  isExistingTenantMember,
  reserveTenantSeat,
  releaseTenantSeat,
  releaseTenantSeatSafe,
  sendSeatReservationError,
  type SeatQuotaDbLike,
  type SeatQuotaTransactionLike,
} from './addMemberSeatQuota.ts';

interface FakeDocRef {
  __col: string;
  __id: string;
  get(): Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
  set(payload: Record<string, unknown>, opts?: { merge?: boolean }): Promise<void>;
}

interface InMemoryStore {
  tenants: Map<string, Record<string, unknown>>;
  subscriptions: Map<string, Record<string, unknown>>;
  users: Map<string, Record<string, unknown>>;
  user_profiles: Map<string, Record<string, unknown>>;
}

function createInMemoryDb(seed?: Partial<Record<keyof InMemoryStore, Record<string, Record<string, unknown>>>>) {
  const store: InMemoryStore = {
    tenants: new Map(Object.entries(seed?.tenants ?? {})),
    subscriptions: new Map(Object.entries(seed?.subscriptions ?? {})),
    users: new Map(Object.entries(seed?.users ?? {})),
    user_profiles: new Map(Object.entries(seed?.user_profiles ?? {})),
  };

  const getMap = (name: string): Map<string, Record<string, unknown>> => {
    if (!(name in store)) {
      throw new Error(`Unexpected collection: ${name}`);
    }
    return store[name as keyof InMemoryStore];
  };

  const db: SeatQuotaDbLike<FakeDocRef> = {
    collection(name: string) {
      const col = getMap(name);
      return {
        doc(id: string): FakeDocRef {
          return {
            __col: name,
            __id: id,
            async get() {
              const data = col.get(id);
              return {
                exists: data !== undefined,
                data: () => (data ? { ...data } : undefined),
              };
            },
            async set(payload: Record<string, unknown>, opts?: { merge?: boolean }) {
              const existing = opts?.merge ? (col.get(id) ?? {}) : {};
              col.set(id, { ...existing, ...payload });
            },
          };
        },
      };
    },
    async runTransaction<T>(fn: (tx: SeatQuotaTransactionLike<FakeDocRef>) => Promise<T>): Promise<T> {
      const tx: SeatQuotaTransactionLike<FakeDocRef> = {
        async get(docRef: FakeDocRef) {
          const col = getMap(docRef.__col);
          const data = col.get(docRef.__id);
          return {
            exists: data !== undefined,
            data: () => (data ? { ...data } : undefined),
          };
        },
        update(docRef: FakeDocRef, patch: Record<string, unknown>) {
          const col = getMap(docRef.__col);
          const existing = col.get(docRef.__id);
          if (!existing) throw new Error(`Doc not found: ${docRef.__col}/${docRef.__id}`);
          col.set(docRef.__id, { ...existing, ...patch });
        },
      };
      return fn(tx);
    },
  };

  return { db, store };
}

test('isExistingTenantMember detects membership from auth claims or profile doc', () => {
  assert.equal(isExistingTenantMember({ tenantId: 'tenant-a' }, null, 'tenant-a'), true);
  assert.equal(isExistingTenantMember(null, { tenantId: 'tenant-a' }, 'tenant-a'), true);
  assert.equal(isExistingTenantMember({ tenantId: 'tenant-b' }, { tenantId: 'tenant-b' }, 'tenant-a'), false);
  assert.equal(isExistingTenantMember({}, {}, 'tenant-a'), false);
  assert.equal(isExistingTenantMember(null, null, 'tenant-a'), false);
});

test('reserveTenantSeat returns 404 TENANT_NOT_FOUND when tenant doc does not exist', async () => {
  const { db } = createInMemoryDb();
  const res = await reserveTenantSeat({
    db,
    targetTenantId: 'tenant-missing',
    serverTimestamp: () => 'NOW',
  });
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.status, 404);
    assert.equal(res.code, 'TENANT_NOT_FOUND');
  }
});

test('reserveTenantSeat falls back to SubscriptionStore and PLAN_CATALOG when tenant.maxUsers is omitted', async () => {
  const { db, store } = createInMemoryDb({
    tenants: {
      'tenant-pro': { currentUsers: 1 },
      'tenant-free': { currentUsers: PLAN_CATALOG.free.maxUsers },
    },
    subscriptions: {
      'tenant-pro': { tenantId: 'tenant-pro', planId: 'pro', maxUsers: 5, status: 'active' },
    },
  });

  const proRes = await reserveTenantSeat({
    db,
    targetTenantId: 'tenant-pro',
    serverTimestamp: () => 'NOW',
  });
  assert.equal(proRes.ok, true);
  if (proRes.ok) {
    assert.equal(proRes.currentUsers, 2);
    assert.equal(proRes.maxUsers, 5);
  }
  assert.equal(store.tenants.get('tenant-pro')?.currentUsers, 2);

  // Free plan default (PLAN_CATALOG.free.maxUsers) rejects when currentUsers === maxUsers
  const freeRes = await reserveTenantSeat({
    db,
    targetTenantId: 'tenant-free',
    serverTimestamp: () => 'NOW',
  });
  assert.equal(freeRes.ok, false);
  if (!freeRes.ok) {
    assert.equal(freeRes.status, 409);
    assert.equal(freeRes.code, 'SEAT_LIMIT_REACHED');
    assert.equal(freeRes.currentUsers, PLAN_CATALOG.free.maxUsers);
    assert.equal(freeRes.maxUsers, PLAN_CATALOG.free.maxUsers);
  }
});

test('releaseTenantSeat rolls back incremented currentUsers without going below zero', async () => {
  const { db, store } = createInMemoryDb({
    tenants: {
      'tenant-a': { maxUsers: 3, currentUsers: 1 },
    },
  });

  const reserved = await reserveTenantSeat({
    db,
    targetTenantId: 'tenant-a',
    serverTimestamp: () => 'NOW',
  });
  assert.equal(reserved.ok, true);
  assert.equal(store.tenants.get('tenant-a')?.currentUsers, 2);

  await releaseTenantSeat({
    db,
    targetTenantId: 'tenant-a',
    serverTimestamp: () => 'NOW',
  });
  assert.equal(store.tenants.get('tenant-a')?.currentUsers, 1);
});

async function withAddMemberServer(
  options: {
    db: SeatQuotaDbLike<FakeDocRef>;
    existingAuthUsers?: Map<string, { uid: string; email: string; customClaims?: Record<string, unknown> }>;
    failOnCreateUser?: boolean;
    failOnSetClaims?: boolean;
    rateLimitMax?: number;
  },
  fn: (ctx: { baseUrl: string; createdEmails: string[] }) => Promise<void>,
) {
  const createdEmails: string[] = [];
  const authUsers = options.existingAuthUsers ?? new Map();
  let uidSeq = 1;

  const adminWriteLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: options.rateLimitMax ?? 10,
    message: { success: false, error: 'Too many admin write requests, try again later.', code: 'RATE_LIMITED' },
    validate: { trustProxy: false, forwardedHeader: false },
  });

  const app = express();
  app.use(express.json());
  app.post('/api/add-member', adminWriteLimiter, async (req, res) => {
    const { email, role, targetTenantId } = req.body;
    if (!email || !role || !targetTenantId) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    try {
      const existingUser = authUsers.get(email) ?? null;
      let isAlreadyMember = false;
      if (existingUser) {
        const snap = await options.db.collection('users').doc(existingUser.uid).get();
        const existingProfile = snap.exists ? (snap.data() ?? null) : null;
        isAlreadyMember = isExistingTenantMember(existingUser.customClaims, existingProfile, targetTenantId);
      }

      let seatReserved = false;
      if (!isAlreadyMember) {
        const seatResult = await reserveTenantSeat({
          db: options.db,
          targetTenantId,
          serverTimestamp: () => 'NOW',
        });
        if (!seatResult.ok) return sendSeatReservationError(res, seatResult);
        seatReserved = true;
      }

      let targetUser = existingUser;
      let created = false;
      try {
        if (!targetUser) {
          if (options.failOnCreateUser) throw new Error('Simulated Auth createUser failure');
          const uid = `created-uid-${uidSeq++}`;
          targetUser = { uid, email, customClaims: {} };
          authUsers.set(email, targetUser);
          createdEmails.push(email);
          created = true;
        }
        if (options.failOnSetClaims) throw new Error('Simulated setCustomUserClaims failure');
        targetUser.customClaims = { role, tenantId: targetTenantId, isSuperAdmin: role === 'super_admin' };
        await options.db.collection('users').doc(targetUser.uid).set(
          { uid: targetUser.uid, email, role, tenantId: targetTenantId },
          { merge: true },
        );
        await options.db.collection('user_profiles').doc(targetUser.uid).set(
          { uid: targetUser.uid, email, role, tenantId: targetTenantId },
          { merge: true },
        );
      } catch (provisionErr) {
        if (seatReserved) {
          await releaseTenantSeatSafe({
            db: options.db,
            targetTenantId,
            serverTimestamp: () => 'NOW',
          });
        }
        throw provisionErr;
      }

      return res.json({
        message: 'Member added successfully',
        uid: targetUser.uid,
        requiresPasswordSetup: created,
      });
    } catch (err) {
      return res.status(500).json({ error: (err as Error).message });
    }
  });

  const server = http.createServer(app);
  server.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn({ baseUrl, createdEmails });
  } finally {
    server.close();
  }
}

test('HTTP POST /api/add-member returns 409 SEAT_LIMIT_REACHED on full single-seat tenant and 429 after 10 requests with 0 created users', async () => {
  const { db, store } = createInMemoryDb({
    tenants: {
      'tenant-seat-limit': { maxUsers: 1, currentUsers: 1 },
    },
  });

  await withAddMemberServer({ db }, async ({ baseUrl, createdEmails }) => {
    const statuses: number[] = [];
    const bodies: Array<Record<string, unknown>> = [];

    for (let i = 1; i <= 12; i++) {
      const resp = await fetch(`${baseUrl}/api/add-member`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: `seat-overflow-${i}@example.invalid`,
          role: 'standard_user',
          targetTenantId: 'tenant-seat-limit',
        }),
      });
      statuses.push(resp.status);
      bodies.push((await resp.json()) as Record<string, unknown>);
    }

    assert.deepEqual(
      statuses,
      [409, 409, 409, 409, 409, 409, 409, 409, 409, 409, 429, 429],
      'First 10 requests must return 409 SEAT_LIMIT_REACHED and requests 11-12 must return 429 RATE_LIMITED',
    );
    assert.equal(bodies[0].code, 'SEAT_LIMIT_REACHED');
    assert.equal(bodies[0].currentUsers, 1);
    assert.equal(bodies[0].maxUsers, 1);
    assert.equal(bodies[10].code, 'RATE_LIMITED');
    assert.equal(bodies[11].code, 'RATE_LIMITED');
    assert.equal(createdEmails.length, 0, '0 new Auth users must be created when tenant is at seat capacity');
    assert.equal(store.tenants.get('tenant-seat-limit')?.currentUsers, 1);
  });
});

test('HTTP POST /api/add-member allows updating role of existing member on a full tenant without consuming an extra seat', async () => {
  const existingAuthUsers = new Map([
    [
      'existing@example.invalid',
      {
        uid: 'uid-existing',
        email: 'existing@example.invalid',
        customClaims: { role: 'standard_user', tenantId: 'tenant-full' },
      },
    ],
  ]);

  const { db, store } = createInMemoryDb({
    tenants: {
      'tenant-full': { maxUsers: 1, currentUsers: 1 },
    },
    users: {
      'uid-existing': { uid: 'uid-existing', email: 'existing@example.invalid', role: 'standard_user', tenantId: 'tenant-full' },
    },
  });

  await withAddMemberServer({ db, existingAuthUsers }, async ({ baseUrl, createdEmails }) => {
    const resp = await fetch(`${baseUrl}/api/add-member`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'existing@example.invalid',
        role: 'tenant_admin',
        targetTenantId: 'tenant-full',
      }),
    });
    assert.equal(resp.status, 200);
    const body = (await resp.json()) as Record<string, unknown>;
    assert.equal(body.uid, 'uid-existing');
    assert.equal(body.requiresPasswordSetup, false);
    assert.equal(createdEmails.length, 0);
    assert.equal(store.tenants.get('tenant-full')?.currentUsers, 1, 'currentUsers must remain unchanged for existing member role update');
    assert.equal(store.users.get('uid-existing')?.role, 'tenant_admin');
  });
});

test('HTTP POST /api/add-member increments currentUsers on success, blocks overflow, and rolls back on createUser/claims failure', async () => {
  const { db, store } = createInMemoryDb({
    tenants: {
      'tenant-two-seats': { maxUsers: 2, currentUsers: 1 },
    },
  });

  // 1. Failure during createUser rolls back currentUsers from 2 -> 1
  await withAddMemberServer({ db, failOnCreateUser: true }, async ({ baseUrl }) => {
    const resp = await fetch(`${baseUrl}/api/add-member`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'fail-create@example.invalid',
        role: 'standard_user',
        targetTenantId: 'tenant-two-seats',
      }),
    });
    assert.equal(resp.status, 500);
    assert.equal(store.tenants.get('tenant-two-seats')?.currentUsers, 1, 'seat must be rolled back after createUser failure');
  });

  // 2. Failure during setCustomUserClaims rolls back currentUsers from 2 -> 1
  await withAddMemberServer({ db, failOnSetClaims: true }, async ({ baseUrl }) => {
    const resp = await fetch(`${baseUrl}/api/add-member`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'fail-claims@example.invalid',
        role: 'standard_user',
        targetTenantId: 'tenant-two-seats',
      }),
    });
    assert.equal(resp.status, 500);
    assert.equal(store.tenants.get('tenant-two-seats')?.currentUsers, 1, 'seat must be rolled back after setCustomUserClaims failure');
  });

  // 3. Successful add consumes 2nd seat, then 3rd member is rejected with 409 SEAT_LIMIT_REACHED
  await withAddMemberServer({ db }, async ({ baseUrl, createdEmails }) => {
    const okResp = await fetch(`${baseUrl}/api/add-member`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'second-member@example.invalid',
        role: 'standard_user',
        targetTenantId: 'tenant-two-seats',
      }),
    });
    assert.equal(okResp.status, 200);
    assert.equal(store.tenants.get('tenant-two-seats')?.currentUsers, 2);
    assert.equal(createdEmails.length, 1);

    const overflowResp = await fetch(`${baseUrl}/api/add-member`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'third-member@example.invalid',
        role: 'standard_user',
        targetTenantId: 'tenant-two-seats',
      }),
    });
    assert.equal(overflowResp.status, 409);
    const overflowBody = (await overflowResp.json()) as Record<string, unknown>;
    assert.equal(overflowBody.code, 'SEAT_LIMIT_REACHED');
    assert.equal(createdEmails.length, 1, '3rd member must not be created in Auth');
  });
});
