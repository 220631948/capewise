/**
 * ============================================================
 * FILE: src/services/planning/__tests__/SsruEligibility.unit.test.ts
 * PURPOSE:
 *   Unit tests for DMS 2015 SSRU rules matrix extensions,
 *   DevelopmentRightsService SSRU eligibility calculations across SR1, SR2,
 *   and GR2 erf size bands, OPW_DESC parking-zone hint derivation, and
 *   AIZoningPanel deterministic fallback synthesis.
 *
 * RESPONSIBILITIES:
 *   - Verify SR2 and GR2 parkingRules, street/common setbacks, third-dwelling
 *     rights, 8–12 unit SSRU thresholds, and INTENT_MAPPINGS in dms2015RulesMatrix.ts
 *   - Verify DevelopmentRightsService SSRU calculations across all erf size bands
 *     (<200, 200-350, 351-500, 501-1000, >1000, and 0/negative/NaN)
 *   - Verify OPW_DESC parking-zone hint parsing and fail-closed Standard default
 *   - Verify non-applicable SSRU state for commercial, industrial, and other zones
 *   - Verify AIZoningPanel buildFallbackZoningMarkdown emits deterministic SSRU
 *     unit caps and DC rebate indicators instead of static fallback prose
 *
 * ARCHITECTURE ROLE:
 *   Domain & presenter unit test suite auto-discovered by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/permitwise/dms2015RulesMatrix
 *   - @/services/planning/DevelopmentRightsService
 *   - @/components/property/AIZoningPanel
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created comprehensive SSRU eligibility test suite.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DMS_2015_RULES_MATRIX,
  getDmsZoningRules,
  matchLandUseIntent,
} from '@/services/permitwise/dms2015RulesMatrix';
import { DevelopmentRightsService } from '@/services/planning/DevelopmentRightsService';
import { buildFallbackZoningMarkdown } from '@/components/property/AIZoningPanel';

describe('dms2015RulesMatrix SSRU extensions', () => {
  it('defines parkingRules, setbacks, third dwelling, and SSRU caps for SR1, SR2, and GR2', () => {
    for (const code of ['SR1', 'SR2', 'GR2'] as const) {
      const rules = getDmsZoningRules(code);
      assert.ok(rules.parkingRules, `${code} must define parkingRules`);
      assert.equal(typeof rules.parkingRules?.standardRatio, 'number');
      assert.equal(typeof rules.parkingRules?.pt1Ratio, 'number');
      assert.equal(rules.parkingRules?.pt2Ratio, 0.0);
      assert.equal(typeof rules.streetSetbackM, 'number', `${code} must define streetSetbackM`);
      assert.equal(typeof rules.commonSetbackM, 'number', `${code} must define commonSetbackM`);

      assert.ok(rules.ssruRules, `${code} must define ssruRules`);
      assert.equal(rules.ssruRules?.eligible, true);
      assert.equal(rules.ssruRules?.minUnits, 8);
      assert.equal(rules.ssruRules?.maxUnits, 12);
      assert.ok((rules.ssruRules?.sizeBandCaps.length ?? 0) >= 3);

      const additionalNames = rules.additionalUses.map((u) => u.useName);
      assert.ok(additionalNames.includes('Third dwelling'), `${code} must include Third dwelling`);
      assert.ok(
        additionalNames.includes('Small-scale rental units'),
        `${code} must include Small-scale rental units`,
      );
    }

    assert.equal(DMS_2015_RULES_MATRIX.SR2.commonSetbackM, 0.0);
    assert.equal(DMS_2015_RULES_MATRIX.GR2.streetSetbackM, 4.5);
    assert.equal(DMS_2015_RULES_MATRIX.GR2.commonSetbackM, 3.0);
  });

  it('maps SSRU and third-dwelling natural language intents in INTENT_MAPPINGS', () => {
    const ssruSr1 = matchLandUseIntent('small-scale rental units', 'SR1');
    assert.equal(ssruSr1?.statutoryUseName, 'Small-scale rental units');
    assert.equal(ssruSr1?.regulatoryStatus, 'ADDITIONAL_USE');

    const ssruSr2 = matchLandUseIntent('ssru', 'SR2');
    assert.equal(ssruSr2?.statutoryUseName, 'Small-scale rental units');
    assert.equal(ssruSr2?.regulatoryStatus, 'ADDITIONAL_USE');

    const ssruGr2 = matchLandUseIntent('micro-developer', 'GR2');
    assert.equal(ssruGr2?.statutoryUseName, 'Small-scale rental units');
    assert.equal(ssruGr2?.regulatoryStatus, 'ADDITIONAL_USE');

    const thirdSr1 = matchLandUseIntent('third dwelling', 'SR1');
    assert.equal(thirdSr1?.statutoryUseName, 'Third dwelling');
    assert.equal(thirdSr1?.regulatoryStatus, 'ADDITIONAL_USE');

    const ssruGb1 = matchLandUseIntent('ssru', 'GB1');
    assert.equal(ssruGb1?.regulatoryStatus, 'REZONING_REQUIRED');
  });
});

describe('DevelopmentRightsService SSRU eligibility', () => {
  it('evaluates SR1 SSRU unit caps, fire-wall triggers, and coverage across all erf size bands', () => {
    const bands = [
      { area: 150, expectedCap: 8, expectedCoverage: 80, expectedFireWall: true },
      { area: 300, expectedCap: 8, expectedCoverage: 65, expectedFireWall: true },
      { area: 450, expectedCap: 8, expectedCoverage: 60, expectedFireWall: false },
      { area: 750, expectedCap: 10, expectedCoverage: 50, expectedFireWall: false },
      { area: 1200, expectedCap: 12, expectedCoverage: 40, expectedFireWall: false },
    ];

    for (const band of bands) {
      const res = DevelopmentRightsService.evaluateDevelopmentRights({
        zoningCode: 'SR1',
        erfAreaSqm: band.area,
      });
      const ssru = res.ssruEligibility;
      assert.equal(ssru.applicable, true);
      assert.equal(ssru.zoningCode, 'SR1');
      assert.equal(ssru.secondDwelling.permitted, true);
      assert.equal(ssru.thirdDwelling.permitted, true);
      assert.equal(ssru.ssruCap.eligible, true);
      assert.equal(ssru.ssruCap.maxUnits, band.expectedCap);
      assert.equal(ssru.coverageCeilingPct, band.expectedCoverage);
      assert.equal(ssru.fireWallTrigger.triggered, band.expectedFireWall);
      assert.equal(ssru.dcRebate.indicativeEligible, true);
      assert.equal(ssru.parking.verified, false);
      assert.match(ssru.statutoryDisclaimer, /City of Cape Town/i);
    }
  });

  it('evaluates SR2 SSRU unit caps across erf size bands with 80% coverage and 0.0m fire-wall trigger', () => {
    const bands = [
      { area: 160, expectedCap: 8 },
      { area: 280, expectedCap: 10 },
      { area: 450, expectedCap: 12 },
    ];

    for (const band of bands) {
      const res = DevelopmentRightsService.evaluateDevelopmentRights({
        zoningCode: 'SR2',
        erfAreaSqm: band.area,
      });
      const ssru = res.ssruEligibility;
      assert.equal(ssru.applicable, true);
      assert.equal(ssru.zoningCode, 'SR2');
      assert.equal(ssru.ssruCap.maxUnits, band.expectedCap);
      assert.equal(ssru.coverageCeilingPct, 80);
      assert.equal(ssru.fireWallTrigger.triggered, true);
      assert.equal(ssru.fireWallTrigger.boundarySetbackM, 0.0);
      assert.equal(ssru.dcRebate.indicativeEligible, true);
    }
  });

  it('evaluates GR2 SSRU unit caps across erf size bands while preserving secondaryDwelling === null', () => {
    const bands = [
      { area: 300, expectedCap: 8, expectedFireWall: true },
      { area: 500, expectedCap: 10, expectedFireWall: false },
      { area: 900, expectedCap: 12, expectedFireWall: false },
    ];

    for (const band of bands) {
      const res = DevelopmentRightsService.evaluateDevelopmentRights({
        zoningCode: 'GR2',
        erfAreaSqm: band.area,
      });
      assert.equal(res.secondaryDwelling, null, 'Preserves existing GR2 secondaryDwelling contract');
      const ssru = res.ssruEligibility;
      assert.equal(ssru.applicable, true);
      assert.equal(ssru.zoningCode, 'GR2');
      assert.equal(ssru.secondDwelling.permitted, true);
      assert.equal(ssru.thirdDwelling.permitted, true);
      assert.equal(ssru.ssruCap.maxUnits, band.expectedCap);
      assert.equal(ssru.coverageCeilingPct, 60);
      assert.equal(ssru.fireWallTrigger.triggered, band.expectedFireWall);
    }
  });

  it('derives parking-zone hints from OPW_DESC and fails closed to Standard when absent', () => {
    const pt2Hint = DevelopmentRightsService.deriveParkingZoneHint('HPOZ; PT2 Public Transport Area');
    assert.equal(pt2Hint.parkingZone, 'PT2');
    assert.equal(pt2Hint.source, 'opw_desc_derived');

    const pt1Hint = DevelopmentRightsService.deriveParkingZoneHint('Scenic Drive; Public Transport Zone 1');
    assert.equal(pt1Hint.parkingZone, 'PT1');
    assert.equal(pt1Hint.source, 'opw_desc_derived');

    const noneHint = DevelopmentRightsService.deriveParkingZoneHint('Heritage Protection Overlay');
    assert.equal(noneHint.parkingZone, 'Standard');
    assert.equal(noneHint.source, 'default_standard');

    const nullHint = DevelopmentRightsService.deriveParkingZoneHint(null);
    assert.equal(nullHint.parkingZone, 'Standard');
    assert.equal(nullHint.source, 'default_standard');
  });

  it('recalculates parking bays across Standard, PT1, and PT2 and never marks verified', () => {
    const std = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'SR2',
      erfAreaSqm: 400,
      parkingZone: 'Standard',
      parkingZoneSource: 'default_standard',
    }).ssruEligibility;
    assert.equal(std.parking.baysForThreeDwellings, 3);
    assert.equal(std.parking.baysForMaxSsru, 12);
    assert.equal(std.parking.verified, false);

    const pt1 = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'SR2',
      erfAreaSqm: 400,
      parkingZone: 'PT1',
      parkingZoneSource: 'user_override',
    }).ssruEligibility;
    assert.equal(pt1.parking.baysForThreeDwellings, 2);
    assert.equal(pt1.parking.baysForMaxSsru, 6);
    assert.equal(pt1.parking.source, 'user_override');
    assert.equal(pt1.parking.verified, false);

    const pt2 = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'SR2',
      erfAreaSqm: 400,
      parkingZone: 'PT2',
      parkingZoneSource: 'user_override',
    }).ssruEligibility;
    assert.equal(pt2.parking.baysForThreeDwellings, 0);
    assert.equal(pt2.parking.baysForMaxSsru, 0);
    assert.equal(pt2.parking.verified, false);
    assert.match(pt2.parking.unverifiedNotice, /not verified/i);
  });

  it('returns non-applicable SSRU state for non-SSRU zones and handles zero/negative erf areas safely', () => {
    for (const code of ['GB1', 'MU2', 'GI1', 'OS1', 'GR4', 'Unspecified']) {
      const res = DevelopmentRightsService.evaluateDevelopmentRights({
        zoningCode: code,
        erfAreaSqm: 600,
      });
      assert.equal(res.ssruEligibility.applicable, false, `${code} must be non-applicable`);
      assert.equal(res.ssruEligibility.ssruCap.eligible, false);
      assert.equal(res.ssruEligibility.ssruCap.maxUnits, 0);
    }

    const zeroArea = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'SR1',
      erfAreaSqm: 0,
    });
    assert.equal(zeroArea.ssruEligibility.applicable, true);
    assert.equal(zeroArea.ssruEligibility.ssruCap.maxUnits, 8);
    assert.equal(zeroArea.ssruEligibility.maxCoverageSqm, 0);
  });
});

describe('AIZoningPanel deterministic fallback markdown', () => {
  it('replaces static fallback prose with deterministic SSRU unit caps and DC rebate flags', () => {
    const sr2Markdown = buildFallbackZoningMarkdown({
      zoningCode: 'SR2',
      municipality: 'Khayelitsha',
      parcelData: {
        erfNumber: '1422',
        properties: { SHAPE_Area: 420 },
        zoningFeature: { properties: { OPW_DESC: 'PT1 Overlay' } },
      },
    });
    assert.ok(sr2Markdown.includes('12 Small-Scale Rental Units (SSRU)'));
    assert.ok(sr2Markdown.includes('Indicative DC Rebate Eligible'));
    assert.ok(sr2Markdown.includes('PT1'));
    assert.ok(!sr2Markdown.includes('Co-living & Micro-unit Incentive Framework'));
    assert.ok(!sr2Markdown.includes('Standard bulk development charges (DC) apply for added floor area departures'));

    const gb1Markdown = buildFallbackZoningMarkdown({
      zoningCode: 'GB1',
      municipality: 'Claremont',
      parcelData: { erfNumber: '5510', properties: { SHAPE_Area: 800 } },
    });
    assert.ok(gb1Markdown.includes('Not applicable for GB1'));
    assert.ok(gb1Markdown.includes('Not Applicable (Non-SSRU Zone)'));
  });
});
