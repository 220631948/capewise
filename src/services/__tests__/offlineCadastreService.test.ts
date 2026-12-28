/**
 * ============================================================
 * FILE: src/services/__tests__/offlineCadastreService.test.ts
 * PURPOSE:
 *   Regression, ranking-parity, legacy IndexedDB backfill, and 10,000-parcel
 *   latency benchmark tests for src/services/offlineCadastreService.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify identical top-K results and tie-breaking ordering against the
 *     baseline linear-scan scorer across erf, street synonym, multi-word hint,
 *     suburb filter, and map-center queries.
 *   - Verify sub-5ms query latency and index-narrowed candidate evaluation on
 *     10,000 hydrated Cape Town parcels.
 *   - Verify O(1) erf lookup in getOfflineRecordById, secondary index updates
 *     on re-hydration, atomic clearOfflineCadastre reset, and lazy backfill of
 *     legacy IndexedDB records without bumping DB_VERSION.
 *
 * ARCHITECTURE ROLE:
 *   Unit and performance regression gate for the Tier-0 offline cadastre engine.
 *
 * KEY ELEMENTS:
 *   - referenceBaselineSearch(): exact baseline scoring & sort reference
 *   - generateSyntheticCapeTownParcels(): deterministic 10,000-parcel fixture builder
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../offlineCadastreService.ts
 *
 * DATA FLOW:
 *   Input: Synthetic Cape Town CadastreSeedInput records and search queries
 *   Output: Node test runner pass/fail assertions
 *
 * CHANGE NOTES:
 *   - Initial test suite covering precomputed fields, in-memory secondary indexes,
 *     bounded top-K selection, and 10,000-parcel sub-5ms benchmark.
 *
 * AI AGENT NOTES:
 *   - All synthetic coordinates stay strictly inside CAPE_TOWN_BBOX [18.2..19.1, -34.4..-33.5]
 *     in EPSG:4326 [longitude, latitude] order.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkShardDelta,
  clearOfflineCadastre,
  configureOfflineCachePolicy,
  configureOfflineStorageBudget,
  DEFAULT_OFFLINE_STORAGE_BUDGET,
  evictSuburbShard,
  forceInMemoryFallback,
  geoJsonFeaturesToCadastreSeeds,
  getLastSearchMetrics,
  getOfflineCadastreStats,
  getOfflineGeometry,
  getOfflineRecordById,
  getOfflineShardMetadata,
  getOfflineStorageBudgetStatus,
  hydrateCadastreRecords,
  hydrateLiveCadastreRecords,
  hydrateSuburbShard,
  initializeOfflineCadastre,
  isOfflineRecordStale,
  listOfflineShards,
  normalizeStreetName,
  OfflineCadastreRecordProvenance,
  pruneStaleOfflineRecords,
  resetOfflineCachePolicy,
  searchOfflineCadastre,
  syncSuburbShard,
  tokenizeAddress,
  type CadastreSeedInput,
  type OfflineParcelMetadata,
  type SearchOfflineOptions,
  type SuburbShardPayload,
} from '../offlineCadastreService.ts';
import { COCT_CADASTRE_SOURCE_LICENSE } from '../../types/cadastreShards.ts';

const SUBURBS = [
  'Retreat',
  'Green Point',
  'Woodstock',
  'Rondebosch',
  'Claremont',
  'Cape Town CBD',
  'Camps Bay',
  'Constantia',
  'Bellville',
  'Century City',
  'Sea Point',
  'Newlands',
  'Observatory',
  'Kenilworth',
  'Wynberg',
  'Gardens',
  'Tamboerskloof',
  'Oranjezicht',
  'Mowbray',
  'Pinelands',
  'Muizenberg',
  'Kalk Bay',
  'Hout Bay',
  'Tokai',
  'Plumstead',
];

const STREET_ROOTS = [
  'Main',
  'Victoria',
  'Somerset',
  'Albert',
  'Buitengracht',
  'Kloof',
  'Camp Ground',
  'Spaanschemat River',
  'Voortrekker',
  'Century',
  'Beach',
  'Kloof Nek',
  'Long',
  'Loop',
  'Bree',
  'Strand',
  'Wale',
  'Adderley',
  'Roeland',
  'Mill',
  'Orange',
  'Hout',
  'Castle',
  'St Georges',
  'Riebeek',
  'Heerengracht',
  'Dock',
  'Waterkant',
  'Prestwich',
  'Napier',
  'Dixon',
  'Jarvis',
  'Hudson',
  'Loader',
  'Chiappini',
  'Rose',
  'Dorp',
  'Pepper',
  'Blinde',
  'Church',
];

const STREET_SUFFIXES = ['Road', 'Street', 'Avenue', 'Drive', 'Boulevard', 'Crescent', 'Lane', 'Way'];

function generateSyntheticCapeTownParcels(count: number): CadastreSeedInput[] {
  const parcels: CadastreSeedInput[] = [];
  for (let i = 0; i < count; i++) {
    const suburb = SUBURBS[i % SUBURBS.length];
    const streetRoot = STREET_ROOTS[Math.floor(i / SUBURBS.length) % STREET_ROOTS.length];
    const suffix = STREET_SUFFIXES[i % STREET_SUFFIXES.length];
    const streetNum = (i % 250) + 1;
    // Deterministic coordinates strictly inside CAPE_TOWN_BBOX [18.2..19.1] lng, [-34.4..-33.5] lat
    const lng = 18.30 + ((i % 600) / 1000);
    const lat = -34.25 + ((Math.floor(i / 600) % 600) / 1000);

    parcels.push({
      id: `syn-parcel-${i}`,
      objectId: 100000 + i,
      erfNumber: String(50000 + i),
      suburb,
      allotmentArea: suburb,
      municipality: 'City of Cape Town',
      address: `${streetNum} ${streetRoot} ${suffix}, ${suburb}`,
      zoningCode: i % 3 === 0 ? 'SR1' : i % 3 === 1 ? 'GR4' : 'MU2',
      valuationZar: 1500000 + (i % 50) * 100000,
      extentM2: 350 + (i % 800),
      center: { lng, lat },
    });
  }
  return parcels;
}

/**
 * Exact reference copy of the baseline linear-scan searchOfflineCadastre logic
 * used to prove 100% ranking and tie-breaking parity.
 */
function referenceBaselineSearch(
  records: OfflineParcelMetadata[],
  query: string,
  options: SearchOfflineOptions = {}
): OfflineParcelMetadata[] {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];

  const limit = options.limit || 10;
  const mapCenter = options.mapCenter;
  const suburbFilter = options.suburbFilter?.toLowerCase();

  const isExplicitErf = /^(?:erf|prty|parcel)\b/i.test(cleanQuery);
  const isPureNumeric = /^\d+$/.test(cleanQuery);

  const erfWithHintMatch = cleanQuery.match(/^(?:erf|prty|parcel)?\s*#?\s*([0-9]+(?:[-/][0-9a-zA-Z]+)?)(?:\s+(.*))?$/i);
  let targetErf: string | null = null;
  let erfHint: string | null = null;

  if (erfWithHintMatch) {
    targetErf = erfWithHintMatch[1];
    erfHint = erfWithHintMatch[2]?.trim().toLowerCase() || null;
  } else {
    const embeddedErf = cleanQuery.match(/(?:erf|prty|parcel)\s*#?\s*([0-9]+(?:[-/][0-9a-zA-Z]+)?)/i);
    if (embeddedErf) {
      targetErf = embeddedErf[1];
    } else if (isPureNumeric) {
      targetErf = cleanQuery;
    }
  }

  const queryTokens = tokenizeAddress(cleanQuery);
  const meaningfulTokens = queryTokens.filter(t => !['erf', 'prty', 'parcel'].includes(t));
  const normalizedQueryString = normalizeStreetName(cleanQuery);

  const scoredResults: { record: OfflineParcelMetadata; score: number }[] = [];

  for (const record of records) {
    if (suburbFilter && !record.suburb.toLowerCase().includes(suburbFilter)) {
      continue;
    }

    let score = 0;

    if (targetErf) {
      if (record.erfNumber === targetErf) {
        score += 10000;
        if (erfHint && (record.suburb.toLowerCase().includes(erfHint) || record.address.toLowerCase().includes(erfHint))) {
          score += 3000;
        }
      } else if ((isExplicitErf || isPureNumeric) && record.erfNumber.startsWith(targetErf)) {
        score += 5000;
      }
    }

    const recordAddressNorm = normalizeStreetName(record.address);
    const recordSuburbNorm = normalizeStreetName(record.suburb);

    if (recordAddressNorm.includes(normalizedQueryString) && normalizedQueryString.length >= 2) {
      score += 3000;
    }

    const effectiveTokens = meaningfulTokens.length > 0 ? meaningfulTokens : queryTokens;
    let matchedTokens = 0;
    for (const qToken of effectiveTokens) {
      if (record.normalizedTokens.includes(qToken)) {
        matchedTokens++;
      } else if (record.normalizedTokens.some(t => t.startsWith(qToken))) {
        matchedTokens += 0.5;
      }
    }

    if (effectiveTokens.length > 0) {
      const tokenMatchRatio = matchedTokens / effectiveTokens.length;
      if (tokenMatchRatio === 1) {
        score += 2000;
      } else if (tokenMatchRatio >= 0.5) {
        score += 1000 * tokenMatchRatio;
      }
    }

    if (recordSuburbNorm.includes(normalizedQueryString) && normalizedQueryString.length >= 3) {
      score += 1500;
    }

    if (score > 0) {
      if (mapCenter && record.center) {
        const dLat = record.center.lat - mapCenter.lat;
        const dLng = record.center.lng - mapCenter.lng;
        const distSq = dLat * dLat + dLng * dLng;
        score += Math.max(0, 100 - distSq * 10000);
      }
      scoredResults.push({ record, score });
    }
  }

  scoredResults.sort((a, b) => b.score - a.score);
  return scoredResults.slice(0, limit).map(item => item.record);
}

function seedToReferenceMetadata(seed: CadastreSeedInput): OfflineParcelMetadata {
  const addressTokens = tokenizeAddress(seed.address);
  const suburbTokens = tokenizeAddress(seed.suburb);
  const erfClean = seed.erfNumber.toLowerCase();
  const allTokens = Array.from(new Set([erfClean, `erf${erfClean}`, 'erf', ...addressTokens, ...suburbTokens]));

  return {
    id: seed.id,
    objectId: seed.objectId,
    erfNumber: seed.erfNumber,
    suburb: seed.suburb,
    allotmentArea: seed.allotmentArea || seed.suburb,
    municipality: seed.municipality || 'City of Cape Town',
    address: seed.address,
    zoningCode: seed.zoningCode,
    valuationZar: seed.valuationZar,
    extentM2: seed.extentM2,
    center: seed.center,
    hasGeometry: false,
    shardKey: `suburb:${seed.suburb.trim().toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
    normalizedTokens: allTokens,
    provenance: 'offline_cadastre',
    isOffline: true,
  };
}

describe('offlineCadastreService inverted index & top-K regression suite', () => {
  afterEach(async () => {
    configureOfflineStorageBudget(DEFAULT_OFFLINE_STORAGE_BUDGET);
    resetOfflineCachePolicy();
    forceInMemoryFallback(false);
    await clearOfflineCadastre();
  });

  it('produces identical top-K results and tie-breaking order as baseline across query types', async () => {
    await clearOfflineCadastre();

    const seeds = generateSyntheticCapeTownParcels(400);
    // Add duplicate erf numbers in different suburbs to test hint disambiguation & ties
    seeds.push(
      {
        id: 'dup-erf-a',
        erfNumber: '1029',
        suburb: 'Retreat',
        address: '5 Retreat Road, Retreat',
        zoningCode: 'SR1',
        center: { lng: 18.472, lat: -34.058 },
      },
      {
        id: 'dup-erf-b',
        erfNumber: '1029',
        suburb: 'Green Point',
        address: '5 Somerset Road, Green Point',
        zoningCode: 'GR4',
        center: { lng: 18.411, lat: -33.908 },
      },
      {
        id: 'dup-erf-c',
        erfNumber: '10290',
        suburb: 'Retreat',
        address: '15 Retreat Road, Retreat',
        zoningCode: 'SR1',
        center: { lng: 18.473, lat: -34.059 },
      }
    );

    await hydrateCadastreRecords(seeds);
    const refRecords = seeds.map(seedToReferenceMetadata);

    const testCases: Array<{ label: string; query: string; options?: SearchOfflineOptions }> = [
      { label: 'exact erf', query: '1029', options: { limit: 6 } },
      { label: 'explicit erf prefix', query: 'erf 5012', options: { limit: 6 } },
      { label: 'pure numeric prefix', query: '501', options: { limit: 10 } },
      { label: 'multi-word erf with suburb hint (Retreat)', query: 'Erf 1029 Retreat', options: { limit: 6 } },
      { label: 'multi-word erf with suburb hint (Green Point)', query: 'Erf #1029 Green Point', options: { limit: 6 } },
      { label: 'street synonym rd -> road', query: '5 Retreat Rd', options: { limit: 6 } },
      { label: 'street synonym st -> street', query: 'Buitengracht St', options: { limit: 10 } },
      { label: 'street synonym ave -> avenue', query: 'Somerset Ave', options: { limit: 10 } },
      { label: 'street synonym blvd -> boulevard', query: 'Century Blvd', options: { limit: 10 } },
      { label: 'suburb filter with street query', query: 'Main Rd', options: { suburbFilter: 'Claremont', limit: 6 } },
      { label: 'suburb filter with no matches', query: 'Main Rd', options: { suburbFilter: 'NonExistentSuburb', limit: 6 } },
      {
        label: 'mapCenter spatial proximity tie-breaker',
        query: 'Victoria Rd',
        options: { mapCenter: { lat: -33.951, lng: 18.378 }, limit: 10 },
      },
      {
        label: 'comparable sales suburb lookup (limit 50)',
        query: 'Rondebosch',
        options: { mapCenter: { lat: -33.962, lng: 18.461 }, limit: 50 },
      },
      { label: 'unmatched query returns empty', query: 'zzzznonexistentparcel', options: { limit: 6 } },
      { label: 'whitespace-only query returns empty', query: '   ', options: { limit: 6 } },
    ];

    for (const tc of testCases) {
      const actual = await searchOfflineCadastre(tc.query, tc.options);
      const expected = referenceBaselineSearch(refRecords, tc.query, tc.options);

      assert.deepEqual(
        actual.map(r => r.id),
        expected.map(r => r.id),
        `Mismatch for case "${tc.label}" (query="${tc.query}")`
      );
    }
  });

  it('queries 10,000 hydrated parcels in <5ms while evaluating fewer candidates than total records', async () => {
    await clearOfflineCadastre();

    const seeds = generateSyntheticCapeTownParcels(10_000);
    const hydratedCount = await hydrateCadastreRecords(seeds);
    assert.equal(hydratedCount, 10_000);

    const stats = await getOfflineCadastreStats();
    assert.equal(stats.recordCount, 10_000);

    // Warm up JIT across query paths before measuring
    await searchOfflineCadastre('50001', { limit: 6 });
    await searchOfflineCadastre('Somerset Ave', { suburbFilter: 'Green Point', limit: 10 });

    const benchmarkQueries: Array<{ label: string; query: string; options: SearchOfflineOptions }> = [
      { label: 'exact erf (OmniSearch/useErfSearch)', query: '54321', options: { limit: 6 } },
      { label: 'erf prefix (live typing)', query: '5432', options: { limit: 6 } },
      { label: 'street synonym lookup', query: 'Kloof Rd', options: { limit: 6 } },
      { label: 'multi-word erf + suburb hint', query: 'Erf 54321 Rondebosch', options: { limit: 6 } },
      {
        label: 'suburb lookup with mapCenter (ComparableSalesFinder)',
        query: 'Rondebosch',
        options: { mapCenter: { lat: -33.962, lng: 18.461 }, limit: 50 },
      },
      {
        label: 'suburb-filtered street lookup',
        query: 'Somerset Ave',
        options: { suburbFilter: 'Green Point', limit: 10 },
      },
    ];

    for (const bq of benchmarkQueries) {
      const timings: number[] = [];
      let hits: OfflineParcelMetadata[] = [];
      for (let run = 0; run < 3; run++) {
        const t0 = performance.now();
        hits = await searchOfflineCadastre(bq.query, bq.options);
        timings.push(performance.now() - t0);
      }
      timings.sort((a, b) => a - b);
      const medianMs = timings[1];
      const metrics = getLastSearchMetrics();

      assert.ok(hits.length > 0, `Expected hits for "${bq.label}"`);
      assert.ok(
        medianMs < 5.0,
        `Query "${bq.label}" median took ${medianMs.toFixed(3)}ms (must be < 5ms on 10,000 parcels)`
      );
      assert.equal(metrics.totalRecords, 10_000);
      assert.ok(
        metrics.candidatesEvaluated > 0 && metrics.candidatesEvaluated < metrics.totalRecords,
        `Query "${bq.label}" evaluated ${metrics.candidatesEvaluated}/${metrics.totalRecords} candidates (expected strict subset)`
      );
    }

    // Verify O(1) indexed getOfflineRecordById on 10,000 parcels
    const tId0 = performance.now();
    const byErf = await getOfflineRecordById('59876');
    const byErfPrefix = await getOfflineRecordById('erf 59876');
    const idLookupMs = performance.now() - tId0;

    assert.equal(byErf?.id, 'syn-parcel-9876');
    assert.equal(byErfPrefix?.id, 'syn-parcel-9876');
    assert.ok(idLookupMs < 2.0, `Indexed getOfflineRecordById took ${idLookupMs.toFixed(3)}ms`);
  });

  it('populates precomputed fields at hydration and keeps indexes consistent on record update & clear', async () => {
    await clearOfflineCadastre();

    await hydrateCadastreRecords([
      {
        id: 'update-test-1',
        erfNumber: '88001',
        suburb: 'Sea Point',
        address: '10 Beach Rd, Sea Point',
        zoningCode: 'GR4',
        center: { lng: 18.391, lat: -33.918 },
      },
    ]);

    const initial = await getOfflineRecordById('88001');
    assert.ok(initial);
    assert.equal(initial.normalizedAddress, '10 beach road sea point');
    assert.equal(initial.normalizedSuburb, 'sea point');
    assert.equal(initial.addressLower, '10 beach rd, sea point');
    assert.equal(initial.suburbLower, 'sea point');

    // Re-hydrate same ID with updated erf, address, and suburb
    await hydrateCadastreRecords([
      {
        id: 'update-test-1',
        erfNumber: '88002',
        suburb: 'Constantia',
        address: '99 Vineyard Ave, Constantia',
        zoningCode: 'SR1',
        center: { lng: 18.423, lat: -34.026 },
      },
    ]);

    assert.equal(await getOfflineRecordById('88001'), null, 'Old erf index entry must be evicted');
    assert.equal((await getOfflineRecordById('88002'))?.id, 'update-test-1');
    assert.equal((await searchOfflineCadastre('Beach Rd')).length, 0, 'Old token index entry must be evicted');
    const updatedHits = await searchOfflineCadastre('Vineyard Ave');
    assert.equal(updatedHits[0]?.id, 'update-test-1');

    // Atomic clear must remove all secondary index entries
    await clearOfflineCadastre();
    assert.equal((await getOfflineCadastreStats()).recordCount, 0);
    assert.equal(await getOfflineRecordById('88002'), null);
  });

  it('lazily backfills missing precomputed fields when warm-loading legacy IndexedDB records', async () => {
    await clearOfflineCadastre();
    forceInMemoryFallback(false);

    // Simulate legacy IndexedDB v1 record stored before precomputed fields existed
    const legacyRecord: OfflineParcelMetadata = {
      id: 'legacy-idb-1',
      erfNumber: '44556',
      suburb: 'Observatory',
      allotmentArea: 'Observatory',
      municipality: 'City of Cape Town',
      address: '12 Lower Main Rd, Observatory',
      zoningCode: 'MU1',
      center: { lng: 18.472, lat: -33.938 },
      hasGeometry: false,
      shardKey: 'suburb:observatory',
      normalizedTokens: ['44556', 'erf44556', 'erf', '12', 'lower', 'main', 'road', 'rd', 'observatory'],
      provenance: 'offline_cadastre',
      isOffline: true,
    };

    const g = globalThis as unknown as { window?: unknown; indexedDB?: unknown };
    const origWindow = g.window;
    const origIndexedDB = g.indexedDB;

    try {
      const mockDB = {
        transaction: () => ({
          objectStore: () => ({
            getAll: () => {
              const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
              queueMicrotask(() => {
                req.result = [legacyRecord];
                req.onsuccess?.();
              });
              return req;
            },
            clear: () => undefined,
          }),
          set oncomplete(fn: () => void) {
            queueMicrotask(fn);
          },
        }),
      };

      g.window = {};
      g.indexedDB = {
        open: (_name: string, version: number) => {
          // Guardrail: DB_VERSION must remain 1
          assert.equal(version, 1, 'IndexedDB DB_VERSION must remain 1');
          const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
          queueMicrotask(() => {
            req.result = mockDB;
            req.onsuccess?.();
          });
          return req;
        },
      };

      const hits = await searchOfflineCadastre('12 Lower Main Road');
      assert.equal(hits.length, 1);
      assert.equal(hits[0].id, 'legacy-idb-1');
      assert.equal(hits[0].normalizedAddress, '12 lower main road observatory');
      assert.equal(hits[0].normalizedSuburb, 'observatory');
      assert.equal(hits[0].addressLower, '12 lower main rd, observatory');
      assert.equal(hits[0].suburbLower, 'observatory');
      assert.equal((await getOfflineRecordById('44556'))?.id, 'legacy-idb-1');
    } finally {
      if (origWindow === undefined) {
        delete g.window;
      } else {
        g.window = origWindow;
      }
      if (origIndexedDB === undefined) {
        delete g.indexedDB;
      } else {
        g.indexedDB = origIndexedDB;
      }
    }
  });

  it('hydrates zero synthetic seed fixtures on default initialization and empty search', async () => {
    await clearOfflineCadastre();
    forceInMemoryFallback(true);

    await initializeOfflineCadastre();
    const stats = await getOfflineCadastreStats();
    assert.equal(stats.recordCount, 0, 'Production startup must hydrate zero CORE_CAPE_TOWN_SEED_FIXTURES');

    const emptyHits = await searchOfflineCadastre('1029');
    assert.equal(emptyHits.length, 0, 'Empty search must never auto-seed synthetic fixtures');
    assert.equal(await getOfflineRecordById('wcgp-1029'), null);

    // Even if explicitly seeded in dev/test, default search and ID lookup exclude synthetic fixtures
    await initializeOfflineCadastre({ allowSyntheticSeeds: true });
    assert.equal((await searchOfflineCadastre('1029')).length, 0);
    assert.equal(await getOfflineRecordById('wcgp-1029'), null);
    assert.ok((await searchOfflineCadastre('1029', { includeSynthetic: true })).length > 0);
  });

  it('supports delta version checks, atomic versioned shard refresh, and staleness detection', async () => {
    await clearOfflineCadastre();
    forceInMemoryFallback(true);

    const checksumV1 = '1'.repeat(64);
    const checksumV2 = '2'.repeat(64);
    const baseTime = Date.parse('2026-12-20T00:00:00Z');

    const payloadV1: SuburbShardPayload = {
      shardKey: 'suburb:green-point',
      suburb: 'Green Point',
      version: 1,
      recordCount: 2,
      updatedAt: '2026-12-01T00:00:00Z',
      sourceLicense: COCT_CADASTRE_SOURCE_LICENSE,
      checksum: checksumV1,
      records: [
        {
          id: 'gp-1',
          erfNumber: '2045',
          suburb: 'Green Point',
          address: '42 Somerset Road, Green Point',
          zoningCode: 'GR4',
          center: { lng: 18.411, lat: -33.908 },
        },
        {
          id: 'gp-stale-removed',
          erfNumber: '2046',
          suburb: 'Green Point',
          address: '44 Somerset Road, Green Point',
          zoningCode: 'GR4',
          center: { lng: 18.412, lat: -33.9085 },
        },
      ],
    };

    const deltaBefore = await checkShardDelta({
      shardKey: payloadV1.shardKey,
      suburb: payloadV1.suburb,
      version: 1,
      recordCount: 2,
      updatedAt: payloadV1.updatedAt,
      sourceLicense: payloadV1.sourceLicense,
      checksum: checksumV1,
    });
    assert.equal(deltaBefore.action, 'download');

    const resV1 = await hydrateSuburbShard(payloadV1, { nowMs: baseTime });
    assert.equal(resV1.skipped, false);
    assert.equal(resV1.hydratedCount, 2);
    assert.equal(getOfflineShardMetadata('suburb:green-point')?.version, 1);

    const recV1 = await getOfflineRecordById('2045');
    assert.ok(recV1);
    assert.equal(isOfflineRecordStale(recV1, undefined, baseTime + 5 * 24 * 60 * 60 * 1000), false);
    assert.equal(isOfflineRecordStale(recV1, undefined, baseTime + 35 * 24 * 60 * 60 * 1000), true);

    // Same version & checksum -> up_to_date skip
    const resDup = await hydrateSuburbShard(payloadV1, { nowMs: baseTime + 1000 });
    assert.equal(resDup.skipped, true);

    // Version 2 removes gp-stale-removed and adds gp-new
    const payloadV2: SuburbShardPayload = {
      ...payloadV1,
      version: 2,
      checksum: checksumV2,
      updatedAt: '2026-12-20T00:00:00Z',
      records: [
        {
          id: 'gp-1',
          erfNumber: '2045',
          suburb: 'Green Point',
          address: '42 Somerset Road, Green Point',
          zoningCode: 'GR4',
          center: { lng: 18.411, lat: -33.908 },
        },
        {
          id: 'gp-new',
          erfNumber: '2099',
          suburb: 'Green Point',
          address: '99 Main Road, Green Point',
          zoningCode: 'MU2',
          center: { lng: 18.413, lat: -33.909 },
        },
      ],
    };

    const resV2 = await hydrateSuburbShard(payloadV2, { nowMs: baseTime + 2000 });
    assert.equal(resV2.skipped, false);
    assert.equal(resV2.hydratedCount, 2);
    assert.equal(getOfflineShardMetadata('suburb:green-point')?.version, 2);
    assert.equal(await getOfflineRecordById('2046'), null, 'Stale record from v1 must be evicted on v2 refresh');
    assert.equal((await getOfflineRecordById('2099'))?.id, 'gp-new');
  });

  it('deterministically evicts least-recently-used suburb shards under storage budget in memory and IndexedDB modes', async () => {
    await clearOfflineCadastre();
    forceInMemoryFallback(true);
    configureOfflineStorageBudget({ maxShards: 2, maxRecords: 100, maxEstimatedBytes: 10 * 1024 * 1024 });

    const makeShard = (slug: string, suburb: string, erf: string, lng: number, lat: number): SuburbShardPayload => ({
      shardKey: `suburb:${slug}`,
      suburb,
      version: 1,
      recordCount: 1,
      updatedAt: '2026-12-20T00:00:00Z',
      sourceLicense: COCT_CADASTRE_SOURCE_LICENSE,
      checksum: slug.padEnd(64, 'a').replace(/[^a-f0-9]/g, 'a'),
      records: [
        {
          id: `${slug}-1`,
          erfNumber: erf,
          suburb,
          address: `10 Main Road, ${suburb}`,
          zoningCode: 'SR1',
          center: { lng, lat },
        },
      ],
    });

    await hydrateSuburbShard(makeShard('claremont', 'Claremont', '3001', 18.465, -33.984), { nowMs: 1000 });
    await hydrateSuburbShard(makeShard('woodstock', 'Woodstock', '3002', 18.448, -33.927), { nowMs: 2000 });

    // Third shard exceeds maxShards=2 -> must deterministically evict oldest (claremont)
    const third = await hydrateSuburbShard(makeShard('rondebosch', 'Rondebosch', '3003', 18.461, -33.962), { nowMs: 3000 });
    assert.deepEqual(third.evictedShards, ['suburb:claremont']);
    assert.deepEqual(
      listOfflineShards().map((s) => s.shardKey),
      ['suburb:rondebosch', 'suburb:woodstock']
    );
    assert.equal(await getOfflineRecordById('3001'), null);
    assert.equal((await getOfflineRecordById('3002'))?.id, 'woodstock-1');
    assert.equal((await getOfflineRecordById('3003'))?.id, 'rondebosch-1');

    // Manual per-suburb eviction cleans records & indexes
    const evicted = await evictSuburbShard('suburb:woodstock');
    assert.equal(evicted.existed, true);
    assert.equal(evicted.evictedRecords, 1);
    assert.equal(await getOfflineRecordById('3002'), null);
    assert.equal(getOfflineStorageBudgetStatus().totalShards, 1);
  });

  it('syncs suburb shards via syncSuburbShard with progress reporting and abort handling', async () => {
    await clearOfflineCadastre();
    forceInMemoryFallback(true);

    const checksum = 'd'.repeat(64);
    const entry = {
      shardKey: 'suburb:camps-bay',
      suburb: 'Camps Bay',
      version: 1,
      recordCount: 1,
      updatedAt: '2026-12-20T00:00:00Z',
      sourceLicense: COCT_CADASTRE_SOURCE_LICENSE,
      checksum,
      payloadUrl: '/api/cadastre/shards/suburb:camps-bay',
    };

    const progressEvents: string[] = [];
    const mockFetch: typeof fetch = async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({
          ...entry,
          records: [
            {
              id: 'cb-7801',
              erfNumber: '7801',
              suburb: 'Camps Bay',
              address: '105 Victoria Road, Camps Bay',
              zoningCode: 'GR2',
              center: { lng: 18.378, lat: -33.951 },
            },
          ],
        }),
      }) as Response;

    const result = await syncSuburbShard(entry, {
      fetchImpl: mockFetch,
      onProgress: (p) => progressEvents.push(p.phase),
    });

    assert.equal(result.status, 'synced');
    assert.equal(result.hydratedCount, 1);
    assert.ok(progressEvents.includes('fetching'));
    assert.ok(progressEvents.includes('validating'));
    assert.equal((await getOfflineRecordById('7801'))?.id, 'cb-7801');

    // Subsequent sync with same manifest entry short-circuits as up_to_date without fetching
    let fetchCalled = false;
    const second = await syncSuburbShard(entry, {
      fetchImpl: async () => {
        fetchCalled = true;
        throw new Error('Should not fetch when up_to_date');
      },
    });
    assert.equal(second.status, 'up_to_date');
    assert.equal(fetchCalled, false);

    // Pre-aborted signal returns aborted cleanly
    const abortCtrl = new AbortController();
    abortCtrl.abort();
    const aborted = await syncSuburbShard(
      { ...entry, version: 2, checksum: 'e'.repeat(64) },
      { signal: abortCtrl.signal, fetchImpl: mockFetch }
    );
    assert.equal(aborted.status, 'aborted');
  });

  it('performs deterministic LRU eviction and versioned shard refresh in IndexedDB mode (DB_VERSION = 1)', async () => {
    await clearOfflineCadastre();
    forceInMemoryFallback(false);

    const storeData = new Map<string, OfflineParcelMetadata>();
    const g = globalThis as unknown as { window?: unknown; indexedDB?: unknown };
    const origWindow = g.window;
    const origIndexedDB = g.indexedDB;

    try {
      const mockDB = {
        transaction: () => ({
          objectStore: () => ({
            put: (record: OfflineParcelMetadata) => {
              storeData.set(record.id, record);
            },
            delete: (id: string) => {
              storeData.delete(id);
            },
            getAll: () => {
              const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
              queueMicrotask(() => {
                req.result = Array.from(storeData.values());
                req.onsuccess?.();
              });
              return req;
            },
            clear: () => {
              storeData.clear();
            },
          }),
          set oncomplete(fn: () => void) {
            queueMicrotask(fn);
          },
        }),
      };

      g.window = {};
      g.indexedDB = {
        open: (_name: string, version: number) => {
          assert.equal(version, 1, 'IndexedDB DB_VERSION must remain 1 during shard refresh/eviction');
          const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
          queueMicrotask(() => {
            req.result = mockDB;
            req.onsuccess?.();
          });
          return req;
        },
      };

      configureOfflineStorageBudget({ maxRecords: 2, maxEstimatedBytes: 1_000_000 });

      await hydrateSuburbShard(
        {
          shardKey: 'suburb:sea-point',
          suburb: 'Sea Point',
          version: 1,
          recordCount: 1,
          updatedAt: '2026-12-01T00:00:00Z',
          sourceLicense: COCT_CADASTRE_SOURCE_LICENSE,
          checksum: '3'.repeat(64),
          records: [
            {
              id: 'idb-sp-1',
              erfNumber: '6001',
              suburb: 'Sea Point',
              address: '10 Beach Road, Sea Point',
              zoningCode: 'GR4',
              center: { lng: 18.389, lat: -33.916 },
            },
          ],
        },
        { nowMs: 1_000_000 }
      );

      await hydrateSuburbShard(
        {
          shardKey: 'suburb:green-point',
          suburb: 'Green Point',
          version: 1,
          recordCount: 2,
          updatedAt: '2026-12-02T00:00:00Z',
          sourceLicense: COCT_CADASTRE_SOURCE_LICENSE,
          checksum: '4'.repeat(64),
          records: [
            {
              id: 'idb-gp-1',
              erfNumber: '6002',
              suburb: 'Green Point',
              address: '20 Main Road, Green Point',
              zoningCode: 'GR4',
              center: { lng: 18.411, lat: -33.908 },
            },
            {
              id: 'idb-gp-2',
              erfNumber: '6003',
              suburb: 'Green Point',
              address: '22 Main Road, Green Point',
              zoningCode: 'GR4',
              center: { lng: 18.412, lat: -33.909 },
            },
          ],
        },
        { nowMs: 2_000_000 }
      );

      // Sea Point (older) should have been evicted from IndexedDB to stay within maxRecords: 2
      assert.equal(storeData.has('idb-sp-1'), false, 'Evicted shard record must be deleted from IndexedDB');
      assert.equal(storeData.has('idb-gp-1'), true);
      assert.equal(storeData.has('idb-gp-2'), true);

      // Versioned refresh of Green Point v2 removes idb-gp-2 and adds idb-gp-3
      await hydrateSuburbShard(
        {
          shardKey: 'suburb:green-point',
          suburb: 'Green Point',
          version: 2,
          recordCount: 2,
          updatedAt: '2026-12-10T00:00:00Z',
          sourceLicense: COCT_CADASTRE_SOURCE_LICENSE,
          checksum: '5'.repeat(64),
          records: [
            {
              id: 'idb-gp-1',
              erfNumber: '6002',
              suburb: 'Green Point',
              address: '20 Main Road, Green Point',
              zoningCode: 'GR4',
              center: { lng: 18.411, lat: -33.908 },
            },
            {
              id: 'idb-gp-3',
              erfNumber: '6004',
              suburb: 'Green Point',
              address: '24 Main Road, Green Point',
              zoningCode: 'GR4',
              center: { lng: 18.413, lat: -33.909 },
            },
          ],
        },
        { nowMs: 3_000_000 }
      );

      assert.equal(storeData.has('idb-gp-2'), false, 'Removed parcel in v2 must be deleted from IndexedDB');
      assert.equal(storeData.has('idb-gp-3'), true, 'New parcel in v2 must be persisted to IndexedDB');
      assert.equal(getOfflineShardMetadata('suburb:green-point')?.version, 2);
    } finally {
      configureOfflineStorageBudget();
      forceInMemoryFallback(true);
      await clearOfflineCadastre();
      if (origWindow === undefined) {
        delete g.window;
      } else {
        g.window = origWindow;
      }
      if (origIndexedDB === undefined) {
        delete g.indexedDB;
      } else {
        g.indexedDB = origIndexedDB;
      }
    }
  });

  it('hydrates zero synthetic seed fixtures during production initializeOfflineCadastre and gates them to explicit opt-in', async () => {
    await clearOfflineCadastre();

    // Production runtime initialization must hydrate 0 synthetic seed records
    await initializeOfflineCadastre();
    const prodStats = await getOfflineCadastreStats();
    assert.equal(prodStats.recordCount, 0, 'Production init must hydrate 0 synthetic seeds');
    assert.equal(await getOfflineRecordById('wcgp-1029'), null);
    assert.equal((await searchOfflineCadastre('1029')).length, 0);

    // Explicit opt-in (tests / demo mode) hydrates fixtures tagged synthetic_seed
    await initializeOfflineCadastre({ allowSyntheticSeeds: true });
    const demoStats = await getOfflineCadastreStats();
    assert.equal(demoStats.recordCount, 10);

    // Default production lookups still exclude synthetic_seed entries
    assert.equal(await getOfflineRecordById('wcgp-1029'), null);
    assert.equal((await searchOfflineCadastre('1029')).length, 0);

    // Explicit includeSyntheticSeeds opt-in retrieves them with explicit provenance & syncedAt
    const seedRec = await getOfflineRecordById('wcgp-1029', { includeSyntheticSeeds: true });
    assert.ok(seedRec);
    assert.equal(seedRec.recordProvenance, OfflineCadastreRecordProvenance.SYNTHETIC_SEED);
    assert.equal(typeof seedRec.syncedAt, 'number');
    assert.equal(isOfflineRecordStale(seedRec), true, 'Synthetic seeds are never treated as fresh live data');
  });

  it('enforces bounded LRU eviction across records and geometries when exceeding maxRecords', async () => {
    await clearOfflineCadastre();
    configureOfflineCachePolicy({ maxRecords: 3 });

    const makeParcel = (idx: number): CadastreSeedInput => ({
      id: `cct-lru-${idx}`,
      erfNumber: `7100${idx}`,
      suburb: 'Sea Point',
      address: `${idx} Beach Road, Sea Point`,
      zoningCode: 'GR4',
      center: { lng: 18.39 + idx * 0.0005, lat: -33.918 },
      coordinates: [[
        [18.39 + idx * 0.0005, -33.918],
        [18.3902 + idx * 0.0005, -33.918],
        [18.3902 + idx * 0.0005, -33.9182],
        [18.39 + idx * 0.0005, -33.9182],
        [18.39 + idx * 0.0005, -33.918],
      ]],
    });

    await hydrateLiveCadastreRecords([makeParcel(1), makeParcel(2), makeParcel(3)], { useWorker: false });
    assert.equal((await getOfflineCadastreStats()).recordCount, 3);

    // Touch parcel 1 so parcel 2 becomes the least-recently-used entry
    const touched = await getOfflineRecordById('cct-lru-1');
    assert.equal(touched?.id, 'cct-lru-1');

    // Hydrate parcel 4 -> parcel 2 should be evicted
    await hydrateLiveCadastreRecords([makeParcel(4)], { useWorker: false });
    assert.equal((await getOfflineCadastreStats()).recordCount, 3);
    assert.equal(await getOfflineRecordById('cct-lru-2'), null, 'LRU entry cct-lru-2 must be evicted');
    assert.equal(await getOfflineGeometry('cct-lru-2'), null, 'Evicted parcel geometry must be removed');
    assert.ok(await getOfflineRecordById('cct-lru-1'), 'Recently accessed cct-lru-1 must remain');
    assert.ok(await getOfflineRecordById('cct-lru-3'), 'cct-lru-3 must remain');
    assert.ok(await getOfflineRecordById('cct-lru-4'), 'Newly hydrated cct-lru-4 must remain');
  });

  it('tracks TTL staleness and prunes expired live_synced_cache records', async () => {
    await clearOfflineCadastre();
    configureOfflineCachePolicy({ ttlMs: 1000 });

    const now = Date.now();
    await hydrateLiveCadastreRecords(
      [
        {
          id: 'cct-stale-1',
          erfNumber: '61001',
          suburb: 'Claremont',
          address: '10 Main Road, Claremont',
          zoningCode: 'GB5',
          center: { lng: 18.465, lat: -33.984 },
          syncedAt: now - 5000,
        },
        {
          id: 'cct-fresh-1',
          erfNumber: '61002',
          suburb: 'Claremont',
          address: '12 Main Road, Claremont',
          zoningCode: 'GB5',
          center: { lng: 18.466, lat: -33.984 },
          syncedAt: now,
        },
      ],
      { useWorker: false }
    );

    const staleRec = await getOfflineRecordById('cct-stale-1');
    const freshRec = await getOfflineRecordById('cct-fresh-1');
    assert.ok(staleRec);
    assert.ok(freshRec);
    assert.equal(staleRec.recordProvenance, OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE);
    assert.equal(isOfflineRecordStale(staleRec, now), true);
    assert.equal(isOfflineRecordStale(freshRec, now), false);

    // excludeStale filters out expired records without deleting them
    const freshOnly = await searchOfflineCadastre('Claremont', { excludeStale: true });
    assert.deepEqual(freshOnly.map((r) => r.id), ['cct-fresh-1']);

    // pruneStaleOfflineRecords removes expired records from cache
    const pruned = await pruneStaleOfflineRecords(now);
    assert.equal(pruned, 1);
    assert.equal(await getOfflineRecordById('cct-stale-1'), null);
    assert.ok(await getOfflineRecordById('cct-fresh-1'));
  });

  it('converts live GeoJSON features to live_synced_cache seeds while rejecting Null Island', () => {
    const seeds = geoJsonFeaturesToCadastreSeeds([
      {
        type: 'Feature',
        id: 55101,
        geometry: {
          type: 'Polygon',
          coordinates: [[[18.41, -33.91], [18.411, -33.91], [18.411, -33.911], [18.41, -33.911], [18.41, -33.91]]],
        },
        properties: {
          OBJECTID: 55101,
          PRTY_NMBR: '55101',
          STR_NAME: 'Somerset',
          ADR_NO: '18',
          LU_STR_NAME_TYPE: 'Road',
          OFC_SBRB_NAME: 'Green Point',
          ZONING: 'GR4',
          Shape__Area: 612,
        },
      },
      {
        type: 'Feature',
        id: 99999,
        geometry: { type: 'Point', coordinates: [0, 0] },
        properties: { OBJECTID: 99999, PRTY_NMBR: '99999' },
      },
    ]);

    assert.equal(seeds.length, 1);
    assert.equal(seeds[0].id, 'cct-55101');
    assert.equal(seeds[0].erfNumber, '55101');
    assert.equal(seeds[0].recordProvenance, OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE);
    assert.equal(typeof seeds[0].syncedAt, 'number');
    assert.equal(seeds[0].extentM2, 612);
  });
});
