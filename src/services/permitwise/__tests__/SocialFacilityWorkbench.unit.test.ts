/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/SocialFacilityWorkbench.unit.test.ts
 * PURPOSE:
 *   Comprehensive deterministic unit & contract test suite for the CapeWise
 *   ECD Centre and Primary Clinic Siting Workbench.
 *
 * RESPONSIBILITIES:
 *   - Verify SR1 parcel with 6, 15, and 40 children produces distinct DMS 2015
 *     pathways (Home child care additional right, Place of instruction small
 *     consent tier 7-34, large consent tier 35+) and exact Children's Act 38 of
 *     2005 indoor (1.5 m2/child) and outdoor (2.0 m2/child) space norms
 *   - Verify clinic, medical consulting rooms, consulting rooms, and ecd intent
 *     aliases resolve to Clinic, Medical consulting rooms, and Place of
 *     instruction (and consulting rooms no longer routes to Business premises)
 *   - Verify DMS Item 137 parking & stop-and-drop bays for Place of instruction
 *     (1 stop-and-drop per 20 learners + classroom/office bays) and Clinic /
 *     Medical consulting rooms (2.5 to 5 bays/room across Standard, PT1, PT2)
 *   - Verify fail-closed ZONING_UNAVAILABLE on empty or unrecognized zoning
 *   - Verify SANS 10400-T & Children's Act citations in statutoryCitationRegistry,
 *     findNearestFireStation integration, Null-Island rejection, and fail-closed
 *     unavailable state on HTTP 503
 *   - Verify buildWardGapRows and getSocialFacilityWardGapSnapshot enforce
 *     small-sample suppression (n < 5), industrial suburb quarantine, Null-Island
 *     rejection, and fail-closed upstream-unavailable on GIS outage
 *   - Verify buildSocialFacilityDossierPdf generates valid PDF bytes with seal
 *     code, zoning pathway, space norms, Item 137 parking, fire clearance, and
 *     mandatory statutory disclaimer
 *
 * ARCHITECTURE ROLE:
 *   Automated unit & contract test discovered by npm run test:discover.
 * ============================================================
 */

import assert from 'node:assert';
import {
  getDmsZoningRules,
  isSocialFacilityQuery,
  matchLandUseIntent,
  matchSocialFacilityIntents,
  SOCIAL_FACILITY_STATUTORY_USES,
} from '@/services/permitwise/dms2015RulesMatrix.ts';
import {
  CHILDRENS_ACT_INDOOR_SQM_PER_CHILD,
  CHILDRENS_ACT_OUTDOOR_SQM_PER_CHILD,
  evaluateSocialFacilityCompliance,
  SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
} from '@/services/permitwise/SocialFacilityComplianceService.ts';
import { DevelopmentRightsService } from '@/services/planning/DevelopmentRightsService.ts';
import { STATUTORY_CITATION_REGISTRY } from '@/services/permitwise/statutoryCitationRegistry.ts';
import {
  findNearestFireStation,
} from '@/services/infrastructure/nearestFireStationService.ts';
import {
  buildWardGapRows,
  getSocialFacilityWardGapSnapshot,
  resetWardGapCache,
} from '@/services/socialFacilityWardGapService.ts';
import { SpatialThresholdFailure } from '@/services/ZoningEnvelopeMassingService.ts';
import { buildSocialFacilityDossierPdf } from '@/services/dossierPdfService.ts';

console.log('--- Running ECD & Primary Clinic Siting Workbench Unit & Contract Tests ---');

async function runTests() {
  // 1. SR1 parcel with 6, 15, and 40 children -> distinct DMS 2015 pathways + exact Children's Act space norms
  {
    // 1a. 6 children on SR1 (500 m2) -> Home child care (Additional use right)
    const ecd6 = evaluateSocialFacilityCompliance({
      zoningCode: 'SR1',
      facilityType: 'ecd',
      parcelAreaM2: 500,
      childCount: 6,
      classrooms: 1,
      offices: 1,
      parkingZone: 'Standard',
    });

    assert.strictEqual(ecd6.status, 'PERMITTED_ADDITIONAL', '6 children on SR1 must be PERMITTED_ADDITIONAL');
    assert.strictEqual(ecd6.applicableUseCategory, 'Home child care');
    assert.strictEqual(ecd6.ecdScaleTier, 'HOME_CHILD_CARE_LE_6');
    assert.ok(ecd6.spaceNorms !== null, 'ECD evaluation must include Children\'s Act space norms');
    assert.strictEqual(ecd6.spaceNorms!.indoorSqmPerChild, CHILDRENS_ACT_INDOOR_SQM_PER_CHILD);
    assert.strictEqual(ecd6.spaceNorms!.outdoorSqmPerChild, CHILDRENS_ACT_OUTDOOR_SQM_PER_CHILD);
    assert.strictEqual(ecd6.spaceNorms!.requiredIndoorSqm, 9, '6 children * 1.5 m2 = 9 m2');
    assert.strictEqual(ecd6.spaceNorms!.requiredOutdoorSqm, 12, '6 children * 2.0 m2 = 12 m2');
    assert.strictEqual(ecd6.spaceNorms!.overallCompliant, true);
    assert.strictEqual(ecd6.parking?.baseDwellingBays, 2, 'Standard Home child care has 2 base dwelling bays');
    assert.strictEqual(ecd6.parking?.stopAndDropBays, 1, 'Standard Home child care has 1 visitor stop-and-drop bay');
    assert.strictEqual(ecd6.parking?.totalBaysRequired, 3, 'Standard Home child care totals 3 bays (2 dwelling + 1 stop-and-drop)');
    assert.ok(ecd6.statutoryDisclaimer.includes('not constitute a formal municipal zoning certificate'));

    // 1b. 15 children on SR1 (500 m2) -> Place of instruction (Small ECD 7-34 consent tier)
    const ecd15 = evaluateSocialFacilityCompliance({
      zoningCode: 'SR1',
      facilityType: 'ecd',
      parcelAreaM2: 500,
      childCount: 15,
      classrooms: 2,
      offices: 1,
      parkingZone: 'Standard',
    });

    assert.strictEqual(ecd15.status, 'CONSENT_USE_REQUIRED', '15 children on SR1 must require Consent Use');
    assert.strictEqual(ecd15.applicableUseCategory, 'Place of instruction');
    assert.strictEqual(ecd15.ecdScaleTier, 'SMALL_ECD_7_TO_34');
    assert.match(ecd15.requiredApplication, /7[-–]34/, 'Required application must reference 7-34 small ECD tier');
    assert.strictEqual(ecd15.spaceNorms!.requiredIndoorSqm, 22.5, '15 * 1.5 = 22.5 m2');
    assert.strictEqual(ecd15.spaceNorms!.requiredOutdoorSqm, 30, '15 * 2.0 = 30 m2');
    // Canonical Item 137: ceil(15/20)=1 stop-and-drop + ceil(15/20)=1 staff/classroom bay = 2 bays
    assert.strictEqual(ecd15.parking?.stopAndDropBays, 1);
    assert.strictEqual(ecd15.parking?.staffOrPractitionerBays, 1);
    assert.strictEqual(ecd15.parking?.classroomBays, 1);
    assert.strictEqual(ecd15.parking?.officeBays, 0);
    assert.strictEqual(ecd15.parking?.totalBaysRequired, 2);

    // 1c. 40 children on SR1 (500 m2) -> Place of instruction (Large ECD 35+ consent tier)
    const ecd40 = evaluateSocialFacilityCompliance({
      zoningCode: 'SR1',
      facilityType: 'ecd',
      parcelAreaM2: 500,
      childCount: 40,
      classrooms: 3,
      offices: 1,
      parkingZone: 'Standard',
    });

    assert.strictEqual(ecd40.status, 'CONSENT_USE_REQUIRED', '40 children on SR1 must require Consent Use');
    assert.strictEqual(ecd40.applicableUseCategory, 'Place of instruction');
    assert.strictEqual(ecd40.ecdScaleTier, 'LARGE_ECD_35_PLUS');
    assert.ok(ecd40.requiredApplication.includes('35+'), 'Required application must reference 35+ large ECD tier');
    assert.notStrictEqual(ecd15.requiredApplication, ecd40.requiredApplication, '15 vs 40 children must yield distinct pathway text');
    assert.strictEqual(ecd40.spaceNorms!.requiredIndoorSqm, 60, '40 * 1.5 = 60 m2');
    assert.strictEqual(ecd40.spaceNorms!.requiredOutdoorSqm, 80, '40 * 2.0 = 80 m2');
    // Canonical Item 137: ceil(40/20)=2 stop-and-drop + ceil(40/20)=2 staff/classroom = 4 bays
    assert.strictEqual(ecd40.parking?.stopAndDropBays, 2);
    assert.strictEqual(ecd40.parking?.staffOrPractitionerBays, 2);
    assert.strictEqual(ecd40.parking?.totalBaysRequired, 4);

    // 1d. Tight parcel space-norm deficit check (explicit overrides)
    const ecdDeficit = evaluateSocialFacilityCompliance({
      zoningCode: 'CO1',
      facilityType: 'ecd',
      parcelAreaM2: 120,
      childCount: 40,
      availableIndoorSqmOverride: 45, // max 30 children
      availableOutdoorSqmOverride: 50, // max 25 children
    });

    assert.strictEqual(ecdDeficit.status, 'PERMITTED_PRIMARY', 'Place of instruction is primary in CO1');
    assert.strictEqual(ecdDeficit.spaceNorms!.maxChildrenByIndoor, 30);
    assert.strictEqual(ecdDeficit.spaceNorms!.maxChildrenByOutdoor, 25);
    assert.strictEqual(ecdDeficit.spaceNorms!.maxCompliantChildren, 25);
    assert.strictEqual(ecdDeficit.spaceNorms!.indoorCompliant, false);
    assert.strictEqual(ecdDeficit.spaceNorms!.outdoorCompliant, false);
    assert.strictEqual(ecdDeficit.spaceNorms!.overallCompliant, false);
    assert.strictEqual(ecdDeficit.spaceNorms!.limitingFactor, 'both');

    console.log('✓ 1. SR1 6/15/40 child ECD pathways and Children\'s Act 1.5/2.0 m² space norms passed');
  }

  // 2. Clinic & consulting room intent aliases + DMS zones + Item 137 parking
  {
    assert.strictEqual(isSocialFacilityQuery('primary clinic in Observatory'), true);
    assert.strictEqual(isSocialFacilityQuery('medical consulting rooms'), true);
    assert.strictEqual(isSocialFacilityQuery('consulting rooms'), true);
    assert.strictEqual(isSocialFacilityQuery('open an ECD creche'), true);
    assert.strictEqual(isSocialFacilityQuery('warehouse logistics hub'), false);

    const clinicIntent = matchLandUseIntent('primary clinic', 'CO1');
    assert.strictEqual(clinicIntent?.statutoryUseName, 'Clinic', 'clinic must resolve to Clinic');

    const medIntent = matchLandUseIntent('medical consulting rooms', 'GB1');
    assert.strictEqual(
      medIntent?.statutoryUseName,
      'Medical consulting rooms',
      'medical consulting rooms must resolve to Medical consulting rooms',
    );

    const consultIntent = matchLandUseIntent('consulting rooms', 'GB1');
    assert.strictEqual(
      consultIntent?.statutoryUseName,
      'Medical consulting rooms',
      'consulting rooms must resolve to Medical consulting rooms (not Business premises)',
    );
    assert.notStrictEqual(
      consultIntent?.statutoryUseName,
      'Business premises',
      'consulting rooms must NOT resolve to generic Business premises',
    );

    const ecdIntent = matchLandUseIntent('ecd centre', 'SR1');
    assert.strictEqual(
      ecdIntent?.statutoryUseName,
      'Place of instruction',
      'ecd centre must resolve to Place of instruction',
    );

    const matchedSocial = matchSocialFacilityIntents('ECD and medical consulting rooms', 'MU1');
    assert.ok(matchedSocial.some((m) => m.statutoryUseName === 'Place of instruction'));
    assert.ok(matchedSocial.some((m) => m.statutoryUseName === 'Medical consulting rooms'));
    assert.ok(SOCIAL_FACILITY_STATUTORY_USES.includes('Clinic'));

    // Verify CO1, LB2, GB1, MU1, SR1 zoning classification for Clinic & Medical consulting rooms
    const co1Clinic = evaluateSocialFacilityCompliance({
      zoningCode: 'CO1',
      facilityType: 'clinic',
      parcelAreaM2: 800,
      consultingRooms: 4,
      parkingZone: 'Standard',
    });
    assert.strictEqual(co1Clinic.status, 'PERMITTED_PRIMARY', 'Clinic is primary in CO1');
    assert.strictEqual(co1Clinic.parking?.ratioPerConsultingRoom, 4, 'Standard Clinic ratio = 4 bays/room');
    assert.strictEqual(co1Clinic.parking?.totalBaysRequired, 16, '4 rooms * 4 bays = 16 bays');

    const gb1MedRooms = evaluateSocialFacilityCompliance({
      zoningCode: 'GB1',
      facilityType: 'medical_consulting_rooms',
      parcelAreaM2: 600,
      consultingRooms: 3,
      parkingZone: 'Standard',
    });
    assert.strictEqual(gb1MedRooms.status, 'PERMITTED_PRIMARY', 'Medical consulting rooms is primary in GB1');
    assert.strictEqual(gb1MedRooms.parking?.ratioPerConsultingRoom, 5, 'Standard Medical consulting rooms ratio = 5 bays/room');
    assert.strictEqual(gb1MedRooms.parking?.totalBaysRequired, 15, '3 rooms * 5 bays = 15 bays');

    // PT1 / PT2 reductions
    const pt1Clinic = DevelopmentRightsService.calculateSocialFacilityParking({
      useCategory: 'CLINIC',
      consultingRooms: 4,
      parkingZone: 'PT1',
    });
    assert.strictEqual(pt1Clinic.ratioPerConsultingRoom, 2.5);
    assert.strictEqual(pt1Clinic.totalBaysRequired, 10, '4 rooms * 2.5 PT1 bays = 10 bays');

    const pt2Clinic = DevelopmentRightsService.calculateSocialFacilityParking({
      useCategory: 'CLINIC',
      consultingRooms: 4,
      parkingZone: 'PT2',
    });
    assert.strictEqual(pt2Clinic.ratioPerConsultingRoom, 0);
    assert.strictEqual(pt2Clinic.totalBaysRequired, 0, 'PT2 carries zero off-street minimum');

    const pt1Med = DevelopmentRightsService.calculateSocialFacilityParking({
      useCategory: 'MEDICAL_CONSULTING_ROOMS',
      consultingRooms: 3,
      parkingZone: 'PT1',
    });
    assert.strictEqual(pt1Med.ratioPerConsultingRoom, 2.5);
    assert.strictEqual(pt1Med.totalBaysRequired, 8, 'ceil(3 * 2.5) = 8 bays');

    const pt2Ecd = DevelopmentRightsService.calculateSocialFacilityParking({
      useCategory: 'PLACE_OF_INSTRUCTION',
      learners: 40,
      classrooms: 3,
      offices: 1,
      parkingZone: 'PT2',
    });
    assert.strictEqual(pt2Ecd.stopAndDropBays, 0, 'PT2 carries zero statutory off-street minimum');
    assert.strictEqual(pt2Ecd.classroomBays, 0, 'PT2 exempts classroom off-street bays');
    assert.strictEqual(pt2Ecd.totalBaysRequired, 0);

    // SR1 Clinic requires rezoning (neither primary, additional, nor consent on SR1)
    const sr1Clinic = evaluateSocialFacilityCompliance({
      zoningCode: 'SR1',
      facilityType: 'clinic',
      parcelAreaM2: 600,
      consultingRooms: 2,
    });
    assert.strictEqual(sr1Clinic.status, 'REZONING_REQUIRED', 'Clinic on SR1 must require rezoning');

    // Verify GR1 includes Clinic and Medical consulting rooms in consentUses in DMS schedule
    const gr1Rules = getDmsZoningRules('GR1');
    assert.ok(gr1Rules.consentUses.some((u) => u.useName === 'Clinic'), 'GR1 must list Clinic in consentUses');
    assert.ok(
      gr1Rules.consentUses.some((u) => u.useName === 'Medical consulting rooms'),
      'GR1 must list Medical consulting rooms in consentUses',
    );

    console.log('✓ 2. Intent aliases, DMS 2015 clinic zones, and Item 137 parking (Standard/PT1/PT2) passed');
  }

  // 3. Fail-closed ZONING_UNAVAILABLE on empty or unrecognized zoning
  {
    for (const badZone of ['', '   ', null, undefined, 'UNKNOWN_XYZ']) {
      const res = evaluateSocialFacilityCompliance({
        zoningCode: badZone,
        facilityType: 'ecd',
        parcelAreaM2: 500,
        childCount: 15,
      });
      assert.strictEqual(res.status, 'ZONING_UNAVAILABLE', `Zoning "${String(badZone)}" must fail closed`);
      assert.strictEqual(res.spaceNorms, null, 'ZONING_UNAVAILABLE must not fabricate space norms');
      assert.strictEqual(res.parking, null, 'ZONING_UNAVAILABLE must not fabricate parking bays');
      assert.strictEqual(res.applicableUseCategory, 'None');
    }
    console.log('✓ 3. Fail-closed ZONING_UNAVAILABLE on absent/unrecognized zoning passed');
  }

  // 4. SANS 10400-T & Children's Act citations + findNearestFireStation integration & fail-closed outage
  {
    const fireCitation = STATUTORY_CITATION_REGISTRY.SANS_10400_T_FIRE_SAFETY;
    assert.ok(fireCitation, 'SANS_10400_T_FIRE_SAFETY must be registered');
    assert.ok(fireCitation.fullCitation.includes('SANS 10400-T'));
    assert.ok(fireCitation.fullCitation.includes('Community Fire Safety By-law'));

    const childrensCitation = STATUTORY_CITATION_REGISTRY.CHILDRENS_ACT_PARTIAL_CARE;
    assert.ok(childrensCitation, 'CHILDRENS_ACT_PARTIAL_CARE must be registered');
    assert.ok(childrensCitation.fullCitation.includes('Children\'s Act 38 of 2005'));

    // Null Island [0, 0] rejected without network call
    const nullIslandFire = await findNearestFireStation([0, 0]);
    assert.strictEqual(nullIslandFire.status, 'unavailable');
    assert.strictEqual(nullIslandFire.unavailableReason, 'invalid_coordinates');
    assert.strictEqual(nullIslandFire.distanceMeters, null);

    // Mock live GeoJSON response returns nearest fire station with geodesic distance
    const mockOkFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4233, -33.9258] },
              properties: { FIRE_STN_NAME: 'Roeland Street Fire Station' },
            },
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.485, -33.96] },
              properties: { FIRE_STN_NAME: 'Wynberg Fire Station' },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const liveFire = await findNearestFireStation([18.424, -33.925], {
      fetchImpl: mockOkFetch,
      nowMs: 1_700_000_000_000,
    });
    assert.strictEqual(liveFire.status, 'available');
    assert.strictEqual(liveFire.name, 'Roeland Street Fire Station');
    assert.ok(
      typeof liveFire.distanceMeters === 'number' && liveFire.distanceMeters > 0 && liveFire.distanceMeters < 500,
      'Roeland Street station should be within 500m of test coordinate',
    );

    // Fail-closed on HTTP 503 outage (advance nowMs > 6h TTL so cache expires)
    const mock503Fetch: typeof fetch = async () =>
      new Response('Service Unavailable', { status: 503 });
    const outageFire = await findNearestFireStation([18.424, -33.925], {
      fetchImpl: mock503Fetch,
      nowMs: 1_700_000_000_000 + 7 * 60 * 60 * 1000,
    });
    assert.strictEqual(outageFire.status, 'unavailable');
    assert.strictEqual(outageFire.name, null);
    assert.strictEqual(outageFire.distanceMeters, null);
    assert.strictEqual(outageFire.unavailableReason, 'http_503');

    console.log('✓ 4. SANS 10400-T citations and nearest fire station live + fail-closed outage passed');
  }

  // 5. Underserved-ward gap service: n < 5 suppression, industrial quarantine, Null Island, fail-closed outage
  {
    const rows = buildWardGapRows([
      {
        wardId: 'WARD-10',
        wardName: 'Ward 10 — Khayelitsha',
        suburbName: 'KHAYELITSHA',
        centroid: [18.675, -34.04],
        residentialProperties: 5000,
        healthFacilityCount: 0,
        schoolCount: 1,
      },
      {
        wardId: 'WARD-SMALL',
        wardName: 'Ward 99 — Tiny Hamlet',
        suburbName: 'TINY HAMLET',
        centroid: [18.45, -33.93],
        residentialProperties: 3, // n < 5 -> suppressed
        healthFacilityCount: 0,
        schoolCount: 0,
      },
      {
        wardId: 'WARD-IND',
        wardName: 'Ward 53 — Epping Industrial',
        suburbName: 'EPPING INDUSTRIAL',
        centroid: [18.545, -33.93],
        residentialProperties: 120,
        healthFacilityCount: 0,
        schoolCount: 0,
      },
    ]);

    const khayelitsha = rows.find((r) => r.wardId === 'WARD-10');
    assert.ok(khayelitsha, 'Valid residential ward must be present');
    assert.strictEqual(khayelitsha!.gapTier, 'CRITICAL_GAP');
    assert.strictEqual(khayelitsha!.suppressed, false);
    assert.strictEqual(khayelitsha!.industrialQuarantined, false);

    const small = rows.find((r) => r.wardId === 'WARD-SMALL');
    assert.ok(small, 'Small-sample ward row must be marked suppressed');
    assert.strictEqual(small!.suppressed, true);
    assert.strictEqual(small!.suppressionReason, 'sample_below_5_suppressed');
    assert.strictEqual(small!.gapTier, 'SUPPRESSED');
    assert.strictEqual(small!.clinicsPer1000Homes, null, 'Suppressed row must not expose density rate');

    const industrial = rows.find((r) => r.wardId === 'WARD-IND');
    assert.ok(industrial, 'Industrial suburb row must be marked quarantined');
    assert.strictEqual(industrial!.industrialQuarantined, true);
    assert.strictEqual(industrial!.gapTier, 'QUARANTINED');
    assert.strictEqual(industrial!.clinicsPer1000Homes, null, 'Quarantined row must not expose density rate');

    // Null Island [0, 0] must throw SpatialThresholdFailure
    assert.throws(
      () =>
        buildWardGapRows([
          {
            wardId: 'WARD-ZERO',
            wardName: 'Null Island',
            suburbName: 'NULL',
            centroid: [0, 0],
            residentialProperties: 100,
            healthFacilityCount: 0,
            schoolCount: 0,
          },
        ]),
      SpatialThresholdFailure,
      'Null-Island [0, 0] ward centroid must throw SpatialThresholdFailure',
    );

    // Fail-closed on upstream GIS outage
    resetWardGapCache();
    const failFetch: typeof fetch = async () => new Response('Bad Gateway', { status: 502 });
    const outageSnapshot = await getSocialFacilityWardGapSnapshot(
      { facilityFocus: 'all' },
      { fetchImpl: failFetch, nowMs: 1_700_001_000_000 },
    );
    assert.strictEqual(outageSnapshot.provenance, 'upstream-unavailable');
    assert.deepStrictEqual(outageSnapshot.rows, [], 'Outage snapshot must return empty rows with zero fabricated data');
    assert.ok(outageSnapshot.unavailableReason && outageSnapshot.unavailableReason.length > 0);

    console.log('✓ 5. Ward gap service small-sample suppression, industrial quarantine, and fail-closed outage passed');
  }

  // 6. Sealed Social Facility Compliance Dossier PDF export
  {
    const evaluation = evaluateSocialFacilityCompliance({
      zoningCode: 'SR1',
      facilityType: 'ecd',
      parcelAreaM2: 650,
      childCount: 20,
      classrooms: 2,
      offices: 1,
      parkingZone: 'Standard',
    });

    const drawnTexts: string[] = [];
    const pdfBytes = await buildSocialFacilityDossierPdf({
      erfNumber: '14820',
      suburb: 'Observatory',
      coordinates: [18.4721, -33.9378],
      parcelAreaM2: 650,
      evaluation,
      fireStation: {
        status: 'available',
        name: 'Salt River Fire Station',
        distanceMeters: 1450,
        coordinates: [18.46, -33.928],
        source: 'City of Cape Town Open Data Portal',
        dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
        retrievedAt: '2026-12-31T10:00:00.000Z',
        unavailableReason: null,
      },
      onLayoutAudit: (records) => {
        for (const rec of records) {
          drawnTexts.push(rec.text);
        }
      },
    });

    assert.ok(pdfBytes instanceof Uint8Array && pdfBytes.length > 1000, 'PDF must be non-empty Uint8Array');
    const header = new TextDecoder().decode(pdfBytes.slice(0, 5));
    assert.strictEqual(header, '%PDF-', 'Output must be a valid PDF document');

    const fullText = drawnTexts.join('\n');
    assert.ok(fullText.includes('ERF 14820'), 'PDF must include ERF number');
    assert.ok(fullText.includes('SEAL CODE: CW-'), 'PDF must include deterministic seal code');
    assert.ok(fullText.includes('Place of instruction'), 'PDF must include DMS 2015 applicable use');
    assert.ok(fullText.includes('CHILDREN\'S ACT'), 'PDF must include Children\'s Act space norms section');
    assert.ok(fullText.includes('ITEM 137'), 'PDF must include DMS Item 137 parking section');
    assert.ok(fullText.includes('Salt River Fire Station'), 'PDF must include nearest fire station');
    assert.ok(
      fullText.includes('not constitute a formal municipal zoning certificate'),
      'PDF must include mandatory statutory disclaimer',
    );
    assert.ok(!/§\d+/.test(fullText), 'PDF must contain zero internal governance markers');

    // Null Island [0, 0] must be rejected by PDF builder
    await assert.rejects(
      () =>
        buildSocialFacilityDossierPdf({
          erfNumber: '999',
          suburb: 'Null Island',
          coordinates: [0, 0],
          parcelAreaM2: 500,
          evaluation,
        }),
      /Null Island|EPSG:4326/i,
      'buildSocialFacilityDossierPdf must reject Null-Island [0, 0] coordinates',
    );

    // Sanity check statutory disclaimer export
    assert.ok(SOCIAL_FACILITY_STATUTORY_DISCLAIMER.includes('City Health certificate'));
    assert.ok(SOCIAL_FACILITY_STATUTORY_DISCLAIMER.includes('fire-safety certificate'));

    // 6b. Primary-right 40-child ECD & 13-room clinic on CO1/GB1/MU1 include advisory notices & deduction assumptions in PDF
    const gb1Clinic13 = evaluateSocialFacilityCompliance({
      zoningCode: 'GB1',
      facilityType: 'clinic',
      parcelAreaM2: 800,
      consultingRooms: 13,
      parkingZone: 'Standard',
    });
    assert.strictEqual(gb1Clinic13.status, 'PERMITTED_PRIMARY');
    assert.ok(gb1Clinic13.advisoryNotices.length > 0, '13-room clinic on GB1 must emit advisory review notice');

    const clinicPdfTexts: string[] = [];
    await buildSocialFacilityDossierPdf({
      erfNumber: '22001',
      suburb: 'Sea Point',
      coordinates: [18.389, -33.917],
      parcelAreaM2: 800,
      evaluation: gb1Clinic13,
      onLayoutAudit: (records) => {
        for (const rec of records) {
          clinicPdfTexts.push(rec.text);
        }
      },
    });
    const clinicPdfFull = clinicPdfTexts.join('\n');
    assert.ok(clinicPdfFull.includes('PERMITTED PRIMARY'), 'PDF must report PERMITTED PRIMARY for 13-room GB1 clinic');
    assert.ok(clinicPdfFull.includes('Advisory Review'), 'PDF must include advisory operational review notice');
    assert.ok(clinicPdfFull.includes('52 bay'), 'PDF must include unified 52-bay DMS Item 137 schedule (13 * 4)');

    // 6c. Verify 500 m2 GR4 erf single-storey vs multi-storey floor basis & parking deduction
    const gr4Single = evaluateSocialFacilityCompliance({
      zoningCode: 'GR4',
      facilityType: 'ecd',
      parcelAreaM2: 500,
      childCount: 15,
      parkingZone: 'Standard',
      floorBasis: 'single_storey',
    });
    const gr4Multi = evaluateSocialFacilityCompliance({
      zoningCode: 'GR4',
      facilityType: 'ecd',
      parcelAreaM2: 500,
      childCount: 15,
      parkingZone: 'Standard',
      floorBasis: 'multi_storey',
    });
    assert.strictEqual(gr4Single.spaceNorms!.floorBasis, 'single_storey');
    assert.strictEqual(gr4Single.spaceNorms!.maxChildrenByIndoor, 150, 'GR4 500m2: 300m2 footprint * 0.75 = 225m2 / 1.5 = 150');
    assert.strictEqual(gr4Single.spaceNorms!.parkingDeductionM2, 50, '2 bays * 25m2/bay = 50m2 deducted');
    assert.strictEqual(gr4Single.spaceNorms!.maxChildrenByOutdoor, 75, '(200m2 yard - 50m2 parking) = 150m2 / 2.0 = 75');
    assert.strictEqual(gr4Multi.spaceNorms!.floorBasis, 'multi_storey');
    assert.strictEqual(gr4Multi.spaceNorms!.maxChildrenByIndoor, 375, 'GR4 500m2: 750m2 GFA * 0.75 = 562.5m2 / 1.5 = 375');
    assert.strictEqual(gr4Multi.spaceNorms!.maxChildrenByOutdoor, 75, 'Outdoor yard unaffected by multi-storey floor basis');

    console.log('✓ 6. Sealed Social Facility Compliance Dossier PDF export and guardrails passed');
  }

  console.log('ALL ECD & PRIMARY CLINIC SITING WORKBENCH TESTS PASSED');
}

runTests().catch((err) => {
  console.error('SocialFacilityWorkbench unit tests failed:', err);
  process.exit(1);
});
