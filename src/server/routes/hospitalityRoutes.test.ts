/**
 * ============================================================
 * FILE: src/server/routes/hospitalityRoutes.test.ts
 * PURPOSE:
 *   Tests for Express 5 hospitality route handlers (/api/hospitality/screen,
 *   /api/hospitality/scenarios, /api/hospitality/export-pdf), covering
 *   authentication (401), role/tenant isolation (403), batch limits & Null Island
 *   validation (400), partial-failure reporting, and sealed PDF generation.
 *
 * RESPONSIBILITIES:
 *   - Verify HTTP 401 when unauthenticated on all 5 handlers
 *   - Verify HTTP 403 on disallowed roles, missing tenantId, and cross-tenant reads/deletes
 *   - Verify HTTP 400 on >25 parcels, empty parcel list, and [0, 0] Null Island centroids
 *   - Verify partial-failure reporting when individual cadastre lookups throw
 *   - Verify tenant-scoped scenario CRUD (POST -> GET -> DELETE)
 *   - Verify POST /api/hospitality/export-pdf returns valid PDF bytes, binds a
 *     ReportSealRecord with reportType 'str_hospitality_portfolio_memo', verifies
 *     via ReportSealStore, and contains zero governance markers
 *
 * ARCHITECTURE ROLE:
 *   API integration & security test suite for src/server/routes/hospitalityRoutes.ts.
 *
 * KEY ELEMENTS:
 *   - In-memory Firestore mock supporting scenarios and report_seals collections
 *   - Mock Express req/res harness
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:crypto
 *   - ./hospitalityRoutes.ts
 *   - ../../services/reports/ReportSealStore.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial API route & PDF seal test suite for /app/hospitality.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import type { Firestore } from 'firebase-admin/firestore';

import {
  createHospitalityExportPdfPostHandler,
  createHospitalityScenarioDeleteHandler,
  createHospitalityScenariosGetHandler,
  createHospitalityScenariosPostHandler,
  createHospitalityScreenPostHandler,
  HOSPITALITY_SCENARIOS_COLLECTION,
  MAX_BATCH_PARCELS,
} from './hospitalityRoutes';
import { ReportSealStore } from '../../services/reports/ReportSealStore';

const VALID_ASSUMPTIONS = {
  guestRooms: 4,
  residentOperator: true,
  adrZar: 3100,
  peakOccupancyPct: 80,
  shoulderOccupancyPct: 60,
  offPeakOccupancyPct: 45,
  operatingExpensePct: 30,
  parkingZone: 'Standard',
};

interface MockResponseState {
  statusCode: number;
  headers: Record<string, string>;
  body: unknown;
}

function createMockRes(): { res: Response; state: MockResponseState } {
  const state: MockResponseState = {
    statusCode: 200,
    headers: {},
    body: null,
  };
  const res = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    setHeader(name: string, value: string) {
      state.headers[name.toLowerCase()] = value;
      return res;
    },
    json(payload: unknown) {
      state.body = payload;
      return res;
    },
    send(payload: unknown) {
      state.body = payload;
      return res;
    },
  } as unknown as Response;

  return { res, state };
}

function createAuthedReq(options: {
  uid?: string;
  role?: string;
  tenantId?: string | null;
  isSuperAdmin?: boolean;
  authenticated?: boolean;
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
  params?: Record<string, string>;
}): Request {
  const listeners = new Map<string, () => void>();
  const req: Record<string, unknown> = {
    body: options.body ?? {},
    query: options.query ?? {},
    params: options.params ?? {},
    on(event: string, cb: () => void) {
      listeners.set(event, cb);
      return req;
    },
    off(event: string) {
      listeners.delete(event);
      return req;
    },
  };

  if (options.authenticated !== false) {
    req.auth = {
      identity: {
        uid: options.uid ?? 'user-1',
        role: options.role ?? 'standard_user',
        tenantId: options.tenantId === undefined ? 'tenant-alpha' : options.tenantId,
        isSuperAdmin: options.isSuperAdmin ?? false,
      },
      decodedToken: {
        uid: options.uid ?? 'user-1',
        tenantId: options.tenantId === undefined ? 'tenant-alpha' : options.tenantId,
      },
    };
  }

  return req as unknown as Request;
}

function createInMemoryFirestore(): {
  db: Firestore;
  collections: Map<string, Map<string, Record<string, unknown>>>;
} {
  const collections = new Map<string, Map<string, Record<string, unknown>>>();

  const getCol = (name: string) => {
    let col = collections.get(name);
    if (!col) {
      col = new Map();
      collections.set(name, col);
    }
    return col;
  };

  const makeQuery = (
    colName: string,
    filters: Array<{ field: string; op: string; value: unknown }> = [],
    maxLimit: number | null = null
  ) => ({
    where(field: string, op: string, value: unknown) {
      return makeQuery(colName, [...filters, { field, op, value }], maxLimit);
    },
    limit(n: number) {
      return makeQuery(colName, filters, n);
    },
    async get() {
      const col = getCol(colName);
      let docs = Array.from(col.entries())
        .filter(([, data]) =>
          filters.every((f) => f.op === '==' && data[f.field] === f.value)
        )
        .map(([id, data]) => ({
          id,
          exists: true,
          data: () => ({ ...data }),
        }));
      if (maxLimit !== null) {
        docs = docs.slice(0, maxLimit);
      }
      return { docs, empty: docs.length === 0 };
    },
  });

  const db = {
    collection(colName: string) {
      const col = getCol(colName);
      return {
        doc(id: string) {
          return {
            async get() {
              const data = col.get(id);
              return {
                id,
                exists: Boolean(data),
                data: () => (data ? { ...data } : undefined),
              };
            },
            async set(data: Record<string, unknown>) {
              col.set(id, { ...data });
            },
            async delete() {
              col.delete(id);
            },
          };
        },
        where(field: string, op: string, value: unknown) {
          return makeQuery(colName, [{ field, op, value }]);
        },
        limit(n: number) {
          return makeQuery(colName, [], n);
        },
        async get() {
          return makeQuery(colName).get();
        },
      };
    },
  } as unknown as Firestore;

  return { db, collections };
}

describe('Hospitality API Authentication & Role/Tenant Authorization', () => {
  it('returns HTTP 401 when unauthenticated across all 5 endpoints', async () => {
    const { db } = createInMemoryFirestore();
    const deps = { getDb: () => db };
    const handlers = [
      createHospitalityScreenPostHandler(deps),
      createHospitalityScenariosGetHandler(deps),
      createHospitalityScenariosPostHandler(deps),
      createHospitalityScenarioDeleteHandler(deps),
      createHospitalityExportPdfPostHandler(deps),
    ];

    for (const handler of handlers) {
      const req = createAuthedReq({ authenticated: false });
      const { res, state } = createMockRes();
      await handler(req, res, () => {});
      assert.equal(state.statusCode, 401);
    }
  });

  it('returns HTTP 403 for disallowed roles and missing tenantId claims', async () => {
    const { db } = createInMemoryFirestore();
    const deps = { getDb: () => db };
    const getHandler = createHospitalityScenariosGetHandler(deps);

    const badRoleReq = createAuthedReq({ role: 'guest_viewer', tenantId: 'tenant-alpha' });
    const badRoleRes = createMockRes();
    await getHandler(badRoleReq, badRoleRes.res, () => {});
    assert.equal(badRoleRes.state.statusCode, 403);

    const noTenantReq = createAuthedReq({ role: 'standard_user', tenantId: null });
    const noTenantRes = createMockRes();
    await getHandler(noTenantReq, noTenantRes.res, () => {});
    assert.equal(noTenantRes.state.statusCode, 403);
  });

  it('blocks cross-tenant GET and DELETE with HTTP 403', async () => {
    const { db } = createInMemoryFirestore();
    const deps = { getDb: () => db };

    // Save a scenario as tenant-alpha
    const postHandler = createHospitalityScenariosPostHandler(deps);
    const saveReq = createAuthedReq({
      uid: 'user-a',
      tenantId: 'tenant-alpha',
      body: {
        name: 'Alpha Atlantic Seaboard',
        parcels: [
          {
            erfId: 'ERF-1001',
            erfNumber: '1001',
            suburb: 'Sea Point',
            centroid: [18.388, -33.917],
            zoningCode: 'SR1',
            marketValueZar: 5_000_000,
          },
        ],
        assumptions: VALID_ASSUMPTIONS,
      },
    });
    const saveRes = createMockRes();
    await postHandler(saveReq, saveRes.res, () => {});
    assert.equal(saveRes.state.statusCode, 201);
    const savedId = (saveRes.state.body as { scenario: { id: string } }).scenario.id;

    // Tenant-beta attempting to query tenant-alpha explicitly -> 403
    const getHandler = createHospitalityScenariosGetHandler(deps);
    const crossGetReq = createAuthedReq({
      uid: 'user-b',
      tenantId: 'tenant-beta',
      query: { tenantId: 'tenant-alpha' },
    });
    const crossGetRes = createMockRes();
    await getHandler(crossGetReq, crossGetRes.res, () => {});
    assert.equal(crossGetRes.state.statusCode, 403);

    // Tenant-beta attempting to delete tenant-alpha's scenario -> 403
    const deleteHandler = createHospitalityScenarioDeleteHandler(deps);
    const crossDeleteReq = createAuthedReq({
      uid: 'user-b',
      tenantId: 'tenant-beta',
      params: { id: savedId },
    });
    const crossDeleteRes = createMockRes();
    await deleteHandler(crossDeleteReq, crossDeleteRes.res, () => {});
    assert.equal(crossDeleteRes.state.statusCode, 403);

    // Tenant-alpha can list and delete its own scenario
    const ownGetReq = createAuthedReq({ uid: 'user-a', tenantId: 'tenant-alpha' });
    const ownGetRes = createMockRes();
    await getHandler(ownGetReq, ownGetRes.res, () => {});
    assert.equal(ownGetRes.state.statusCode, 200);
    assert.equal((ownGetRes.state.body as { scenarios: unknown[] }).scenarios.length, 1);

    const ownDelReq = createAuthedReq({
      uid: 'user-a',
      tenantId: 'tenant-alpha',
      params: { id: savedId },
    });
    const ownDelRes = createMockRes();
    await deleteHandler(ownDelReq, ownDelRes.res, () => {});
    assert.equal(ownDelRes.state.statusCode, 200);
  });
});

describe('POST /api/hospitality/screen Batch Validation & Partial Failure Reporting', () => {
  it('enforces 1..25 parcel batch limit and rejects Null Island [0, 0]', async () => {
    const { db } = createInMemoryFirestore();
    const handler = createHospitalityScreenPostHandler({ getDb: () => db });

    // >25 parcels -> 400
    const tooMany = Array.from({ length: MAX_BATCH_PARCELS + 1 }, (_, idx) => ({
      erfId: `ERF-${idx + 1}`,
      erfNumber: String(idx + 1),
      suburb: 'Sea Point',
      centroid: [18.388, -33.917],
      zoningCode: 'SR1',
    }));
    const overReq = createAuthedReq({ body: { parcels: tooMany, assumptions: VALID_ASSUMPTIONS } });
    const overRes = createMockRes();
    await handler(overReq, overRes.res, () => {});
    assert.equal(overRes.state.statusCode, 400);

    // Null Island [0, 0] -> 400
    const nullIslandReq = createAuthedReq({
      body: {
        parcels: [
          {
            erfId: 'ERF-NULL',
            erfNumber: '9999',
            suburb: 'Sea Point',
            zoningCode: 'SR1',
            centroid: [0, 0],
          },
        ],
        assumptions: VALID_ASSUMPTIONS,
      },
    });
    const nullIslandRes = createMockRes();
    await handler(nullIslandReq, nullIslandRes.res, () => {});
    assert.equal(nullIslandRes.state.statusCode, 400);
  });

  it('reports partial failures explicitly while still returning screened results for healthy parcels', async () => {
    const { db } = createInMemoryFirestore();
    const handler = createHospitalityScreenPostHandler({
      getDb: () => db,
      enrichParcel: async (parcel) => {
        if (parcel.erfId === 'ERF-TIMEOUT') {
          throw new Error('Upstream cadastre gateway timeout');
        }
        return { zoningCode: 'GR4', marketValueZar: 6_500_000 };
      },
    });

    const req = createAuthedReq({
      body: {
        parcels: [
          { erfId: 'ERF-GOOD', erfNumber: '2001', suburb: 'Sea Point', centroid: [18.388, -33.917] },
          { erfId: 'ERF-TIMEOUT', erfNumber: '2002', suburb: 'Green Point', centroid: [18.405, -33.908] },
        ],
        assumptions: VALID_ASSUMPTIONS,
      },
    });
    const { res, state } = createMockRes();
    await handler(req, res, () => {});

    assert.equal(state.statusCode, 200);
    const body = state.body as {
      results: Array<{ erfId: string; compliance: { status: string } }>;
      partialFailures: Array<{ erfId: string; code: string }>;
      totalRequested: number;
      totalScreened: number;
    };
    assert.equal(body.totalRequested, 2);
    assert.equal(body.partialFailures.length, 1);
    assert.equal(body.partialFailures[0].erfId, 'ERF-TIMEOUT');
    assert.equal(body.results.length, 2);
    const timeoutResult = body.results.find((r) => r.erfId === 'ERF-TIMEOUT');
    assert.equal(timeoutResult?.compliance.status, 'ZONING_UNAVAILABLE');
  });
});

describe('POST /api/hospitality/export-pdf Sealed Portfolio Memo', () => {
  it('generates a sealed multi-page PDF registered in ReportSealStore with verifiable SHA-256 hash', async () => {
    const { db, collections } = createInMemoryFirestore();
    const handler = createHospitalityExportPdfPostHandler({
      getDb: () => db,
      now: () => new Date('2026-12-29T10:00:00.000Z'),
    });

    const req = createAuthedReq({
      uid: 'user-analyst',
      tenantId: 'tenant-alpha',
      body: {
        scenarioName: 'Atlantic Seaboard Q1 Portfolio',
        parcels: [
          {
            erfId: 'ERF-4012',
            erfNumber: '4012',
            suburb: 'Sea Point',
            centroid: [18.388, -33.917],
            zoningCode: 'GB5',
            marketValueZar: 9_500_000,
            parkingZone: 'PT1',
          },
          {
            erfId: 'ERF-7781',
            erfNumber: '7781',
            suburb: 'Camps Bay',
            centroid: [18.377, -33.951],
            zoningCode: 'SR1',
            marketValueZar: 12_000_000,
            parkingZone: 'Standard',
          },
        ],
        assumptions: VALID_ASSUMPTIONS,
      },
    });
    const { res, state } = createMockRes();
    await handler(req, res, () => {});

    assert.equal(state.statusCode, 200);
    assert.equal(state.headers['content-type'], 'application/pdf');
    assert.ok(state.headers['x-capewise-seal-id'], 'X-Capewise-Seal-Id header must be present');
    assert.ok(state.headers['x-capewise-seal-code'], 'X-Capewise-Seal-Code header must be present');

    const pdfBuf = state.body as Buffer;
    assert.ok(Buffer.isBuffer(pdfBuf), 'PDF response body must be a Buffer');
    assert.equal(pdfBuf.subarray(0, 5).toString('ascii'), '%PDF-');

    const rawPdfText = pdfBuf.toString('latin1');
    assert.ok(!/AGENTS\.md/i.test(rawPdfText), 'PDF must not contain AGENTS.md references');
    assert.ok(!/Spec §/i.test(rawPdfText), 'PDF must not contain Spec § references');

    const sealStore = new ReportSealStore({ db: db as never });
    const sealId = state.headers['x-capewise-seal-id'];
    const seal = await sealStore.getSealById(sealId);
    assert.ok(seal, 'Seal record must be retrievable from ReportSealStore');
    assert.equal(seal.reportType, 'str_hospitality_portfolio_memo');
    assert.ok(seal.pdfBinarySha256, 'Seal must bind pdfBinarySha256');
    const expectedSha = createHash('sha256').update(pdfBuf).digest('hex');
    assert.equal(seal.pdfBinarySha256, expectedSha, 'PDF bytes must match persisted SHA-256 hash');
    assert.ok(collections.has('report_seals'), 'report_seals collection must be populated');
    assert.ok(!collections.has(HOSPITALITY_SCENARIOS_COLLECTION), 'export-pdf should not mutate scenarios');
  });
});
