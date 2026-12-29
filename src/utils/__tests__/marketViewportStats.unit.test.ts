/**
 * ============================================================
 * FILE: src/utils/__tests__/marketViewportStats.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying scoped parcel/zoning viewport queries,
 *   deduplication, client-side POPIA PII scrubbing, viewport metric
 *   aggregation, 8000-char prompt budgeting, and grounded local
 *   market chat fallback responses.
 *
 * RESPONSIBILITIES:
 *   - Verify getScopedVisibleParcelFeatures filters to parcel/zoning
 *     layers, returns [] on basemap-only styles, deduplicates by parcel
 *     or erf identifier, and scrubs all server SCRUB_KEYS.
 *   - Verify computeViewportAggregates computes parcel count, valuation
 *     min/median/max, top zoning codes with counts, and top suburbs.
 *   - Verify buildBoundedChatPrompt strips PII and never exceeds 8000 chars.
 *   - Verify geminiService.streamLocalMarketChat reports actual viewport
 *     aggregates across price, zoning, risk, overview, and empty states.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite under src/utils/__tests__/ executed by node:test.
 *
 * KEY ELEMENTS:
 *   - Scoped query + deduplication + PII scrub tests
 *   - Valuation median/min/max and top-N aggregation tests
 *   - Prompt cap and POPIA parity tests against llmPayloadScrubber.ts
 *   - streamLocalMarketChat deterministic grounding tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/utils/marketViewportStats
 *   - @/services/geminiService
 *   - @/server/middleware/llmPayloadScrubber
 *
 * DATA FLOW:
 *   Input: Mock MapLibre instances, parcel property fixtures, and queries.
 *   Output: Assertions on scrubbed outputs, aggregates, prompts, and streams.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation covering grounded Market Chat viewport
 *     statistics, POPIA scrubbing, and local fallback behavior.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CLIENT_SCRUB_KEYS,
  buildViewportStatsSnapshot,
  computeViewportAggregates,
  getScopedVisibleParcelFeatures,
} from '@/utils/marketViewportStats';
import { buildBoundedChatPrompt, geminiService } from '@/services/geminiService';
import { SCRUB_KEYS } from '@/server/middleware/llmPayloadScrubber';
import type { MapQueryableLike } from '@/utils/scopedViewportQuery';

async function collectStream(gen: AsyncGenerator<string>): Promise<string> {
  const chunks: string[] = [];
  for await (const chunk of gen) {
    chunks.push(chunk);
  }
  return chunks.join('');
}

describe('marketViewportStats & POPIA scrubbing', () => {
  it('CLIENT_SCRUB_KEYS and geminiService.scrubParcelData cover every key in server SCRUB_KEYS', () => {
    const dirtyRecord: Record<string, unknown> = {
      ERF_NO: '1029',
      SUBURB: 'Sea Point',
      ZONING_CODE: 'GR4',
      VALUATION: 4850000,
      nested: {
        owner: 'Nested Owner',
        owner_email: 'nested@example.com',
        safeNote: 'keep-me',
      },
    };

    for (const key of SCRUB_KEYS) {
      assert.ok(CLIENT_SCRUB_KEYS.has(key), `CLIENT_SCRUB_KEYS missing server key: ${key}`);
      dirtyRecord[key] = `sensitive-${key}`;
    }

    const scrubbed = geminiService.scrubParcelData(dirtyRecord as Record<string, unknown>) as Record<string, unknown>;

    for (const key of SCRUB_KEYS) {
      assert.strictEqual(key in scrubbed, false, `Expected ${key} to be scrubbed`);
    }
    assert.strictEqual(scrubbed.ERF_NO, '1029');
    assert.strictEqual(scrubbed.VALUATION, 4850000);
    assert.deepStrictEqual(scrubbed.nested, { safeNote: 'keep-me' });
    // Input object must not be mutated
    assert.strictEqual(dirtyRecord.owner, 'sensitive-owner');
  });

  it('getScopedVisibleParcelFeatures scopes to parcel/zoning layers, deduplicates, and scrubs PII', () => {
    let queriedOptions: unknown;
    const mockMap: MapQueryableLike = {
      getStyle: () => ({
        layers: [
          { id: 'background', type: 'background' },
          { id: 'open-mapgl-roads', type: 'line' },
          { id: 'wcgp-cadastre-parcels', type: 'fill' },
          { id: 'coct-zoning-overlay', type: 'fill' },
          { id: 'crime-circles-layer', type: 'circle' },
        ],
      }),
      queryRenderedFeatures: (options?: unknown) => {
        queriedOptions = options;
        return [
          {
            id: 1,
            properties: {
              SG26_CODE: 'C01600070000102900000',
              ERF_NO: '1029',
              SUBURB: 'Sea Point',
              ZONING_CODE: 'GR4',
              VALUATION: 4850000,
              owner: 'Jane Doe',
              owner_email: 'jane@example.com',
              titleDeedNumber: 'T12345/2020',
            },
          },
          // Duplicate SG26 from overlapping tile/layer
          {
            id: 2,
            properties: {
              SG26_CODE: 'C01600070000102900000',
              ERF_NO: '1029',
              SUBURB: 'Sea Point',
              ZONING_CODE: 'GR4',
              VALUATION: 4850000,
              owner: 'Jane Doe',
            },
          },
          // Same ERF_NO in a different suburb must NOT be collapsed
          {
            id: 3,
            properties: {
              ERF_NO: '1029',
              SUBURB: 'Claremont',
              ZONING_CODE: 'SR1',
              VALUATION: 3200000,
              marketValue: 3900000,
              purchasePrice: 2800000,
            },
          },
          // Duplicate ERF_NO in Claremont should be deduplicated
          {
            id: 4,
            properties: {
              ERF_NO: '1029',
              SUBURB: 'Claremont',
              ZONING_CODE: 'SR1',
              VALUATION: 3200000,
            },
          },
        ];
      },
    };

    const features = getScopedVisibleParcelFeatures(
      mockMap,
      (props) => geminiService.scrubParcelData(props) as Record<string, unknown>
    );

    assert.deepStrictEqual(queriedOptions, {
      layers: ['wcgp-cadastre-parcels', 'coct-zoning-overlay'],
    });
    assert.strictEqual(features.length, 2);
    assert.strictEqual(features[0].SUBURB, 'Sea Point');
    assert.strictEqual(features[1].SUBURB, 'Claremont');

    for (const feature of features) {
      for (const key of SCRUB_KEYS) {
        assert.strictEqual(key in feature, false, `Unexpected PII key ${key} in feature`);
      }
    }
  });

  it('getScopedVisibleParcelFeatures returns empty array when style has only basemap layers', () => {
    let queryCalled = false;
    const basemapOnlyMap: MapQueryableLike = {
      getStyle: () => ({
        layers: [
          { id: 'background', type: 'background' },
          { id: 'open-mapgl-roads', type: 'line' },
          { id: 'water-polygons', type: 'fill' },
        ],
      }),
      queryRenderedFeatures: () => {
        queryCalled = true;
        return [{ id: 1, properties: { name: 'Main Road', class: 'primary', type: 'road' } }];
      },
    };

    const features = getScopedVisibleParcelFeatures(basemapOnlyMap);
    assert.deepStrictEqual(features, []);
    assert.strictEqual(queryCalled, false);
  });

  it('computeViewportAggregates calculates parcel count, valuation min/median/max, top zoning, and top suburbs', () => {
    const oddAggregates = computeViewportAggregates([
      { ERF_NO: '1', SUBURB: 'Sea Point', ZONING_CODE: 'GR4', VALUATION: 4_000_000 },
      { ERF_NO: '2', SUBURB: 'Sea Point', ZONING_CODE: 'GR4', VALUATION: 2_000_000 },
      { ERF_NO: '3', SUBURB: 'Green Point', ZONING_CODE: 'MU2', VALUATION: 9_000_000 },
      { ERF_NO: '4', SUBURB: 'Green Point', ZONING_CODE: 'SR1', VALUATION: 0 }, // unvalued parcel
    ]);

    assert.strictEqual(oddAggregates.visibleParcelCount, 4);
    assert.strictEqual(oddAggregates.hasRenderedParcels, true);
    assert.deepStrictEqual(oddAggregates.valuation, {
      count: 3,
      min: 2_000_000,
      median: 4_000_000,
      max: 9_000_000,
    });
    assert.deepStrictEqual(oddAggregates.topZoning, [
      { label: 'GR4', count: 2 },
      { label: 'MU2', count: 1 },
      { label: 'SR1', count: 1 },
    ]);
    assert.deepStrictEqual(oddAggregates.topSuburbs, [
      { label: 'Green Point', count: 2 },
      { label: 'Sea Point', count: 2 },
    ]);

    // Even valuation count median test
    const evenAggregates = computeViewportAggregates([
      { ERF_NO: '10', VALUATION: 1_000_000 },
      { ERF_NO: '11', VALUATION: 3_000_000 },
      { ERF_NO: '12', VALUATION: 5_000_000 },
      { ERF_NO: '13', VALUATION: 7_000_000 },
    ]);
    assert.deepStrictEqual(evenAggregates.valuation, {
      count: 4,
      min: 1_000_000,
      median: 4_000_000,
      max: 7_000_000,
    });
  });

  it('buildViewportStatsSnapshot produces computed stats without placeholder string', () => {
    const snapshot = buildViewportStatsSnapshot({
      map: {
        getCenter: () => ({ lng: 18.42, lat: -33.92 }),
        getZoom: () => 15.2,
        getBounds: () => ({ toArray: () => [[18.4, -33.94], [18.44, -33.9]] }),
        getStyle: () => ({ layers: [{ id: 'cadastre-parcels', type: 'fill' }] }),
        queryRenderedFeatures: () => [
          {
            id: 'p1',
            properties: {
              ERF_NO: '101',
              SUBURB: 'Woodstock',
              ZONING_CODE: 'MU2',
              VALUATION: 2_500_000,
              owner: 'Secret Owner',
            },
          },
        ],
      },
      activeLayers: ['cadastre-parcels', 'zoning-overlay'],
    });

    assert.strictEqual(snapshot.visibleParcelCount, 1);
    assert.deepStrictEqual(snapshot.valuation, {
      count: 1,
      min: 2_500_000,
      median: 2_500_000,
      max: 2_500_000,
    });
    assert.deepStrictEqual(snapshot.topZoning, [{ label: 'MU2', count: 1 }]);
    assert.deepStrictEqual(snapshot.topSuburbs, [{ label: 'Woodstock', count: 1 }]);
    assert.strictEqual(snapshot.message, snapshot.summary);
    assert.ok(!snapshot.message.includes('Aggregated stats for current visible bounds'));
    assert.ok(snapshot.summary.includes('1 visible parcel'));
  });

  it('buildBoundedChatPrompt strips PII and stays within the 8000-character limit', () => {
    const hugeFeatures = Array.from({ length: 50 }, (_, idx) => ({
      ERF_NO: String(1000 + idx),
      SUBURB: 'Sea Point',
      ZONING_CODE: 'GR4',
      VALUATION: 3_000_000 + idx * 50_000,
      owner: `Owner Name ${idx}`,
      owner_email: `owner${idx}@example.com`,
      idNumber: `800101500908${idx % 10}`,
      bondAmount: 1_500_000,
      description: 'X'.repeat(240),
    }));

    const prompt = buildBoundedChatPrompt('Summarize valuations and zoning here', {
      visibleParcelCount: 50,
      valuation: { count: 50, min: 3_000_000, median: 4_225_000, max: 5_450_000 },
      topZoning: [{ label: 'GR4', count: 50 }],
      topSuburbs: [{ label: 'Sea Point', count: 50 }],
      features: hugeFeatures,
      chatHistory: 'user: hello\nai: '.repeat(100),
    });

    assert.ok(prompt.length <= 8000, `Prompt exceeded 8000 chars: ${prompt.length}`);
    assert.ok(!prompt.includes('Owner Name'));
    assert.ok(!prompt.includes('owner0@example.com'));
    assert.ok(!prompt.includes('idNumber'));
    assert.ok(!prompt.includes('bondAmount'));
    assert.ok(prompt.includes('Summarize valuations and zoning here'));
  });
});

describe('geminiService.streamLocalMarketChat grounded responses', () => {
  const populatedStats = {
    zoom: 15.5,
    activeLayers: ['cadastre-parcels', 'planning-floodlines-100yr', 'heritage-overlay-layer'],
    visibleParcelCount: 3,
    valuation: { count: 3, min: 1_450_000, median: 3_200_000, max: 6_100_000 },
    topZoning: [
      { label: 'SR1', count: 2 },
      { label: 'GB5', count: 1 },
    ],
    topSuburbs: [
      { label: 'Claremont', count: 2 },
      { label: 'Cape Town CBD', count: 1 },
    ],
    hasRenderedParcels: true,
  };

  it('reports actual valuation aggregates for price queries', async () => {
    const reply = await collectStream(
      geminiService.streamLocalMarketChat('What are the property prices here?', populatedStats)
    );
    assert.ok(reply.includes('Local Market Analysis'));
    assert.ok(reply.includes('3'));
    assert.ok(reply.includes('R1,450,000'));
    assert.ok(reply.includes('R3,200,000'));
    assert.ok(reply.includes('R6,100,000'));
    assert.ok(reply.includes('Claremont (2)'));
  });

  it('reports actual zoning breakdown for zoning queries', async () => {
    const reply = await collectStream(
      geminiService.streamLocalMarketChat('What is the zoning mix?', populatedStats)
    );
    assert.ok(reply.includes('Zoning Overview'));
    assert.ok(reply.includes('SR1 (2)'));
    assert.ok(reply.includes('GB5 (1)'));
    assert.ok(reply.includes('Claremont (2)'));
  });

  it('reports actual risk layers and viewport scope for risk queries', async () => {
    const reply = await collectStream(
      geminiService.streamLocalMarketChat('Are there flood or hazard risks?', populatedStats)
    );
    assert.ok(reply.includes('Risk Assessment'));
    assert.ok(reply.includes('planning-floodlines-100yr'));
    assert.ok(reply.includes('heritage-overlay-layer'));
    assert.ok(reply.includes('Claremont (2)'));
  });

  it('reports full computed overview for general queries', async () => {
    const reply = await collectStream(
      geminiService.streamLocalMarketChat('Give me an overview of this area', populatedStats)
    );
    assert.ok(reply.includes('Spatial Overview'));
    assert.ok(reply.includes('3'));
    assert.ok(reply.includes('R3,200,000'));
    assert.ok(reply.includes('SR1 (2)'));
    assert.ok(reply.includes('Claremont (2)'));
  });

  it('explains clearly when no parcels are rendered (zoomed out)', async () => {
    const emptyStats = {
      zoom: 9.5,
      activeLayers: ['cadastre-parcels'],
      visibleParcelCount: 0,
      valuation: null,
      topZoning: [],
      topSuburbs: [],
      hasRenderedParcels: false,
    };

    const reply = await collectStream(
      geminiService.streamLocalMarketChat('What are the prices here?', emptyStats)
    );
    assert.ok(reply.includes('Local Market Analysis'));
    assert.ok(reply.includes('No parcel or zoning features are currently rendered'));
    assert.ok(reply.includes('9.5'));
  });
});
