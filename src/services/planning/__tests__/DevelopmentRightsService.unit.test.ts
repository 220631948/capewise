/**
 * ============================================================
 * FILE: src/services/planning/__tests__/DevelopmentRightsService.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying City of Cape Town DMS 2015 statutory math in
 *   DevelopmentRightsService across SR1, SR2, Standard, PT1, and PT2
 *   configurations (DMS Items 21(b), 22, 26(a), 53, and 137).
 *
 * RESPONSIBILITIES:
 *   - Verify SR1 800m² erf + 320m² main house in Standard area acceptance case
 *   - Verify DMS Item 53(a) main-dwelling floor space rule & null when omitted
 *   - Verify DMS Item 53(b) 6.0m free-standing roof height ceiling
 *   - Verify DMS Item 22 no fabricated SR1 coverage cap with backward-compatible massing fields
 *   - Verify DMS Item 137 parking rules across Standard (>350m² and <=350m²), PT1, and PT2
 *   - Verify SR2 statutory citations (DMS Item 26(a) & Item 53) and coverage preservation
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DevelopmentRightsService } from '@/services/planning/DevelopmentRightsService';

describe('DevelopmentRightsService — CoCT DMS 2015 SR1 & SR2 statutory math', () => {
  it('SR1 800m² erf with 320m² house in Standard area matches DMS Items 21(b), 22, 53, and 137', () => {
    const res = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'SR1',
      erfAreaSqm: 800,
      existingGfaSqm: 320,
      parkingZone: 'Standard',
    });

    assert.strictEqual(res.zoningCode, 'SR1');
    assert.strictEqual(res.zoningCategory, 'Residential');
    assert.strictEqual(res.hasStatutoryCoverageLimit, false);
    assert.strictEqual(res.coveragePct, 100);
    assert.strictEqual(res.maxCoverageSqm, 800);

    assert.ok(res.secondaryDwelling, 'SR1 must include secondaryDwelling feasibility');
    assert.strictEqual(res.secondaryDwelling.permitted, true);
    assert.strictEqual(res.secondaryDwelling.policyReference, 'CoCT DMS Item 21(b) & Item 53');
    assert.strictEqual(res.secondaryDwelling.maxFootprintSqm, 320);
    assert.strictEqual(res.secondaryDwelling.maxHeightRoofM, 6.0);
    assert.strictEqual(res.secondaryDwelling.siteCoverageCeilingPct, null);
    assert.strictEqual(res.secondaryDwelling.parkingBaysRequired, 1);

    assert.strictEqual(res.parkingStandard.zone, 'Standard');
    assert.strictEqual(res.parkingStandard.mainDwellingBays, 2);
    assert.strictEqual(res.parkingStandard.secondaryDwellingBays, 1);
    assert.strictEqual(res.parkingStandard.totalBaysRequired, 3);

    for (const cond of res.secondaryDwelling.conditions) {
      assert.ok(!cond.includes('120m²'), `Condition must not include 120m² cap: ${cond}`);
      assert.ok(!cond.includes('MPBL §35'), `Condition must not cite MPBL §35: ${cond}`);
    }
  });

  it('SR1 returns null maxFootprintSqm when existing main-dwelling GFA is omitted', () => {
    const res = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'SR1',
      erfAreaSqm: 600,
      parkingZone: 'Standard',
    });

    assert.strictEqual(res.secondaryDwelling?.maxFootprintSqm, null);
    assert.strictEqual(res.secondaryDwelling?.maxHeightRoofM, 6.0);
    assert.strictEqual(res.secondaryDwelling?.policyReference, 'CoCT DMS Item 21(b) & Item 53');
    assert.strictEqual(res.hasStatutoryCoverageLimit, false);
    assert.strictEqual(res.maxCoverageSqm, 600);
  });

  it('SR1 applies DMS Item 137 parking rules for <=350m² Standard, PT1, and PT2', () => {
    const smallStandard = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'SR1',
      erfAreaSqm: 350,
      existingGfaSqm: 140,
      parkingZone: 'Standard',
    });
    assert.strictEqual(smallStandard.parkingStandard.mainDwellingBays, 1);
    assert.strictEqual(smallStandard.parkingStandard.secondaryDwellingBays, 1);
    assert.strictEqual(smallStandard.parkingStandard.totalBaysRequired, 2);

    const pt1 = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'SR1',
      erfAreaSqm: 800,
      existingGfaSqm: 250,
      parkingZone: 'PT1',
    });
    assert.strictEqual(pt1.parkingStandard.mainDwellingBays, 1);
    assert.strictEqual(pt1.parkingStandard.secondaryDwellingBays, 1);
    assert.strictEqual(pt1.parkingStandard.totalBaysRequired, 2);

    const pt2 = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'SR1',
      erfAreaSqm: 800,
      existingGfaSqm: 250,
      parkingZone: 'PT2',
    });
    assert.strictEqual(pt2.parkingStandard.mainDwellingBays, 0);
    assert.strictEqual(pt2.parkingStandard.secondaryDwellingBays, 0);
    assert.strictEqual(pt2.parkingStandard.totalBaysRequired, 0);
    assert.strictEqual(pt2.secondaryDwelling?.parkingBaysRequired, 0);
  });

  it('SR2 cites CoCT DMS Item 26(a) & Item 53, preserves SR2 coverage ceiling, and applies Item 53 & Item 137 math', () => {
    const sr2Small = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'SR2',
      erfAreaSqm: 180,
      existingGfaSqm: 110,
      parkingZone: 'Standard',
    });
    assert.strictEqual(sr2Small.hasStatutoryCoverageLimit, true);
    assert.strictEqual(sr2Small.coveragePct, 80);
    assert.strictEqual(sr2Small.maxCoverageSqm, 144);
    assert.strictEqual(sr2Small.secondaryDwelling?.policyReference, 'CoCT DMS Item 26(a) & Item 53');
    assert.strictEqual(sr2Small.secondaryDwelling?.maxFootprintSqm, 110);
    assert.strictEqual(sr2Small.secondaryDwelling?.maxHeightRoofM, 6.0);
    assert.strictEqual(sr2Small.secondaryDwelling?.siteCoverageCeilingPct, 80);
    assert.strictEqual(sr2Small.parkingStandard.mainDwellingBays, 1);
    assert.strictEqual(sr2Small.parkingStandard.totalBaysRequired, 2);

    const sr2Large = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'SR2',
      erfAreaSqm: 400,
      parkingZone: 'Standard',
    });
    assert.strictEqual(sr2Large.secondaryDwelling?.maxFootprintSqm, null);
    assert.strictEqual(sr2Large.parkingStandard.mainDwellingBays, 2);
    assert.strictEqual(sr2Large.parkingStandard.totalBaysRequired, 3);

    const sr2Pt2 = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'SR2',
      erfAreaSqm: 400,
      existingGfaSqm: 150,
      parkingZone: 'PT2',
    });
    assert.strictEqual(sr2Pt2.parkingStandard.totalBaysRequired, 0);
  });
});
