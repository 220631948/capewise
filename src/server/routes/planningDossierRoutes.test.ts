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
 *   - express, express-rate-limit, node:http (real server on an ephemeral port)
 *   - ./planningDossierRoutes.ts, ../text/sanitizeAgentText.ts,
 *     ../../services/SpatialComputationService.ts
 *
 * DATA FLOW:
 *   Input: JSON POST against the extracted handler.
 *   Output: status codes and JSON bodies asserted against the pre-move shape.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added liquor_siting_dossier regression tests covering concurrent
 *     quota exhaustion, server-side sensitiveScreening enforcement, fail-closed
 *     HTTP 503 on quota/seal persistence failures, prepaid credit consumption
 *     and failure reversal, and super-admin/token bypasses.
 *   - 2026-12-30: Added provincial farm unit tests covering Enterprise branding,
 *     non-Enterprise fallback, atomic quota exhaustion (HTTP 402), super-admin
 *     bypass (role and isSuperAdmin), and fail-closed Firestore errors (HTTP 503).
 *   - 2026-11-17: Created with the S3 extraction, following contextRoutes.test.ts.
 *   - The ledger is injected because the verify routes in server.ts share it.
 *   - 2026-12-30: Mounted express-rate-limit before requireAuth on the permitwise
 *     dossier compile test route to mirror server.ts and satisfy CodeQL.
 *
 * AI AGENT NOTES:
 *   - Never assert a hardcoded rate: call coctFY2025() in the expectation.
 *   - The canonical payload keys determine the digest; keep them stable.
 * ============================================================
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Server } from 'node:http';
import { PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import {
  createPlanningDossierHandler,
  createPermitwiseDossierCompileHandler,
  sanitizeProvincialFarmNdviInput,
  sanitizeProvincialFarmWildfireInput,
  type PlanningDossierDependencies,
} from './planningDossierRoutes.ts';
import type { LiquorSensitiveScreeningResult } from '../../services/permitwise/LiquorSensitiveSiteScreener.ts';
import { createRequireAuth } from '../authGuard.ts';
import {
  DossierVerificationLedger,
  resolveDossierVerificationRecord,
} from './dossierVerificationLedger.ts';
import { sanitizeAgentText } from '../text/sanitizeAgentText.ts';
import { coctFY2025 } from '../../services/SpatialComputationService.ts';
import {
  computeContrastRatio,
  hexToRgbRatio,
} from '../../services/branding/pdfBrandingAdapter.ts';

interface DrawnTextOp {
  text: string;
  x: number;
  y: number;
  color: { r: number; g: number; b: number };
}

async function extractPdfPageTextOps(pdfBytes: Uint8Array): Promise<DrawnTextOp[][]> {
  const doc = await PDFDocument.load(pdfBytes);
  const pagesOps: DrawnTextOp[][] = [];

  for (const page of doc.getPages()) {
    const contents = page.node.Contents();
    const streams: PDFRawStream[] = [];
    if (contents instanceof PDFRawStream) {
      streams.push(contents);
    } else if (contents instanceof PDFArray) {
      for (let i = 0; i < contents.size(); i++) {
        const item = doc.context.lookup(contents.get(i));
        if (item instanceof PDFRawStream) streams.push(item);
      }
    }

    let combined = '';
    for (const st of streams) {
      const filter = st.dict.lookup(PDFName.of('Filter'));
      const raw = st.contents;
      const buf = filter && String(filter).includes('FlateDecode') ? inflateSync(raw) : Buffer.from(raw);
      combined += buf.toString('latin1') + '\n';
    }

    const ops: DrawnTextOp[] = [];
    let currentColor = { r: 0, g: 0, b: 0 };
    let currentX = 0;
    let currentY = 0;
    for (const line of combined.split('\n')) {
      const rgMatch = /^\s*([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+rg\s*$/.exec(line);
      if (rgMatch) {
        currentColor = {
          r: Number(rgMatch[1]),
          g: Number(rgMatch[2]),
          b: Number(rgMatch[3]),
        };
        continue;
      }
      const tdMatch = /^\s*([0-9.-]+)\s+([0-9.-]+)\s+Td\s*$/.exec(line);
      if (tdMatch) {
        currentX += Number(tdMatch[1]);
        currentY += Number(tdMatch[2]);
        continue;
      }
      const tmMatch = /^\s*[0-9.-]+\s+[0-9.-]+\s+[0-9.-]+\s+[0-9.-]+\s+([0-9.-]+)\s+([0-9.-]+)\s+Tm\s*$/.exec(line);
      if (tmMatch) {
        currentX = Number(tmMatch[1]);
        currentY = Number(tmMatch[2]);
        continue;
      }
      if (line.trim() === 'BT') {
        currentX = 0;
        currentY = 0;
        continue;
      }
      const hexTj = /<([0-9A-Fa-f]+)>\s*Tj/.exec(line);
      if (hexTj) {
        const text = Buffer.from(hexTj[1], 'hex').toString('latin1');
        ops.push({ text, x: currentX, y: currentY, color: { ...currentColor } });
      }
    }
    pagesOps.push(ops);
  }

  return pagesOps;
}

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
  const testDossierLimiter = rateLimit({
    windowMs: 60_000,
    max: 1000,
    standardHeaders: false,
    legacyHeaders: false,
    validate: { trustProxy: false, forwardedHeader: false },
  });
  app.post(
    '/api/permitwise/parcels/:sg26/dossier/compile',
    testDossierLimiter,
    createPermitwiseDossierCompileHandler({
      planningError: (res, err) => {
        res.status(err?.status || 500).json({
          success: false,
          error: 'Failed to compile feasibility dossier.',
          code: err?.code || 'PLANNING_ERROR',
        });
      },
      verifyAuthToken: async (idToken) => {
        if (idToken === 'valid-workspace-session-credential') {
          return { uid: 'workspace-user-1', email: 'analyst@capewise.io' };
        }
        throw new Error('INVALID_SESSION');
      },
      verifyEntitlementToken: (token) => {
        if (token === 'entitled-tier1-match') {
          return {
            valid: true,
            sg26: 'C016000000000000102900000',
            profile: 'TIER_1_FACTUAL',
            buyerEmail: 'guest@buyer.co.za',
            sealId: 'seal-tier1-1029',
            expiresAt: Date.now() + 60_000,
          };
        }
        if (token === 'entitled-tier2-match') {
          return {
            valid: true,
            sg26: 'C016000000000000102900000',
            profile: 'TIER_2_FEASIBILITY',
            buyerEmail: 'guest@buyer.co.za',
            sealId: 'seal-tier2-1029',
            expiresAt: Date.now() + 60_000,
          };
        }
        if (token === 'entitled-wrong-parcel') {
          return {
            valid: true,
            sg26: 'C016000000000000999900000',
            profile: 'TIER_2_FEASIBILITY',
            buyerEmail: 'guest@buyer.co.za',
            expiresAt: Date.now() + 60_000,
          };
        }
        if (token === 'entitled-expired') {
          return { valid: false, reason: 'TOKEN_EXPIRED' };
        }
        return { valid: false, reason: 'MALFORMED' };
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
  const res = await post({
    erfNumber: '1042',
    suburb: 'Retreat',
    zoningCode: 'SR1',
    extentM2: 750,
    valuationZar: 3500000,
    coordinates: [18.4721, -34.0542],
  });
  assert.equal(res.status, 200);
  const json: any = await res.json();
  assert.equal(json.success, true);
  assert.match(json.dossierId, /^dossier-/);
  assert.match(json.sha256Digest, /^[0-9a-f]{64}$/);
  assert.match(json.filename, /^capewise_dossier_erf_1042_.*\.pdf$/);
  assert.equal(json.certificate.sha256Digest, json.sha256Digest);
  assert.equal(json.certificate.status, 'valid');
  assert.equal(json.certificate.hasUserOverrides, false);
  assert.deepEqual(json.certificate.overriddenFields, []);
  assert.equal(json.certificate.payloadFingerprint, json.sha256Digest.slice(0, 16));
  const pdf = Buffer.from(json.pdfBase64, 'base64').toString('latin1');
  assert.ok(pdf.startsWith('%PDF-'), 'payload must be a real PDF');
  assert.ok(ledger.has(json.sha256Digest.toLowerCase()), 'digest must be recorded in shared ledger');
  const expected = coctFY2025(3500000, 'SR1');
  assert.equal(json.metadata.monthlyRatesZar, expected.monthlyPropertyRatesZar);
});

async function postCompile(
  sg26: string,
  body: unknown,
  extraHeaders: Record<string, string> = {}
) {
  return realFetch(`${baseUrl}/api/permitwise/parcels/${encodeURIComponent(sg26)}/dossier/compile`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...extraHeaders },
    body: JSON.stringify(body),
  });
}

const AUTH_HEADER = { authorization: 'Bearer valid-workspace-session-credential' };

test('permitwise dossier compile returns sealed TIER_1_FACTUAL payload for authenticated session', async () => {
  const res = await postCompile(
    'C016000000000000102900000',
    {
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
    },
    AUTH_HEADER
  );
  assert.equal(res.status, 200);
  const payload: any = await res.json();
  assert.equal(payload.dossierProfile, 'TIER_1_FACTUAL');
  assert.equal(payload.previewOnly, undefined);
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

test('permitwise dossier compile returns sealed TIER_2_FEASIBILITY payload with envelope and scoring for authenticated session', async () => {
  const res = await postCompile(
    'C016000000000000102900000',
    {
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
    },
    AUTH_HEADER
  );
  assert.equal(res.status, 200);
  const payload: any = await res.json();
  assert.equal(payload.dossierProfile, 'TIER_2_FEASIBILITY');
  assert.equal(payload.previewOnly, undefined);
  assert.match(payload.legalAndProvenance.cryptographicSealSha256, /^[0-9a-f]{64}$/);
  assert.match(payload.legalAndProvenance.shortCode, /^CW-[0-9A-F]{8}$/);
  assert.ok(payload.statutoryEnvelope && typeof payload.statutoryEnvelope.permissibleGfaM2 === 'number');
  assert.equal(payload.departures?.requiredDeparturesCount, 2);
  assert.equal(payload.departures?.hardBlockersDetected, true);
  assert.equal(payload.opportunityScoring?.score, 84);
  const expected = coctFY2025(4_200_000, 'SR1');
  assert.equal(payload.municipalRates.promulgatedModel.monthlyRatesZar, expected.monthlyPropertyRatesZar);
});

test('permitwise dossier compile restricts unauthenticated requests without entitlement token to redacted previewOnly summary', async () => {
  const res = await postCompile('C016000000000000102900000', {
    profile: 'TIER_2_FEASIBILITY',
    opportunityScore: 88,
    departuresCount: 3,
    hardBlockers: ['Heritage Overlay'],
    strHospitality: { enabled: true, guestBedrooms: 4, payingGuests: 8 },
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
  assert.equal(payload.previewOnly, true);
  assert.equal(payload.dossierProfile, 'TIER_1_FACTUAL');
  assert.equal(payload.property.erfNumber, '1029');
  assert.equal(payload.property.registeredOwner, 'Redacted (Preview Only)');
  assert.equal(payload.statutoryEnvelope, undefined);
  assert.equal(payload.departures, undefined);
  assert.equal(payload.opportunityScoring, undefined);
  assert.equal(payload.environmentalHazards, undefined);
  assert.equal(payload.strHospitalityAppendix, undefined);
  assert.equal(payload.legalAndProvenance.cryptographicSealSha256, '');
  assert.equal(payload.legalAndProvenance.shortCode, 'PREVIEW-ONLY');
  assert.deepEqual(payload.zoning.consentUses, []);
  assert.deepEqual(payload.zoning.prohibitedUses, []);
});

test('permitwise dossier compile unlocks full payload with matching commercial entitlement token and fails closed on invalid tokens', async () => {
  const baseBody = {
    profile: 'TIER_2_FEASIBILITY',
    opportunityScore: 79,
    departuresCount: 1,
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
  };

  // Matching Tier 2 entitlement token unlocks full Tier 2 payload without Bearer auth
  const okTier2 = await postCompile('C016000000000000102900000', baseBody, {
    'x-capewise-entitlement-token': 'entitled-tier2-match',
  });
  assert.equal(okTier2.status, 200);
  const tier2Payload: any = await okTier2.json();
  assert.equal(tier2Payload.previewOnly, undefined);
  assert.equal(tier2Payload.dossierProfile, 'TIER_2_FEASIBILITY');
  assert.match(tier2Payload.legalAndProvenance.shortCode, /^CW-[0-9A-F]{8}$/);
  assert.ok(tier2Payload.statutoryEnvelope);

  // Tier 1 entitlement token requesting Tier 2 fails closed with 403
  const tierMismatch = await postCompile('C016000000000000102900000', baseBody, {
    'x-capewise-entitlement-token': 'entitled-tier1-match',
  });
  assert.equal(tierMismatch.status, 403);
  assert.equal(((await tierMismatch.json()) as any).code, 'ENTITLEMENT_PROFILE_MISMATCH');

  // Mismatched parcel fails closed with 403
  const parcelMismatch = await postCompile('C016000000000000102900000', baseBody, {
    'x-capewise-entitlement-token': 'entitled-wrong-parcel',
  });
  assert.equal(parcelMismatch.status, 403);
  assert.equal(((await parcelMismatch.json()) as any).code, 'ENTITLEMENT_PARCEL_MISMATCH');

  // Expired token fails closed with 403
  const expired = await postCompile('C016000000000000102900000', baseBody, {
    'x-capewise-entitlement-token': 'entitled-expired',
  });
  assert.equal(expired.status, 403);
  assert.equal(((await expired.json()) as any).code, 'TOKEN_EXPIRED');

  // Malformed token fails closed with 403
  const malformed = await postCompile('C016000000000000102900000', baseBody, {
    'x-capewise-entitlement-token': 'not-a-valid-token',
  });
  assert.equal(malformed.status, 403);
  assert.equal(((await malformed.json()) as any).code, 'MALFORMED');

  // Invalid Bearer token without entitlement fails closed with 401 so fetchWithAuthRetry can refresh
  const badBearer = await postCompile('C016000000000000102900000', baseBody, {
    authorization: 'Bearer stale-expired-credential',
  });
  assert.equal(badBearer.status, 401);
  assert.equal(((await badBearer.json()) as any).code, 'INVALID_AUTH_TOKEN');

  // Adversarial whitespace-padded Bearer header parses in linear time (no ReDoS)
  const t0 = performance.now();
  const paddedBearer = await postCompile('C016000000000000102900000', baseBody, {
    authorization: `Bearer${' '.repeat(4000)}stale-token`,
  });
  const elapsedMs = performance.now() - t0;
  assert.equal(paddedBearer.status, 401);
  assert.ok(elapsedMs < 2000, `Expected linear-time Bearer parsing, got ${elapsedMs.toFixed(1)}ms`);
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

test('dossier generate applies Enterprise white-label branding and falls back cleanly on unreachable logo URL', async () => {
  const brandedDb = {
    collection: (col: string) => ({
      doc: (id: string) => ({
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
      body: JSON.stringify({
        erfNumber: '2048',
        suburb: 'Camps Bay',
        zoningCode: 'SR1',
        extentM2: 880,
        valuationZar: 8500000,
        coordinates: [18.3775, -33.9508],
      }),
    });
    assert.equal(res.status, 200);
    const json: any = await res.json();
    assert.equal(json.success, true);
    assert.match(json.filename, /^knight_frank_cape_town_dossier_erf_2048_.*\.pdf$/);
    assert.match(json.sha256Digest, /^[0-9a-f]{64}$/);
    const pdf = Buffer.from(json.pdfBase64, 'base64').toString('latin1');
    assert.ok(pdf.startsWith('%PDF-'), 'branded PDF must still generate when logo URL is unreachable');
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('dossier generate sanitizes Unicode WinAnsi inputs like "Sea Point ≥ 400m²" without crashing', async () => {
  const res = await post({
    erfNumber: '4012',
    suburb: 'Sea Point ≥ 400m²',
    zoningCode: 'GR4',
    extentM2: 640,
    valuationZar: 6200000,
    coordinates: [18.3886, -33.9168],
  });
  assert.equal(res.status, 200);
  const json = (await res.json()) as { success: boolean; pdfBase64: string };
  assert.equal(json.success, true);
  const pdfBytes = new Uint8Array(Buffer.from(json.pdfBase64, 'base64'));
  const pagesOps = await extractPdfPageTextOps(pdfBytes);
  assert.ok(pagesOps.length >= 1);
  const allText = pagesOps.flat().map((o) => o.text).join('\n');
  assert.ok(allText.includes('Sea Point >= 400m'), 'Sanitized suburb text must appear in rendered PDF');
});

test('dossier generate meets WCAG 2.1 AA (>= 4.5:1) contrast for default and Enterprise light brand hexes (#fef08a, #f1f5f9) and wraps 196-char customDisclaimer cleanly', async () => {
  const longCustomDisclaimer =
    'INSTITUTIONAL NOTICE: This bespoke pre-feasibility advisory was prepared strictly for accredited Cape Town development committee members and must not be relied upon as a formal conveyancing title.';
  assert.equal(longCustomDisclaimer.length, 196);

  const cardBgRgb = { r: 0.96, g: 0.97, b: 0.98 };
  const cases: Array<{ label: string; brandHex: string | null; expectedBannerBg: { r: number; g: number; b: number } }> = [
    { label: 'default branding', brandHex: null, expectedBannerBg: hexToRgbRatio('#0284c7') },
    { label: 'Enterprise #fef08a', brandHex: '#fef08a', expectedBannerBg: hexToRgbRatio('#fef08a') },
    { label: 'Enterprise #f1f5f9', brandHex: '#f1f5f9', expectedBannerBg: hexToRgbRatio('#f1f5f9') },
  ];

  for (const tc of cases) {
    const brandedDb = tc.brandHex
      ? {
          collection: (col: string) => ({
            doc: (id: string) => ({
              get: async () => {
                if (col === 'tenants' && id === 'light-ent') {
                  return {
                    exists: true,
                    data: () => ({
                      id: 'light-ent',
                      name: 'Sunlit Advisory ≥ Co',
                      tier: 'enterprise',
                      settings: { whiteLabeling: true },
                    }),
                  };
                }
                if (col === 'subscriptions' && id === 'light-ent') {
                  return {
                    exists: true,
                    data: () => ({ tenantId: 'light-ent', plan: 'enterprise', status: 'active' }),
                  };
                }
                return { exists: false, data: () => undefined };
              },
              collection: (sub: string) => ({
                doc: (subId: string) => ({
                  get: async () => {
                    if (col === 'tenants' && id === 'light-ent' && sub === 'settings' && subId === 'branding') {
                      return {
                        exists: true,
                        data: () => ({
                          agencyName: 'Sunlit Advisory ≥ Co',
                          primaryColorHex: tc.brandHex,
                          customDisclaimer: longCustomDisclaimer,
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
        }
      : undefined;

    const app = express();
    app.use(express.json());
    app.post('/api/planning/dossier/generate', createPlanningDossierHandler({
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
      resolvePlanningTenant: async () => ({ tenantId: tc.brandHex ? 'light-ent' : 'default-tenant' }),
      verificationLedger: new Map<string, unknown>(),
    }));

    const srv = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = srv.address();
    if (!addr || typeof addr === 'string') throw new Error('no ephemeral port');

    try {
      const res = await realFetch(`http://127.0.0.1:${addr.port}/api/planning/dossier/generate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          erfNumber: '5100',
          suburb: 'Sea Point ≥ 400m²',
          zoningCode: 'GB1',
          extentM2: 920,
          valuationZar: 7500000,
          coordinates: [18.3891, -33.9174],
        }),
      });
      assert.equal(res.status, 200, `${tc.label} must return 200`);
      const json = (await res.json()) as { pdfBase64: string };
      const pdfBytes = new Uint8Array(Buffer.from(json.pdfBase64, 'base64'));
      const pagesOps = await extractPdfPageTextOps(pdfBytes);
      const firstPageOps = pagesOps[0];

      // Verify banner text contrast >= 4.5:1
      const bannerTitle = firstPageOps.find((o) =>
        o.text.includes(tc.brandHex ? 'SUNLIT ADVISORY >= CO' : 'CAPEWISE')
      );
      const bannerSub = firstPageOps.find((o) =>
        o.text.includes('CRYPTOGRAPHIC DUE DILIGENCE DOSSIER')
      );
      assert.ok(bannerTitle, `${tc.label}: banner title must be rendered`);
      assert.ok(bannerSub, `${tc.label}: banner subtitle must be rendered`);
      assert.ok(
        computeContrastRatio(bannerTitle.color, tc.expectedBannerBg) >= 4.5,
        `${tc.label}: banner title contrast must be >= 4.5`
      );
      assert.ok(
        computeContrastRatio(bannerSub.color, tc.expectedBannerBg) >= 4.5,
        `${tc.label}: banner subtitle contrast must be >= 4.5`
      );

      // Verify card accent headings contrast >= 4.5:1 on cardBg
      const sealHeading = firstPageOps.find((o) =>
        o.text.includes('IMMUTABLE CRYPTOGRAPHIC VERIFICATION SEAL')
      );
      const scoreHeading = firstPageOps.find((o) => o.text.includes('COMPOSITE SCORE:'));
      assert.ok(sealHeading, `${tc.label}: seal heading must be rendered`);
      assert.ok(scoreHeading, `${tc.label}: score heading must be rendered`);
      assert.ok(
        computeContrastRatio(sealHeading.color, cardBgRgb) >= 4.5,
        `${tc.label}: seal heading contrast on cardBg must be >= 4.5`
      );
      assert.ok(
        computeContrastRatio(scoreHeading.color, cardBgRgb) >= 4.5,
        `${tc.label}: score heading contrast on cardBg must be >= 4.5`
      );

      // Verify full statutoryDisclaimer and 196-char customDisclaimer render without mid-word splits or dropped text
      const allOps = pagesOps.flat();
      const bodyTextJoined = allOps
        .filter((o) => o.y > 26)
        .map((o) => o.text)
        .join(' ');
      const statutoryExpected =
        'STATUTORY ADVISORY: This cryptographic dossier compiles statutory municipal data under the City of Cape Town Municipal Planning By-Law (MPBL 2015/2019) and Surveyor-General cadastre records. All calculations reflect City of Cape Town sliding statutory tariff bands. This document constitutes an analytical planning pre-feasibility report and does not substitute for formal statutory council approval.';
      assert.ok(
        bodyTextJoined.includes(statutoryExpected),
        `${tc.label}: full statutoryDisclaimer must wrap on word boundaries without mid-word splits`
      );
      const statutoryLineOps = allOps.filter(
        (o) =>
          o.y > 26 &&
          (o.text.startsWith('STATUTORY ADVISORY:') ||
            o.text.includes('sliding statutory tariff bands') ||
            o.text.includes('formal statutory council approval.'))
      );
      assert.ok(statutoryLineOps.length >= 2, `${tc.label}: statutoryDisclaimer must wrap across multiple lines`);
      for (const op of statutoryLineOps) {
        assert.ok(op.y > 26, `${tc.label}: statutoryDisclaimer line must stay above footer band y=26`);
      }

      if (tc.brandHex) {
        assert.ok(
          bodyTextJoined.includes(longCustomDisclaimer),
          `${tc.label}: entire 196-char customDisclaimer must render without truncation or mid-word splits`
        );
        const customOps = allOps.filter(
          (o) =>
            o.y > 26 &&
            (o.text.includes('INSTITUTIONAL NOTICE:') || o.text.includes('formal conveyancing title.'))
        );
        assert.ok(customOps.length >= 1, `${tc.label}: customDisclaimer must be rendered`);
        for (const op of customOps) {
          assert.ok(op.y > 26, `${tc.label}: customDisclaimer line must stay above footer band y=26`);
        }
      }
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }
});

test('dossier generate enforces atomic Free Pilot 5-export cap across concurrent requests', async () => {
  const store = new Map<string, Record<string, any>>();
  let txLock: Promise<void> = Promise.resolve();

  const makeDocRef = (col: string, id: string) => {
    const key = `${col}/${id}`;
    return {
      get: async () => ({
        exists: store.has(key),
        data: () => (store.has(key) ? { ...store.get(key) } : undefined),
      }),
      set: async (data: Record<string, any>, options?: { merge?: boolean }) => {
        if (options?.merge && store.has(key)) {
          store.set(key, { ...store.get(key), ...data });
        } else {
          store.set(key, { ...data });
        }
      },
      collection: () => ({
        doc: () => ({
          get: async () => ({ exists: false, data: () => undefined }),
        }),
      }),
    };
  };

  const transactionalDb = {
    collection: (col: string) => ({
      doc: (id: string) => makeDocRef(col, id),
    }),
    runTransaction: async <T>(updateFn: (tx: any) => Promise<T>): Promise<T> => {
      const prev = txLock;
      let release!: () => void;
      txLock = new Promise<void>((resolve) => {
        release = resolve;
      });
      await prev;
      try {
        const tx = {
          get: async (ref: any) => ref.get(),
          set: (ref: any, data: any, options?: any) => ref.set(data, options),
          update: (ref: any, data: any) => ref.set(data, { merge: true }),
        };
        return await updateFn(tx);
      } finally {
        release();
      }
    },
  };

  const quotaApp = express();
  quotaApp.use(express.json());
  quotaApp.post('/api/planning/dossier/generate', createPlanningDossierHandler({
    getDb: () => transactionalDb,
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
    resolvePlanningTenant: async () => ({ tenantId: 'free-pilot-concurrent' }),
    verificationLedger: new Map<string, any>(),
  }));

  const srv = await new Promise<Server>((resolve) => {
    const s = quotaApp.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('no ephemeral port');

  try {
    // Fire 7 concurrent export requests for a brand-new Free Pilot tenant
    const responses = await Promise.all(
      Array.from({ length: 7 }, (_, idx) =>
        realFetch(`http://127.0.0.1:${addr.port}/api/planning/dossier/generate`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            erfNumber: String(3000 + idx),
            suburb: 'Claremont',
            zoningCode: 'SR1',
            extentM2: 650,
            valuationZar: 3200000,
            coordinates: [18.4652, -33.9835],
          }),
        }).then(async (res) => ({ status: res.status, body: (await res.json()) as any }))
      )
    );

    const succeeded = responses.filter((r) => r.status === 200);
    const exhausted = responses.filter((r) => r.status === 402);

    assert.equal(succeeded.length, 5, 'exactly 5 Free Pilot exports must succeed');
    assert.equal(exhausted.length, 2, 'requests beyond 5 must return HTTP 402');
    for (const item of exhausted) {
      assert.equal(item.body.code, 'QUOTA_EXHAUSTED');
      assert.equal(item.body.planId, 'free');
      assert.equal(item.body.exportsUsed, 5);
      assert.equal(item.body.exportQuota, 5);
    }

    const persistedSub = store.get('subscriptions/free-pilot-concurrent');
    assert.ok(persistedSub, 'Free Pilot subscription must be persisted');
    assert.equal(persistedSub.planId, 'free');
    assert.equal(persistedSub.exportsUsed, 5);
    assert.equal(persistedSub.exportQuota, 5);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('permitwise dossier compile rejects unauthenticated requests with 401 structured error and allows authenticated bearer requests', async () => {
  const authedApp = express();
  authedApp.use(express.json());
  const verifyToken = async (token: string) => {
    if (token !== 'valid-test-token') {
      throw new Error('invalid token');
    }
    return { uid: 'user-compile-1', email: 'buyer@capewise.co.za' } as any;
  };
  const requireAuth = createRequireAuth(
    {
      verifyToken,
      resolveIdentity: async (decoded) => ({
        uid: decoded.uid,
        email: decoded.email ?? null,
        role: 'standard_user',
        isSuperAdmin: false,
        tenantId: 'tenant-compile-1',
      }),
    },
    { structuredErrors: true }
  );

  const compileTestLimiter = rateLimit({
    windowMs: 60_000,
    max: 1000,
    standardHeaders: false,
    legacyHeaders: false,
    validate: { trustProxy: false, forwardedHeader: false },
  });

  authedApp.post(
    '/api/permitwise/parcels/:sg26/dossier/compile',
    compileTestLimiter,
    requireAuth,
    createPermitwiseDossierCompileHandler({
      planningError: (res, err) => {
        res.status(err?.status || 500).json({
          success: false,
          error: 'Failed to compile feasibility dossier.',
          code: err?.code || 'PLANNING_ERROR',
        });
      },
      verifyAuthToken: verifyToken,
    })
  );

  const srv = await new Promise<Server>((resolve) => {
    const s = authedApp.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('no ephemeral port');

  const url = `http://127.0.0.1:${addr.port}/api/permitwise/parcels/C016000000000000102900000/dossier/compile`;
  const payloadBody = JSON.stringify({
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

  try {
    const unauthRes = await realFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payloadBody,
    });
    assert.equal(unauthRes.status, 401, 'unauthenticated compile request must fail closed with HTTP 401');
    const unauthJson: any = await unauthRes.json();
    assert.equal(unauthJson.code, 'UNAUTHENTICATED', '401 response must include structured UNAUTHENTICATED code');
    assert.equal(typeof unauthJson.error, 'string', '401 response must include error message');

    const authRes = await realFetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer valid-test-token',
      },
      body: payloadBody,
    });
    assert.equal(authRes.status, 200, 'authenticated compile request must succeed with HTTP 200');
    const compiled: any = await authRes.json();
    assert.equal(compiled.dossierProfile, 'TIER_1_FACTUAL');
    assert.equal(compiled.property.erfNumber, '1029');
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('provincial farm dossier hydrates live NDVI & wildfire telemetry, applies Enterprise branding, and verifies in ledger', async () => {
  const farmLedger = new DossierVerificationLedger();
  const savedSeals: any[] = [];
  const subDoc: Record<string, any> = {
    tenantId: 'enterprise-farm-tenant',
    planId: 'enterprise',
    status: 'active',
    currentPeriodStart: '2026-12-01T00:00:00.000Z',
    currentPeriodEnd: '2099-01-01T00:00:00.000Z',
    exportQuota: 500,
    exportsUsed: 0,
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
  const fakeDb = {
    runTransaction: async (fn: (tx: any) => Promise<any>) => {
      const tx = {
        get: async (ref: any) => ref.get(),
        set: async (ref: any, data: any, options?: { merge?: boolean }) => ref.set(data, options),
        update: async (ref: any, data: any) => ref.set(data, { merge: true }),
      };
      return fn(tx);
    },
    collection: (name: string) => ({
      doc: (id: string) => ({
        get: async () => {
          if (name === 'subscriptions' && id === 'enterprise-farm-tenant') {
            return { exists: true, data: () => ({ ...subDoc }) };
          }
          return { exists: false, data: () => undefined };
        },
        set: async (record: any, options?: { merge?: boolean }) => {
          if (name === 'report_seals') savedSeals.push(record);
          if (name === 'subscriptions' && id === 'enterprise-farm-tenant') {
            if (options?.merge) {
              Object.assign(subDoc, record);
            } else {
              for (const key of Object.keys(subDoc)) delete subDoc[key];
              Object.assign(subDoc, record);
            }
          }
        },
        collection: (sub: string) => ({
          doc: (subId: string) => ({
            get: async () => {
              if (name === 'tenants' && id === 'enterprise-farm-tenant' && sub === 'settings' && subId === 'branding') {
                return {
                  exists: true,
                  data: () => ({
                    agencyName: 'Karoo Land Advisory',
                    primaryColorHex: '#1d4ed8',
                    logoUrl: '',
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

  const farmApp = express();
  farmApp.use(express.json());
  farmApp.post('/api/planning/dossier/generate', createPlanningDossierHandler({
    getDb: () => fakeDb,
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
    resolvePlanningTenant: async () => ({ tenantId: 'enterprise-farm-tenant' }),
    verificationLedger: farmLedger,
    provincialFarmTelemetry: {
      telemetryTimeoutMs: 1000,
      getParcelObservation: async (lon, lat) => ({
        state: 'LIVE',
        retrievedAt: Date.now(),
        expiresAt: Date.now() + 60_000,
        latencyMs: 12,
        fromCache: false,
        data: {
          parcelCoordinates: [lon, lat],
          bbox: [lon - 0.002, lat - 0.002, lon + 0.002, lat + 0.002],
          sceneId: 'S2A_34HBH_20261215_L2A',
          acquisitionDate: '2026-12-15T08:30:00Z',
          cloudCoverPercent: 3.4,
          fallbackApplied: false,
          ndvi: 0.61,
          reflectanceRed: 0.08,
          reflectanceNir: 0.33,
          indexComputed: true,
          canopyHealthRating: 'GOOD',
          canopyHealthDescription: 'Healthy vegetation',
          urbanHeatResilienceIndex: 'HIGH',
          urbanHeatResilienceDescription: 'High resilience',
          burnScarRiskTier: 'LOW',
          burnScarRiskDescription: 'Low burn scar risk',
          lifecycleStatus: 'LIVE',
          retrievedAt: '2026-12-30T10:00:00Z',
          attribution: 'Copernicus Sentinel-2',
        },
      }),
      getPropertyFireRisk: async () => ({
        state: 'LIVE',
        retrievedAt: Date.now(),
        expiresAt: Date.now() + 60_000,
        latencyMs: 15,
        fromCache: false,
        data: {
          activeFireCountRegional: 3,
          nearestFireDistanceKm: 14.2,
          wuiRiskTier: 'HIGH',
          seasonalContext: 'Summer Dry Season',
          retrievedAt: '2026-12-30T10:00:00Z',
          attribution: 'NASA FIRMS',
        },
      }),
    },
  }));

  const srv = await new Promise<Server>((resolve) => {
    const s = farmApp.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('no ephemeral port');

  try {
    const res = await realFetch(`http://127.0.0.1:${addr.port}/api/planning/dossier/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jurisdictionMode: 'provincial_farm',
        isProvincialFarm: true,
        PRCL_KEY: 'W053C009000000000162000440',
        FARM_NAME: 'BEAUFORT WEST Farm',
        PORTION_NO: '44/162',
        RD_name: 'BEAUFORT WEST',
        DISTRICT: 'Central Karoo',
        MUNICNAME: 'Beaufort West',
        AREA_M2: 450_000,
        coordinates: [22.5829, -32.3567],
      }),
    });

    assert.equal(res.status, 200);
    const json: any = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.jurisdictionMode, 'provincial_farm');
    assert.match(json.sha256Digest, /^[0-9A-F]{64}$/);
    assert.match(json.shortCode, /^CW-[0-9A-F]{8}$/);
    assert.ok(
      json.filename.toLowerCase().includes('karoo_land_advisory'),
      `Expected branded filename, got: ${json.filename}`
    );
    assert.equal(savedSeals.length, 1, 'Seal record must be saved to ReportSealStore');

    // Verify digest resolves as valid in DossierVerificationLedger (backing /api/planning/dossier/verify/:sha256)
    const verified = await resolveDossierVerificationRecord(json.sha256Digest.toLowerCase(), {
      ledger: farmLedger,
      getDb: () => undefined,
    });
    assert.ok(verified, 'Sealed provincial farm digest must verify in ledger');
    assert.equal(verified.dossierId, json.dossierId);

    // Inspect PDF text ops for live NDVI, live FIRMS wildfire, Enterprise brand, and VERIFY footer
    const pdfBytes = Uint8Array.from(Buffer.from(json.pdfBase64, 'base64'));
    const pagesOps = await extractPdfPageTextOps(pdfBytes);
    const allText = pagesOps.flat().map((op) => op.text).join(' ');
    assert.ok(allText.includes('2026-12-15'), 'PDF must contain live Sentinel-2 acquisition date');
    assert.ok(allText.includes('3.4%'), 'PDF must contain live Sentinel-2 cloud cover');
    assert.ok(allText.includes('0.61'), 'PDF must contain live NDVI score');
    assert.ok(allText.includes('HIGH tier'), 'PDF must contain live NASA FIRMS wildfire risk tier');
    assert.ok(allText.includes('14.2 km'), 'PDF must contain nearest thermal anomaly distance');
    assert.ok(allText.includes('KAROO LAND ADVISORY'), 'PDF header must reflect Enterprise tenant branding');
    assert.ok(
      allText.includes(`VERIFY: https://capewise.io/verify/${json.shortCode}`),
      'Sealed PDF footer must include registered VERIFY URL'
    );
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('provincial farm dossier degrades fail-soft when telemetry providers time out or fail', async () => {
  const farmLedger = new DossierVerificationLedger();
  const farmApp = express();
  farmApp.use(express.json());
  farmApp.post('/api/planning/dossier/generate', createPlanningDossierHandler({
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
    resolvePlanningTenant: async () => ({ tenantId: 'failsoft-farm-tenant' }),
    verificationLedger: farmLedger,
    provincialFarmTelemetry: {
      telemetryTimeoutMs: 50,
      // Simulate STAC hang exceeding timeout
      getParcelObservation: () => new Promise(() => {}),
      // Simulate FIRMS upstream rejection
      getPropertyFireRisk: async () => {
        throw new Error('NASA FIRMS upstream 503');
      },
    },
  }));

  const srv = await new Promise<Server>((resolve) => {
    const s = farmApp.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('no ephemeral port');

  try {
    const startedAt = Date.now();
    const res = await realFetch(`http://127.0.0.1:${addr.port}/api/planning/dossier/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jurisdictionMode: 'provincial_farm',
        isProvincialFarm: true,
        PRCL_KEY: 'W053C009000000000162000440',
        FARM_NAME: 'BEAUFORT WEST Farm',
        PORTION_NO: '44/162',
        coordinates: [22.5829, -32.3567],
      }),
    });
    const elapsedMs = Date.now() - startedAt;

    assert.equal(res.status, 200, 'Timeout/error in telemetry must not fail dossier sealing');
    assert.ok(elapsedMs < 2000, `Expected bounded fail-soft timeout, took ${elapsedMs}ms`);
    const json: any = await res.json();
    assert.equal(json.success, true);

    const verified = await resolveDossierVerificationRecord(json.sha256Digest.toLowerCase(), {
      ledger: farmLedger,
      getDb: () => undefined,
    });
    assert.ok(verified, 'Degraded provincial farm dossier must still be registered in ledger');

    const pdfBytes = Uint8Array.from(Buffer.from(json.pdfBase64, 'base64'));
    const pagesOps = await extractPdfPageTextOps(pdfBytes);
    const allText = pagesOps.flat().map((op) => op.text).join(' ');
    assert.ok(
      allText.includes('Unavailable'),
      'Degraded PDF must print explicit Unavailable status for timed-out/failed telemetry feeds'
    );
    assert.ok(
      allText.includes(`VERIFY: https://capewise.io/verify/${json.shortCode}`),
      'Degraded but sealed PDF must still include registered VERIFY URL'
    );
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('provincial farm dossier enforces atomic pre-flight quota, propagates store errors, and preserves super_admin & token bypasses', async () => {
  type DocData = Record<string, unknown>;
  type MockDocRef = {
    get: () => Promise<{ exists: boolean; data: () => DocData | undefined }>;
    set: (data: DocData, options?: { merge?: boolean }) => Promise<void>;
    collection: () => { doc: () => { get: () => Promise<{ exists: boolean; data: () => undefined }> } };
  };
  type MockTx = {
    get: (ref: MockDocRef) => Promise<{ exists: boolean; data: () => DocData | undefined }>;
    set: (ref: MockDocRef, data: DocData, options?: { merge?: boolean }) => Promise<void>;
    update: (ref: MockDocRef, data: DocData) => Promise<void>;
  };

  const store = new Map<string, DocData>();
  store.set('subscriptions/farm-tenant', {
    tenantId: 'farm-tenant',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: '2026-12-01T00:00:00.000Z',
    currentPeriodEnd: '2099-01-01T00:00:00.000Z',
    exportQuota: 2,
    exportsUsed: 0,
    updatedAt: '2026-12-01T00:00:00.000Z',
  });

  let txLock: Promise<void> = Promise.resolve();
  let failTransaction = false;

  const makeDocRef = (col: string, id: string): MockDocRef => {
    const key = `${col}/${id}`;
    return {
      get: async () => ({
        exists: store.has(key),
        data: () => (store.has(key) ? { ...store.get(key) } : undefined),
      }),
      set: async (data: DocData, options?: { merge?: boolean }) => {
        if (options?.merge && store.has(key)) {
          store.set(key, { ...store.get(key), ...data });
        } else {
          store.set(key, { ...data });
        }
      },
      collection: () => ({
        doc: () => ({
          get: async () => ({ exists: false, data: () => undefined }),
        }),
      }),
    };
  };

  const transactionalDb = {
    collection: (col: string) => ({
      doc: (id: string) => makeDocRef(col, id),
    }),
    runTransaction: async <T>(updateFn: (tx: MockTx) => Promise<T>): Promise<T> => {
      if (failTransaction) {
        throw new Error('FIRESTORE_TX_UNAVAILABLE');
      }
      const prev = txLock;
      let release!: () => void;
      txLock = new Promise<void>((resolve) => {
        release = resolve;
      });
      await prev;
      try {
        const tx: MockTx = {
          get: async (ref) => ref.get(),
          set: (ref, data, options) => ref.set(data, options),
          update: (ref, data) => ref.set(data, { merge: true }),
        };
        return await updateFn(tx);
      } finally {
        release();
      }
    },
  };

  const farmApp = express();
  farmApp.use(express.json());
  farmApp.use((req, _res, next) => {
    const reqWithAuth = req as unknown as Record<string, unknown>;
    if (req.headers['x-test-super-admin'] === 'true') {
      reqWithAuth.auth = { identity: { uid: 'sa-1', tenantId: 'farm-tenant', role: 'super_admin', isSuperAdmin: true } };
    } else {
      reqWithAuth.auth = { identity: { uid: 'u-1', tenantId: 'farm-tenant', role: 'standard_user', isSuperAdmin: false } };
    }
    if (req.headers['x-test-token-entitled'] === 'true') {
      reqWithAuth.isTokenEntitled = true;
    }
    next();
  });
  farmApp.post('/api/planning/dossier/generate', createPlanningDossierHandler({
    getDb: () => transactionalDb,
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
    resolvePlanningTenant: async () => ({ tenantId: 'farm-tenant' }),
    verificationLedger: new Map<string, Record<string, unknown>>(),
    provincialFarmTelemetry: {
      telemetryTimeoutMs: 50,
      getParcelObservation: async () => ({
        state: 'UNAVAILABLE' as const,
        retrievedAt: Date.now(),
        expiresAt: Date.now(),
        latencyMs: 1,
        fromCache: false,
        data: null as any,
      }),
      getPropertyFireRisk: async () => ({
        state: 'UNAVAILABLE' as const,
        retrievedAt: Date.now(),
        expiresAt: Date.now(),
        latencyMs: 1,
        fromCache: false,
        data: null as any,
      }),
    },
  }));

  const srv = await new Promise<Server>((resolve) => {
    const s = farmApp.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('no ephemeral port');

  const farmPayload = {
    jurisdictionMode: 'provincial_farm',
    PRCL_KEY: 'C01600000000004200000',
    FARM_NAME: 'BOSCHENDAL',
    PORTION_NO: '42',
    coordinates: [18.97, -33.87],
  };

  try {
    // 1. Fire 4 concurrent provincial farm requests against a 2-export quota
    const concurrent = await Promise.all(
      Array.from({ length: 4 }, () =>
        realFetch(`http://127.0.0.1:${addr.port}/api/planning/dossier/generate`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(farmPayload),
        }).then(async (res) => ({ status: res.status, body: (await res.json()) as { code?: string } }))
      )
    );
    assert.equal(concurrent.filter((r) => r.status === 200).length, 2);
    const blocked = concurrent.filter((r) => r.status === 402);
    assert.equal(blocked.length, 2);
    assert.equal(blocked[0].body.code, 'QUOTA_EXHAUSTED');

    // 2. super_admin bypasses exhausted quota
    const saRes = await realFetch(`http://127.0.0.1:${addr.port}/api/planning/dossier/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-super-admin': 'true' },
      body: JSON.stringify(farmPayload),
    });
    assert.equal(saRes.status, 200);

    // 3. Per-parcel token unlock bypasses exhausted quota
    const tokenRes = await realFetch(`http://127.0.0.1:${addr.port}/api/planning/dossier/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-token-entitled': 'true' },
      body: JSON.stringify(farmPayload),
    });
    assert.equal(tokenRes.status, 200);

    // 4. Unexpected store errors fail closed with 503 QUOTA_STORE_UNAVAILABLE instead of being swallowed (for both provincial farm & CoCT)
    failTransaction = true;
    const errFarmRes = await realFetch(`http://127.0.0.1:${addr.port}/api/planning/dossier/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(farmPayload),
    });
    assert.equal(errFarmRes.status, 503);
    assert.equal(((await errFarmRes.json()) as { code?: string }).code, 'QUOTA_STORE_UNAVAILABLE');

    const errCoctRes = await realFetch(`http://127.0.0.1:${addr.port}/api/planning/dossier/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        erfNumber: '1042',
        suburb: 'Claremont',
        zoningCode: 'SR1',
        extentM2: 750,
        valuationZar: 3500000,
        coordinates: [18.466, -33.98],
      }),
    });
    assert.equal(errCoctRes.status, 503);
    assert.equal(((await errCoctRes.json()) as { code?: string }).code, 'QUOTA_STORE_UNAVAILABLE');
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('dossier generate prints exact shortCode and id persisted in report_seals with matching pdfBinarySha256, and releases quota on saveSeal failure', async () => {
  const crypto = await import('node:crypto');
  type DocData = Record<string, unknown>;
  const store = new Map<string, DocData>();
  store.set('subscriptions/plan-seal-tenant', {
    tenantId: 'plan-seal-tenant',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: '2026-12-01T00:00:00.000Z',
    currentPeriodEnd: '2099-01-01T00:00:00.000Z',
    exportQuota: 10,
    exportsUsed: 2,
    updatedAt: '2026-12-01T00:00:00.000Z',
  });
  let failSealSave = false;

  const makeDocRef = (col: string, id: string) => {
    const key = `${col}/${id}`;
    return {
      get: async () => ({
        exists: store.has(key),
        data: () => (store.has(key) ? { ...store.get(key) } : undefined),
      }),
      set: async (data: DocData, options?: { merge?: boolean }) => {
        if (col === 'report_seals' && failSealSave) {
          throw new Error('Forced planning saveSeal failure');
        }
        if (options?.merge && store.has(key)) {
          store.set(key, { ...store.get(key), ...data });
        } else {
          store.set(key, { ...data });
        }
      },
      collection: () => ({
        doc: () => ({
          get: async () => ({ exists: false, data: () => undefined }),
        }),
      }),
    };
  };

  type MockDocRef = ReturnType<typeof makeDocRef>;
  type MockTx = {
    get: (ref: MockDocRef) => ReturnType<MockDocRef['get']>;
    set: (ref: MockDocRef, data: DocData, options?: { merge?: boolean }) => Promise<void>;
    update: (ref: MockDocRef, data: DocData) => Promise<void>;
  };

  const db = {
    collection: (col: string) => ({
      doc: (id: string) => makeDocRef(col, id),
    }),
    runTransaction: async <T>(updateFn: (tx: MockTx) => Promise<T>): Promise<T> => {
      const tx: MockTx = {
        get: async (ref) => ref.get(),
        set: (ref, data, options) => ref.set(data, options),
        update: (ref, data) => ref.set(data, { merge: true }),
      };
      return updateFn(tx);
    },
  };

  const app = express();
  app.use(express.json());
  app.post('/api/planning/dossier/generate', createPlanningDossierHandler({
    getDb: () => db,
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
    resolvePlanningTenant: async () => ({ tenantId: 'plan-seal-tenant' }),
    verificationLedger: new Map<string, Record<string, unknown>>(),
  }));

  const srv = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('no ephemeral port');

  try {
    // 1. Happy path: verify shortCode & id appear in PDF and pdfBinarySha256 matches delivered bytes
    const res = await realFetch(`http://127.0.0.1:${addr.port}/api/planning/dossier/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        erfNumber: '7777',
        suburb: 'Claremont',
        zoningCode: 'SR1',
        extentM2: 650,
        valuationZar: 4_800_000,
        coordinates: [18.4652, -33.9835],
      }),
    });
    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      pdfBase64: string;
      sha256Digest: string;
      shortCode: string;
      pdfBinarySha256: string;
    };
    const pdfBytes = new Uint8Array(Buffer.from(json.pdfBase64, 'base64'));
    const computedPdfSha = crypto.createHash('sha256').update(pdfBytes).digest('hex').toLowerCase();

    const persistedSeal = store.get(`report_seals/${json.sha256Digest}`);
    assert.ok(persistedSeal, 'planning seal must be persisted in report_seals');
    assert.equal(persistedSeal.id, json.sha256Digest);
    assert.equal(persistedSeal.shortCode, json.shortCode);
    assert.equal(persistedSeal.tenantId, 'plan-seal-tenant');
    assert.equal(persistedSeal.pdfBinarySha256, computedPdfSha);
    assert.equal(json.pdfBinarySha256, computedPdfSha);

    const pagesOps = await extractPdfPageTextOps(pdfBytes);
    const allText = pagesOps.flat().map((o) => o.text).join(' ');
    assert.ok(allText.includes(String(persistedSeal.shortCode)), 'planning PDF must print exact shortCode');
    assert.ok(allText.includes(String(persistedSeal.id)), 'planning PDF must print exact seal id');
    assert.equal(store.get('subscriptions/plan-seal-tenant')?.exportsUsed, 3);

    // 2. Forced saveSeal failure: reservation must be released and exportsUsed unchanged
    failSealSave = true;
    const failRes = await realFetch(`http://127.0.0.1:${addr.port}/api/planning/dossier/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        erfNumber: '7778',
        suburb: 'Claremont',
        zoningCode: 'SR1',
        extentM2: 650,
        valuationZar: 4_800_000,
        coordinates: [18.4652, -33.9835],
      }),
    });
    assert.equal(failRes.status, 500);
    assert.equal(
      store.get('subscriptions/plan-seal-tenant')?.exportsUsed,
      3,
      'exportsUsed must remain unchanged after planning saveSeal failure'
    );
    assert.deepEqual(store.get('subscriptions/plan-seal-tenant')?.activeReservations, {});
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('provincial farm dossier generate validates ndvi/wildfire payloads, renders telemetry, and registers seal in ledger', async () => {
  // Unit validation checks for type safety and length limits
  assert.equal(sanitizeProvincialFarmNdviInput(null), null);
  assert.equal(sanitizeProvincialFarmNdviInput({ cloudCoverPercent: 12 }), null);
  const sanitizedNdvi = sanitizeProvincialFarmNdviInput({
    sceneId: 'S2A_'.repeat(60),
    acquisitionDate: '2026-12-20T08:30:00Z',
    cloudCoverPercent: 12.5,
    ndviScore: 0.71,
    sceneCount: 4,
  });
  assert.ok(sanitizedNdvi);
  assert.equal(sanitizedNdvi.sceneId?.length, 120);
  assert.equal(sanitizedNdvi.ndviScore, 0.71);
  assert.equal(
    sanitizeProvincialFarmNdviInput({
      acquisitionDate: '2026-12-20',
      cloudCoverPercent: 999,
      ndviScore: 5,
    })?.cloudCoverPercent,
    null
  );

  assert.equal(sanitizeProvincialFarmWildfireInput({ riskTier: 'UNAVAILABLE' }), null);
  assert.equal(sanitizeProvincialFarmWildfireInput({ riskTier: 'UNKNOWN_TIER' }), null);
  const sanitizedWildfire = sanitizeProvincialFarmWildfireInput({
    riskTier: 'high',
    activeFiresWithin10km: 3,
    historicalFiresWithin5km: 7,
    nearestFireDistanceMeters: 2400,
    wuiDistanceMeters: -10,
  });
  assert.ok(sanitizedWildfire);
  assert.equal(sanitizedWildfire.riskTier, 'HIGH');
  assert.equal(sanitizedWildfire.activeFiresWithin10km, 3);
  assert.equal(sanitizedWildfire.wuiDistanceMeters, null);

  // Full HTTP round-trip for provincial farm with valid telemetry
  const res = await post({
    jurisdictionMode: 'provincial_farm',
    isProvincialFarm: true,
    PRCL_KEY: 'W053C009000000000162000440',
    FARM_NAME: 'BEAUFORT WEST Farm',
    PORTION_NO: '44/162',
    RD_name: 'BEAUFORT WEST',
    DISTRICT: 'Central Karoo',
    MUNICNAME: 'Beaufort West',
    AREA_M2: 450_000,
    coordinates: [22.5829, -32.3567],
    ndvi: {
      sceneId: 'S2A_34HBH_20261220_0_L2A',
      acquisitionDate: '2026-12-20',
      cloudCoverPercent: 6.4,
      ndviScore: 0.68,
      sceneCount: 3,
    },
    wildfire: {
      riskTier: 'MODERATE',
      activeFiresWithin10km: 1,
      historicalFiresWithin5km: 4,
      nearestFireDistanceMeters: 6200,
    },
  });

  assert.equal(res.status, 200);
  const json = (await res.json()) as {
    success: boolean;
    jurisdictionMode: string;
    shortCode: string;
    sha256Digest: string;
    pdfBase64: string;
    certificate: { status: string };
  };
  assert.equal(json.success, true);
  assert.equal(json.jurisdictionMode, 'provincial_farm');
  assert.match(json.shortCode, /^CW-[A-F0-9]{8}$/);
  assert.equal(json.certificate.status, 'valid');
  assert.ok(
    ledger.has(json.sha256Digest.toLowerCase()),
    'provincial farm digest must be registered in verificationLedger'
  );

  const pdfBytes = Buffer.from(json.pdfBase64, 'base64');
  const pagesOps = await extractPdfPageTextOps(pdfBytes);
  const fullText = pagesOps.flat().map((op) => op.text).join(' ');
  assert.ok(fullText.includes('2026-12-20'), 'PDF must include Sentinel-2 NDVI acquisition date');
  assert.ok(fullText.includes('0.68'), 'PDF must include Sentinel-2 NDVI score');
  assert.ok(fullText.includes('MODERATE tier'), 'PDF must include NASA FIRMS wildfire tier');
  assert.ok(
    fullText.includes(`VERIFY: https://capewise.io/verify/${json.shortCode}`),
    'Sealed provincial farm PDF must include registered VERIFY URL'
  );
  assert.ok(!fullText.includes('UNVERIFIED DRAFT'), 'Sealed PDF must not include UNVERIFIED DRAFT');
});

test('provincial farm dossier generate rejects invalid EO payloads with HTTP 400 before sealing', async () => {
  const baseFarmPayload = {
    jurisdictionMode: 'provincial_farm',
    isProvincialFarm: true,
    PRCL_KEY: 'W053C009000000000162000440',
    FARM_NAME: 'BEAUFORT WEST Farm',
    PORTION_NO: '44/162',
    RD_name: 'BEAUFORT WEST',
    DISTRICT: 'Central Karoo',
    MUNICNAME: 'Beaufort West',
    coordinates: [22.5829, -32.3567],
  };

  const invalidCases: Array<{ label: string; body: Record<string, unknown> }> = [
    {
      label: 'cloudCoverPercent > 100',
      body: { ...baseFarmPayload, ndvi: { acquisitionDate: '2026-09-14', cloudCoverPercent: 105 } },
    },
    {
      label: 'cloudCoverPercent < 0',
      body: { ...baseFarmPayload, ndvi: { acquisitionDate: '2026-09-14', cloudCoverPercent: -2 } },
    },
    {
      label: 'invalid calendar ISO date',
      body: { ...baseFarmPayload, ndvi: { acquisitionDate: '2026-02-31', cloudCoverPercent: 12 } },
    },
    {
      label: 'non-ISO acquisitionDate',
      body: { ...baseFarmPayload, ndvi: { acquisitionDate: 'not-a-date', cloudCoverPercent: 12 } },
    },
    {
      label: 'unknown wildfire riskTier',
      body: { ...baseFarmPayload, wildfire: { riskTier: 'CRITICAL', activeFiresWithin10km: 1 } },
    },
    {
      label: 'negative activeFiresWithin10km',
      body: { ...baseFarmPayload, wildfire: { riskTier: 'MODERATE', activeFiresWithin10km: -1 } },
    },
    {
      label: 'negative historicalFiresWithin5km',
      body: { ...baseFarmPayload, wildfire: { riskTier: 'LOW', historicalFiresWithin5km: -3 } },
    },
    {
      label: 'invalid wildfire queriedAt',
      body: { ...baseFarmPayload, wildfire: { riskTier: 'LOW', queriedAt: 'yesterday' } },
    },
  ];

  const ledgerBefore = ledger.size;
  for (const tc of invalidCases) {
    const res = await post(tc.body);
    assert.equal(res.status, 400, `Expected HTTP 400 for ${tc.label}`);
    const body = (await res.json()) as any;
    assert.equal(body.success, false, `Expected success=false for ${tc.label}`);
    assert.equal(body.code, 'INVALID_EO_PAYLOAD', `Expected INVALID_EO_PAYLOAD for ${tc.label}`);
  }
  assert.equal(ledger.size, ledgerBefore, 'Invalid EO payloads must not write to verificationLedger');
});

test('provincial farm dossier generate enforces quota before persisting seals and returns HTTP 402 QUOTA_EXHAUSTED', async () => {
  const store = new Map<string, any>();
  const savedSeals: any[] = [];
  const farmLedger = new Map<string, any>();
  let txLock: Promise<void> = Promise.resolve();

  // Pre-seed exhausted Free Pilot subscription (5/5 used)
  store.set('subscriptions/farm-exhausted-tenant', {
    tenantId: 'farm-exhausted-tenant',
    planId: 'free',
    status: 'active',
    exportsUsed: 5,
    exportQuota: 5,
    currentPeriodEnd: '2027-01-31T00:00:00Z',
  });

  const makeDocRef = (col: string, id: string) => {
    const key = `${col}/${id}`;
    return {
      get: async () => ({
        exists: store.has(key),
        data: () => (store.has(key) ? { ...store.get(key) } : undefined),
      }),
      set: async (data: any, options?: { merge?: boolean }) => {
        if (col === 'report_seals') {
          savedSeals.push({ id, ...data });
        }
        if (options?.merge && store.has(key)) {
          store.set(key, { ...store.get(key), ...data });
        } else {
          store.set(key, { ...data });
        }
      },
      collection: () => ({
        doc: () => ({
          get: async () => ({ exists: false, data: () => undefined }),
        }),
      }),
    };
  };

  const transactionalDb = {
    collection: (col: string) => ({
      doc: (id: string) => makeDocRef(col, id),
    }),
    runTransaction: async <T>(updateFn: (tx: any) => Promise<T>): Promise<T> => {
      const prev = txLock;
      let release!: () => void;
      txLock = new Promise<void>((resolve) => {
        release = resolve;
      });
      await prev;
      try {
        const tx = {
          get: async (ref: any) => ref.get(),
          set: (ref: any, data: any, options?: any) => ref.set(data, options),
          update: (ref: any, data: any) => ref.set(data, { merge: true }),
        };
        return await updateFn(tx);
      } finally {
        release();
      }
    },
  };

  let activeTenant = 'farm-exhausted-tenant';
  const farmApp = express();
  farmApp.use(express.json());
  farmApp.post('/api/planning/dossier/generate', createPlanningDossierHandler({
    getDb: () => transactionalDb,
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
    resolvePlanningTenant: async () => ({ tenantId: activeTenant }),
    verificationLedger: farmLedger,
  }));

  const srv = await new Promise<Server>((resolve) => {
    const s = farmApp.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('no ephemeral port');

  try {
    const validFarmBody = {
      jurisdictionMode: 'provincial_farm',
      isProvincialFarm: true,
      PRCL_KEY: 'W053C009000000000162000440',
      FARM_NAME: 'BEAUFORT WEST Farm',
      PORTION_NO: '44/162',
      RD_name: 'BEAUFORT WEST',
      DISTRICT: 'Central Karoo',
      MUNICNAME: 'Beaufort West',
      coordinates: [22.5829, -32.3567],
      ndvi: {
        sceneId: 'S2A_34HBH_20260914_0_L2A',
        acquisitionDate: '2026-09-14',
        cloudCoverPercent: 6.5,
        sceneCount: 3,
      },
      wildfire: {
        riskTier: 'MODERATE',
        activeFiresWithin10km: 1,
        historicalFiresWithin5km: 2,
        queriedAt: '2026-09-15T08:00:00Z',
      },
    };

    // 1. Exhausted tenant gets HTTP 402 QUOTA_EXHAUSTED with zero seals persisted
    const exhaustedRes = await realFetch(`http://127.0.0.1:${addr.port}/api/planning/dossier/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(validFarmBody),
    });
    assert.equal(exhaustedRes.status, 402);
    const exhaustedJson = (await exhaustedRes.json()) as any;
    assert.equal(exhaustedJson.code, 'QUOTA_EXHAUSTED');
    assert.equal(exhaustedJson.upgradeUrl, '/app/settings?tab=billing');
    assert.equal(savedSeals.length, 0, 'Exhausted tenant must not persist any seal to ReportSealStore');
    assert.equal(farmLedger.size, 0, 'Exhausted tenant must not write to verificationLedger');

    // 2. Non-exhausted tenant succeeds, persists seal & ledger entry with client-submitted EO provenance
    activeTenant = 'farm-active-tenant';
    const okRes = await realFetch(`http://127.0.0.1:${addr.port}/api/planning/dossier/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(validFarmBody),
    });
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as any;
    assert.equal(okJson.success, true);
    assert.equal(okJson.jurisdictionMode, 'provincial_farm');
    assert.match(okJson.shortCode, /^CW-[A-F0-9]{8}$/);
    assert.equal(savedSeals.length, 1, 'Successful provincial farm export must persist seal');
    assert.equal(farmLedger.size, 1, 'Successful provincial farm export must record ledger entry');
    const canonical = JSON.parse(savedSeals[0].canonicalJson);
    assert.equal(canonical.eoSource, 'client_submitted');
    assert.equal(canonical.eoNdviSummary.cloudCoverPercent, 6.5);
    assert.equal(canonical.eoWildfireSummary.riskTier, 'MODERATE');
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

interface ProvincialTestDbOptions {
  store?: Map<string, Record<string, any>>;
  subDocs?: Map<string, Record<string, any>>;
  failSealSave?: boolean;
  failQuotaTx?: boolean;
  onSealSave?: (id: string, data: Record<string, any>) => void;
  onQuotaTx?: () => void;
}

function createProvincialFarmTestDb(options: ProvincialTestDbOptions = {}) {
  const store = options.store ?? new Map<string, Record<string, any>>();
  const subDocs = options.subDocs ?? new Map<string, Record<string, any>>();
  let txLock: Promise<void> = Promise.resolve();

  const makeDocRef = (col: string, id: string) => {
    const key = `${col}/${id}`;
    return {
      get: async () => ({
        exists: store.has(key),
        data: () => (store.has(key) ? { ...store.get(key) } : undefined),
      }),
      set: async (data: Record<string, any>, setOptions?: { merge?: boolean }) => {
        if (col === 'report_seals') {
          options.onSealSave?.(id, data);
          if (options.failSealSave) {
            throw new Error('Simulated Firestore write failure on report_seals');
          }
        }
        if (setOptions?.merge && store.has(key)) {
          store.set(key, { ...store.get(key), ...data });
        } else {
          store.set(key, { ...data });
        }
      },
      collection: (sub: string) => ({
        doc: (subId: string) => {
          const subKey = `${col}/${id}/${sub}/${subId}`;
          return {
            get: async () => ({
              exists: subDocs.has(subKey),
              data: () => (subDocs.has(subKey) ? { ...subDocs.get(subKey) } : undefined),
            }),
          };
        },
      }),
    };
  };

  return {
    store,
    db: {
      collection: (col: string) => ({
        doc: (id: string) => makeDocRef(col, id),
      }),
      runTransaction: async <T>(updateFn: (tx: any) => Promise<T>): Promise<T> => {
        options.onQuotaTx?.();
        if (options.failQuotaTx) {
          throw new Error('Simulated Firestore transaction failure on subscriptions');
        }
        const prev = txLock;
        let release!: () => void;
        txLock = new Promise<void>((resolve) => {
          release = resolve;
        });
        await prev;
        try {
          const tx = {
            get: async (ref: any) => ref.get(),
            set: (ref: any, data: any, setOptions?: any) => ref.set(data, setOptions),
            update: (ref: any, data: any) => ref.set(data, { merge: true }),
          };
          return await updateFn(tx);
        } finally {
          release();
        }
      },
    },
  };
}

const SAMPLE_PROVINCIAL_FARM_BODY = {
  jurisdictionMode: 'provincial_farm',
  isProvincialFarm: true,
  PRCL_KEY: 'W053C009000000000162000440',
  FARM_NAME: 'KAROO PLAINS FARM',
  PORTION_NO: '1/162',
  RD_name: 'BEAUFORT WEST',
  DISTRICT: 'Central Karoo',
  MUNICNAME: 'Beaufort West Local Municipality',
  AREA_M2: 450000,
  coordinates: [22.58, -32.35],
};

async function startProvincialFarmServer(options: {
  db: any;
  tenantId: string;
  authIdentity?: Record<string, any>;
  isTokenEntitled?: boolean;
  entitlementSource?: string;
  ledger?: Map<string, any>;
  screenLiquorSensitiveSites?: PlanningDossierDependencies['screenLiquorSensitiveSites'];
}) {
  const testLedger = options.ledger ?? new Map<string, any>();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (options.authIdentity) {
      (req as any).auth = { identity: options.authIdentity };
    }
    if (options.isTokenEntitled) {
      (req as any).isTokenEntitled = true;
    }
    if (options.entitlementSource) {
      (req as express.Request & { entitlementSource?: string }).entitlementSource = options.entitlementSource;
    }
    next();
  });
  app.post('/api/planning/dossier/generate', createPlanningDossierHandler({
    getDb: () => options.db,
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
    resolvePlanningTenant: async () => ({ tenantId: options.tenantId }),
    verificationLedger: testLedger,
    ...(options.screenLiquorSensitiveSites
      ? { screenLiquorSensitiveSites: options.screenLiquorSensitiveSites }
      : {}),
  }));

  const srv = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('no ephemeral port');
  return {
    url: `http://127.0.0.1:${addr.port}/api/planning/dossier/generate`,
    ledger: testLedger,
    close: () => new Promise<void>((resolve) => srv.close(() => resolve())),
  };
}

test('provincial farm dossier embeds Enterprise white-label branding and uses buildBrandedFilename', async () => {
  const customDisclaimer = 'Advisory prepared exclusively for Karoo Agricultural Investment Committee.';
  const futurePeriodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const store = new Map<string, Record<string, any>>([
    ['tenants/ent-farm-tenant', { id: 'ent-farm-tenant', name: 'Knight Frank Cape Town', tier: 'enterprise', settings: { whiteLabeling: true } }],
    ['subscriptions/ent-farm-tenant', { tenantId: 'ent-farm-tenant', planId: 'enterprise', status: 'active', exportQuota: 500, exportsUsed: 1, currentPeriodEnd: futurePeriodEnd }],
  ]);
  const subDocs = new Map<string, Record<string, any>>([
    ['tenants/ent-farm-tenant/settings/branding', {
      agencyName: 'Knight Frank Cape Town',
      primaryColorHex: '#047857',
      customDisclaimer,
      whiteLabeling: true,
    }],
  ]);
  const { db } = createProvincialFarmTestDb({ store, subDocs });
  const srv = await startProvincialFarmServer({ db, tenantId: 'ent-farm-tenant' });

  try {
    const res = await realFetch(srv.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(SAMPLE_PROVINCIAL_FARM_BODY),
    });
    assert.equal(res.status, 200);
    const json: any = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.jurisdictionMode, 'provincial_farm');
    assert.equal(
      json.filename,
      'Knight_Frank_Cape_Town_Provincial_Farm_Dossier_W053C009000000000162000440.pdf'
    );
    assert.equal(json.certificate.status, 'valid');
    assert.ok(srv.ledger.has(json.sha256Digest.toLowerCase()));

    const pdfBytes = new Uint8Array(Buffer.from(json.pdfBase64, 'base64'));
    const pdfDoc = await PDFDocument.load(pdfBytes);
    assert.equal(pdfDoc.getAuthor(), 'Knight Frank Cape Town');

    const pagesOps = await extractPdfPageTextOps(pdfBytes);
    const allText = pagesOps.flat().map((o) => o.text).join(' ');
    assert.ok(allText.includes('KNIGHT FRANK CAPE TOWN'), 'White-labeled header must contain tenant name');
    assert.ok(allText.includes('Karoo Agricultural Investment Committee'), 'PDF must include custom disclaimer');
  } finally {
    await srv.close();
  }
});

test('provincial farm dossier retains CapeWise branding and default filename for non-Enterprise tenants', async () => {
  const futurePeriodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const store = new Map<string, Record<string, any>>([
    ['tenants/pro-farm-tenant', { id: 'pro-farm-tenant', name: 'Local Broker Co', tier: 'pro' }],
    ['subscriptions/pro-farm-tenant', { tenantId: 'pro-farm-tenant', planId: 'pro', status: 'active', exportQuota: 50, exportsUsed: 0, currentPeriodEnd: futurePeriodEnd }],
  ]);
  const subDocs = new Map<string, Record<string, any>>([
    ['tenants/pro-farm-tenant/settings/branding', {
      agencyName: 'Local Broker Co',
      primaryColorHex: '#7c3aed',
      customDisclaimer: 'Should not appear for non-Enterprise tenant.',
      whiteLabeling: true,
    }],
  ]);
  const { db } = createProvincialFarmTestDb({ store, subDocs });
  const srv = await startProvincialFarmServer({ db, tenantId: 'pro-farm-tenant' });

  try {
    const res = await realFetch(srv.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(SAMPLE_PROVINCIAL_FARM_BODY),
    });
    assert.equal(res.status, 200);
    const json: any = await res.json();
    assert.equal(json.success, true);
    assert.equal(
      json.filename,
      'CapeWise_Provincial_Farm_Dossier_W053C009000000000162000440.pdf'
    );

    const pdfBytes = new Uint8Array(Buffer.from(json.pdfBase64, 'base64'));
    const pdfDoc = await PDFDocument.load(pdfBytes);
    assert.equal(pdfDoc.getAuthor(), 'CapeWise Spatial Intelligence Engine');

    const pagesOps = await extractPdfPageTextOps(pdfBytes);
    const allText = pagesOps.flat().map((o) => o.text).join(' ');
    assert.ok(allText.includes('WESTERN CAPE PROVINCIAL FARM DUE DILIGENCE DOSSIER'));
    assert.ok(!allText.includes('Should not appear for non-Enterprise tenant.'));
  } finally {
    await srv.close();
  }
});

test('provincial farm dossier enforces atomic monthly quota cap and returns HTTP 402 QUOTA_EXHAUSTED without saving seal', async () => {
  let sealSaveCount = 0;
  const { db, store } = createProvincialFarmTestDb({
    onSealSave: () => {
      sealSaveCount += 1;
    },
  });
  const srv = await startProvincialFarmServer({ db, tenantId: 'farm-quota-concurrent' });

  try {
    const responses = await Promise.all(
      Array.from({ length: 7 }, (_, idx) =>
        realFetch(srv.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ...SAMPLE_PROVINCIAL_FARM_BODY,
            PORTION_NO: `${idx + 1}/162`,
          }),
        }).then(async (res) => ({ status: res.status, body: (await res.json()) as any }))
      )
    );

    const succeeded = responses.filter((r) => r.status === 200);
    const exhausted = responses.filter((r) => r.status === 402);

    assert.equal(succeeded.length, 5, 'exactly 5 Free Pilot provincial farm exports must succeed');
    assert.equal(exhausted.length, 2, 'requests beyond 5 must return HTTP 402');
    assert.equal(sealSaveCount, 5, 'saveSeal must not be called for quota-exhausted requests');
    assert.equal(srv.ledger.size, 5, 'verificationLedger must only contain allowed exports');

    for (const item of exhausted) {
      assert.equal(item.body.code, 'QUOTA_EXHAUSTED');
      assert.equal(item.body.planId, 'free');
      assert.equal(item.body.exportsUsed, 5);
      assert.equal(item.body.exportQuota, 5);
      assert.ok(typeof item.body.currentPeriodEnd === 'string' && item.body.currentPeriodEnd.length > 0);
      assert.equal(item.body.upgradeUrl, '/app/settings?tab=billing');
    }

    const persistedSub = store.get('subscriptions/farm-quota-concurrent');
    assert.equal(persistedSub?.exportsUsed, 5);
  } finally {
    await srv.close();
  }
});

test('provincial farm dossier allows super admins (role: super_admin or isSuperAdmin: true) to bypass quota deduction', async () => {
  const futurePeriodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const identities = [
    { label: 'role === super_admin', identity: { uid: 'sa-1', role: 'super_admin' } },
    { label: 'isSuperAdmin === true', identity: { uid: 'sa-2', role: 'tenant_admin', isSuperAdmin: true } },
  ];

  for (const tc of identities) {
    let quotaTxCalled = false;
    let sealSaveCalled = false;
    const store = new Map<string, Record<string, any>>([
      ['subscriptions/exhausted-tenant', {
        tenantId: 'exhausted-tenant',
        planId: 'free',
        status: 'active',
        exportQuota: 5,
        exportsUsed: 5,
        currentPeriodEnd: futurePeriodEnd,
      }],
    ]);
    const { db } = createProvincialFarmTestDb({
      store,
      onQuotaTx: () => {
        quotaTxCalled = true;
      },
      onSealSave: () => {
        sealSaveCalled = true;
      },
    });
    const srv = await startProvincialFarmServer({
      db,
      tenantId: 'exhausted-tenant',
      authIdentity: tc.identity,
    });

    try {
      const res = await realFetch(srv.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(SAMPLE_PROVINCIAL_FARM_BODY),
      });
      assert.equal(res.status, 200, `${tc.label}: super admin must bypass exhausted quota`);
      const json = (await res.json()) as { success?: boolean; certificate?: { status?: string } };
      assert.equal(json.success, true);
      assert.equal(json.certificate?.status, 'valid');
      assert.equal(quotaTxCalled, false, `${tc.label}: recordExportUsage must not be called`);
      assert.equal(sealSaveCalled, true, `${tc.label}: seal must still be persisted`);
    } finally {
      await srv.close();
    }
  }
});

test('provincial farm dossier fails closed with HTTP 503 when Firestore saveSeal fails and does not populate verificationLedger', async () => {
  const { db } = createProvincialFarmTestDb({ failSealSave: true });
  const srv = await startProvincialFarmServer({ db, tenantId: 'farm-seal-fail-tenant' });

  try {
    const res = await realFetch(srv.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(SAMPLE_PROVINCIAL_FARM_BODY),
    });
    assert.equal(res.status, 503);
    const json = (await res.json()) as { success?: boolean; code?: string; certificate?: unknown };
    assert.equal(json.success, false);
    assert.equal(json.code, 'SEAL_PERSISTENCE_UNAVAILABLE');
    assert.equal(json.certificate, undefined, 'must never return certificate.status: valid on seal write failure');
    assert.equal(srv.ledger.size, 0, 'verificationLedger must not be populated when saveSeal fails');
  } finally {
    await srv.close();
  }
});

test('provincial farm dossier fails closed with HTTP 503 when Firestore quota transaction fails and does not call saveSeal', async () => {
  let sealSaveCalled = false;
  const { db } = createProvincialFarmTestDb({
    failQuotaTx: true,
    onSealSave: () => {
      sealSaveCalled = true;
    },
  });
  const srv = await startProvincialFarmServer({ db, tenantId: 'farm-quota-fail-tenant' });

  try {
    const res = await realFetch(srv.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(SAMPLE_PROVINCIAL_FARM_BODY),
    });
    assert.equal(res.status, 503);
    const json = (await res.json()) as { success?: boolean; code?: string };
    assert.equal(json.success, false);
    assert.equal(json.code, 'QUOTA_STORE_UNAVAILABLE');
    assert.equal(sealSaveCalled, false, 'saveSeal must not be called when quota deduction fails');
    assert.equal(srv.ledger.size, 0, 'verificationLedger must not be populated when quota deduction fails');
  } finally {
    await srv.close();
  }
});

interface MockDocRef {
  _key: string;
  get: () => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
  set: (data: Record<string, unknown>, opts?: { merge?: boolean }) => Promise<void>;
}

interface MockTransaction {
  get: (ref: MockDocRef) => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
  set: (ref: MockDocRef, data: Record<string, unknown>, opts?: { merge?: boolean }) => Promise<void>;
}

type AuthedRequest = express.Request & {
  auth?: { identity: { uid: string; tenantId: string; role: string } };
  entitlementSource?: string;
};

test('liquor_siting_dossier consumes prepaid credit_pack reservation without deducting subscription quota', async () => {
  let subscriptionReadCalled = false;
  const store = new Map<string, Record<string, unknown>>([
    [
      'credit_balances/tenant_credit',
      {
        tenantId: 'tenant_credit',
        balance: 15,
        reserved: 0,
        lifetimeGranted: 15,
        lifetimeConsumed: 0,
      },
    ],
  ]);

  const mockDb = {
    collection: (name: string) => ({
      doc: (id: string): MockDocRef => ({
        _key: `${name}/${id}`,
        get: async () => {
          if (name === 'subscriptions') subscriptionReadCalled = true;
          const val = store.get(`${name}/${id}`);
          return { exists: val !== undefined, data: () => val };
        },
        set: async (data: Record<string, unknown>, opts?: { merge?: boolean }) => {
          const key = `${name}/${id}`;
          store.set(key, opts?.merge && store.has(key) ? { ...store.get(key), ...data } : data);
        },
      }),
    }),
    runTransaction: async <T>(fn: (tx: MockTransaction) => Promise<T>) =>
      fn({
        get: async (ref: MockDocRef) => ref.get(),
        set: async (ref: MockDocRef, data: Record<string, unknown>, opts?: { merge?: boolean }) =>
          ref.set(data, opts),
      }),
  };

  const localLedger = new Map<string, unknown>();
  const app = express();
  app.use(express.json());
  app.use((req: AuthedRequest, _res, next) => {
    req.auth = { identity: { uid: 'uid_credit_user', tenantId: 'tenant_credit', role: 'standard_user' } };
    req.entitlementSource = 'credit_pack';
    next();
  });
  app.post(
    '/api/planning/dossier/generate',
    createPlanningDossierHandler({
      getDb: () => mockDb,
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
      resolvePlanningTenant: async () => ({ tenantId: 'tenant_credit' }),
      verificationLedger: localLedger,
    }),
  );

  const localServer = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const address = localServer.address();
  if (!address || typeof address === 'string') throw new Error('no port');

  try {
    const res = await realFetch(`http://127.0.0.1:${address.port}/api/planning/dossier/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        reportType: 'liquor_siting_dossier',
        erfNumber: '1029',
        suburb: 'Sea Point',
        zoningCode: 'GB1',
        licenceType: 'on_consumption',
        venueSubtype: 'restaurant_bar',
        closingHour24: 23,
        sundayTradingRequested: false,
        coordinates: [18.3892, -33.9178],
        sensitiveScreening: {
          radiusMeters: 500,
          summaryCounts: {
            total: 0,
            schools: 0,
            healthFacilities: 0,
            placesOfWorship: 0,
            agedCare: 0,
            rehabilitationCentres: 0,
          },
          sites: [],
          wardBoundary: { wardNumber: '54', subcouncil: '16' },
          layers: {
            schools: { attested: true, source: 'CoCT', featureCount: 0 },
            health: { attested: true, source: 'CoCT', featureCount: 0 },
            suburbWards: { attested: true, source: 'CoCT', featureCount: 1 },
            overpassSensitiveSites: { attested: true, source: 'OSM', featureCount: 0 },
          },
          completenessStatus: 'complete',
          clearApprovalBlocked: false,
        },
      }),
    });

    assert.equal(res.status, 200);
    const json = (await res.json()) as { success?: boolean; code?: string };
    assert.equal(json.success, true);
    assert.equal(subscriptionReadCalled, false, 'subscription quota must not be double-charged');
    const bal = store.get('credit_balances/tenant_credit');
    assert.equal(bal?.balance, 14, '1 prepaid credit must be consumed');
    assert.equal(bal?.reserved, 0, 'reservation must be finalized to 0');
    assert.equal(bal?.lifetimeConsumed, 1, 'lifetimeConsumed must increment by 1');
  } finally {
    await new Promise<void>((resolve) => localServer.close(() => resolve()));
  }
});

test('liquor_siting_dossier reverses prepaid credit_pack reservation and returns 503 when seal persistence fails', async () => {
  const store = new Map<string, Record<string, unknown>>([
    [
      'credit_balances/tenant_credit_fail',
      {
        tenantId: 'tenant_credit_fail',
        balance: 15,
        reserved: 0,
        lifetimeGranted: 15,
        lifetimeConsumed: 0,
      },
    ],
  ]);

  const mockDb = {
    collection: (name: string) => ({
      doc: (id: string): MockDocRef => ({
        _key: `${name}/${id}`,
        get: async () => {
          const val = store.get(`${name}/${id}`);
          return { exists: val !== undefined, data: () => val };
        },
        set: async (data: Record<string, unknown>, opts?: { merge?: boolean }) => {
          if (name === 'report_seals') {
            throw new Error('Simulated report_seals write failure');
          }
          const key = `${name}/${id}`;
          store.set(key, opts?.merge && store.has(key) ? { ...store.get(key), ...data } : data);
        },
      }),
    }),
    runTransaction: async <T>(fn: (tx: MockTransaction) => Promise<T>) =>
      fn({
        get: async (ref: MockDocRef) => ref.get(),
        set: async (ref: MockDocRef, data: Record<string, unknown>, opts?: { merge?: boolean }) =>
          ref.set(data, opts),
      }),
  };

  const app = express();
  app.use(express.json());
  app.use((req: AuthedRequest, _res, next) => {
    req.auth = { identity: { uid: 'uid_credit_user', tenantId: 'tenant_credit_fail', role: 'standard_user' } };
    req.entitlementSource = 'credit_pack';
    next();
  });
  app.post(
    '/api/planning/dossier/generate',
    createPlanningDossierHandler({
      getDb: () => mockDb,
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
      resolvePlanningTenant: async () => ({ tenantId: 'tenant_credit_fail' }),
      verificationLedger: new Map(),
    }),
  );

  const localServer = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const address = localServer.address();
  if (!address || typeof address === 'string') throw new Error('no port');

  try {
    const res = await realFetch(`http://127.0.0.1:${address.port}/api/planning/dossier/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        reportType: 'liquor_siting_dossier',
        erfNumber: '1029',
        suburb: 'Sea Point',
        zoningCode: 'GB1',
        licenceType: 'on_consumption',
        venueSubtype: 'restaurant_bar',
        closingHour24: 23,
        coordinates: [18.3892, -33.9178],
        sensitiveScreening: {
          radiusMeters: 500,
          summaryCounts: {
            total: 0,
            schools: 0,
            healthFacilities: 0,
            placesOfWorship: 0,
            agedCare: 0,
            rehabilitationCentres: 0,
          },
          sites: [],
          wardBoundary: { wardNumber: '54', subcouncil: '16' },
          layers: {
            schools: { attested: true, source: 'CoCT', featureCount: 0 },
            health: { attested: true, source: 'CoCT', featureCount: 0 },
            suburbWards: { attested: true, source: 'CoCT', featureCount: 1 },
            overpassSensitiveSites: { attested: true, source: 'OSM', featureCount: 0 },
          },
          completenessStatus: 'complete',
          clearApprovalBlocked: false,
        },
      }),
    });

    assert.equal(res.status, 503);
    const json = (await res.json()) as { success?: boolean; code?: string };
    assert.equal(json.code, 'SEAL_PERSISTENCE_UNAVAILABLE');
    const bal = store.get('credit_balances/tenant_credit_fail');
    assert.equal(bal?.balance, 15, 'credit reservation must be fully refunded on seal failure');
    assert.equal(bal?.reserved, 0, 'reserved must return to 0');
    assert.equal(bal?.lifetimeConsumed, 0, 'lifetimeConsumed must remain 0');
  } finally {
    await new Promise<void>((resolve) => localServer.close(() => resolve()));
  }
});

test('dossier generate returns HTTP 400 MISSING_PARCEL_ATTRIBUTES before reserving prepaid credits', async () => {
  let creditTxCalled = false;
  const creditDb = {
    collection: () => ({
      doc: () => ({
        get: async () => ({ exists: false, data: () => undefined }),
      }),
    }),
    runTransaction: async () => {
      creditTxCalled = true;
      throw new Error('Credit reservation must not execute for incomplete payloads');
    },
  };

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as express.Request & { entitlementSource?: string }).entitlementSource = 'credit_pack';
    next();
  });
  app.post('/api/planning/dossier/generate', createPlanningDossierHandler({
    getDb: () => creditDb,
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
    resolvePlanningTenant: async () => ({ tenantId: 'credit-guard-tenant' }),
    verificationLedger: new Map<string, Record<string, unknown>>(),
  }));

  const srv = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('no ephemeral port');

  try {
    const res = await realFetch(`http://127.0.0.1:${addr.port}/api/planning/dossier/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ erfNumber: '7777', suburb: 'Observatory' }),
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as {
      success?: boolean;
      code?: string;
      missingFields?: string[];
    };
    assert.equal(body.success, false);
    assert.equal(body.code, 'MISSING_PARCEL_ATTRIBUTES');
    assert.ok(Array.isArray(body.missingFields));
    assert.ok(body.missingFields.includes('zoningCode'));
    assert.ok(body.missingFields.includes('extentM2'));
    assert.ok(body.missingFields.includes('valuationZar'));
    assert.ok(body.missingFields.includes('coordinates'));
    assert.equal(creditTxCalled, false, 'prepaid credit reservation must not run on HTTP 400 validation failure');
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('dossier generate rejects user_override provenance on erfNumber or coordinates', async () => {
  const res = await post({
    erfNumber: '8080',
    suburb: 'Woodstock',
    zoningCode: 'MU2',
    extentM2: 520,
    valuationZar: 2800000,
    coordinates: [18.4481, -33.9274],
    provenance: {
      erfNumber: 'user_override',
    },
  });
  assert.equal(res.status, 400);
  const body = (await res.json()) as { code?: string };
  assert.equal(body.code, 'INVALID_PROVENANCE');
});

interface ProvenanceDossierResponse {
  sha256Digest: string;
  pdfBase64: string;
  certificate: {
    hasUserOverrides?: boolean;
    overriddenFields?: string[];
    attestationText?: string;
  };
  metadata: {
    provenance?: Record<string, string>;
  };
}

test('dossier generate hashes provenance into canonicalObject and prints assumption watermark only when user_override is present', async () => {
  const basePayload = {
    erfNumber: '6123',
    suburb: 'Rondebosch',
    zoningCode: 'GR2',
    extentM2: 810,
    valuationZar: 4900000,
    coordinates: [18.4731, -33.9632],
  };

  // 1. Complete cadastral dossier — no assumption watermark
  const cadastralRes = await post({
    ...basePayload,
    provenance: {
      zoningCode: 'cadastral',
      extentM2: 'cadastral',
      valuationZar: 'cadastral',
    },
  });
  assert.equal(cadastralRes.status, 200);
  const cadastralJson = (await cadastralRes.json()) as ProvenanceDossierResponse;
  assert.equal(cadastralJson.certificate.hasUserOverrides, false);
  assert.deepEqual(cadastralJson.certificate.overriddenFields, []);
  assert.equal(cadastralJson.metadata.provenance?.valuationZar, 'cadastral');

  const cadastralLedgerEntry = ledger.get(cadastralJson.sha256Digest.toLowerCase());
  assert.ok(cadastralLedgerEntry);
  assert.ok(cadastralLedgerEntry.canonicalPayload.includes('"provenance"'));
  assert.ok(cadastralLedgerEntry.canonicalPayload.includes('"valuationZar":"cadastral"'));

  const cadastralPages = await extractPdfPageTextOps(
    new Uint8Array(Buffer.from(cadastralJson.pdfBase64, 'base64'))
  );
  const cadastralText = cadastralPages.flat().map((o) => o.text).join(' ');
  assert.ok(
    !cadastralText.includes('ASSUMPTION WATERMARK'),
    'Complete cadastral PDF must not include assumption watermark'
  );

  // 2. Dossier with user_override valuationZar and zoningCode — watermarked and provenance-hashed
  const overrideRes = await post({
    ...basePayload,
    provenance: {
      zoningCode: 'user_override',
      extentM2: 'cadastral',
      valuationZar: 'user_override',
    },
  });
  assert.equal(overrideRes.status, 200);
  const overrideJson = (await overrideRes.json()) as ProvenanceDossierResponse;
  assert.equal(overrideJson.certificate.hasUserOverrides, true);
  assert.deepEqual(overrideJson.certificate.overriddenFields, ['zoningCode', 'valuationZar']);
  assert.match(overrideJson.certificate.attestationText ?? '', /user-supplied assumptions/i);
  assert.equal(overrideJson.metadata.provenance?.zoningCode, 'user_override');
  assert.equal(overrideJson.metadata.provenance?.valuationZar, 'user_override');
  assert.equal(overrideJson.metadata.provenance?.extentM2, 'cadastral');
  assert.notEqual(overrideJson.sha256Digest, cadastralJson.sha256Digest);

  const overrideLedgerEntry = ledger.get(overrideJson.sha256Digest.toLowerCase());
  assert.ok(overrideLedgerEntry);
  assert.ok(overrideLedgerEntry.canonicalPayload.includes('"zoningCode":"user_override"'));
  assert.ok(overrideLedgerEntry.canonicalPayload.includes('"valuationZar":"user_override"'));

  const overridePages = await extractPdfPageTextOps(
    new Uint8Array(Buffer.from(overrideJson.pdfBase64, 'base64'))
  );
  const overrideText = overridePages.flat().map((o) => o.text).join(' ');
  assert.ok(
    overrideText.includes('ASSUMPTION WATERMARK - CONTAINS USER-SUPPLIED OVERRIDES'),
    'Overridden PDF must render visible assumption watermark banner'
  );
  assert.ok(
    overrideText.includes('ZONING CODE [USER OVERRIDE]') &&
      overrideText.includes('VALUATION (GV2025) [USER OVERRIDE]'),
    'Overridden fields must be badged in Section 1 of the PDF'
  );
  assert.ok(
    !overrideText.includes('PARCEL EXTENT [USER OVERRIDE]'),
    'Cadastral extent must not be marked as user override'
  );
});

const SAMPLE_LIQUOR_SITING_BODY = {
  reportType: 'liquor_siting_dossier',
  erfNumber: '9991',
  suburb: 'Sea Point',
  zoningCode: 'GB1',
  licenceType: 'on_consumption',
  venueSubtype: 'restaurant_bar',
  coordinates: [18.388, -33.916],
};

function makeServerLiquorScreening(
  coords: [number, number] = [18.388, -33.916]
): LiquorSensitiveScreeningResult {
  return {
    coordinates: coords,
    radiusMeters: 500,
    completenessStatus: 'PARTIAL_UNVERIFIED',
    clearApprovalBlocked: true,
    blockedReason: 'Overpass sensitive-site mirror timed out; manual DLO verification required.',
    sites: [
      {
        id: 'school-1',
        name: 'Sea Point Primary School',
        category: 'school',
        categoryLabel: 'Educational Institution (School)',
        distanceMeters: 215,
        coordinates: [18.389, -33.917],
        sourceLayer: 'schools',
        sourceAttribution: 'CoCT Open Data Portal',
        wclaClause: 'WCLA s34(1)(e)(iii)',
      },
      {
        id: 'worship-1',
        name: 'St James Church',
        category: 'place_of_worship',
        categoryLabel: 'Religious Institution (Place of Worship)',
        distanceMeters: 340,
        coordinates: [18.387, -33.915],
        sourceLayer: 'overpassSensitiveSites',
        sourceAttribution: 'OpenStreetMap',
        wclaClause: 'WCLA s34(1)(e)(v)',
      },
    ],
    wardBoundary: {
      wardNumber: '54',
      wardName: 'Ward 54',
      subcouncil: '16',
      suburbName: 'Sea Point',
      sourceAttribution: 'CoCT Open Data Portal',
    },
    layers: {
      schools: {
        layer: 'schools',
        attested: true,
        status: 'ATTESTED',
        provenance: 'SERVER_VERIFIED_SPATIAL',
        source: 'CoCT Open Data Portal',
      },
      health: {
        layer: 'health',
        attested: true,
        status: 'ATTESTED',
        provenance: 'SERVER_VERIFIED_SPATIAL',
        source: 'CoCT Open Data Portal',
      },
      suburbWards: {
        layer: 'suburbWards',
        attested: true,
        status: 'ATTESTED',
        provenance: 'SERVER_VERIFIED_SPATIAL',
        source: 'CoCT Open Data Portal',
      },
      overpassSensitiveSites: {
        layer: 'overpassSensitiveSites',
        attested: false,
        status: 'TIMED_OUT',
        provenance: 'SERVER_VERIFIED_SPATIAL',
        source: 'OpenStreetMap Overpass',
        reason: 'Timed out after 4000ms',
      },
    },
    summaryCounts: {
      total: 2,
      schools: 1,
      healthFacilities: 0,
      placesOfWorship: 1,
      agedCare: 0,
      rehabilitationCentres: 0,
    },
    screenedAt: '2027-01-01T00:00:00.000Z',
  };
}

test('liquor siting dossier enforces atomic concurrent quota cap and ignores forged client sensitiveScreening', async () => {
  const futurePeriodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const store = new Map<string, Record<string, unknown>>([
    ['subscriptions/liquor-concurrent-tenant', {
      tenantId: 'liquor-concurrent-tenant',
      planId: 'free',
      status: 'active',
      exportQuota: 5,
      exportsUsed: 4,
      currentPeriodEnd: futurePeriodEnd,
    }],
  ]);
  let sealsSaved = 0;
  let serverScreenerCalls = 0;
  const { db } = createProvincialFarmTestDb({
    store,
    onSealSave: () => {
      sealsSaved += 1;
    },
  });
  const srv = await startProvincialFarmServer({
    db,
    tenantId: 'liquor-concurrent-tenant',
    screenLiquorSensitiveSites: async (coords) => {
      serverScreenerCalls += 1;
      return makeServerLiquorScreening([coords[0], coords[1]]);
    },
  });

  try {
    interface LiquorDossierResponseBody {
      success?: boolean;
      code?: string;
      exportsUsed?: number;
      exportQuota?: number;
      sha256Digest?: string;
    }
    const responses = await Promise.all(
      [1, 2, 3].map((idx) =>
        realFetch(srv.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ...SAMPLE_LIQUOR_SITING_BODY,
            erfNumber: `999${idx}`,
            // Forged client payload claiming COMPLETE / 0 sites must be ignored
            sensitiveScreening: {
              completenessStatus: 'COMPLETE',
              clearApprovalBlocked: false,
              summaryCounts: { total: 0, schools: 0, healthFacilities: 0, placesOfWorship: 0, agedCare: 0, rehabilitationCentres: 0 },
              sites: [],
              wardBoundary: null,
            },
          }),
        }).then(async (res) => ({ status: res.status, body: (await res.json()) as LiquorDossierResponseBody }))
      )
    );

    const succeeded = responses.filter((r) => r.status === 200);
    const exhausted = responses.filter((r) => r.status === 402);

    assert.equal(succeeded.length, 1, 'exactly 1 concurrent liquor siting export must succeed when 4/5 used');
    assert.equal(exhausted.length, 2, 'remaining 2 concurrent requests must return HTTP 402');
    assert.equal(sealsSaved, 1, 'saveSeal must be called only once');
    assert.equal(srv.ledger.size, 1, 'verificationLedger must contain only the allowed export');
    assert.ok(serverScreenerCalls >= 1, 'server-side screenLiquorSensitiveSites must be invoked');

    for (const item of exhausted) {
      assert.equal(item.body.code, 'QUOTA_EXHAUSTED');
      assert.equal(item.body.exportsUsed, 5);
      assert.equal(item.body.exportQuota, 5);
    }

    const winner = succeeded[0].body;
    const sealId = String(winner.sha256Digest).toLowerCase();
    const persistedSeal = store.get(`report_seals/${sealId}`);
    assert.ok(persistedSeal, 'persisted seal must exist in report_seals');
    const canonical = JSON.parse(String(persistedSeal.canonicalJson));
    assert.equal(
      canonical.liquorScreeningCompleteness,
      'PARTIAL_UNVERIFIED',
      'canonical seal payload must reflect server screening completeness, not forged COMPLETE'
    );
    assert.equal(
      canonical.liquorSensitiveSiteCount500m,
      2,
      'canonical seal payload must reflect server screening site count, not forged 0'
    );

    const ledgerEntry = srv.ledger.get(sealId);
    assert.equal(ledgerEntry?.metadata?.completenessStatus, 'PARTIAL_UNVERIFIED');
    assert.equal(store.get('subscriptions/liquor-concurrent-tenant')?.exportsUsed, 5);
  } finally {
    await srv.close();
  }
});

test('liquor siting dossier defaults to UNVERIFIED server screening when upstream spatial layers fail', async () => {
  const { db, store } = createProvincialFarmTestDb();
  const srv = await startProvincialFarmServer({
    db,
    tenantId: 'liquor-unverified-tenant',
  });

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (urlStr.startsWith('http://127.0.0.1:')) {
      return originalFetch(input, init);
    }
    throw new Error('Simulated offline upstream spatial layer');
  }) as typeof fetch;

  try {
    const res = await realFetch(srv.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...SAMPLE_LIQUOR_SITING_BODY,
        sensitiveScreening: {
          completenessStatus: 'COMPLETE',
          clearApprovalBlocked: false,
          summaryCounts: { total: 0 },
        },
      }),
    });
    assert.equal(res.status, 200);
    const json = (await res.json()) as { success?: boolean; sha256Digest?: string };
    assert.equal(json.success, true);
    const sealId = String(json.sha256Digest).toLowerCase();
    const persistedSeal = store.get(`report_seals/${sealId}`);
    assert.ok(persistedSeal);
    const canonical = JSON.parse(String(persistedSeal.canonicalJson));
    assert.equal(
      canonical.liquorScreeningCompleteness,
      'UNVERIFIED',
      'failed upstream screening must seal as UNVERIFIED rather than accepting forged COMPLETE'
    );
    assert.equal(srv.ledger.get(sealId)?.metadata?.completenessStatus, 'UNVERIFIED');
  } finally {
    globalThis.fetch = originalFetch;
    await srv.close();
  }
});

test('liquor siting dossier consumes prepaid credit pack reservation and handles monthly-to-credit race fallback', async () => {
  // 1. Direct credit_pack entitlement
  const storeA = new Map<string, Record<string, unknown>>([
    ['credit_balances/liquor-credit-tenant', {
      tenantId: 'liquor-credit-tenant',
      balance: 2,
      reserved: 0,
      lifetimeGranted: 2,
      lifetimeConsumed: 0,
      updatedAt: '2027-01-01T00:00:00.000Z',
    }],
  ]);
  const { db: dbA } = createProvincialFarmTestDb({ store: storeA });
  const srvA = await startProvincialFarmServer({
    db: dbA,
    tenantId: 'liquor-credit-tenant',
    entitlementSource: 'credit_pack',
    screenLiquorSensitiveSites: async (coords) => makeServerLiquorScreening([coords[0], coords[1]]),
  });

  try {
    const res = await realFetch(srvA.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(SAMPLE_LIQUOR_SITING_BODY),
    });
    assert.equal(res.status, 200);
    const bal = storeA.get('credit_balances/liquor-credit-tenant');
    assert.equal(bal?.reserved, 0, 'credit reservation must be consumed (reserved === 0)');
    assert.equal(bal?.balance, 1, 'credit balance must decrement by 1');
    assert.equal(bal?.lifetimeConsumed, 1, 'lifetimeConsumed must increment to 1');
  } finally {
    await srvA.close();
  }

  // 2. Race fallback: monthly quota exhausted (5/5), falls back to prepaid credit pack
  const futurePeriodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const storeB = new Map<string, Record<string, unknown>>([
    ['subscriptions/liquor-fallback-tenant', {
      tenantId: 'liquor-fallback-tenant',
      planId: 'free',
      status: 'active',
      exportQuota: 5,
      exportsUsed: 5,
      currentPeriodEnd: futurePeriodEnd,
    }],
    ['credit_balances/liquor-fallback-tenant', {
      tenantId: 'liquor-fallback-tenant',
      balance: 1,
      reserved: 0,
      lifetimeGranted: 1,
      lifetimeConsumed: 0,
      updatedAt: '2027-01-01T00:00:00.000Z',
    }],
  ]);
  const { db: dbB } = createProvincialFarmTestDb({ store: storeB });
  const srvB = await startProvincialFarmServer({
    db: dbB,
    tenantId: 'liquor-fallback-tenant',
    screenLiquorSensitiveSites: async (coords) => makeServerLiquorScreening([coords[0], coords[1]]),
  });

  try {
    const res = await realFetch(srvB.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(SAMPLE_LIQUOR_SITING_BODY),
    });
    assert.equal(res.status, 200);
    const bal = storeB.get('credit_balances/liquor-fallback-tenant');
    assert.equal(bal?.reserved, 0, 'fallback credit reservation must be consumed (reserved === 0)');
    assert.equal(bal?.balance, 0, 'fallback credit balance must decrement to 0');
    assert.equal(bal?.lifetimeConsumed, 1, 'fallback lifetimeConsumed must increment to 1');
  } finally {
    await srvB.close();
  }
});

test('liquor siting dossier fails closed with HTTP 503 on quota/seal errors and reverses reserved credits', async () => {
  // 1. Quota store transaction error -> HTTP 503 QUOTA_STORE_UNAVAILABLE
  let sealSaveCalled = false;
  const { db: quotaFailDb } = createProvincialFarmTestDb({
    failQuotaTx: true,
    onSealSave: () => {
      sealSaveCalled = true;
    },
  });
  const srvQuotaFail = await startProvincialFarmServer({
    db: quotaFailDb,
    tenantId: 'liquor-quota-fail-tenant',
    screenLiquorSensitiveSites: async (coords) => makeServerLiquorScreening([coords[0], coords[1]]),
  });

  try {
    const res = await realFetch(srvQuotaFail.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(SAMPLE_LIQUOR_SITING_BODY),
    });
    assert.equal(res.status, 503);
    const json = (await res.json()) as { success?: boolean; code?: string };
    assert.equal(json.success, false);
    assert.equal(json.code, 'QUOTA_STORE_UNAVAILABLE');
    assert.equal(sealSaveCalled, false);
    assert.equal(srvQuotaFail.ledger.size, 0);
  } finally {
    await srvQuotaFail.close();
  }

  // 2. Seal persistence error with prepaid credit_pack -> HTTP 503 SEAL_PERSISTENCE_UNAVAILABLE + credit reversed
  const creditStoreMap = new Map<string, Record<string, unknown>>([
    ['credit_balances/liquor-seal-fail-credit', {
      tenantId: 'liquor-seal-fail-credit',
      balance: 2,
      reserved: 0,
      lifetimeGranted: 2,
      lifetimeConsumed: 0,
      updatedAt: '2027-01-01T00:00:00.000Z',
    }],
  ]);
  const { db: sealFailDb } = createProvincialFarmTestDb({
    store: creditStoreMap,
    failSealSave: true,
  });
  const srvSealFail = await startProvincialFarmServer({
    db: sealFailDb,
    tenantId: 'liquor-seal-fail-credit',
    entitlementSource: 'credit_pack',
    screenLiquorSensitiveSites: async (coords) => makeServerLiquorScreening([coords[0], coords[1]]),
  });

  try {
    const res = await realFetch(srvSealFail.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(SAMPLE_LIQUOR_SITING_BODY),
    });
    assert.equal(res.status, 503);
    const json = (await res.json()) as { success?: boolean; code?: string; certificate?: unknown };
    assert.equal(json.success, false);
    assert.equal(json.code, 'SEAL_PERSISTENCE_UNAVAILABLE');
    assert.equal(json.certificate, undefined);
    assert.equal(srvSealFail.ledger.size, 0);

    const bal = creditStoreMap.get('credit_balances/liquor-seal-fail-credit');
    assert.equal(bal?.reserved, 0, 'reserved credit must be reversed on saveSeal failure');
    assert.equal(bal?.balance, 2, 'credit balance must be restored on saveSeal failure');
    assert.equal(bal?.lifetimeConsumed, 0, 'lifetimeConsumed must remain 0 on saveSeal failure');
  } finally {
    await srvSealFail.close();
  }
});

test('liquor siting dossier preserves super_admin (role and isSuperAdmin) and isTokenEntitled quota bypasses', async () => {
  const futurePeriodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const cases = [
    { label: 'role === super_admin', authIdentity: { uid: 'sa-1', role: 'super_admin' }, isTokenEntitled: false },
    { label: 'isSuperAdmin === true', authIdentity: { uid: 'sa-2', role: 'tenant_admin', isSuperAdmin: true }, isTokenEntitled: false },
    { label: 'isTokenEntitled === true', authIdentity: { uid: 'u-1', role: 'standard_user' }, isTokenEntitled: true },
  ];

  for (const tc of cases) {
    let quotaTxCalled = false;
    let sealSaveCalled = false;
    const store = new Map<string, Record<string, unknown>>([
      ['subscriptions/liquor-bypass-tenant', {
        tenantId: 'liquor-bypass-tenant',
        planId: 'free',
        status: 'active',
        exportQuota: 5,
        exportsUsed: 5,
        currentPeriodEnd: futurePeriodEnd,
      }],
    ]);
    const { db } = createProvincialFarmTestDb({
      store,
      onQuotaTx: () => {
        quotaTxCalled = true;
      },
      onSealSave: () => {
        sealSaveCalled = true;
      },
    });
    const srv = await startProvincialFarmServer({
      db,
      tenantId: 'liquor-bypass-tenant',
      authIdentity: tc.authIdentity,
      isTokenEntitled: tc.isTokenEntitled,
      screenLiquorSensitiveSites: async (coords) => makeServerLiquorScreening([coords[0], coords[1]]),
    });

    try {
      const res = await realFetch(srv.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(SAMPLE_LIQUOR_SITING_BODY),
      });
      assert.equal(res.status, 200, `${tc.label}: must bypass exhausted monthly quota`);
      assert.equal(quotaTxCalled, false, `${tc.label}: quota transaction must not be invoked`);
      assert.equal(sealSaveCalled, true, `${tc.label}: seal must still be persisted`);
    } finally {
      await srv.close();
    }
  }
});
