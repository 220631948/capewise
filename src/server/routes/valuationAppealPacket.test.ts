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
import {
  createValuationAppealPacketHandler,
  buildValuationAppealPacketPdf,
} from './valuationAppealPacket.ts';
import { sanitizeAgentText } from '../text/sanitizeAgentText.ts';
import { coctFY2025 } from '../../services/SpatialComputationService.ts';
import { computeCanonicalPayloadDigest } from '../../services/reports/ReportSealEngine.ts';
import { resolvePdfBranding } from '../../services/branding/pdfBrandingAdapter.ts';

const VALID_MARKET_EVIDENCE = {
  previousValuationZar: 3400000,
  selectedComparables: [
    {
      erfNumber: '1088',
      address: '14 Main Road, Retreat',
      saleDate: '2025-02-18',
      extentM2: 720,
      salePriceZar: 3850000,
      ratePerM2Zar: 5347,
      sourceReference: 'Deeds Office T18492/2025',
    },
  ],
};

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

test('generate-packet returns a valid PDF and unchanged success shape with provenance', async () => {
  await start();
  const res = await post({
    erfNumber: '1042',
    suburb: 'Retreat',
    ...VALID_MARKET_EVIDENCE,
  });
  assert.equal(res.status, 200);
  const json: any = await res.json();
  assert.equal(json.success, true);
  assert.match(json.packetId, /^mpra-obj-/);
  assert.match(json.objectionNumber, /^COCT-OB-2025-1042-/);
  assert.equal(json.formType, 'FORM_A_RESIDENTIAL');
  assert.equal(json.summary.erfNumber, '1042');
  assert.ok(json.seal.hash && json.seal.shortCode);
  assert.equal(json.summary.previousRollValuationZar, 3400000);
  assert.equal(json.provenance?.comparablesProvenance, 'user_supplied_verified');
  assert.deepEqual(json.provenance?.comparableSourceReferences, ['Deeds Office T18492/2025']);
  assert.equal(json.summary.comparablesCount, 1);

  const pdf = Buffer.from(json.pdfBase64, 'base64').toString('latin1');
  assert.ok(pdf.startsWith('%PDF-'), 'payload must be a real PDF');
  assert.ok(pdf.length > 2000, 'PDF must not be empty');
});

test('generate-packet delegates statutory rates to coctFY2025', async () => {
  const current = coctFY2025(4850000, 'Single Residential 1');
  const proposed = coctFY2025(3950000, 'Single Residential 1');
  const expectedSavings = Math.max(0, current.monthlyPropertyRatesZar - proposed.monthlyPropertyRatesZar);
  const res = await post({
    erfNumber: '1042',
    rollValuationZar: 4850000,
    proposedValuationZar: 3950000,
    ...VALID_MARKET_EVIDENCE,
  });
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
      body: JSON.stringify({ erfNumber: '1042', suburb: 'Retreat', ...VALID_MARKET_EVIDENCE }),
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
      body: JSON.stringify({ erfNumber: '7711', suburb: 'Claremont', ...VALID_MARKET_EVIDENCE }),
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

test('generate-packet fails closed (400) when OVERSTATED_MARKET_VALUE lacks verified comparables, sourceReference, or GV2022 baseline with zero quota/seal side effects', async () => {
  const store: Record<string, Record<string, any>> = {
    report_seals: {},
    subscriptions: {
      'tenant-gate': { tenantId: 'tenant-gate', status: 'active', exportsUsed: 0, exportQuota: 10 },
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
          uid: 'user-gate',
          tenantId: 'tenant-gate',
          role: 'standard_user',
          isSuperAdmin: false,
        },
      },
      db: mockDb,
    })
  );

  try {
    // 1. Missing comparables for OVERSTATED_MARKET_VALUE
    const emptyCompsRes = await realFetch(`${started.baseUrl}/api/valuation/appeal/generate-packet`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        erfNumber: '1042',
        suburb: 'Retreat',
        previousValuationZar: 3400000,
        selectedGrounds: ['OVERSTATED_MARKET_VALUE'],
        selectedComparables: [],
      }),
    });
    assert.equal(emptyCompsRes.status, 400);
    const emptyCompsJson: any = await emptyCompsRes.json();
    assert.equal(emptyCompsJson.code, 'VERIFIED_COMPARABLES_REQUIRED');

    // 2. Comparable missing or placeholder sourceReference
    const badSourceRes = await realFetch(`${started.baseUrl}/api/valuation/appeal/generate-packet`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        erfNumber: '1042',
        suburb: 'Retreat',
        previousValuationZar: 3400000,
        selectedGrounds: ['OVERSTATED_MARKET_VALUE'],
        selectedComparables: [
          {
            erfNumber: '1088',
            address: '14 Main Road, Retreat',
            saleDate: '2025-02-18',
            extentM2: 720,
            salePriceZar: 3850000,
            sourceReference: 'N/A',
          },
        ],
      }),
    });
    assert.equal(badSourceRes.status, 400);
    const badSourceJson: any = await badSourceRes.json();
    assert.equal(badSourceJson.code, 'INVALID_COMPARABLE_EVIDENCE');

    // 3. Missing GV2022 baseline for OVERSTATED_MARKET_VALUE
    const missingBaselineRes = await realFetch(`${started.baseUrl}/api/valuation/appeal/generate-packet`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        erfNumber: '1042',
        suburb: 'Retreat',
        selectedGrounds: ['OVERSTATED_MARKET_VALUE'],
        selectedComparables: VALID_MARKET_EVIDENCE.selectedComparables,
      }),
    });
    assert.equal(missingBaselineRes.status, 400);
    const missingBaselineJson: any = await missingBaselineRes.json();
    assert.equal(missingBaselineJson.code, 'GV2022_BASELINE_REQUIRED');

    // Zero quota consumption and zero seals saved across all 3 rejected requests
    assert.equal(store.subscriptions['tenant-gate'].exportsUsed, 0);
    assert.equal(Object.keys(store.report_seals).length, 0);
  } finally {
    await new Promise<void>((resolve) => started.server.close(() => resolve()));
  }
});

test('generate-packet permits non-market grounds without comparables and adapts Section 7 & Section 8 oath text', async () => {
  const res = await post({
    erfNumber: '2099',
    suburb: 'Claremont',
    selectedGrounds: ['INCORRECT_CATEGORY'],
    selectedComparables: [],
  });
  assert.equal(res.status, 200);
  const json: any = await res.json();
  assert.equal(json.success, true);
  assert.equal(json.summary.previousRollValuationZar, null);
  assert.equal(json.provenance?.comparablesProvenance, 'not_applicable_non_market_grounds');
  assert.equal(json.summary.comparablesCount, 0);

  // Verify Section 7 and Section 8 PDF draw text directly for non-market vs market packets
  const defaultBranding = resolvePdfBranding({});
  const { drawRecords: nonMarketRecords } = await buildValuationAppealPacketPdf({
    isCommercial: false,
    erfNumber: '2099',
    suburb: 'Claremont',
    streetAddress: '10 Main Road, Claremont',
    allotmentArea: 'Cape Town',
    sg21Code: 'C0160000000000002099',
    fullName: 'Thabo Mokoena',
    idOrReg: '8205145123081',
    role: 'OWNER',
    contactPhone: '+27 82 555 0192',
    emailAddress: 'thabo@propertytrust.co.za',
    postalAddress: '10 Main Road, Claremont',
    coordLng: 18.465,
    coordLat: -33.98,
    rollValuationZar: 4850000,
    previousValuationZar: null,
    suburbMedianPercentageChange: null,
    suburbBenchmarkSource: null,
    proposedValuationZar: 3950000,
    valuationReduction: 900000,
    currentRatesMonthly: 2389,
    proposedRatesMonthly: 1916,
    monthlySavings: 473,
    fiveYearSavings: 28380,
    rateFactorLabel: 'Residential (0.0063)',
    objectionNumber: 'COCT-OB-2025-2099-001',
    timestamp: '2026-12-29T10:00:00Z',
    selectedGrounds: ['INCORRECT_CATEGORY'],
    motivationNarrative: 'Property is residential, not commercial.',
    compRows: [],
    resolvedBranding: defaultBranding,
  });

  const nonMarketText = nonMarketRecords.map((r) => r.text).join(' ');
  assert.ok(
    nonMarketText.includes('No comparable market sales schedule is attached'),
    'Section 7 must state that no comparable sales schedule is attached for non-market grounds'
  );
  assert.ok(
    nonMarketText.includes('No comparable market sales evidence is relied upon in this submission.'),
    'Section 8 oath must explicitly disclaim market sales reliance for non-market grounds'
  );
  assert.ok(
    !nonMarketText.includes('user-supplied comparable sales evidence schedule'),
    'Section 8 oath must omit market-sales claims for non-market grounds'
  );

  const { drawRecords: marketRecords } = await buildValuationAppealPacketPdf({
    isCommercial: false,
    erfNumber: '1042',
    suburb: 'Retreat',
    streetAddress: '14 Main Road, Retreat',
    allotmentArea: 'Cape Town',
    sg21Code: 'C0160000000000001042',
    fullName: 'Thabo Mokoena',
    idOrReg: '8205145123081',
    role: 'OWNER',
    contactPhone: '+27 82 555 0192',
    emailAddress: 'thabo@propertytrust.co.za',
    postalAddress: '14 Main Road, Retreat',
    coordLng: 18.465,
    coordLat: -33.98,
    rollValuationZar: 4850000,
    previousValuationZar: 3400000,
    suburbMedianPercentageChange: 18.4,
    suburbBenchmarkSource: 'CCT Open Data Portal — municipal valuation roll GV2025',
    proposedValuationZar: 3950000,
    valuationReduction: 900000,
    currentRatesMonthly: 2389,
    proposedRatesMonthly: 1916,
    monthlySavings: 473,
    fiveYearSavings: 28380,
    rateFactorLabel: 'Residential (0.0063)',
    objectionNumber: 'COCT-OB-2025-1042-001',
    timestamp: '2026-12-29T10:00:00Z',
    selectedGrounds: ['OVERSTATED_MARKET_VALUE'],
    motivationNarrative: 'Overvalued relative to verified street transfers.',
    compRows: VALID_MARKET_EVIDENCE.selectedComparables,
    resolvedBranding: defaultBranding,
  });

  const marketText = marketRecords.map((r) => r.text).join(' ');
  assert.ok(marketText.includes('DEED / SOURCE REF'), 'Section 7 table must include DEED / SOURCE REF column');
  assert.ok(marketText.includes('Deeds Office T18492/2025'), 'Section 7 table must render comparable sourceReference');
  assert.ok(
    marketText.includes('user-supplied comparable sales evidence schedule'),
    'Section 8 oath must reflect user-supplied verified comparable sales'
  );
});
