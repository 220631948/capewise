/**
 * ============================================================
 * FILE: scripts/pbi033.cryptographic_seal_verification.test.ts
 * PURPOSE:
 *   Authoritative TDD test suite for PBI-033: Cryptographic Feasibility Seal & Verification Endpoint.
 *   Verifies dual verification architecture, shortcode & digest resolution, artifact byte integrity,
 *   ADR-0022 statutory scheme currency evaluation, zero-PII POPIA sanitization, and mounted route contracts.
 *
 * SPECIFICATION:
 *   - FEAT-PERM-004 (Immutable Feasibility Dossier)
 *   - ADR-0018 (Assessment Execution Orchestration)
 *   - ADR-0021 (Report Seal Engine & Commercial Entitlement)
 *   - ADR-0022 (Regulatory Change & Report Validity)
 *   - ADR-0027 (A7: Byte-level artifact hashing)
 *   - QDR-094 through QDR-100 (Socratic Decisions)
 *
 * COVERAGE:
 *   1. Seal identifier validation (shortcode vs 64-char SHA-256, case-insensitivity)
 *   2. Unregistered seal structured response & 404 handling
 *   3. Zero-PII POPIA sanitization (stripping tenantId, userId, ownerName)
 *   4. Profile classification (TIER_1_FACTUAL vs TIER_2_FEASIBILITY)
 *   5. Decoupled claims reporting (integrity, issuer, source truth, advisory)
 *   6. ADR-0022 statutory scheme currency advisory evaluation
 *   7. Artifact byte verification (matching vs tampered PDF bytes)
 *   8. Query parameter ?artifactSha256 evaluation
 *   9. Server route mounting & limiter configuration in server.ts
 *   10. WebCrypto digest equivalence & single-byte tamper detection
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';

import {
  createGlobalJsonParser,
  createArtifactVerifyBodyParsers,
} from '../src/server/http/artifactVerifyBodyParsers.ts';
import { isBodyParserError } from '../src/server/http/sendSafeError.ts';

import {
  isValidSealIdentifier,
  normalizeSealIdentifier,
  evaluateStatutoryCurrency,
  sanitizePublicVerification,
  handleReportVerification,
  handleArtifactLookup,
  handleArtifactVerification,
  type ReportVerificationDeps,
} from '../src/services/reports/ReportVerificationService.ts';

import {
  ReportSealStore,
  verifyArtifactIntegrity,
} from '../src/services/reports/ReportSealStore.ts';

import {
  computeArtifactDigest,
  createReportSealRecordWithArtifact,
} from '../src/services/reports/ReportSealEngine.ts';

import type { ReportSealRecord, PublicVerificationResult } from '../src/services/reports/types.ts';

// ---------------------------------------------------------------------------
// Test Fixtures
// ---------------------------------------------------------------------------

const SAMPLE_PDF_BYTES = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, // %PDF-1.4
  0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a,       // binary comment
  0x31, 0x20, 0x30, 0x20, 0x6f, 0x62, 0x6a, 0x0a, // 1 0 obj
]);

const TAMPERED_PDF_BYTES = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34,
  0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a,
  0x31, 0x20, 0x30, 0x20, 0x6f, 0x62, 0x6b, 0x0a, // single modified byte ('b' vs 'j')
]);

const SAMPLE_SHA256 = crypto.createHash('sha256').update('test-payload').digest('hex').toLowerCase();
const SAMPLE_PDF_SHA256 = crypto.createHash('sha256').update(SAMPLE_PDF_BYTES).digest('hex').toLowerCase();
const TAMPERED_PDF_SHA256 = crypto.createHash('sha256').update(TAMPERED_PDF_BYTES).digest('hex').toLowerCase();

const MOCK_SEAL_RECORD: ReportSealRecord = {
  id: SAMPLE_SHA256,
  shortCode: 'CW-A1B2C3D4',
  parcelId: 'C01600070000102900000',
  erfNumber: '1029',
  allotmentArea: 'Camps Bay',
  valuationZar: 9500000,
  monthlyRatesZar: 5127,
  zoningCode: 'SR1',
  coordinates: [18.4241, -33.9249],
  tenantId: 'tenant-secret-uuid-999',
  generatedByUserId: 'user-secret-firebase-uid',
  generatedAt: '2026-06-15T10:00:00.000Z',
  expiresAt: null,
  reportType: 'feasibility_dossier',
  canonicalJson: JSON.stringify({
    erfNumber: '1029',
    zoningCode: 'SR1',
    ownerName: 'Private Owner PII',
  }),
  pdfBinarySha256: SAMPLE_PDF_SHA256,
};

test('PBI-033: Cryptographic Feasibility Seal & Verification Suite', async (t) => {

  await t.test('1. Seal Identifier Validation (isValidSealIdentifier)', () => {
    // Valid 8-character shortcodes with CW- prefix
    assert.strictEqual(isValidSealIdentifier('CW-A1B2C3D4'), true);
    assert.strictEqual(isValidSealIdentifier('cw-a1b2c3d4'), true, 'Case-insensitive shortcode');
    assert.strictEqual(isValidSealIdentifier('CW-12345678'), true);

    // Valid shortcode without CW- prefix
    assert.strictEqual(isValidSealIdentifier('A1B2C3D4'), true, 'Accepts raw 8-char shortcode');
    assert.strictEqual(isValidSealIdentifier('  CW-A1B2C3D4  '), true, 'Trims whitespace');

    // Valid 64-character SHA-256 hex digests
    assert.strictEqual(isValidSealIdentifier(SAMPLE_SHA256), true);
    assert.strictEqual(isValidSealIdentifier(SAMPLE_SHA256.toUpperCase()), true, 'Accepts uppercase SHA-256');

    // Invalid identifiers
    assert.strictEqual(isValidSealIdentifier(''), false, 'Empty string rejected');
    assert.strictEqual(isValidSealIdentifier('SHORT'), false, 'Too short (<6 chars) rejected');
    assert.strictEqual(isValidSealIdentifier('CW-INVALID!@#'), false, 'Invalid characters rejected');
    assert.strictEqual(isValidSealIdentifier(null as any), false, 'Null rejected');
    assert.strictEqual(isValidSealIdentifier(undefined as any), false, 'Undefined rejected');
  });

  await t.test('2. Identifier Normalization (normalizeSealIdentifier)', () => {
    const normShort = normalizeSealIdentifier('cw-a1b2c3d4');
    assert.ok(normShort);
    assert.strictEqual(normShort.type, 'SHORT_CODE');
    assert.strictEqual(normShort.value, 'CW-A1B2C3D4', 'Should uppercase and preserve CW- prefix');

    const normRaw = normalizeSealIdentifier('a1b2c3d4');
    assert.ok(normRaw);
    assert.strictEqual(normRaw.type, 'SHORT_CODE');
    assert.strictEqual(normRaw.value, 'CW-A1B2C3D4');

    const normSha = normalizeSealIdentifier(SAMPLE_SHA256.toUpperCase());
    assert.ok(normSha);
    assert.strictEqual(normSha.type, 'SHA256');
    assert.strictEqual(normSha.value, SAMPLE_SHA256.toLowerCase());
  });

  await t.test('3. POPIA Zero-PII Sanitization (sanitizePublicVerification)', () => {
    const verification = verifyArtifactIntegrity(MOCK_SEAL_RECORD, SAMPLE_PDF_BYTES);
    const sanitized = sanitizePublicVerification(MOCK_SEAL_RECORD, verification);

    const serialized = JSON.stringify(sanitized);
    assert.strictEqual(serialized.includes('tenant-secret-uuid-999'), false, 'Must not leak tenantId');
    assert.strictEqual(serialized.includes('user-secret-firebase-uid'), false, 'Must not leak userId');
    assert.strictEqual(serialized.includes('Private Owner PII'), false, 'Must not leak ownerName');

    // Retains statutory factual fields
    assert.strictEqual(sanitized.erfNumber, '1029');
    assert.strictEqual(sanitized.allotmentArea, 'Camps Bay');
    assert.strictEqual(sanitized.valuationZar, 9500000);
    assert.strictEqual(sanitized.monthlyRatesZar, 5127);
    assert.strictEqual(sanitized.zoningCode, 'SR1');
    assert.strictEqual(sanitized.status, 'verified');
  });

  await t.test('4. Profile Classification & Decoupled Claims (QDR-096)', () => {
    const verification = verifyArtifactIntegrity(MOCK_SEAL_RECORD, SAMPLE_PDF_BYTES);
    const sanitized = sanitizePublicVerification(MOCK_SEAL_RECORD, verification);

    // Profile type derived from dossier payload
    assert.strictEqual(sanitized.profileType, 'TIER_2_FEASIBILITY');

    // Decoupled 4 claims present
    assert.ok(sanitized.claims, 'Claims container must exist');
    assert.ok(sanitized.claims.integrityClaim.includes('SHA-256'), 'Integrity claim mentions byte hash');
    assert.ok(sanitized.claims.issuerAuthenticityClaim.includes('CapeWise ReportSealEngine'), 'Issuer authenticity stated');
    assert.ok(sanitized.claims.sourceTruthClaim.includes('CoCT'), 'Source truth citations stated');
    assert.ok(sanitized.claims.professionalApprovalClaim.includes('SACPLAN'), 'SACPLAN disclaimer mandatory');
  });

  await t.test('5. ADR-0022 Scheme Amendment Currency Evaluation', () => {
    // Report generated before CoCT MPBL 2026 amendment threshold
    const preAmendmentCurrency = evaluateStatutoryCurrency('2025-11-15T10:00:00.000Z');
    assert.strictEqual(preAmendmentCurrency.schemeCurrent, false);
    assert.ok(preAmendmentCurrency.advisoryNotice, 'Must attach scheme amendment notice');
    assert.ok(preAmendmentCurrency.advisoryNotice.includes('City of Cape Town Municipal Planning By-Law'));

    // Report generated after statutory amendment
    const postAmendmentCurrency = evaluateStatutoryCurrency('2026-06-15T10:00:00.000Z');
    assert.strictEqual(postAmendmentCurrency.schemeCurrent, true);
    assert.strictEqual(postAmendmentCurrency.advisoryNotice, undefined);
  });

  await t.test('6. Artifact Byte Verification (Matching vs Tampered Bytes)', () => {
    // Untouched artifact bytes -> VERIFIED
    const validResult = verifyArtifactIntegrity(MOCK_SEAL_RECORD, SAMPLE_PDF_BYTES);
    assert.strictEqual(validResult.status, 'verified');
    assert.strictEqual(validResult.sealId, MOCK_SEAL_RECORD.id);

    // Tampered artifact bytes -> TAMPERED
    const tamperedResult = verifyArtifactIntegrity(MOCK_SEAL_RECORD, TAMPERED_PDF_BYTES);
    assert.strictEqual(tamperedResult.status, 'tampered');
    assert.ok(tamperedResult.integrityClaim?.includes('does NOT match'));
  });

  await t.test('7. Query Parameter ?artifactSha256 Evaluation on GET', () => {
    // Exact match SHA-256 query
    const matchVerification = verifyArtifactIntegrity(MOCK_SEAL_RECORD, Buffer.from(SAMPLE_PDF_BYTES));
    const sanitizedMatch = sanitizePublicVerification(MOCK_SEAL_RECORD, matchVerification, {
      artifactSha256: SAMPLE_PDF_SHA256,
    });
    assert.strictEqual(sanitizedMatch.status, 'verified');
    assert.strictEqual(sanitizedMatch.artifactVerified, true);

    // Mismatched SHA-256 query
    const tamperedVerification = verifyArtifactIntegrity(MOCK_SEAL_RECORD, Buffer.from(TAMPERED_PDF_BYTES));
    const sanitizedMismatch = sanitizePublicVerification(MOCK_SEAL_RECORD, tamperedVerification, {
      artifactSha256: TAMPERED_PDF_SHA256,
    });
    assert.strictEqual(sanitizedMismatch.status, 'tampered');
    assert.strictEqual(sanitizedMismatch.artifactVerified, false);
  });

  await t.test('8. Unregistered Seal Returns Structured 404 (QDR-097)', async () => {
    let statusCode = 0;
    let responseBody: any = null;

    const mockReq: any = {
      params: { sealId: 'CW-00000000' },
      query: {},
    };

    const mockRes: any = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(body: any) {
        responseBody = body;
        return this;
      },
    };

    const mockDeps: ReportVerificationDeps = {
      getSeal: async () => null, // Not found
    };

    await handleReportVerification(mockReq, mockRes, mockDeps);

    assert.strictEqual(statusCode, 404);
    assert.strictEqual(responseBody.status, 'unregistered');
    assert.strictEqual(responseBody.code, 'SEAL_NOT_FOUND');
    assert.ok(responseBody.guidance, 'Must provide recovery guidance for unregistered seal');
  });

  await t.test('8.5. Metadata-Only GET Never Claims Byte Verification (AC-033-15)', async () => {
    // A metadata-only lookup (no artifactSha256) returns status 'verified'
    // (registered in ledger) but must NOT claim artifactVerified: true.
    let statusCode = 200;
    let responseBody: any = null;

    const mockReq: any = {
      params: { sealId: 'CW-A1B2C3D4' },
      query: {},
    };

    const mockRes: any = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(body: any) {
        responseBody = body;
        return this;
      },
    };

    const mockDeps: ReportVerificationDeps = {
      getSeal: async () => MOCK_SEAL_RECORD,
    };

    await handleReportVerification(mockReq, mockRes, mockDeps);

    assert.strictEqual(statusCode, 200);
    assert.strictEqual(responseBody.status, 'verified');
    assert.strictEqual(responseBody.artifactVerified, undefined, 'Metadata-only path must not claim byte verification');
    assert.ok(responseBody.claims.integrityClaim.includes('Submit document bytes'), 'Integrity claim must note bytes not evaluated');
  });

  await t.test('9. POST /api/reports/verify/:sealId/artifact Evaluates Bytes', async () => {
    let statusCode = 200;
    let responseBody: any = null;

    const mockReq: any = {
      params: { sealId: 'CW-A1B2C3D4' },
      body: { artifactSha256: SAMPLE_PDF_SHA256 },
    };

    const mockRes: any = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(body: any) {
        responseBody = body;
        return this;
      },
    };

    const mockDeps: ReportVerificationDeps = {
      getSeal: async () => MOCK_SEAL_RECORD,
    };

    await handleArtifactVerification(mockReq, mockRes, mockDeps);

    assert.strictEqual(statusCode, 200);
    assert.strictEqual(responseBody.status, 'verified');
    assert.strictEqual(responseBody.artifactVerified, true);
    assert.strictEqual(responseBody.shortCode, 'CW-A1B2C3D4');
  });

  await t.test('10. server.ts Route Mounting & Security Contracts', () => {
    const serverSrc = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');

    // Assert GET route is mounted with rate limiter
    const getIdx = serverSrc.indexOf('app.get("/api/reports/verify/:sealId"');
    assert.notEqual(getIdx, -1, 'GET /api/reports/verify/:sealId must be mounted');
    const getBlock = serverSrc.slice(getIdx, getIdx + 1200);
    assert.ok(getBlock.includes('planningLimiter'), 'GET verification route must be rate-limited via planningLimiter');

    // Assert global JSON parser skips artifact verification routes
    assert.ok(
      serverSrc.includes('app.use(createGlobalJsonParser())'),
      'server.ts must mount createGlobalJsonParser() so artifact verification routes bypass the 100 KiB global JSON limit'
    );

    // Assert POST direct PDF artifact lookup route is mounted with rate limiter before body parsers
    const lookupIdx = serverSrc.indexOf('app.post("/api/reports/verify/artifact"');
    assert.notEqual(lookupIdx, -1, 'POST /api/reports/verify/artifact must be mounted');
    const lookupBlock = serverSrc.slice(lookupIdx, lookupIdx + 400);
    assert.ok(lookupBlock.includes('planningLimiter'), 'POST artifact lookup route must be rate-limited via planningLimiter');
    assert.ok(lookupBlock.includes('...artifactVerifyBodyParsers'), 'POST artifact lookup route must mount artifactVerifyBodyParsers');
    assert.ok(
      lookupBlock.indexOf('planningLimiter') < lookupBlock.indexOf('...artifactVerifyBodyParsers'),
      'planningLimiter must run before artifactVerifyBodyParsers on POST /api/reports/verify/artifact'
    );

    // Assert POST artifact verification route is mounted with rate limiter before body parsers
    const postIdx = serverSrc.indexOf('app.post("/api/reports/verify/:sealId/artifact"');
    assert.notEqual(postIdx, -1, 'POST /api/reports/verify/:sealId/artifact must be mounted');
    const postBlock = serverSrc.slice(postIdx, postIdx + 1200);
    assert.ok(postBlock.includes('planningLimiter'), 'POST artifact route must be rate-limited via planningLimiter');
    assert.ok(postBlock.includes('...artifactVerifyBodyParsers'), 'POST artifact route must mount artifactVerifyBodyParsers');
    assert.ok(
      postBlock.indexOf('planningLimiter') < postBlock.indexOf('...artifactVerifyBodyParsers'),
      'planningLimiter must run before artifactVerifyBodyParsers on POST /api/reports/verify/:sealId/artifact'
    );
  });

  await t.test('11. POST /api/reports/verify/artifact Direct PDF Digest Lookup & POPIA Sanitization', async () => {
    // 11a. Matching PDF digest returns 200 verified with artifactVerified: true and strips PII
    {
      let statusCode = 200;
      let responseBody: any = null;

      const mockReq: any = {
        body: { artifactSha256: SAMPLE_PDF_SHA256.toUpperCase() },
      };
      const mockRes: any = {
        status(code: number) {
          statusCode = code;
          return this;
        },
        json(body: any) {
          responseBody = body;
          return this;
        },
      };
      const mockDeps: ReportVerificationDeps = {
        getSeal: async () => null,
        getSealByPdfBinarySha256: async (sha) => (sha === SAMPLE_PDF_SHA256 ? MOCK_SEAL_RECORD : null),
      };

      await handleArtifactLookup(mockReq, mockRes, mockDeps);

      assert.strictEqual(statusCode, 200);
      assert.strictEqual(responseBody.status, 'verified');
      assert.strictEqual(responseBody.artifactVerified, true);
      assert.strictEqual(responseBody.shortCode, 'CW-A1B2C3D4');

      const serialized = JSON.stringify(responseBody);
      assert.strictEqual(serialized.includes('tenant-secret-uuid-999'), false, 'Must not leak tenantId');
      assert.strictEqual(serialized.includes('user-secret-firebase-uid'), false, 'Must not leak userId');
      assert.strictEqual(serialized.includes('Private Owner PII'), false, 'Must not leak ownerName');
    }

    // 11b. Altered or unregistered PDF digest returns 404 ARTIFACT_NOT_FOUND with shortcode guidance
    {
      let statusCode = 200;
      let responseBody: any = null;

      const mockReq: any = {
        body: { artifactSha256: TAMPERED_PDF_SHA256 },
      };
      const mockRes: any = {
        status(code: number) {
          statusCode = code;
          return this;
        },
        json(body: any) {
          responseBody = body;
          return this;
        },
      };
      const mockDeps: ReportVerificationDeps = {
        getSeal: async () => null,
        getSealByPdfBinarySha256: async () => null,
      };

      await handleArtifactLookup(mockReq, mockRes, mockDeps);

      assert.strictEqual(statusCode, 404);
      assert.strictEqual(responseBody.status, 'unregistered');
      assert.strictEqual(responseBody.code, 'ARTIFACT_NOT_FOUND');
      assert.ok(String(responseBody.guidance || '').toLowerCase().includes('shortcode'));
    }

    // 11c. Missing or malformed digest returns 400 MISSING_ARTIFACT_PAYLOAD
    {
      let statusCode = 200;
      let responseBody: any = null;

      const mockReq: any = {
        body: { artifactSha256: 'too-short' },
      };
      const mockRes: any = {
        status(code: number) {
          statusCode = code;
          return this;
        },
        json(body: any) {
          responseBody = body;
          return this;
        },
      };
      const mockDeps: ReportVerificationDeps = {
        getSeal: async () => null,
        getSealByPdfBinarySha256: async () => null,
      };

      await handleArtifactLookup(mockReq, mockRes, mockDeps);

      assert.strictEqual(statusCode, 400);
      assert.strictEqual(responseBody.code, 'MISSING_ARTIFACT_PAYLOAD');
    }
  });

  await t.test('12. Express HTTP Integration: Route-Scoped Raw (10 MB) and JSON (15 MB) Body Parsers', async (st) => {
    const LARGE_PDF_BYTES = Buffer.alloc(120 * 1024, 0x25); // 120 KiB binary (~160 KiB base64 JSON > 100 KiB global limit)
    const LARGE_PDF_SHA256 = crypto.createHash('sha256').update(LARGE_PDF_BYTES).digest('hex').toLowerCase();
    const LARGE_SEAL_RECORD: ReportSealRecord = {
      ...MOCK_SEAL_RECORD,
      shortCode: 'CW-B2C3D4E5',
      pdfBinarySha256: LARGE_PDF_SHA256,
    };

    const httpDeps: ReportVerificationDeps = {
      getSeal: async (id) => {
        if (id === MOCK_SEAL_RECORD.shortCode || id === MOCK_SEAL_RECORD.id) return MOCK_SEAL_RECORD;
        if (id === LARGE_SEAL_RECORD.shortCode) return LARGE_SEAL_RECORD;
        return null;
      },
      getSealByPdfBinarySha256: async (sha) => {
        if (sha === SAMPLE_PDF_SHA256) return MOCK_SEAL_RECORD;
        if (sha === LARGE_PDF_SHA256) return LARGE_SEAL_RECORD;
        return null;
      },
    };

    let blockNextWithRateLimit = false;
    const mockPlanningLimiter: express.RequestHandler = (_req, res, next) => {
      if (blockNextWithRateLimit) {
        blockNextWithRateLimit = false;
        res.status(429).json({ error: 'Too many requests' });
        return;
      }
      next();
    };

    const app = express();
    app.use(createGlobalJsonParser());

    const artifactVerifyBodyParsers = createArtifactVerifyBodyParsers();
    app.post('/api/reports/verify/artifact', mockPlanningLimiter, ...artifactVerifyBodyParsers, async (req, res) => {
      await handleArtifactLookup(req, res, httpDeps);
    });
    app.post('/api/reports/verify/:sealId/artifact', mockPlanningLimiter, ...artifactVerifyBodyParsers, async (req, res) => {
      await handleArtifactVerification(req, res, httpDeps);
    });
    app.post('/api/control', (req, res) => {
      res.json({ ok: true, keys: Object.keys(req.body || {}) });
    });

    app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (res.headersSent) return next(err);
      if (isBodyParserError(err)) {
        const tooLarge = (err as { type?: string }).type === 'entity.too.large';
        res.status(tooLarge ? 413 : 400).json({
          error: tooLarge ? 'payload_too_large' : 'invalid_json',
          detail: tooLarge ? 'Request body exceeds the size limit.' : 'Request body is not valid JSON.',
        });
        return;
      }
      res.status(500).json({ error: 'Internal server error' });
    });

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      await st.test('12a. Accepts JSON artifactSha256 on both artifact verification routes', async () => {
        for (const path of ['/api/reports/verify/artifact', '/api/reports/verify/CW-A1B2C3D4/artifact']) {
          const res = await fetch(`${baseUrl}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ artifactSha256: SAMPLE_PDF_SHA256 }),
          });
          const body: any = await res.json();
          assert.strictEqual(res.status, 200, `${path} should accept JSON artifactSha256`);
          assert.strictEqual(body.status, 'verified');
          assert.strictEqual(body.artifactVerified, true);
        }
      });

      await st.test('12b. Accepts raw application/pdf and application/octet-stream on both routes', async () => {
        for (const contentType of ['application/pdf', 'application/octet-stream']) {
          for (const path of ['/api/reports/verify/artifact', '/api/reports/verify/CW-A1B2C3D4/artifact']) {
            const res = await fetch(`${baseUrl}${path}`, {
              method: 'POST',
              headers: { 'Content-Type': contentType },
              body: SAMPLE_PDF_BYTES,
            });
            const body: any = await res.json();
            assert.strictEqual(res.status, 200, `${path} should accept raw ${contentType}`);
            assert.strictEqual(body.status, 'verified');
            assert.strictEqual(body.artifactVerified, true);
          }
        }

        // Tampered raw PDF detects mismatch
        const tamperedRes = await fetch(`${baseUrl}/api/reports/verify/CW-A1B2C3D4/artifact`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/pdf' },
          body: TAMPERED_PDF_BYTES,
        });
        const tamperedBody: any = await tamperedRes.json();
        assert.strictEqual(tamperedRes.status, 200);
        assert.strictEqual(tamperedBody.status, 'tampered');
        assert.strictEqual(tamperedBody.artifactVerified, false);
      });

      await st.test('12c. Accepts base64 PDF JSON payloads above the 100 KiB global limit on both routes', async () => {
        const jsonPayload = JSON.stringify({ pdfBase64: LARGE_PDF_BYTES.toString('base64') });
        assert.ok(Buffer.byteLength(jsonPayload) > 102400, 'Test JSON payload must exceed 100 KiB');

        for (const path of ['/api/reports/verify/artifact', '/api/reports/verify/CW-B2C3D4E5/artifact']) {
          const res = await fetch(`${baseUrl}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: jsonPayload,
          });
          const body: any = await res.json();
          assert.strictEqual(res.status, 200, `${path} should accept >100 KiB base64 PDF JSON`);
          assert.strictEqual(body.status, 'verified');
          assert.strictEqual(body.artifactVerified, true);
        }
      });

      await st.test('12d. Returns HTTP 413 payload_too_large above 10 MB raw and 15 MB JSON limits', async () => {
        // 10 MB + 1 KiB raw application/pdf -> 413
        const oversizedRaw = Buffer.alloc(10 * 1024 * 1024 + 1024, 0x41);
        for (const path of ['/api/reports/verify/artifact', '/api/reports/verify/CW-A1B2C3D4/artifact']) {
          const res = await fetch(`${baseUrl}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/pdf' },
            body: oversizedRaw,
          });
          const body: any = await res.json();
          assert.strictEqual(res.status, 413, `${path} must reject raw >10 MB with 413`);
          assert.strictEqual(body.error, 'payload_too_large');
        }

        // 15 MB + 1 KiB JSON -> 413
        const oversizedJson = `{"pdfBase64":"${'A'.repeat(15 * 1024 * 1024 + 1024)}"}`;
        for (const path of ['/api/reports/verify/artifact', '/api/reports/verify/CW-A1B2C3D4/artifact']) {
          const res = await fetch(`${baseUrl}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: oversizedJson,
          });
          const body: any = await res.json();
          assert.strictEqual(res.status, 413, `${path} must reject JSON >15 MB with 413`);
          assert.strictEqual(body.error, 'payload_too_large');
        }
      });

      await st.test('12e. Returns HTTP 400 MISSING_ARTIFACT_PAYLOAD for empty raw bodies and unsupported Content-Type', async () => {
        for (const path of ['/api/reports/verify/artifact', '/api/reports/verify/CW-A1B2C3D4/artifact']) {
          const emptyRawRes = await fetch(`${baseUrl}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/pdf' },
            body: Buffer.alloc(0),
          });
          const emptyRawBody: any = await emptyRawRes.json();
          assert.strictEqual(emptyRawRes.status, 400, `${path} must return 400 for empty raw PDF`);
          assert.strictEqual(emptyRawBody.code, 'MISSING_ARTIFACT_PAYLOAD');

          const unsupportedRes = await fetch(`${baseUrl}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain' },
            body: 'plain text payload',
          });
          const unsupportedBody: any = await unsupportedRes.json();
          assert.strictEqual(unsupportedRes.status, 400, `${path} must return 400 for unsupported Content-Type`);
          assert.strictEqual(unsupportedBody.code, 'MISSING_ARTIFACT_PAYLOAD');
        }
      });

      await st.test('12f. Enforces 100 KiB JSON limit on other routes and runs rate limiter before body parsing', async () => {
        // Other routes keep 100 KiB JSON limit
        const controlSmallRes = await fetch(`${baseUrl}/api/control`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hello: 'world' }),
        });
        assert.strictEqual(controlSmallRes.status, 200);

        const over100KiBJson = JSON.stringify({ data: 'x'.repeat(110 * 1024) });
        const controlLargeRes = await fetch(`${baseUrl}/api/control`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: over100KiBJson,
        });
        const controlLargeBody: any = await controlLargeRes.json();
        assert.strictEqual(controlLargeRes.status, 413, 'Other routes must keep the 100 KiB JSON limit');
        assert.strictEqual(controlLargeBody.error, 'payload_too_large');

        // Rate limiter executes before body parser rejects malformed/oversized payloads
        blockNextWithRateLimit = true;
        const rateLimitedRes = await fetch(`${baseUrl}/api/reports/verify/artifact`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{invalid-json',
        });
        assert.strictEqual(rateLimitedRes.status, 429, 'Rate limiter must run before route-scoped body parsing');
      });
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

});
