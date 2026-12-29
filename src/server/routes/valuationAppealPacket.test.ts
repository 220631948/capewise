/**
 * ============================================================
 * FILE: src/server/routes/valuationAppealPacket.test.ts
 * PURPOSE:
 *   Characterization tests for POST /api/valuation/appeal/generate-packet
 *   after its handler body moved from server.ts into valuationAppealPacket.ts.
 *   Pins the HTTP contract observed before the move: success shape, a valid
 *   non-empty PDF, seal metadata, statutory-rate delegation, and the exact
 *   Null-Island rejection.
 *
 * RESPONSIBILITIES:
 *   - Assert a default fixture returns success with a %PDF payload
 *   - Assert summary fields come from coctFY2025(), not hardcoded rates
 *   - Assert [0, 0] is rejected with 400 NULL_ISLAND
 *   - Assert the promoted sanitizeAgentText keeps its byte semantics
 *
 * ARCHITECTURE ROLE:
 *   Golden-master safety net for modularization slice S2. Runs offline with an
 *   injected stubbed getDb so no Firestore/Postgres connection is required.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express + node:http (real server on an ephemeral port)
 *   - ./valuationAppealPacket.ts and ../text/sanitizeAgentText.ts
 *
 * DATA FLOW:
 *   Input: JSON POST against the extracted handler mounted as in server.ts.
 *   Output: status codes and JSON bodies asserted against the pre-move shape.
 *
 * CHANGE NOTES:
 *   - 2026-11-17: Created with the S2 extraction, following contextRoutes.test.ts.
 *   - Middleware (planningLimiter, requireAuth, entitlement) stays in server.ts
 *     and is intentionally absent here; this tests the handler alone.
 *
 * AI AGENT NOTES:
 *   - The NULL_ISLAND error string and code are contract-bearing.
 *   - Never assert a hardcoded rate: call coctFY2025() in the expectation too.
 * ============================================================
 */

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Server } from 'node:http';
import { PDFDocument } from 'pdf-lib';
import {
  createValuationAppealPacketHandler,
  type ValuationAppealDbLike,
} from './valuationAppealPacket.ts';
import { sanitizeAgentText } from '../text/sanitizeAgentText.ts';
import { computeCoctRates, coctFY2025 } from '../../services/SpatialComputationService.ts';
import { computeCanonicalPayloadDigest } from '../../services/reports/ReportSealEngine.ts';

const realFetch = globalThis.fetch;
let server: Server | undefined;
let baseUrl = '';

interface TestAuthPayload {
  identity?: {
    uid?: string;
    tenantId?: string | null;
    role?: string;
    isSuperAdmin?: boolean;
  };
}

interface TestAuthRequest extends express.Request {
  auth?: TestAuthPayload;
}

interface PacketResponseJson {
  success: boolean;
  packetId: string;
  objectionNumber: string;
  generatedAt: string;
  filename: string;
  formType: string;
  seal: {
    hash: string;
    shortCode: string;
    verifiedAt: string;
  };
  summary: {
    erfNumber: string;
    suburb: string;
    currentRollValuationZar: number;
    proposedValuationZar: number;
    valuationReductionZar: number;
    projectedMonthlySavingsZar: number;
    projectedAnnualSavingsZar: number;
    projectedFiveYearSavingsZar: number;
    groundsCount: number;
    comparablesCount: number;
    tariffRegime?: string;
    isAgriculturalGated?: boolean;
    historicalMonthlySavingsZar?: number;
  };
  pdfBase64: string;
}

interface MockDocRef {
  __col: string;
  __id: string;
}

interface MockTransaction {
  get: (docRef: MockDocRef) => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
  update: (docRef: MockDocRef, patch: Record<string, unknown>) => void;
}

function mount(options?: {
  auth?: TestAuthPayload | null;
  db?: ValuationAppealDbLike;
}) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (options && 'auth' in options) {
      if (options.auth) {
        (req as TestAuthRequest).auth = options.auth;
      }
    } else {
      (req as TestAuthRequest).auth = {
        identity: {
          uid: 'char-test-user',
          tenantId: 'char-test',
          role: 'standard_user',
          isSuperAdmin: false,
        },
      };
    }
    next();
  });
  app.post(
    '/api/valuation/appeal/generate-packet',
    createValuationAppealPacketHandler({
      getDb: () => options?.db,
      sanitizeAgentText,
      clampInt: (v, def, min, max) => {
        const n = v === undefined ? def : Number(v);
        if (!Number.isFinite(n)) return def;
        return Math.min(max, Math.max(min, Math.floor(n)));
      },
      planningError: (res, err) => {
        const errorObj = err as { status?: number; message?: string; code?: string } | null;
        res.status(errorObj?.status || 500).json({
          success: false,
          error: errorObj?.message || 'Planning request failed',
          code: errorObj?.code || 'PLANNING_ERROR',
        });
      },
    })
  );
  return app;
}

async function startServerFor(app: express.Express) {
  const srv = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const address = srv.address();
  if (!address || typeof address === 'string') throw new Error('no ephemeral port');
  return { server: srv, baseUrl: `http://127.0.0.1:${address.port}` };
}

async function start() {
  const started = await startServerFor(mount());
  server = started.server;
  baseUrl = started.baseUrl;
}

async function post(body: unknown, extraHeaders: Record<string, string> = {}) {
  return realFetch(`${baseUrl}/api/valuation/appeal/generate-packet`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...extraHeaders },
    body: JSON.stringify(body),
  });
}

after(() => server?.close());

test('generate-packet returns a valid 2-page PDF and unchanged success shape', async () => {
  await start();
  const res = await post({ erfNumber: '1042', suburb: 'Retreat' });
  assert.equal(res.status, 200);
  const json = (await res.json()) as PacketResponseJson;
  assert.equal(json.success, true);
  assert.match(json.packetId, /^mpra-obj-/);
  assert.match(json.objectionNumber, /^COCT-OB-2025-1042-/);
  assert.equal(json.formType, 'FORM_A_RESIDENTIAL');
  assert.equal(json.summary.erfNumber, '1042');
  assert.ok(json.seal.hash && json.seal.shortCode);

  const pdfBytes = Buffer.from(json.pdfBase64, 'base64');
  const pdf = pdfBytes.toString('latin1');
  assert.ok(pdf.startsWith('%PDF-'), 'payload must be a real PDF');
  assert.ok(pdf.length > 2000, 'PDF must not be empty');
  const loadedDoc = await PDFDocument.load(pdfBytes);
  assert.equal(loadedDoc.getPageCount(), 2, 'PDF must preserve 2-page A4 layout integrity');
});

test('generate-packet delegates primary statutory rates to computeCoctRates (FY2026/27) and historical reference to coctFY2025', async () => {
  const current = computeCoctRates({ marketValueZar: 4850000, category: 'residential' });
  const proposed = computeCoctRates({ marketValueZar: 3950000, category: 'residential' });
  const expectedSavings = Math.max(
    0,
    Math.round(current.monthlyRatesZar) - Math.round(proposed.monthlyRatesZar)
  );
  const histCurrent = coctFY2025(4850000, 'Single Residential 1');
  const histProposed = coctFY2025(3950000, 'Single Residential 1');
  const expectedHistSavings = Math.max(
    0,
    histCurrent.monthlyPropertyRatesZar - histProposed.monthlyPropertyRatesZar
  );

  const res = await post({ erfNumber: '1042', rollValuationZar: 4850000, proposedValuationZar: 3950000 });
  assert.equal(res.status, 200);
  const json = (await res.json()) as PacketResponseJson;
  assert.equal(json.summary.currentRollValuationZar, 4850000);
  assert.equal(json.summary.projectedMonthlySavingsZar, expectedSavings);
  assert.equal(json.summary.projectedAnnualSavingsZar, expectedSavings * 12);
  assert.equal(json.summary.projectedFiveYearSavingsZar, expectedSavings * 60);
  assert.equal(json.summary.tariffRegime, 'FY2026_27_POST_SAPOA');
  assert.equal(json.summary.historicalMonthlySavingsZar, expectedHistSavings);
  assert.equal(json.summary.isAgriculturalGated, false);
});

test('generate-packet supports Form C Sectional Title and fails closed for Form C Agricultural', async () => {
  // 1. Form C Sectional Title uses FY2026/27 post-SAPOA rates and preserves 2-page PDF
  const sectionalRes = await post({
    erfNumber: '2204',
    suburb: 'Sea Point',
    formType: 'FORM_C_AGRICULTURAL_SECTIONAL',
    formCSubCategory: 'SECTIONAL_TITLE',
    zoning: 'GR4',
    rollValuationZar: 3800000,
    proposedValuationZar: 3200000,
  });
  assert.equal(sectionalRes.status, 200);
  const sectionalJson = (await sectionalRes.json()) as PacketResponseJson;
  assert.equal(sectionalJson.formType, 'FORM_C_AGRICULTURAL_SECTIONAL');
  assert.equal(sectionalJson.summary.isAgriculturalGated, false);
  const secCurr = computeCoctRates({ marketValueZar: 3800000, category: 'residential' });
  const secProp = computeCoctRates({ marketValueZar: 3200000, category: 'residential' });
  assert.equal(
    sectionalJson.summary.projectedMonthlySavingsZar,
    Math.max(0, Math.round(secCurr.monthlyRatesZar) - Math.round(secProp.monthlyRatesZar))
  );
  const secPdf = await PDFDocument.load(Buffer.from(sectionalJson.pdfBase64, 'base64'));
  assert.equal(secPdf.getPageCount(), 2);

  // 2. Form C Agricultural fails closed with 0 rates/savings and preserves 2-page PDF + canonical seal
  const agRes = await post({
    erfNumber: '9001',
    suburb: 'Philippi',
    formType: 'FORM_C_AGRICULTURAL_SECTIONAL',
    formCSubCategory: 'AGRICULTURAL',
    zoning: 'AG',
    rollValuationZar: 12000000,
    proposedValuationZar: 9500000,
  });
  assert.equal(agRes.status, 200);
  const agJson = (await agRes.json()) as PacketResponseJson;
  assert.equal(agJson.formType, 'FORM_C_AGRICULTURAL_SECTIONAL');
  assert.equal(agJson.summary.isAgriculturalGated, true);
  assert.equal(agJson.summary.projectedMonthlySavingsZar, 0);
  assert.equal(agJson.summary.projectedAnnualSavingsZar, 0);
  assert.equal(agJson.summary.projectedFiveYearSavingsZar, 0);
  assert.ok(agJson.seal.hash && agJson.seal.shortCode);
  const agPdf = await PDFDocument.load(Buffer.from(agJson.pdfBase64, 'base64'));
  assert.equal(agPdf.getPageCount(), 2);
});

test('generate-packet rejects Null Island with the original error contract', async () => {
  const res = await post({ erfNumber: '1042', coordinates: [0, 0] });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), {
    success: false,
    error: 'Spatial operations cannot be anchored on Null Island [0,0]',
    code: 'NULL_ISLAND',
  });
});

test('promoted sanitizeAgentText keeps its exact byte semantics', () => {
  assert.equal(sanitizeAgentText('a\u0000b\u000Bc\u0009d'), 'abc\u0009d');
  assert.equal(sanitizeAgentText('abcdef', 3), 'abc');
  assert.equal(sanitizeAgentText(undefined as unknown as string, 5), '');
});

test('generate-packet ignores spoofed x-tenant-id header and seals/charges verified req.auth.identity.tenantId', async () => {
  const store: Record<string, Record<string, Record<string, unknown>>> = {
    report_seals: {},
    subscriptions: {
      'tenant-a': { tenantId: 'tenant-a', status: 'active', exportsUsed: 0, exportQuota: 10 },
      'tenant-b': { tenantId: 'tenant-b', status: 'active', exportsUsed: 0, exportQuota: 10 },
    },
  };

  const mockDb: ValuationAppealDbLike = {
    collection: (col: string) => ({
      doc: (id: string) => ({
        __col: col,
        __id: id,
        get: async () => ({
          exists: Boolean(store[col]?.[id]),
          data: () => store[col]?.[id],
        }),
        set: async (data: Record<string, unknown>) => {
          store[col] = store[col] || {};
          store[col][id] = data;
        },
      }),
      where: () => ({ limit: () => ({ get: async () => ({ empty: true, docs: [] }) }) }),
    }),
    runTransaction: async <T>(fn: (tx: MockTransaction) => Promise<T>): Promise<T> => {
      const tx: MockTransaction = {
        get: async (docRef: MockDocRef) => ({
          exists: Boolean(store[docRef.__col]?.[docRef.__id]),
          data: () => store[docRef.__col]?.[docRef.__id],
        }),
        update: (docRef: MockDocRef, patch: Record<string, unknown>) => {
          store[docRef.__col][docRef.__id] = {
            ...store[docRef.__col][docRef.__id],
            ...patch,
          };
        },
      };
      return fn(tx);
    },
  };

  const started = await startServerFor(
    mount({
      auth: {
        identity: {
          uid: 'user-a',
          tenantId: 'tenant-a',
          role: 'standard_user',
          isSuperAdmin: false,
        },
      },
      db: mockDb,
    })
  );

  try {
    const res = await realFetch(`${started.baseUrl}/api/valuation/appeal/generate-packet`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-tenant-id': 'tenant-b',
      },
      body: JSON.stringify({ erfNumber: '1042', suburb: 'Retreat' }),
    });

    assert.equal(res.status, 200);
    const json = (await res.json()) as PacketResponseJson;
    const proposedRates = Math.round(
      computeCoctRates({ marketValueZar: 3950000, category: 'residential' }).monthlyRatesZar
    );

    const expectedTenantADigest = computeCanonicalPayloadDigest({
      erfNumber: '1042',
      allotmentArea: 'Retreat',
      valuationZar: 3950000,
      monthlyRatesZar: proposedRates,
      zoningCode: 'SR1',
      coordinates: [18.4241, -33.9249],
      generatedAt: json.generatedAt,
      tenantId: 'tenant-a',
    });
    const forgedTenantBDigest = computeCanonicalPayloadDigest({
      erfNumber: '1042',
      allotmentArea: 'Retreat',
      valuationZar: 3950000,
      monthlyRatesZar: proposedRates,
      zoningCode: 'SR1',
      coordinates: [18.4241, -33.9249],
      generatedAt: json.generatedAt,
      tenantId: 'tenant-b',
    });

    assert.equal(json.seal.hash, expectedTenantADigest, 'seal hash must bind to verified tenant-a');
    assert.notEqual(json.seal.hash, forgedTenantBDigest, 'seal hash must not bind to spoofed tenant-b');
    assert.equal(store.report_seals[expectedTenantADigest]?.tenantId, 'tenant-a');
    assert.equal(store.subscriptions['tenant-a'].exportsUsed, 1, 'tenant-a quota must increment');
    assert.equal(store.subscriptions['tenant-b'].exportsUsed, 0, 'tenant-b quota must remain untouched');
  } finally {
    await new Promise<void>((resolve) => started.server.close(() => resolve()));
  }
});

test('generate-packet rejects missing or empty req.auth.identity.tenantId with 403 TENANT_REQUIRED even when x-tenant-id is sent', async () => {
  const cases = [
    { label: 'no req.auth', auth: null },
    { label: 'empty tenantId', auth: { identity: { uid: 'u1', tenantId: '   ', role: 'standard_user', isSuperAdmin: false } } },
    { label: 'super_admin with null tenantId', auth: { identity: { uid: 'sa1', tenantId: null, role: 'super_admin', isSuperAdmin: true } } },
  ];

  for (const tc of cases) {
    const started = await startServerFor(mount({ auth: tc.auth }));
    try {
      const res = await realFetch(`${started.baseUrl}/api/valuation/appeal/generate-packet`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-tenant-id': 'tenant-b',
        },
        body: JSON.stringify({ erfNumber: '1042', suburb: 'Retreat' }),
      });
      assert.equal(res.status, 403, `${tc.label}: expected 403`);
      assert.deepEqual(await res.json(), {
        error: 'Missing tenant isolation context',
        code: 'TENANT_REQUIRED',
      });
    } finally {
      await new Promise<void>((resolve) => started.server.close(() => resolve()));
    }
  }
});

test('generate-packet applies Enterprise white-label branding with unreachable logo fallback while keeping seal intact', async () => {
  const brandedDb = {
    collection: (col: string) => ({
      doc: (id: string) => ({
        __col: col,
        __id: id,
        get: async () => {
          if (col === 'tenants' && id === 'ent-val-tenant') {
            return {
              exists: true,
              data: () => ({
                id: 'ent-val-tenant',
                name: 'Seeff Commercial Valuations',
                tier: 'enterprise',
                settings: { themeAccent: 'indigo', whiteLabeling: true },
              }),
            };
          }
          if (col === 'subscriptions' && id === 'ent-val-tenant') {
            return {
              exists: true,
              data: () => ({
                tenantId: 'ent-val-tenant',
                plan: 'enterprise',
                status: 'active',
                exportsUsed: 0,
                exportQuota: 20,
              }),
            };
          }
          return { exists: false, data: () => undefined };
        },
        set: async () => {},
        collection: (sub: string) => ({
          doc: (subId: string) => ({
            get: async () => {
              if (col === 'tenants' && id === 'ent-val-tenant' && sub === 'settings' && subId === 'branding') {
                return {
                  exists: true,
                  data: () => ({
                    agencyName: 'Seeff Commercial Valuations',
                    primaryColorHex: '#4f46e5',
                    logoUrl: 'http://127.0.0.1:1/unreachable-logo.png',
                    customDisclaimer: 'Independent market valuation review by Seeff Commercial.',
                    whiteLabeling: true,
                  }),
                };
              }
              return { exists: false, data: () => undefined };
            },
          }),
        }),
      }),
      where: () => ({ limit: () => ({ get: async () => ({ empty: true, docs: [] }) }) }),
    }),
    runTransaction: async <T>(
      fn: (tx: {
        get: () => Promise<{ exists: boolean; data: () => Record<string, unknown> }>;
        update: () => void;
      }) => Promise<T>
    ): Promise<T> => {
      const tx = {
        get: async () => ({ exists: true, data: () => ({ exportsUsed: 0, exportQuota: 20 }) }),
        update: () => {},
      };
      return fn(tx);
    },
  };

  const started = await startServerFor(
    mount({
      auth: {
        identity: {
          uid: 'ent-user',
          tenantId: 'ent-val-tenant',
          role: 'tenant_admin',
          isSuperAdmin: false,
        },
      },
      db: brandedDb,
    })
  );

  try {
    const res = await realFetch(`${started.baseUrl}/api/valuation/appeal/generate-packet`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ erfNumber: '7711', suburb: 'Claremont' }),
    });
    assert.equal(res.status, 200);
    const json = (await res.json()) as PacketResponseJson;
    assert.equal(json.success, true);
    assert.match(json.filename, /^seeff_commercial_valuations_mpra_objection_erf_7711_.*\.pdf$/);
    assert.ok(json.seal.hash && json.seal.shortCode);
    const pdf = Buffer.from(json.pdfBase64, 'base64').toString('latin1');
    assert.ok(pdf.startsWith('%PDF-'), 'branded valuation appeal PDF must generate despite unreachable logo');
  } finally {
    await new Promise<void>((resolve) => started.server.close(() => resolve()));
  }
});
