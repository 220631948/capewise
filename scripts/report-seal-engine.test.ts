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
  canonicalizeObject,
  computeCanonicalPayloadDigest,
  deriveShortCode,
  createReportSealRecord,
} from '../src/services/reports/ReportSealEngine.js';
import {
  canonicalizeObject as browserCanonicalizeObject,
  computeCanonicalPayloadDigestAsync,
} from '../src/services/reports/browserSealDigest.js';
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

test('canonicalizeObject: recursively sorts object keys inside arrays and matches browserSealDigest', async () => {
  const inputA = {
    items: [
      { z: 1, a: 2, nested: { d: 4, b: 3 } },
      { y: 'second', b: 'first' },
    ],
  };
  const inputB = {
    items: [
      { nested: { b: 3, d: 4 }, a: 2, z: 1 },
      { b: 'first', y: 'second' },
    ],
  };

  assert.equal(canonicalizeObject(inputA), canonicalizeObject(inputB));
  assert.equal(canonicalizeObject(inputA), browserCanonicalizeObject(inputB));

  const nodeDigestA = computeCanonicalPayloadDigest(inputA as unknown as CanonicalSealPayload);
  const nodeDigestB = computeCanonicalPayloadDigest(inputB as unknown as CanonicalSealPayload);
  const browserDigestB = await computeCanonicalPayloadDigestAsync(inputB as unknown as CanonicalSealPayload);
  assert.equal(nodeDigestA, nodeDigestB);
  assert.equal(nodeDigestA, browserDigestB);
});

test('canonicalizeObject: serializes Date instances to ISO 8601 strings instead of empty objects', () => {
  const iso = '2026-12-28T08:30:00.000Z';
  const withDate = {
    generatedAt: new Date(iso),
    history: [{ at: new Date(iso), label: 'sealed' }],
  };
  const withString = {
    generatedAt: iso,
    history: [{ label: 'sealed', at: iso }],
  };

  const json = canonicalizeObject(withDate);
  assert.equal(json.includes('{}'), false, 'Date must never serialize to {}');
  assert.equal(json, canonicalizeObject(withString));
  assert.equal(json, browserCanonicalizeObject(withDate));
});
