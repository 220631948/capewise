/**
 * ============================================================
 * FILE: src/services/__tests__/spatialProvenanceContracts.test.ts
 * PURPOSE:
 *   Fail-closed provenance contract tests for PropertySpatialContextService,
 *   Express /api/context/property-dossier headers, MCP dossier defaults,
 *   PropertySpatialContextCard, and TimeSeriesSliderHUD GV2025 rate & labels.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  PropertySpatialContextService,
  computeAggregateVerificationTier,
  formatProvenanceHeaderValue,
} from '../PropertySpatialContextService.ts';
import {
  GV2025_RESIDENTIAL_RATE_PCT,
  GV2025_EFFECTIVE_DATE,
  YEARLY_BENCHMARKS,
  summarizeLiveSuburbRoll,
} from '../../components/map/TimeSeriesSliderHUD.tsx';

const REPO_ROOT = path.resolve(process.cwd());

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function withStubbedGlobalFetch<T>(fn: () => Promise<T>): Promise<T> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error('offline-test-stub');
  }) as typeof fetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

describe('PropertySpatialContextService fail-closed provenance contracts', () => {
  it('returns null statutory valuation/rates when marketValuationZar is omitted and attaches SUBURB_BENCHMARK without substituting it', async () => {
    const service = PropertySpatialContextService.getInstance();
    service.clearCaches();

    const requestedUrls: string[] = [];
    const mockCoctFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);

      if (url.includes('Valuations_Suburbs_for_2022_and_2025/FeatureServer')) {
        return jsonResponse({
          features: [
            {
              attributes: {
                OFFICIAL_SUBURB: 'OBSERVATORY',
                GV2022_VAL: 2150000,
                GV2025_VAL: 2680000,
                MED_LAND_EXTENT_m2: 245,
                MED_TOT_BLD_AREA_m2: 148,
                NUM_RES_PROP: 2410,
              },
            },
          ],
        });
      }

      if (url.includes('Wetlands/FeatureServer')) {
        return jsonResponse({ features: [] });
      }

      return jsonResponse({ features: [] });
    };

    const dossier = await withStubbedGlobalFetch(() =>
      service.assemblePropertyDossier(
        {
          erfNumber: '12345',
          coordinates: [18.472, -33.937],
          suburb: 'Observatory',
          zoningCode: 'SR1',
        },
        {
          fetchImpl: mockCoctFetch,
          floodlineServiceUrl: null,
          bypassCache: true,
        }
      )
    );

    // 1. Statutory parcel valuation & rates must fail closed to null (never R2,500,000 or suburb median)
    assert.strictEqual(dossier.statutoryPlanning.municipalValuationZar, null);
    assert.strictEqual(dossier.statutoryPlanning.estimatedMonthlyRatesZar, null);
    assert.strictEqual(dossier.statutoryPlanning.applicableRebateZar, null);
    assert.strictEqual(dossier.statutoryPlanning.statutoryRatesBand, null);

    // 2. Per-field provenance envelopes must mark parcel valuation & rates UNVERIFIED
    assert.strictEqual(dossier.statutoryPlanning.provenance.municipalValuation.verificationTier, 'UNVERIFIED');
    assert.strictEqual(dossier.statutoryPlanning.provenance.estimatedMonthlyRates.verificationTier, 'UNVERIFIED');
    assert.ok(dossier.statutoryPlanning.provenance.municipalValuation.datasetId.length > 0);
    assert.ok(dossier.statutoryPlanning.provenance.municipalValuation.retrievedAt.length > 0);

    // 3. Suburb benchmark is hydrated separately as SUBURB_BENCHMARK
    assert.ok(dossier.statutoryPlanning.suburbBenchmark, 'Suburb benchmark should hydrate from CoCT Open Data');
    assert.strictEqual(dossier.statutoryPlanning.suburbBenchmark.suburb, 'OBSERVATORY');
    assert.strictEqual(dossier.statutoryPlanning.suburbBenchmark.gv2022MedianZar, 2150000);
    assert.strictEqual(dossier.statutoryPlanning.suburbBenchmark.gv2025MedianZar, 2680000);
    assert.strictEqual(dossier.statutoryPlanning.suburbBenchmark.provenance.verificationTier, 'SUBURB_BENCHMARK');
    assert.strictEqual(dossier.statutoryPlanning.suburbBenchmark.provenance.datasetId, 'cct-valuations-2022-2025');

    // 4. Observatory floodline screening fails closed to UNVERIFIED when official 1:50/1:100yr floodlines are unpublished
    assert.strictEqual(dossier.environmentalContext.floodVulnerabilityIndex, 'UNVERIFIED');
    assert.strictEqual(dossier.environmentalContext.floodlineScreening.status, 'DATA_NOT_RELEASED');
    assert.strictEqual(dossier.environmentalContext.floodlineScreening.wetlandIntersects, false);
    assert.strictEqual(dossier.environmentalContext.floodlineScreening.officialFloodlineChecked, false);
    assert.strictEqual(dossier.environmentalContext.floodlineScreening.provenance.verificationTier, 'UNVERIFIED');

    // 5. Open-Meteo rainfall is reported separately
    assert.ok(dossier.environmentalContext.rainfallContext);
    assert.strictEqual(dossier.environmentalContext.rainfallContext.provenance.datasetId, 'open-meteo-precipitation');

    // 6. Both CoCT ArcGIS queries used EPSG:4326 spatial point intersection
    const valuationUrl = requestedUrls.find((u) => u.includes('Valuations_Suburbs_for_2022_and_2025'));
    const wetlandsUrl = requestedUrls.find((u) => u.includes('Wetlands/FeatureServer'));
    assert.ok(valuationUrl && valuationUrl.includes('outSR=4326') && valuationUrl.includes('inSR=4326'));
    assert.ok(wetlandsUrl && wetlandsUrl.includes('outSR=4326') && wetlandsUrl.includes('inSR=4326'));

    // 7. Provenance trail must never stamp CONFIRMED on unverified parcel valuation
    const parcelTrailItem = dossier.provenanceTrail.find((p) => p.layer.includes('Parcel Valuation'));
    assert.ok(parcelTrailItem);
    assert.notStrictEqual(parcelTrailItem.confidence, 'CONFIRMED');
    assert.strictEqual(parcelTrailItem.verificationTier, 'UNVERIFIED');

    // 8. Aggregate verification tier & header reflect lowest statutory tier
    assert.strictEqual(dossier.provenanceSummary.aggregateVerificationTier, 'UNVERIFIED');
    assert.strictEqual(dossier.provenanceSummary.headerValue, 'unverified');
  });

  it('fails closed cleanly when CoCT FeatureServers time out or fail, and never uses 6-suburb string matching', async () => {
    const service = PropertySpatialContextService.getInstance();
    service.clearCaches();

    const failingFetch: typeof fetch = async () => {
      throw new Error('ETIMEDOUT');
    };

    const dossier = await withStubbedGlobalFetch(() =>
      service.assemblePropertyDossier(
        {
          erfNumber: '82142',
          coordinates: [18.4985, -34.0582],
          suburb: 'Cafda Village, Retreat',
          zoningCode: 'SR1',
        },
        {
          fetchImpl: failingFetch,
          floodlineServiceUrl: null,
          bypassCache: true,
        }
      )
    );

    assert.strictEqual(dossier.statutoryPlanning.municipalValuationZar, null);
    assert.strictEqual(dossier.statutoryPlanning.suburbBenchmark, null);
    assert.strictEqual(dossier.statutoryPlanning.provenance.suburbBenchmark.verificationTier, 'UNVERIFIED');
    assert.strictEqual(dossier.environmentalContext.floodVulnerabilityIndex, 'UNVERIFIED');
    assert.strictEqual(dossier.environmentalContext.floodlineScreening.status, 'UPSTREAM_UNAVAILABLE');
    assert.strictEqual(dossier.environmentalContext.floodlineScreening.wetlandIntersects, null);
    assert.strictEqual(dossier.provenanceSummary.headerValue, 'unverified');
  });

  it('marks statutory fields STATUTORY_VERIFIED when verified parcel valuation and official floodline FeatureServer both respond', async () => {
    const service = PropertySpatialContextService.getInstance();
    service.clearCaches();

    const officialFloodlineBase = 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Official_Floodlines/FeatureServer';
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('Official_Floodlines/FeatureServer')) {
        return jsonResponse({ features: [{ attributes: { OBJECTID: 7, FLOOD_RETURN: '1:100' } }] });
      }
      if (url.includes('Wetlands/FeatureServer')) {
        return jsonResponse({
          features: [
            {
              attributes: {
                OBJECTID: 42,
                WETLAND_TYPE: 'Depression',
                ECOLOGICAL_CONDITION: 'Moderately Modified',
                CATCHMENT: 'Black River',
              },
            },
          ],
        });
      }
      return jsonResponse({ features: [] });
    };

    const dossier = await withStubbedGlobalFetch(() =>
      service.assemblePropertyDossier(
        {
          erfNumber: '9001',
          coordinates: [18.472, -33.937],
          suburb: 'Observatory',
          zoningCode: 'SR1',
          marketValuationZar: 3200000,
        },
        {
          fetchImpl: mockFetch,
          floodlineServiceUrl: officialFloodlineBase,
          bypassCache: true,
        }
      )
    );

    assert.strictEqual(dossier.statutoryPlanning.municipalValuationZar, 3200000);
    assert.ok(dossier.statutoryPlanning.estimatedMonthlyRatesZar !== null && dossier.statutoryPlanning.estimatedMonthlyRatesZar > 0);
    assert.strictEqual(dossier.statutoryPlanning.provenance.municipalValuation.verificationTier, 'STATUTORY_VERIFIED');
    assert.strictEqual(dossier.statutoryPlanning.provenance.estimatedMonthlyRates.verificationTier, 'STATUTORY_VERIFIED');
    assert.strictEqual(dossier.environmentalContext.floodVulnerabilityIndex, 'HIGH');
    assert.strictEqual(dossier.environmentalContext.floodlineScreening.status, 'INTERSECTS_OFFICIAL_FLOODLINE');
    assert.strictEqual(dossier.environmentalContext.floodlineScreening.wetlandIntersects, true);
    assert.strictEqual(dossier.environmentalContext.floodlineScreening.provenance.verificationTier, 'STATUTORY_VERIFIED');
    assert.strictEqual(dossier.provenanceSummary.aggregateVerificationTier, 'STATUTORY_VERIFIED');
    assert.strictEqual(dossier.provenanceSummary.headerValue, 'statutory-verified');
  });

  it('rejects Null-Island [0, 0] and out-of-bounds EPSG:4326 coordinates', async () => {
    const service = PropertySpatialContextService.getInstance();
    await assert.rejects(
      () => service.assemblePropertyDossier({ erfNumber: '1', coordinates: [0, 0] }),
      /SpatialThresholdFailure/
    );
    await assert.rejects(
      () => service.assemblePropertyDossier({ erfNumber: '1', coordinates: [200, -33.9] }),
      /SpatialBoundaryFailure/
    );
  });

  it('computes aggregate verification tier conservatively across statutory fields', () => {
    assert.strictEqual(
      computeAggregateVerificationTier(['STATUTORY_VERIFIED', 'STATUTORY_VERIFIED']),
      'STATUTORY_VERIFIED'
    );
    assert.strictEqual(
      computeAggregateVerificationTier(['STATUTORY_VERIFIED', 'SUBURB_BENCHMARK']),
      'SUBURB_BENCHMARK'
    );
    assert.strictEqual(
      computeAggregateVerificationTier(['STATUTORY_VERIFIED', 'UNVERIFIED']),
      'UNVERIFIED'
    );
    assert.strictEqual(formatProvenanceHeaderValue('UNVERIFIED'), 'unverified');
    assert.strictEqual(formatProvenanceHeaderValue('STATUTORY_VERIFIED'), 'statutory-verified');
  });
});

describe('HTTP provenance header, MCP defaults, and UI provenance contracts', () => {
  it('server.ts propagates dynamic x-capewise-provenance header instead of verified-multi-provider', () => {
    const serverSrc = fs.readFileSync(path.join(REPO_ROOT, 'server.ts'), 'utf8');
    assert.ok(
      !serverSrc.includes("'x-capewise-provenance', 'verified-multi-provider'"),
      'server.ts must never hardcode x-capewise-provenance: verified-multi-provider'
    );
    assert.ok(
      serverSrc.includes("res.setHeader('x-capewise-provenance', dossier.provenanceSummary.headerValue)"),
      'server.ts must emit dynamic x-capewise-provenance from dossier.provenanceSummary.headerValue'
    );
  });

  it('PropertySpatialContextService.ts has no R2,500,000 default or 6-suburb flood string list', () => {
    const svcSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/services/PropertySpatialContextService.ts'),
      'utf8'
    );
    assert.ok(!svcSrc.includes('2500000'), 'Must not reintroduce 2500000 default valuation');
    assert.ok(!svcSrc.includes("subLower.includes('cafda')"), 'Must not reintroduce 6-suburb flood string check');
    assert.ok(!svcSrc.includes("subLower.includes('philippi')"), 'Must not reintroduce 6-suburb flood string check');
  });

  it('capewiseMcpServer.ts removes hardcoded 1029 / Cafda Village / 1450000 fallbacks in get_property_dossier', () => {
    const mcpSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/mcp/capewiseMcpServer.ts'), 'utf8');
    assert.ok(!mcpSrc.includes("|| '1029'"), 'MCP server must not default erfNumber to 1029');
    assert.ok(
      !mcpSrc.includes("|| 'Cafda Village, Retreat'"),
      'MCP server must not default suburb to Cafda Village, Retreat'
    );
    assert.ok(!mcpSrc.includes('|| 1450000'), 'MCP server must not default valuation to 1450000');
  });

  it('PropertySpatialContextCard.tsx removes R2.5M fallback, LOW flood default, and hardcoded Verified badge', () => {
    const cardSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/map/PropertySpatialContextCard.tsx'),
      'utf8'
    );
    assert.ok(!cardSrc.includes('|| 2500000'), 'PropertySpatialContextCard must not default valuation to 2500000');
    assert.ok(!cardSrc.includes("|| 'LOW'"), 'PropertySpatialContextCard must not default flood index to LOW');
    assert.ok(
      !cardSrc.includes("{isLoading ? 'Refreshing…' : 'Verified'}"),
      'PropertySpatialContextCard must not hardcode Verified badge'
    );
  });

  it('TimeSeriesSliderHUD.tsx enforces 0.6996% GV2025 rate effective 1 July 2026, Indicative Model Series labels, and live /api/suburbs summarization', () => {
    assert.strictEqual(GV2025_RESIDENTIAL_RATE_PCT, '0.6996%');
    assert.strictEqual(GV2025_EFFECTIVE_DATE, '1 July 2026');
    assert.strictEqual(YEARLY_BENCHMARKS[2025].gvTariff, '0.6996%');
    assert.strictEqual(YEARLY_BENCHMARKS[2026].gvTariff, '0.6996%');

    const hudSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/map/TimeSeriesSliderHUD.tsx'),
      'utf8'
    );
    assert.ok(!hudSrc.includes("'0.65%'"), 'Must not reintroduce outdated 0.65% GV2025 tariff');
    assert.ok(!hudSrc.includes('CoCT Avg Sales Index'), 'Must not label synthetic series as CoCT Avg Sales Index');
    assert.ok(!hudSrc.includes('Registered Deeds'), 'Must not label synthetic volume as Registered Deeds');
    assert.ok(!hudSrc.includes('>CoCT Deeds & GIS<') && !hudSrc.includes('\n                      CoCT Deeds & GIS\n'), 'Must not badge synthetic series as CoCT Deeds & GIS');
    assert.ok(hudSrc.includes('Indicative Model Series'), 'Must badge synthetic series as Indicative Model Series');
    assert.ok(hudSrc.includes('/api/suburbs'), 'Must hydrate live GV2022/GV2025 suburb aggregates from /api/suburbs');

    const summary = summarizeLiveSuburbRoll([
      {
        suburb: 'OBSERVATORY',
        medianValueZar: 2680000,
        zarPerSqm: 10939,
        propertyCount: 2410,
        valueChangePct: 24.7,
        provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
      },
      {
        suburb: 'CLAREMONT',
        medianValueZar: 4400000,
        zarPerSqm: 8800,
        propertyCount: 4120,
        valueChangePct: 18.9,
        provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
      },
    ]);

    assert.ok(summary);
    assert.strictEqual(summary.suburbCount, 2);
    assert.strictEqual(summary.totalResidentialProperties, 6530);
    assert.strictEqual(summary.medianGv2025Zar, 3540000);
    assert.ok(summary.estimatedMedianGv2022Zar !== null && summary.estimatedMedianGv2022Zar > 2000000);
    assert.strictEqual(summary.avgValueChangePct, 21.8);
  });
});
