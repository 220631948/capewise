/**
 * ============================================================
 * FILE: src/services/__tests__/portfolioBordereauExport.unit.test.ts
 * PURPOSE:
 *   Unit tests for institutional underwriting bordereau exports
 *   (RFC4180 UTF-8 BOM CSV, WGS84 GeoJSON FeatureCollection, and
 *   summary PDF) in cadastreExportService.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify computePortfolioScreeningSummary excludes unverified/unknown
 *     peril rows from safe-tier totals and aggregates dual-model rates.
 *   - Verify CSV export starts with UTF-8 BOM, includes SAPOA_JUDICIAL_NOTICE
 *     and provenance timestamps, blanks Null Island coords, and emits zero
 *     owner PII columns or values.
 *   - Verify GeoJSON export emits valid EPSG:4326 FeatureCollection with
 *     Null Island features filtered/guarded and zero owner PII properties.
 *   - Verify PDF export produces valid %PDF- bytes via pdf-lib without
 *     WinAnsi encoding crashes and with zero owner PII leakage.
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite for batch portfolio bordereau exports.
 *
 * KEY ELEMENTS:
 *   - computePortfolioScreeningSummary
 *   - buildPortfolioBordereauCsvContent
 *   - buildPortfolioBordereauGeoJson
 *   - buildPortfolioBordereauPdfBytes
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/cadastreExportService
 *   - @/utils/municipalRatesCalculator
 *
 * DATA FLOW:
 *   Input: synthetic enriched portfolio rows with intentional PII fields
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for batch CSV rates shock & peril bordereau workflow.
 *
 * AI AGENT NOTES:
 *   - Strictly network-free and DOM-free so this runs cleanly under `tsx --test`.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPortfolioBordereauCsvContent,
  buildPortfolioBordereauGeoJson,
  buildPortfolioBordereauPdfBytes,
  computePortfolioScreeningSummary,
  type EnrichedImportExportRow,
} from '@/services/cadastreExportService';
import {
  calculateDualModelMunicipalRates,
  SAPOA_JUDICIAL_NOTICE,
} from '@/utils/municipalRatesCalculator';
import type { SuburbAnomalyScanResult } from '@/types/valuationAppeal';

function makeFixtureRows(): EnrichedImportExportRow[] {
  const dual1 = calculateDualModelMunicipalRates({ valuationZar: 6_200_000, zoningCode: 'GR4' });

  return [
    {
      row: 1,
      status: 'matched',
      field: null,
      reason: null,
      originalRow: {
        client_ref: 'PORT-001',
        owner_name: 'REDACTED_OWNER_JANE_DOE',
        id_number: '8501015009087',
        email: 'jane.doe@example.com',
        phone: '+27821234567',
        postal_address: 'PO Box 1234 Cape Town',
      },
      erfNumber: '2045',
      address: '42 SOMERSET RD, GREEN POINT',
      suburb: 'GREEN POINT',
      zoningCode: 'GR4',
      zoningDescription: 'General Residential 4',
      extentM2: 720,
      valuationZar: 6_200_000,
      gv2022ValuationZar: 4_100_000,
      valuationSource: 'coct-valuation-roll',
      ratesShock: {
        valuationStatus: 'VALUED',
        promulgatedMonthlyRatesZar: dual1.promulgatedModel.monthlyRatesZar,
        promulgatedAnnualRatesZar: dual1.promulgatedModel.annualRatesZar,
        promulgatedRateFactor: dual1.promulgatedModel.rateFactor,
        interimUniformMonthlyRatesZar: dual1.interimUniformModel.monthlyRatesZar,
        interimUniformAnnualRatesZar: dual1.interimUniformModel.annualRatesZar,
        interimUniformRateFactor: dual1.interimUniformModel.rateFactor,
        annualRatesDeltaZar:
          dual1.promulgatedModel.annualRatesZar !== null && dual1.interimUniformModel.annualRatesZar !== null
            ? Math.round(dual1.promulgatedModel.annualRatesZar - dual1.interimUniformModel.annualRatesZar)
            : null,
        gv2022AnnualRatesZar: null,
        rollRatesShockZar: null,
        rollValuationChangePercent: 51.2,
        judicialNotice: SAPOA_JUDICIAL_NOTICE,
      },
      perilExposure: {
        floodTier: 'Low',
        floodScore: 15,
        floodReason: 'Outside mapped flood hazard area',
        coastalTier: 'Low',
        coastalScore: 10,
        coastalDistanceMeters: 2200,
        coastalReason: 'Distance to coast: 2200m',
        wildfireTier: 'LOW',
        wildfireScore: 12,
        nearestFireDistanceMeters: 15000,
        activeFiresWithin10km: 0,
        wildfireReason: 'No active fires within 10km',
        overallPerilStatus: 'verified',
        isSafeTierEligible: true,
        evaluatedAt: '2026-12-28T04:00:00.000Z',
      },
      lng: 18.411,
      lat: -33.908,
      geometry: { type: 'Point', coordinates: [18.411, -33.908] },
      provenance: 'City of Cape Town Property FeatureServer',
      verificationStatus: 'verified-source-record',
      retrievedAt: '2026-12-28T04:00:00.000Z',
    },
    {
      row: 2,
      status: 'matched',
      field: null,
      reason: null,
      originalRow: {
        client_ref: 'PORT-002',
        ownerName: 'REDACTED_OWNER_JOHN_SMITH',
        cellphone: '0839876543',
      },
      erfNumber: '3001',
      address: '10 MAIN RD, CLAREMONT',
      suburb: 'CLAREMONT',
      zoningCode: 'SR1',
      zoningDescription: 'Single Residential 1',
      extentM2: 600,
      valuationZar: null,
      gv2022ValuationZar: null,
      valuationSource: 'unvalued',
      ratesShock: {
        valuationStatus: 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED',
        promulgatedMonthlyRatesZar: null,
        promulgatedAnnualRatesZar: null,
        promulgatedRateFactor: 0.0063,
        interimUniformMonthlyRatesZar: null,
        interimUniformAnnualRatesZar: null,
        interimUniformRateFactor: 0.00654,
        annualRatesDeltaZar: null,
        gv2022AnnualRatesZar: null,
        rollRatesShockZar: null,
        rollValuationChangePercent: null,
        judicialNotice: SAPOA_JUDICIAL_NOTICE,
      },
      perilExposure: {
        floodTier: 'Unknown',
        floodScore: null,
        floodReason: 'Flood hazard status unavailable on source record',
        coastalTier: 'Unknown',
        coastalScore: null,
        coastalDistanceMeters: null,
        coastalReason: 'Coastal setback distance unavailable',
        wildfireTier: 'unavailable',
        wildfireScore: null,
        nearestFireDistanceMeters: null,
        activeFiresWithin10km: null,
        wildfireReason: 'NASA FIRMS wildfire telemetry timed out',
        overallPerilStatus: 'unverified',
        isSafeTierEligible: false,
        evaluatedAt: '2026-12-28T04:00:00.000Z',
      },
      lng: 18.465,
      lat: -33.980,
      geometry: { type: 'Point', coordinates: [18.465, -33.980] },
      provenance: 'City of Cape Town Property FeatureServer',
      verificationStatus: 'verified-source-record',
      retrievedAt: '2026-12-28T04:00:00.000Z',
    },
    {
      row: 3,
      status: 'failed',
      field: 'coordinates',
      reason: 'Null Island [0,0] rejected',
      originalRow: {
        client_ref: 'PORT-003',
        owner: 'REDACTED_OWNER_BAD_ROW',
      },
      erfNumber: null,
      address: null,
      suburb: null,
      zoningCode: null,
      zoningDescription: null,
      extentM2: null,
      valuationZar: null,
      lng: 0,
      lat: 0,
      geometry: null,
      provenance: 'Unmatched',
      verificationStatus: 'unmatched',
      retrievedAt: '2026-12-28T04:00:00.000Z',
    },
  ];
}

const mockAnomalyScan: SuburbAnomalyScanResult = {
  success: true,
  suburb: 'GREEN POINT',
  scannedParcelsCount: 2,
  valuedParcelsCount: 1,
  unvaluedParcelsCount: 1,
  anomalousCount: 1,
  medianSuburbGrowthPercent: 20,
  totalPotentialFiveYearSavingsZar: 185000,
  sapoaLitigationNotice: SAPOA_JUDICIAL_NOTICE,
  anomalies: [
    {
      erfNumber: '2045',
      address: '42 SOMERSET RD, GREEN POINT',
      suburb: 'GREEN POINT',
      zoning: 'GR4',
      extentM2: 720,
      gv2022ValuationZar: 4_100_000,
      gv2025ValuationZar: 6_200_000,
      valuationStatus: 'VALUED',
      percentageChange: 51.2,
      excessOverSuburbMedian: 31.2,
      anomalySeverity: 'HIGH',
      appealViability: 'HIGH',
      potentialFiveYearSavingsZar: 185000,
      coordinates: [18.411, -33.908],
    },
  ],
};

const PII_MARKERS = [
  'REDACTED_OWNER_JANE_DOE',
  'REDACTED_OWNER_JOHN_SMITH',
  'REDACTED_OWNER_BAD_ROW',
  '8501015009087',
  'jane.doe@example.com',
  '+27821234567',
  '0839876543',
  'PO Box 1234 Cape Town',
];

test('computePortfolioScreeningSummary aggregates dual-model rates and excludes unverified perils from safe-tier totals', () => {
  const rows = makeFixtureRows();
  const summary = computePortfolioScreeningSummary(rows, mockAnomalyScan);

  assert.strictEqual(summary.matchedCount, 2);
  assert.strictEqual(summary.valuedCount, 1);
  assert.strictEqual(summary.unvaluedCount, 1);
  assert.strictEqual(summary.totalPortfolioValuationZar, 6_200_000);
  assert.strictEqual(summary.flaggedObjectionCount, 1);
  assert.strictEqual(summary.totalPotentialFiveYearSavingsZar, 185000);
  assert.strictEqual(summary.perilDistribution.safeTierVerifiedCount, 1, 'only row 1 has all 3 perils verified and low');
  assert.strictEqual(summary.perilDistribution.flood.Low, 1);
  assert.strictEqual(summary.perilDistribution.flood.Unknown, 1);
  assert.strictEqual(summary.perilDistribution.wildfire.unavailable, 1);
});

test('buildPortfolioBordereauCsvContent emits RFC4180 UTF-8 BOM CSV with SAPOA notice, provenance, and zero PII leakage', () => {
  const rows = makeFixtureRows();
  const csv = buildPortfolioBordereauCsvContent(rows, { anomalyResult: mockAnomalyScan });

  assert.ok(csv.startsWith('\uFEFF'), 'must start with UTF-8 BOM');
  assert.ok(csv.includes(SAPOA_JUDICIAL_NOTICE), 'must include SAPOA judicial notice');
  assert.ok(csv.includes('UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED'), 'must expose unvalued status');
  assert.ok(csv.includes('2026-12-28T04:00:00.000Z'), 'must include provenance timestamp');
  assert.ok(csv.includes('Unknown'), 'must preserve fail-closed Unknown peril tier');
  assert.ok(csv.includes('unavailable'), 'must preserve fail-closed unavailable wildfire tier');

  for (const pii of PII_MARKERS) {
    assert.ok(!csv.includes(pii), `CSV bordereau must not leak PII: ${pii}`);
  }
});

test('buildPortfolioBordereauGeoJson emits valid WGS84 FeatureCollection without Null Island or PII', () => {
  const rows = makeFixtureRows();
  const fc = buildPortfolioBordereauGeoJson(rows, { anomalyResult: mockAnomalyScan });

  assert.strictEqual(fc.type, 'FeatureCollection');
  assert.strictEqual(fc.properties.crs, 'EPSG:4326');
  assert.strictEqual(fc.properties.judicialNotice, SAPOA_JUDICIAL_NOTICE);
  assert.strictEqual(fc.features.length, 2, 'Null Island row 3 must be excluded from GeoJSON features');

  const serialized = JSON.stringify(fc);
  for (const pii of PII_MARKERS) {
    assert.ok(!serialized.includes(pii), `GeoJSON bordereau must not leak PII: ${pii}`);
  }
});

test('buildPortfolioBordereauPdfBytes produces valid PDF bytes with zero PII leakage', async () => {
  const rows = makeFixtureRows();
  const pdfBytes = await buildPortfolioBordereauPdfBytes(rows, { anomalyResult: mockAnomalyScan });

  assert.ok(pdfBytes instanceof Uint8Array);
  assert.ok(pdfBytes.byteLength > 500, 'PDF should be non-trivial');
  const header = Buffer.from(pdfBytes.slice(0, 5)).toString('ascii');
  assert.strictEqual(header, '%PDF-');

  const rawText = Buffer.from(pdfBytes).toString('latin1');
  for (const pii of PII_MARKERS) {
    assert.ok(!rawText.includes(pii), `PDF bordereau must not leak PII: ${pii}`);
  }
});
