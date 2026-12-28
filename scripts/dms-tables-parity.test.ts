/**
 * ============================================================
 * FILE: scripts/dms-tables-parity.test.ts
 * PURPOSE:
 *   Cross-table CI parity test verifying that CapeWise's four hardcoded
 *   City of Cape Town DMS 2015 zoning tables agree on floor factor,
 *   site coverage, building height, and setbacks for every shared zone,
 *   contain zero legacy MPBL §35 or shifted DMS Item citations, and
 *   expose 2019 third dwelling and 2025 Small-Scale Rental Units rights.
 *
 * RESPONSIBILITIES:
 *   - Assert identical numeric bulk parameters across all four DMS tables
 *     for every base zone present in two or more modules
 *   - Guard against MPBL §35 and shifted DMS Item citations in
 *     dms2015RulesMatrix.ts and DevelopmentRightsService.ts
 *   - Verify SR1 (R1) intent matching for third dwelling and small-scale
 *     rental units and removal of the outdated 2-dwelling maximum
 *
 * ARCHITECTURE ROLE:
 *   CI parity regression gate registered under `npm run test:domain` in
 *   package.json. Runs offline in <2s with zero network dependencies.
 *
 * KEY ELEMENTS:
 *   - Cross-table parameter extraction and numeric parity assertions
 *   - Statutory citation hygiene checks
 *   - SR1 (R1) 2019/2025 amendment intent & summary checks
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ../src/services/permitwise/dms2015RulesMatrix
 *   - ../src/services/ZoningEnvelopeMassingService
 *   - ../src/utils/zoningLookup
 *   - ../src/services/planning/DevelopmentRightsService
 *
 * DATA FLOW:
 *   Input: Static zoning schedules from the four domain modules
 *   Output: Deterministic pass/fail assertions on parameter and citation parity
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created as CI cross-table parity gate for DMS reconciliation.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DMS_2015_RULES_MATRIX,
  matchLandUseIntent,
} from '../src/services/permitwise/dms2015RulesMatrix';
import { DMS_ZONING_DATABASE } from '../src/services/ZoningEnvelopeMassingService';
import {
  COCT_DMS_ZONING_OPTIONS,
  getZoningDetails,
} from '../src/utils/zoningLookup';
import { DevelopmentRightsService } from '../src/services/planning/DevelopmentRightsService';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

interface NormalizedZoneMetrics {
  source: string;
  floorFactor: number;
  coveragePct: number;
  maxHeightM?: number;
  streetSetbackM?: number;
  commonSetbackM?: number;
  rearSetbackM?: number;
}

function parseLeadingNumber(raw: string, label: string): number {
  const match = raw.match(/(\d+(?:\.\d+)?)/);
  assert.ok(match, `Unable to parse numeric value for ${label} from "${raw}"`);
  return Number(match[1]);
}

// Reference erf area (750 m²) sits in SR1's standard 500–1000 m² tier (50% coverage, 3.5m street, 1.5m common, 3.0m rear)
const DRS_REFERENCE_ERF_SQM = 750;
const DRS_EXPLICIT_ZONES = [
  'SR1',
  'SR2',
  'GR1',
  'GR2',
  'GR3',
  'GR4',
  'GR5',
  'GR6',
  'GB1',
  'GB2',
  'GB3',
  'GB4',
  'GB5',
  'GB6',
  'GB7',
  'MU1',
  'MU2',
  'MU3',
  'GI1',
  'GI2',
] as const;

function collectAllZoneMetrics(): Map<string, NormalizedZoneMetrics[]> {
  const byZone = new Map<string, NormalizedZoneMetrics[]>();
  const add = (zone: string, metrics: NormalizedZoneMetrics) => {
    const existing = byZone.get(zone) ?? [];
    existing.push(metrics);
    byZone.set(zone, existing);
  };

  // 1. dms2015RulesMatrix.ts
  for (const [code, rules] of Object.entries(DMS_2015_RULES_MATRIX)) {
    if (
      typeof rules.maxFloorFactor === 'number' &&
      typeof rules.maxCoveragePct === 'number'
    ) {
      add(code, {
        source: 'dms2015RulesMatrix',
        floorFactor: rules.maxFloorFactor,
        coveragePct: rules.maxCoveragePct,
        maxHeightM: rules.maxHeightM,
        streetSetbackM: rules.streetSetbackM,
        commonSetbackM: rules.commonSetbackM,
      });
    }
  }

  // 2. ZoningEnvelopeMassingService.ts
  for (const [code, params] of Object.entries(DMS_ZONING_DATABASE)) {
    add(code, {
      source: 'ZoningEnvelopeMassingService',
      floorFactor: params.floorFactor,
      coveragePct: params.maxCoveragePercent,
      maxHeightM: params.maxPermissibleHeightMeters,
      streetSetbackM: params.setbacks.streetMeters,
      commonSetbackM: params.setbacks.commonBoundaryMeters,
      rearSetbackM: params.setbacks.rearMeters,
    });
  }

  // 3. zoningLookup.ts
  for (const option of COCT_DMS_ZONING_OPTIONS) {
    const details = getZoningDetails(option.code);
    // For zones that specify both wall plate and top-of-roof height (e.g. GR1/GR2),
    // compare against the top-of-roof figure where wall-plate-only zones (SR1/SR2) match wall plate.
    const roofMatch = details.maxHeight.match(/(\d+(?:\.\d+)?)m\s+to\s+top\s+of\s+(?:roof|structure)/i);
    const wallPlateMatch = details.maxHeight.match(/(\d+(?:\.\d+)?)m\s+to\s+wall\s+plate/i);
    const heightM =
      (option.code === 'SR1' || option.code === 'SR2') && wallPlateMatch
        ? Number(wallPlateMatch[1])
        : roofMatch
          ? Number(roofMatch[1])
          : parseLeadingNumber(details.maxHeight, `${option.code}.maxHeight`);

    add(option.code, {
      source: 'zoningLookup',
      floorFactor: parseLeadingNumber(details.far, `${option.code}.far`),
      coveragePct: parseLeadingNumber(details.maxCoverage, `${option.code}.maxCoverage`),
      maxHeightM: heightM,
      streetSetbackM: parseLeadingNumber(details.setbacks.street, `${option.code}.setbacks.street`),
      commonSetbackM: parseLeadingNumber(details.setbacks.side, `${option.code}.setbacks.side`),
      rearSetbackM: parseLeadingNumber(details.setbacks.rear, `${option.code}.setbacks.rear`),
    });
  }

  // 4. DevelopmentRightsService.ts
  for (const code of DRS_EXPLICIT_ZONES) {
    const result = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: code,
      erfAreaSqm: DRS_REFERENCE_ERF_SQM,
    });
    const floorFactor =
      result.commercialBulk !== null
        ? result.commercialBulk.floorFactor
        : Number((result.maxGfaSqm / DRS_REFERENCE_ERF_SQM).toFixed(2));

    add(code, {
      source: 'DevelopmentRightsService',
      floorFactor,
      coveragePct: result.coveragePct,
      maxHeightM: result.commercialBulk?.maxHeightM,
      streetSetbackM: result.setbacks.streetSetbackM,
      commonSetbackM: result.setbacks.commonSetbackM,
      rearSetbackM: result.setbacks.rearSetbackM,
    });
  }

  return byZone;
}

describe('DMS 2015 cross-table statutory parity', () => {
  const byZone = collectAllZoneMetrics();
  const sharedZones = [...byZone.entries()].filter(([, entries]) => entries.length >= 2);

  test('covers all overlapping base zones across the four DMS modules', () => {
    const sharedCodes = sharedZones.map(([code]) => code);
    for (const expected of [
      'SR1',
      'SR2',
      'GR1',
      'GR2',
      'GR3',
      'GR4',
      'GR5',
      'GR6',
      'GB1',
      'GB2',
      'GB3',
      'GB4',
      'GB5',
      'GB6',
      'GB7',
      'MU1',
      'MU2',
      'MU3',
      'GI1',
      'GI2',
    ]) {
      assert.ok(sharedCodes.includes(expected), `Expected shared zone ${expected} to be audited`);
    }
  });

  for (const [zone, entries] of sharedZones) {
    test(`zone ${zone} has identical floor factor, coverage, height, and setbacks across ${entries.length} tables`, () => {
      const [baseline, ...others] = entries;

      for (const candidate of others) {
        assert.strictEqual(
          candidate.floorFactor,
          baseline.floorFactor,
          `${zone} floorFactor drift: ${candidate.source}=${candidate.floorFactor} vs ${baseline.source}=${baseline.floorFactor}`
        );
        assert.strictEqual(
          candidate.coveragePct,
          baseline.coveragePct,
          `${zone} coveragePct drift: ${candidate.source}=${candidate.coveragePct} vs ${baseline.source}=${baseline.coveragePct}`
        );
      }

      const withHeight = entries.filter((e) => typeof e.maxHeightM === 'number');
      for (let i = 1; i < withHeight.length; i++) {
        assert.strictEqual(
          withHeight[i].maxHeightM,
          withHeight[0].maxHeightM,
          `${zone} maxHeightM drift: ${withHeight[i].source}=${withHeight[i].maxHeightM} vs ${withHeight[0].source}=${withHeight[0].maxHeightM}`
        );
      }

      const withStreet = entries.filter((e) => typeof e.streetSetbackM === 'number');
      for (let i = 1; i < withStreet.length; i++) {
        assert.strictEqual(
          withStreet[i].streetSetbackM,
          withStreet[0].streetSetbackM,
          `${zone} streetSetbackM drift: ${withStreet[i].source}=${withStreet[i].streetSetbackM} vs ${withStreet[0].source}=${withStreet[0].streetSetbackM}`
        );
      }

      const withCommon = entries.filter((e) => typeof e.commonSetbackM === 'number');
      for (let i = 1; i < withCommon.length; i++) {
        assert.strictEqual(
          withCommon[i].commonSetbackM,
          withCommon[0].commonSetbackM,
          `${zone} commonSetbackM drift: ${withCommon[i].source}=${withCommon[i].commonSetbackM} vs ${withCommon[0].source}=${withCommon[0].commonSetbackM}`
        );
      }

      const withRear = entries.filter((e) => typeof e.rearSetbackM === 'number');
      for (let i = 1; i < withRear.length; i++) {
        assert.strictEqual(
          withRear[i].rearSetbackM,
          withRear[0].rearSetbackM,
          `${zone} rearSetbackM drift: ${withRear[i].source}=${withRear[i].rearSetbackM} vs ${withRear[0].source}=${withRear[0].rearSetbackM}`
        );
      }
    });
  }

  test('dms2015RulesMatrix.ts and DevelopmentRightsService.ts contain zero MPBL §35 or shifted DMS Item citations', () => {
    const matrixSource = fs.readFileSync(
      path.join(REPO_ROOT, 'src/services/permitwise/dms2015RulesMatrix.ts'),
      'utf8'
    );
    const drsSource = fs.readFileSync(
      path.join(REPO_ROOT, 'src/services/planning/DevelopmentRightsService.ts'),
      'utf8'
    );

    assert.ok(!/MPBL\s*§\s*35/i.test(matrixSource), 'dms2015RulesMatrix.ts must not cite MPBL §35');
    assert.ok(!/MPBL\s*§\s*35/i.test(drsSource), 'DevelopmentRightsService.ts must not cite MPBL §35');

    for (const shifted of ['Item 55', 'Item 58', 'Item 61', 'Item 70', 'Item 78', 'Item 81']) {
      assert.ok(
        !matrixSource.includes(shifted),
        `dms2015RulesMatrix.ts must not contain shifted citation "${shifted}"`
      );
    }

    // Verify MU1 and MU2 cite Item 63 (not shifted Item 67/70) and GI1/GI2 cite Item 67
    for (const zone of ['MU1', 'MU2'] as const) {
      const refs = DMS_2015_RULES_MATRIX[zone].primaryUses.map((u) => u.sectionReference ?? '');
      assert.ok(refs.every((r) => r.includes('Item 63')), `${zone} primary uses must cite DMS Item 63`);
    }
    for (const zone of ['GI1', 'GI2'] as const) {
      const refs = DMS_2015_RULES_MATRIX[zone].primaryUses.map((u) => u.sectionReference ?? '');
      assert.ok(refs.every((r) => r.includes('Item 67')), `${zone} primary uses must cite DMS Item 67`);
    }
    for (const zone of ['GB1', 'GB4', 'GB7'] as const) {
      const refs = DMS_2015_RULES_MATRIX[zone].primaryUses.map((u) => u.sectionReference ?? '');
      assert.ok(refs.every((r) => r.includes('Item 59')), `${zone} primary uses must cite DMS Item 59`);
    }
  });

  test('SR1 (R1) supports 2019 third dwelling and 2025 Small-Scale Rental Units and removes 2-dwelling cap', () => {
    const thirdDwelling = matchLandUseIntent('third dwelling', 'SR1');
    assert.ok(thirdDwelling, 'matchLandUseIntent("third dwelling", "SR1") must return a match');
    assert.strictEqual(thirdDwelling.statutoryUseName, 'Third dwelling');
    assert.strictEqual(thirdDwelling.regulatoryStatus, 'ADDITIONAL_USE');
    assert.ok(
      thirdDwelling.policyReference.includes('Item 25A'),
      'Third dwelling policyReference must cite DMS Item 25A'
    );

    const ssru = matchLandUseIntent('small-scale rental', 'SR1');
    assert.ok(ssru, 'matchLandUseIntent("small-scale rental", "SR1") must return a match');
    assert.strictEqual(ssru.statutoryUseName, 'Small-Scale Rental Units');
    assert.strictEqual(ssru.regulatoryStatus, 'ADDITIONAL_USE');
    assert.ok(
      ssru.policyReference.includes('Item 21(b)'),
      'Small-Scale Rental Units policyReference must cite DMS Item 21(b)'
    );

    const sr1Lookup = getZoningDetails('SR1');
    const summaryText = sr1Lookup.restrictionsSummary.join(' ');
    assert.ok(
      !/maximum\s+2\s+dwelling/i.test(summaryText),
      'zoningLookup SR1 must no longer claim a 2-dwelling maximum'
    );
    assert.ok(
      !/60\s*m²/i.test(summaryText),
      'zoningLookup SR1 must no longer claim a 60m² second dwelling cap'
    );
  });
});
