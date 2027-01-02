/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/socialUseCapacityScreener.unit.test.ts
 * PURPOSE:
 *   Unit and contract tests for PermitWise social use (ECD / Crèche and
 *   Primary Clinic / Medical Consulting Rooms) compliance, capacity, and
 *   DMS Item 137 parking rules.
 *
 * RESPONSIBILITIES:
 *   - Verify intent aliases for ecd, clinic, and medical consulting rooms
 *     resolve to statutory social uses (never Business premises)
 *   - Verify ConsentPrerequisiteService evaluates children (<=6, 7-34, 35+)
 *     and consulting_rooms scale conditions across SR1, GR, LB, GB, MU, CO1/CO2
 *   - Verify calculateSocialFacilityCapacity indoor (1.5 m²/child) and outdoor
 *     (2.0 m²/child) calculations, capacity warning triggers, and EPSG:4326 /
 *     Null-Island [0, 0] geometry rejection
 *   - Verify DevelopmentRightsService.calculateSocialUseParking DMS Item 137
 *     bay formulas for Place of instruction, Clinic, and Medical consulting rooms
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for PermitWise social-facility compliance screening.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/permitwise/dms2015RulesMatrix
 *   - @/services/permitwise/ConsentPrerequisiteService
 *   - @/services/ZoningEnvelopeMassingService
 *   - @/services/planning/DevelopmentRightsService
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Polygon } from 'geojson';
import {
  classifyEcdChildCountTier,
  matchLandUseIntent,
} from '@/services/permitwise/dms2015RulesMatrix';
import {
  ConsentPrerequisiteService,
  extractScaleFromQuery,
} from '@/services/permitwise/ConsentPrerequisiteService';
import { evaluateSocialFacilityCompliance } from '@/services/permitwise/SocialFacilityComplianceService';
import {
  calculateSocialFacilityCapacity,
  DEFAULT_ECD_NET_INDOOR_USABLE_RATIO,
  ECD_MIN_INDOOR_SQM_PER_CHILD,
  ECD_MIN_OUTDOOR_SQM_PER_CHILD,
  PARKING_AND_DRIVEWAY_SQM_PER_BAY,
  SpatialBoundaryFailure,
  SpatialThresholdFailure,
  ZoningEnvelopeMassingService,
} from '@/services/ZoningEnvelopeMassingService';
import { DevelopmentRightsService } from '@/services/planning/DevelopmentRightsService';

const SAMPLE_SG26 = 'C01600070000102900000';

describe('PermitWise Social Use Intent Aliases & Tier Classification', () => {
  test('resolves ecd, clinic, and medical consulting rooms without mapping to Business premises', () => {
    const ecdMatch = matchLandUseIntent('ecd centre', 'SR1');
    assert.ok(ecdMatch, 'ecd must resolve');
    assert.strictEqual(ecdMatch.statutoryUseName, 'Place of instruction');

    const clinicMatch = matchLandUseIntent('primary clinic', 'LB1');
    assert.ok(clinicMatch, 'clinic must resolve');
    assert.strictEqual(clinicMatch.statutoryUseName, 'Clinic');
    assert.notStrictEqual(clinicMatch.statutoryUseName, 'Business premises');

    const medRoomsMatch = matchLandUseIntent('medical consulting rooms', 'LB1');
    assert.ok(medRoomsMatch, 'medical consulting rooms must resolve');
    assert.strictEqual(medRoomsMatch.statutoryUseName, 'Medical consulting rooms');
    assert.notStrictEqual(medRoomsMatch.statutoryUseName, 'Business premises');

    const consultingRoomsMatch = matchLandUseIntent('consulting rooms', 'GB1');
    assert.ok(consultingRoomsMatch, 'consulting rooms must resolve');
    assert.strictEqual(consultingRoomsMatch.statutoryUseName, 'Medical consulting rooms');
    assert.notStrictEqual(consultingRoomsMatch.statutoryUseName, 'Business premises');
  });

  test('classifies ECD child counts into <=6, 7-34, and 35+ tiers', () => {
    assert.strictEqual(classifyEcdChildCountTier(6), 'HOME_CHILD_CARE_UP_TO_6');
    assert.strictEqual(classifyEcdChildCountTier(7), 'MEDIUM_ECD_7_TO_34');
    assert.strictEqual(classifyEcdChildCountTier(15), 'MEDIUM_ECD_7_TO_34');
    assert.strictEqual(classifyEcdChildCountTier(34), 'MEDIUM_ECD_7_TO_34');
    assert.strictEqual(classifyEcdChildCountTier(35), 'LARGE_ECD_35_PLUS');
    assert.strictEqual(classifyEcdChildCountTier(40), 'LARGE_ECD_35_PLUS');
  });

  test('extractScaleFromQuery extracts children, learners, consulting rooms, and practitioners', () => {
    assert.deepStrictEqual(extractScaleFromQuery('creche 15 children'), { children: 15 });
    assert.deepStrictEqual(extractScaleFromQuery('ecd 40 learners'), { children: 40 });
    assert.deepStrictEqual(extractScaleFromQuery('clinic 4 consulting rooms'), {
      consulting_rooms: 4,
    });
    assert.deepStrictEqual(extractScaleFromQuery('medical consulting rooms 6 practitioners'), {
      consulting_rooms: 6,
    });
  });

  test('extractScaleFromQuery handles adversarial repeated-digit input without polynomial backtracking', () => {
    const adversarial = `${'0'.repeat(40_000)}x`;
    const startedAt = performance.now();
    const result = extractScaleFromQuery(adversarial);
    const elapsedMs = performance.now() - startedAt;
    assert.strictEqual(result, undefined);
    assert.ok(elapsedMs < 100, `Expected linear-time evaluation (<100ms), got ${elapsedMs.toFixed(2)}ms`);
  });
});

describe('ConsentPrerequisiteService Cross-Tier Social Use Evaluation', () => {
  const service = new ConsentPrerequisiteService();

  test('evaluates SR1 ECD thresholds for 6, 15, and 40 children deterministically', () => {
    const sixChildren = service.evaluatePrerequisites({
      sg26: SAMPLE_SG26,
      zoningCode: 'SR1',
      canonicalUse: 'Place of instruction',
      scale: { children: 6 },
    });
    assert.strictEqual(sixChildren.primaryVerdict, 'ADDITIONAL_USE');
    assert.strictEqual(sixChildren.concept.resolvedStatutoryUse, 'Home child care');
    assert.strictEqual(sixChildren.conditionAssessment, 'SATISFIED');

    const fifteenChildren = service.evaluatePrerequisites({
      sg26: SAMPLE_SG26,
      zoningCode: 'SR1',
      canonicalUse: 'Place of instruction',
      scale: { children: 15 },
    });
    assert.strictEqual(fifteenChildren.primaryVerdict, 'CONSENT_REQUIRED');
    assert.strictEqual(fifteenChildren.concept.resolvedStatutoryUse, 'Place of instruction');
    assert.strictEqual(fifteenChildren.conditionAssessment, 'SATISFIED');

    const fortyChildren = service.evaluatePrerequisites({
      sg26: SAMPLE_SG26,
      zoningCode: 'SR1',
      canonicalUse: 'Place of instruction',
      scale: { children: 40 },
    });
    assert.strictEqual(fortyChildren.primaryVerdict, 'CONSENT_REQUIRED');
    assert.strictEqual(fortyChildren.conditionAssessment, 'EXCEEDED');
    assert.ok(
      fortyChildren.pathways.some((p) => p.verdict === 'DEPARTURE_REQUIRED'),
      '35+ children on SR1 must emit a scale departure pathway alongside consent'
    );
  });

  test('evaluates children and consulting_rooms across GR, LB, GB, MU, CO1, and CO2 zones', () => {
    // GR2: Clinic consent up to 4 rooms, exceeded at 6 rooms
    const gr2ClinicOk = service.evaluatePrerequisites({
      sg26: SAMPLE_SG26,
      zoningCode: 'GR2',
      canonicalUse: 'Clinic',
      scale: { consulting_rooms: 4 },
    });
    assert.strictEqual(gr2ClinicOk.primaryVerdict, 'CONSENT_REQUIRED');
    assert.strictEqual(gr2ClinicOk.conditionAssessment, 'SATISFIED');

    const gr2ClinicExceeded = service.evaluatePrerequisites({
      sg26: SAMPLE_SG26,
      zoningCode: 'GR2',
      canonicalUse: 'Clinic',
      scale: { consulting_rooms: 6 },
    });
    assert.strictEqual(gr2ClinicExceeded.primaryVerdict, 'CONSENT_REQUIRED');
    assert.strictEqual(gr2ClinicExceeded.conditionAssessment, 'EXCEEDED');

    // LB1: Medical consulting rooms primary up to 6 rooms, departure above 6
    const lb1MedOk = service.evaluatePrerequisites({
      sg26: SAMPLE_SG26,
      zoningCode: 'LB1',
      canonicalUse: 'Medical consulting rooms',
      scale: { consulting_rooms: 4 },
    });
    assert.strictEqual(lb1MedOk.primaryVerdict, 'PRIMARY_RIGHT');
    assert.strictEqual(lb1MedOk.conditionAssessment, 'SATISFIED');

    const lb1MedExceeded = service.evaluatePrerequisites({
      sg26: SAMPLE_SG26,
      zoningCode: 'LB1',
      canonicalUse: 'Medical consulting rooms',
      scale: { consulting_rooms: 8 },
    });
    assert.strictEqual(lb1MedExceeded.primaryVerdict, 'DEPARTURE_REQUIRED');
    assert.strictEqual(lb1MedExceeded.conditionAssessment, 'EXCEEDED');

    // GB1: Clinic primary right preserved at 15 rooms with advisory review notice (not Section 42(b) departure)
    const gb1ClinicOk = service.evaluatePrerequisites({
      sg26: SAMPLE_SG26,
      zoningCode: 'GB1',
      canonicalUse: 'Clinic',
      scale: { consulting_rooms: 10 },
    });
    assert.strictEqual(gb1ClinicOk.primaryVerdict, 'PRIMARY_RIGHT');
    assert.strictEqual(gb1ClinicOk.conditionAssessment, 'SATISFIED');
    assert.strictEqual(gb1ClinicOk.advisoryNotices, undefined);

    const gb1ClinicLarge = service.evaluatePrerequisites({
      sg26: SAMPLE_SG26,
      zoningCode: 'GB1',
      canonicalUse: 'Clinic',
      scale: { consulting_rooms: 15 },
    });
    assert.strictEqual(gb1ClinicLarge.primaryVerdict, 'PRIMARY_RIGHT');
    assert.strictEqual(gb1ClinicLarge.conditionAssessment, 'SATISFIED');
    assert.ok(
      Array.isArray(gb1ClinicLarge.advisoryNotices) && gb1ClinicLarge.advisoryNotices.length > 0,
      '15-room clinic on GB1 must emit advisory operational review notice while preserving PRIMARY_RIGHT'
    );

    // MU1: Place of instruction primary right preserved at 40 children with advisory review notice
    const mu1EcdOk = service.evaluatePrerequisites({
      sg26: SAMPLE_SG26,
      zoningCode: 'MU1',
      canonicalUse: 'Place of instruction',
      scale: { children: 20 },
    });
    assert.strictEqual(mu1EcdOk.primaryVerdict, 'PRIMARY_RIGHT');
    assert.strictEqual(mu1EcdOk.conditionAssessment, 'SATISFIED');
    assert.strictEqual(mu1EcdOk.advisoryNotices, undefined);

    const mu1EcdLarge = service.evaluatePrerequisites({
      sg26: SAMPLE_SG26,
      zoningCode: 'MU1',
      canonicalUse: 'Place of instruction',
      scale: { children: 40 },
    });
    assert.strictEqual(mu1EcdLarge.primaryVerdict, 'PRIMARY_RIGHT');
    assert.strictEqual(mu1EcdLarge.conditionAssessment, 'SATISFIED');
    assert.ok(
      Array.isArray(mu1EcdLarge.advisoryNotices) && mu1EcdLarge.advisoryNotices.length > 0,
      '40-child ECD on MU1 must emit advisory operational review notice while preserving PRIMARY_RIGHT'
    );

    // CO1 / CO2: Clinic primary right
    const co1Clinic = service.evaluatePrerequisites({
      sg26: SAMPLE_SG26,
      zoningCode: 'CO1',
      canonicalUse: 'Clinic',
      scale: { consulting_rooms: 10 },
    });
    assert.strictEqual(co1Clinic.primaryVerdict, 'PRIMARY_RIGHT');
    assert.strictEqual(co1Clinic.conditionAssessment, 'SATISFIED');

    const co2Clinic = service.evaluatePrerequisites({
      sg26: SAMPLE_SG26,
      zoningCode: 'CO2',
      canonicalUse: 'Clinic',
      scale: { consulting_rooms: 18 },
    });
    assert.strictEqual(co2Clinic.primaryVerdict, 'PRIMARY_RIGHT');
    assert.strictEqual(co2Clinic.conditionAssessment, 'SATISFIED');
  });
});

describe('ZoningEnvelopeMassingService Social Facility Capacity & Spatial Validation', () => {
  test('calculates indoor (1.5 m²/child) and outdoor (2.0 m²/child) capacities deterministically with net-usable & parking deductions', () => {
    assert.strictEqual(ECD_MIN_INDOOR_SQM_PER_CHILD, 1.5);
    assert.strictEqual(ECD_MIN_OUTDOOR_SQM_PER_CHILD, 2.0);
    assert.strictEqual(DEFAULT_ECD_NET_INDOOR_USABLE_RATIO, 0.75);
    assert.strictEqual(PARKING_AND_DRIVEWAY_SQM_PER_BAY, 25);

    // 100 m² SR1 parcel (Item 22 <=200 m² band: 80% coverage -> 80 m² footprint, 20 m² open yard)
    // Default single-storey + 0.75 net indoor ratio -> 60 m² usable indoor -> floor(60 / 1.5) = 40
    // With 0 parking bays deducted -> 20 m² open yard -> floor(20 / 2.0) = 10
    const result = ZoningEnvelopeMassingService.calculateSocialFacilityCapacity({
      parcelAreaM2: 100,
      zoningCode: 'SR1',
      requestedChildren: 30,
    });

    assert.strictEqual(result.floorBasis, 'single_storey');
    assert.strictEqual(result.usableIndoorAreaM2, 60);
    assert.strictEqual(result.maxIndoorChildren, 40);
    assert.strictEqual(result.maxOutdoorChildren, 10);
    assert.strictEqual(result.maxRecommendedChildren, 10);
    assert.strictEqual(result.exceedsIndoorCapacity, false);
    assert.strictEqual(result.exceedsOutdoorCapacity, true);
    assert.strictEqual(result.hasCapacityWarning, true);
    assert.ok(result.warningMessage && result.warningMessage.includes('2.0'));
    assert.ok(result.assumptionsSummary.includes('75%'));

    // 500 m² GR4 parcel: single-storey (300 m² * 0.75 = 225 m² -> 150) vs multi-storey (750 m² * 0.75 = 562.5 m² -> 375)
    // With 2 off-street bays deducted (50 m²), open yard drops from 200 m² to 150 m² -> 75 outdoor children
    const gr4Single = calculateSocialFacilityCapacity({
      parcelAreaM2: 500,
      zoningCode: 'GR4',
      requestedChildren: 15,
      floorBasis: 'single_storey',
      requiredParkingBays: 2,
    });
    assert.strictEqual(gr4Single.maxIndoorChildren, 150);
    assert.strictEqual(gr4Single.parkingDeductionM2, 50);
    assert.strictEqual(gr4Single.usableOutdoorPlayAreaM2, 150);
    assert.strictEqual(gr4Single.maxOutdoorChildren, 75);

    const gr4Multi = calculateSocialFacilityCapacity({
      parcelAreaM2: 500,
      zoningCode: 'GR4',
      requestedChildren: 15,
      floorBasis: 'multi_storey',
      requiredParkingBays: 2,
    });
    assert.strictEqual(gr4Multi.maxIndoorChildren, 375);
    assert.strictEqual(gr4Multi.maxOutdoorChildren, 75);

    // 500 m² SR1 parcel easily fits 15 children
    const largeOk = calculateSocialFacilityCapacity({
      parcelAreaM2: 500,
      zoningCode: 'SR1',
      requestedChildren: 15,
      requiredParkingBays: 2,
    });
    assert.strictEqual(largeOk.hasCapacityWarning, false);
    assert.strictEqual(largeOk.warningMessage, null);
  });

  test('preserves WGS84 EPSG:4326 validation and rejects Null-Island [0, 0] geometry', () => {
    const nullIslandPoly: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [0.001, 0],
          [0.001, 0.001],
          [0, 0.001],
          [0, 0],
        ],
      ],
    };

    assert.throws(
      () =>
        calculateSocialFacilityCapacity({
          parcelAreaM2: 500,
          zoningCode: 'SR1',
          requestedChildren: 15,
          geometry: nullIslandPoly,
        }),
      SpatialThresholdFailure
    );

    const outOfBoundsPoly: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [181, -33.9],
          [181.1, -33.9],
          [181.1, -33.91],
          [181, -33.91],
          [181, -33.9],
        ],
      ],
    };

    assert.throws(
      () =>
        calculateSocialFacilityCapacity({
          parcelAreaM2: 500,
          zoningCode: 'SR1',
          requestedChildren: 15,
          geometry: outOfBoundsPoly,
        }),
      SpatialBoundaryFailure
    );

    const validCapeTownPoly: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [18.465, -33.985],
          [18.4655, -33.985],
          [18.4655, -33.9855],
          [18.465, -33.9855],
          [18.465, -33.985],
        ],
      ],
    };

    const validResult = calculateSocialFacilityCapacity({
      parcelAreaM2: 500,
      zoningCode: 'SR1',
      requestedChildren: 15,
      geometry: validCapeTownPoly,
    });
    assert.strictEqual(validResult.hasCapacityWarning, false);
  });
});

describe('DevelopmentRightsService DMS Item 137 Social Use Parking', () => {
  test('computes Place of instruction stop-and-drop (1 per 20 learners) across Standard, PT1, PT2', () => {
    const std15 = DevelopmentRightsService.calculateSocialUseParking({
      useCategory: 'PLACE_OF_INSTRUCTION',
      unitCount: 15,
      parkingZone: 'Standard',
    });
    assert.strictEqual(std15.stopAndDropBays, 1);
    assert.strictEqual(std15.staffOrPractitionerBays, 1);
    assert.strictEqual(std15.totalBaysRequired, 2);

    const std40 = DevelopmentRightsService.calculateSocialUseParking({
      useCategory: 'PLACE_OF_INSTRUCTION',
      unitCount: 40,
      parkingZone: 'Standard',
    });
    assert.strictEqual(std40.stopAndDropBays, 2);
    assert.strictEqual(std40.staffOrPractitionerBays, 2);
    assert.strictEqual(std40.totalBaysRequired, 4);

    const pt2 = DevelopmentRightsService.calculateSocialUseParking({
      useCategory: 'PLACE_OF_INSTRUCTION',
      unitCount: 40,
      parkingZone: 'PT2',
    });
    assert.strictEqual(pt2.totalBaysRequired, 0);
  });

  test('computes Clinic and Medical consulting rooms practitioner bays (2.5-5 bays/room)', () => {
    const clinicStd = DevelopmentRightsService.calculateSocialUseParking({
      useCategory: 'CLINIC',
      unitCount: 4,
      parkingZone: 'Standard',
    });
    assert.strictEqual(clinicStd.totalBaysRequired, 16); // 4 bays/room * 4

    const clinicPt1 = DevelopmentRightsService.calculateSocialUseParking({
      useCategory: 'CLINIC',
      unitCount: 4,
      parkingZone: 'PT1',
    });
    assert.strictEqual(clinicPt1.totalBaysRequired, 10); // 2.5 bays/room * 4

    const medStd = DevelopmentRightsService.calculateSocialUseParking({
      useCategory: 'MEDICAL_CONSULTING_ROOMS',
      unitCount: 4,
      parkingZone: 'Standard',
    });
    assert.strictEqual(medStd.totalBaysRequired, 20); // 5 bays/room * 4

    const medPt1 = DevelopmentRightsService.calculateSocialUseParking({
      useCategory: 'MEDICAL_CONSULTING_ROOMS',
      unitCount: 4,
      parkingZone: 'PT1',
    });
    assert.strictEqual(medPt1.totalBaysRequired, 10); // 2.5 bays/room * 4

    const medPt2 = DevelopmentRightsService.calculateSocialUseParking({
      useCategory: 'MEDICAL_CONSULTING_ROOMS',
      unitCount: 4,
      parkingZone: 'PT2',
    });
    assert.strictEqual(medPt2.totalBaysRequired, 0);
  });

  test('maintains 100% parity between calculateSocialFacilityParking and deprecated calculateSocialUseParking across Standard, PT1, PT2', () => {
    const zones = ['Standard', 'PT1', 'PT2'] as const;

    for (const parkingZone of zones) {
      for (const learners of [0, 6, 15, 34, 40, 65]) {
        const canonical = DevelopmentRightsService.calculateSocialFacilityParking({
          useCategory: 'PLACE_OF_INSTRUCTION',
          learners,
          parkingZone,
        });
        const legacy = DevelopmentRightsService.calculateSocialUseParking({
          useCategory: 'PLACE_OF_INSTRUCTION',
          unitCount: learners,
          parkingZone,
        });
        assert.strictEqual(canonical.stopAndDropBays, legacy.stopAndDropBays);
        assert.strictEqual(canonical.staffOrPractitionerBays, legacy.staffOrPractitionerBays);
        assert.strictEqual(canonical.totalBaysRequired, legacy.totalBaysRequired);
      }

      for (const useCategory of ['CLINIC', 'MEDICAL_CONSULTING_ROOMS'] as const) {
        for (const rooms of [1, 4, 13, 15]) {
          const canonical = DevelopmentRightsService.calculateSocialFacilityParking({
            useCategory,
            consultingRooms: rooms,
            parkingZone,
          });
          const legacy = DevelopmentRightsService.calculateSocialUseParking({
            useCategory,
            unitCount: rooms,
            parkingZone,
          });
          assert.strictEqual(canonical.stopAndDropBays, legacy.stopAndDropBays);
          assert.strictEqual(canonical.staffOrPractitionerBays, legacy.staffOrPractitionerBays);
          assert.strictEqual(canonical.totalBaysRequired, legacy.totalBaysRequired);
        }
      }
    }
  });
});

describe('Cross-Screener Statutory Verdict & Capacity Parity Across All DMS Zones', () => {
  const prereqService = new ConsentPrerequisiteService();

  const verdictMap: Record<string, string> = {
    PRIMARY_RIGHT: 'PERMITTED_PRIMARY',
    ADDITIONAL_USE: 'PERMITTED_ADDITIONAL',
    CONSENT_REQUIRED: 'CONSENT_USE_REQUIRED',
    DEPARTURE_REQUIRED: 'DEPARTURE_REQUIRED',
    REZONING_REQUIRED: 'REZONING_REQUIRED',
    INSUFFICIENT_EVIDENCE: 'ZONING_UNAVAILABLE',
  };

  test('verifies matching verdicts and advisory notices across SR1, SR2, GR1-GR6, LB1-LB2, CO1-CO2, GB1-GB7, and MU1-MU3', () => {
    const allZones = [
      'SR1', 'SR2',
      'GR1', 'GR2', 'GR3', 'GR4', 'GR5', 'GR6',
      'LB1', 'LB2',
      'CO1', 'CO2',
      'GB1', 'GB2', 'GB3', 'GB4', 'GB5', 'GB6', 'GB7',
      'MU1', 'MU2', 'MU3',
    ];
    const primaryLargeZones = new Set([
      'CO1', 'CO2',
      'GB1', 'GB2', 'GB3', 'GB4', 'GB5', 'GB6', 'GB7',
      'MU1', 'MU2', 'MU3',
    ]);

    for (const zoningCode of allZones) {
      // 40-child ECD
      const prereqEcd = prereqService.evaluatePrerequisites({
        sg26: SAMPLE_SG26,
        zoningCode,
        canonicalUse: 'Place of instruction',
        scale: { children: 40 },
      });
      const unifiedEcd = evaluateSocialFacilityCompliance({
        sg26: SAMPLE_SG26,
        zoningCode,
        facilityType: 'ecd',
        parcelAreaM2: 500,
        childCount: 40,
        parkingZone: 'Standard',
      });
      assert.strictEqual(
        unifiedEcd.status,
        verdictMap[prereqEcd.primaryVerdict],
        `ECD 40-child verdict mismatch on ${zoningCode}`
      );
      assert.deepStrictEqual(
        unifiedEcd.advisoryNotices,
        prereqEcd.advisoryNotices ?? [],
        `ECD 40-child advisory notice mismatch on ${zoningCode}`
      );
      if (primaryLargeZones.has(zoningCode)) {
        assert.strictEqual(unifiedEcd.status, 'PERMITTED_PRIMARY', `${zoningCode} must be PERMITTED_PRIMARY for 40-child ECD`);
        assert.ok(unifiedEcd.advisoryNotices.length > 0, `${zoningCode} must emit advisory review notice for 40-child ECD`);
      }

      // 13-room Clinic
      const prereqClinic = prereqService.evaluatePrerequisites({
        sg26: SAMPLE_SG26,
        zoningCode,
        canonicalUse: 'Clinic',
        scale: { consulting_rooms: 13 },
      });
      const unifiedClinic = evaluateSocialFacilityCompliance({
        sg26: SAMPLE_SG26,
        zoningCode,
        facilityType: 'clinic',
        parcelAreaM2: 800,
        consultingRooms: 13,
        parkingZone: 'Standard',
      });
      assert.strictEqual(
        unifiedClinic.status,
        verdictMap[prereqClinic.primaryVerdict],
        `Clinic 13-room verdict mismatch on ${zoningCode}`
      );
      assert.deepStrictEqual(
        unifiedClinic.advisoryNotices,
        prereqClinic.advisoryNotices ?? [],
        `Clinic 13-room advisory notice mismatch on ${zoningCode}`
      );
      if (primaryLargeZones.has(zoningCode)) {
        assert.strictEqual(unifiedClinic.status, 'PERMITTED_PRIMARY', `${zoningCode} must be PERMITTED_PRIMARY for 13-room clinic`);
        if (zoningCode !== 'CO2') {
          assert.ok(unifiedClinic.advisoryNotices.length > 0, `${zoningCode} must emit advisory review notice for 13-room clinic`);
        }
      }
    }
  });
});
