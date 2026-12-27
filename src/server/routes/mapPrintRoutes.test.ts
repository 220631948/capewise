/**
 * ============================================================
 * FILE: src/server/routes/mapPrintRoutes.test.ts
 * PURPOSE:
 *   Comprehensive route and integration test suite for POST /api/map/print-sheet.
 *   Verifies authentication, cross-tenant spoofing rejection, Null Island and
 *   EPSG:4326 bounds guards, A4/A3 portrait/landscape PDF composition, multi-page
 *   planning dossier output, Enterprise white-label branding enforcement,
 *   ReportSealStore + verification ledger persistence, and partial layer failure
 *   recovery.
 *
 * RESPONSIBILITIES:
 *   - Assert 401 on unauthenticated requests
 *   - Assert 403 on cross-tenant body/header spoofing
 *   - Assert 400 on Null Island [0, 0] and out-of-bounds EPSG:4326 coordinates
 *   - Assert real A4/A3 PDF bytes with exact page dimensions and branding
 *   - Assert statutory seal persistence and short code headers
 *   - Assert multi-page PlanningPage dossier + cartographic sheet output
 *   - Assert 502 structured partial-failure error and allowPartialRender fallback
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, express, node:http, pdf-lib
 *   - ./mapPrintRoutes.ts, ../text/sanitizeAgentText.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial creation for server-side cartographic print pipeline.
 * ============================================================
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Server } from 'node:http';
import { PDFDocument } from 'pdf-lib';
import { createMapPrintSheetHandler } from './mapPrintRoutes.ts';
import { sanitizeAgentText } from '../text/sanitizeAgentText.ts';

const realFetch = globalThis.fetch;

const CAPE_TOWN_BOUNDS: [number, number, number, number] = [18.41, -33.94, 18.44, -33.91];

function createStubDb(options?: {
  enterpriseTenants?: Set<string>;
  brandingByTenant?: Record<string, { agencyName: string; primaryColorHex?: string }>;
}) {
  const savedSeals = new Map<string, Record<string, unknown>>();
  const enterpriseTenants = options?.enterpriseTenants ?? new Set<string>();
  const brandingByTenant = options?.brandingByTenant ?? {};

  const db = {
    collection: (name: string) => ({
      doc: (id: string) => ({
        set: async (data: Record<string, unknown>) => {
          if (name === 'report_seals') {
            savedSeals.set(id, data);
          }
        },
        collection: (sub: string) => ({
          doc: (subId: string) => ({
            get: async () => {
              if (name === 'tenants' && sub === 'settings' && subId === 'branding' && brandingByTenant[id]) {
                return {
                  exists: true,
                  data: () => ({
                    tenantId: id,
                    agencyName: brandingByTenant[id].agencyName,
                    primaryColorHex: brandingByTenant[id].primaryColorHex || '#0d9488',
                    whiteLabeling: true,
                    updatedAt: '2026-12-26T00:00:00Z',
                  }),
                };
              }
              return { exists: false, data: () => undefined };
            },
          }),
        }),
        get: async () => {
          if (name === 'subscriptions' && enterpriseTenants.has(id)) {
            return {
              exists: true,
              data: () => ({ tenantId: id, planId: 'enterprise', status: 'active' }),
            };
          }
          if (name === 'tenants' && enterpriseTenants.has(id)) {
            return {
              exists: true,
              data: () => ({ id, tier: 'enterprise' }),
            };
          }
          return { exists: false, data: () => undefined };
        },
      }),
      where: () => ({ limit: () => ({ get: async () => ({ empty: true, docs: [] }) }) }),
    }),
  };

  return { db, savedSeals };
}

let server: Server | undefined;
let baseUrl = '';
const ledger = new Map<string, Record<string, unknown>>();
const { db: stubDb, savedSeals } = createStubDb({
  enterpriseTenants: new Set(['tenant-enterprise']),
  brandingByTenant: {
    'tenant-enterprise': {
      agencyName: 'Table Bay Urban Planners',
      primaryColorHex: '#0d9488',
    },
    'tenant-standard': {
      agencyName: 'Should Not White Label',
      primaryColorHex: '#0d9488',
    },
  },
});

let shouldFailUpstreamLayer = false;

before(async () => {
  const app = express();
  app.use(express.json({ limit: '128kb' }));

  app.post(
    '/api/map/print-sheet',
    createMapPrintSheetHandler({
      getDb: () => stubDb,
      sanitizeAgentText,
      resolvePlanningTenant: async (req) => {
        const auth = String(req.headers.authorization || '');
        if (!auth.startsWith('Bearer ')) {
          const e: Error & { status?: number; code?: string } = new Error('Missing bearer token');
          e.status = 401;
          e.code = 'UNAUTHENTICATED';
          throw e;
        }
        const token = auth.slice(7).trim();
        if (token === 'enterprise-token') {
          return { tenantId: 'tenant-enterprise', userRole: 'tenant_admin', userId: 'uid-ent-1' };
        }
        if (token === 'standard-token') {
          return { tenantId: 'tenant-standard', userRole: 'standard_user', userId: 'uid-std-1' };
        }
        const e: Error & { status?: number; code?: string } = new Error('Invalid token');
        e.status = 401;
        e.code = 'UNAUTHENTICATED';
        throw e;
      },
      verificationLedger: ledger,
      resolveTileLayers: (ids) =>
        ids.includes('slow_municipal_layer')
          ? [
              {
                layerId: 'slow_municipal_layer',
                layerName: 'Municipal Zoning Tiles',
                tileUrlTemplate: 'https://tiles.example.test/{z}/{x}/{y}.png',
              },
            ]
          : [],
      tileFetcher: async () => {
        if (shouldFailUpstreamLayer) {
          return { ok: false, status: 504 };
        }
        return { ok: false, status: 404 };
      },
    }),
  );

  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(() => {
  server?.close();
});

async function postPrint(
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  return realFetch(`${baseUrl}/api/map/print-sheet`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

test('rejects unauthenticated requests with 401', async () => {
  const res = await postPrint({ bounds: CAPE_TOWN_BOUNDS });
  assert.equal(res.status, 401);
  const json = (await res.json()) as { success: boolean; code: string };
  assert.equal(json.success, false);
  assert.equal(json.code, 'UNAUTHENTICATED');
});

test('rejects cross-tenant spoofing in body or header with 403', async () => {
  const bodySpoof = await postPrint(
    { bounds: CAPE_TOWN_BOUNDS, tenantId: 'tenant-enterprise' },
    { Authorization: 'Bearer standard-token' },
  );
  assert.equal(bodySpoof.status, 403);
  const bodyJson = (await bodySpoof.json()) as { code: string };
  assert.equal(bodyJson.code, 'TENANT_MISMATCH');

  const headerSpoof = await postPrint(
    { bounds: CAPE_TOWN_BOUNDS },
    { Authorization: 'Bearer standard-token', 'x-tenant-id': 'tenant-enterprise' },
  );
  assert.equal(headerSpoof.status, 403);
  const headerJson = (await headerSpoof.json()) as { code: string };
  assert.equal(headerJson.code, 'TENANT_MISMATCH');
});

test('rejects Null Island [0, 0] and out-of-bounds EPSG:4326 coordinates with 400', async () => {
  const nullIslandBounds = await postPrint(
    { bounds: [-0.01, -0.01, 0.01, 0.01] },
    { Authorization: 'Bearer standard-token' },
  );
  assert.equal(nullIslandBounds.status, 400);
  const niJson = (await nullIslandBounds.json()) as { code: string };
  assert.equal(niJson.code, 'NULL_ISLAND');

  const nullIslandCenter = await postPrint(
    { bounds: CAPE_TOWN_BOUNDS, center: [0, 0] },
    { Authorization: 'Bearer standard-token' },
  );
  assert.equal(nullIslandCenter.status, 400);
  assert.equal(((await nullIslandCenter.json()) as { code: string }).code, 'NULL_ISLAND');

  const outOfBounds = await postPrint(
    { bounds: [18.4, -95, 18.5, -33.9] },
    { Authorization: 'Bearer standard-token' },
  );
  assert.equal(outOfBounds.status, 400);
  assert.equal(((await outOfBounds.json()) as { code: string }).code, 'INVALID_COORDINATES');

  const inverted = await postPrint(
    { bounds: [18.5, -33.9, 18.4, -33.95] },
    { Authorization: 'Bearer standard-token' },
  );
  assert.equal(inverted.status, 400);
  assert.equal(((await inverted.json()) as { code: string }).code, 'INVALID_COORDINATES');
});

test('generates attested A3 landscape binary PDF with Enterprise white-label branding and persists seal', async () => {
  const res = await postPrint(
    {
      bounds: CAPE_TOWN_BOUNDS,
      zoom: 15,
      bearing: 24,
      activeLayerIds: ['erf_boundaries', 'zoning_dms'],
      title: 'Claremont Municipal Planning Annexure',
      paperSize: 'A3',
      orientation: 'landscape',
      dpi: 300,
      attestation: true,
      responseFormat: 'binary',
    },
    { Authorization: 'Bearer enterprise-token', Accept: 'application/pdf' },
  );

  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');

  const sealCode = res.headers.get('x-capewise-seal-code');
  const sha256 = res.headers.get('x-capewise-sha256');
  const filename = res.headers.get('x-capewise-filename');

  assert.ok(sealCode && /^CW-[0-9A-F]{8}$/.test(sealCode), `expected CW- short code, got ${sealCode}`);
  assert.ok(sha256 && /^[0-9a-f]{64}$/.test(sha256), 'expected 64-char sha256 digest');
  assert.ok(filename && filename.includes('table_bay_urban_planners'), `expected white-label filename, got ${filename}`);

  const pdfBytes = new Uint8Array(await res.arrayBuffer());
  assert.ok(Buffer.from(pdfBytes).toString('latin1').startsWith('%PDF-'));

  const loaded = await PDFDocument.load(pdfBytes);
  assert.equal(loaded.getPageCount(), 1);
  const { width, height } = loaded.getPage(0).getSize();
  // A3 landscape: ~1190.55 x 841.89 pt
  assert.ok(Math.abs(width - 1190.55) < 1, `expected A3 landscape width ~1190.55, got ${width}`);
  assert.ok(Math.abs(height - 841.89) < 1, `expected A3 landscape height ~841.89, got ${height}`);

  // Verify persistence in ReportSealStore and shared verificationLedger
  assert.ok(savedSeals.has(sha256.toLowerCase()), 'seal must be persisted in ReportSealStore');
  const stored = savedSeals.get(sha256.toLowerCase())!;
  assert.equal(stored.shortCode, sealCode);
  assert.equal(stored.reportType, 'cartographic_print_sheet');
  assert.equal(stored.tenantId, 'tenant-enterprise');
  assert.ok(ledger.has(sha256.toLowerCase()), 'seal must be recorded in verificationLedger');
});

test('enforces canonical CapeWise branding for non-Enterprise tenants and returns Lo19 + WGS84 metadata in JSON mode', async () => {
  const res = await postPrint(
    {
      bounds: CAPE_TOWN_BOUNDS,
      zoom: 14,
      bearing: 0,
      activeLayerIds: ['erf_boundaries'],
      title: 'Standard Tenant Sheet',
      paperSize: 'A4',
      orientation: 'portrait',
      dpi: 150,
      attestation: false,
      responseFormat: 'base64',
    },
    { Authorization: 'Bearer standard-token' },
  );

  assert.equal(res.status, 200);
  const json = (await res.json()) as {
    success: boolean;
    branding: { isWhiteLabeled: boolean; displayName: string };
    coordinates: { lo19: string };
    seal: unknown;
    pdfBase64: string;
  };
  assert.equal(json.success, true);
  assert.equal(json.branding.isWhiteLabeled, false);
  assert.match(json.branding.displayName, /CapeWise/i);
  assert.match(json.coordinates.lo19, /\(Lo19\)$/);
  assert.equal(json.seal, null);

  const pdfBytes = Buffer.from(json.pdfBase64, 'base64');
  const loaded = await PDFDocument.load(pdfBytes);
  assert.equal(loaded.getPageCount(), 1);
  const { width, height } = loaded.getPage(0).getSize();
  assert.ok(Math.abs(width - 595.28) < 1);
  assert.ok(Math.abs(height - 841.89) < 1);
});

test('generates multi-page PDF when dossierSummary is supplied (PlanningPage workflow)', async () => {
  const res = await postPrint(
    {
      bounds: CAPE_TOWN_BOUNDS,
      zoom: 14,
      bearing: 0,
      activeLayerIds: ['erf_boundaries', 'zoning_dms'],
      title: 'Retreat Suburb Resilience Audit',
      paperSize: 'A4',
      orientation: 'portrait',
      dpi: 150,
      attestation: true,
      responseFormat: 'binary',
      dossierSummary: {
        title: 'Retreat Suburb Resilience Audit',
        geography: 'Retreat / Cafda Village',
        createdAt: '2026-12-26T10:00:00Z',
        executiveSummary: 'Advisory pre-screening of infill housing potential and transit access.',
        spatialFindings: [
          'Core parcels lie within 800m of public transport corridors.',
          'Stormwater detention recommended for low-lying erven.',
        ],
        evidenceCitations: [
          {
            sourceName: 'City of Cape Town Open Data Portal',
            custodian: 'City of Cape Town',
            date: '2026-01-15',
            license: 'CC-BY-4.0',
          },
        ],
      },
    },
    { Authorization: 'Bearer standard-token', Accept: 'application/pdf' },
  );

  assert.equal(res.status, 200);
  const pdfBytes = new Uint8Array(await res.arrayBuffer());
  const loaded = await PDFDocument.load(pdfBytes);
  assert.equal(loaded.getPageCount(), 2, 'dossier export must contain summary page + cartographic map sheet');
});

test('returns structured 502 partial-failure error naming unavailable layer, and succeeds with allowPartialRender', async () => {
  shouldFailUpstreamLayer = true;
  try {
    const failed = await postPrint(
      {
        bounds: CAPE_TOWN_BOUNDS,
        zoom: 14,
        bearing: 0,
        activeLayerIds: ['erf_boundaries', 'slow_municipal_layer'],
        title: 'Slow Layer Test',
        paperSize: 'A4',
        orientation: 'landscape',
      },
      { Authorization: 'Bearer standard-token' },
    );

    assert.equal(failed.status, 502);
    const failedJson = (await failed.json()) as {
      code: string;
      retryable: boolean;
      unavailableLayers: Array<{ layerName: string }>;
    };
    assert.equal(failedJson.code, 'PARTIAL_LAYER_FAILURE');
    assert.equal(failedJson.retryable, true);
    assert.ok(Array.isArray(failedJson.unavailableLayers) && failedJson.unavailableLayers.length === 1);
    assert.equal(failedJson.unavailableLayers[0].layerName, 'Municipal Zoning Tiles');

    const recovered = await postPrint(
      {
        bounds: CAPE_TOWN_BOUNDS,
        zoom: 14,
        bearing: 0,
        activeLayerIds: ['erf_boundaries', 'slow_municipal_layer'],
        title: 'Slow Layer Fallback Test',
        paperSize: 'A4',
        orientation: 'landscape',
        allowPartialRender: true,
        responseFormat: 'binary',
      },
      { Authorization: 'Bearer standard-token', Accept: 'application/pdf' },
    );

    assert.equal(recovered.status, 200);
    assert.equal(recovered.headers.get('x-capewise-unavailable-layers'), 'Municipal Zoning Tiles');
    const pdfBytes = new Uint8Array(await recovered.arrayBuffer());
    assert.ok(Buffer.from(pdfBytes).toString('latin1').startsWith('%PDF-'));
  } finally {
    shouldFailUpstreamLayer = false;
  }
});
