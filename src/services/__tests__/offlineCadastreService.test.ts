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
 *     on re-hydration, atomic clearOfflineCadastre reset, lazy backfill of
 *     precomputed search fields, v1->v2 IndexedDB migration purge of legacy
 *     wcgp-* seeds, fail-closed provenance allowlist, onblocked fallback,
 *     and automatic startup TTL pruning.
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
 *   - Updated IndexedDB warm-load test for DB_VERSION = 2 and added regression tests
 *     for v1->v2 legacy wcgp-* purge, syncedAt index & shard reconciliation, fail-closed
 *     provenance allowlist, onblocked fallback, startup TTL pruning, warm-load defense-in-depth
 *     purge, pre-init direct lookup rejection, and read-only delete failure resilience.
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
  type OfflineShardMetadata,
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

  it('lazily backfills missing precomputed fields when warm-loading verified IndexedDB records at DB_VERSION = 2', async () => {
    await clearOfflineCadastre();
    forceInMemoryFallback(false);

    // Simulate a verified live_synced_cache record stored before precomputed fields existed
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
      recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
      syncedAt: Date.now(),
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
        open: (name: string, version: number) => {
          assert.equal(name, 'capewise-cadastre-offline-v1', 'Database name must remain capewise-cadastre-offline-v1');
          assert.equal(version, 2, 'IndexedDB DB_VERSION must be 2');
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

  it('upgrades v1 IndexedDB to v2, purges all 10 legacy wcgp-* seeds and unverified rows, reconciles shards, and keeps valid live_synced_cache rows', async () => {
    await clearOfflineCadastre();
    forceInMemoryFallback(false);

    const now = Date.now();
    const recordsMap = new Map<string, OfflineParcelMetadata>();
    const geometriesMap = new Map<string, OfflineParcelGeometry>();
    const shardsMap = new Map<string, OfflineShardMetadata>();
    const recordIndexes = new Set<string>(['erfNumber', 'suburb', 'shardKey']);
    const createdIndexes: Array<{ name: string; keyPath: string; unique?: boolean }> = [];

    // Populate v1 database with all 10 pre-#1379 wcgp-* seed fixtures (no recordProvenance, no syncedAt)
    for (const seed of CORE_CAPE_TOWN_SEED_FIXTURES) {
      const shardKey = `suburb:${seed.suburb.trim().toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
      recordsMap.set(seed.id, {
        id: seed.id,
        objectId: seed.objectId,
        erfNumber: seed.erfNumber,
        suburb: seed.suburb,
        allotmentArea: seed.allotmentArea || seed.suburb,
        municipality: seed.municipality || 'City of Cape Town',
        address: seed.address,
        zoningCode: seed.zoningCode,
        zoningDescription: seed.zoningDescription,
        valuationZar: seed.valuationZar,
        extentM2: seed.extentM2,
        center: seed.center,
        hasGeometry: true,
        shardKey,
        normalizedTokens: tokenizeAddress(`${seed.erfNumber} ${seed.address} ${seed.suburb}`),
        provenance: 'offline_cadastre',
        isOffline: true,
      });
      geometriesMap.set(seed.id, {
        id: seed.id,
        type: 'Polygon',
        coordinates: seed.coordinates || [],
      });
      const existingShard = shardsMap.get(shardKey);
      shardsMap.set(shardKey, {
        shardKey,
        suburb: seed.suburb,
        recordCount: (existingShard?.recordCount || 0) + 1,
        hydratedAt: now - 60_000,
        version: 1,
      });
    }

    // Add a row with LIVE_SYNCED_CACHE but missing numeric syncedAt (must be purged)
    recordsMap.set('cct-missing-ts', {
      id: 'cct-missing-ts',
      erfNumber: '77001',
      suburb: 'Claremont',
      allotmentArea: 'Claremont',
      municipality: 'City of Cape Town',
      address: '1 Stanhope Road, Claremont',
      zoningCode: 'GB5',
      center: { lng: 18.4651, lat: -33.9841 },
      hasGeometry: true,
      shardKey: 'suburb:claremont',
      normalizedTokens: tokenizeAddress('77001 1 Stanhope Road Claremont'),
      provenance: 'offline_cadastre',
      recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
      isOffline: true,
    });
    geometriesMap.set('cct-missing-ts', {
      id: 'cct-missing-ts',
      type: 'Polygon',
      coordinates: [[[18.465, -33.984], [18.4652, -33.984], [18.4652, -33.9842], [18.465, -33.9842], [18.465, -33.984]]],
    });

    // Add a valid LIVE_SYNCED_CACHE row in Claremont (must survive upgrade)
    const validLiveRecord: OfflineParcelMetadata = {
      id: 'cct-valid-claremont-1',
      erfNumber: '88123',
      suburb: 'Claremont',
      allotmentArea: 'Claremont',
      municipality: 'City of Cape Town',
      address: '99 Vineyard Avenue, Claremont',
      zoningCode: 'GR4',
      center: { lng: 18.4662, lat: -33.9835 },
      hasGeometry: true,
      shardKey: 'suburb:claremont',
      normalizedTokens: tokenizeAddress('88123 99 Vineyard Avenue Claremont'),
      provenance: 'offline_cadastre',
      recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
      syncedAt: now,
      isOffline: true,
    };
    recordsMap.set(validLiveRecord.id, validLiveRecord);
    geometriesMap.set(validLiveRecord.id, {
      id: validLiveRecord.id,
      type: 'Polygon',
      coordinates: [[[18.466, -33.983], [18.4664, -33.983], [18.4664, -33.9838], [18.466, -33.9838], [18.466, -33.983]]],
    });
    shardsMap.set('suburb:claremont', {
      shardKey: 'suburb:claremont',
      suburb: 'Claremont',
      recordCount: 3, // wcgp-5890 + cct-missing-ts + cct-valid-claremont-1
      hydratedAt: now - 30_000,
      version: 1,
    });

    const makeCursorReq = <T>(storeMap: Map<string, T>) => {
      const entries = Array.from(storeMap.entries());
      let idx = 0;
      const req: { result: unknown; onsuccess?: () => void } = { result: null };
      const advance = () => {
        if (idx >= entries.length) {
          req.result = null;
          req.onsuccess?.();
          return;
        }
        const [key, value] = entries[idx++];
        req.result = {
          primaryKey: key,
          value,
          delete: () => {
            storeMap.delete(key);
          },
          update: (nextVal: T) => {
            storeMap.set(key, nextVal);
          },
          continue: () => {
            queueMicrotask(advance);
          },
        };
        req.onsuccess?.();
      };
      queueMicrotask(advance);
      return req;
    };

    const makeStore = (name: string) => {
      if (name === 'records') {
        return {
          indexNames: { contains: (idxName: string) => recordIndexes.has(idxName) },
          createIndex: (idxName: string, keyPath: string, opts?: { unique?: boolean }) => {
            recordIndexes.add(idxName);
            createdIndexes.push({ name: idxName, keyPath, unique: opts?.unique });
          },
          openCursor: () => makeCursorReq(recordsMap),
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
          put: (rec: OfflineParcelMetadata) => {
            recordsMap.set(rec.id, rec);
          },
          clear: () => {
            recordsMap.clear();
          },
        };
      }
      if (name === 'geometries') {
        return {
          delete: (id: string) => {
            geometriesMap.delete(id);
          },
          get: (id: string) => {
            const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
            queueMicrotask(() => {
              req.result = geometriesMap.get(id);
              req.onsuccess?.();
            });
            return req;
          },
          put: (geom: OfflineParcelGeometry) => {
            geometriesMap.set(geom.id, geom);
          },
          clear: () => {
            geometriesMap.clear();
          },
        };
      }
      return {
        openCursor: () => makeCursorReq(shardsMap),
        put: (shard: OfflineShardMetadata) => {
          shardsMap.set(shard.shardKey, shard);
        },
        clear: () => {
          shardsMap.clear();
        },
      };
    };

    const upgradeTx = { objectStore: (name: string) => makeStore(name) };
    let currentVersion = 1;
    const mockDB = {
      objectStoreNames: { contains: () => true },
      transaction: () => ({
        objectStore: (name: string) => makeStore(name),
        set oncomplete(fn: () => void) {
          queueMicrotask(fn);
        },
      }),
      close: () => undefined,
    };

    const g = globalThis as unknown as { window?: unknown; indexedDB?: unknown };
    const origWindow = g.window;
    const origIndexedDB = g.indexedDB;

    try {
      g.window = {};
      g.indexedDB = {
        open: (name: string, version: number) => {
          assert.equal(name, 'capewise-cadastre-offline-v1');
          assert.equal(version, 2);
          const req: {
            result?: unknown;
            transaction?: unknown;
            onupgradeneeded?: (e: { oldVersion: number; newVersion: number; target: unknown }) => void;
            onsuccess?: () => void;
            onerror?: () => void;
          } = { result: mockDB, transaction: upgradeTx };
          queueMicrotask(() => {
            if (currentVersion < version) {
              const oldVersion = currentVersion;
              currentVersion = version;
              req.onupgradeneeded?.({ oldVersion, newVersion: version, target: req });
            }
            // Wait for cursor microtasks to drain before firing onsuccess (simulating versionchange tx completion)
            setTimeout(() => {
              req.onsuccess?.();
            }, 25);
          });
          return req;
        },
      };

      await initializeOfflineCadastre();

      // Verify syncedAt non-unique index was added during v2 upgrade
      assert.equal(recordIndexes.has('syncedAt'), true, 'syncedAt index must be created in v2 upgrade');
      assert.ok(
        createdIndexes.some((idx) => idx.name === 'syncedAt' && idx.keyPath === 'syncedAt' && idx.unique === false),
        'syncedAt index must be non-unique'
      );

      // Verify all 10 wcgp-* seeds and invalid row were deleted from STORE_RECORDS and STORE_GEOMETRIES
      for (const seed of CORE_CAPE_TOWN_SEED_FIXTURES) {
        assert.equal(recordsMap.has(seed.id), false, `Legacy seed ${seed.id} must be purged from STORE_RECORDS`);
        assert.equal(geometriesMap.has(seed.id), false, `Legacy seed ${seed.id} geometry must be purged from STORE_GEOMETRIES`);
      }
      assert.equal(recordsMap.has('cct-missing-ts'), false, 'Row missing numeric syncedAt must be purged');
      assert.equal(geometriesMap.has('cct-missing-ts'), false, 'Geometry for row missing syncedAt must be purged');

      // Verify valid LIVE_SYNCED_CACHE row survived upgrade
      assert.equal(recordsMap.size, 1);
      assert.equal(recordsMap.has('cct-valid-claremont-1'), true);
      assert.equal(geometriesMap.has('cct-valid-claremont-1'), true);

      // Verify empty shards were removed and surviving Claremont shard count was reconciled to 1
      assert.equal(shardsMap.size, 1, 'Only non-empty shards should remain after purge');
      assert.equal(shardsMap.get('suburb:claremont')?.recordCount, 1);

      // Verify search and lookup serve only the valid live record
      assert.equal(await getOfflineRecordById('wcgp-1029'), null);
      assert.deepEqual(await searchOfflineCadastre('Retreat Road'), []);
      assert.equal((await getOfflineRecordById('cct-valid-claremont-1'))?.id, 'cct-valid-claremont-1');
      assert.ok(await getOfflineGeometry('cct-valid-claremont-1'));
      const claremontHits = await searchOfflineCadastre('99 Vineyard Avenue');
      assert.deepEqual(claremontHits.map((r) => r.id), ['cct-valid-claremont-1']);
    } finally {
      if (origWindow === undefined) delete g.window;
      else g.window = origWindow;
      if (origIndexedDB === undefined) delete g.indexedDB;
      else g.indexedDB = origIndexedDB;
    }
  });

  it('enforces fail-closed provenance on getOfflineRecordById and searchOfflineCadastre for undefined provenance rows in IndexedDB', async () => {
    await clearOfflineCadastre();
    forceInMemoryFallback(false);

    const unverifiedLegacyRow: OfflineParcelMetadata = {
      id: 'wcgp-1029',
      erfNumber: '1029',
      suburb: 'Cafda Village, Retreat',
      allotmentArea: 'Cafda Village, Retreat',
      municipality: 'City of Cape Town',
      address: '5 Retreat Road, Cafda Village, Cape Town',
      zoningCode: 'SR1',
      valuationZar: 1450000,
      center: { lng: 18.472, lat: -34.058 },
      hasGeometry: false,
      shardKey: 'suburb:cafda-village--retreat',
      normalizedTokens: tokenizeAddress('1029 5 Retreat Road Cafda Village Retreat'),
      provenance: 'offline_cadastre',
      // Deliberately missing recordProvenance and syncedAt
      isOffline: true,
    };

    const g = globalThis as unknown as { window?: unknown; indexedDB?: unknown };
    const origWindow = g.window;
    const origIndexedDB = g.indexedDB;

    try {
      const mockDB = {
        transaction: () => ({
          objectStore: () => ({
            get: (id: string) => {
              const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
              queueMicrotask(() => {
                req.result = id === unverifiedLegacyRow.id ? unverifiedLegacyRow : undefined;
                req.onsuccess?.();
              });
              return req;
            },
            index: () => ({
              get: (erf: string) => {
                const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
                queueMicrotask(() => {
                  req.result = erf === unverifiedLegacyRow.erfNumber ? unverifiedLegacyRow : undefined;
                  req.onsuccess?.();
                });
                return req;
              },
            }),
            getAll: () => {
              const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
              queueMicrotask(() => {
                req.result = [unverifiedLegacyRow];
                req.onsuccess?.();
              });
              return req;
            },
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
        open: () => {
          const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
          queueMicrotask(() => {
            req.result = mockDB;
            req.onsuccess?.();
          });
          return req;
        },
      };

      // Direct IndexedDB lookup before warm-load must reject undefined provenance
      assert.equal(await getOfflineRecordById('wcgp-1029'), null, 'Direct ID lookup must reject undefined provenance');
      assert.equal(await getOfflineRecordById('1029'), null, 'Direct erf lookup must reject undefined provenance');

      // Search warm-load must NOT promote undefined provenance to LIVE_SYNCED_CACHE
      const hits = await searchOfflineCadastre('Retreat Road');
      assert.deepEqual(hits, [], 'searchOfflineCadastre must return [] for undefined provenance rows');
      assert.equal(unverifiedLegacyRow.recordProvenance, undefined, 'indexRecord must not mutate undefined recordProvenance');
      assert.equal(unverifiedLegacyRow.syncedAt, undefined, 'indexRecord must not stamp syncedAt on unverified rows');
    } finally {
      if (origWindow === undefined) delete g.window;
      else g.window = origWindow;
      if (origIndexedDB === undefined) delete g.indexedDB;
      else g.indexedDB = origIndexedDB;
    }
  });

  it('falls back cleanly to in-memory storage when IndexedDB fires onblocked during v2 upgrade', async () => {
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
        open: (_name: string, version: number) => {
          assert.equal(version, 2, 'IndexedDB DB_VERSION must be 2');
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
        open: (_name: string, version: number) => {
          assert.equal(version, 2, 'IndexedDB DB_VERSION must be 2');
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
        open: (_name: string, version: number) => {
          assert.equal(version, 2);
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
});
