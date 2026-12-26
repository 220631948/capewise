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
import { inflateSync } from 'node:zlib';
import express from 'express';
import type { Server } from 'node:http';
import { createValuationAppealPacketHandler } from './valuationAppealPacket.ts';
import { sanitizeAgentText } from '../text/sanitizeAgentText.ts';
import { coctFY2025 } from '../../services/SpatialComputationService.ts';
import { computeCanonicalPayloadDigest } from '../../services/reports/ReportSealEngine.ts';

function decodePdfStreamText(streamText: string): string {
  const decodedHex: string[] = [];
  const hexRegex = /<([0-9A-Fa-f]{2,})>/g;
  let hexMatch: RegExpExecArray | null;
  while ((hexMatch = hexRegex.exec(streamText)) !== null) {
    if (hexMatch[1].length % 2 === 0) {
      decodedHex.push(Buffer.from(hexMatch[1], 'hex').toString('latin1'));
    }
  }
  return `${streamText}\n${decodedHex.join(' ')}`;
}

function extractPdfText(pdfBase64: string): string {
  const buf = Buffer.from(pdfBase64, 'base64');
  const latin1 = buf.toString('latin1');
  const parts: string[] = [latin1];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(latin1)) !== null) {
    const rawStream = Buffer.from(match[1], 'latin1');
    try {
      parts.push(decodePdfStreamText(inflateSync(rawStream).toString('latin1')));
    } catch {
      parts.push(decodePdfStreamText(rawStream.toString('latin1')));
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

test('generate-packet delegates statutory rates to coctFY2025', async () => {
  const current = coctFY2025(4850000, 'Single Residential 1');
  const proposed = coctFY2025(3950000, 'Single Residential 1');
  const expectedSavings = Math.max(0, current.monthlyPropertyRatesZar - proposed.monthlyPropertyRatesZar);
  const res = await post({ erfNumber: '1042', rollValuationZar: 4850000, proposedValuationZar: 3950000 });
  assert.equal(res.status, 200);
  const json: any = await res.json();
  assert.equal(json.summary.currentRollValuationZar, 4850000);
  assert.equal(json.summary.projectedMonthlySavingsZar, expectedSavings);
  assert.equal(json.summary.projectedAnnualSavingsZar, expectedSavings * 12);
  assert.equal(json.summary.projectedFiveYearSavingsZar, expectedSavings * 60);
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
    const proposedRates = coctFY2025(3950000, 'Single Residential 1').monthlyPropertyRatesZar;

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

test('generate-packet renders Not provided when previousValuationZar is omitted and never injects synthetic comps, spike labels, or placeholder objectors', async () => {
  const res = await post({
    erfNumber: '1042',
    suburb: 'Claremont',
    rollValuationZar: 4850000,
    proposedValuationZar: 3950000,
    selectedComparables: [],
  });
  assert.equal(res.status, 200);
  const json: any = await res.json();
  assert.equal(json.summary.previousRollValuationZar, null);
  assert.equal(json.summary.percentageChange, null);
  assert.equal(json.summary.comparablesCount, 0);

  const pdfText = extractPdfText(json.pdfBase64);
  assert.ok(pdfText.includes('Not provided'), 'PDF must display Not provided when GV2022 is omitted');
  assert.ok(!pdfText.includes('+41.2% SPIKE'), 'PDF must never contain hardcoded +41.2% SPIKE');
  assert.ok(!pdfText.includes(Math.round(4850000 * 0.71).toLocaleString()), 'PDF must never render rollValuationZar * 0.71');
  for (const banned of [
    'Nearby Road',
    'Park Crescent',
    'Avenue de Mist',
    'Victoria Way',
    '8501015024088',
    'rates-appeals@capewise.co.za',
    '+27 (0)21 400 1111',
    'Registered Property Owner',
  ]) {
    assert.ok(!pdfText.includes(banned), `PDF must not contain fabricated/placeholder string: ${banned}`);
  }
  assert.ok(pdfText.includes('Comparable sales evidence not attached.'), 'PDF must print empty-schedule notice');
  assert.ok(
    pdfText.includes('No comparable sales schedule is attached'),
    'Section 50 declaration must accurately reflect that no comparable sales schedule is attached'
  );
});

test('generate-packet computes real GV2022->GV2025 percentage variance and renders user-supplied comparables', async () => {
  const res = await post({
    erfNumber: '1042',
    suburb: 'Claremont',
    streetAddress: '14 Main Road, Claremont',
    previousValuationZar: 3000000,
    rollValuationZar: 3750000,
    proposedValuationZar: 3300000,
    objector: {
      fullName: 'Thabo Mokoena',
      idOrRegistrationNumber: '8205145123081',
      role: 'OWNER',
      contactPhone: '+27 82 555 0192',
      emailAddress: 'thabo@example.co.za',
      postalAddress: '14 Main Road, Claremont',
    },
    selectedComparables: [
      {
        id: 'verified-1',
        erfNumber: '1048',
        address: '22 Oak Avenue, Claremont',
        suburb: 'Claremont',
        saleDate: '2025-02-15',
        salePriceZar: 3250000,
        extentM2: 650,
        ratePerM2Zar: 5000,
        distanceMeters: 180,
        varianceFromSubjectPercent: -13.3,
        evidenceSource: 'Deeds Transfer T9921/2025',
        selected: true,
      },
    ],
  });
  assert.equal(res.status, 200);
  const json: any = await res.json();
  assert.equal(json.summary.previousRollValuationZar, 3000000);
  assert.equal(json.summary.percentageChange, 25);
  assert.equal(json.summary.comparablesCount, 1);

  const pdfText = extractPdfText(json.pdfBase64);
  assert.ok(pdfText.includes('3,000,000') || pdfText.includes('3 000 000'), 'PDF must render supplied GV2022 value');
  assert.ok(pdfText.includes('+25% vs GV2022'), 'PDF must render real percentage variance');
  assert.ok(pdfText.includes('Erf 1048'), 'PDF must render user-supplied comparable erf');
  assert.ok(pdfText.includes('22 Oak Avenue'), 'PDF must render user-supplied comparable address');
  assert.ok(!pdfText.includes('No comparable sales schedule is attached'), 'Declaration should reflect attached comparables');
});

test('generate-packet rejects malformed selectedComparables with 400 INVALID_COMPARABLES', async () => {
  const malformedCases = [
    { label: 'non-array', selectedComparables: 'not-an-array' },
    { label: 'missing salePriceZar', selectedComparables: [{ erfNumber: '1048', saleDate: '2025-02-15', extentM2: 500 }] },
    { label: 'invalid saleDate', selectedComparables: [{ erfNumber: '1048', saleDate: 'invalid-date', salePriceZar: 2000000, extentM2: 500 }] },
    { label: 'zero extent', selectedComparables: [{ erfNumber: '1048', saleDate: '2025-02-15', salePriceZar: 2000000, extentM2: 0 }] },
  ];

  for (const tc of malformedCases) {
    const res = await post({
      erfNumber: '1042',
      suburb: 'Claremont',
      rollValuationZar: 3500000,
      proposedValuationZar: 3000000,
      selectedComparables: tc.selectedComparables,
    });
    assert.equal(res.status, 400, `${tc.label}: expected 400`);
    const body: any = await res.json();
    assert.equal(body.code, 'INVALID_COMPARABLES', `${tc.label}: expected INVALID_COMPARABLES`);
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
