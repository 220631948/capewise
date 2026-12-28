/**
 * ============================================================
 * FILE: src/server/routes/planningDossierRoutes.test.ts
 * PURPOSE:
 *   Characterization tests for POST /api/planning/dossier/generate after its
 *   handler body moved into planningDossierRoutes.ts (slice S3). Pins the
 *   Null-Island rejection, the attested SHA-256 digest, the PDF payload and
 *   the shared in-memory verification ledger write.
 *
 * RESPONSIBILITIES:
 *   - Assert Null-Island coordinates return the original 400 contract
 *   - Assert a successful dossier returns a real PDF and a 64-hex digest
 *   - Assert the digest is written to the injected verification ledger
 *   - Assert statutory values come from coctFY2025()
 *
 * ARCHITECTURE ROLE:
 *   Golden-master safety net for modularization slice S3. Runs offline with
 *   stubbed getDb and tenant resolution; entitlement middleware remains in
 *   server.ts and is covered by scripts/route-auth-parity.test.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express + node:http (real server on an ephemeral port)
 *   - ./planningDossierRoutes.ts, ../text/sanitizeAgentText.ts,
 *     ../../services/SpatialComputationService.ts
 *
 * DATA FLOW:
 *   Input: JSON POST against the extracted handler.
 *   Output: status codes and JSON bodies asserted against the pre-move shape.
 *
 * CHANGE NOTES:
 *   - 2026-11-17: Created with the S3 extraction, following contextRoutes.test.ts.
 *   - The ledger is injected because the verify routes in server.ts share it.
 *
 * AI AGENT NOTES:
 *   - Never assert a hardcoded rate: call coctFY2025() in the expectation.
 *   - The canonical payload keys determine the digest; keep them stable.
 * ============================================================
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import express from 'express';
import type { Server } from 'node:http';
import {
  createPlanningDossierHandler,
  createPermitwiseDossierCompileHandler,
} from './planningDossierRoutes.ts';
import { sanitizeAgentText } from '../text/sanitizeAgentText.ts';
import { coctFY2025 } from '../../services/SpatialComputationService.ts';
import { computeArtifactDigest } from '../../services/reports/ReportSealEngine.ts';
import { verifyArtifactIntegrity } from '../../services/reports/ReportSealStore.ts';
import type { ReportSealRecord } from '../../services/reports/types.ts';

const realFetch = globalThis.fetch;
let server: Server | undefined;
let baseUrl = '';
const ledger = new Map<string, any>();

before(async () => {
  const app = express();
  app.use(express.json());
  app.post('/api/planning/dossier/generate', createPlanningDossierHandler({
    getDb: () => undefined,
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
    resolvePlanningTenant: async () => ({ tenantId: 'char-test-tenant' }),
    verificationLedger: ledger,
  }));
  app.post(
    '/api/permitwise/parcels/:sg26/dossier/compile',
    createPermitwiseDossierCompileHandler({
      planningError: (res, err) => {
        res.status(err?.status || 500).json({
          success: false,
          error: 'Failed to compile feasibility dossier.',
          code: err?.code || 'PLANNING_ERROR',
        });
      },
    })
  );
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no ephemeral port');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(() => server?.close());

async function post(body: unknown) {
  return realFetch(`${baseUrl}/api/planning/dossier/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('dossier generate rejects Null Island with the original error contract', async () => {
  const res = await post({ erfNumber: '1042', coordinates: [0, 0] });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), {
    success: false,
    error: 'Spatial operations cannot be anchored on Null Island [0,0]',
    code: 'NULL_ISLAND',
  });
});

test('dossier generate returns an attested PDF and records the ledger entry', async () => {
  const res = await post({ erfNumber: '1042', suburb: 'Retreat', zoningCode: 'SR1', valuationZar: 3500000 });
  assert.equal(res.status, 200);
  const json: any = await res.json();
  assert.equal(json.success, true);
  assert.match(json.dossierId, /^dossier-/);
  assert.match(json.sha256Digest, /^[0-9a-f]{64}$/);
  assert.match(json.filename, /^capewise_dossier_erf_1042_.*\.pdf$/);
  assert.equal(json.certificate.sha256Digest, json.sha256Digest);
  assert.equal(json.certificate.status, 'valid');
  assert.equal(json.certificate.payloadFingerprint, json.sha256Digest.slice(0, 16));
  const pdf = Buffer.from(json.pdfBase64, 'base64').toString('latin1');
  assert.ok(pdf.startsWith('%PDF-'), 'payload must be a real PDF');
  assert.ok(ledger.has(json.sha256Digest.toLowerCase()), 'digest must be recorded in shared ledger');
  const expected = coctFY2025(3500000, 'SR1');
  assert.equal(json.metadata.monthlyRatesZar, expected.monthlyPropertyRatesZar);
});

async function postCompile(sg26: string, body: unknown) {
  return realFetch(`${baseUrl}/api/permitwise/parcels/${encodeURIComponent(sg26)}/dossier/compile`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('permitwise dossier compile returns sealed TIER_1_FACTUAL payload', async () => {
  const res = await postCompile('C016000000000000102900000', {
    profile: 'TIER_1_FACTUAL',
    feature: {
      id: 'erf-1029-claremont',
      propertyId: 'C016000000000000102900000',
      erfNumber: '1029',
      suburb: 'Claremont',
      zoning: 'SR1',
      areaSqm: 850,
      lastValuation: 3_500_000,
      center: { lng: 18.465, lat: -33.985 },
    },
  });
  assert.equal(res.status, 200);
  const payload: any = await res.json();
  assert.equal(payload.dossierProfile, 'TIER_1_FACTUAL');
  assert.equal(payload.property.erfNumber, '1029');
  assert.equal(payload.property.sg26Code, 'C016000000000000102900000');
  assert.match(payload.legalAndProvenance.cryptographicSealSha256, /^[0-9a-f]{64}$/);
  assert.match(payload.legalAndProvenance.shortCode, /^CW-[0-9A-F]{8}$/);
  assert.equal(payload.statutoryEnvelope, undefined);
  assert.equal(payload.departures, undefined);
  assert.equal(payload.opportunityScoring, undefined);
  const expected = coctFY2025(3_500_000, 'SR1');
  assert.equal(payload.municipalRates.promulgatedModel.monthlyRatesZar, expected.monthlyPropertyRatesZar);
});

test('permitwise dossier compile returns sealed TIER_2_FEASIBILITY payload with envelope and scoring', async () => {
  const res = await postCompile('C016000000000000102900000', {
    profile: 'TIER_2_FEASIBILITY',
    opportunityScore: 84,
    departuresCount: 2,
    hardBlockers: ['Heritage Overlay'],
    feature: {
      id: 'erf-1029-claremont',
      propertyId: 'C016000000000000102900000',
      erfNumber: '1029',
      suburb: 'Claremont',
      zoning: 'SR1',
      areaSqm: 850,
      lastValuation: 4_200_000,
      center: { lng: 18.465, lat: -33.985 },
    },
  });
  assert.equal(res.status, 200);
  const payload: any = await res.json();
  assert.equal(payload.dossierProfile, 'TIER_2_FEASIBILITY');
  assert.match(payload.legalAndProvenance.cryptographicSealSha256, /^[0-9a-f]{64}$/);
  assert.match(payload.legalAndProvenance.shortCode, /^CW-[0-9A-F]{8}$/);
  assert.ok(payload.statutoryEnvelope && typeof payload.statutoryEnvelope.permissibleGfaM2 === 'number');
  assert.equal(payload.departures?.requiredDeparturesCount, 2);
  assert.equal(payload.departures?.hardBlockersDetected, true);
  assert.equal(payload.opportunityScoring?.score, 84);
  const expected = coctFY2025(4_200_000, 'SR1');
  assert.equal(payload.municipalRates.promulgatedModel.monthlyRatesZar, expected.monthlyPropertyRatesZar);
});

test('permitwise dossier compile enforces strict payload validation', async () => {
  // Missing feature
  const missingFeature = await postCompile('ERF-1029', { profile: 'TIER_1_FACTUAL' });
  assert.equal(missingFeature.status, 400);
  assert.equal((await missingFeature.json() as any).code, 'INVALID_FEATURE');

  // Invalid profile
  const badProfile = await postCompile('ERF-1029', {
    profile: 'TIER_99_UNKNOWN',
    feature: { erfNumber: '1029' },
  });
  assert.equal(badProfile.status, 400);
  assert.equal((await badProfile.json() as any).code, 'INVALID_PROFILE');

  // Null Island [0, 0]
  const nullIsland = await postCompile('ERF-1029', {
    profile: 'TIER_1_FACTUAL',
    feature: { erfNumber: '1029', center: { lng: 0, lat: 0 } },
  });
  assert.equal(nullIsland.status, 400);
  assert.equal((await nullIsland.json() as any).code, 'NULL_ISLAND');

  // Out-of-bounds opportunityScore
  const badScore = await postCompile('ERF-1029', {
    profile: 'TIER_2_FEASIBILITY',
    opportunityScore: 150,
    feature: { erfNumber: '1029' },
  });
  assert.equal(badScore.status, 400);
  assert.equal((await badScore.json() as any).code, 'INVALID_OPPORTUNITY_SCORE');

  // SG26 mismatch
  const mismatch = await postCompile('ERF-1029', {
    profile: 'TIER_1_FACTUAL',
    feature: { erfNumber: '1029', sg26Code: 'ERF-9999' },
  });
  assert.equal(mismatch.status, 400);
  assert.equal((await mismatch.json() as any).code, 'SG26_MISMATCH');
});

function extractPdfTextStreams(pdfBuffer: Buffer): string {
  const latin1 = pdfBuffer.toString('latin1');
  const chunks: string[] = [latin1];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(latin1)) !== null) {
    const rawStream = Buffer.from(match[1], 'latin1');
    let text: string;
    try {
      text = zlib.inflateSync(rawStream).toString('latin1');
    } catch {
      text = match[1];
    }
    chunks.push(text);
    chunks.push(
      text.replace(/<([0-9A-Fa-f]{4,})>/g, (_m, hex: string) =>
        Buffer.from(hex, 'hex').toString('latin1')
      )
    );
  }
  return chunks.join('\n');
}

test('dossier generate applies Enterprise white-label branding, saves pdfBinarySha256, and omits TENANT: tenantId', async () => {
  const savedSeals: ReportSealRecord[] = [];
  const brandedDb = {
    collection: (col: string) => ({
      doc: (id: string) => ({
        set: async (data: ReportSealRecord) => {
          if (col === 'report_seals') {
            savedSeals.push(data);
          }
        },
        get: async () => {
          if (col === 'tenants' && id === 'ent-tenant') {
            return {
              exists: true,
              data: () => ({
                id: 'ent-tenant',
                name: 'Knight Frank Cape Town',
                tier: 'enterprise',
                settings: {
                  themeAccent: 'emerald',
                  whiteLabeling: true,
                },
              }),
            };
          }
          if (col === 'subscriptions' && id === 'ent-tenant') {
            return {
              exists: true,
              data: () => ({ tenantId: 'ent-tenant', plan: 'enterprise', status: 'active' }),
            };
          }
          return { exists: false, data: () => undefined };
        },
        collection: (sub: string) => ({
          doc: (subId: string) => ({
            get: async () => {
              if (col === 'tenants' && id === 'ent-tenant' && sub === 'settings' && subId === 'branding') {
                return {
                  exists: true,
                  data: () => ({
                    agencyName: 'Knight Frank Cape Town',
                    primaryColorHex: '#047857',
                    logoUrl: 'http://127.0.0.1:1/unreachable-logo.png',
                    customDisclaimer: 'Advisory prepared exclusively for institutional investment committee.',
                    whiteLabeling: true,
                  }),
                };
              }
              return { exists: false, data: () => undefined };
            },
          }),
        }),
      }),
    }),
  };

  const brandedApp = express();
  brandedApp.use(express.json());
  brandedApp.post('/api/planning/dossier/generate', createPlanningDossierHandler({
    getDb: () => brandedDb,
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
    resolvePlanningTenant: async () => ({ tenantId: 'ent-tenant' }),
    verificationLedger: new Map<string, any>(),
  }));

  const srv = await new Promise<Server>((resolve) => {
    const s = brandedApp.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('no ephemeral port');

  try {
    const res = await realFetch(`http://127.0.0.1:${addr.port}/api/planning/dossier/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ erfNumber: '2048', suburb: 'Camps Bay', zoningCode: 'SR1', valuationZar: 8500000 }),
    });
    assert.equal(res.status, 200);
    const json: any = await res.json();
    assert.equal(json.success, true);
    assert.match(json.filename, /^knight_frank_cape_town_dossier_erf_2048_.*\.pdf$/);
    assert.match(json.sha256Digest, /^[0-9a-f]{64}$/);
    const pdfBuf = Buffer.from(json.pdfBase64, 'base64');
    const pdf = pdfBuf.toString('latin1');
    assert.ok(pdf.startsWith('%PDF-'), 'branded PDF must still generate when logo URL is unreachable');

    // Verify pdfBinarySha256 was persisted and matches exact PDF bytes
    assert.equal(savedSeals.length, 1, 'report seal must be persisted to Firestore');
    const expectedBinarySha = computeArtifactDigest(pdfBuf);
    assert.equal(savedSeals[0].pdfBinarySha256, expectedBinarySha);
    assert.equal(verifyArtifactIntegrity(savedSeals[0], pdfBuf).status, 'verified');

    // Verify white-labeled PDF omits internal tenantId and stamps agency display name
    const pdfStreams = extractPdfTextStreams(pdfBuf);
    assert.equal(pdfStreams.includes('TENANT: ent-tenant'), false, 'white-labeled PDF must omit TENANT: tenantId');
    assert.equal(pdfStreams.includes('ent-tenant'), false, 'white-labeled PDF must not leak internal tenantId');
    assert.ok(pdfStreams.includes('ISSUER: Knight Frank Cape Town'), 'white-labeled PDF must display agency name');
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('dossier generate returns HTTP 503 when Firestore seal persistence fails', async () => {
  const failingDb = {
    collection: (col: string) => ({
      doc: (_id: string) => ({
        set: async () => {
          if (col === 'report_seals') {
            throw new Error('FIRESTORE_WRITE_FAILED');
          }
        },
        get: async () => ({ exists: false, data: () => undefined }),
        collection: () => ({
          doc: () => ({ get: async () => ({ exists: false, data: () => undefined }) }),
        }),
      }),
    }),
  };

  const failingApp = express();
  failingApp.use(express.json());
  failingApp.post('/api/planning/dossier/generate', createPlanningDossierHandler({
    getDb: () => failingDb,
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
    resolvePlanningTenant: async () => ({ tenantId: 'fail-tenant' }),
    verificationLedger: new Map<string, unknown>(),
  }));

  const srv = await new Promise<Server>((resolve) => {
    const s = failingApp.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('no ephemeral port');

  try {
    const res = await realFetch(`http://127.0.0.1:${addr.port}/api/planning/dossier/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ erfNumber: '3001', suburb: 'Claremont', zoningCode: 'SR1', valuationZar: 4000000 }),
    });
    assert.equal(res.status, 503);
    const json = (await res.json()) as { success?: boolean; code?: string };
    assert.equal(json.success, false);
    assert.equal(json.code, 'SEAL_PERSISTENCE_FAILED');
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});
