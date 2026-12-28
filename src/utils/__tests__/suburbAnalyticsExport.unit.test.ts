/**
 * ============================================================
 * FILE: src/utils/__tests__/suburbAnalyticsExport.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying CSV, JSON, GeoJSON, and BigQuery CSV exports
 *   preserve City of Cape Town Open Data Portal attribution and
 *   per-record provenanceBadge metadata.
 *
 * RESPONSIBILITIES:
 *   - Verify CSV output escapes quotes and includes provenanceBadge + termsUrl per row
 *   - Verify JSON output includes CoCT attribution metadata and per-suburb provenanceBadge
 *   - Verify GeoJSON output preserves FeatureCollection geometry, metadata, and provenanceBadge
 *   - Verify BigQuery CSV output clearly marks live vs sample_preview mode
 *
 * ARCHITECTURE ROLE:
 *   Export contract regression test executed by test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../suburbAnalyticsExport
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBigQueryResultsCsv,
  buildSuburbAnalyticsCsv,
  buildSuburbAnalyticsGeoJson,
  buildSuburbAnalyticsJson,
} from '../suburbAnalyticsExport';
import type {
  SuburbChoroplethResponse,
  SuburbListItem,
  SuburbSummaryResponse,
} from '@/types/suburb';

const SAMPLE_SUBURBS: SuburbListItem[] = [
  {
    suburb: 'Sea Point',
    medianValueZar: 3400000,
    zarPerSqm: 28500,
    propertyCount: 1800,
    valueChangePct: 13.3,
    provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
  },
  {
    suburb: 'Athlone',
    medianValueZar: 950000,
    zarPerSqm: 4100,
    propertyCount: 4200,
    valueChangePct: 5.6,
    provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
  },
];

const SAMPLE_SUMMARY: SuburbSummaryResponse = {
  kpis: {
    totalSuburbs: 2,
    valuedSuburbs: 2,
    totalResidentialProperties: 6000,
    metroMedianValueZar: 2175000,
    metroMeanValueZar: 2175000,
    metroMedianZarPerSqm: 16300,
    metroMedianValueChangePct: 9.5,
    p25ValueZar: 1562500,
    p50ValueZar: 2175000,
    p75ValueZar: 2787500,
    p90ValueZar: 3155000,
  },
  valuationBands: [
    { label: '< R1M', minZar: null, maxZar: 1000000, suburbCount: 1, propertyCount: 4200, sharePct: 50 },
    { label: 'R2.5M – R5M', minZar: 2500000, maxZar: 5000000, suburbCount: 1, propertyCount: 1800, sharePct: 50 },
  ],
  topByMedianValue: SAMPLE_SUBURBS,
  topMovers: SAMPLE_SUBURBS,
  bottomMovers: [SAMPLE_SUBURBS[1]],
  topByZarPerSqm: SAMPLE_SUBURBS,
  provenance: {
    badge: 'CCT Open Data Portal — municipal valuation roll GV2025',
    source: 'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)',
    termsUrl: 'https://www.capetown.gov.za/General/Terms-of-use-open-data',
    commercialClearanceApproved: false,
  },
  lastUpdated: '2026-12-27T00:00:00.000Z',
};

const SAMPLE_CHOROPLETH: SuburbChoroplethResponse = {
  type: 'FeatureCollection',
  metric: 'medianValueZar',
  matched: 1,
  unmatched: 0,
  source: 'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)',
  lastUpdated: '2026-12-27T00:00:00.000Z',
  features: [
    {
      type: 'Feature',
      properties: {
        suburb: 'Sea Point',
        metric: 'medianValueZar',
        value: 3400000,
        medianValueZar: 3400000,
        zarPerSqm: 28500,
        propertyCount: 1800,
        valueChangePct: 13.3,
        provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
      },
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
    },
  ],
};

describe('suburbAnalyticsExport', () => {
  it('buildSuburbAnalyticsCsv embeds CoCT attribution and provenanceBadge on every row', () => {
    const csv = buildSuburbAnalyticsCsv(SAMPLE_SUBURBS);
    const lines = csv.split('\n');
    assert.equal(lines.length, 3);
    assert.match(lines[0], /"suburb","medianValueZar","zarPerSqm","propertyCount","valueChangePct","provenanceBadge","sourceAttribution","termsUrl"/);
    assert.match(lines[1], /"Sea Point","3400000","28500","1800","13\.3","CCT Open Data Portal — municipal valuation roll GV2025"/);
    assert.match(lines[2], /"Athlone"/);
    assert.match(lines[2], /Terms-of-use-open-data/);
  });

  it('buildSuburbAnalyticsJson embeds attribution metadata and per-row provenanceBadge', () => {
    const parsed = JSON.parse(buildSuburbAnalyticsJson(SAMPLE_SUBURBS, SAMPLE_SUMMARY));
    assert.equal(parsed.suburbCount, 2);
    assert.equal(parsed.attribution.commercialClearanceApproved, false);
    assert.match(parsed.attribution.source, /City of Cape Town Open Data Portal/);
    assert.equal(parsed.suburbs[0].provenanceBadge, 'CCT Open Data Portal — municipal valuation roll GV2025');
  });

  it('buildSuburbAnalyticsGeoJson preserves geometry, metadata, and provenanceBadge', () => {
    const parsed = JSON.parse(buildSuburbAnalyticsGeoJson(SAMPLE_CHOROPLETH));
    assert.equal(parsed.type, 'FeatureCollection');
    assert.equal(parsed.metadata.commercialClearanceApproved, false);
    assert.equal(parsed.features.length, 1);
    assert.equal(
      parsed.features[0].properties.provenanceBadge,
      'CCT Open Data Portal — municipal valuation roll GV2025',
    );
    assert.match(parsed.features[0].properties.sourceAttribution, /City of Cape Town Open Data Portal/);
  });

  it('buildBigQueryResultsCsv tags sample preview vs live BigQuery rows explicitly', () => {
    const sampleCsv = buildBigQueryResultsCsv(
      [{ osm_id: '101', name: 'Groote Schuur Hospital' }],
      'cape_town_pois',
      true,
    );
    assert.match(sampleCsv, /"cape_town_pois","sample_preview","101","Groote Schuur Hospital"/);

    const liveCsv = buildBigQueryResultsCsv(
      [{ osm_id: '102', name: 'Cape Town Station' }],
      'main_roads_transit',
      false,
    );
    assert.match(liveCsv, /"main_roads_transit","live_bigquery","102","Cape Town Station"/);
  });
});
