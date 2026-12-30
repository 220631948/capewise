/**
 * ============================================================
 * FILE: src/utils/__tests__/marketChatViewport.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying scoped parcel/zoning feature extraction, basemap
 *   exclusion, parcel deduplication, POPIA PII scrubbing, typed viewport
 *   aggregation, 8000-char prompt bounding, and citation token parsing.
 *
 * RESPONSIBILITIES:
 *   - Verify extractScopedParcelFeatures uses parcel-zoning layers, strips
 *     basemap roads/water/POIs, deduplicates by parcel/erf ID, and scrubs PII.
 *   - Verify computeViewportAggregates computes parcelCount, valuation
 *     min/median/max, topZoningCategories, and topSuburbs.
 *   - Verify buildBoundedMarketChatPrompt stays <= 8000 chars and omits PII.
 *   - Verify parseMarketChatCitations parses valid parcel/suburb tokens and
 *     degrades malformed/unrecognized tokens to plain readable text.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite under src/utils/__tests__/ executed by node:test.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/utils/marketChatViewport
 *   - @/utils/marketChatCitations
 *   - @/services/geminiService
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation covering Market Chat viewport grounding.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  POPIA_SCRUB_KEYS,
  buildBoundedMarketChatPrompt,
  computeViewportAggregates,
  extractScopedParcelFeatures,
} from '@/utils/marketChatViewport';
import {
  formatParcelCitation,
  formatSuburbCitation,
  parseMarketChatCitations,
} from '@/utils/marketChatCitations';
import { geminiService } from '@/services/geminiService';
import { SCRUB_KEYS } from '@/server/middleware/llmPayloadScrubber';

describe('marketChatViewport scoped extraction and aggregation', () => {
  it('queries only parcel/zoning layers, excludes basemap features, deduplicates parcels, and scrubs PII', () => {
    let capturedOptions: { layers?: string[] } | undefined;

    const mockMap = {
      getStyle: () => ({
        layers: [
          { id: 'background', type: 'background' },
          { id: 'road-primary', type: 'line' },
          { id: 'water-ocean', type: 'fill' },
          { id: 'poi-label', type: 'symbol' },
          { id: 'layer-parcels-fill', type: 'fill' },
          { id: 'zoning-overlay-fill', type: 'fill' },
        ],
      }),
      queryRenderedFeatures: (options?: { layers?: string[] }) => {
        capturedOptions = options as { layers?: string[] };
        return [
          {
            id: 'f-1',
            layer: { id: 'layer-parcels-fill' },
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [18.38, -33.92],
                  [18.39, -33.92],
                  [18.39, -33.91],
                  [18.38, -33.91],
                  [18.38, -33.92],
                ],
              ],
            },
            properties: {
              PRTY_NMBR: '1001',
              OFC_SBRB_NAME: 'Sea Point',
              ZONING: 'GR4',
              VALUATION: 4500000,
              owner: 'Jane Doe',
              ownerName: 'Jane Doe',
              ownerType: 'Private',
              ownershipCategory: 'Individual',
              idNumber: '8001015009087',
              owner_email: 'jane@example.com',
              titleDeedNumber: 'T12345/2020',
            },
          },
          // Duplicate tile-split feature for same parcel
          {
            id: 'f-1-dup',
            layer: { id: 'layer-parcels-fill' },
            geometry: { type: 'Point', coordinates: [18.385, -33.915] },
            properties: {
              PRTY_NMBR: '1001',
              OFC_SBRB_NAME: 'Sea Point',
              ZONING: 'GR4',
              VALUATION: 4500000,
              owner: 'Jane Doe',
            },
          },
          {
            id: 'f-2',
            layer: { id: 'zoning-overlay-fill' },
            geometry: { type: 'Point', coordinates: [18.42, -33.93] },
            properties: {
              PRTY_NMBR: '2002',
              OFC_SBRB_NAME: 'Green Point',
              ZONING: 'MU2',
              VALUATION: 8200000,
              OWNER_NAME: 'Holdings Pty Ltd',
            },
          },
          // Basemap noise that must be excluded even if returned
          {
            id: 'road-1',
            layer: { id: 'road-primary' },
            properties: { class: 'primary', name: 'Main Road', ref: 'M61' },
          },
          {
            id: 'water-1',
            layer: { id: 'water-ocean' },
            properties: { class: 'water', name: 'Atlantic Ocean' },
          },
          {
            id: 'poi-1',
            layer: { id: 'poi-label' },
            properties: { class: 'poi', name: 'Coffee Shop', maki: 'cafe' },
          },
        ];
      },
    };

    const result = extractScopedParcelFeatures(mockMap, (p) => geminiService.scrubParcelData(p));

    assert.deepEqual(
      capturedOptions?.layers?.sort(),
      ['layer-parcels-fill', 'zoning-overlay-fill'],
      'Expected queryScopedRenderedFeatures to scope strictly to parcel/zoning layers'
    );
    assert.equal(result.features.length, 2, 'Expected deduplicated parcel features only');

    for (const feat of result.features) {
      assert.equal('owner' in feat, false);
      assert.equal('ownerName' in feat, false);
      assert.equal('ownerType' in feat, false);
      assert.equal('ownershipCategory' in feat, false);
      assert.equal('idNumber' in feat, false);
      assert.equal('owner_email' in feat, false);
      assert.equal('titleDeedNumber' in feat, false);
      assert.equal('OWNER_NAME' in feat, false);
    }

    assert.ok(result.parcelTargets.has('1001'));
    assert.ok(result.parcelTargets.has('2002'));
    assert.ok(result.suburbCentroids.has('sea point'));
    assert.ok(result.suburbCentroids.has('green point'));
  });

  it('returns empty features when style has only basemap layers and no parcel-zoning layers', () => {
    let queryCalled = false;
    const mockMap = {
      getStyle: () => ({
        layers: [
          { id: 'background', type: 'background' },
          { id: 'road-primary', type: 'line' },
          { id: 'water-ocean', type: 'fill' },
        ],
      }),
      queryRenderedFeatures: () => {
        queryCalled = true;
        return [{ layer: { id: 'road-primary' }, properties: { class: 'road', name: 'N1' } }];
      },
    };

    const result = extractScopedParcelFeatures(mockMap, (p) => geminiService.scrubParcelData(p));
    assert.equal(result.features.length, 0);
    assert.equal(queryCalled, false);
  });

  it('computes parcel count, valuation min/median/max, top zoning, and top suburbs', () => {
    const features = [
      { PRTY_NMBR: '101', OFC_SBRB_NAME: 'Claremont', ZONING: 'SR1', VALUATION: 2000000 },
      { PRTY_NMBR: '102', OFC_SBRB_NAME: 'Claremont', ZONING: 'SR1', VALUATION: 4000000 },
      { PRTY_NMBR: '103', OFC_SBRB_NAME: 'Rondebosch', ZONING: 'GR2', VALUATION: 6000000 },
      { PRTY_NMBR: '104', OFC_SBRB_NAME: 'Claremont', ZONING: 'MU1', VALUATION: 10000000 },
    ];

    const stats = computeViewportAggregates(features, {
      center: [18.465, -33.98],
      zoom: 15.2,
      visibleBounds: [
        [18.45, -33.99],
        [18.48, -33.97],
      ],
      activeLayers: ['cadastre', 'zoning'],
    });

    assert.equal(stats.parcelCount, 4);
    assert.equal(stats.valuationSummary.count, 4);
    assert.equal(stats.valuationSummary.minZar, 2000000);
    assert.equal(stats.valuationSummary.medianZar, 5000000);
    assert.equal(stats.valuationSummary.maxZar, 10000000);
    assert.deepEqual(stats.topZoningCategories[0], { name: 'SR1', count: 2 });
    assert.deepEqual(stats.topSuburbs[0], { name: 'Claremont', count: 3 });
    assert.equal('message' in stats, false, 'Must not emit literal placeholder message');
  });

  it('keeps serialized chat prompt strictly <= 8000 chars and strips PII', () => {
    const features = Array.from({ length: 60 }, (_, idx) => ({
      PRTY_NMBR: String(5000 + idx),
      OFC_SBRB_NAME: 'Sea Point',
      ZONING: 'GR4',
      VALUATION: 3000000 + idx * 100000,
      address: `${idx + 1} Beach Road, Sea Point, Cape Town, Western Cape, South Africa`,
      owner: `Secret Owner ${idx}`,
      idNumber: `90010100000${idx}`,
    }));

    const prompt = buildBoundedMarketChatPrompt(
      'Summarize valuations and zoning across all visible parcels in detail',
      {
        parcelCount: features.length,
        features,
        chatHistory: 'user: '.repeat(600),
      },
      (p) => geminiService.scrubParcelData(p),
      7800
    );

    assert.ok(prompt.length <= 8000, `Expected prompt <= 8000 chars, got ${prompt.length}`);
    assert.equal(prompt.includes('Secret Owner'), false, 'PII owner must never appear in prompt');
    assert.equal(prompt.includes('90010100000'), false, 'PII idNumber must never appear in prompt');
  });

  it('POPIA_SCRUB_KEYS and geminiService.scrubParcelData cover every server SCRUB_KEY recursively without mutating input', () => {
    const scrubSet = new Set<string>(POPIA_SCRUB_KEYS);
    const dirtyRecord: Record<string, unknown> = {
      ERF_NO: '1029',
      SUBURB: 'Sea Point',
      VALUATION: 4850000,
      nested: {
        owner: 'Nested Owner',
        owner_email: 'nested@example.com',
        marketValue: 5500000,
        purchasePrice: 4100000,
        safeNote: 'keep-me',
      },
    };

    for (const key of SCRUB_KEYS) {
      assert.ok(scrubSet.has(key), `POPIA_SCRUB_KEYS missing server SCRUB_KEY: ${key}`);
      dirtyRecord[key] = `sensitive-${key}`;
    }

    const scrubbed = geminiService.scrubParcelData(dirtyRecord);

    for (const key of SCRUB_KEYS) {
      assert.equal(key in scrubbed, false, `Expected ${key} to be scrubbed`);
    }
    assert.equal(scrubbed.ERF_NO, '1029');
    assert.equal(scrubbed.VALUATION, 4850000);
    assert.deepEqual(scrubbed.nested, { safeNote: 'keep-me' });
    assert.equal(dirtyRecord.owner, 'sensitive-owner');
  });
});

describe('marketChatCitations parser', () => {
  it('parses valid parcel and suburb citation tokens', () => {
    const text = `Check ${formatParcelCitation('12345', 'Erf 12345')} in ${formatSuburbCitation('Sea Point')}.`;
    const segments = parseMarketChatCitations(text);

    const citations = segments.filter((s) => s.type === 'citation');
    assert.equal(citations.length, 2);
    assert.deepEqual(citations[0].citation, {
      kind: 'parcel',
      target: '12345',
      label: 'Erf 12345',
      raw: '[[parcel:12345|Erf 12345]]',
    });
    assert.deepEqual(citations[1].citation, {
      kind: 'suburb',
      target: 'Sea Point',
      label: 'Sea Point',
      raw: '[[suburb:Sea Point]]',
    });
  });

  it('degrades malformed and unrecognized citation tokens to plain readable text', () => {
    const text = 'Bad tokens: [[unknown:123]] [[parcel:]] [[suburb:|empty]] [[parcel:999 unclosed';
    const segments = parseMarketChatCitations(text);
    assert.equal(
      segments.every((s) => s.type === 'text'),
      true,
      'Malformed/unrecognized tokens must degrade to plain text'
    );
    assert.equal(
      segments.map((s) => (s.type === 'text' ? s.value : '')).join(''),
      text
    );
  });
});
