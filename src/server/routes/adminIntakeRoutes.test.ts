/**
 * ============================================================
 * FILE: src/server/routes/adminIntakeRoutes.test.ts
 * PURPOSE:
 *   Unit and RBAC contract tests for Super Admin intake triage routes
 *   (/api/admin/intake/leads, /api/admin/intake/tickets) and server.ts
 *   guard/PII invariants.
 *
 * RESPONSIBILITIES:
 *   - Verify unauthenticated callers receive 401 and non-super_admin callers receive 403
 *   - Verify super_admin callers can list, filter, and update status on leads and tickets
 *   - Verify updatedAt and updatedByUid audit fields are persisted on status updates
 *   - Verify invalid status values return 400 and unknown IDs return 404
 *   - Verify server.ts mounts /api/admin/intake/* with adminRequireRole(['super_admin'])
 *     and keeps POST /api/leads/interest logs PII-free
 *
 * ARCHITECTURE ROLE:
 *   Node test runner suite for src/server/routes/adminIntakeRoutes.ts and server.ts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';
import { createRequireRole, type AuthGuardDeps } from '@/server/authGuard';
import {
  createAdminIntakeListLeadsHandler,
  createAdminIntakeUpdateLeadStatusHandler,
  createAdminIntakeListTicketsHandler,
  createAdminIntakeUpdateTicketStatusHandler,
  type IntakeFirestoreLike,
} from '@/server/routes/adminIntakeRoutes';

interface MockResponseState {
  statusCode: number;
  body: any;
}

function createMockRes(): { res: Response; state: MockResponseState } {
  const state: MockResponseState = { statusCode: 200, body: null };
  const res = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      state.body = payload;
      return res;
    },
    setHeader() {
      return res;
    },
  } as unknown as Response;
  return { res, state };
}

function createInMemoryIntakeDb(seed: {
  pilot_interest?: Record<string, Record<string, unknown>>;
  support_tickets?: Record<string, Record<string, unknown>>;
}): { db: IntakeFirestoreLike; store: Record<string, Record<string, Record<string, unknown>>> } {
  const store: Record<string, Record<string, Record<string, unknown>>> = {
    pilot_interest: { ...(seed.pilot_interest ?? {}) },
    support_tickets: { ...(seed.support_tickets ?? {}) },
  };

  const makeCollection = (name: string) => {
    const col = {
      orderBy: () => col,
      limit: () => col,
      get: async () => ({
        docs: Object.entries(store[name] ?? {}).map(([id, data]) => ({
          id,
          exists: true,
          data: () => ({ ...data }),
        })),
      }),
      doc: (id: string) => ({
        get: async () => {
          const existing = store[name]?.[id];
          return {
            id,
            exists: Boolean(existing),
            data: () => (existing ? { ...existing } : undefined),
          };
        },
        set: async (data: Record<string, unknown>, options?: { merge?: boolean }) => {
          if (!store[name]) store[name] = {};
          store[name][id] = options?.merge
            ? { ...(store[name][id] ?? {}), ...data }
            : { ...data };
        },
      }),
    };
    return col;
  };

  return {
    db: { collection: makeCollection },
    store,
  };
}

function makeSuperAdminGuard(tokenMap: Record<string, { uid: string; role: string }>) {
  const deps: AuthGuardDeps = {
    verifyToken: async (token: string) => {
      const entry = tokenMap[token];
      if (!entry) throw new Error('invalid token');
      return { uid: entry.uid, role: entry.role } as any;
    },
    resolveIdentity: async (decoded: any) => ({
      uid: decoded.uid,
      role: decoded.role ?? null,
      email: null,
      isSuperAdmin: decoded.role === 'super_admin',
      tenantId: null,
    }),
  };
  return createRequireRole(['super_admin'], deps);
}

async function runMiddleware(
  middleware: (req: Request, res: Response, next: NextFunction) => unknown,
  req: Request,
): Promise<{ nextCalled: boolean; statusCode: number; body: any }> {
  return new Promise((resolve) => {
    const state: MockResponseState = { statusCode: 200, body: null };
    let settled = false;
    const finish = (nextCalled: boolean) => {
      if (settled) return;
      settled = true;
      resolve({ nextCalled, statusCode: state.statusCode, body: state.body });
    };
    const res = {
      headersSent: false,
      status(code: number) {
        state.statusCode = code;
        return res;
      },
      json(payload: unknown) {
        state.body = payload;
        (res as any).headersSent = true;
        finish(false);
        return res;
      },
      setHeader() {
        return res;
      },
    } as unknown as Response;

    middleware(req, res, (() => {
      finish(true);
    }) as NextFunction);
  });
}

describe('Admin intake RBAC and triage handlers', () => {
  it('rejects unauthenticated callers with 401 and non-super_admin callers with 403', async () => {
    const guard = makeSuperAdminGuard({
      'standard-token': { uid: 'u-std', role: 'standard_user' },
      'tenant-admin-token': { uid: 'u-tadmin', role: 'tenant_admin' },
      'super-admin-token': { uid: 'u-super', role: 'super_admin' },
    });

    // 1. Missing Authorization header -> 401
    {
      const req = { headers: {} } as unknown as Request;
      const result = await runMiddleware(guard, req);
      assert.strictEqual(result.nextCalled, false);
      assert.strictEqual(result.statusCode, 401);
    }

    // 2. standard_user -> 403
    {
      const req = { headers: { authorization: 'Bearer standard-token' } } as unknown as Request;
      const result = await runMiddleware(guard, req);
      assert.strictEqual(result.nextCalled, false);
      assert.strictEqual(result.statusCode, 403);
    }

    // 3. tenant_admin -> 403
    {
      const req = { headers: { authorization: 'Bearer tenant-admin-token' } } as unknown as Request;
      const result = await runMiddleware(guard, req);
      assert.strictEqual(result.nextCalled, false);
      assert.strictEqual(result.statusCode, 403);
    }

    // 4. super_admin -> allowed
    {
      const req = { headers: { authorization: 'Bearer super-admin-token' } } as unknown as Request;
      const result = await runMiddleware(guard, req);
      assert.strictEqual(result.nextCalled, true);
    }
  });

  it('lists and filters pilot leads and defaults legacy records without status to new', async () => {
    const { db } = createInMemoryIntakeDb({
      pilot_interest: {
        'lead-1': {
          email: 'a@example.com',
          intent: 'team_workspace',
          source: 'pricing',
          createdAt: '2026-12-28T10:00:00.000Z',
          // legacy doc with no status field
        },
        'lead-2': {
          email: 'b@example.com',
          intent: 'single_dossier',
          source: 'pilot_page',
          status: 'contacted',
          notificationStatus: 'sent',
          createdAt: '2026-12-29T10:00:00.000Z',
        },
      },
    });

    const handler = createAdminIntakeListLeadsHandler({ getDb: () => db });
    const req = { query: { status: 'new' } } as unknown as Request;
    const { res, state } = createMockRes();
    await handler(req, res, (() => {}) as NextFunction);

    assert.strictEqual(state.statusCode, 200);
    assert.strictEqual(state.body.leads.length, 1);
    assert.strictEqual(state.body.leads[0].id, 'lead-1');
    assert.strictEqual(state.body.leads[0].status, 'new');
    assert.strictEqual(state.body.counts.total, 2);
    assert.strictEqual(state.body.counts.new, 1);
    assert.strictEqual(state.body.counts.contacted, 1);
  });

  it('updates pilot lead status with updatedAt and updatedByUid and rejects invalid status/id', async () => {
    const { db, store } = createInMemoryIntakeDb({
      pilot_interest: {
        'lead-1': { email: 'a@example.com', intent: 'general', status: 'new' },
      },
    });

    const handler = createAdminIntakeUpdateLeadStatusHandler({
      getDb: () => db,
      now: () => new Date('2026-12-29T12:00:00.000Z'),
    });

    // Valid update
    {
      const req = {
        params: { id: 'lead-1' },
        body: { status: 'qualified' },
        auth: { decodedToken: { uid: 'super-uid-1' } },
      } as unknown as Request;
      const { res, state } = createMockRes();
      await handler(req, res, (() => {}) as NextFunction);

      assert.strictEqual(state.statusCode, 200);
      assert.strictEqual(state.body.lead.status, 'qualified');
      assert.strictEqual(state.body.lead.updatedAt, '2026-12-29T12:00:00.000Z');
      assert.strictEqual(state.body.lead.updatedByUid, 'super-uid-1');
      assert.strictEqual(store.pilot_interest['lead-1'].status, 'qualified');
      assert.strictEqual(store.pilot_interest['lead-1'].updatedByUid, 'super-uid-1');
    }

    // Invalid status -> 400
    {
      const req = {
        params: { id: 'lead-1' },
        body: { status: 'invalid_state' },
        auth: { decodedToken: { uid: 'super-uid-1' } },
      } as unknown as Request;
      const { res, state } = createMockRes();
      await handler(req, res, (() => {}) as NextFunction);
      assert.strictEqual(state.statusCode, 400);
    }

    // Missing lead -> 404
    {
      const req = {
        params: { id: 'does-not-exist' },
        body: { status: 'closed' },
        auth: { decodedToken: { uid: 'super-uid-1' } },
      } as unknown as Request;
      const { res, state } = createMockRes();
      await handler(req, res, (() => {}) as NextFunction);
      assert.strictEqual(state.statusCode, 404);
    }
  });

  it('lists and filters support tickets, counts priority open tickets, and updates status', async () => {
    const { db, store } = createInMemoryIntakeDb({
      support_tickets: {
        'tkt-1': {
          email: 'del@example.com',
          category: 'account_deletion',
          message: 'Please delete my account',
          status: 'open',
          notificationStatus: 'sent',
          createdAt: '2026-12-29T09:00:00.000Z',
        },
        'tkt-2': {
          email: 'buyer@example.com',
          category: 'general_question',
          message: 'Checkout timed out',
          status: 'open',
          notificationStatus: 'queued',
          createdAt: '2026-12-29T11:00:00.000Z',
        },
      },
    });

    const listHandler = createAdminIntakeListTicketsHandler({ getDb: () => db });
    {
      const req = { query: { category: 'account_deletion' } } as unknown as Request;
      const { res, state } = createMockRes();
      await listHandler(req, res, (() => {}) as NextFunction);
      assert.strictEqual(state.statusCode, 200);
      assert.strictEqual(state.body.tickets.length, 1);
      assert.strictEqual(state.body.tickets[0].id, 'tkt-1');
      assert.strictEqual(state.body.counts.open, 2);
      assert.strictEqual(state.body.counts.priorityOpen, 1);
    }

    const updateHandler = createAdminIntakeUpdateTicketStatusHandler({
      getDb: () => db,
      now: () => new Date('2026-12-29T13:00:00.000Z'),
    });
    {
      const req = {
        params: { id: 'tkt-1' },
        body: { status: 'resolved' },
        auth: { decodedToken: { uid: 'super-uid-2' } },
      } as unknown as Request;
      const { res, state } = createMockRes();
      await updateHandler(req, res, (() => {}) as NextFunction);
      assert.strictEqual(state.statusCode, 200);
      assert.strictEqual(state.body.ticket.status, 'resolved');
      assert.strictEqual(state.body.ticket.updatedByUid, 'super-uid-2');
      assert.strictEqual(store.support_tickets['tkt-1'].status, 'resolved');
    }
  });

  it('verifies server.ts mounts /api/admin/intake/* with super_admin RBAC and keeps lead logs PII-free', () => {
    const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

    for (const route of [
      "app.get(\n    '/api/admin/intake/leads'",
      "app.patch(\n    '/api/admin/intake/leads/:id'",
      "app.get(\n    '/api/admin/intake/tickets'",
      "app.patch(\n    '/api/admin/intake/tickets/:id'",
    ]) {
      const idx = serverSource.indexOf(route);
      assert.ok(idx !== -1, `server.ts must mount ${route}`);
      const snippet = serverSource.slice(idx, idx + 220);
      assert.ok(
        snippet.includes("adminRequireRole(['super_admin'])"),
        `${route} must be guarded by adminRequireRole(['super_admin'])`,
      );
      assert.ok(
        snippet.includes('impersonateLimiter'),
        `${route} must be rate-limited`,
      );
    }

    const leadsMatch = serverSource.match(
      /app\.post\(\s*['"]\/api\/leads\/interest['"][\s\S]*?(?=app\.(?:get|post|put|patch|delete|use)|$)/,
    );
    assert.ok(leadsMatch, 'POST /api/leads/interest handler must exist');
    const leadsBlock = leadsMatch[0];
    assert.ok(leadsBlock.includes("status: 'new'"), 'POST /api/leads/interest must persist status: new');
    const logLines = leadsBlock
      .split('\n')
      .filter((line) => line.includes('console.log') || line.includes('console.warn'));
    for (const line of logLines) {
      assert.ok(!line.includes('email'), 'lead log line must not log email');
      assert.ok(!line.includes('note'), 'lead log line must not log note');
    }
  });
});
