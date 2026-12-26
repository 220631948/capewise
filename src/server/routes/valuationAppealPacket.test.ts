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
import zlib from 'node:zlib';
import express from 'express';
import type { Server } from 'node:http';
import { createValuationAppealPacketHandler } from './valuationAppealPacket.ts';
import { sanitizeAgentText } from '../text/sanitizeAgentText.ts';
import { coctFY2025 } from '../../services/SpatialComputationService.ts';
import { computeCanonicalPayloadDigest } from '../../services/reports/ReportSealEngine.ts';

function extractPdfText(pdfBase64: string): string {
  const buf = Buffer.from(pdfBase64, 'base64');
  const latin1 = buf.toString('latin1');
  const chunks: string[] = [latin1];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(latin1)) !== null) {
    const rawStream = Buffer.from(match[1], 'latin1');
    try {
      const inflated = zlib.inflateSync(rawStream).toString('latin1');
      chunks.push(inflated);
      // pdf-lib encodes StandardFonts drawText strings as hex literals <48656c6c6f> Tj
      const hexRegex = /<([0-9a-fA-F]{2,})>/g;
      let hexMatch: RegExpExecArray | null;
      const decodedHex: string[] = [];
      while ((hexMatch = hexRegex.exec(inflated)) !== null) {
        if (hexMatch[1].length % 2 === 0) {
          decodedHex.push(Buffer.from(hexMatch[1], 'hex').toString('latin1'));
        }
      }
      if (decodedHex.length > 0) {
        chunks.push(decodedHex.join(' '));
      }
    } catch {
      // non-deflated stream
    }
  }
  return chunks.join('\n');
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
  const res = await post({
    erfNumber: '1042',
    suburb: 'Retreat',
    rollValuationZar: 4850000,
    proposedValuationZar: 3950000,
  });
  assert.equal(res.status, 200);
  const json: any = await res.json();
  assert.equal(json.success, true);
  assert.match(json.packetId, /^mpra-obj-/);
  assert.match(json.objectionNumber, /^COCT-OB-2025-1042-/);
  assert.equal(json.formType, 'FORM_A_RESIDENTIAL');
  assert.equal(json.summary.erfNumber, '1042');
  assert.ok(json.seal.hash && json.seal.shortCode);
  assert.match(json.seal.evidenceProvenanceHash, /^[0-9a-f]{64}$/);

  const pdf = Buffer.from(json.pdfBase64, 'base64').toString('latin1');
  assert.ok(pdf.startsWith('%PDF-'), 'payload must be a real PDF');
  assert.ok(pdf.length > 2000, 'PDF must not be empty');
});

test('generate-packet rejects missing or non-positive roll/proposed valuations instead of using 4850000 fallback', async () => {
  const res = await post({ erfNumber: '1042', suburb: 'Retreat' });
  assert.equal(res.status, 400);
  const json: any = await res.json();
  assert.equal(json.code, 'INVALID_VALUATION');
});

test('generate-packet renders verified GV2022 actual variance or Not provided without synthetic +41.2% SPIKE', async () => {
  const withGv2022 = await post({
    erfNumber: '1042',
    suburb: 'Retreat',
    rollValuationZar: 4500000,
    previousRollValuationZar: 3600000,
    proposedValuationZar: 3900000,
  });
  assert.equal(withGv2022.status, 200);
  const withJson: any = await withGv2022.json();
  assert.equal(withJson.summary.previousRollValuationZar, 3600000);
  const withText = extractPdfText(withJson.pdfBase64);
  assert.ok(withText.includes('+25.0%'), 'must compute actual +25.0% variance from verified GV2022');
  assert.ok(!withText.includes('+41.2% SPIKE'), 'must never render hardcoded +41.2% SPIKE');
  assert.ok(
    withText.includes('No comparable sales schedule is attached to this submission.'),
    'Section 50 oath must state no comparable sales schedule is attached when 0 comparables are provided'
  );

  const withoutGv2022 = await post({
    erfNumber: '1042',
    suburb: 'Retreat',
    rollValuationZar: 4500000,
    proposedValuationZar: 3900000,
  });
  assert.equal(withoutGv2022.status, 200);
  const withoutJson: any = await withoutGv2022.json();
  assert.equal(withoutJson.summary.previousRollValuationZar, null);
  const withoutText = extractPdfText(withoutJson.pdfBase64);
  assert.ok(withoutText.includes('Not provided'), 'must render Not provided when GV2022 baseline is absent');
  assert.ok(!withoutText.includes('+41.2% SPIKE'), 'must never render hardcoded +41.2% SPIKE');
});

test('generate-packet rejects synthetic or unattributed comparable entries with 400 INVALID_COMPARABLE_EVIDENCE', async () => {
  const syntheticCases = [
    {
      label: 'synthetic comp-sale id',
      selectedComparables: [
        {
          id: 'comp-sale-1-1042',
          erfNumber: '1049',
          address: '12 Oak Street',
          suburb: 'Retreat',
          saleDate: '2025-02-14',
          salePriceZar: 3900000,
          extentM2: 650,
          transferReference: 'T12345/2025',
          sourceType: 'provider',
          providerName: 'Lightstone',
        },
      ],
    },
    {
      label: 'synthetic street name Nearby Road',
      selectedComparables: [
        {
          id: 'ls-comp-1',
          erfNumber: '1049',
          address: '12 Nearby Road',
          suburb: 'Retreat',
          saleDate: '2025-02-14',
          salePriceZar: 3900000,
          extentM2: 650,
          transferReference: 'T12345/2025',
          sourceType: 'provider',
          providerName: 'Lightstone',
        },
      ],
    },
    {
      label: 'missing sourceType',
      selectedComparables: [
        {
          id: 'comp-1',
          erfNumber: '1049',
          address: '12 Oak Street',
          suburb: 'Retreat',
          saleDate: '2025-02-14',
          salePriceZar: 3900000,
          extentM2: 650,
          transferReference: 'T12345/2025',
        },
      ],
    },
    {
      label: 'provider comparable missing transfer reference',
      selectedComparables: [
        {
          id: 'ls-comp-2',
          erfNumber: '1049',
          address: '12 Oak Street',
          suburb: 'Retreat',
          saleDate: '2025-02-14',
          salePriceZar: 3900000,
          extentM2: 650,
          sourceType: 'provider',
          providerName: 'Lightstone',
        },
      ],
    },
  ];

  for (const tc of syntheticCases) {
    const res = await post({
      erfNumber: '1042',
      suburb: 'Retreat',
      rollValuationZar: 4500000,
      proposedValuationZar: 3900000,
      selectedComparables: tc.selectedComparables,
    });
    assert.equal(res.status, 400, `${tc.label}: expected 400`);
    const json: any = await res.json();
    assert.equal(json.code, 'INVALID_COMPARABLE_EVIDENCE', `${tc.label}: expected INVALID_COMPARABLE_EVIDENCE`);
  }
});

test('generate-packet accepts verified provider & manual comparables, renders transfer refs, and binds provenance into seal hash', async () => {
  const baseBody = {
    erfNumber: '1042',
    suburb: 'Claremont',
    rollValuationZar: 4850000,
    previousRollValuationZar: 3600000,
    proposedValuationZar: 3950000,
  };

  const providerRes = await post({
    ...baseBody,
    selectedComparables: [
      {
        id: 'ls-101',
        erfNumber: '1049',
        address: '14 Protea Road',
        suburb: 'Claremont',
        saleDate: '2025-01-20',
        salePriceZar: 3850000,
        extentM2: 710,
        transferReference: 'T22190/2025',
        deedNumber: 'T22190/2025',
        sourceType: 'provider',
        providerName: 'Lightstone Property API',
        retrievedAt: '2025-07-05T10:00:00Z',
      },
    ],
  });
  assert.equal(providerRes.status, 200);
  const providerJson: any = await providerRes.json();
  assert.equal(providerJson.summary.comparablesCount, 1);
  const providerText = extractPdfText(providerJson.pdfBase64);
  assert.ok(providerText.includes('T22190/2025'), 'Section 7 must render transfer reference');
  assert.ok(
    providerText.includes('attached registered Deeds Office comparable sales records'),
    'Section 50 oath must reference registered Deeds Office records when all comparables are provider-verified'
  );

  const manualRes = await post({
    ...baseBody,
    selectedComparables: [
      {
        id: 'manual-1',
        erfNumber: '1055',
        address: '22 Bowwood Road',
        suburb: 'Claremont',
        saleDate: '2025-02-11',
        salePriceZar: 3920000,
        extentM2: 730,
        transferReference: 'T33410/2025',
        sourceType: 'manual_user_entry',
        providerName: 'User-entered declaration',
      },
    ],
  });
  assert.equal(manualRes.status, 200);
  const manualJson: any = await manualRes.json();
  const manualText = extractPdfText(manualJson.pdfBase64);
  assert.ok(manualText.includes('T33410/2025'), 'Section 7 must render manual transfer reference');
  assert.ok(
    manualText.includes('attached comparable sales schedule and declared transfer references'),
    'Section 50 oath must distinguish user-declared manual comparables'
  );
  assert.notEqual(
    providerJson.seal.evidenceProvenanceHash,
    manualJson.seal.evidenceProvenanceHash,
    'evidenceProvenanceHash must change when attached comparable evidence changes'
  );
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
      body: JSON.stringify({
        erfNumber: '1042',
        suburb: 'Retreat',
        rollValuationZar: 4850000,
        proposedValuationZar: 3950000,
      }),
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
      evidenceProvenanceHash: json.seal.evidenceProvenanceHash,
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
      evidenceProvenanceHash: json.seal.evidenceProvenanceHash,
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
      body: JSON.stringify({
        erfNumber: '7711',
        suburb: 'Claremont',
        rollValuationZar: 6_200_000,
        proposedValuationZar: 5_100_000,
      }),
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
