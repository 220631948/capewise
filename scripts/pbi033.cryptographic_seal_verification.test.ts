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

import {
  isValidSealIdentifier,
  normalizeSealIdentifier,
  evaluateStatutoryCurrency,
  sanitizePublicVerification,
  handleReportVerification,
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

    // Assert POST artifact verification route is mounted with rate limiter
    const postIdx = serverSrc.indexOf('app.post("/api/reports/verify/:sealId/artifact"');
    assert.notEqual(postIdx, -1, 'POST /api/reports/verify/:sealId/artifact must be mounted');
    const postBlock = serverSrc.slice(postIdx, postIdx + 1200);
    assert.ok(postBlock.includes('planningLimiter'), 'POST artifact route must be rate-limited via planningLimiter');
  });

  await t.test('11. Stale Seal Returns Zoning-Specific Currency, R99 Pricing, and Zero PII', async () => {
    let statusCode = 200;
    let responseBody: any = null;

    const staleSeal: ReportSealRecord = {
      ...MOCK_SEAL_RECORD,
      id: 'b'.repeat(64),
      shortCode: 'CW-STALE001',
      generatedAt: '2018-05-15T10:00:00.000Z',
      statutorySchemeVersion: 'DMS-2015-v1.0',
      zoningCode: 'SR1',
      tenantId: 'tenant-private-secret',
      generatedByUserId: 'uid-private-secret',
    };

    const mockReq: any = {
      params: { sealId: 'CW-STALE001' },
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

    await handleReportVerification(mockReq, mockRes, {
      getSeal: async () => staleSeal,
    });

    assert.strictEqual(statusCode, 200);
    assert.strictEqual(responseBody.statutoryCurrency.schemeCurrent, false);
    assert.strictEqual(responseBody.statutoryCurrency.amendmentDetected, true);
    assert.strictEqual(responseBody.statutoryCurrency.discountedReassessmentAvailable, true);
    assert.strictEqual(responseBody.statutoryCurrency.discountedPriceZar, 99);
    assert.ok(responseBody.statutoryCurrency.amendmentTitle);
    assert.ok(responseBody.statutoryCurrency.summaryOfChanges);
    assert.ok(Array.isArray(responseBody.statutoryCurrency.affectedFields));
    assert.strictEqual(responseBody.parcelId, staleSeal.parcelId);

    const serialized = JSON.stringify(responseBody);
    assert.strictEqual(serialized.includes('tenant-private-secret'), false, 'Must not leak tenantId');
    assert.strictEqual(serialized.includes('uid-private-secret'), false, 'Must not leak generatedByUserId');
    assert.strictEqual(serialized.includes('Private Owner PII'), false, 'Must not leak ownerName');
  });

  await t.test('12. Superseded Seal Returns supersededBySealId from ReportSealStore with Zero PII', async () => {
    let statusCode = 200;
    let responseBody: any = null;

    const historicalSeal: ReportSealRecord = {
      ...MOCK_SEAL_RECORD,
      id: 'c'.repeat(64),
      shortCode: 'CW-OLD00001',
      generatedAt: '2018-05-15T10:00:00.000Z',
      statutorySchemeVersion: 'DMS-2015-v1.0',
    };

    const supersedingSeal: ReportSealRecord = {
      ...MOCK_SEAL_RECORD,
      id: 'd'.repeat(64),
      shortCode: 'CW-NEW00002',
      generatedAt: '2026-10-31T10:00:00.000Z',
      statutorySchemeVersion: 'DMS-2015-v2.4',
      supersedesSealId: historicalSeal.id,
    };

    const seals = new Map<string, ReportSealRecord>([
      [historicalSeal.id, historicalSeal],
      [supersedingSeal.id, supersedingSeal],
    ]);

    const mockSealStore = new ReportSealStore({
      db: {
        collection: () => ({
          doc: (id: string) => ({
            get: async () => ({
              exists: seals.has(id.toLowerCase().trim()),
              data: () => seals.get(id.toLowerCase().trim()),
            }),
          }),
          where: (field: string, _op: string, val: any) => ({
            limit: () => ({
              get: async () => {
                const matches = [...seals.values()].filter((r: any) => r[field] === val);
                return {
                  empty: matches.length === 0,
                  docs: matches.map((m) => ({ data: () => m })),
                };
              },
            }),
          }),
        }),
      } as any,
    });

    const mockReq: any = {
      params: { sealId: 'CW-OLD00001' },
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

    await handleReportVerification(mockReq, mockRes, {
      getSeal: async () => historicalSeal,
      sealStore: mockSealStore,
    });

    assert.strictEqual(statusCode, 200);
    assert.strictEqual(responseBody.statutoryCurrency.schemeCurrent, false);
    assert.strictEqual(responseBody.statutoryCurrency.supersededBySealId, 'CW-NEW00002');
    assert.strictEqual(responseBody.statutoryCurrency.discountedReassessmentAvailable, false);
    assert.strictEqual(JSON.stringify(responseBody).includes('tenant-secret-uuid-999'), false);
  });

});
