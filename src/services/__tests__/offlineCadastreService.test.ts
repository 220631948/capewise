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
 *     on re-hydration, atomic clearOfflineCadastre reset, IndexedDB v2 namespace
 *     and indexes, non-blocking legacy v1 database deletion, fail-closed
 *     provenance filtering, onblocked in-memory fallback, and startup TTL pruning.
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
 *   - Added assertions for capewise-cadastre-offline-v2 (DB_VERSION = 1),
 *     recordProvenance/syncedAt indexes, non-blocking legacy v1 deletion, fail-closed
 *     provenance filtering, onblocked in-memory fallback, startup TTL pruning, warm-load
 *     defense-in-depth purge, pre-init direct lookup rejection, and read-only delete
 *     failure resilience.
 *
 * AI AGENT NOTES:
 *   - All synthetic coordinates stay strictly inside CAPE_TOWN_BBOX [18.2..19.1, -34.4..-33.5]
 *     in EPSG:4326 [longitude, latitude] order.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearOfflineCadastre,
  configureOfflineCachePolicy,
  CORE_CAPE_TOWN_SEED_FIXTURES,
  DEFAULT_OFFLINE_CACHE_TTL_MS,
  forceInMemoryFallback,
  geoJsonFeaturesToCadastreSeeds,
  getLastSearchMetrics,
  getOfflineCadastreStats,
  getOfflineGeometry,
  getOfflineRecordById,
  hydrateCadastreRecords,
  hydrateLiveCadastreRecords,
  initializeOfflineCadastre,
  isInMemoryFallbackActive,
  isOfflineRecordStale,
  normalizeStreetName,
  OfflineCadastreRecordProvenance,
  pruneStaleOfflineRecords,
  resetOfflineCachePolicy,
  searchOfflineCadastre,
  tokenizeAddress,
  type CadastreSeedInput,
  type OfflineParcelGeometry,
  type OfflineParcelMetadata,
  type SearchOfflineOptions,
} from '../offlineCadastreService.ts';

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

  it('opens capewise-cadastre-offline-v3 with provenance/TTL indexes and lazily backfills precomputed fields on valid LIVE_SYNCED_CACHE records', async () => {
    await clearOfflineCadastre();
    forceInMemoryFallback(false);

    const freshSyncedAt = Date.now();
    // Valid LIVE_SYNCED_CACHE record missing precomputed normalized/lowercase fields
    const validRecord: OfflineParcelMetadata = {
      id: 'v2-idb-1',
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
      recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
      syncedAt: freshSyncedAt,
      isOffline: true,
    };

    const g = globalThis as unknown as { window?: unknown; indexedDB?: unknown };
    const origWindow = g.window;
    const origIndexedDB = g.indexedDB;

    try {
      const openedNames: string[] = [];
      const createdStores: string[] = [];
      const createdIndexes: Record<string, string[]> = {};

      const mockUpgradeDB = {
        objectStoreNames: {
          contains: (storeName: string) => createdStores.includes(storeName),
        },
        createObjectStore: (storeName: string) => {
          createdStores.push(storeName);
          createdIndexes[storeName] = [];
          return {
            createIndex: (indexName: string) => {
              createdIndexes[storeName].push(indexName);
            },
          };
        },
      };

      const mockDB = {
        transaction: () => ({
          objectStore: () => ({
            getAll: () => {
              const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
              queueMicrotask(() => {
                req.result = [validRecord];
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
        open: (name: string, version: number) => {
          openedNames.push(name);
          assert.equal(name, 'capewise-cadastre-offline-v3', 'IndexedDB DB_NAME must be capewise-cadastre-offline-v3');
          assert.equal(version, 1, 'IndexedDB DB_VERSION must remain 1');
          const req: {
            result?: unknown;
            onupgradeneeded?: (event: { target: { result: unknown } }) => void;
            onsuccess?: () => void;
            onerror?: () => void;
          } = {};
          queueMicrotask(() => {
            req.result = mockUpgradeDB;
            req.onupgradeneeded?.({ target: { result: mockUpgradeDB } });
            req.result = mockDB;
            req.onsuccess?.();
          });
          return req;
        },
        deleteDatabase: () => ({}),
      };

      const hits = await searchOfflineCadastre('12 Lower Main Road');
      assert.ok(openedNames.length > 0);
      assert.deepEqual(createdStores, ['records', 'geometries', 'shards']);
      assert.deepEqual(createdIndexes.records, [
        'erfNumber',
        'suburb',
        'shardKey',
        'recordProvenance',
        'syncedAt',
      ]);
      assert.equal(hits.length, 1);
      assert.equal(hits[0].id, 'v2-idb-1');
      assert.equal(hits[0].normalizedAddress, '12 lower main road observatory');
      assert.equal(hits[0].normalizedSuburb, 'observatory');
      assert.equal(hits[0].addressLower, '12 lower main rd, observatory');
      assert.equal(hits[0].suburbLower, 'observatory');
      assert.equal((await getOfflineRecordById('44556'))?.id, 'v2-idb-1');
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

  it('rejects records lacking explicit LIVE_SYNCED_CACHE provenance on search and direct IndexedDB lookup', async () => {
    await clearOfflineCadastre();
    forceInMemoryFallback(false);

    // Untrusted legacy row with no recordProvenance or syncedAt
    const untaggedLegacyRecord: OfflineParcelMetadata = {
      id: 'wcgp-legacy-1029',
      erfNumber: '10299',
      suburb: 'Retreat',
      allotmentArea: 'Retreat',
      municipality: 'City of Cape Town',
      address: '5 Retreat Rd, Retreat',
      zoningCode: 'SR1',
      center: { lng: 18.472, lat: -34.058 },
      hasGeometry: false,
      shardKey: 'suburb:retreat',
      normalizedTokens: ['10299', 'erf10299', 'erf', '5', 'retreat', 'road', 'rd'],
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
                req.result = [untaggedLegacyRecord];
                req.onsuccess?.();
              });
              return req;
            },
            get: (key: string) => {
              const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
              queueMicrotask(() => {
                req.result = key === untaggedLegacyRecord.id ? untaggedLegacyRecord : null;
                req.onsuccess?.();
              });
              return req;
            },
            index: () => ({
              get: (erf: string) => {
                const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
                queueMicrotask(() => {
                  req.result = erf === untaggedLegacyRecord.erfNumber ? untaggedLegacyRecord : null;
                  req.onsuccess?.();
                });
                return req;
              },
            }),
            delete: () => undefined,
            clear: () => undefined,
          }),
          set oncomplete(fn: () => void) {
            queueMicrotask(fn);
          },
        }),
      };

      g.window = {};
      g.indexedDB = {
        open: (name: string, version: number) => {
          assert.equal(name, 'capewise-cadastre-offline-v3', 'IndexedDB DB_NAME must be capewise-cadastre-offline-v3');
          assert.equal(version, 1, 'IndexedDB DB_VERSION must remain 1');
          const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
          queueMicrotask(() => {
            req.result = mockDB;
            req.onsuccess?.();
          });
          return req;
        },
        deleteDatabase: () => ({}),
      };

      // Direct IndexedDB lookup before warm-load must reject untagged record by ID and by erfNumber
      assert.equal(await getOfflineRecordById('wcgp-legacy-1029'), null);
      assert.equal(await getOfflineRecordById('10299'), null);

      // Search warm-load must NOT promote undefined recordProvenance or fabricate syncedAt
      const hits = await searchOfflineCadastre('5 Retreat Rd');
      assert.equal(hits.length, 0);
      assert.equal(untaggedLegacyRecord.recordProvenance, undefined);
      assert.equal(untaggedLegacyRecord.syncedAt, undefined);
      assert.equal(await getOfflineRecordById('wcgp-legacy-1029'), null);
      assert.equal(await getOfflineRecordById('10299'), null);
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

  it('triggers non-blocking legacy v1 database deletion once per session and prunes stale records at startup', async () => {
    await clearOfflineCadastre();
    forceInMemoryFallback(false);
    configureOfflineCachePolicy({ ttlMs: 1000 });

    const now = Date.now();
    const expiredRecord: OfflineParcelMetadata = {
      id: 'cct-startup-stale',
      erfNumber: '77001',
      suburb: 'Claremont',
      allotmentArea: 'Claremont',
      municipality: 'City of Cape Town',
      address: '10 Main Road, Claremont',
      zoningCode: 'GB5',
      center: { lng: 18.465, lat: -33.984 },
      hasGeometry: false,
      shardKey: 'suburb:claremont',
      normalizedTokens: ['77001', 'erf77001', 'erf', '10', 'main', 'road', 'claremont'],
      provenance: 'offline_cadastre',
      recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
      syncedAt: now - 60_000,
      isOffline: true,
    };
    const freshRecord: OfflineParcelMetadata = {
      id: 'cct-startup-fresh',
      erfNumber: '77002',
      suburb: 'Claremont',
      allotmentArea: 'Claremont',
      municipality: 'City of Cape Town',
      address: '12 Main Road, Claremont',
      zoningCode: 'GB5',
      center: { lng: 18.466, lat: -33.984 },
      hasGeometry: false,
      shardKey: 'suburb:claremont',
      normalizedTokens: ['77002', 'erf77002', 'erf', '12', 'main', 'road', 'claremont'],
      provenance: 'offline_cadastre',
      recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
      syncedAt: now,
      isOffline: true,
    };

    const g = globalThis as unknown as { window?: unknown; indexedDB?: unknown };
    const origWindow = g.window;
    const origIndexedDB = g.indexedDB;

    try {
      const deletedDbNames: string[] = [];
      const deletedIdsByStore: Record<string, string[]> = { records: [], geometries: [] };
      const persistedRecords = new Map<string, OfflineParcelMetadata>([
        [expiredRecord.id, expiredRecord],
        [freshRecord.id, freshRecord],
      ]);

      const mockDB = {
        transaction: () => ({
          objectStore: (storeName: string) => ({
            getAll: () => {
              const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
              queueMicrotask(() => {
                req.result = Array.from(persistedRecords.values());
                req.onsuccess?.();
              });
              return req;
            },
            get: (key: string) => {
              const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
              queueMicrotask(() => {
                req.result = persistedRecords.get(key) ?? null;
                req.onsuccess?.();
              });
              return req;
            },
            index: () => ({
              get: (erf: string) => {
                const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
                queueMicrotask(() => {
                  const found = Array.from(persistedRecords.values()).find((r) => r.erfNumber === erf) ?? null;
                  req.result = found;
                  req.onsuccess?.();
                });
                return req;
              },
            }),
            delete: (id: string) => {
              deletedIdsByStore[storeName]?.push(id);
              if (storeName === 'records') {
                persistedRecords.delete(id);
              }
            },
            clear: () => {
              if (storeName === 'records') persistedRecords.clear();
            },
          }),
          set oncomplete(fn: () => void) {
            queueMicrotask(fn);
          },
        }),
      };

      g.window = {};
      g.indexedDB = {
        open: (name: string) => {
          assert.equal(name, 'capewise-cadastre-offline-v3');
          const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
          queueMicrotask(() => {
            req.result = mockDB;
            req.onsuccess?.();
          });
          return req;
        },
        deleteDatabase: (name: string) => {
          deletedDbNames.push(name);
          // Simulate a blocked legacy DB connection in another tab: must never stall or throw
          const req: { onblocked?: () => void; onerror?: () => void } = {};
          queueMicrotask(() => {
            req.onblocked?.();
          });
          return req;
        },
      };

      await initializeOfflineCadastre();
      // Second call in same session must not re-trigger deleteDatabase
      await initializeOfflineCadastre();

      assert.deepEqual(deletedDbNames, [
        'capewise-cadastre-offline-v1',
        'capewise-cadastre-offline-v2',
      ]);
      assert.deepEqual(deletedIdsByStore.records, ['cct-startup-stale']);
      assert.deepEqual(deletedIdsByStore.geometries, ['cct-startup-stale']);
      assert.equal(await getOfflineRecordById('cct-startup-stale'), null);
      assert.equal((await getOfflineRecordById('cct-startup-fresh'))?.id, 'cct-startup-fresh');
      assert.equal((await getOfflineCadastreStats()).recordCount, 1);

      // Also verify synchronous deleteDatabase errors do not break startup
      await clearOfflineCadastre();
      g.indexedDB = {
        open: () => {
          const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
          queueMicrotask(() => {
            req.result = mockDB;
            req.onsuccess?.();
          });
          return req;
        },
        deleteDatabase: () => {
          throw new Error('SecurityError: blocked storage');
        },
      };
      await assert.doesNotReject(() => initializeOfflineCadastre());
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
    assert.equal(seeds[0].extentM2, 10261);
  });

  it('falls back cleanly to in-memory storage when IndexedDB fires onblocked during open', async () => {
    await clearOfflineCadastre();
    forceInMemoryFallback(false);

    const g = globalThis as unknown as { window?: unknown; indexedDB?: unknown };
    const origWindow = g.window;
    const origIndexedDB = g.indexedDB;

    try {
      g.window = {};
      g.indexedDB = {
        open: () => {
          const req: { onblocked?: () => void; onsuccess?: () => void; onerror?: () => void } = {};
          queueMicrotask(() => {
            req.onblocked?.();
          });
          return req;
        },
      };

      await initializeOfflineCadastre();
      assert.equal(isInMemoryFallbackActive(), true, 'Blocked IndexedDB must activate in-memory fallback');

      // Hydration and search must continue working in memory without throwing
      const hydrated = await hydrateLiveCadastreRecords(
        [
          {
            id: 'cct-mem-fallback-1',
            erfNumber: '90011',
            suburb: 'Green Point',
            address: '77 Main Road, Green Point',
            zoningCode: 'GR4',
            center: { lng: 18.411, lat: -33.908 },
          },
        ],
        { useWorker: false }
      );
      assert.equal(hydrated, 1);
      const hits = await searchOfflineCadastre('77 Main Road');
      assert.deepEqual(hits.map((r) => r.id), ['cct-mem-fallback-1']);
    } finally {
      if (origWindow === undefined) delete g.window;
      else g.window = origWindow;
      if (origIndexedDB === undefined) delete g.indexedDB;
      else g.indexedDB = origIndexedDB;
    }
  });

  it('automatically prunes expired live_synced_cache records and geometries from memory and IndexedDB on startup', async () => {
    await clearOfflineCadastre();
    forceInMemoryFallback(false);

    const now = Date.now();
    const expiredRec: OfflineParcelMetadata = {
      id: 'cct-startup-expired',
      erfNumber: '51001',
      suburb: 'Sea Point',
      allotmentArea: 'Sea Point',
      municipality: 'City of Cape Town',
      address: '10 Regent Road, Sea Point',
      zoningCode: 'GR4',
      center: { lng: 18.389, lat: -33.919 },
      hasGeometry: true,
      shardKey: 'suburb:sea-point',
      normalizedTokens: tokenizeAddress('51001 10 Regent Road Sea Point'),
      provenance: 'offline_cadastre',
      recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
      syncedAt: now - DEFAULT_OFFLINE_CACHE_TTL_MS - 60_000,
      isOffline: true,
    };
    const freshRec: OfflineParcelMetadata = {
      id: 'cct-startup-fresh',
      erfNumber: '51002',
      suburb: 'Sea Point',
      allotmentArea: 'Sea Point',
      municipality: 'City of Cape Town',
      address: '12 Regent Road, Sea Point',
      zoningCode: 'GR4',
      center: { lng: 18.39, lat: -33.919 },
      hasGeometry: true,
      shardKey: 'suburb:sea-point',
      normalizedTokens: tokenizeAddress('51002 12 Regent Road Sea Point'),
      provenance: 'offline_cadastre',
      recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
      syncedAt: now,
      isOffline: true,
    };

    const recordsMap = new Map<string, OfflineParcelMetadata>([
      [expiredRec.id, expiredRec],
      [freshRec.id, freshRec],
    ]);
    const geometriesMap = new Map<string, OfflineParcelGeometry>([
      [expiredRec.id, { id: expiredRec.id, type: 'Polygon', coordinates: [[[18.389, -33.919], [18.3892, -33.919], [18.3892, -33.9192], [18.389, -33.9192], [18.389, -33.919]]] }],
      [freshRec.id, { id: freshRec.id, type: 'Polygon', coordinates: [[[18.39, -33.919], [18.3902, -33.919], [18.3902, -33.9192], [18.39, -33.9192], [18.39, -33.919]]] }],
    ]);

    const g = globalThis as unknown as { window?: unknown; indexedDB?: unknown };
    const origWindow = g.window;
    const origIndexedDB = g.indexedDB;

    try {
      const mockDB = {
        transaction: () => ({
          objectStore: (name: string) => {
            if (name === 'records') {
              return {
                getAll: () => {
                  const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
                  queueMicrotask(() => {
                    req.result = Array.from(recordsMap.values());
                    req.onsuccess?.();
                  });
                  return req;
                },
                get: (id: string) => {
                  const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
                  queueMicrotask(() => {
                    req.result = recordsMap.get(id);
                    req.onsuccess?.();
                  });
                  return req;
                },
                index: () => ({
                  get: (erf: string) => {
                    const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
                    queueMicrotask(() => {
                      req.result = Array.from(recordsMap.values()).find((r) => r.erfNumber === erf);
                      req.onsuccess?.();
                    });
                    return req;
                  },
                }),
                delete: (id: string) => {
                  recordsMap.delete(id);
                },
                clear: () => recordsMap.clear(),
              };
            }
            return {
              get: (id: string) => {
                const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
                queueMicrotask(() => {
                  req.result = geometriesMap.get(id);
                  req.onsuccess?.();
                });
                return req;
              },
              delete: (id: string) => {
                geometriesMap.delete(id);
              },
              clear: () => geometriesMap.clear(),
            };
          },
          set oncomplete(fn: () => void) {
            queueMicrotask(fn);
          },
        }),
      };

      g.window = {};
      g.indexedDB = {
        open: () => {
          const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
          queueMicrotask(() => {
            req.result = mockDB;
            req.onsuccess?.();
          });
          return req;
        },
      };

      await initializeOfflineCadastre();

      // Expired record and its geometry must be pruned from both memory and IndexedDB
      assert.equal(recordsMap.has('cct-startup-expired'), false, 'Expired record must be deleted from IndexedDB STORE_RECORDS');
      assert.equal(geometriesMap.has('cct-startup-expired'), false, 'Expired geometry must be deleted from IndexedDB STORE_GEOMETRIES');
      assert.equal(await getOfflineRecordById('cct-startup-expired'), null, 'Expired record must be evicted from memory');

      // Fresh record and its geometry must remain available
      assert.equal(recordsMap.has('cct-startup-fresh'), true);
      assert.equal(geometriesMap.has('cct-startup-fresh'), true);
      assert.equal((await getOfflineRecordById('cct-startup-fresh'))?.id, 'cct-startup-fresh');
      assert.ok(await getOfflineGeometry('cct-startup-fresh'));
    } finally {
      if (origWindow === undefined) delete g.window;
      else g.window = origWindow;
      if (origIndexedDB === undefined) delete g.indexedDB;
      else g.indexedDB = origIndexedDB;
    }
  });

  it('purges pre-#1379 wcgp-* seed rows and undefined-provenance rows on warm-load even without an upgrade event', async () => {
    await clearOfflineCadastre();
    forceInMemoryFallback(false);

    // Build all 10 pre-#1379 wcgp-* rows without recordProvenance or syncedAt
    const legacySeedRows: OfflineParcelMetadata[] = CORE_CAPE_TOWN_SEED_FIXTURES.map((seed) => ({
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
      hasGeometry: true,
      shardKey: `suburb:${seed.suburb.trim().toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
      normalizedTokens: Array.from(
        new Set([seed.erfNumber.toLowerCase(), `erf${seed.erfNumber.toLowerCase()}`, 'erf', ...tokenizeAddress(seed.address), ...tokenizeAddress(seed.suburb)])
      ),
      provenance: 'offline_cadastre',
      isOffline: true,
    }));

    const unverifiedRow: OfflineParcelMetadata = {
      id: 'legacy-unverified-1',
      erfNumber: '99887',
      suburb: 'Sea Point',
      allotmentArea: 'Sea Point',
      municipality: 'City of Cape Town',
      address: '88 Main Road, Sea Point',
      zoningCode: 'GR4',
      center: { lng: 18.391, lat: -33.918 },
      hasGeometry: true,
      shardKey: 'suburb:sea-point',
      normalizedTokens: ['99887', 'erf99887', 'erf', '88', 'main', 'road', 'sea', 'point'],
      provenance: 'offline_cadastre',
      isOffline: true,
    };

    const recordsMap = new Map<string, OfflineParcelMetadata>();
    const geometriesMap = new Map<string, { id: string }>();
    for (const row of [...legacySeedRows, unverifiedRow]) {
      recordsMap.set(row.id, row);
      geometriesMap.set(row.id, { id: row.id });
    }

    const deletedRecordIds: string[] = [];
    const deletedGeometryIds: string[] = [];

    const g = globalThis as unknown as { window?: unknown; indexedDB?: unknown };
    const origWindow = g.window;
    const origIndexedDB = g.indexedDB;

    try {
      const mockDB = {
        transaction: () => {
          const tx: {
            objectStore: (name: string) => unknown;
            oncomplete?: () => void;
            onerror?: () => void;
            onabort?: () => void;
            error?: unknown;
          } = {
            objectStore: (storeName: string) => ({
              getAll: () => {
                const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
                queueMicrotask(() => {
                  req.result = storeName === 'records' ? Array.from(recordsMap.values()) : [];
                  req.onsuccess?.();
                });
                return req;
              },
              get: (key: string) => {
                const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
                queueMicrotask(() => {
                  req.result = storeName === 'records' ? recordsMap.get(key) : geometriesMap.get(key);
                  req.onsuccess?.();
                });
                return req;
              },
              index: () => ({
                get: (erf: string) => {
                  const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
                  queueMicrotask(() => {
                    req.result = Array.from(recordsMap.values()).find((r) => r.erfNumber === erf);
                    req.onsuccess?.();
                  });
                  return req;
                },
              }),
              delete: (id: string) => {
                if (storeName === 'records') {
                  deletedRecordIds.push(id);
                  recordsMap.delete(id);
                } else if (storeName === 'geometries') {
                  deletedGeometryIds.push(id);
                  geometriesMap.delete(id);
                }
              },
              clear: () => {
                if (storeName === 'records') recordsMap.clear();
                if (storeName === 'geometries') geometriesMap.clear();
              },
            }),
          };
          queueMicrotask(() => tx.oncomplete?.());
          return tx;
        },
      };

      g.window = {};
      g.indexedDB = {
        open: (name: string, version: number) => {
          assert.equal(name, 'capewise-cadastre-offline-v3', 'IndexedDB DB_NAME must be capewise-cadastre-offline-v3');
          assert.equal(version, 1, 'IndexedDB DB_VERSION must remain 1');
          const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
          queueMicrotask(() => {
            req.result = mockDB;
            req.onsuccess?.();
          });
          return req;
        },
      };

      await initializeOfflineCadastre();

      const stats = await getOfflineCadastreStats();
      assert.equal(stats.recordCount, 0, 'Zero legacy wcgp-* or unverified rows may be indexed');

      const expectedPurgedIds = [...CORE_CAPE_TOWN_SEED_FIXTURES.map((s) => s.id), 'legacy-unverified-1'].sort();
      assert.deepEqual([...deletedRecordIds].sort(), expectedPurgedIds);
      assert.deepEqual([...deletedGeometryIds].sort(), expectedPurgedIds);
      assert.equal(recordsMap.size, 0);
      assert.equal(geometriesMap.size, 0);
    } finally {
      if (origWindow === undefined) delete g.window;
      else g.window = origWindow;
      if (origIndexedDB === undefined) delete g.indexedDB;
      else g.indexedDB = origIndexedDB;
    }
  });

  it('rejects legacy wcgp-* rows on direct getOfflineRecordById and searchOfflineCadastre even before initializeOfflineCadastre', async () => {
    await clearOfflineCadastre();
    forceInMemoryFallback(false);

    const legacyWcgp1029: OfflineParcelMetadata = {
      id: 'wcgp-1029',
      objectId: 1029,
      erfNumber: '1029',
      suburb: 'Cafda Village, Retreat',
      allotmentArea: 'Cafda Village, Retreat',
      municipality: 'City of Cape Town',
      address: '5 Retreat Road, Cafda Village, Cape Town',
      zoningCode: 'SR1',
      valuationZar: 1450000,
      extentM2: 495,
      center: { lng: 18.472, lat: -34.058 },
      hasGeometry: true,
      shardKey: 'suburb:cafda-village--retreat',
      normalizedTokens: ['1029', 'erf1029', 'erf', '5', 'retreat', 'road', 'cafda', 'village'],
      provenance: 'offline_cadastre',
      isOffline: true,
    };

    const recordsMap = new Map<string, OfflineParcelMetadata>([[legacyWcgp1029.id, legacyWcgp1029]]);
    const geometriesMap = new Map<string, { id: string }>([[legacyWcgp1029.id, { id: legacyWcgp1029.id }]]);
    const deletedRecordIds: string[] = [];
    const deletedGeometryIds: string[] = [];

    const g = globalThis as unknown as { window?: unknown; indexedDB?: unknown };
    const origWindow = g.window;
    const origIndexedDB = g.indexedDB;

    try {
      const mockDB = {
        transaction: () => {
          const tx: {
            objectStore: (name: string) => unknown;
            oncomplete?: () => void;
            onerror?: () => void;
            onabort?: () => void;
          } = {
            objectStore: (storeName: string) => ({
              getAll: () => {
                const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
                queueMicrotask(() => {
                  req.result = storeName === 'records' ? Array.from(recordsMap.values()) : [];
                  req.onsuccess?.();
                });
                return req;
              },
              get: (key: string) => {
                const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
                queueMicrotask(() => {
                  req.result = storeName === 'records' ? recordsMap.get(key) : geometriesMap.get(key);
                  req.onsuccess?.();
                });
                return req;
              },
              index: () => ({
                get: (erf: string) => {
                  const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
                  queueMicrotask(() => {
                    req.result = Array.from(recordsMap.values()).find((r) => r.erfNumber === erf);
                    req.onsuccess?.();
                  });
                  return req;
                },
              }),
              delete: (id: string) => {
                if (storeName === 'records') {
                  deletedRecordIds.push(id);
                  recordsMap.delete(id);
                } else if (storeName === 'geometries') {
                  deletedGeometryIds.push(id);
                  geometriesMap.delete(id);
                }
              },
              clear: () => {
                if (storeName === 'records') recordsMap.clear();
                if (storeName === 'geometries') geometriesMap.clear();
              },
            }),
          };
          queueMicrotask(() => tx.oncomplete?.());
          return tx;
        },
      };

      g.window = {};
      g.indexedDB = {
        open: (name: string, version: number) => {
          assert.equal(name, 'capewise-cadastre-offline-v3', 'IndexedDB DB_NAME must be capewise-cadastre-offline-v3');
          assert.equal(version, 1, 'IndexedDB DB_VERSION must remain 1');
          const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
          queueMicrotask(() => {
            req.result = mockDB;
            req.onsuccess?.();
          });
          return req;
        },
      };

      // Direct IndexedDB lookup before initializeOfflineCadastre must fail closed
      assert.equal(await getOfflineRecordById('wcgp-1029'), null);
      assert.equal(await getOfflineRecordById('1029'), null);

      // Direct searchOfflineCadastre before initializeOfflineCadastre must return [] and purge legacy row
      const hits = await searchOfflineCadastre('1029');
      assert.deepEqual(hits, []);
      assert.ok(deletedRecordIds.includes('wcgp-1029'));
      assert.ok(deletedGeometryIds.includes('wcgp-1029'));
    } finally {
      if (origWindow === undefined) delete g.window;
      else g.window = origWindow;
      if (origIndexedDB === undefined) delete g.indexedDB;
      else g.indexedDB = origIndexedDB;
    }
  });

  it('logs a warning without blocking search or initialization if IndexedDB delete fails in read-only contexts', async () => {
    await clearOfflineCadastre();
    forceInMemoryFallback(false);

    const legacyWcgp: OfflineParcelMetadata = {
      id: 'wcgp-1029',
      erfNumber: '1029',
      suburb: 'Retreat',
      allotmentArea: 'Retreat',
      municipality: 'City of Cape Town',
      address: '5 Retreat Road, Retreat',
      zoningCode: 'SR1',
      center: { lng: 18.472, lat: -34.058 },
      hasGeometry: false,
      shardKey: 'suburb:retreat',
      normalizedTokens: ['1029', 'erf1029', 'erf', '5', 'retreat', 'road'],
      provenance: 'offline_cadastre',
      isOffline: true,
    };

    const validLive: OfflineParcelMetadata = {
      id: 'cct-readonly-1',
      erfNumber: '81234',
      suburb: 'Rondebosch',
      allotmentArea: 'Rondebosch',
      municipality: 'City of Cape Town',
      address: '20 Camp Ground Road, Rondebosch',
      zoningCode: 'SR1',
      center: { lng: 18.461, lat: -33.962 },
      hasGeometry: false,
      shardKey: 'suburb:rondebosch',
      normalizedTokens: ['81234', 'erf81234', 'erf', '20', 'camp', 'ground', 'road', 'rondebosch'],
      provenance: 'offline_cadastre',
      recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
      syncedAt: Date.now(),
      isOffline: true,
    };

    const g = globalThis as unknown as { window?: unknown; indexedDB?: unknown };
    const origWindow = g.window;
    const origIndexedDB = g.indexedDB;
    const origWarn = console.warn;
    const warnings: unknown[][] = [];

    try {
      console.warn = (...args: unknown[]) => {
        warnings.push(args);
      };

      const mockDB = {
        transaction: (_stores: string | string[], mode?: string) => {
          if (mode === 'readwrite') {
            throw new Error('ReadOnlyError: IndexedDB write blocked');
          }
          return {
            objectStore: () => ({
              getAll: () => {
                const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
                queueMicrotask(() => {
                  req.result = [legacyWcgp, validLive];
                  req.onsuccess?.();
                });
                return req;
              },
            }),
          };
        },
      };

      g.window = {};
      g.indexedDB = {
        open: (name: string, version: number) => {
          assert.equal(name, 'capewise-cadastre-offline-v3', 'IndexedDB DB_NAME must be capewise-cadastre-offline-v3');
          assert.equal(version, 1, 'IndexedDB DB_VERSION must remain 1');
          const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
          queueMicrotask(() => {
            req.result = mockDB;
            req.onsuccess?.();
          });
          return req;
        },
      };

      await initializeOfflineCadastre();

      assert.equal((await getOfflineCadastreStats()).recordCount, 1);
      assert.equal((await searchOfflineCadastre('1029')).length, 0);
      const validHits = await searchOfflineCadastre('81234');
      assert.equal(validHits.length, 1);
      assert.equal(validHits[0].id, 'cct-readonly-1');
      assert.ok(
        warnings.some((w) => String(w[0]).includes('IndexedDB eviction delete failed')),
        'Expected a warning when IndexedDB readwrite delete fails'
      );
    } finally {
      console.warn = origWarn;
      if (origWindow === undefined) delete g.window;
      else g.window = origWindow;
      if (origIndexedDB === undefined) delete g.indexedDB;
      else g.indexedDB = origIndexedDB;
    }
  });

  it('purges laundered cct-1029 through cct-6721 Tier-2 fixture rows on warm-load while retaining a legitimate live cct-1029 parcel', async () => {
    await clearOfflineCadastre();
    forceInMemoryFallback(false);

    const now = Date.now();
    // Simulate all 6 previously laundered Tier-2 rows stored under cct-<OBJECTID> with LIVE_SYNCED_CACHE provenance.
    // Note: cct-1029 uses the 5-vertex closed-ring averaged center (18.47195, -34.05797) produced by geoJsonFeaturesToCadastreSeeds.
    const launderedRows: OfflineParcelMetadata[] = [
      {
        id: 'cct-1029',
        objectId: 1029,
        erfNumber: '1029',
        suburb: 'Cafda Village, Retreat',
        allotmentArea: 'Cafda Village, Retreat',
        municipality: 'City of Cape Town',
        address: '5 Retreat Road, Cafda Village, Cape Town',
        zoningCode: 'SR1',
        center: { lng: 18.47195, lat: -34.05797 },
        hasGeometry: true,
        shardKey: 'suburb:cafda-village--retreat',
        normalizedTokens: tokenizeAddress('1029 5 Retreat Road Cafda Village Cape Town'),
        provenance: 'offline_cadastre',
        recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
        syncedAt: now,
        isOffline: true,
      },
      {
        id: 'cct-2045',
        objectId: 2045,
        erfNumber: '2045',
        suburb: 'Green Point',
        allotmentArea: 'Green Point',
        municipality: 'City of Cape Town',
        address: '42 Somerset Road, Green Point',
        zoningCode: 'GR4',
        center: { lng: 18.4110, lat: -33.9080 },
        hasGeometry: true,
        shardKey: 'suburb:green-point',
        normalizedTokens: tokenizeAddress('2045 42 Somerset Road Green Point'),
        provenance: 'offline_cadastre',
        recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
        syncedAt: now,
        isOffline: true,
      },
      {
        id: 'cct-3112',
        objectId: 3112,
        erfNumber: '3112',
        suburb: 'Woodstock',
        allotmentArea: 'Woodstock',
        municipality: 'City of Cape Town',
        address: '180 Albert Road, Woodstock',
        zoningCode: 'MU2',
        center: { lng: 18.4480, lat: -33.9270 },
        hasGeometry: true,
        shardKey: 'suburb:woodstock',
        normalizedTokens: tokenizeAddress('3112 180 Albert Road Woodstock'),
        provenance: 'offline_cadastre',
        recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
        syncedAt: now,
        isOffline: true,
      },
      {
        id: 'cct-4501',
        objectId: 4501,
        erfNumber: '4501',
        suburb: 'Rondebosch',
        allotmentArea: 'Rondebosch',
        municipality: 'City of Cape Town',
        address: '12 Camp Ground Road, Rondebosch',
        zoningCode: 'SR1',
        center: { lng: 18.4610, lat: -33.9620 },
        hasGeometry: true,
        shardKey: 'suburb:rondebosch',
        normalizedTokens: tokenizeAddress('4501 12 Camp Ground Road Rondebosch'),
        provenance: 'offline_cadastre',
        recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
        syncedAt: now,
        isOffline: true,
      },
      {
        id: 'cct-5890',
        objectId: 5890,
        erfNumber: '5890',
        suburb: 'Claremont',
        allotmentArea: 'Claremont',
        municipality: 'City of Cape Town',
        address: '240 Main Road, Claremont',
        zoningCode: 'GB5',
        center: { lng: 18.4650, lat: -33.9840 },
        hasGeometry: true,
        shardKey: 'suburb:claremont',
        normalizedTokens: tokenizeAddress('5890 240 Main Road Claremont'),
        provenance: 'offline_cadastre',
        recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
        syncedAt: now,
        isOffline: true,
      },
      {
        id: 'cct-6721',
        objectId: 6721,
        erfNumber: '6721',
        suburb: 'Cape Town CBD',
        allotmentArea: 'Cape Town Allotment Area',
        municipality: 'City of Cape Town',
        address: '80 Buitengracht Street, Cape Town CBD',
        zoningCode: 'MU3',
        center: { lng: 18.4200, lat: -33.9250 },
        hasGeometry: true,
        shardKey: 'suburb:cape-town-cbd',
        normalizedTokens: tokenizeAddress('6721 80 Buitengracht Street Cape Town CBD'),
        provenance: 'offline_cadastre',
        recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
        syncedAt: now,
        isOffline: true,
      },
    ];

    const genuineLiveRow: OfflineParcelMetadata = {
      id: 'cct-999102',
      objectId: 999102,
      erfNumber: '48211',
      suburb: 'Gardens',
      allotmentArea: 'Gardens',
      municipality: 'City of Cape Town',
      address: '14 Kloof Street, Gardens',
      zoningCode: 'MU1',
      center: { lng: 18.4125, lat: -33.9295 },
      hasGeometry: true,
      shardKey: 'suburb:gardens',
      normalizedTokens: tokenizeAddress('48211 14 Kloof Street Gardens'),
      provenance: 'offline_cadastre',
      recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
      syncedAt: now,
      isOffline: true,
    };

    const g = globalThis as unknown as { window?: unknown; indexedDB?: unknown };
    const origWindow = g.window;
    const origIndexedDB = g.indexedDB;

    const runWarmLoadWithRows = async (rows: OfflineParcelMetadata[]) => {
      await clearOfflineCadastre();
      forceInMemoryFallback(false);

      const recordsMap = new Map<string, OfflineParcelMetadata>();
      const geometriesMap = new Map<string, { id: string }>();
      for (const row of rows) {
        recordsMap.set(row.id, row);
        geometriesMap.set(row.id, { id: row.id });
      }
      const deletedRecordIds: string[] = [];
      const deletedGeometryIds: string[] = [];

      const mockDB = {
        transaction: () => {
          const tx: {
            objectStore: (name: string) => unknown;
            oncomplete?: () => void;
          } = {
            objectStore: (storeName: string) => ({
              getAll: () => {
                const req: { result?: unknown; onsuccess?: () => void } = {};
                queueMicrotask(() => {
                  req.result = storeName === 'records' ? Array.from(recordsMap.values()) : [];
                  req.onsuccess?.();
                });
                return req;
              },
              get: (key: string) => {
                const req: { result?: unknown; onsuccess?: () => void } = {};
                queueMicrotask(() => {
                  req.result = storeName === 'records' ? recordsMap.get(key) : geometriesMap.get(key);
                  req.onsuccess?.();
                });
                return req;
              },
              index: () => ({
                get: (erf: string) => {
                  const req: { result?: unknown; onsuccess?: () => void } = {};
                  queueMicrotask(() => {
                    req.result = Array.from(recordsMap.values()).find((r) => r.erfNumber === erf);
                    req.onsuccess?.();
                  });
                  return req;
                },
              }),
              delete: (id: string) => {
                if (storeName === 'records') {
                  deletedRecordIds.push(id);
                  recordsMap.delete(id);
                } else if (storeName === 'geometries') {
                  deletedGeometryIds.push(id);
                  geometriesMap.delete(id);
                }
              },
              clear: () => {
                if (storeName === 'records') recordsMap.clear();
                if (storeName === 'geometries') geometriesMap.clear();
              },
            }),
          };
          queueMicrotask(() => tx.oncomplete?.());
          return tx;
        },
      };

      g.window = {};
      g.indexedDB = {
        open: (name: string, version: number) => {
          assert.equal(name, 'capewise-cadastre-offline-v3');
          assert.equal(version, 1);
          const req: { result?: unknown; onsuccess?: () => void } = {};
          queueMicrotask(() => {
            req.result = mockDB;
            req.onsuccess?.();
          });
          return req;
        },
        deleteDatabase: () => ({}),
      };

      await initializeOfflineCadastre();
      return { recordsMap, geometriesMap, deletedRecordIds, deletedGeometryIds };
    };

    try {
      // Phase 1: All 6 laundered cct-* fixture rows are purged while genuineLiveRow survives
      const res1 = await runWarmLoadWithRows([...launderedRows, genuineLiveRow]);
      const expectedPurged = ['cct-1029', 'cct-2045', 'cct-3112', 'cct-4501', 'cct-5890', 'cct-6721'].sort();
      assert.deepEqual([...res1.deletedRecordIds].sort(), expectedPurged);
      assert.deepEqual([...res1.deletedGeometryIds].sort(), expectedPurged);
      assert.equal(res1.recordsMap.has('cct-999102'), true);
      assert.equal((await getOfflineCadastreStats()).recordCount, 1);
      assert.equal((await getOfflineRecordById('cct-999102'))?.id, 'cct-999102');

      // Phase 2: A legitimate live parcel sharing id 'cct-1029' with a DIFFERENT address and centroid is retained
      const legitimateLiveWithSameObjectId: OfflineParcelMetadata = {
        id: 'cct-1029',
        objectId: 1029,
        erfNumber: '1029',
        suburb: 'Sea Point',
        allotmentArea: 'Sea Point',
        municipality: 'City of Cape Town',
        address: '88 Ocean View Drive, Sea Point',
        zoningCode: 'GR4',
        center: { lng: 18.3855, lat: -33.9165 },
        hasGeometry: true,
        shardKey: 'suburb:sea-point',
        normalizedTokens: tokenizeAddress('1029 88 Ocean View Drive Sea Point'),
        provenance: 'offline_cadastre',
        recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
        syncedAt: now,
        isOffline: true,
      };
      const res2 = await runWarmLoadWithRows([legitimateLiveWithSameObjectId]);
      assert.deepEqual(res2.deletedRecordIds, [], 'Legitimate live parcel sharing cct-1029 must NOT be purged');
      assert.equal(res2.recordsMap.has('cct-1029'), true);
      assert.equal((await getOfflineRecordById('cct-1029'))?.address, '88 Ocean View Drive, Sea Point');
    } finally {
      if (origWindow === undefined) delete g.window;
      else g.window = origWindow;
      if (origIndexedDB === undefined) delete g.indexedDB;
      else g.indexedDB = origIndexedDB;
    }
  });

  it('geoJsonFeaturesToCadastreSeeds and hydrateLiveCadastreRecords fail closed on synthetic or demo-badged inputs', async () => {
    await clearOfflineCadastre();
    forceInMemoryFallback(true);

    const syntheticFeatures = [
      {
        type: 'Feature',
        id: 1029,
        geometry: { type: 'Point', coordinates: [18.472, -34.058] },
        properties: {
          OBJECTID: 1029,
          TAG_VALUE: '1029',
          Town_name: 'Cafda Village, Retreat',
          recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
        },
      },
      {
        type: 'Feature',
        id: 2045,
        geometry: {
          type: 'Polygon',
          coordinates: [[[18.4107, -33.9078], [18.4113, -33.9078], [18.4113, -33.9082], [18.4107, -33.9082], [18.4107, -33.9078]]],
        },
        properties: {
          OBJECTID: 2045,
          TAG_VALUE: '2045',
          Town_name: 'Green Point',
          ADRS_STRT_NAME: '42 Somerset Road, Green Point',
          dataProvenance: 'DEMO_FIXTURE_CADASTRE',
          recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
          isDemoFixture: true,
        },
      },
      {
        type: 'Feature',
        id: 'wcgp-3112',
        geometry: { type: 'Point', coordinates: [18.448, -33.927] },
        properties: {
          OBJECTID: 'wcgp-3112',
          TAG_VALUE: '3112',
          Town_name: 'Woodstock',
        },
      },
      {
        type: 'Feature',
        id: 4501,
        status: 'demo',
        geometry: { type: 'Point', coordinates: [18.461, -33.962] },
        properties: {
          OBJECTID: 4501,
          TAG_VALUE: '4501',
          Town_name: 'Rondebosch',
        },
      },
    ];

    const rejectedSeeds = geoJsonFeaturesToCadastreSeeds(syntheticFeatures);
    assert.deepEqual(
      rejectedSeeds,
      [],
      'geoJsonFeaturesToCadastreSeeds must reject all synthetic/demo-badged GeoJSON features'
    );

    const syntheticRecords: CadastreSeedInput[] = [
      {
        id: 'cct-synth-1',
        erfNumber: '1029',
        suburb: 'Retreat',
        address: '5 Retreat Road, Retreat',
        zoningCode: 'SR1',
        center: { lng: 18.472, lat: -34.058 },
        recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
      },
      {
        id: 'wcgp-1029',
        erfNumber: '1029',
        suburb: 'Retreat',
        address: '5 Retreat Road, Retreat',
        zoningCode: 'SR1',
        center: { lng: 18.472, lat: -34.058 },
      },
      {
        id: 'cct-demo-2',
        erfNumber: '2045',
        suburb: 'Green Point',
        address: '42 Somerset Road, Green Point',
        zoningCode: 'GR4',
        center: { lng: 18.411, lat: -33.908 },
        dataProvenance: 'DEMO_FIXTURE_CADASTRE',
        isDemoFixture: true,
      },
    ];

    const hydratedCount = await hydrateLiveCadastreRecords(syntheticRecords, { useWorker: false });
    assert.equal(
      hydratedCount,
      0,
      'hydrateLiveCadastreRecords must return 0 hydrated rows for synthetic/demo-badged inputs'
    );
    assert.equal((await getOfflineCadastreStats()).recordCount, 0);
  });
});
