/**
 * ============================================================
 * FILE: scripts/report-seal-engine.test.ts
 * PURPOSE:
 *   Test suite for ReportSealEngine: SHA-256 canonical hashing & short-code derivation.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeArtifactDigest,
  computeCanonicalPayloadDigest,
  createArtifactBoundSealRecord,
  createReportSealRecord,
  deriveShortCode,
} from '../src/services/reports/ReportSealEngine.js';
import type { CanonicalSealPayload } from '../src/services/reports/types.js';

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
});

test('computeArtifactDigest: SHA-256 over PDF artifact bytes, deterministic', () => {
  const bytesA = Buffer.from('%PDF-1.4 fake pdf content A');
  const bytesB = Buffer.from('%PDF-1.4 fake pdf content B');
  const bytesACopy = Buffer.from('%PDF-1.4 fake pdf content A');

  const digestA = computeArtifactDigest(bytesA);
  const digestB = computeArtifactDigest(bytesB);
  const digestACopy = computeArtifactDigest(bytesACopy);

  assert.equal(digestA.length, 64);
  assert.equal(/^[0-9a-f]+$/.test(digestA), true, 'digest is lowercase hex');
  assert.equal(digestA, digestACopy, 'same bytes produce same digest');
  assert.notEqual(digestA, digestB, 'different bytes produce different digest');
});

test('createArtifactBoundSealRecord: binds artifact digest and byte length', () => {
  const payload: CanonicalSealPayload = {
    erfNumber: '9999',
    allotmentArea: 'Sea Point',
    valuationZar: 8500000,
    monthlyRatesZar: 5400,
    zoningCode: 'GR2',
    coordinates: [18.461, -33.941],
    generatedAt: '2026-10-28T10:00:00.000Z',
    tenantId: 'org-bank',
  };
  const pdfBytes = Buffer.from('%PDF-1.7 sealed dossier bytes');

  const record = createArtifactBoundSealRecord(payload, {
    parcelId: 'parcel-sp-9999',
    reportType: 'feasibility_dossier',
    pdfBytes,
  });

  assert.equal(record.id.length, 64);
  assert.equal(record.shortCode.startsWith('CW-'), true);
  assert.equal(record.artifactDigest, computeArtifactDigest(pdfBytes));
  assert.equal(record.pdfByteLength, pdfBytes.length);
  assert.equal(record.reportType, 'feasibility_dossier');
});

test('createArtifactBoundSealRecord: backward compatible without pdfBytes', () => {
  const payload: CanonicalSealPayload = {
    erfNumber: '1111',
    allotmentArea: 'Woodstock',
    valuationZar: 3200000,
    monthlyRatesZar: 1900,
    zoningCode: 'GB1',
    coordinates: [18.449, -33.953],
    generatedAt: '2026-10-28T11:00:00.000Z',
    tenantId: 'org-conveyancer',
  };

  const record = createArtifactBoundSealRecord(payload, {
    parcelId: 'parcel-ws-1111',
    reportType: 'valuation_objection_pack',
  });

  assert.equal(record.artifactDigest, undefined);
  assert.equal(record.pdfByteLength, undefined);
  assert.equal(record.reportType, 'valuation_objection_pack');
  assert.ok(record.canonicalJson.length > 0);
});

test('computeArtifactDigest: tampered bytes produce a different digest (artifact-bound verification)', () => {
  const original = Buffer.from('%PDF-1.4 original dossier content with valuation 8500000');
  const tampered = Buffer.from('%PDF-1.4 original dossier content with valuation 8500001'); // single byte changed

  const originalDigest = computeArtifactDigest(original);
  const tamperedDigest = computeArtifactDigest(tampered);

  assert.notEqual(originalDigest, tamperedDigest, 'tampered bytes must not match the sealed digest');
  assert.equal(originalDigest.length, 64);
  assert.equal(tamperedDigest.length, 64);
});
