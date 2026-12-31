/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/SocialFacilityWorkbench.unit.test.ts
 * PURPOSE:
 *   Unit test suite verifying the ECD & Primary Clinic Siting Workbench:
 *   - CoCT DMS 2015 ECD scale tiers (<=6, 7-34, 35+) and Clinic / Medical consulting rooms pathways
 *   - Children's Act 38 of 2005 indoor (1.5 m²/child) & outdoor (2.0 m²/child) capacity math
 *   - DMS Item 137 stop-and-drop and consulting-room parking bay schedules
 *   - SANS 10400-T & CoCT Community Fire Safety By-law citation registry & fail-closed fire station lookup
 *   - Underserved-ward gap service (n < 5 suppression, industrial quarantine, Null-Island rejection, fail-closed outage)
 *   - Sealed vector PDF compliance dossier generation via dossierPdfService
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  resolveStatutoryUseName,
  isSocialFacilityQuery,
  matchSocialFacilityIntents,
} from '../dms2015RulesMatrix';
import { getStatutoryCitation } from '../statutoryCitationRegistry';
import {
  evaluateSocialFacilityCompliance,
  computeChildrensActSpaceNorms,
  SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
} from '../SocialFacilityComplianceService';
import { DevelopmentRightsService } from '../../planning/DevelopmentRightsService';
import { findNearestFireStation } from '../../infrastructure/nearestFireStationService';
import {
  assertValidWgs84Coordinate,
  computeWardGapRows,
  fetchSocialFacilityWardGapSnapshot,
} from '../../planning/socialFacilityWardGapService';
import { SpatialThresholdFailure } from '../../ZoningEnvelopeMassingService';
import { buildSocialFacilityDossierPdf } from '../../dossierPdfService';

describe('ECD & Primary Clinic Siting Workbench', () => {
  test('1. Intent aliases resolve ecd, clinic, medical consulting rooms, and consulting rooms accurately', () => {
    assert.strictEqual(resolveStatutoryUseName('ecd'), 'Place of instruction');
    assert.strictEqual(resolveStatutoryUseName('ecd centre'), 'Place of instruction');
    assert.strictEqual(resolveStatutoryUseName('clinic'), 'Clinic');
    assert.strictEqual(resolveStatutoryUseName('primary clinic'), 'Clinic');
    assert.strictEqual(resolveStatutoryUseName('medical consulting rooms'), 'Medical consulting rooms');
    assert.strictEqual(resolveStatutoryUseName('consulting rooms'), 'Medical consulting rooms');
    assert.notStrictEqual(resolveStatutoryUseName('consulting rooms'), 'Business premises');

    assert.strictEqual(isSocialFacilityQuery('primary clinic 4 rooms'), true);
    assert.strictEqual(isSocialFacilityQuery('ecd 30 children'), true);

    const co1Matches = matchSocialFacilityIntents('clinic', 'CO1');
    const clinicMatch = co1Matches.find((m) => m.statutoryUseName === 'Clinic');
    assert.ok(clinicMatch, 'Expected Clinic match on CO1');
    assert.strictEqual(clinicMatch.regulatoryStatus, 'PRIMARY_RIGHT');
  });

  test('2. SR1 parcel with 6, 15, and 40 children yields distinct DMS 2015 tiers and Children\'s Act capacities', () => {
    // 6 children -> Home child care Additional Use
    const tier6 = evaluateSocialFacilityCompliance({
      facilityType: 'ECD',
      zoningCode: 'SR1',
      parcelAreaM2: 600,
      childrenCount: 6,
      classrooms: 1,
      offices: 0,
      parkingZone: 'Standard',
    });
    assert.strictEqual(tier6.status, 'PERMITTED_ADDITIONAL');
    assert.strictEqual(tier6.applicableUseCategory, 'Home child care');
    assert.strictEqual(tier6.ecdScaleTier, 'HOME_CHILD_CARE_UP_TO_6');
    assert.ok(tier6.spaceNorms);
    assert.strictEqual(tier6.spaceNorms.requiredIndoorSqm, 9); // 6 * 1.5
    assert.strictEqual(tier6.spaceNorms.requiredOutdoorSqm, 12); // 6 * 2.0
    assert.strictEqual(tier6.spaceNorms.overallCompliant, true);

    // 15 children -> Small Place of instruction Section 42(i) Consent Use
    const tier15 = evaluateSocialFacilityCompliance({
      facilityType: 'ECD',
      zoningCode: 'SR1',
      parcelAreaM2: 600,
      childrenCount: 15,
      classrooms: 2,
      offices: 1,
      parkingZone: 'Standard',
    });
    assert.strictEqual(tier15.status, 'CONSENT_USE_REQUIRED');
    assert.strictEqual(tier15.applicableUseCategory, 'Place of instruction');
    assert.strictEqual(tier15.ecdScaleTier, 'SMALL_PLACE_OF_INSTRUCTION_7_TO_34');
    assert.ok(tier15.requiredApplication.includes('Section 42(i)'));
    assert.ok(tier15.spaceNorms);
    assert.strictEqual(tier15.spaceNorms.requiredIndoorSqm, 22.5); // 15 * 1.5
    assert.strictEqual(tier15.spaceNorms.requiredOutdoorSqm, 30); // 15 * 2.0

    // 40 children -> Large-Scale Place of instruction (35+ tier) + SDP
    const tier40 = evaluateSocialFacilityCompliance({
      facilityType: 'ECD',
      zoningCode: 'SR1',
      parcelAreaM2: 600,
      childrenCount: 40,
      classrooms: 3,
      offices: 1,
      parkingZone: 'Standard',
    });
    assert.strictEqual(tier40.status, 'LARGE_SCALE_CONSENT_REQUIRED');
    assert.strictEqual(tier40.applicableUseCategory, 'Place of instruction');
    assert.strictEqual(tier40.ecdScaleTier, 'LARGE_PLACE_OF_INSTRUCTION_35_PLUS');
    assert.ok(tier40.requiredApplication.includes('Site Development Plan'));
    assert.ok(tier40.spaceNorms);
    assert.strictEqual(tier40.spaceNorms.requiredIndoorSqm, 60); // 40 * 1.5
    assert.strictEqual(tier40.spaceNorms.requiredOutdoorSqm, 80); // 40 * 2.0
    assert.ok(
      tier40.clearanceChecklist.some((c) => c.id === 'sdp-traffic-review'),
      'Expected SDP traffic review checklist item for 35+ children',
    );
  });

  test('3. Children\'s Act 38 of 2005 capacity limits detect outdoor/indoor binding constraints', () => {
    const tightSite = computeChildrensActSpaceNorms({
      zoningCode: 'SR1',
      parcelAreaM2: 200,
      childrenCount: 50,
      indoorFloorSpaceSqmOverride: 90, // max 60 children at 1.5 m2
      outdoorPlaySpaceSqmOverride: 40, // max 20 children at 2.0 m2
    });
    assert.strictEqual(tightSite.maxIndoorChildren, 60);
    assert.strictEqual(tightSite.maxOutdoorChildren, 20);
    assert.strictEqual(tightSite.effectiveMaxChildren, 20);
    assert.strictEqual(tightSite.overallCompliant, false);
    assert.strictEqual(tightSite.limitingFactor, 'OUTDOOR_PLAY_SPACE');
  });

  test('4. DMS Item 137 parking computes Place of instruction stop-and-drop and Clinic consulting-room bays', () => {
    const ecdStd = DevelopmentRightsService.calculateSocialFacilityParking({
      useCategory: 'PLACE_OF_INSTRUCTION',
      parkingZone: 'Standard',
      learners: 45,
      classrooms: 3,
      offices: 1,
    });
    assert.strictEqual(ecdStd.stopAndDropBays, 3); // ceil(45 / 20)
    assert.strictEqual(ecdStd.staffAndClassroomBays, 4); // 3 + 1
    assert.strictEqual(ecdStd.totalBaysRequired, 7);

    const clinicStd = DevelopmentRightsService.calculateSocialFacilityParking({
      useCategory: 'CLINIC',
      parkingZone: 'Standard',
      consultingRooms: 4,
    });
    assert.strictEqual(clinicStd.ratioPerConsultingRoom, 4.0);
    assert.strictEqual(clinicStd.totalBaysRequired, 16);

    const roomsStd = DevelopmentRightsService.calculateSocialFacilityParking({
      useCategory: 'MEDICAL_CONSULTING_ROOMS',
      parkingZone: 'Standard',
      consultingRooms: 4,
    });
    assert.strictEqual(roomsStd.ratioPerConsultingRoom, 5.0);
    assert.strictEqual(roomsStd.totalBaysRequired, 20);

    const clinicPt1 = DevelopmentRightsService.calculateSocialFacilityParking({
      useCategory: 'CLINIC',
      parkingZone: 'PT1',
      consultingRooms: 4,
    });
    assert.strictEqual(clinicPt1.ratioPerConsultingRoom, 2.5);
    assert.strictEqual(clinicPt1.totalBaysRequired, 10);

    const clinicPt2 = DevelopmentRightsService.calculateSocialFacilityParking({
      useCategory: 'CLINIC',
      parkingZone: 'PT2',
      consultingRooms: 4,
    });
    assert.strictEqual(clinicPt2.totalBaysRequired, 0);
  });

  test('5. Clinic evaluation classifies primary, consent, rezoning, and fail-closed unknown zones', () => {
    const gbClinic = evaluateSocialFacilityCompliance({
      facilityType: 'CLINIC',
      zoningCode: 'GB1',
      clinicSubUse: 'Clinic',
      consultingRooms: 4,
      parkingZone: 'Standard',
    });
    assert.strictEqual(gbClinic.status, 'PERMITTED_PRIMARY');
    assert.strictEqual(gbClinic.applicableUseCategory, 'Clinic');
    assert.strictEqual(gbClinic.parking?.totalBaysRequired, 16);

    const lb1Rooms = evaluateSocialFacilityCompliance({
      facilityType: 'CLINIC',
      zoningCode: 'LB1',
      clinicSubUse: 'Medical consulting rooms',
      consultingRooms: 3,
      parkingZone: 'PT1',
    });
    assert.strictEqual(lb1Rooms.status, 'PERMITTED_PRIMARY');
    assert.strictEqual(lb1Rooms.applicableUseCategory, 'Medical consulting rooms');
    assert.strictEqual(lb1Rooms.parking?.totalBaysRequired, 8); // ceil(3 * 2.5)

    const unknown = evaluateSocialFacilityCompliance({
      facilityType: 'CLINIC',
      zoningCode: '',
      consultingRooms: 3,
    });
    assert.strictEqual(unknown.status, 'ZONING_UNAVAILABLE');
    assert.strictEqual(unknown.parking, null);
    assert.strictEqual(unknown.statutoryDisclaimer, SOCIAL_FACILITY_STATUTORY_DISCLAIMER);
  });

  test('6. SANS 10400-T citation is registered and fire station lookup fails closed on GIS outage', async () => {
    const fireCitation = getStatutoryCitation('SANS_10400_T_FIRE_SAFETY');
    assert.ok(fireCitation.fullCitation.includes('SANS 10400-T'));
    assert.ok(fireCitation.fullCitation.includes('Community Fire Safety By-law'));

    const unavailableFire = await findNearestFireStation([18.4241, -33.9249], {
      fetchImpl: (async () => {
        throw new Error('Upstream GIS down');
      }) as typeof fetch,
      nowMs: 1_760_000_000_000,
    });
    assert.strictEqual(unavailableFire.status, 'unavailable');
    assert.strictEqual(unavailableFire.distanceMeters, null);

    const evalWithOutage = evaluateSocialFacilityCompliance({
      facilityType: 'ECD',
      zoningCode: 'CO1',
      parcelAreaM2: 800,
      childrenCount: 25,
      nearestFireStation: unavailableFire,
    });
    const fireItem = evalWithOutage.clearanceChecklist.find(
      (c) => c.id === 'fire-safety-clearance',
    );
    assert.ok(fireItem);
    assert.strictEqual(fireItem.status, 'UPSTREAM_UNAVAILABLE');
    assert.ok(fireItem.citationText.includes('SANS 10400-T'));
  });

  test('7. Ward gap service enforces n < 5 suppression, industrial quarantine, Null-Island rejection, and fail-closed outage', async () => {
    assert.throws(() => assertValidWgs84Coordinate([0, 0]), SpatialThresholdFailure);

    const agg = computeWardGapRows({
      wards: [
        { wardCode: 'Ward 55', suburbName: 'KHAYELITSHA', centroid: [18.67, -34.04] },
        { wardCode: 'Ward 53', suburbName: 'EPPING INDUSTRIAL', centroid: [18.54, -33.93] },
        { wardCode: 'Ward 77', suburbName: 'TINY POCKET', centroid: [18.42, -33.94] },
      ],
      facilities: [
        {
          id: 's1',
          kind: 'school',
          name: 'Khayelitsha Primary',
          suburbOrWard: 'KHAYELITSHA',
          coordinates: [18.671, -34.041],
        },
      ],
      stressRows: [
        { suburb: 'KHAYELITSHA', propertyCount: 4500 },
        { suburb: 'EPPING INDUSTRIAL', propertyCount: 250 },
        { suburb: 'TINY POCKET', propertyCount: 3 },
      ],
    });

    const khayelitsha = agg.rows.find((r) => r.suburb === 'KHAYELITSHA');
    assert.ok(khayelitsha);
    assert.strictEqual(khayelitsha.gapTier, 'CRITICAL_GAP');
    assert.strictEqual(khayelitsha.clinicCount, 0);
    assert.strictEqual(khayelitsha.schoolCount, 1);

    const epping = agg.rows.find((r) => r.suburb === 'EPPING INDUSTRIAL');
    assert.ok(epping);
    assert.strictEqual(epping.industrialQuarantined, true);
    assert.strictEqual(epping.gapTier, 'QUARANTINED');
    assert.strictEqual(epping.clinicsPer1000Res, null);

    const tiny = agg.rows.find((r) => r.suburb === 'TINY POCKET');
    assert.ok(tiny);
    assert.strictEqual(tiny.suppressed, true);
    assert.strictEqual(tiny.suppressionReason, 'sample_below_5_suppressed');
    assert.strictEqual(tiny.gapTier, 'SUPPRESSED');
    assert.strictEqual(tiny.clinicsPer1000Res, null);

    // Fail-closed when upstream endpoints fail
    const failedSnap = await fetchSocialFacilityWardGapSnapshot({
      fetchImpl: (async () => new Response('Bad Gateway', { status: 502 })) as typeof fetch,
      nowMs: 1_760_000_000_000,
    });
    assert.strictEqual(failedSnap.provenance, 'upstream-unavailable');
    assert.strictEqual(failedSnap.rows.length, 0);
    assert.ok(failedSnap.unavailableReason);
  });

  test('8. Sealed social facility compliance dossier exports a valid vector PDF and rejects Null-Island', async () => {
    const evaluation = evaluateSocialFacilityCompliance({
      facilityType: 'ECD',
      zoningCode: 'SR1',
      parcelAreaM2: 750,
      childrenCount: 30,
      classrooms: 2,
      offices: 1,
      parkingZone: 'Standard',
      nearestFireStation: {
        status: 'available',
        name: 'Roeland Street Fire Station',
        distanceMeters: 2150,
        coordinates: [18.423, -33.929],
        source: 'City of Cape Town Open Data Portal',
        dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
        retrievedAt: '2026-12-31T06:00:00.000Z',
        unavailableReason: null,
      },
    });

    await assert.rejects(
      () =>
        buildSocialFacilityDossierPdf({
          erfNumber: '1042',
          suburb: 'Rondebosch',
          coordinates: [0, 0],
          parcelAreaM2: 750,
          evaluation,
        }),
      SpatialThresholdFailure,
    );

    const drawTexts: string[] = [];
    const pdfBytes = await buildSocialFacilityDossierPdf({
      erfNumber: '1042',
      suburb: 'Rondebosch',
      coordinates: [18.474, -33.963],
      parcelAreaM2: 750,
      evaluation,
      onLayoutAudit: (records) => {
        for (const r of records) drawTexts.push(r.text);
      },
    });

    assert.ok(pdfBytes instanceof Uint8Array);
    assert.ok(pdfBytes.byteLength > 1500, 'Expected non-trivial PDF output');
    const header = Buffer.from(pdfBytes.slice(0, 5)).toString('ascii');
    assert.strictEqual(header, '%PDF-');

    const fullText = drawTexts.join(' ');
    assert.ok(fullText.includes('Place of instruction'), 'PDF must include zoning use');
    assert.ok(fullText.includes('1.5 m2/child'), 'PDF must include indoor space norm');
    assert.ok(fullText.includes('2.0 m2/child'), 'PDF must include outdoor space norm');
    assert.ok(fullText.includes('DMS ITEM 137'), 'PDF must include DMS Item 137 parking section');
    assert.ok(fullText.includes('SANS 10400-T'), 'PDF must include SANS 10400-T citation');
    assert.ok(fullText.includes('Roeland Street Fire Station'), 'PDF must include nearest fire station');
    assert.ok(
      fullText.includes('do not constitute a formal municipal zoning certificate'),
      'PDF must include mandatory statutory disclaimer',
    );
  });
});
