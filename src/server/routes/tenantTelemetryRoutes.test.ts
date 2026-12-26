/**
 * ============================================================
 * FILE: src/server/routes/tenantTelemetryRoutes.test.ts
 * PURPOSE:
 *   HTTP-level unit and security tests for:
 *     - GET /api/tenant/telemetry
 *     - GET /api/onboarding/state
 *     - PATCH /api/onboarding/state
 *
 * RESPONSIBILITIES:
 *   - Verify exact tenant-wide counts (>50 and >1,000 projects) via .count().get()
 *     without full collection scans
 *   - Verify evidence coverage percentage and prioritized attention items with
 *     erf deep-link extraction
 *   - Verify strict tenant isolation (403 on cross-tenant spoofing for both
 *     telemetry and onboarding routes)
 *   - Verify persisted onboarding step completion, starter template launch
 *     recording, and dismissedAt persistence across requests
 *   - Verify fail-closed 500 when Firebase Admin/Firestore is unavailable
 *
 * ARCHITECTURE ROLE:
 *   Ephemeral Express HTTP test suite using injected Firestore stubs.
 *
 * KEY ELEMENTS:
 *   - makeFakeDb, withServer
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./tenantTelemetryRoutes.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial test suite for tenant telemetry and onboarding routes.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

const realFetch = globalThis.fetch;

import {
  createTenantTelemetryHandler,
  createGetOnboardingStateHandler,
  createUpdateOnboardingStateHandler,
  type TenantTelemetryRouteDependencies,
} from './tenantTelemetryRoutes.ts';

interface FakeDoc {
  id: string;
  data: Record<string, unknown>;
}

function makeFakeDb(opts: {
  counts?: Record<string, Record<string, number>>;
  openTasksCounts?: Record<string, number>;
  projectsByTenant?: Record<string, FakeDoc[]>;
  openTasksByTenant?: Record<string, FakeDoc[]>;
  onboardingStore?: Map<string, Record<string, unknown>>;
  summaryStore?: Map<string, Record<string, unknown>>;
} = {}) {
  const onboardingStore = opts.onboardingStore ?? new Map<string, Record<string, unknown>>();
  const summaryStore = opts.summaryStore ?? new Map<string, Record<string, unknown>>();
  const fullScanCalls: string[] = [];

  const makeQuery = (
    colName: string,
    filters: Array<{ field: string; op: string; value: unknown }> = [],
    limitVal?: number,
  ): any => ({
    where(field: string, op: string, value: unknown) {
      return makeQuery(colName, [...filters, { field, op, value }], limitVal);
    },
    limit(n: number) {
      return makeQuery(colName, filters, n);
    },
    count() {
      return {
        async get() {
          const tenantFilter = filters.find((f) => f.field === 'tenantId')?.value as string | undefined;
          const isOpenTasks = colName === 'tasks' && filters.some((f) => f.field === 'status');
          if (isOpenTasks) {
            return { data: () => ({ count: opts.openTasksCounts?.[tenantFilter ?? ''] ?? 0 }) };
          }
          const val = opts.counts?.[tenantFilter ?? '']?.[colName] ?? 0;
          return { data: () => ({ count: val }) };
        },
      };
    },
    async get() {
      if (limitVal === undefined) {
        fullScanCalls.push(colName);
      }
      const tenantFilter = filters.find((f) => f.field === 'tenantId')?.value as string | undefined;
      let rows: FakeDoc[] = [];
      if (colName === 'saved_projects') {
        rows = opts.projectsByTenant?.[tenantFilter ?? ''] ?? [];
      } else if (colName === 'tasks') {
        rows = opts.openTasksByTenant?.[tenantFilter ?? ''] ?? [];
      }
      const sliced = limitVal !== undefined ? rows.slice(0, limitVal) : rows;
      return {
        size: sliced.length,
        docs: sliced.map((r) => ({ id: r.id, data: () => r.data })),
      };
    },
  });

  const fakeDb = {
    collection(colName: string) {
      if (colName === 'tenants') {
        return {
          doc(tenantId: string) {
            return {
              collection(subCol: string) {
                return {
                  doc(docId: string) {
                    const key = `${tenantId}/${subCol}/${docId}`;
                    return {
                      async get() {
                        const existing = summaryStore.get(key);
                        return {
                          exists: Boolean(existing),
                          data: () => existing,
                        };
                      },
                      async set(payload: Record<string, unknown>) {
                        summaryStore.set(key, payload);
                      },
                    };
                  },
                };
              },
            };
          },
        };
      }
      if (colName === 'user_onboarding') {
        return {
          doc(uid: string) {
            return {
              async get() {
                const existing = onboardingStore.get(uid);
                return {
                  exists: Boolean(existing),
                  data: () => existing,
                };
              },
              async set(payload: Record<string, unknown>) {
                onboardingStore.set(uid, structuredClone(payload));
              },
            };
          },
        };
      }
      return makeQuery(colName);
    },
  };

  return { fakeDb, onboardingStore, summaryStore, fullScanCalls };
}

async function withServer(
  deps: TenantTelemetryRouteDependencies,
  identity: { uid: string; role: string | null; isSuperAdmin: boolean; tenantId?: string | null },
  fn: (baseUrl: string) => Promise<void>,
) {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.auth = {
      decodedToken: { uid: identity.uid, tenantId: identity.tenantId },
      identity: {
        uid: identity.uid,
        email: `${identity.uid}@example.test`,
        role: identity.role,
        isSuperAdmin: identity.isSuperAdmin,
        tenantId: identity.tenantId ?? null,
      },
    };
    next();
  });
  app.get('/api/tenant/telemetry', createTenantTelemetryHandler(deps));
  app.get('/api/onboarding/state', createGetOnboardingStateHandler(deps));
  app.patch('/api/onboarding/state', createUpdateOnboardingStateHandler(deps));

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

test('GET /api/tenant/telemetry returns exact counts > 1,000 without full collection scans', async () => {
  const { fakeDb, fullScanCalls, summaryStore } = makeFakeDb({
    counts: {
      'tenant-enterprise': {
        user_profiles: 24,
        saved_projects: 1240,
        drawings: 382,
        bookmarks: 915,
        tasks: 148,
      },
    },
    openTasksCounts: {
      'tenant-enterprise': 37,
    },
    projectsByTenant: {
      'tenant-enterprise': [
        { id: 'p-1', data: { title: 'Sea Point Infill', sourceRefs: ['coct-zoning'] } },
        { id: 'p-2', data: { title: 'Camps Bay Erf 842 Review', sourceRefs: [] } },
      ],
    },
    openTasksByTenant: {
      'tenant-enterprise': [
        {
          id: 't-1',
          data: {
            title: 'Verify Erf 1029 setback compliance',
            priority: 'high',
            status: 'in_progress',
            description: 'Confirm coastal overlay before submission.',
          },
        },
      ],
    },
  });

  const deps: TenantTelemetryRouteDependencies = {
    getDb: () => fakeDb,
    getAdminApp: () => ({ name: 'test', options: {} } as any),
    now: () => new Date('2026-12-26T12:00:00.000Z'),
  };

  await withServer(
    deps,
    { uid: 'admin-1', role: 'tenant_admin', isSuperAdmin: false, tenantId: 'tenant-enterprise' },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/tenant/telemetry`);
      assert.equal(res.status, 200);
      const body = await res.json();

      assert.equal(body.tenantId, 'tenant-enterprise');
      assert.equal(body.totals.userProfiles, 24);
      assert.equal(body.totals.savedProjects, 1240);
      assert.equal(body.totals.drawings, 382);
      assert.equal(body.totals.bookmarks, 915);
      assert.equal(body.totals.tasks, 148);
      assert.equal(body.totals.openTasks, 37);
      assert.equal(body.kpis.evidenceCoveragePct, 50);
      assert.equal(fullScanCalls.length, 0, 'counts must use .count().get() and bounded samples, never unbounded scans');

      assert.equal(body.attentionItems.length, 2);
      assert.equal(body.attentionItems[0].urgency, 'HIGH');
      assert.equal(body.attentionItems[0].erf, '1029');
      assert.equal(body.attentionItems[1].erf, '842');
      assert.ok(summaryStore.has('tenant-enterprise/system_internal/telemetrySummary'));
    },
  );
});

test('GET /api/tenant/telemetry enforces tenant isolation with 403 on cross-tenant query', async () => {
  const { fakeDb } = makeFakeDb({
    counts: {
      'tenant-b': { saved_projects: 999 },
    },
  });
  const deps: TenantTelemetryRouteDependencies = {
    getDb: () => fakeDb,
    getAdminApp: () => ({ name: 'test', options: {} } as any),
  };

  await withServer(
    deps,
    { uid: 'user-a', role: 'standard_user', isSuperAdmin: false, tenantId: 'tenant-a' },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/tenant/telemetry?tenantId=tenant-b`);
      assert.equal(res.status, 403);
      const body = await res.json();
      assert.match(body.error, /cross-tenant/i);
    },
  );
});

test('GET/PATCH /api/onboarding/state persists steps, starter template launches, and dismissedAt across sessions', async () => {
  const onboardingStore = new Map<string, Record<string, unknown>>();
  const { fakeDb } = makeFakeDb({ onboardingStore });
  let clock = new Date('2026-12-26T10:00:00.000Z');
  const deps: TenantTelemetryRouteDependencies = {
    getDb: () => fakeDb,
    getAdminApp: () => ({ name: 'test', options: {} } as any),
    now: () => clock,
  };

  await withServer(
    deps,
    { uid: 'analyst-1', role: 'standard_user', isSuperAdmin: false, tenantId: 'tenant-a' },
    async (baseUrl) => {
      // Initial empty state
      const initialRes = await realFetch(`${baseUrl}/api/onboarding/state`);
      assert.equal(initialRes.status, 200);
      const initial = await initialRes.json();
      assert.equal(initial.steps.project_created.completed, false);
      assert.equal(initial.dismissedAt, null);

      // Launch starter template -> records project_created + starterTemplatesLaunched
      const launchRes = await realFetch(`${baseUrl}/api/onboarding/state`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          step: 'project_created',
          starterTemplate: 'Sea Point Infill Feasibility',
        }),
      });
      assert.equal(launchRes.status, 200);
      const afterLaunch = await launchRes.json();
      assert.equal(afterLaunch.steps.project_created.completed, true);
      assert.deepEqual(afterLaunch.starterTemplatesLaunched, ['Sea Point Infill Feasibility']);

      // Dismiss checklist -> persists dismissedAt
      clock = new Date('2026-12-26T10:05:00.000Z');
      const dismissRes = await realFetch(`${baseUrl}/api/onboarding/state`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dismissed: true }),
      });
      assert.equal(dismissRes.status, 200);
      const afterDismiss = await dismissRes.json();
      assert.equal(afterDismiss.dismissedAt, '2026-12-26T10:05:00.000Z');

      // Re-fetch in a new session -> state is retained
      const reloadRes = await realFetch(`${baseUrl}/api/onboarding/state`);
      assert.equal(reloadRes.status, 200);
      const reloaded = await reloadRes.json();
      assert.equal(reloaded.steps.project_created.completed, true);
      assert.equal(reloaded.dismissedAt, '2026-12-26T10:05:00.000Z');

      // Cross-tenant PATCH attempt is rejected with 403
      const spoofRes = await realFetch(`${baseUrl}/api/onboarding/state`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: 'tenant-other', dismissed: false }),
      });
      assert.equal(spoofRes.status, 403);
    },
  );
});

test('GET /api/tenant/telemetry fails closed with 500 when Firebase Admin is unavailable', async () => {
  const deps: TenantTelemetryRouteDependencies = {
    getDb: () => null,
    getAdminApp: () => null,
  };
  await withServer(
    deps,
    { uid: 'user-1', role: 'standard_user', isSuperAdmin: false, tenantId: 'tenant-a' },
    async (baseUrl) => {
      const res = await realFetch(`${baseUrl}/api/tenant/telemetry`);
      assert.equal(res.status, 500);
    },
  );
});

test('PATCH /api/onboarding/state rejects prototype-pollution step names and strips forbidden metadata keys', async () => {
  const { fakeDb } = makeFakeDb();
  const deps: TenantTelemetryRouteDependencies = {
    getDb: () => fakeDb,
    getAdminApp: () => ({}) as any,
    now: () => new Date('2026-12-26T10:00:00.000Z'),
  };

  await withServer(
    deps,
    { uid: 'user-sec', role: 'standard_user', isSuperAdmin: false, tenantId: 'tenant-a' },
    async (baseUrl) => {
      for (const badStep of ['__proto__', 'constructor', 'prototype', 'toString']) {
        const res = await realFetch(`${baseUrl}/api/onboarding/state`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ step: badStep }),
        });
        assert.equal(res.status, 400, `Expected 400 for step=${badStep}`);
      }

      const metaRes = await realFetch(`${baseUrl}/api/onboarding/state`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: '{"step":"parcel_inspected","metadata":{"__proto__":"polluted","constructor":"polluted","prototype":"polluted","erf":"12345"}}',
      });
      assert.equal(metaRes.status, 200);
      const body = await metaRes.json();
      assert.equal(body.steps.parcel_inspected.completed, true);
      assert.deepEqual(body.steps.parcel_inspected.metadata, { erf: '12345' });
      assert.equal(Object.prototype.hasOwnProperty.call(body.steps.parcel_inspected.metadata, 'constructor'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(body.steps.parcel_inspected.metadata, 'prototype'), false);
    },
  );
});

