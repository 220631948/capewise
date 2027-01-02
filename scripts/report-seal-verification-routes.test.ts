/**
 * ============================================================
 * FILE: scripts/report-seal-verification-routes.test.ts
 * PURPOSE:
 *   HTTP handler regression test suite for all four public cryptographic
 *   verification routes:
 *     1. GET /api/reports/verify/:sealId
 *     2. POST /api/reports/verify/artifact
 *     3. POST /api/reports/verify/:sealId/artifact
 *     4. GET /api/planning/dossier/verify/:sha256
 *
 * RESPONSIBILITIES:
 *   - Verify genuine 404 responses when Firestore is healthy and returns no document
 *   - Verify HTTP 503 with VERIFICATION_STORE_UNAVAILABLE and Cache-Control: no-store
 *     on Firestore 14 UNAVAILABLE errors and null getDb() handles
 *   - Verify warm DossierVerificationLedger cache hits still return HTTP 200 during outages
 *   - Verify console.error logging and injectable captureException telemetry on outages
 *   - Verify no raw Firestore error messages, stack traces, or internal collection names
 *     leak into public HTTP 503 responses
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Replaced static contract object assertion with real Express HTTP
 *     regression tests covering all four public verification routes under healthy 404,
 *     Firestore 14 UNAVAILABLE, null getDb(), and warm cache hit outage scenarios.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import {
  handleReportVerification,
  handleArtifactLookup,
  handleArtifactVerification,
} from '../src/services/reports/ReportVerificationService.ts';
import {
  DossierVerificationLedger,
  createReportSealVerificationDeps,
  createDossierVerificationHandler,
  type VerificationLedgerRecord,
} from '../src/server/routes/dossierVerificationLedger.ts';
import { deriveShortCode } from '../src/services/reports/ReportSealEngine.ts';
import type { ReportSealRecord } from '../src/services/reports/types.ts';
import type { ReportSealStoreDeps } from '../src/services/reports/ReportSealStore.ts';
import { createArtifactVerifyBodyParsers, createGlobalJsonParser } from '../src/server/http/artifactVerifyBodyParsers.ts';

const REGISTERED_DIGEST = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const REGISTERED_SHORT_CODE = deriveShortCode(REGISTERED_DIGEST);
const REGISTERED_PDF_SHA256 = '11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff';

const MISSING_DIGEST = 'deadbeef00112233445566778899aabbdeadbeef00112233445566778899aabb';
const MISSING_SHORT_CODE = 'CW-DEADBEEF';
const MISSING_PDF_SHA256 = '99887766554433221100ffeeddccbbaa99887766554433221100ffeeddccbbaa';

const SAMPLE_SEAL_RECORD: ReportSealRecord = {
  id: REGISTERED_DIGEST,
  shortCode: REGISTERED_SHORT_CODE,
  parcelId: 'C01600070000104200000',
  erfNumber: '1042',
  allotmentArea: 'Sea Point',
  valuationZar: 4500000,
  monthlyRatesZar: 2450,
  zoningCode: 'GR4',
  coordinates: [18.3886, -33.9182],
  tenantId: 'private-tenant-must-not-leak',
  generatedAt: '2026-06-15T10:00:00.000Z',
  expiresAt: null,
  reportType: 'due_diligence_dossier',
  canonicalJson: JSON.stringify({
    dossierId: 'dossier-1042',
    erfNumber: '1042',
    suburb: 'Sea Point',
    shortCode: REGISTERED_SHORT_CODE,
    pdfBinarySha256: REGISTERED_PDF_SHA256,
  }),
  pdfBinarySha256: REGISTERED_PDF_SHA256,
};

const SAMPLE_LEDGER_RECORD: VerificationLedgerRecord = {
  dossierId: 'dossier-1042',
  sha256Digest: REGISTERED_DIGEST,
  canonicalPayload: SAMPLE_SEAL_RECORD.canonicalJson,
  metadata: {
    dossierId: 'dossier-1042',
    shortCode: REGISTERED_SHORT_CODE,
    parcelId: SAMPLE_SEAL_RECORD.parcelId,
    erfNumber: SAMPLE_SEAL_RECORD.erfNumber,
    suburb: SAMPLE_SEAL_RECORD.allotmentArea,
    valuationZar: SAMPLE_SEAL_RECORD.valuationZar,
    monthlyRatesZar: SAMPLE_SEAL_RECORD.monthlyRatesZar,
    zoningCode: SAMPLE_SEAL_RECORD.zoningCode,
    coordinates: SAMPLE_SEAL_RECORD.coordinates,
    pdfBinarySha256: REGISTERED_PDF_SHA256,
  },
  createdAt: SAMPLE_SEAL_RECORD.generatedAt,
  tenantId: SAMPLE_SEAL_RECORD.tenantId,
};

function createFirestoreOutageError(): Error {
  const err = new Error('14 UNAVAILABLE: No connection established to Firestore collection report_seals');
  (err as Error & { code?: number }).code = 14;
  return err;
}

function createMockDb(mode: 'healthy_empty' | 'healthy_with_record' | 'unavailable'): ReportSealStoreDeps['db'] {
  return {
    collection: (_name: string) => ({
      doc: (id: string) => ({
        get: async () => {
          if (mode === 'unavailable') {
            throw createFirestoreOutageError();
          }
          if (mode === 'healthy_with_record' && id === SAMPLE_SEAL_RECORD.id) {
            return { exists: true, data: () => SAMPLE_SEAL_RECORD };
          }
          return { exists: false, data: () => undefined };
        },
      }),
      where: (field: string, _op: string, val: unknown) => ({
        limit: (_n: number) => ({
          get: async () => {
            if (mode === 'unavailable') {
              throw createFirestoreOutageError();
            }
            if (mode === 'healthy_with_record') {
              const matched =
                (field === 'shortCode' && val === SAMPLE_SEAL_RECORD.shortCode) ||
                (field === 'pdfBinarySha256' && val === SAMPLE_SEAL_RECORD.pdfBinarySha256);
              if (matched) {
                return { empty: false, docs: [{ data: () => SAMPLE_SEAL_RECORD }] };
              }
            }
            return { empty: true, docs: [] };
          },
        }),
      }),
    }),
  };
}

async function withVerificationServer(
  options: {
    getDb: () => ReportSealStoreDeps['db'] | null;
    ledger?: DossierVerificationLedger;
  },
  fn: (ctx: {
    baseUrl: string;
    capturedExceptions: Array<{ error: unknown; context?: unknown }>;
    consoleErrors: unknown[][];
  }) => Promise<void>
): Promise<void> {
  const ledger = options.ledger ?? new DossierVerificationLedger(100, 60_000);
  const capturedExceptions: Array<{ error: unknown; context?: unknown }> = [];
  const consoleErrors: unknown[][] = [];

  const captureException = ((error: unknown, context?: unknown) => {
    capturedExceptions.push({ error, context });
    return 'test-event-id';
  }) as unknown as typeof import('../src/server/sentry.ts').captureServerException;

  const reportDeps = createReportSealVerificationDeps({
    getDb: options.getDb,
    ledger,
    captureException,
  });

  const app = express();
  app.use(createGlobalJsonParser());
  const artifactVerifyBodyParsers = createArtifactVerifyBodyParsers();

  app.get('/api/reports/verify/:sealId', async (req, res) => {
    await handleReportVerification(req, res, reportDeps);
  });
  app.post('/api/reports/verify/artifact', ...artifactVerifyBodyParsers, async (req, res) => {
    await handleArtifactLookup(req, res, reportDeps);
  });
  app.post('/api/reports/verify/:sealId/artifact', ...artifactVerifyBodyParsers, async (req, res) => {
    await handleArtifactVerification(req, res, reportDeps);
  });
  app.get(
    '/api/planning/dossier/verify/:sha256',
    createDossierVerificationHandler({
      ledger,
      getDb: options.getDb,
      captureException,
    })
  );

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    consoleErrors.push(args);
  };

  try {
    await fn({ baseUrl, capturedExceptions, consoleErrors });
  } finally {
    console.error = originalConsoleError;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function assertSanitized503(res: globalThis.Response, body: Record<string, unknown>, label: string): void {
  assert.equal(res.status, 503, `${label}: expected HTTP 503`);
  assert.equal(
    res.headers.get('cache-control'),
    'no-store',
    `${label}: expected Cache-Control: no-store`
  );
  assert.deepEqual(body, {
    status: 'error',
    error: 'Verification service is temporarily unavailable. Please try again shortly.',
    code: 'VERIFICATION_STORE_UNAVAILABLE',
  });
  const serialized = JSON.stringify(body);
  assert.equal(serialized.includes('14 UNAVAILABLE'), false, `${label}: must not leak Firestore error`);
  assert.equal(serialized.includes('report_seals'), false, `${label}: must not leak collection name`);
}

test('All four public verification routes return genuine 404 when Firestore is healthy and record is unregistered', async () => {
  const db = createMockDb('healthy_empty');

  await withVerificationServer({ getDb: () => db }, async ({ baseUrl, capturedExceptions, consoleErrors }) => {
    // 1. GET /api/reports/verify/:sealId
    const r1 = await fetch(`${baseUrl}/api/reports/verify/${MISSING_SHORT_CODE}`);
    const b1 = (await r1.json()) as Record<string, unknown>;
    assert.equal(r1.status, 404);
    assert.equal(b1.status, 'unregistered');
    assert.equal(b1.code, 'SEAL_NOT_FOUND');

    // 2. POST /api/reports/verify/artifact
    const r2 = await fetch(`${baseUrl}/api/reports/verify/artifact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ artifactSha256: MISSING_PDF_SHA256 }),
    });
    const b2 = (await r2.json()) as Record<string, unknown>;
    assert.equal(r2.status, 404);
    assert.equal(b2.status, 'unregistered');
    assert.equal(b2.code, 'ARTIFACT_NOT_FOUND');

    // 3. POST /api/reports/verify/:sealId/artifact
    const r3 = await fetch(`${baseUrl}/api/reports/verify/${MISSING_SHORT_CODE}/artifact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ artifactSha256: MISSING_PDF_SHA256 }),
    });
    const b3 = (await r3.json()) as Record<string, unknown>;
    assert.equal(r3.status, 404);
    assert.equal(b3.status, 'unregistered');
    assert.equal(b3.code, 'SEAL_NOT_FOUND');

    // 4. GET /api/planning/dossier/verify/:sha256
    const r4 = await fetch(`${baseUrl}/api/planning/dossier/verify/${MISSING_DIGEST}`);
    const b4 = (await r4.json()) as Record<string, unknown>;
    assert.equal(r4.status, 404);
    assert.equal(b4.status, 'unregistered');
    assert.equal(b4.dossierId, 'unregistered');

    // Healthy 404 misses must not trigger error telemetry
    assert.equal(capturedExceptions.length, 0);
    assert.equal(consoleErrors.length, 0);
  });
});

test('All four public verification routes fail closed with HTTP 503 + Cache-Control: no-store on Firestore 14 UNAVAILABLE', async () => {
  const db = createMockDb('unavailable');

  await withVerificationServer({ getDb: () => db }, async ({ baseUrl, capturedExceptions, consoleErrors }) => {
    const r1 = await fetch(`${baseUrl}/api/reports/verify/${REGISTERED_SHORT_CODE}`);
    assertSanitized503(r1, (await r1.json()) as Record<string, unknown>, 'GET /api/reports/verify/:sealId');

    const r2 = await fetch(`${baseUrl}/api/reports/verify/artifact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ artifactSha256: REGISTERED_PDF_SHA256 }),
    });
    assertSanitized503(r2, (await r2.json()) as Record<string, unknown>, 'POST /api/reports/verify/artifact');

    const r3 = await fetch(`${baseUrl}/api/reports/verify/${REGISTERED_SHORT_CODE}/artifact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ artifactSha256: REGISTERED_PDF_SHA256 }),
    });
    assertSanitized503(r3, (await r3.json()) as Record<string, unknown>, 'POST /api/reports/verify/:sealId/artifact');

    const r4 = await fetch(`${baseUrl}/api/planning/dossier/verify/${REGISTERED_DIGEST}`);
    assertSanitized503(r4, (await r4.json()) as Record<string, unknown>, 'GET /api/planning/dossier/verify/:sha256');

    assert.equal(capturedExceptions.length, 4);
    assert.equal(consoleErrors.length, 4);
  });
});

test('All four public verification routes fail closed with HTTP 503 + Cache-Control: no-store when getDb() returns null', async () => {
  await withVerificationServer({ getDb: () => null }, async ({ baseUrl, capturedExceptions, consoleErrors }) => {
    const r1 = await fetch(`${baseUrl}/api/reports/verify/${REGISTERED_SHORT_CODE}`);
    assertSanitized503(r1, (await r1.json()) as Record<string, unknown>, 'GET /api/reports/verify/:sealId (null db)');

    const r2 = await fetch(`${baseUrl}/api/reports/verify/artifact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ artifactSha256: REGISTERED_PDF_SHA256 }),
    });
    assertSanitized503(r2, (await r2.json()) as Record<string, unknown>, 'POST /api/reports/verify/artifact (null db)');

    const r3 = await fetch(`${baseUrl}/api/reports/verify/${REGISTERED_SHORT_CODE}/artifact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ artifactSha256: REGISTERED_PDF_SHA256 }),
    });
    assertSanitized503(r3, (await r3.json()) as Record<string, unknown>, 'POST /api/reports/verify/:sealId/artifact (null db)');

    const r4 = await fetch(`${baseUrl}/api/planning/dossier/verify/${REGISTERED_DIGEST}`);
    assertSanitized503(r4, (await r4.json()) as Record<string, unknown>, 'GET /api/planning/dossier/verify/:sha256 (null db)');

    assert.equal(capturedExceptions.length, 4);
    assert.equal(consoleErrors.length, 4);
  });
});

test('Warm DossierVerificationLedger cache hits return HTTP 200 during Firestore 14 UNAVAILABLE and null getDb() outages', async () => {
  for (const scenario of ['unavailable', 'null_db'] as const) {
    const warmLedger = new DossierVerificationLedger(100, 60_000);
    warmLedger.set(REGISTERED_DIGEST, SAMPLE_LEDGER_RECORD);
    const db = scenario === 'unavailable' ? createMockDb('unavailable') : null;

    await withVerificationServer(
      { getDb: () => db, ledger: warmLedger },
      async ({ baseUrl, capturedExceptions, consoleErrors }) => {
        // 1. GET /api/reports/verify/:sealId
        const r1 = await fetch(`${baseUrl}/api/reports/verify/${REGISTERED_SHORT_CODE}`);
        const b1 = (await r1.json()) as Record<string, unknown>;
        assert.equal(r1.status, 200, `${scenario}: GET /api/reports/verify/:sealId should serve warm cache`);
        assert.equal(b1.status, 'verified');
        assert.equal(b1.sealId, REGISTERED_DIGEST);
        assert.equal('tenantId' in b1, false, 'POPIA zero-PII sanitization must strip tenantId');

        // 2. POST /api/reports/verify/artifact
        const r2 = await fetch(`${baseUrl}/api/reports/verify/artifact`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ artifactSha256: REGISTERED_PDF_SHA256 }),
        });
        const b2 = (await r2.json()) as Record<string, unknown>;
        assert.equal(r2.status, 200, `${scenario}: POST /api/reports/verify/artifact should serve warm cache`);
        assert.equal(b2.status, 'verified');
        assert.equal(b2.artifactVerified, true);
        assert.equal('tenantId' in b2, false, 'POPIA zero-PII sanitization must strip tenantId');

        // 3. POST /api/reports/verify/:sealId/artifact
        const r3 = await fetch(`${baseUrl}/api/reports/verify/${REGISTERED_SHORT_CODE}/artifact`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ artifactSha256: REGISTERED_PDF_SHA256 }),
        });
        const b3 = (await r3.json()) as Record<string, unknown>;
        assert.equal(r3.status, 200, `${scenario}: POST /api/reports/verify/:sealId/artifact should serve warm cache`);
        assert.equal(b3.status, 'verified');
        assert.equal(b3.artifactVerified, true);
        assert.equal('tenantId' in b3, false, 'POPIA zero-PII sanitization must strip tenantId');

        // 4. GET /api/planning/dossier/verify/:sha256 (fast-path cache hit)
        const r4 = await fetch(`${baseUrl}/api/planning/dossier/verify/${REGISTERED_DIGEST}`);
        const b4 = (await r4.json()) as Record<string, unknown>;
        assert.equal(r4.status, 200, `${scenario}: GET /api/planning/dossier/verify/:sha256 should serve warm cache`);
        assert.equal(b4.status, 'valid');
        assert.equal(b4.sha256Digest, REGISTERED_DIGEST);

        // The 3 reportSealVerificationDeps routes attempted Firestore and emitted outage telemetry
        assert.equal(capturedExceptions.length, 3, `${scenario}: expected 3 telemetry events for report seal routes`);
        assert.equal(consoleErrors.length, 3, `${scenario}: expected 3 console.error logs for report seal routes`);
      }
    );
  }
});
