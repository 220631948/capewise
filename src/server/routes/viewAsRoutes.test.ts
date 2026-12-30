/**
 * ============================================================
 * FILE: src/server/routes/viewAsRoutes.test.ts
 * PURPOSE:
 *   Unit and HTTP tests for read-only View-As endpoints
 *   (GET /api/view-as/tenant-dashboard, GET /api/view-as/user-context)
 *   and GET /api/workspaces effectiveTarget scoping.
 *
 * RESPONSIBILITIES:
 *   - Verify GET /api/view-as/tenant-dashboard returns target tenant data
 *     (not the super_admin's own tenant) when effectiveTarget is set
 *   - Verify GET /api/workspaces scopes to effectiveTarget.tenantId during
 *     View-As mode instead of returning all platform tenants
 *   - Verify validateViewAsSessionRecord rejects expired, ended, and
 *     admin-mismatched sessions
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI test suite under src/server/routes/.
 *
 * KEY ELEMENTS:
 *   - createViewAsTenantDashboardHandler
 *   - createViewAsUserContextHandler
 *   - createWorkspacesHandler
 *   - validateViewAsSessionRecord
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./viewAsRoutes.ts, ./workspacesRoutes.ts, ../viewAsSession.ts
 *
 * DATA FLOW:
 *   Input: Fake Firestore Admin SDK and synthetic AuthedRequest objects
 *   Output: TAP assertions verifying read-only target scoping
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for scoped read-only View-As token endpoints.
 *
 * AI AGENT NOTES:
 *   - Runs with zero live Firebase credentials or network calls.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createViewAsTenantDashboardHandler,
  createViewAsUserContextHandler,
} from './viewAsRoutes.ts';
import { createWorkspacesHandler } from './workspacesRoutes.ts';
import { createImpersonateHandler } from './adminTargetHandlers.ts';
import {
  validateViewAsSessionRecord,
  type ViewAsSessionRecord,
} from '../viewAsSession.ts';

function makeFakeDb() {
  const data = {
    tenants: {
      'tenant-target': { name: 'Target Urban Planners' },
      'tenant-other': { name: 'Other Org' },
    } as Record<string, Record<string, unknown>>,
    user_profiles: [
      { id: 'target-u1', uid: 'target-u1', fullName: 'Lerato Sithole', email: 'lerato@target.test', role: 'standard_user', tenantId: 'tenant-target', tenantName: 'Target Urban Planners' },
      { id: 'other-u2', uid: 'other-u2', fullName: 'Other User', email: 'other@other.test', role: 'standard_user', tenantId: 'tenant-other', tenantName: 'Other Org' },
    ],
    saved_projects: [
      { id: 'p1', tenantId: 'tenant-target' },
      { id: 'p2', tenantId: 'tenant-target' },
      { id: 'p3', tenantId: 'tenant-other' },
    ],
    drawings: [
      { id: 'd1', tenantId: 'tenant-target' },
    ],
    tasks: [
      { id: 't1', ownerUid: 'target-u1', status: 'open' },
      { id: 't2', ownerUid: 'target-u1', status: 'done' },
      { id: 't3', ownerUid: 'other-u2', status: 'open' },
    ],
  };

  return {
    collection: (name: string) => ({
      doc: (id: string) => ({
        get: async () => {
          if (name === 'tenants') {
            const found = data.tenants[id];
            return { exists: Boolean(found), id, data: () => found };
          }
          if (name === 'user_profiles') {
            const found = data.user_profiles.find((u) => u.id === id);
            return { exists: Boolean(found), id, data: () => found };
          }
          return { exists: false, id, data: () => undefined };
        },
      }),
      where: (field: string, _op: string, value: unknown) => ({
        get: async () => {
          const list = (data as Record<string, any>)[name] || [];
          const docs = list
            .filter((item: Record<string, unknown>) => item[field] === value)
            .map((item: Record<string, unknown>) => ({ id: String(item.id), data: () => item }));
          return { docs };
        },
      }),
      limit: () => ({
        get: async () => ({
          docs: Object.entries(data.tenants).map(([id, val]) => ({ id, data: () => val })),
        }),
      }),
    }),
  };
}

function makeRes() {
  const res = {
    statusCode: 200,
    body: null as any,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
      return res;
    },
  };
  return res;
}

describe('View-As read-only routes and session validation', () => {
  it('GET /api/view-as/tenant-dashboard scopes data to effectiveTarget rather than super_admin', async () => {
    const handler = createViewAsTenantDashboardHandler({ getDb: () => makeFakeDb() });
    const req = {
      auth: {
        decodedToken: { uid: 'super-1', email: 'super@platform.test' },
        identity: {
          uid: 'super-1',
          email: 'super@platform.test',
          role: 'super_admin',
          isSuperAdmin: true,
          tenantId: null,
        },
        effectiveTarget: {
          uid: 'target-u1',
          email: 'lerato@target.test',
          role: 'standard_user',
          tenantId: 'tenant-target',
          sessionId: 'sess-123',
          mode: 'read-only' as const,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          justification: 'SUP-901: check counts',
        },
      },
    } as any;
    const res = makeRes();

    await handler(req, res as any, () => {});

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.readOnly, true);
    assert.equal(res.body.tenantId, 'tenant-target');
    assert.equal(res.body.tenantName, 'Target Urban Planners');
    assert.equal(res.body.users.length, 1);
    assert.equal(res.body.users[0].uid, 'target-u1');
    assert.deepEqual(res.body.stats, {
      memberCount: 1,
      projectCount: 2,
      drawingsCount: 1,
      activeTasks: 1,
    });
  });

  it('GET /api/view-as/user-context returns target profile metadata', async () => {
    const handler = createViewAsUserContextHandler({ getDb: () => makeFakeDb() });
    const req = {
      auth: {
        decodedToken: { uid: 'super-1', email: 'super@platform.test' },
        identity: {
          uid: 'super-1',
          email: 'super@platform.test',
          role: 'super_admin',
          isSuperAdmin: true,
          tenantId: null,
        },
        effectiveTarget: {
          uid: 'target-u1',
          email: 'lerato@target.test',
          role: 'standard_user',
          tenantId: 'tenant-target',
          sessionId: 'sess-123',
          mode: 'read-only' as const,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          justification: 'SUP-901',
        },
      },
    } as any;
    const res = makeRes();

    await handler(req, res as any, () => {});

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.readOnly, true);
    assert.equal(res.body.target.uid, 'target-u1');
    assert.equal(res.body.target.fullName, 'Lerato Sithole');
    assert.equal(res.body.target.tenantName, 'Target Urban Planners');
  });

  it('GET /api/workspaces restricts super_admin to effectiveTarget tenant during View-As', async () => {
    const handler = createWorkspacesHandler({ getDb: () => makeFakeDb() });
    const req = {
      auth: {
        decodedToken: { uid: 'super-1' },
        identity: {
          uid: 'super-1',
          role: 'super_admin',
          isSuperAdmin: true,
          tenantId: null,
        },
        effectiveTarget: {
          uid: 'target-u1',
          email: 'lerato@target.test',
          role: 'standard_user',
          tenantId: 'tenant-target',
          sessionId: 'sess-123',
          mode: 'read-only' as const,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          justification: 'SUP-901',
        },
      },
    } as any;
    const res = makeRes();

    await handler(req, res as any, () => {});

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.workspaces, [
      { id: 'tenant-target', name: 'Target Urban Planners' },
    ]);
  });

  it('validateViewAsSessionRecord rejects expired, ended, and mismatched-admin sessions', () => {
    const now = Date.parse('2026-12-28T12:00:00.000Z');
    const baseSession: ViewAsSessionRecord = {
      sessionId: 'sess-1',
      adminUid: 'admin-1',
      adminEmail: 'admin@platform.test',
      adminRole: 'super_admin',
      targetUid: 'target-u1',
      targetEmail: 'lerato@target.test',
      targetRole: 'standard_user',
      targetTenantId: 'tenant-target',
      justification: 'SUP-901',
      mode: 'read-only',
      createdAt: '2026-12-28T11:45:00.000Z',
      expiresAt: '2026-12-28T12:15:00.000Z',
      status: 'active',
    };
    const adminIdentity = {
      uid: 'admin-1',
      email: 'admin@platform.test',
      role: 'super_admin',
      isSuperAdmin: true,
      tenantId: null,
    };

    const ok = validateViewAsSessionRecord(baseSession, adminIdentity, now);
    assert.equal(ok.valid, true);

    const expired = validateViewAsSessionRecord(
      baseSession,
      adminIdentity,
      Date.parse('2026-12-28T12:16:00.000Z')
    );
    assert.equal(expired.valid, false);
    if (!expired.valid) assert.equal(expired.status, 401);

    const ended = validateViewAsSessionRecord(
      { ...baseSession, status: 'ended' },
      adminIdentity,
      now
    );
    assert.equal(ended.valid, false);
    if (!ended.valid) assert.equal(ended.status, 401);

    const otherAdmin = validateViewAsSessionRecord(
      baseSession,
      { ...adminIdentity, uid: 'admin-2' },
      now
    );
    assert.equal(otherAdmin.valid, false);
    if (!otherAdmin.valid) assert.equal(otherAdmin.status, 403);
  });

  it('server.ts mounts preAuthIpLimiter ahead of requireAuth() and identity-keyed impersonateLimiter after requireAuth() on View-As GET endpoints', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert.match(
      serverSrc,
      /app\.get\(\s*'\/api\/view-as\/tenant-dashboard',\s*preAuthIpLimiter,\s*requireAuth\(\),\s*impersonateLimiter/
    );
    assert.match(
      serverSrc,
      /app\.get\(\s*'\/api\/view-as\/user-context',\s*preAuthIpLimiter,\s*requireAuth\(\),\s*impersonateLimiter/
    );
  });

  it('createImpersonateHandler uses a static format string and strips CR/LF when logging verifyOrProvisionUser warnings', async () => {
    const warnCalls: unknown[][] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnCalls.push(args);
    };
    try {
      const handler = createImpersonateHandler({
        isInitialized: () => true,
        verifyOrProvisionUser: async () => {
          throw new Error('provision failed');
        },
        getUser: async () => {
          throw new Error('not found');
        },
        createSession: async () => {},
        logImpersonation: async () => {},
      });
      const req = {
        body: {
          targetUid: 'bad-uid-%s\r\nFORGED-LOG',
          justification: 'SUP-902',
        },
        headers: {},
        auth: {
          decodedToken: { uid: 'super-1', email: 'super@platform.test' },
          identity: {
            uid: 'super-1',
            email: 'super@platform.test',
            role: 'super_admin',
            isSuperAdmin: true,
            tenantId: null,
          },
        },
      } as any;
      const res = makeRes();

      await handler(req, res as any, () => {});

      assert.equal(res.statusCode, 404);
      assert.equal(warnCalls.length, 1);
      assert.equal(warnCalls[0][0], '[IMPERSONATION] verifyOrProvisionUser warning for %s: %s');
      assert.equal(warnCalls[0][1], 'bad-uid-%sFORGED-LOG');
      assert.equal(warnCalls[0][2], 'provision failed');
    } finally {
      console.warn = origWarn;
    }
  });
});
