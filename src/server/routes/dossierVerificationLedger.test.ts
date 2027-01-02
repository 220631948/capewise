/**
 * ============================================================
 * FILE: src/server/routes/dossierVerificationLedger.test.ts
 * PURPOSE:
 *   Unit and benchmark tests for DossierVerificationLedger and
 *   resolveDossierVerificationRecord in src/server/routes/dossierVerificationLedger.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify bounded LRU eviction and recency refresh on exact/indexed lookups
 *   - Verify timestamped TTL expiration with a deterministic synthetic clock
 *   - Verify secondary index cleanup (prefixIndex & shortCodeIndex) on eviction,
 *     expiration, overwrite, and delete
 *   - Verify O(1) prefix lookups including 8-char prefix collision buckets and
 *     case-insensitive shortCode lookups
 *   - Verify Firestore ReportSealStore fallback (getSealById, getSealByShortCode
 *     with startsWith verification, safe canonicalJson parsing, undefined db,
 *     and Firestore errors)
 *   - Benchmark flat O(1) 404 miss latency across 1,000 entries
 *
 * ARCHITECTURE ROLE:
 *   Verification suite for bounded dossier verification caching and lookup paths.
 *
 * KEY ELEMENTS:
 *   - makeDigest, makeRecord, createMockSealDb
 *   - LRU, TTL, secondary index cleanup, prefix collision, Firestore fallback,
 *     and 1,000-entry 404 latency benchmark tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:perf_hooks
 *   - ./dossierVerificationLedger.ts
 *   - ../../services/reports/ReportSealEngine.ts
 *   - ../../services/reports/types.ts
 *
 * DATA FLOW:
 *   Input: Synthetic digests, records, mock Firestore seal store, synthetic clock.
 *   Output: Assertions on eviction order, index counts, fallback records, and latency.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Updated outage tests to assert VerificationStoreUnavailableError and
 *     telemetry capture on null db and Firestore errors while preserving warm cache hits.
 *   - 2026-12-24: Created alongside DossierVerificationLedger implementation.
 *
 * AI AGENT NOTES:
 *   - Uses deterministic synthetic clock for TTL tests (no real sleeps).
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import {
  DossierVerificationLedger,
  reportSealRecordToLedgerRecord,
  resolveDossierVerificationRecord,
  type VerificationLedgerRecord,
} from './dossierVerificationLedger.ts';
import { deriveShortCode } from '../../services/reports/ReportSealEngine.ts';
import { VerificationStoreUnavailableError } from '../../services/reports/ReportVerificationService.ts';
import type { ReportSealRecord } from '../../services/reports/types.ts';

function makeDigest(prefix: string, fillChar = '0'): string {
  const clean = prefix.toLowerCase();
  return (clean + fillChar.repeat(64)).slice(0, 64);
}

function makeRecord(
  digest: string,
  overrides: Partial<VerificationLedgerRecord> = {}
): VerificationLedgerRecord {
  const normalized = digest.toLowerCase();
  return {
    dossierId: overrides.dossierId ?? `dossier-${normalized.slice(0, 8)}`,
    sha256Digest: normalized,
    canonicalPayload: overrides.canonicalPayload ?? JSON.stringify({ dossierId: `dossier-${normalized.slice(0, 8)}` }),
    metadata: overrides.metadata ?? { erfNumber: '1042', suburb: 'Retreat' },
    createdAt: overrides.createdAt ?? '2026-12-24T12:00:00Z',
    tenantId: overrides.tenantId ?? 'tenant-alpha',
  };
}

function makeSealRecord(digest: string, overrides: Partial<ReportSealRecord> = {}): ReportSealRecord {
  const id = digest.toLowerCase();
  const dossierId = `dossier-${id.slice(0, 8)}`;
  return {
    id,
    shortCode: overrides.shortCode ?? deriveShortCode(id),
    parcelId: overrides.parcelId ?? 'erf-1042',
    erfNumber: overrides.erfNumber ?? '1042',
    allotmentArea: overrides.allotmentArea ?? 'Retreat',
    valuationZar: overrides.valuationZar ?? 3500000,
    monthlyRatesZar: overrides.monthlyRatesZar ?? 2100,
    zoningCode: overrides.zoningCode ?? 'SR1',
    coordinates: overrides.coordinates ?? [18.4241, -33.9249],
    tenantId: overrides.tenantId ?? 'tenant-alpha',
    generatedAt: overrides.generatedAt ?? '2026-12-24T12:00:00Z',
    expiresAt: overrides.expiresAt ?? null,
    reportType: overrides.reportType ?? 'due_diligence_dossier',
    canonicalJson:
      overrides.canonicalJson ??
      JSON.stringify({
        dossierId,
        erfNumber: '1042',
        suburb: 'Retreat',
        zoningCode: 'SR1',
        valuationZar: 3500000,
      }),
  };
}

function createMockSealDb(records: ReportSealRecord[], options: { shouldThrow?: boolean } = {}) {
  let docGetCalls = 0;
  let queryGetCalls = 0;

  const db = {
    collection(_name: string) {
      return {
        doc(id: string) {
          return {
            async get() {
              docGetCalls += 1;
              if (options.shouldThrow) {
                throw new Error('FIRESTORE_UNAVAILABLE');
              }
              const found = records.find((r) => r.id.toLowerCase() === id.toLowerCase());
              return {
                exists: Boolean(found),
                data: () => found,
              };
            },
          };
        },
        where(field: string, _op: string, val: unknown) {
          return {
            limit(_n: number) {
              return {
                async get() {
                  queryGetCalls += 1;
                  if (options.shouldThrow) {
                    throw new Error('FIRESTORE_UNAVAILABLE');
                  }
                  const matched = records.filter((r) => (r as any)[field] === val);
                  return {
                    empty: matched.length === 0,
                    docs: matched.slice(0, 1).map((r) => ({ data: () => r })),
                  };
                },
              };
            },
          };
        },
      };
    },
  };

  return {
    db,
    getCounts: () => ({ docGetCalls, queryGetCalls }),
  };
}

test('LRU eviction caps size, refreshes recency on reads, and cleans secondary indexes', () => {
  const clock = 1000;
  const ledger = new DossierVerificationLedger(3, 60_000, () => clock);

  const d1 = makeDigest('11111111aaaa');
  const d2 = makeDigest('22222222bbbb');
  const d3 = makeDigest('33333333cccc');
  const d4 = makeDigest('44444444dddd');

  ledger.set(d1, makeRecord(d1, { metadata: { shortCode: 'CW-CUSTOM01' } }));
  ledger.set(d2, makeRecord(d2));
  ledger.set(d3, makeRecord(d3));

  assert.equal(ledger.size, 3);

  // Access d1 via shortCode to promote it to MRU; d2 becomes LRU
  const hit1 = ledger.findByIdOrShortCode('cw-custom01');
  assert.equal(hit1?.sha256Digest, d1);

  // Inserting d4 should evict d2 (the LRU entry)
  ledger.set(d4, makeRecord(d4));

  assert.equal(ledger.size, 3);
  assert.equal(ledger.get(d2), undefined);
  assert.equal(ledger.findByDigestOrPrefix('22222222'), undefined);
  assert.equal(ledger.findByIdOrShortCode('CW-22222222'), undefined);

  assert.equal(ledger.get(d1)?.sha256Digest, d1);
  assert.equal(ledger.get(d3)?.sha256Digest, d3);
  assert.equal(ledger.get(d4)?.sha256Digest, d4);

  const stats = ledger.getStats();
  assert.equal(stats.evictions, 1);
  assert.equal(stats.size, 3);
  assert.equal(stats.prefixIndexSize, 3);
  // d1 has both CW-CUSTOM01 and derived CW-11111111; d3 and d4 have derived shortCodes
  assert.equal(stats.shortCodeIndexSize, 4);
});

test('TTL expiration evicts stale entries and removes their secondary index entries', () => {
  let clock = 10_000;
  const ledger = new DossierVerificationLedger(10, 5_000, () => clock);

  const d1 = makeDigest('abcdef01aaaa');
  const d2 = makeDigest('abcdef02bbbb');

  ledger.set(d1, makeRecord(d1, { metadata: { shortCode: 'CW-EXPIRE01' } }));
  clock += 3_000;
  ledger.set(d2, makeRecord(d2));

  // Advance past d1 TTL (10_000 + 5_000 = 15_000), but before d2 TTL (13_000 + 5_000 = 18_000)
  clock = 15_000;

  assert.equal(ledger.has(d1), false);
  assert.equal(ledger.findByDigestOrPrefix('abcdef01'), undefined);
  assert.equal(ledger.findByIdOrShortCode('cw-expire01'), undefined);
  assert.equal(ledger.findByDigestOrPrefix('abcdef02')?.sha256Digest, d2);

  let stats = ledger.getStats();
  assert.equal(stats.size, 1);
  assert.equal(stats.prefixIndexSize, 1);
  assert.equal(stats.shortCodeIndexSize, 1);
  assert.equal(stats.evictions, 1);

  // Advance past d2 TTL and look up via prefix index to ensure lazy pruning cleans secondary indexes
  clock = 18_001;
  assert.equal(ledger.findByDigestOrPrefix('abcdef02'), undefined);

  stats = ledger.getStats();
  assert.equal(stats.size, 0);
  assert.equal(stats.prefixIndexSize, 0);
  assert.equal(stats.shortCodeIndexSize, 0);
  assert.equal(stats.evictions, 2);
});

test('O(1) prefix collision buckets verify startsWith(digest) and clean up individually', () => {
  const ledger = new DossierVerificationLedger(10, 60_000);

  // Two distinct 64-char digests sharing the same 8-char prefix "deadbeef"
  const d1 = makeDigest('deadbeef1111aaaa', '1');
  const d2 = makeDigest('deadbeef2222bbbb', '2');

  ledger.set(d1, makeRecord(d1, { dossierId: 'dossier-one' }));
  ledger.set(d2, makeRecord(d2, { dossierId: 'dossier-two' }));

  // Both share one prefix bucket
  assert.equal(ledger.getStats().prefixIndexSize, 1);

  // Specific longer prefixes resolve to the exact matching digest only
  assert.equal(ledger.findByDigestOrPrefix('deadbeef1111')?.dossierId, 'dossier-one');
  assert.equal(ledger.findByDigestOrPrefix('deadbeef2222')?.dossierId, 'dossier-two');

  // Non-matching longer prefix sharing the 8-char bucket must return undefined
  assert.equal(ledger.findByDigestOrPrefix('deadbeef9999'), undefined);

  // Deleting d1 keeps d2 intact in the shared prefix bucket
  assert.equal(ledger.delete(d1), true);
  assert.equal(ledger.findByDigestOrPrefix('deadbeef1111'), undefined);
  assert.equal(ledger.findByDigestOrPrefix('deadbeef2222')?.dossierId, 'dossier-two');
  assert.equal(ledger.getStats().prefixIndexSize, 1);

  // Deleting d2 empties and removes the prefix bucket completely
  assert.equal(ledger.delete(d2), true);
  assert.equal(ledger.getStats().prefixIndexSize, 0);
  assert.equal(ledger.getStats().shortCodeIndexSize, 0);
});

test('case-insensitive shortCode lookup works for both explicit and derived shortCodes', () => {
  const ledger = new DossierVerificationLedger(10, 60_000);
  const d1 = makeDigest('a1b2c3d49999');
  const d2 = makeDigest('f0e1d2c38888');

  ledger.set(d1, makeRecord(d1, { dossierId: 'dossier-derived' }));
  ledger.set(d2, makeRecord(d2, { dossierId: 'dossier-explicit', metadata: { shortCode: 'CW-SPECIAL9' } }));

  assert.equal(ledger.findByIdOrShortCode('CW-A1B2C3D4')?.dossierId, 'dossier-derived');
  assert.equal(ledger.findByIdOrShortCode('cw-a1b2c3d4')?.dossierId, 'dossier-derived');
  assert.equal(ledger.findByIdOrShortCode('cw-special9')?.dossierId, 'dossier-explicit');
  assert.equal(ledger.findByIdOrShortCode('CW-SPECIAL9')?.dossierId, 'dossier-explicit');
});

test('findByPdfBinarySha256 resolves in O(1) and cleans index on delete/eviction', () => {
  let clock = 5_000;
  const ledger = new DossierVerificationLedger(2, 10_000, () => clock);
  const d1 = makeDigest('11223344aaaa');
  const d2 = makeDigest('55667788bbbb');
  const pdfSha1 = 'a'.repeat(64);
  const pdfSha2 = 'b'.repeat(64);

  ledger.set(d1, makeRecord(d1, { dossierId: 'dossier-pdf-1', metadata: { pdfBinarySha256: pdfSha1 } }));
  ledger.set(d2, makeRecord(d2, { dossierId: 'dossier-pdf-2', metadata: { pdfBinarySha256: pdfSha2.toUpperCase() } }));

  assert.equal(ledger.findByPdfBinarySha256(pdfSha1)?.dossierId, 'dossier-pdf-1');
  assert.equal(ledger.findByPdfBinarySha256(pdfSha2)?.dossierId, 'dossier-pdf-2');
  assert.equal(ledger.findByPdfBinarySha256('not-valid'), undefined);
  assert.equal(ledger.findByPdfBinarySha256('c'.repeat(64)), undefined);

  assert.equal(ledger.delete(d1), true);
  assert.equal(ledger.findByPdfBinarySha256(pdfSha1), undefined);

  clock += 10_001;
  assert.equal(ledger.findByPdfBinarySha256(pdfSha2), undefined);
});

test('resolveDossierVerificationRecord hits cache first and falls back to Firestore ReportSealStore', async () => {
  const dFull = makeDigest('cafe0001aaaa1111');
  const dPrefix = makeDigest('cafe0002bbbb2222');
  const sealFull = makeSealRecord(dFull);
  const sealPrefix = makeSealRecord(dPrefix);

  const mock = createMockSealDb([sealFull, sealPrefix]);
  const ledger = new DossierVerificationLedger(10, 60_000);

  // 1. Cache miss on 64-char digest -> queries getSealById and warms cache
  const resolvedFull = await resolveDossierVerificationRecord(dFull, {
    ledger,
    getDb: () => mock.db,
  });
  assert.equal(resolvedFull?.sha256Digest, dFull);
  assert.equal(resolvedFull?.dossierId, `dossier-${dFull.slice(0, 8)}`);
  assert.equal(resolvedFull?.metadata?.suburb, 'Retreat');
  assert.equal(mock.getCounts().docGetCalls, 1);

  // Second lookup hits bounded ledger without hitting Firestore again
  const cachedFull = await resolveDossierVerificationRecord(dFull, {
    ledger,
    getDb: () => mock.db,
  });
  assert.equal(cachedFull?.sha256Digest, dFull);
  assert.equal(mock.getCounts().docGetCalls, 1);

  // 2. Cache miss on 16-char prefix -> queries getSealByShortCode and verifies startsWith(digest)
  const resolvedPrefix = await resolveDossierVerificationRecord('cafe0002bbbb2222', {
    ledger,
    getDb: () => mock.db,
  });
  assert.equal(resolvedPrefix?.sha256Digest, dPrefix);
  assert.equal(mock.getCounts().queryGetCalls, 1);

  // 3. Prefix sharing 8-char shortCode but NOT matching full digest must be rejected (404)
  const rejectedPrefix = await resolveDossierVerificationRecord('cafe0002ffffffff', {
    ledger: new DossierVerificationLedger(10, 60_000),
    getDb: () => mock.db,
  });
  assert.equal(rejectedPrefix, undefined);
});

test('Firestore fallback handles malformed canonicalJson and throws VerificationStoreUnavailableError on undefined db and Firestore errors', async () => {
  const dBadJson = makeDigest('bad10001aaaa');
  const malformedSeal = makeSealRecord(dBadJson, {
    canonicalJson: '{not-valid-json',
    erfNumber: '9001',
    allotmentArea: 'Sea Point',
  });

  // Safe canonicalJson parsing fallback
  const converted = reportSealRecordToLedgerRecord(malformedSeal);
  assert.equal(converted.sha256Digest, dBadJson);
  assert.equal(converted.dossierId, dBadJson);
  assert.equal(converted.metadata.erfNumber, '9001');
  assert.equal(converted.metadata.suburb, 'Sea Point');

  // Warm cache hit still returns cached record even when getDb() is undefined or Firestore fails
  const warmLedger = new DossierVerificationLedger(10, 60_000);
  warmLedger.set(dBadJson, converted);
  const cachedOnNullDb = await resolveDossierVerificationRecord(dBadJson, {
    ledger: warmLedger,
    getDb: () => undefined,
  });
  assert.equal(cachedOnNullDb?.sha256Digest, dBadJson);

  const failingMock = createMockSealDb([malformedSeal], { shouldThrow: true });
  const cachedOnFirestoreError = await resolveDossierVerificationRecord(dBadJson, {
    ledger: warmLedger,
    getDb: () => failingMock.db,
  });
  assert.equal(cachedOnFirestoreError?.sha256Digest, dBadJson);

  // Undefined db on cache miss throws VerificationStoreUnavailableError and emits telemetry
  const capturedNullDb: Array<{ error: unknown; context?: unknown }> = [];
  const loggedErrors: unknown[][] = [];
  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    loggedErrors.push(args);
  };

  try {
    await assert.rejects(
      () =>
        resolveDossierVerificationRecord(dBadJson, {
          ledger: new DossierVerificationLedger(10, 60_000),
          getDb: () => undefined,
          captureException: ((err: unknown, ctx?: unknown) => {
            capturedNullDb.push({ error: err, context: ctx });
            return 'event-null-db';
          }) as unknown as typeof import('../sentry.ts').captureServerException,
        }),
      (err: unknown) => {
        assert.ok(err instanceof VerificationStoreUnavailableError);
        assert.equal(err.status, 503);
        assert.equal(err.code, 'VERIFICATION_STORE_UNAVAILABLE');
        assert.equal(err.reason, 'db_uninitialized');
        return true;
      }
    );
    assert.equal(capturedNullDb.length, 1);
    assert.equal(loggedErrors.length, 1);

    // Firestore error on cache miss throws VerificationStoreUnavailableError with cause and emits telemetry
    const capturedFirestoreErr: Array<{ error: unknown; context?: unknown }> = [];
    await assert.rejects(
      () =>
        resolveDossierVerificationRecord(dBadJson, {
          ledger: new DossierVerificationLedger(10, 60_000),
          getDb: () => failingMock.db,
          captureException: ((err: unknown, ctx?: unknown) => {
            capturedFirestoreErr.push({ error: err, context: ctx });
            return 'event-firestore-err';
          }) as unknown as typeof import('../sentry.ts').captureServerException,
        }),
      (err: unknown) => {
        assert.ok(err instanceof VerificationStoreUnavailableError);
        assert.equal(err.status, 503);
        assert.equal(err.code, 'VERIFICATION_STORE_UNAVAILABLE');
        assert.equal(err.reason, 'firestore_error');
        assert.ok(err.cause instanceof Error);
        assert.match(err.cause.message, /FIRESTORE_UNAVAILABLE/i);
        return true;
      }
    );
    assert.equal(capturedFirestoreErr.length, 1);
    assert.equal(loggedErrors.length, 2);
  } finally {
    console.error = originalConsoleError;
  }
});

test('benchmark: 404 miss latency remains flat O(1) across 1,000 entries', () => {
  const smallLedger = new DossierVerificationLedger(1000, 60_000);
  const fullLedger = new DossierVerificationLedger(1000, 60_000);

  for (let i = 0; i < 10; i++) {
    const hex = i.toString(16).padStart(8, '0');
    const digest = makeDigest(hex, 'a');
    smallLedger.set(digest, makeRecord(digest));
  }

  for (let i = 0; i < 1000; i++) {
    const hex = i.toString(16).padStart(8, '0');
    const digest = makeDigest(hex, 'a');
    fullLedger.set(digest, makeRecord(digest));
  }

  assert.equal(fullLedger.size, 1000);

  const iterations = 5000;
  const missDigests = Array.from({ length: 100 }, (_, i) =>
    makeDigest(`ff${i.toString(16).padStart(6, '0')}`, 'f')
  );

  // Warmup
  for (let i = 0; i < 500; i++) {
    smallLedger.findByDigestOrPrefix(missDigests[i % missDigests.length]);
    fullLedger.findByDigestOrPrefix(missDigests[i % missDigests.length]);
  }

  const t0 = performance.now();
  for (let i = 0; i < iterations; i++) {
    assert.equal(smallLedger.findByDigestOrPrefix(missDigests[i % missDigests.length]), undefined);
  }
  const smallMs = performance.now() - t0;

  const t1 = performance.now();
  for (let i = 0; i < iterations; i++) {
    assert.equal(fullLedger.findByDigestOrPrefix(missDigests[i % missDigests.length]), undefined);
  }
  const fullMs = performance.now() - t1;

  // 5,000 misses against a 1,000-entry ledger should complete in well under 50ms (O(1) hash lookup)
  // and remain comparable to a 10-entry ledger (not 100x slower like O(N) linear scan).
  assert.ok(
    fullMs < 50,
    `Expected 5,000 O(1) misses on 1,000 entries to finish in <50ms, took ${fullMs.toFixed(2)}ms (10-entry: ${smallMs.toFixed(2)}ms)`
  );
  assert.ok(
    fullMs < Math.max(smallMs * 10, 20),
    `Expected flat O(1) miss latency across 1,000 entries, got full=${fullMs.toFixed(2)}ms vs small=${smallMs.toFixed(2)}ms`
  );
});
