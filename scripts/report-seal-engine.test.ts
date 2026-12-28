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
  computeCanonicalPayloadDigest,
  deriveShortCode,
  createReportSealRecord,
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

test('computeCanonicalPayloadDigest: recursively sorts object keys inside arrays and serializes Date values to ISO 8601', () => {
  const fixedDate = new Date('2026-10-11T12:34:56.789Z');
  const payloadA: any = {
    erfNumber: '1234',
    allotmentArea: 'Cape Town',
    valuationZar: 4500000,
    monthlyRatesZar: 2850,
    zoningCode: 'GR2',
    coordinates: [18.4241, -33.9249],
    generatedAt: fixedDate,
    tenantId: 'tenant-test',
    nestedItems: [
      { zKey: 1, aKey: 'first', meta: { b: true, a: fixedDate } },
      { second: [{ y: 2, x: 1 }] },
    ],
  };

  const payloadB: any = {
    tenantId: 'tenant-test',
    nestedItems: [
      { meta: { a: '2026-10-11T12:34:56.789Z', b: true }, aKey: 'first', zKey: 1 },
      { second: [{ x: 1, y: 2 }] },
    ],
    generatedAt: '2026-10-11T12:34:56.789Z',
    coordinates: [18.4241, -33.9249],
    zoningCode: 'GR2',
    monthlyRatesZar: 2850,
    valuationZar: 4500000,
    allotmentArea: 'Cape Town',
    erfNumber: '1234',
  };

  const digestA = computeCanonicalPayloadDigest(payloadA);
  const digestB = computeCanonicalPayloadDigest(payloadB);
  assert.equal(digestA.length, 64);
  assert.equal(digestA, digestB, 'Array element object keys and Date instances must canonicalize identically');

  const record = createReportSealRecord(payloadA, {
    parcelId: 'parcel-1234',
    reportType: 'feasibility_dossier',
    dossierProfile: 'TIER_1_FACTUAL',
  });
  assert.equal(record.dossierProfile, 'TIER_1_FACTUAL');
  assert.ok(record.canonicalJson.includes('"2026-10-11T12:34:56.789Z"'));
  assert.ok(record.canonicalJson.includes('{"aKey":"first","meta":{"a":"2026-10-11T12:34:56.789Z","b":true},"zKey":1}'));
});
