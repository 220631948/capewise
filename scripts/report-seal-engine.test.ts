/**
 * ============================================================
 * FILE: scripts/report-seal-engine.test.ts
 * PURPOSE:
 *   Test suite for ReportSealEngine: SHA-256 canonical hashing & short-code derivation.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  computeCanonicalPayloadDigest,
  deriveShortCode,
  createReportSealRecord,
  createReportSealRecordWithArtifact,
  verifyReportSealSignature,
} from '../src/services/reports/ReportSealEngine.js';
import type { CanonicalSealPayload } from '../src/services/reports/types.js';

function withSealEnv<T>(overrides: Record<string, string | undefined>, fn: () => T): T {
  const keys = [
    'REPORT_SEAL_HMAC_SECRET',
    'REPORT_SEAL_SIGNING_KEY',
    'REPORT_SEAL_ED25519_PRIVATE_KEY',
    'REPORT_SEAL_ED25519_PUBLIC_KEY',
    'REPORT_SEAL_KEY_ID',
    'REPORT_SEAL_KEYRING_JSON',
  ];
  const saved: Record<string, string | undefined> = {};
  for (const key of keys) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) {
      process.env[key] = value;
    }
  }
  try {
    return fn();
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = saved[key];
      }
    }
  }
}

test('computeCanonicalPayloadDigest: deterministic SHA-256 regardless of object key order', () => {
  const payload1: CanonicalSealPayload = {
    erfNumber: '1234',
    allotmentArea: 'Cape Town',
    valuationZar: 4500000,
    monthlyRatesZar: 2850,
    zoningCode: 'GR2',
    coordinates: [18.4241, -33.9249],
    generatedAt: '2026-10-11T12:00:00.000Z',
    tenantId: 'tenant-test',
  };

  // Same content, different key insertion order
  const payload2: any = {
    tenantId: 'tenant-test',
    generatedAt: '2026-10-11T12:00:00.000Z',
    coordinates: [18.4241, -33.9249],
    zoningCode: 'GR2',
    monthlyRatesZar: 2850,
    valuationZar: 4500000,
    allotmentArea: 'Cape Town',
    erfNumber: '1234',
  };

  const digest1 = computeCanonicalPayloadDigest(payload1);
  const digest2 = computeCanonicalPayloadDigest(payload2);

  assert.equal(digest1.length, 64);
  assert.equal(digest1, digest2, 'Digest must be deterministic across key order');
});

test('deriveShortCode: generates CW- prefixed 8-char uppercase hex code', () => {
  const fullDigest = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  const shortCode = deriveShortCode(fullDigest);

  assert.equal(shortCode, 'CW-E3B0C442');
  assert.equal(shortCode.startsWith('CW-'), true);
  assert.equal(shortCode.length, 11);
});

test('createReportSealRecord: assembles full Record with canonical json', () => {
  const payload: CanonicalSealPayload = {
    erfNumber: '5678',
    allotmentArea: 'Claremont',
    valuationZar: 6200000,
    monthlyRatesZar: 4100,
    zoningCode: 'GB1',
    coordinates: [18.468, -33.985],
    generatedAt: '2026-10-11T10:00:00.000Z',
    tenantId: 'org-law',
  };

  const record = createReportSealRecord(payload, {
    parcelId: 'parcel-cl-5678',
    reportType: 'due_diligence_dossier',
  });

  assert.equal(record.id.length, 64);
  assert.equal(record.shortCode.startsWith('CW-'), true);
  assert.equal(record.erfNumber, '5678');
  assert.equal(record.reportType, 'due_diligence_dossier');
  assert.ok(record.canonicalJson);
  assert.ok(record.signature, 'createReportSealRecord must attach a server signature');
  assert.ok(record.signatureAlgorithm);
  assert.ok(record.keyId);
});

test('server-side HMAC-SHA256 signing verifies valid seal and rejects modified digest or artifact hash', () => {
  withSealEnv(
    {
      REPORT_SEAL_HMAC_SECRET: 'test-hmac-secret-material-for-unit-tests-only',
      REPORT_SEAL_KEY_ID: 'hmac-unit-v1',
    },
    () => {
      const payload: CanonicalSealPayload = {
        erfNumber: '1042',
        allotmentArea: 'Retreat',
        valuationZar: 4200000,
        monthlyRatesZar: 2600,
        zoningCode: 'SR1',
        coordinates: [18.4241, -33.9249],
        generatedAt: '2026-10-11T10:00:00.000Z',
        tenantId: 'org-hmac',
      };
      const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'utf8');
      const record = createReportSealRecordWithArtifact(
        payload,
        { parcelId: 'parcel-1042', reportType: 'valuation_objection' },
        pdfBytes
      );

      assert.equal(record.signatureAlgorithm, 'HMAC-SHA256');
      assert.equal(record.keyId, 'hmac-unit-v1');
      assert.equal(verifyReportSealSignature(record).status, 'valid');

      // Modifying id or pdfBinarySha256 invalidates the signature
      assert.equal(
        verifyReportSealSignature({ ...record, id: 'f'.repeat(64) }).status,
        'invalid'
      );
      assert.equal(
        verifyReportSealSignature({ ...record, pdfBinarySha256: '0'.repeat(64) }).status,
        'invalid'
      );
    }
  );
});

test('server-side Ed25519 keypair signing and keyId keyring rotation verify old and new seals', () => {
  const kpV1 = crypto.generateKeyPairSync('ed25519');
  const kpV2 = crypto.generateKeyPairSync('ed25519');
  const privV1 = kpV1.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubV1 = kpV1.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privV2 = kpV2.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubV2 = kpV2.publicKey.export({ type: 'spki', format: 'pem' }).toString();

  const payload: CanonicalSealPayload = {
    erfNumber: '7711',
    allotmentArea: 'Claremont',
    valuationZar: 8900000,
    monthlyRatesZar: 5300,
    zoningCode: 'GR4',
    coordinates: [18.465, -33.985],
    generatedAt: '2026-10-11T10:00:00.000Z',
    tenantId: 'org-ed25519',
  };
  const pdfBytes = Buffer.from('%PDF-1.4\nEd25519 test artifact\n%%EOF\n', 'utf8');

  const sealV1 = withSealEnv(
    {
      REPORT_SEAL_ED25519_PRIVATE_KEY: privV1,
      REPORT_SEAL_ED25519_PUBLIC_KEY: pubV1,
      REPORT_SEAL_KEY_ID: 'ed25519-2026-q1',
    },
    () =>
      createReportSealRecordWithArtifact(
        payload,
        { parcelId: 'parcel-7711', reportType: 'due_diligence_dossier' },
        pdfBytes
      )
  );

  assert.equal(sealV1.signatureAlgorithm, 'Ed25519');
  assert.equal(sealV1.keyId, 'ed25519-2026-q1');

  // Rotate active key to v2 while retaining v1 public key in keyring
  withSealEnv(
    {
      REPORT_SEAL_ED25519_PRIVATE_KEY: privV2,
      REPORT_SEAL_ED25519_PUBLIC_KEY: pubV2,
      REPORT_SEAL_KEY_ID: 'ed25519-2026-q2',
      REPORT_SEAL_KEYRING_JSON: JSON.stringify([
        { keyId: 'ed25519-2026-q1', algorithm: 'Ed25519', publicKeyPem: pubV1 },
      ]),
    },
    () => {
      const sealV2 = createReportSealRecordWithArtifact(
        payload,
        { parcelId: 'parcel-7711', reportType: 'due_diligence_dossier' },
        pdfBytes
      );
      assert.equal(sealV2.keyId, 'ed25519-2026-q2');
      assert.equal(verifyReportSealSignature(sealV2).status, 'valid');
      assert.equal(
        verifyReportSealSignature(sealV1).status,
        'valid',
        'Rotated key v1 must still verify via keyring lookup'
      );
      assert.equal(
        verifyReportSealSignature({ ...sealV1, pdfBinarySha256: 'a'.repeat(64) }).status,
        'invalid',
        'Tampered pdfBinarySha256 must fail Ed25519 verification'
      );
    }
  );
});
