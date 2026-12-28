/**
 * ============================================================
 * FILE: scripts/report-seal-verification-routes.test.ts
 * PURPOSE:
 *   Real HTTP integration test suite against an Express app mounting
 *   all three public cryptographic verification routes:
 *     - GET  /api/reports/verify/:sealId
 *     - POST /api/reports/verify/:sealId/artifact
 *     - GET  /api/planning/dossier/verify/:sha256
 *
 * COVERAGE:
 *   - Public unauthenticated access on all three routes
 *   - Active seal metadata and artifact verification (GET & POST)
 *   - Expired seal enforcement (status: 'expired', never 'verified')
 *   - Tampered artifact detection (status: 'tampered')
 *   - 400 invalid identifiers / missing payload and 404 unregistered seals
 *   - 500 error sanitization (no detail / err.message leakage)
 *   - Zero PII and zero internal governance tokens (PBI-*, ADR-*, SPEC-*)
 * ============================================================
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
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
const SAMPLE_PDF_SHA256 = crypto.createHash('sha256').update(SAMPLE_PDF_BYTES).digest('hex').toLowerCase();
const TAMPERED_PDF_SHA256 = crypto.createHash('sha256').update(Buffer.from('%PDF-1.4\ntampered')).digest('hex').toLowerCase();

const ACTIVE_SEAL_ID = crypto.createHash('sha256').update('active-seal-record').digest('hex').toLowerCase();
const EXPIRED_SEAL_ID = crypto.createHash('sha256').update('expired-seal-record').digest('hex').toLowerCase();
const LEGACY_SEAL_ID = crypto.createHash('sha256').update('legacy-metadata-seal').digest('hex').toLowerCase();
const DOSSIER_DIGEST = crypto.createHash('sha256').update('planning-dossier-payload').digest('hex').toLowerCase();

const ACTIVE_SEAL: ReportSealRecord = {
  id: ACTIVE_SEAL_ID,
  shortCode: 'CW-AA11BB22',
  parcelId: 'C01600070000102900000',
  erfNumber: '1029',
  allotmentArea: 'Camps Bay',
  valuationZar: 9_500_000,
  monthlyRatesZar: 5_127,
  zoningCode: 'SR1',
  coordinates: [18.4241, -33.9249],
  tenantId: 'tenant-private-secret-001',
  generatedByUserId: 'uid-private-secret-001',
  generatedAt: '2026-06-15T10:00:00.000Z',
  expiresAt: '2099-12-31T23:59:59.000Z',
  reportType: 'feasibility_dossier',
  canonicalJson: JSON.stringify({ erfNumber: '1029', ownerName: 'Secret Owner PII' }),
  pdfBinarySha256: SAMPLE_PDF_SHA256,
};

const EXPIRED_SEAL: ReportSealRecord = {
  ...ACTIVE_SEAL,
  id: EXPIRED_SEAL_ID,
  shortCode: 'CW-EE99DD88',
  generatedAt: '2025-01-10T08:00:00.000Z',
  expiresAt: '2025-02-10T08:00:00.000Z',
};

const LEGACY_METADATA_SEAL: ReportSealRecord = {
  ...ACTIVE_SEAL,
  id: LEGACY_SEAL_ID,
  shortCode: 'CW-CC33DD44',
  expiresAt: null,
  pdfBinarySha256: undefined,
};

function assertNoInternalLeaks(payload: unknown): void {
  const serialized = JSON.stringify(payload);
  assert.ok(!/\b(?:PBI|ADR|SPEC)-\d+/i.test(serialized), `Response leaked internal ticket token: ${serialized}`);
  assert.ok(!serialized.includes('tenant-private-secret-001'), 'Response leaked tenantId');
  assert.ok(!serialized.includes('uid-private-secret-001'), 'Response leaked generatedByUserId');
  assert.ok(!serialized.includes('Secret Owner PII'), 'Response leaked owner PII');
}

describe('Public Cryptographic Verification HTTP Routes', () => {
  let server: Server;
  let baseUrl: string;
  let shouldThrowOnGetSeal = false;
  let ledger: DossierVerificationLedger;

  before(async () => {
    const records = new Map<string, ReportSealRecord>([
      [ACTIVE_SEAL.id, ACTIVE_SEAL],
      [ACTIVE_SEAL.shortCode, ACTIVE_SEAL],
      [EXPIRED_SEAL.id, EXPIRED_SEAL],
      [EXPIRED_SEAL.shortCode, EXPIRED_SEAL],
      [LEGACY_METADATA_SEAL.id, LEGACY_METADATA_SEAL],
      [LEGACY_METADATA_SEAL.shortCode, LEGACY_METADATA_SEAL],
    ]);

    const deps: ReportVerificationDeps = {
      getSeal: async (sealIdOrShortCode: string) => {
        if (shouldThrowOnGetSeal) {
          throw new Error('SENSITIVE_FIRESTORE_INTERNAL_CONNECTION_STRING');
        }
        return records.get(sealIdOrShortCode) ?? null;
      },
    };

    ledger = new DossierVerificationLedger();
    ledger.set(DOSSIER_DIGEST, {
      dossierId: 'dossier-capewise-001',
      sha256Digest: DOSSIER_DIGEST,
      canonicalPayload: JSON.stringify({ erfNumber: '1029' }),
      metadata: { erfNumber: '1029', shortCode: 'CW-DD55EE66' },
      createdAt: '2026-06-15T10:00:00.000Z',
      tenantId: 'tenant-private-secret-001',
    });

    const app = express();
    app.use(express.json());
    app.use(express.raw({ type: 'application/pdf', limit: '5mb' }));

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
        ledger,
        getDb: () => null,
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

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('GET /api/reports/verify/:sealId returns verified metadata without PII or PBI-042 tokens', async () => {
    const res = await fetch(`${baseUrl}/api/reports/verify/${ACTIVE_SEAL.shortCode}`);
    assert.strictEqual(res.status, 200);
    const body = await res.json();

    assert.strictEqual(body.status, 'verified');
    assert.strictEqual(body.shortCode, ACTIVE_SEAL.shortCode);
    assert.strictEqual(body.artifactVerified, undefined);
    assertNoInternalLeaks(body);
  });

  it('GET /api/reports/verify/:sealId handles metadata-only legacy seals without PBI-042 tokens', async () => {
    const res = await fetch(`${baseUrl}/api/reports/verify/${LEGACY_METADATA_SEAL.shortCode}`);
    assert.strictEqual(res.status, 200);
    const body = await res.json();

    assert.strictEqual(body.status, 'verified');
    assertNoInternalLeaks(body);
  });

  it('GET /api/reports/verify/:sealId?artifactSha256=... distinguishes matching vs tampered digests', async () => {
    const matchRes = await fetch(
      `${baseUrl}/api/reports/verify/${ACTIVE_SEAL.id}?artifactSha256=${SAMPLE_PDF_SHA256}`
    );
    assert.strictEqual(matchRes.status, 200);
    const matchBody = await matchRes.json();
    assert.strictEqual(matchBody.status, 'verified');
    assert.strictEqual(matchBody.artifactVerified, true);
    assertNoInternalLeaks(matchBody);

    const tamperRes = await fetch(
      `${baseUrl}/api/reports/verify/${ACTIVE_SEAL.id}?artifactSha256=${TAMPERED_PDF_SHA256}`
    );
    assert.strictEqual(tamperRes.status, 200);
    const tamperBody = await tamperRes.json();
    assert.strictEqual(tamperBody.status, 'tampered');
    assert.strictEqual(tamperBody.artifactVerified, false);
    assertNoInternalLeaks(tamperBody);
  });

  it('GET /api/reports/verify/:sealId returns status "expired" for past expiresAt (metadata and artifact query)', async () => {
    const metaRes = await fetch(`${baseUrl}/api/reports/verify/${EXPIRED_SEAL.shortCode}`);
    assert.strictEqual(metaRes.status, 200);
    const metaBody = await metaRes.json();
    assert.strictEqual(metaBody.status, 'expired');
    assert.strictEqual(metaBody.expiresAt, EXPIRED_SEAL.expiresAt);
    assertNoInternalLeaks(metaBody);

    const artRes = await fetch(
      `${baseUrl}/api/reports/verify/${EXPIRED_SEAL.shortCode}?artifactSha256=${SAMPLE_PDF_SHA256}`
    );
    assert.strictEqual(artRes.status, 200);
    const artBody = await artRes.json();
    assert.strictEqual(artBody.status, 'expired');
    assert.strictEqual(artBody.artifactVerified, true);
    assertNoInternalLeaks(artBody);
  });

  it('GET /api/reports/verify/:sealId returns 400 on invalid ID and 404 on unregistered seal', async () => {
    const badRes = await fetch(`${baseUrl}/api/reports/verify/BAD`);
    assert.strictEqual(badRes.status, 400);
    const badBody = await badRes.json();
    assert.strictEqual(badBody.code, 'INVALID_SEAL_IDENTIFIER');

    const missingRes = await fetch(`${baseUrl}/api/reports/verify/CW-00000000`);
    assert.strictEqual(missingRes.status, 404);
    const missingBody = await missingRes.json();
    assert.strictEqual(missingBody.status, 'unregistered');
    assert.strictEqual(missingBody.code, 'SEAL_NOT_FOUND');
  });

  it('POST /api/reports/verify/:sealId/artifact verifies matching, tampered, base64, and expired seals', async () => {
    const matchRes = await fetch(`${baseUrl}/api/reports/verify/${ACTIVE_SEAL.shortCode}/artifact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ artifactSha256: SAMPLE_PDF_SHA256 }),
    });
    assert.strictEqual(matchRes.status, 200);
    const matchBody = await matchRes.json();
    assert.strictEqual(matchBody.status, 'verified');
    assert.strictEqual(matchBody.artifactVerified, true);
    assertNoInternalLeaks(matchBody);

    const base64Res = await fetch(`${baseUrl}/api/reports/verify/${ACTIVE_SEAL.shortCode}/artifact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pdfBase64: SAMPLE_PDF_BYTES.toString('base64') }),
    });
    assert.strictEqual(base64Res.status, 200);
    const base64Body = await base64Res.json();
    assert.strictEqual(base64Body.status, 'verified');
    assert.strictEqual(base64Body.artifactVerified, true);
    assertNoInternalLeaks(base64Body);

    const tamperRes = await fetch(`${baseUrl}/api/reports/verify/${ACTIVE_SEAL.shortCode}/artifact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ artifactSha256: TAMPERED_PDF_SHA256 }),
    });
    assert.strictEqual(tamperRes.status, 200);
    const tamperBody = await tamperRes.json();
    assert.strictEqual(tamperBody.status, 'tampered');
    assert.strictEqual(tamperBody.artifactVerified, false);
    assertNoInternalLeaks(tamperBody);

    const expiredRes = await fetch(`${baseUrl}/api/reports/verify/${EXPIRED_SEAL.shortCode}/artifact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ artifactSha256: SAMPLE_PDF_SHA256 }),
    });
    assert.strictEqual(expiredRes.status, 200);
    const expiredBody = await expiredRes.json();
    assert.strictEqual(expiredBody.status, 'expired');
    assert.strictEqual(expiredBody.artifactVerified, true);
    assertNoInternalLeaks(expiredBody);

    const emptyRes = await fetch(`${baseUrl}/api/reports/verify/${ACTIVE_SEAL.shortCode}/artifact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.strictEqual(emptyRes.status, 400);
    const emptyBody = await emptyRes.json();
    assert.strictEqual(emptyBody.code, 'MISSING_ARTIFACT_PAYLOAD');
  });

  it('HTTP 500 errors from both report verification handlers omit detail and raw err.message', async () => {
    const origError = console.error;
    console.error = () => {};
    shouldThrowOnGetSeal = true;
    try {
      const getRes = await fetch(`${baseUrl}/api/reports/verify/${ACTIVE_SEAL.shortCode}`);
      assert.strictEqual(getRes.status, 500);
      const getBody = await getRes.json();
      assert.strictEqual(getBody.code, 'VERIFICATION_ERROR');
      assert.strictEqual('detail' in getBody, false, 'GET 500 must not include detail');
      assert.ok(
        !JSON.stringify(getBody).includes('SENSITIVE_FIRESTORE_INTERNAL_CONNECTION_STRING'),
        'GET 500 must not leak err.message'
      );

      const postRes = await fetch(`${baseUrl}/api/reports/verify/${ACTIVE_SEAL.shortCode}/artifact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ artifactSha256: SAMPLE_PDF_SHA256 }),
      });
      assert.strictEqual(postRes.status, 500);
      const postBody = await postRes.json();
      assert.strictEqual(postBody.code, 'VERIFICATION_ERROR');
      assert.strictEqual('detail' in postBody, false, 'POST 500 must not include detail');
      assert.ok(
        !JSON.stringify(postBody).includes('SENSITIVE_FIRESTORE_INTERNAL_CONNECTION_STRING'),
        'POST 500 must not leak err.message'
      );
    } finally {
      shouldThrowOnGetSeal = false;
      console.error = origError;
    }
  });

  it('GET /api/planning/dossier/verify/:sha256 resolves full digest, prefix, 404, and 400 over HTTP', async () => {
    const fullRes = await fetch(`${baseUrl}/api/planning/dossier/verify/${DOSSIER_DIGEST}`);
    assert.strictEqual(fullRes.status, 200);
    const fullBody = await fullRes.json();
    assert.strictEqual(fullBody.status, 'valid');
    assert.strictEqual(fullBody.dossierId, 'dossier-capewise-001');
    assert.strictEqual(fullBody.sha256Digest, DOSSIER_DIGEST);

    const prefixRes = await fetch(`${baseUrl}/api/planning/dossier/verify/${DOSSIER_DIGEST.slice(0, 12)}`);
    assert.strictEqual(prefixRes.status, 200);
    const prefixBody = await prefixRes.json();
    assert.strictEqual(prefixBody.status, 'valid');
    assert.strictEqual(prefixBody.dossierId, 'dossier-capewise-001');

    const missingRes = await fetch(`${baseUrl}/api/planning/dossier/verify/${'f'.repeat(64)}`);
    assert.strictEqual(missingRes.status, 404);
    const missingBody = await missingRes.json();
    assert.strictEqual(missingBody.status, 'unregistered');

    const shortRes = await fetch(`${baseUrl}/api/planning/dossier/verify/abc123`);
    assert.strictEqual(shortRes.status, 400);
    const shortBody = await shortRes.json();
    assert.strictEqual(shortBody.code, 'INVALID_DIGEST');
  });
});
