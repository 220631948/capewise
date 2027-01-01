/**
 * ============================================================
 * FILE: src/services/planning/__tests__/aviationAirspaceScreening.unit.test.ts
 * PURPOSE:
 *   Unit and regression test suite for Cape Town SACAA Part 139 OLS,
 *   registered helipad obstacle cones, SACAA Part 101 RPAS zones,
 *   PlanningScreeningService (SACAA-OLS-05 / SACAA-HELIPAD-06),
 *   ZoningEnvelopeMassingService OLS capping + helipad consent flags,
 *   StatutoryHardBlockerService aviation adapter, and mapLayerRegistry
 *   airspace layers.
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite executed by `npm run test:discover`.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AVIATION_OLS_SURFACES_GEOJSON,
  CAPE_TOWN_AERODROMES,
  CAPE_TOWN_AVIATION_CATALOG_VERSION,
  CAPE_TOWN_HELIPADS,
  RPAS_RESTRICTION_ZONES_GEOJSON,
} from '../../../data/capeTownAviationCatalog';
import {
  AviationAirspaceScreeningService,
  STANDARD_RPAS_MAX_AGL_M,
} from '../AviationAirspaceScreeningService';
import { PlanningScreeningService } from '../PlanningScreeningService';
import { calculateStatutoryBulk } from '../../ZoningEnvelopeMassingService';
import { StatutoryHardBlockerService } from '../../permitwise/StatutoryHardBlockerService';
import { getStatutoryCitation } from '../../permitwise/statutoryCitationRegistry';
import { getLayer, getLayersByCategory } from '../../../registry/mapLayerRegistry';
import { isValidLngLat, NULL_ISLAND_EPSILON_1E4 } from '../../../utils/coordinateGuards';

describe('AviationAirspaceScreeningService — SACAA Part 139 OLS & Part 101 RPAS', () => {
  test('computes deterministic OLS ceiling AMSL near FACT (Inner Horizontal & Approach)', () => {
    // 1.5 km east of FACT ARP (inside 4 km IHS: 46 + 45 = 91.0 m AMSL)
    const res = AviationAirspaceScreeningService.screenParcel({
      coordinates: [18.618, -33.9648],
      groundElevationAmslM: 42.0,
      proposedHeightM: 55.0,
      zoningCode: 'GB6',
    });

    assert.strictEqual(res.catalogVersion, CAPE_TOWN_AVIATION_CATALOG_VERSION);
    assert.strictEqual(res.ols.governingSurface?.aerodromeCode, 'FACT');
    assert.strictEqual(res.ols.governingOlsCeilingAmslM, 91.0);
    assert.strictEqual(res.ols.effectiveAglCapM, 49.0);
    assert.strictEqual(res.ols.proposedTopAmslM, 97.0);
    assert.strictEqual(res.ols.verdict, 'OLS_BREACH');
    assert.strictEqual(res.overallVerdict, 'CONSTRAINT_IDENTIFIED');
    assert.strictEqual(res.rpas.zoneClass, 'AERODROME_EXCLUSION_10KM');
    assert.ok(res.advisoryDisclaimer.includes('SACAA'));
  });

  test('detects tower crane height breaching FACT OLS even when building height is compliant', () => {
    const res = AviationAirspaceScreeningService.screenParcel({
      coordinates: [18.618, -33.9648],
      groundElevationAmslM: 42.0,
      proposedHeightM: 30.0, // 72m AMSL (below 91m IHS)
      proposedCraneHeightM: 55.0, // 97m AMSL (breaches 91m IHS)
    });

    assert.strictEqual(res.governingProposedHeightM, 55.0);
    assert.strictEqual(res.ols.verdict, 'OLS_BREACH');
    assert.strictEqual(res.ols.requiresSacaaAtnsNotice, true);
  });

  test('computes deterministic OLS ceilings near FAYP, FAWN, and FASH', () => {
    const faypRes = AviationAirspaceScreeningService.screenParcel({
      coordinates: [18.512, -33.9006], // ~1.4 km east of FAYP ARP (15.5 + 45 = 60.5 m AMSL)
      groundElevationAmslM: 18.0,
      proposedHeightM: 45.0, // 63.0 m AMSL > 60.5 m
    });
    assert.strictEqual(faypRes.ols.governingSurface?.aerodromeCode, 'FAYP');
    assert.strictEqual(faypRes.ols.governingOlsCeilingAmslM, 60.5);
    assert.strictEqual(faypRes.ols.verdict, 'OLS_BREACH');

    const fawnRes = AviationAirspaceScreeningService.screenParcel({
      coordinates: [18.745, -33.7694], // ~1.05 km east of FAWN ARP (122 + 45 = 167.0 m AMSL)
      groundElevationAmslM: 120.0,
      proposedHeightM: 20.0, // 140 m AMSL < 167 m
    });
    assert.strictEqual(fawnRes.ols.governingSurface?.aerodromeCode, 'FAWN');
    assert.strictEqual(fawnRes.ols.governingOlsCeilingAmslM, 167.0);
    assert.strictEqual(fawnRes.ols.verdict, 'WITHIN_OLS_LIMITS');

    const fashRes = AviationAirspaceScreeningService.screenParcel({
      coordinates: [18.832, -33.9806], // ~0.93 km east of FASH ARP (90 + 45 = 135.0 m AMSL)
      groundElevationAmslM: 92.0,
      proposedHeightM: 48.0, // 140 m AMSL > 135 m
    });
    assert.strictEqual(fashRes.ols.governingSurface?.aerodromeCode, 'FASH');
    assert.strictEqual(fashRes.ols.governingOlsCeilingAmslM, 135.0);
    assert.strictEqual(fashRes.ols.verdict, 'OLS_BREACH');
  });

  test('evaluates CBD registered helipad obstacle cone breach and proximity review', () => {
    // 120 m from Cape Town Foreshore Commercial Helistop (HEL-CTICC, elev 12.0 m AMSL, 8% cone)
    const res = AviationAirspaceScreeningService.screenParcel({
      coordinates: [18.4275, -33.9154],
      groundElevationAmslM: 10.0,
      proposedHeightM: 45.0, // 55 m AMSL breaches ~20.6 m AMSL cone
      zoningCode: 'GB7',
    });

    assert.strictEqual(res.helipad.verdict, 'HELIPAD_CONE_BREACH');
    assert.strictEqual(res.helipad.governingHelipad?.code, 'HEL-CTICC');
    assert.strictEqual(res.helipad.zoningAllowsHelipadConsent, true);
    assert.strictEqual(res.overallVerdict, 'CONSTRAINT_IDENTIFIED');
  });

  test('classifies SACAA Part 101 RPAS zones including standard 120m AGL outside exclusion buffers', () => {
    // Noordhoek / Kommetjie coast — inside Cape Town bbox, >10km from all 4 aerodromes and outside helipad/park buffers
    const standardRes = AviationAirspaceScreeningService.screenParcel({
      coordinates: [18.355, -34.125],
      groundElevationAmslM: 25.0,
      proposedHeightM: 10.0,
    });
    assert.strictEqual(standardRes.rpas.zoneClass, 'STANDARD_PART_101_120M_AGL');
    assert.strictEqual(standardRes.rpas.maxOperationalAglM, STANDARD_RPAS_MAX_AGL_M);
    assert.strictEqual(standardRes.overallVerdict, 'WITHIN_LIMITS');

    // Table Mountain National Park restricted polygon
    const parkRes = AviationAirspaceScreeningService.screenParcel({
      coordinates: [18.41, -33.965],
      groundElevationAmslM: 650.0,
      proposedHeightM: 5.0,
    });
    assert.strictEqual(parkRes.rpas.zoneClass, 'RESTRICTED_AIRSPACE');
    assert.strictEqual(parkRes.rpas.maxOperationalAglM, 0);
  });

  test('fails closed to UNKNOWN_COVERAGE when ground elevation AMSL is missing, coords invalid, or outside coverage', () => {
    // Missing ground elevation AMSL
    const missingElev = AviationAirspaceScreeningService.screenParcel({
      coordinates: [18.618, -33.9648],
      groundElevationAmslM: null,
      proposedHeightM: 20.0,
    });
    assert.strictEqual(missingElev.overallVerdict, 'UNKNOWN_COVERAGE');
    assert.strictEqual(missingElev.ols.verdict, 'UNKNOWN_COVERAGE');
    assert.strictEqual(missingElev.helipad.verdict, 'UNKNOWN_COVERAGE');
    assert.ok(missingElev.unknownCoverageReason?.includes('UNKNOWN_COVERAGE'));

    // Origin [0, 0] rejected
    const originCoords = AviationAirspaceScreeningService.screenParcel({
      coordinates: [0, 0],
      groundElevationAmslM: 20.0,
      proposedHeightM: 10.0,
    });
    assert.strictEqual(originCoords.overallVerdict, 'UNKNOWN_COVERAGE');
    assert.strictEqual(originCoords.rpas.zoneClass, 'UNKNOWN_COVERAGE');

    // Outside modeled Cape Town coverage (Johannesburg)
    const outsideCoverage = AviationAirspaceScreeningService.screenParcel({
      coordinates: [28.0473, -26.2041],
      groundElevationAmslM: 1753.0,
      proposedHeightM: 10.0,
    });
    assert.strictEqual(outsideCoverage.overallVerdict, 'UNKNOWN_COVERAGE');
    assert.strictEqual(outsideCoverage.ols.verdict, 'UNKNOWN_COVERAGE');
    assert.strictEqual(outsideCoverage.rpas.zoneClass, 'UNKNOWN_COVERAGE');
  });
});

describe('PlanningScreeningService — SACAA-OLS-05 and SACAA-HELIPAD-06 integration', () => {
  test('emits SACAA-OLS-05 and SACAA-HELIPAD-06 alongside MPBL-HEIGHT-02', () => {
    const assessment = PlanningScreeningService.evaluateProposal(
      {
        id: 'erf-fact-corridor',
        erfNumber: '8801',
        zoning: 'GB7',
        areaSqm: 2000,
        center: { lng: 18.618, lat: -33.9648 },
      } as any,
      {
        proposedLandUse: 'Commercial High-Rise with Rooftop Helistop',
        estimatedFloorAreaM2: 10000,
        proposedHeightM: 55.0,
        groundElevationAmslM: 42.0,
        parkingBaysProvided: 80,
      },
    );

    const heightRule = assessment.ruleEvaluations.find((r) => r.ruleId === 'MPBL-HEIGHT-02');
    const olsRule = assessment.ruleEvaluations.find((r) => r.ruleId === 'SACAA-OLS-05');
    const helipadRule = assessment.ruleEvaluations.find((r) => r.ruleId === 'SACAA-HELIPAD-06');

    assert.ok(heightRule, 'MPBL-HEIGHT-02 must be present');
    assert.strictEqual(heightRule.status, 'clear', '55m is within GB7 60m DMS limit');
    assert.ok(olsRule, 'SACAA-OLS-05 must be present');
    assert.strictEqual(olsRule.status, 'constraint_identified', '97m AMSL breaches 91m FACT IHS');
    assert.ok(helipadRule, 'SACAA-HELIPAD-06 must be present');
    assert.strictEqual(helipadRule.status, 'review_required', 'GB7 Helistop consent use flagged');
    assert.strictEqual(assessment.overallStatus, 'constraint_identified');
    assert.strictEqual(assessment.datasetVersions.aviation_catalog, CAPE_TOWN_AVIATION_CATALOG_VERSION);
  });

  test('never returns clear when ground elevation AMSL is missing inside OLS corridor or explicitly null', () => {
    const assessment = PlanningScreeningService.evaluateProposal(
      {
        id: 'erf-no-elev',
        erfNumber: '4021',
        zoning: 'GB5',
        areaSqm: 1200,
        center: { lng: 18.618, lat: -33.9648 },
      } as any,
      {
        proposedLandUse: 'Commercial',
        estimatedFloorAreaM2: 600,
        proposedHeightM: 20.0,
        groundElevationAmslM: null,
        parkingBaysProvided: 12,
      },
    );

    const olsRule = assessment.ruleEvaluations.find((r) => r.ruleId === 'SACAA-OLS-05');
    assert.strictEqual(olsRule?.status, 'insufficient_data');
    assert.notStrictEqual(assessment.overallStatus, 'clear');
  });
});

describe('ZoningEnvelopeMassingService — OLS effective height cap & helipad consent uses', () => {
  test('reports tighter of DMS and OLS height caps and flags Helipad/Helistop zones', () => {
    // GB7 DMS limit is 60.0m, but near FACT IHS (91.0m AMSL) at 46.0m ground elevation, OLS AGL cap is 45.0m
    const bulk = calculateStatutoryBulk({
      parcelAreaM2: 2000,
      zoningCode: 'GB7',
      groundElevationAmslM: 46.0,
      coordinates: [18.618, -33.9648],
    });

    assert.strictEqual(bulk.maxPermissibleHeightMeters, 60.0);
    assert.strictEqual(bulk.aviationOlsCeilingAmslM, 91.0);
    assert.strictEqual(bulk.effectiveHeightCapMeters, 45.0);
    assert.strictEqual(bulk.isAviationHeightCapped, true);
    assert.strictEqual(bulk.helipadConsentRequired, true);
    assert.ok(bulk.helipadConsentUseLabels?.includes('Helistop'));

    // Verify all 5 required helipad consent zones: GB5, GB6, GB7, MU3, CO2
    for (const code of ['GB5', 'GB6', 'GB7', 'MU3', 'CO2']) {
      const zoneBulk = calculateStatutoryBulk({
        parcelAreaM2: 1500,
        zoningCode: code,
      });
      assert.strictEqual(zoneBulk.helipadConsentRequired, true, `${code} must flag helipad consent`);
    }

    // SR1 does not list Helipad/Helistop
    const sr1Bulk = calculateStatutoryBulk({ parcelAreaM2: 500, zoningCode: 'SR1' });
    assert.strictEqual(sr1Bulk.helipadConsentRequired, false);
  });
});

describe('StatutoryHardBlockerService — aviation sub-screener adapter & citations', () => {
  test('wires aviationScreener OLS breach, conditional review, and UNKNOWN_COVERAGE fail-closed', () => {
    assert.ok(getStatutoryCitation('SACAA_PART_139_OLS').fullCitation.includes('Part 139'));
    assert.ok(getStatutoryCitation('SACAA_PART_139_HELIPORT').fullCitation.includes('Subpart 3'));
    assert.ok(getStatutoryCitation('SACAA_PART_101_RPAS').fullCitation.includes('Part 101'));

    const fatalAssessment = StatutoryHardBlockerService.evaluate('C0160000000088010000000000', {
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
      isHeritageProtected: false,
      isCoastalHazardZone: false,
      isFloodLineHazard: false,
      subScreeners: {
        aviationScreener: {
          verdict: 'OLS_BREACH',
          governingSurface: 'FACT Inner Horizontal Surface',
          governingFacilityCode: 'FACT',
          olsCeilingAmslM: 91.0,
          proposedTopAmslM: 97.0,
        },
      },
    });
    assert.strictEqual(fatalAssessment.verdict, 'AUTHORITATIVE_FATAL_BLOCKER');
    assert.strictEqual(fatalAssessment.scoreCap, 25);
    assert.ok(
      fatalAssessment.findings.some((f) => f.key === 'AVIATION_OLS_BREACH' && f.active),
    );

    const unknownAssessment = StatutoryHardBlockerService.evaluate('C0160000000088010000000000', {
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
      isHeritageProtected: false,
      isCoastalHazardZone: false,
      isFloodLineHazard: false,
      subScreeners: {
        aviationScreener: {
          verdict: 'UNKNOWN_COVERAGE',
        },
      },
    });
    assert.strictEqual(unknownAssessment.verdict, 'INSUFFICIENT_EVIDENCE');
  });
});

describe('Map Layer Registry & EPSG:4326 Geometry Catalog Invariants', () => {
  test('registers aviation_ols_surfaces and rpas_restriction_zones default-off under risk category', () => {
    const olsLayer = getLayer('aviation_ols_surfaces');
    const rpasLayer = getLayer('rpas_restriction_zones');

    assert.ok(olsLayer, 'aviation_ols_surfaces must exist in mapLayerRegistry');
    assert.ok(rpasLayer, 'rpas_restriction_zones must exist in mapLayerRegistry');

    assert.strictEqual(olsLayer.category, 'risk');
    assert.strictEqual(rpasLayer.category, 'risk');
    assert.strictEqual(olsLayer.defaultVisible, false);
    assert.strictEqual(olsLayer.visible, false);
    assert.strictEqual(rpasLayer.defaultVisible, false);
    assert.strictEqual(rpasLayer.visible, false);

    const riskIds = getLayersByCategory('risk').map((l) => l.id);
    assert.ok(riskIds.includes('aviation_ols_surfaces'));
    assert.ok(riskIds.includes('rpas_restriction_zones'));
  });

  test('catalog aerodromes, helipads, and generated GeoJSON overlays satisfy EPSG:4326 [lng, lat] bounds', () => {
    assert.strictEqual(CAPE_TOWN_AERODROMES.length, 4);
    assert.ok(CAPE_TOWN_HELIPADS.length >= 6);
    assert.ok(AVIATION_OLS_SURFACES_GEOJSON.features.length > 0);
    assert.ok(RPAS_RESTRICTION_ZONES_GEOJSON.features.length > 0);

    for (const fc of [AVIATION_OLS_SURFACES_GEOJSON, RPAS_RESTRICTION_ZONES_GEOJSON]) {
      for (const feat of fc.features) {
        assert.strictEqual(feat.geometry.type, 'Polygon');
        for (const ring of feat.geometry.coordinates) {
          for (const [lng, lat] of ring) {
            assert.ok(
              isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4),
              `Invalid coordinate [${lng}, ${lat}] in ${feat.properties.id}`,
            );
            assert.ok(lng > 17.5 && lng < 19.8, `Cape Town longitude expected, got ${lng}`);
            assert.ok(lat < -33.0 && lat > -35.0, `Cape Town latitude expected, got ${lat}`);
          }
        }
      }
    }
  });
});
