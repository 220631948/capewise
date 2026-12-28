/**
 * ============================================================
 * FILE: src/server/services/__tests__/batchPortfolioScreening.test.ts
 * PURPOSE:
 *   Comprehensive unit tests for batch CSV rates shock enrichment,
 *   bounded-concurrency fail-closed peril evaluation, and caller-supplied
 *   portfolio valuation anomaly scanning.
 *
 * RESPONSIBILITIES:
 *   - Verify live CoCT valuation roll resolution and optional user-mapped
 *     gv2022Valuation / gv2025Valuation columns without ever fabricating
 *     missing valuations (UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED).
 *   - Verify dual-model municipal rates shock matches calculateDualModelMunicipalRates()
 *     and coctFY2025().
 *   - Verify batch peril evaluator handles verified flood/coastal/wildfire
 *     scoring, fails closed to Unknown / unavailable on missing attributes
 *     or simulated NASA FIRMS timeout / HTTP 500, rejects Null Island [0,0],
 *     and enforces bounded concurrency.
 *   - Verify portfolio anomaly scan handles 25-parcel batches, dynamic median
 *     growth, 5-year savings via coctFY2025(), unvalued exclusion, Null Island
 *     rejection, and 500-parcel cap enforcement.
 *
 * ARCHITECTURE ROLE:
 *   Server-side regression suite for batch institutional portfolio screening.
 *
 * KEY ELEMENTS:
 *   - extractParcelAttributes, enrichCsvBatch
 *   - evaluateParcelPerils, evaluateBatchPerils
 *   - scanPortfolioValuationAnomalies
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../csvEnrichmentService.ts
 *   - ../batchPerilEvaluator.ts
 *   - ../portfolioAnomalyScanService.ts
 *   - ../../../utils/municipalRatesCalculator.ts
 *   - ../../../services/SpatialComputationService.ts
 *
 * DATA FLOW:
 *   Input: synthetic Cape Town parcel fixtures and stubbed ArcGIS/FIRMS deps
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for batch CSV rates shock & peril bordereau workflow.
 *
 * AI AGENT NOTES:
 *   - All tests are strictly network-free and deterministic.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CSV_PARCEL_OUT_FIELDS,
  extractParcelAttributes,
  enrichCsvBatch,
} from '../csvEnrichmentService.ts';
import {
  evaluateParcelPerils,
  evaluateBatchPerils,
} from '../batchPerilEvaluator.ts';
import {
  MAX_ANOMALY_SCAN_PARCELS,
  scanPortfolioValuationAnomalies,
} from '../portfolioAnomalyScanService.ts';
import {
  calculateDualModelMunicipalRates,
  SAPOA_JUDICIAL_NOTICE,
} from '../../../utils/municipalRatesCalculator.ts';
import type { EnvironmentalRiskResult } from '../../../types/environmentalRisk.ts';
import type { PortfolioAnomalyParcelInput } from '../../../types/valuationAppeal.ts';

function makeWildfireOk(parcelSg26: string): EnvironmentalRiskResult {
  return {
    parcelSg26,
    wildfireRiskScore: 15,
    riskTier: 'LOW',
    nearestFireDistanceMeters: 12_500,
    activeFiresWithin10km: 0,
    historicalFiresWithin5km: 0,
    activeHotspots: [],
    wuiDistanceMeters: null,
    dataAvailability: 'available',
    provenance: {
      source: 'NASA FIRMS',
      evidenceTier: 'Tier 1',
      attribution: 'NASA FIRMS VIIRS (test)',
      queriedAt: '2026-12-28T00:00:00.000Z',
      queryWindowHours: 24,
      endpoint: 'https://firms.modaps.eosdis.nasa.gov/test',
    },
  };
}

function makeWildfireUnavailable(
  parcelSg26: string,
  reason: 'timeout' | 'upstream_error' | 'invalid_response',
): EnvironmentalRiskResult {
  return {
    parcelSg26,
    wildfireRiskScore: null,
    riskTier: 'UNAVAILABLE',
    nearestFireDistanceMeters: null,
    activeFiresWithin10km: null,
    historicalFiresWithin5km: null,
    activeHotspots: [],
    wuiDistanceMeters: null,
    dataAvailability: 'unavailable',
    unavailableReason: reason,
    provenance: {
      source: 'NASA FIRMS',
      evidenceTier: 'Tier 1',
      attribution: 'NASA FIRMS VIIRS (test)',
      queriedAt: '2026-12-28T00:00:00.000Z',
      queryWindowHours: 24,
      endpoint: 'https://firms.modaps.eosdis.nasa.gov/test',
    },
  };
}

test('CSV_PARCEL_OUT_FIELDS includes CoCT valuation roll fields (MARKET_VALUATION, VALUATION)', () => {
  const fields = CSV_PARCEL_OUT_FIELDS.split(',');
  assert.ok(fields.includes('MARKET_VALUATION'));
  assert.ok(fields.includes('VALUATION'));
});

test('extractParcelAttributes resolves live CoCT valuation, user-mapped GV2022/GV2025, and never fabricates missing valuations', () => {
  const liveFeature: GeoJSON.Feature = {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [18.411, -33.908] },
    properties: {
      ERF_NO: '2045',
      SUBURB: 'GREEN POINT',
      ADR_NO: '42',
      STR_NAME: 'SOMERSET RD',
      AREA: 720,
      MARKET_VALUATION: 6850000,
    },
  };

  const fromLive = extractParcelAttributes(liveFeature, null, null, null, null, {
    gv2022ValuationZar: 5000000,
    gv2025ValuationZar: 6200000,
  });
  assert.strictEqual(fromLive.valuationZar, 6850000, 'live CoCT valuation takes precedence');
  assert.strictEqual(fromLive.valuationSource, 'coct-valuation-roll');
  assert.strictEqual(fromLive.gv2022ValuationZar, 5000000);

  const userFeature: GeoJSON.Feature = {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [18.385, -33.918] },
    properties: { ERF_NO: '1029', SUBURB: 'SEA POINT', AREA: 500 },
  };
  const fromUserMapped = extractParcelAttributes(userFeature, null, null, null, null, {
    gv2022ValuationZar: 4000000,
    gv2025ValuationZar: 5500000,
  });
  assert.strictEqual(fromUserMapped.valuationZar, 5500000);
  assert.strictEqual(fromUserMapped.valuationSource, 'user-supplied-csv');
  assert.strictEqual(fromUserMapped.gv2022ValuationZar, 4000000);

  const unvaluedFeature: GeoJSON.Feature = {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [18.445, -33.927] },
    properties: { ERF_NO: '999', SUBURB: 'WOODSTOCK', AREA: 400 },
  };
  const unvalued = extractParcelAttributes(unvaluedFeature, null, null, null, null, {
    gv2022ValuationZar: null,
    gv2025ValuationZar: null,
  });
  assert.strictEqual(unvalued.valuationZar, null, 'must never fabricate valuation');
  assert.strictEqual(unvalued.valuationSource, 'unvalued');
});

test('enrichCsvBatch computes dual-model rates shock via calculateDualModelMunicipalRates and marks unvalued rows explicitly', async () => {
  const rows = [
    {
      erf_number: '2045',
      suburb: 'GREEN POINT',
      gv2022: '4500000',
      gv2025: '6200000',
      flood_hazard: 'false',
      coastal_distance_m: '2200',
      elevation_m: '28',
    },
    {
      erf_number: '3001',
      suburb: 'CLAREMONT',
      gv2022: '',
      gv2025: '',
    },
  ];

  const results = await enrichCsvBatch(
    rows,
    {
      erfNumber: 'erf_number',
      suburb: 'suburb',
      gv2022Valuation: 'gv2022',
      gv2025Valuation: 'gv2025',
    },
    {
      queryParcelsByErfSuburb: async (erfNumber): Promise<GeoJSON.Feature[]> => {
        if (erfNumber === '2045') {
          return [{
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [18.411, -33.908] },
            properties: {
              ERF_NO: '2045',
              SUBURB: 'GREEN POINT',
              AREA: 720,
              MARKET_VALUATION: 6200000,
            },
          }];
        }
        return [{
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [18.465, -33.980] },
          properties: {
            ERF_NO: '3001',
            SUBURB: 'CLAREMONT',
            AREA: 600,
          },
        }];
      },
      queryParcelsByPoint: async (lng, lat): Promise<GeoJSON.Feature[]> => {
        if (Math.abs(lng - 18.411) < 0.01) {
          return [{
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [lng, lat] },
            properties: {
              ERF_NO: '2045',
              SUBURB: 'GREEN POINT',
              AREA: 720,
              MARKET_VALUATION: 6200000,
            },
          }];
        }
        return [{
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [lng, lat] },
          properties: {
            ERF_NO: '3001',
            SUBURB: 'CLAREMONT',
            AREA: 600,
          },
        }];
      },
      queryZoningByPoint: async (): Promise<GeoJSON.Feature> => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [18.411, -33.908] },
        properties: { ZONE_CODE: 'GR4', ZONE_DESC: 'General Residential 4' },
      }),
      perilDeps: {
        queryWildfire: async (parcelId) => makeWildfireOk(parcelId),
      },
    },
  );

  assert.strictEqual(results.length, 2);

  // Row 1: valued parcel -> exact match with calculateDualModelMunicipalRates
  const r1 = results[0];
  assert.strictEqual(r1.status, 'matched');
  assert.strictEqual(r1.valuationZar, 6200000);
  assert.strictEqual(r1.gv2022ValuationZar, 4500000);
  assert.strictEqual(r1.valuationSource, 'coct-valuation-roll');
  assert.ok(r1.ratesShock);
  assert.strictEqual(r1.ratesShock.valuationStatus, 'VALUED');

  const expectedDual = calculateDualModelMunicipalRates({ valuationZar: 6200000, zoningCode: 'GR4' });
  assert.strictEqual(r1.ratesShock.promulgatedMonthlyRatesZar, Math.round(expectedDual.promulgatedModel.monthlyRatesZar!));
  assert.strictEqual(r1.ratesShock.interimUniformMonthlyRatesZar, Math.round(expectedDual.interimUniformModel.monthlyRatesZar!));
  assert.strictEqual(r1.ratesShock.judicialNotice, SAPOA_JUDICIAL_NOTICE);

  // Row 1 perils verified
  assert.ok(r1.perilExposure);
  assert.notStrictEqual(r1.perilExposure.floodTier, 'Unknown');
  assert.notStrictEqual(r1.perilExposure.coastalTier, 'Unknown');
  assert.strictEqual(r1.perilExposure.wildfireTier, 'LOW');
  assert.strictEqual(r1.perilExposure.overallPerilStatus, 'verified');
  assert.strictEqual(r1.perilExposure.isSafeTierEligible, true);

  // Row 2: unvalued parcel -> null valuation, UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED, fail-closed perils
  const r2 = results[1];
  assert.strictEqual(r2.status, 'matched');
  assert.strictEqual(r2.valuationZar, null);
  assert.strictEqual(r2.valuationSource, 'unvalued');
  assert.ok(r2.ratesShock);
  assert.strictEqual(r2.ratesShock.valuationStatus, 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED');
  assert.strictEqual(r2.ratesShock.promulgatedMonthlyRatesZar, null);
  assert.strictEqual(r2.ratesShock.interimUniformMonthlyRatesZar, null);
  assert.ok(r2.perilExposure);
  assert.strictEqual(r2.perilExposure.floodTier, 'Unknown');
  assert.strictEqual(r2.perilExposure.coastalTier, 'Unknown');
  assert.strictEqual(r2.perilExposure.isSafeTierEligible, false, 'unverified flood/coastal must exclude row from safe-tier totals');
});

test('evaluateParcelPerils fails closed on NASA FIRMS timeout, HTTP 500, missing attributes, and Null Island [0,0]', async () => {
  // 1. Null Island [0, 0] rejected for wildfire lookup
  const nullIsland = await evaluateParcelPerils({
    parcelId: 'null-island',
    lng: 0,
    lat: 0,
    floodHazardArea: null,
    distanceToCoastMeters: null,
    elevationM: null,
  });
  assert.strictEqual(nullIsland.overallPerilStatus, 'unverified');
  assert.strictEqual(nullIsland.isSafeTierEligible, false);
  assert.strictEqual(nullIsland.floodTier, 'Unknown');
  assert.strictEqual(nullIsland.coastalTier, 'Unknown');
  assert.strictEqual(nullIsland.wildfireTier, 'unavailable');
  assert.match(nullIsland.wildfireReason, /EPSG:4326|coordinates/i);

  // 2. Simulated NASA FIRMS TimeoutError -> unavailable, isSafeTierEligible = false
  const timeoutResult = await evaluateParcelPerils(
    {
      parcelId: 'firms-timeout',
      lng: 18.4241,
      lat: -33.9249,
      floodHazardArea: false,
      distanceToCoastMeters: 2000,
      elevationM: 35,
    },
    {
      queryWildfire: async () => {
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'TimeoutError';
        throw err;
      },
    },
  );
  assert.notStrictEqual(timeoutResult.floodTier, 'Unknown');
  assert.notStrictEqual(timeoutResult.coastalTier, 'Unknown');
  assert.strictEqual(timeoutResult.wildfireTier, 'unavailable');
  assert.match(timeoutResult.wildfireReason, /timed out|timeout|unavailable/i);
  assert.strictEqual(timeoutResult.isSafeTierEligible, false, 'unavailable wildfire must fail closed and exclude from safe tier');

  // 3. Simulated NASA FIRMS HTTP 500 error -> unavailable
  const http500Result = await evaluateParcelPerils(
    {
      parcelId: 'firms-500',
      lng: 18.4241,
      lat: -33.9249,
      floodHazardArea: false,
      distanceToCoastMeters: 2000,
      elevationM: 35,
    },
    {
      queryWildfire: async (parcelId) => makeWildfireUnavailable(parcelId, 'upstream_error'),
    },
  );
  assert.strictEqual(http500Result.wildfireTier, 'unavailable');
  assert.strictEqual(http500Result.isSafeTierEligible, false);
});

test('evaluateBatchPerils enforces bounded concurrency across batch items', async () => {
  let inFlight = 0;
  let maxObservedConcurrency = 0;

  const inputs = Array.from({ length: 20 }, (_, i) => ({
    parcelId: `parcel-${i + 1}`,
    lng: 18.4 + i * 0.001,
    lat: -33.92 - i * 0.001,
    floodHazardArea: false,
    distanceToCoastMeters: 1500,
    elevationM: 25,
  }));

  const results = await evaluateBatchPerils(inputs, {
    maxConcurrency: 4,
    queryWildfire: async (parcelId) => {
      inFlight += 1;
      maxObservedConcurrency = Math.max(maxObservedConcurrency, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 10));
      inFlight -= 1;
      return makeWildfireOk(parcelId);
    },
  });

  assert.strictEqual(results.length, 20);
  assert.ok(maxObservedConcurrency <= 4, `expected concurrency <= 4, observed ${maxObservedConcurrency}`);
  assert.ok(maxObservedConcurrency >= 2, 'expected concurrent execution');
});

test('scanPortfolioValuationAnomalies scores 25-parcel batch with coctFY2025 5-year savings, excludes unvalued, and enforces 500-row cap', () => {
  const parcels: PortfolioAnomalyParcelInput[] = Array.from({ length: 25 }, (_, i) => {
    const isOutlier = i < 4;
    const isUnvalued = i === 24;
    const gv2022 = 4_000_000;
    const gv2025 = isUnvalued ? null : isOutlier ? 6_800_000 : 4_800_000; // +70% vs +20%
    return {
      erfNumber: String(1000 + i),
      address: `${i + 1} Main Rd, Green Point`,
      suburb: 'Green Point',
      zoning: 'SR1',
      gv2022ValuationZar: gv2022,
      gv2025ValuationZar: gv2025,
      coordinates: [18.41 + i * 0.0005, -33.91 - i * 0.0005],
    };
  });

  const scan = scanPortfolioValuationAnomalies({
    suburb: 'Green Point',
    thresholdPercent: 25,
    parcels,
  });

  assert.strictEqual(scan.scannedParcelsCount, 25);
  assert.strictEqual(scan.valuedParcelsCount, 24);
  assert.strictEqual(scan.unvaluedParcelsCount, 1);
  assert.strictEqual(scan.medianSuburbGrowthPercent, 20, 'median of 20% (20 items) and 70% (4 items) is 20%');
  assert.strictEqual(scan.anomalousCount, 4);
  assert.strictEqual(scan.sapoaLitigationNotice, SAPOA_JUDICIAL_NOTICE);

  // Verify 5-year savings math delegates cleanly to coctFY2025
  const flagged = scan.anomalies.find((p) => p.erfNumber === '1000')!;
  assert.ok(flagged);
  assert.strictEqual(flagged.anomalySeverity, 'CRITICAL');
  assert.strictEqual(flagged.appealViability, 'HIGH');
  const currentProm = calculateDualModelMunicipalRates({ valuationZar: 6_800_000, zoningCode: 'SR1' }).promulgatedModel.monthlyRatesZar!;
  const fairProm = calculateDualModelMunicipalRates({ valuationZar: 4_800_000, zoningCode: 'SR1' }).promulgatedModel.monthlyRatesZar!;
  const expectedMonthly = Math.max(0, Math.round(currentProm - fairProm));
  assert.strictEqual(flagged.potentialFiveYearSavingsZar, Math.round(expectedMonthly * 12 * 5));

  // Unvalued parcel is excluded from anomaly flags
  assert.strictEqual(scan.anomalies.find((p) => p.erfNumber === '1024'), undefined);

  // Null Island coordinates are stripped (not emitted as [0,0])
  const nullIslandScan = scanPortfolioValuationAnomalies({
    suburb: 'Green Point',
    thresholdPercent: 15,
    medianSuburbGrowthPercent: 10,
    parcels: [
      {
        erfNumber: '9001',
        suburb: 'Green Point',
        zoning: 'SR1',
        gv2022ValuationZar: 3_000_000,
        gv2025ValuationZar: 5_000_000,
        coordinates: [0, 0],
      },
    ],
  });
  assert.strictEqual(nullIslandScan.anomalies.length, 1);
  assert.strictEqual(nullIslandScan.anomalies[0].coordinates, null, 'Null Island [0,0] must be nulled out');

  // 501 parcels must be rejected
  const oversized = Array.from({ length: MAX_ANOMALY_SCAN_PARCELS + 1 }, (_, i) => ({
    erfNumber: String(i + 1),
    suburb: 'Green Point',
    gv2025ValuationZar: 3_000_000,
  }));
  assert.throws(
    () => scanPortfolioValuationAnomalies({ suburb: 'Green Point', parcels: oversized }),
    /500/,
  );
});
