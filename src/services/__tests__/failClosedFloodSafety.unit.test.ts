/**
 * ============================================================
 * FILE: src/services/__tests__/failClosedFloodSafety.unit.test.ts
 * PURPOSE:
 *   Unit and regression test suite verifying the fail-closed flood safety
 *   patch across riskService, FloodWaterTableRiskCard, floodRiskTool,
 *   EnvironmentalHazardService, StatutoryHardBlockerService, and
 *   ClimateResilienceService.
 *
 * RESPONSIBILITIES:
 *   - Verify H1: evaluateFloodAndWaterTableRisk evaluates coordinates when
 *     floodHazardArea is omitted and fails closed as Unverified when both
 *     are missing; FloodWaterTableRiskCard renders Unverified / Unknown
 *     instead of green Outside Floodline.
 *   - Verify H2: floodRiskTool False Bay coordinates match Muizenberg,
 *     Strandfontein, and Gordon's Bay within 1 km, and floodIndexFromVerdict
 *     never maps UNKNOWN to LOW.
 *   - Verify H3: ClimateResilienceService derives riverine flood and coastal
 *     storm surge ratings spatially and reaches High Risk (55+) and Critical
 *     Exposure (75+) for intersecting statutory hazards.
 *   - Verify H4: EnvironmentalHazardService empty-dataset guard returns
 *     UNKNOWN, and toBlockerContext maps flood_1_50 and preserves UNKNOWN.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/server
 *   - @/services/riskService
 *   - @/components/map/drawer/FloodWaterTableRiskCard
 *   - @/agent-core/tools/floodRisk
 *   - @/services/spatial/EnvironmentalHazardService
 *   - @/services/spatial/EnvironmentalHazardRepository
 *   - @/services/permitwise/StatutoryHardBlockerService
 *   - @/services/planning/ClimateResilienceService
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { evaluateFloodAndWaterTableRisk } from '@/services/riskService';
import { FloodWaterTableRiskCard } from '@/components/map/drawer/FloodWaterTableRiskCard';
import {
  COASTLINE_POINTS,
  floodIndexFromVerdict,
  floodRiskTool,
} from '@/agent-core/tools/floodRisk';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
import { EnvironmentalHazardRepository } from '@/services/spatial/EnvironmentalHazardRepository';
import { StatutoryHardBlockerService } from '@/services/permitwise/StatutoryHardBlockerService';
import { ClimateResilienceService } from '@/services/planning/ClimateResilienceService';
import { haversineKilometersLngLat } from '@/utils/haversine';
import type { ErfRecord } from '@/types/spatial';

const AGENT_CTX = {
  userId: 'test-user',
  tenantId: 'test-tenant',
  sessionId: 'test-session',
  traceId: 'trace-flood-safety',
  budgetRemainingCent: 200,
} as const;

describe('H1 — riskService & FloodWaterTableRiskCard fail closed', () => {
  it('evaluates supplied coordinates against EnvironmentalHazardService when floodHazardArea is missing', () => {
    // Diep River 1:100yr floodline polygon interior
    const insideFlood = evaluateFloodAndWaterTableRisk('Milnerton', 12, null, [18.4912, -33.9249]);
    assert.equal(insideFlood.isFloodHazardArea, true);
    assert.equal(insideFlood.isFloodStatusVerified, true);
    assert.equal(insideFlood.floodHazardVerdict, 'HAZARD_INTERSECTS');
    assert.equal(insideFlood.floodRiskTier, 'Critical');
    assert.equal(insideFlood.hasStatutoryWarning, true);
  });

  it('returns explicit Unverified state when neither coordinates nor flood flag are supplied', () => {
    const missingAll = evaluateFloodAndWaterTableRisk('Claremont', 45, undefined, null);
    assert.equal(missingAll.isFloodHazardArea, false);
    assert.equal(missingAll.isFloodStatusVerified, false);
    assert.equal(missingAll.floodHazardVerdict, 'UNKNOWN');
    assert.equal(missingAll.floodRiskTier, 'Unverified');
    assert.ok(
      missingAll.recommendations.every((r) => !/no statutory flood plain restrictions detected/i.test(r)),
      'must not claim no statutory flood plain restrictions when unverified'
    );
    assert.ok(
      missingAll.recommendations.some((r) => /unverified/i.test(r)),
      'must prompt verification when unverified'
    );
  });

  it('returns Unverified when coordinates are Null Island [0, 0] and flood flag is missing', () => {
    const nullIsland = evaluateFloodAndWaterTableRisk('Claremont', 45, null, [0, 0]);
    assert.equal(nullIsland.isFloodStatusVerified, false);
    assert.equal(nullIsland.floodHazardVerdict, 'UNKNOWN');
    assert.equal(nullIsland.floodRiskTier, 'Unverified');
  });

  it('FloodWaterTableRiskCard renders Unverified / Unknown in neutral style instead of green Outside Floodline', () => {
    const html = renderToStaticMarkup(
      React.createElement(FloodWaterTableRiskCard, {
        feature: {
          id: 'erf-unverified',
          suburb: 'Claremont',
          elevationM: 45,
        },
      })
    );

    assert.ok(html.includes('Unverified / Unknown'), 'must render Unverified / Unknown');
    assert.ok(!html.includes('Outside Floodline'), 'must never render Outside Floodline when unverified');
    assert.ok(!html.includes('Low Risk Tier'), 'must never render Low Risk Tier when unverified');
    assert.ok(!html.includes('text-state-success'), 'must not render green success styling when unverified');
    assert.ok(html.includes('Verify official municipal floodlines'));
  });

  it('FloodWaterTableRiskCard evaluates parcel coordinates when feature.floodHazardArea is omitted', () => {
    const html = renderToStaticMarkup(
      React.createElement(FloodWaterTableRiskCard, {
        feature: {
          id: 'erf-diep-river',
          suburb: 'Milnerton',
          center: { lng: 18.4912, lat: -33.9249 },
        },
      })
    );

    assert.ok(html.includes('1:50 / 1:100yr Line'));
    assert.ok(html.includes('Critical Risk Tier'));
    assert.ok(!html.includes('Outside Floodline'));
  });
});

describe('H2 — floodRiskTool False Bay accuracy & conservative UNKNOWN mapping', () => {
  it('places Muizenberg, Strandfontein, and Gordon\'s Bay within 1 km of actual False Bay shorelines', () => {
    const actualShorelines: Array<{ name: string; coord: [number, number] }> = [
      { name: 'Muizenberg', coord: [18.4706, -34.1087] },
      { name: 'Strandfontein', coord: [18.5608, -34.0888] },
      { name: "Gordon's Bay", coord: [18.8669, -34.1656] },
    ];

    for (const target of actualShorelines) {
      const minDistKm = Math.min(
        ...COASTLINE_POINTS.map((p) => haversineKilometersLngLat(target.coord, p))
      );
      assert.ok(
        minDistKm <= 1.0,
        `${target.name} nearest COASTLINE_POINTS distance was ${minDistKm.toFixed(2)} km (expected <= 1.0 km)`
      );
    }
  });

  it('classifies Muizenberg, Strandfontein, and Gordon\'s Bay beachfront parcels as HAZARD_INTERSECTS / HIGH', async () => {
    const coastalParcels: Array<[number, number]> = [
      [18.471, -34.108], // Muizenberg
      [18.561, -34.088], // Strandfontein
      [18.867, -34.165], // Gordon's Bay
    ];

    for (const center of coastalParcels) {
      const res = await floodRiskTool.handler({ center, includeCoastalSetback: true }, AGENT_CTX);
      const data = res.content.find((c) => c.type === 'json')?.data as Record<string, unknown>;
      assert.equal(data.verdict, 'HAZARD_INTERSECTS');
      assert.equal(data.floodVulnerabilityIndex, 'HIGH');
      assert.ok(typeof data.distanceToCoastKm === 'number' && data.distanceToCoastKm <= 1.0);
    }
  });

  it('never maps UNKNOWN verdict to LOW vulnerability index', () => {
    const idx = floodIndexFromVerdict('UNKNOWN');
    assert.notEqual(idx, 'LOW');
    assert.equal(idx, 'UNKNOWN');
  });
});

describe('H3 — ClimateResilienceService spatial evaluation & scoring', () => {
  const makeParcel = (id: string, suburb: string, lng: number, lat: number): ErfRecord =>
    ({
      id,
      erfNumber: id,
      suburb,
      center: { lng, lat },
    }) as ErfRecord;

  it('reaches High Risk (55+) for a parcel intersecting a statutory 1:100yr riverine floodline', async () => {
    const prof = await ClimateResilienceService.assessParcelResilience(
      makeParcel('ERF-DIEP', 'Milnerton', 18.4912, -33.9249)
    );
    const riverine = prof.hazards.find((h) => h.hazard === 'riverine_flood');
    assert.equal(riverine?.exposureRating, 'Critical');
    assert.ok(prof.compositeClimateRiskScore >= 55, `Expected >= 55, got ${prof.compositeClimateRiskScore}`);
    assert.ok(
      prof.resilienceRating === 'High Risk' || prof.resilienceRating === 'Critical Exposure',
      `Expected High Risk or Critical Exposure, got ${prof.resilienceRating}`
    );
  });

  it('derives coastal_storm_surge from coordinates and reaches High Risk (55+) on False Bay 25yr coastal setback', async () => {
    const prof = await ClimateResilienceService.assessParcelResilience(
      makeParcel('ERF-MUIZENBERG', 'Muizenberg', 18.475, -34.105)
    );
    const coastal = prof.hazards.find((h) => h.hazard === 'coastal_storm_surge');
    assert.notEqual(coastal?.exposureRating, 'None');
    assert.equal(coastal?.exposureRating, 'Critical');
    assert.ok(prof.compositeClimateRiskScore >= 55, `Expected >= 55, got ${prof.compositeClimateRiskScore}`);
    assert.equal(prof.resilienceRating, 'High Risk');
  });

  it('reaches Critical Exposure (75+) for compound riverine + coastal statutory intersection', async () => {
    // Diep River Lagoon Mouth intersects both flood_1_100 and coastal_setback_25yr
    const prof = await ClimateResilienceService.assessParcelResilience(
      makeParcel('ERF-LAGOON', 'Milnerton', 18.490, -33.890)
    );
    const riverine = prof.hazards.find((h) => h.hazard === 'riverine_flood');
    const coastal = prof.hazards.find((h) => h.hazard === 'coastal_storm_surge');
    assert.equal(riverine?.exposureRating, 'Critical');
    assert.equal(coastal?.exposureRating, 'Critical');
    assert.ok(prof.compositeClimateRiskScore >= 75, `Expected >= 75, got ${prof.compositeClimateRiskScore}`);
    assert.equal(prof.resilienceRating, 'Critical Exposure');
    assert.equal(prof.emergencyEvacuationRouteAccess, 'Vulnerable');
  });
});

describe('H4 — EnvironmentalHazardService empty-dataset guard & toBlockerContext', () => {
  it('returns UNKNOWN when zero hazard polygons are loaded in the repository', () => {
    const emptyRepo = new EnvironmentalHazardRepository({
      type: 'FeatureCollection',
      features: [],
    });
    const service = new EnvironmentalHazardService(emptyRepo);

    const coordResult = service.evaluateCoordinate([18.4912, -33.9249]);
    assert.equal(coordResult.verdict, 'UNKNOWN');
    assert.equal(coordResult.nearestDistanceMeters, -1);

    const geomResult = service.evaluateParcelGeometry({
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.49, -33.926],
            [18.492, -33.926],
            [18.492, -33.924],
            [18.49, -33.924],
            [18.49, -33.926],
          ],
        ],
      },
    });
    assert.equal(geomResult.verdict, 'UNKNOWN');
    assert.equal(geomResult.nearestDistanceMeters, -1);
  });

  it('maps flood_1_50 into hazardTypes and triggers StatutoryHardBlockerService', () => {
    // Liesbeek & Black River Confluence (flood_1_50)
    const liesbeekRes = EnvironmentalHazardService.evaluateCoordinate([18.475, -33.935]);
    assert.equal(liesbeekRes.verdict, 'HAZARD_INTERSECTS');
    assert.equal(liesbeekRes.primaryHazard?.hazardType, 'flood_1_50');

    const blockerCtx = EnvironmentalHazardService.toBlockerContext(liesbeekRes);
    assert.equal(blockerCtx.verdict, 'HAZARD_INTERSECTS');
    assert.ok(blockerCtx.hazardTypes.includes('50YR_FLOOD'));

    const assessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', {
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
      subScreeners: {
        environmentalScreener: blockerCtx,
      },
    });
    assert.equal(assessment.hasFatalBlocker, true);
  });

  it('preserves UNKNOWN verdict in toBlockerContext instead of coercing to NO_MAPPED_INTERSECTION', () => {
    const unknownRes = EnvironmentalHazardService.evaluateCoordinate([0, 0]);
    assert.equal(unknownRes.verdict, 'UNKNOWN');

    const blockerCtx = EnvironmentalHazardService.toBlockerContext(unknownRes);
    assert.equal(blockerCtx.verdict, 'UNKNOWN');
    assert.equal(blockerCtx.hazardTypes.length, 0);
  });
});
