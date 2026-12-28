/**
 * ============================================================
 * FILE: scripts/report-seal-verification-routes.test.ts
 * PURPOSE:
 *   Real HTTP integration test suite for the three public report and dossier
 *   verification routes:
 *     - GET  /api/reports/verify/:sealId
 *     - POST /api/reports/verify/:sealId/artifact
 *     - GET  /api/planning/dossier/verify/:sha256
 *
 * RESPONSIBILITIES:
 *   - Spin up an Express server on an ephemeral 127.0.0.1 port and send real HTTP requests
 *   - Verify public unauthenticated access across all three endpoints
 *   - Verify expired-seal enforcement (status: 'expired') on GET and POST
 *   - Verify 500 error redaction (no raw err.message / detail field leaked)
 *   - Verify zero internal PBI-042 tokens or tenant PII in live HTTP responses
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Replaced no-op object literal assertions with real HTTP route tests.
 * ============================================================
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import express from 'express';
import type { Server } from 'node:http';
import {
  handleReportVerification,
  handleArtifactVerification,
  type ReportVerificationDeps,
} from '../src/services/reports/ReportVerificationService.ts';
import {
  DossierVerificationLedger,
  resolveDossierVerificationRecord,
} from '../src/server/routes/dossierVerificationLedger.ts';
import type { ReportSealRecord } from '../src/services/reports/types.ts';

const SAMPLE_PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n');
const TAMPERED_PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Tampered >>\nendobj\n');

const VALID_SHA256 = crypto.createHash('sha256').update('valid-seal-payload').digest('hex').toLowerCase();
const EXPIRED_SHA256 = crypto.createHash('sha256').update('expired-seal-payload').digest('hex').toLowerCase();
const LEGACY_SHA256 = crypto.createHash('sha256').update('legacy-seal-payload').digest('hex').toLowerCase();
const DOSSIER_SHA256 = crypto.createHash('sha256').update('dossier-ledger-payload').digest('hex').toLowerCase();

const SAMPLE_PDF_SHA256 = crypto.createHash('sha256').update(SAMPLE_PDF_BYTES).digest('hex').toLowerCase();
const TAMPERED_PDF_SHA256 = crypto.createHash('sha256').update(TAMPERED_PDF_BYTES).digest('hex').toLowerCase();

const VALID_SEAL: ReportSealRecord = {
  id: VALID_SHA256,
  shortCode: 'CW-11223344',
  parcelId: 'C01600070000102900000',
  erfNumber: '1029',
  allotmentArea: 'Camps Bay',
  valuationZar: 9_500_000,
  monthlyRatesZar: 5_127,
  zoningCode: 'SR1',
  coordinates: [18.4241, -33.9249],
  tenantId: 'tenant-private-secret-id',
  generatedByUserId: 'firebase-uid-private-secret',
  generatedAt: '2026-06-15T10:00:00.000Z',
  expiresAt: '2099-12-31T23:59:59.000Z',
  reportType: 'feasibility_dossier',
  canonicalJson: JSON.stringify({
    erfNumber: '1029',
    zoningCode: 'SR1',
    ownerName: 'Private Owner Name',
  }),
  pdfBinarySha256: SAMPLE_PDF_SHA256,
};

const EXPIRED_SEAL: ReportSealRecord = {
  ...VALID_SEAL,
  id: EXPIRED_SHA256,
  shortCode: 'CW-EE001122',
  generatedAt: '2025-01-15T10:00:00.000Z',
  expiresAt: '2025-06-01T00:00:00.000Z',
};

const LEGACY_SEAL: ReportSealRecord = {
  ...VALID_SEAL,
  id: LEGACY_SHA256,
  shortCode: 'CW-55667788',
  expiresAt: null,
  pdfBinarySha256: undefined,
};

let server: Server | undefined;
let baseUrl = '';
const dossierLedger = new DossierVerificationLedger();

before(async () => {
  dossierLedger.set(DOSSIER_SHA256, {
    sha256Digest: DOSSIER_SHA256,
    dossierId: 'dossier-erf-1029',
    tenantId: 'tenant-private-secret-id',
    createdAt: '2026-06-15T10:00:00.000Z',
    metadata: { erfNumber: '1029', suburb: 'Camps Bay', zoningCode: 'SR1' },
  });

  const sealMap = new Map<string, ReportSealRecord>([
    [VALID_SEAL.id, VALID_SEAL],
    [VALID_SEAL.shortCode, VALID_SEAL],
    [EXPIRED_SEAL.id, EXPIRED_SEAL],
    [EXPIRED_SEAL.shortCode, EXPIRED_SEAL],
    [LEGACY_SEAL.id, LEGACY_SEAL],
    [LEGACY_SEAL.shortCode, LEGACY_SEAL],
  ]);

  const deps: ReportVerificationDeps = {
    getSeal: async (idOrShortCode: string) => {
      if (idOrShortCode === 'CW-50050050') {
        throw new Error('SECRET_DB_CONNECTION_STRING_LEAK_TEST');
      }
      return sealMap.get(idOrShortCode) ?? null;
    },
  };

  const app = express();
  app.use(express.json());

  app.get('/api/reports/verify/:sealId', async (req, res) => {
    await handleReportVerification(req, res, deps);
  });

  app.post('/api/reports/verify/:sealId/artifact', async (req, res) => {
    await handleArtifactVerification(req, res, deps);
  });

  app.get('/api/planning/dossier/verify/:sha256', async (req, res) => {
    const digest = String(req.params.sha256 || '').toLowerCase().trim();
    if (!digest || digest.length < 8) {
      res.status(400).json({
        success: false,
        error: 'Valid SHA-256 digest parameter required',
        code: 'INVALID_DIGEST',
      });
      return;
    }

    const match = await resolveDossierVerificationRecord(digest, {
      ledger: dossierLedger,
      getDb: () => undefined,
    });

    if (!match) {
      res.status(404).json({
        status: 'unregistered',
        sha256Digest: digest,
        dossierId: 'unregistered',
        verifiedAt: new Date().toISOString(),
        payloadFingerprint: 'none',
        attestationText: 'Digest not registered in CapeWise cryptographic registry.',
      });
      return;
    }

    res.json({
      status: 'valid',
      sha256Digest: match.sha256Digest,
      dossierId: match.dossierId,
      verifiedAt: new Date().toISOString(),
      payloadFingerprint: match.sha256Digest.slice(0, 16),
      attestationText: 'Cryptographically verified against immutable ledger',
      metadata: match.metadata,
    });
  });

  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind ephemeral port for verification routes test');
  }
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
  }
});

test('GET /api/reports/verify/:sealId returns sanitized metadata without PBI-042 or PII', async () => {
  const res = await fetch(`${baseUrl}/api/reports/verify/${VALID_SEAL.shortCode}`);
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(!text.includes('PBI-042'), `Response must not leak PBI-042: ${text}`);
  assert.ok(!text.includes('tenant-private-secret-id'), 'Must not leak tenantId');
  assert.ok(!text.includes('firebase-uid-private-secret'), 'Must not leak userId');
  assert.ok(!text.includes('Private Owner Name'), 'Must not leak owner PII');

  const json = JSON.parse(text);
  assert.equal(json.status, 'verified');
  assert.equal(json.shortCode, VALID_SEAL.shortCode);
  assert.equal(json.artifactVerified, undefined);
  assert.equal(json.expiresAt, VALID_SEAL.expiresAt);

  // Legacy metadata-only seal must also omit PBI-042
  const legacyRes = await fetch(`${baseUrl}/api/reports/verify/${LEGACY_SEAL.shortCode}`);
  assert.equal(legacyRes.status, 200);
  const legacyText = await legacyRes.text();
  assert.ok(!legacyText.includes('PBI-042'), `Legacy response must not leak PBI-042: ${legacyText}`);
});

test('GET /api/reports/verify/:sealId?artifactSha256= evaluates matching and tampered digests cleanly', async () => {
  const matchRes = await fetch(
    `${baseUrl}/api/reports/verify/${VALID_SEAL.shortCode}?artifactSha256=${SAMPLE_PDF_SHA256}`
  );
  assert.equal(matchRes.status, 200);
  const matchText = await matchRes.text();
  assert.ok(!matchText.includes('PBI-042'), 'Artifact query response must not contain PBI-042');
  const matchJson = JSON.parse(matchText);
  assert.equal(matchJson.status, 'verified');
  assert.equal(matchJson.artifactVerified, true);

  const tamperRes = await fetch(
    `${baseUrl}/api/reports/verify/${VALID_SEAL.shortCode}?artifactSha256=${TAMPERED_PDF_SHA256}`
  );
  assert.equal(tamperRes.status, 200);
  const tamperJson = await tamperRes.json();
  assert.equal(tamperJson.status, 'tampered');
  assert.equal(tamperJson.artifactVerified, false);
});

test('GET /api/reports/verify/:sealId rejects expired seals with explicit expired status', async () => {
  const res = await fetch(`${baseUrl}/api/reports/verify/${EXPIRED_SEAL.shortCode}`);
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(!text.includes('PBI-042'), 'Expired seal response must not contain PBI-042');
  const json = JSON.parse(text);
  assert.equal(json.status, 'expired');
  assert.equal(json.expiresAt, EXPIRED_SEAL.expiresAt);
  assert.ok(json.attestationText.toLowerCase().includes('expired'));

  // Even with a matching artifactSha256 query parameter, an expired seal must remain expired
  const withArtifactRes = await fetch(
    `${baseUrl}/api/reports/verify/${EXPIRED_SEAL.shortCode}?artifactSha256=${SAMPLE_PDF_SHA256}`
  );
  assert.equal(withArtifactRes.status, 200);
  const withArtifactJson = await withArtifactRes.json();
  assert.equal(withArtifactJson.status, 'expired');
});

test('GET /api/reports/verify/:sealId returns 400 on invalid ID, 404 on unknown ID, and redacts 500 errors', async () => {
  const invalidRes = await fetch(`${baseUrl}/api/reports/verify/bad!`);
  assert.equal(invalidRes.status, 400);
  const invalidJson = await invalidRes.json();
  assert.equal(invalidJson.code, 'INVALID_SEAL_IDENTIFIER');

  const notFoundRes = await fetch(`${baseUrl}/api/reports/verify/CW-99999999`);
  assert.equal(notFoundRes.status, 404);
  const notFoundJson = await notFoundRes.json();
  assert.equal(notFoundJson.status, 'unregistered');
  assert.equal(notFoundJson.code, 'SEAL_NOT_FOUND');

  const errorRes = await fetch(`${baseUrl}/api/reports/verify/CW-50050050`);
  assert.equal(errorRes.status, 500);
  const errorText = await errorRes.text();
  assert.ok(!errorText.includes('SECRET_DB_CONNECTION_STRING_LEAK_TEST'), 'Must not leak raw err.message');
  const errorJson = JSON.parse(errorText);
  assert.equal(errorJson.code, 'VERIFICATION_ERROR');
  assert.equal('detail' in errorJson, false, '500 response must not include detail field');
});

test('POST /api/reports/verify/:sealId/artifact verifies bytes, enforces expiry, and redacts 500 errors', async () => {
  const matchRes = await fetch(`${baseUrl}/api/reports/verify/${VALID_SEAL.shortCode}/artifact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ artifactSha256: SAMPLE_PDF_SHA256 }),
  });
  assert.equal(matchRes.status, 200);
  const matchText = await matchRes.text();
  assert.ok(!matchText.includes('PBI-042'), 'POST artifact response must not contain PBI-042');
  const matchJson = JSON.parse(matchText);
  assert.equal(matchJson.status, 'verified');
  assert.equal(matchJson.artifactVerified, true);

  // Base64 PDF payload verification
  const b64Res = await fetch(`${baseUrl}/api/reports/verify/${VALID_SEAL.shortCode}/artifact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pdfBase64: SAMPLE_PDF_BYTES.toString('base64') }),
  });
  assert.equal(b64Res.status, 200);
  const b64Json = await b64Res.json();
  assert.equal(b64Json.status, 'verified');
  assert.equal(b64Json.artifactVerified, true);

  // Tampered bytes
  const tamperRes = await fetch(`${baseUrl}/api/reports/verify/${VALID_SEAL.shortCode}/artifact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ artifactSha256: TAMPERED_PDF_SHA256 }),
  });
  assert.equal(tamperRes.status, 200);
  const tamperJson = await tamperRes.json();
  assert.equal(tamperJson.status, 'tampered');
  assert.equal(tamperJson.artifactVerified, false);

  // Expired seal on POST artifact
  const expiredRes = await fetch(`${baseUrl}/api/reports/verify/${EXPIRED_SEAL.shortCode}/artifact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ artifactSha256: SAMPLE_PDF_SHA256 }),
  });
  assert.equal(expiredRes.status, 200);
  const expiredJson = await expiredRes.json();
  assert.equal(expiredJson.status, 'expired');
  assert.equal(expiredJson.expiresAt, EXPIRED_SEAL.expiresAt);

  // Missing payload -> 400
  const missingPayloadRes = await fetch(`${baseUrl}/api/reports/verify/${VALID_SEAL.shortCode}/artifact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(missingPayloadRes.status, 400);
  assert.equal((await missingPayloadRes.json()).code, 'MISSING_ARTIFACT_PAYLOAD');

  // 500 error redaction
  const errorRes = await fetch(`${baseUrl}/api/reports/verify/CW-50050050/artifact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ artifactSha256: SAMPLE_PDF_SHA256 }),
  });
  assert.equal(errorRes.status, 500);
  const errorText = await errorRes.text();
  assert.ok(!errorText.includes('SECRET_DB_CONNECTION_STRING_LEAK_TEST'), 'Must not leak raw err.message');
  const errorJson = JSON.parse(errorText);
  assert.equal('detail' in errorJson, false, '500 response must not include detail field');
});

test('GET /api/planning/dossier/verify/:sha256 resolves registered digests and rejects invalid/unknown digests', async () => {
  const validRes = await fetch(`${baseUrl}/api/planning/dossier/verify/${DOSSIER_SHA256}`);
  assert.equal(validRes.status, 200);
  const validJson = await validRes.json();
  assert.equal(validJson.status, 'valid');
  assert.equal(validJson.sha256Digest, DOSSIER_SHA256);
  assert.equal(validJson.dossierId, 'dossier-erf-1029');
  assert.equal(validJson.payloadFingerprint, DOSSIER_SHA256.slice(0, 16));

  const shortRes = await fetch(`${baseUrl}/api/planning/dossier/verify/abc`);
  assert.equal(shortRes.status, 400);
  assert.equal((await shortRes.json()).code, 'INVALID_DIGEST');

  const missingRes = await fetch(`${baseUrl}/api/planning/dossier/verify/${'f'.repeat(64)}`);
  assert.equal(missingRes.status, 404);
  assert.equal((await missingRes.json()).status, 'unregistered');
});

test('server.ts mounts all three verification routes publicly without requireAuth', () => {
  const serverSrc = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  for (const routeNeedle of [
    'app.get("/api/reports/verify/:sealId"',
    'app.post("/api/reports/verify/:sealId/artifact"',
    "app.get('/api/planning/dossier/verify/:sha256'",
  ]) {
    const idx = serverSrc.indexOf(routeNeedle);
    assert.notEqual(idx, -1, `Expected route in server.ts: ${routeNeedle}`);
    const declarationLine = serverSrc.slice(idx, serverSrc.indexOf('\n', idx));
    assert.ok(declarationLine.includes('planningLimiter'), `${routeNeedle} must apply planningLimiter`);
    assert.ok(!declarationLine.includes('requireAuth'), `${routeNeedle} must stay publicly accessible`);
  }
});
