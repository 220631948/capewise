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
 *   - Assert summary fields come from computeCoctRates() (FY2026/27 post-SAPOA), not hardcoded rates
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
 *   - Never assert a hardcoded rate: call computeCoctRates() in the expectation too.
 * ============================================================
 */

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFRawStream } from 'pdf-lib';
import express from 'express';
import type { Server } from 'node:http';
import { createValuationAppealPacketHandler } from './valuationAppealPacket.ts';
import { sanitizeAgentText } from '../text/sanitizeAgentText.ts';
import { computeCoctRates } from '../../services/SpatialComputationService.ts';
import { computeCanonicalPayloadDigest } from '../../services/reports/ReportSealEngine.ts';

async function extractPdfText(pdfBase64: string): Promise<string> {
  const buf = Buffer.from(pdfBase64, 'base64');
  const doc = await PDFDocument.load(buf);
  const parts: string[] = [buf.toString('latin1')];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      let decoded: Buffer = Buffer.from(obj.contents);
      try {
        decoded = inflateSync(decoded);
      } catch {
        // Non-FlateDecode stream; keep raw bytes
      }
      const streamText = decoded.toString('latin1');
      parts.push(streamText);
      const hexLiteralRegex = /<([0-9A-Fa-f]{4,})>/g;
      let match: RegExpExecArray | null;
      while ((match = hexLiteralRegex.exec(streamText)) !== null) {
        if (match[1].length % 2 === 0) {
          parts.push(Buffer.from(match[1], 'hex').toString('latin1'));
        }
      }
    }
  }
  return parts.join('\n');
}

const realFetch = globalThis.fetch;
let server: Server | undefined;
let baseUrl = '';

function mount(options?: {
  auth?: { identity?: { uid?: string; tenantId?: string | null; role?: string; isSuperAdmin?: boolean } } | null;
  db?: any;
}) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (options && 'auth' in options) {
      if (options.auth) {
        (req as any).auth = options.auth;
      }
    } else {
      (req as any).auth = {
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
        res.status(err?.status || 500).json({
          success: false,
          error: err?.message || 'Planning request failed',
          code: err?.code || 'PLANNING_ERROR',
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

test('generate-packet returns a valid PDF and unchanged success shape', async () => {
  await start();
  const res = await post({ erfNumber: '1042', suburb: 'Retreat' });
  assert.equal(res.status, 200);
  const json: any = await res.json();
  assert.equal(json.success, true);
  assert.match(json.packetId, /^mpra-obj-/);
  assert.match(json.objectionNumber, /^COCT-OB-2025-1042-/);
  assert.equal(json.formType, 'FORM_A_RESIDENTIAL');
  assert.equal(json.summary.erfNumber, '1042');
  assert.ok(json.seal.hash && json.seal.shortCode);

  const pdf = Buffer.from(json.pdfBase64, 'base64').toString('latin1');
  assert.ok(pdf.startsWith('%PDF-'), 'payload must be a real PDF');
  assert.ok(pdf.length > 2000, 'PDF must not be empty');
});

test('generate-packet delegates statutory rates to FY2026/27 computeCoctRates (residential <= R8M, > R8M, commercial)', async () => {
  // Residential <= R8,000,000 (0.007010 factor + R620,000 exemption)
  const currentRes = computeCoctRates({ marketValueZar: 4_850_000, category: 'residential' });
  const proposedRes = computeCoctRates({ marketValueZar: 3_950_000, category: 'residential' });
  const expectedMonthlySavings = Math.max(0, currentRes.monthlyRatesZar - proposedRes.monthlyRatesZar);
  const expectedAnnualSavings = Math.max(0, currentRes.annualRatesZar - proposedRes.annualRatesZar);

  const res = await post({ erfNumber: '1042', rollValuationZar: 4_850_000, proposedValuationZar: 3_950_000 });
  assert.equal(res.status, 200);
  const json: any = await res.json();
  assert.equal(json.tariffVerificationStatus, 'VERIFIED_FY2026_27');
  assert.equal(json.summary.currentRollValuationZar, 4_850_000);
  assert.equal(json.summary.currentMonthlyRatesZar, currentRes.monthlyRatesZar);
  assert.equal(json.summary.proposedMonthlyRatesZar, proposedRes.monthlyRatesZar);
  assert.equal(json.summary.currentAnnualRatesZar, currentRes.annualRatesZar);
  assert.equal(json.summary.proposedAnnualRatesZar, proposedRes.annualRatesZar);
  assert.equal(json.summary.projectedMonthlySavingsZar, expectedMonthlySavings);
  assert.equal(json.summary.projectedAnnualSavingsZar, expectedAnnualSavings);
  assert.equal(json.summary.projectedFiveYearSavingsZar, expectedAnnualSavings * 5);

  const resPdfText = await extractPdfText(json.pdfBase64);
  assert.ok(resPdfText.includes('FORM A: RESIDENTIAL'), 'PDF must render Form A header');
  assert.ok(resPdfText.includes('FY2026/27'), 'PDF must reference FY2026/27 tariffs');
  assert.ok(!/FY2025/i.test(resPdfText), 'PDF must not reference legacy FY2025 tariffs');

  // Residential > R8,000,000 (0.007010 factor + R0 exemption)
  const highResCurrent = computeCoctRates({ marketValueZar: 10_000_000, category: 'residential' });
  const highResProposed = computeCoctRates({ marketValueZar: 8_500_000, category: 'residential' });
  const highResResponse = await post({
    formType: 'FORM_A_RESIDENTIAL',
    erfNumber: '15286',
    rollValuationZar: 10_000_000,
    proposedValuationZar: 8_500_000,
  });
  assert.equal(highResResponse.status, 200);
  const highResJson: any = await highResResponse.json();
  assert.equal(highResJson.summary.currentMonthlyRatesZar, highResCurrent.monthlyRatesZar);
  assert.equal(highResJson.summary.proposedMonthlyRatesZar, highResProposed.monthlyRatesZar);
  assert.equal(highResCurrent.exemptValueZar, 0);

  // Commercial (0.016910 factor + R0 exemption)
  const commCurrent = computeCoctRates({ marketValueZar: 12_000_000, category: 'commercial' });
  const commProposed = computeCoctRates({ marketValueZar: 9_000_000, category: 'commercial' });
  const commResponse = await post({
    formType: 'FORM_B_COMMERCIAL',
    erfNumber: '5501',
    rollValuationZar: 12_000_000,
    proposedValuationZar: 9_000_000,
  });
  assert.equal(commResponse.status, 200);
  const commJson: any = await commResponse.json();
  assert.equal(commJson.formType, 'FORM_B_COMMERCIAL');
  assert.equal(commJson.summary.currentMonthlyRatesZar, commCurrent.monthlyRatesZar);
  assert.equal(commJson.summary.proposedMonthlyRatesZar, commProposed.monthlyRatesZar);
  assert.ok((await extractPdfText(commJson.pdfBase64)).includes('FORM B: NON-RESIDENTIAL'));
});

test('generate-packet supports Form C Sectional Title (Residential & Commercial) and fails closed on Agricultural', async () => {
  // Form C Sectional Title (Residential)
  const sectResExpected = computeCoctRates({ marketValueZar: 3_500_000, category: 'residential' });
  const sectRes = await post({
    formType: 'FORM_C_AGRICULTURAL_SECTIONAL',
    formCSubtype: 'SECTIONAL_TITLE_RESIDENTIAL',
    erfNumber: '2045',
    suburb: 'Sea Point',
    rollValuationZar: 3_500_000,
    proposedValuationZar: 2_900_000,
  });
  assert.equal(sectRes.status, 200);
  const sectResJson: any = await sectRes.json();
  assert.equal(sectResJson.formType, 'FORM_C_AGRICULTURAL_SECTIONAL');
  assert.equal(sectResJson.formCSubtype, 'SECTIONAL_TITLE_RESIDENTIAL');
  assert.equal(sectResJson.tariffVerificationStatus, 'VERIFIED_FY2026_27');
  assert.equal(sectResJson.summary.currentMonthlyRatesZar, sectResExpected.monthlyRatesZar);
  assert.ok((await extractPdfText(sectResJson.pdfBase64)).includes('FORM C: SECTIONAL TITLE (RESIDENTIAL)'));

  // Form C Sectional Title (Commercial)
  const sectCommExpected = computeCoctRates({ marketValueZar: 7_500_000, category: 'commercial' });
  const sectComm = await post({
    formType: 'FORM_C_AGRICULTURAL_SECTIONAL',
    formCSubtype: 'SECTIONAL_TITLE_COMMERCIAL',
    erfNumber: '3100',
    suburb: 'Century City',
    rollValuationZar: 7_500_000,
    proposedValuationZar: 6_200_000,
  });
  assert.equal(sectComm.status, 200);
  const sectCommJson: any = await sectComm.json();
  assert.equal(sectCommJson.formCSubtype, 'SECTIONAL_TITLE_COMMERCIAL');
  assert.equal(sectCommJson.summary.currentMonthlyRatesZar, sectCommExpected.monthlyRatesZar);
  assert.ok((await extractPdfText(sectCommJson.pdfBase64)).includes('FORM C: SECTIONAL TITLE (COMMERCIAL)'));

  // Form C Agricultural (fail-closed, no crash, no invented tariff)
  const agri = await post({
    formType: 'FORM_C_AGRICULTURAL_SECTIONAL',
    formCSubtype: 'AGRICULTURAL',
    erfNumber: '9001',
    suburb: 'Constantia',
    rollValuationZar: 18_000_000,
    proposedValuationZar: 14_000_000,
  });
  assert.equal(agri.status, 200);
  const agriJson: any = await agri.json();
  assert.equal(agriJson.formType, 'FORM_C_AGRICULTURAL_SECTIONAL');
  assert.equal(agriJson.formCSubtype, 'AGRICULTURAL');
  assert.equal(agriJson.tariffVerificationStatus, 'PENDING_AGRICULTURAL_VERIFICATION');
  assert.ok(agriJson.tariffVerificationNotice?.includes('pending official verification'));
  assert.equal(agriJson.summary.currentMonthlyRatesZar, null);
  assert.equal(agriJson.summary.proposedMonthlyRatesZar, null);
  assert.equal(agriJson.summary.projectedMonthlySavingsZar, null);
  assert.equal(agriJson.summary.projectedAnnualSavingsZar, null);
  assert.equal(agriJson.summary.projectedFiveYearSavingsZar, null);
  const agriPdfText = await extractPdfText(agriJson.pdfBase64);
  assert.ok(agriPdfText.includes('FORM C: AGRICULTURAL'), 'PDF must render Form C Agricultural header');
  assert.ok(agriPdfText.includes('AGRICULTURAL TARIFF PENDING VERIFICATION'), 'PDF must render tariff verification notice');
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
  assert.equal(sanitizeAgentText(undefined as any, 5), '');
});

test('generate-packet ignores spoofed x-tenant-id header and seals/charges verified req.auth.identity.tenantId', async () => {
  const store: Record<string, Record<string, any>> = {
    report_seals: {},
    subscriptions: {
      'tenant-a': { tenantId: 'tenant-a', status: 'active', exportsUsed: 0, exportQuota: 10 },
      'tenant-b': { tenantId: 'tenant-b', status: 'active', exportsUsed: 0, exportQuota: 10 },
    },
  };

  const mockDb = {
    collection: (col: string) => ({
      doc: (id: string) => ({
        __col: col,
        __id: id,
        get: async () => ({
          exists: Boolean(store[col]?.[id]),
          data: () => store[col]?.[id],
        }),
        set: async (data: any) => {
          store[col] = store[col] || {};
          store[col][id] = data;
        },
      }),
      where: () => ({ limit: () => ({ get: async () => ({ empty: true, docs: [] }) }) }),
    }),
    runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      const tx = {
        get: async (docRef: any) => ({
          exists: Boolean(store[docRef.__col]?.[docRef.__id]),
          data: () => store[docRef.__col]?.[docRef.__id],
        }),
        update: (docRef: any, patch: any) => {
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
    const json: any = await res.json();
    const proposedRates = computeCoctRates({
      marketValueZar: 3_950_000,
      category: 'residential',
    }).monthlyRatesZar;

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
    runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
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
    const json: any = await res.json();
    assert.equal(json.success, true);
    assert.match(json.filename, /^seeff_commercial_valuations_mpra_objection_erf_7711_.*\.pdf$/);
    assert.ok(json.seal.hash && json.seal.shortCode);
    const pdf = Buffer.from(json.pdfBase64, 'base64').toString('latin1');
    assert.ok(pdf.startsWith('%PDF-'), 'branded valuation appeal PDF must generate despite unreachable logo');
  } finally {
    await new Promise<void>((resolve) => started.server.close(() => resolve()));
  }
});
