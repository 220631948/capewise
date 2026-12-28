/**
 * ============================================================
 * FILE: scripts/fail-closed-hazard-consistency.test.ts
 * PURPOSE:
 *   End-to-end verification suite for consolidating flood and coastal
 *   screening under EnvironmentalHazardService (fail_closed_hazard_consistency).
 *
 * RESPONSIBILITIES:
 *   - Verify fail-closed UNKNOWN verdicts for empty, unconfigured, and
 *     unreachable PostGIS repositories
 *   - Verify SQL / TypeScript parity on HAZARD_PRECEDENCE tie-breaking,
 *     empty-table guard, and Null Island 1e-4 / NaN / range validation
 *   - Verify toBlockerContext maps flood_1_50 and preserves UNKNOWN
 *   - Verify evaluateFloodAndWaterTableRisk and FloodWaterTableRiskCard
 *     consume coordinates and render neutral Unverified / Unknown
 *   - Verify floodRiskTool delegates to EnvironmentalHazardService, places
 *     False Bay coastlines within 1 km, and maps UNKNOWN to UNVERIFIED
 *   - Verify ClimateResilienceService reaches High Risk / Critical Exposure
 *     with non-None coastal storm surge and cross-surface verdict parity
 *
 * RUNNER:
 *   npx tsx --test scripts/fail-closed-hazard-consistency.test.ts
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { polygon } from '@turf/helpers';
import type { Feature, Polygon } from 'geojson';
import { EnvironmentalHazardRepository } from '../src/services/spatial/EnvironmentalHazardRepository.ts';
import { EnvironmentalHazardService } from '../src/services/spatial/EnvironmentalHazardService.ts';
import { StatutoryHardBlockerService } from '../src/services/permitwise/StatutoryHardBlockerService.ts';
import { evaluateFloodAndWaterTableRisk } from '../src/services/riskService.ts';
import { FloodWaterTableRiskCard } from '../src/components/map/drawer/FloodWaterTableRiskCard.tsx';
import {
  COASTLINE_POINTS,
  floodIndexFromVerdict,
  floodRiskTool,
} from '../src/agent-core/tools/floodRisk.ts';
import { ClimateResilienceService } from '../src/services/planning/ClimateResilienceService.ts';
import { PropertySpatialContextService } from '../src/services/PropertySpatialContextService.ts';
import { buildDossierModel } from '../src/services/dossierModel.ts';
import { haversineKilometersLngLat } from '../src/utils/haversine.ts';

const AGENT_CTX = {
  userId: 'test-user',
  tenantId: 'test-tenant',
  sessionId: 'test-session',
  traceId: 'test-trace-hazard',
  budgetRemainingCent: 100,
} as const;

describe('fail_closed_hazard_consistency — 6 consolidated checks', () => {
  test('Check 1: Empty, unconfigured, or unreachable PostGIS repository fails closed as UNKNOWN', async () => {
    const emptyRepo = new EnvironmentalHazardRepository({
      type: 'FeatureCollection',
      features: [],
    });
    const emptyService = new EnvironmentalHazardService(emptyRepo);

    const coordRes = emptyService.evaluateCoordinate([18.4912, -33.9249]);
    assert.equal(coordRes.verdict, 'UNKNOWN');
    assert.equal(coordRes.hazardIntersects, false);
    assert.equal(coordRes.nearestDistanceMeters, -1);

    const sampleParcel: Feature<Polygon> = polygon([
      [
        [18.491, -33.925],
        [18.492, -33.925],
        [18.492, -33.924],
        [18.491, -33.924],
        [18.491, -33.925],
      ],
    ]);
    const geomRes = emptyService.evaluateParcelGeometry(sampleParcel);
    assert.equal(geomRes.verdict, 'UNKNOWN');

    const unconfiguredRepo = new EnvironmentalHazardRepository(null);
    const unconfiguredService = new EnvironmentalHazardService(unconfiguredRepo);
    assert.equal(unconfiguredService.evaluateCoordinate([18.65, -33.85]).verdict, 'UNKNOWN');
    assert.equal(
      (await unconfiguredService.evaluateCoordinateFromPostGIS([18.65, -33.85])).verdict,
      'UNKNOWN'
    );

    // Unreachable PostGIS adapter
    const failingPostgisRepo = new EnvironmentalHazardRepository(null, {
      postgisAdapter: {
        isConfigured: () => true,
        queryHazardZones: async () => {
          throw new Error('ECONNREFUSED');
        },
        evaluateCoordinate: async () => {
          throw new Error('ECONNREFUSED');
        },
      },
    });
    const failingService = new EnvironmentalHazardService(failingPostgisRepo);
    assert.equal(
      (await failingService.evaluateCoordinateFromPostGIS([18.4912, -33.9249])).verdict,
      'UNKNOWN'
    );
    assert.equal(await failingPostgisRepo.queryPostGISHazards(), null);

    // PostGIS adapter returning zero rows
    const zeroRowPostgisRepo = new EnvironmentalHazardRepository(null, {
      postgisAdapter: {
        isConfigured: () => true,
        queryHazardZones: async () => [],
        evaluateCoordinate: async () => null,
      },
    });
    const zeroRowService = new EnvironmentalHazardService(zeroRowPostgisRepo);
    assert.equal(
      (await zeroRowService.evaluateCoordinateFromPostGIS([18.4912, -33.9249])).verdict,
      'UNKNOWN'
    );

    // PostGIS adapter returning a mapped intersection row
    const activePostgisRepo = new EnvironmentalHazardRepository(null, {
      postgisAdapter: {
        isConfigured: () => true,
        queryHazardZones: async () => [],
        evaluateCoordinate: async () => ({
          verdict: 'HAZARD_INTERSECTS',
          hazard_id: 'coct-flood-diep-river-100',
          hazard_type: 'flood_1_100',
          recurrence_interval: 100,
          watercourse_or_reach: 'Diep River Corridor',
          source_authority: 'Department of Water and Sanitation',
          distance_meters: 0,
          development_restricted: true,
          statutory_notice: 'NWA Section 144 1:100yr floodline.',
        }),
      },
    });
    const activeService = new EnvironmentalHazardService(activePostgisRepo);
    const pgRes = await activeService.evaluateCoordinateFromPostGIS([18.4912, -33.9249]);
    assert.equal(pgRes.verdict, 'HAZARD_INTERSECTS');
    assert.equal(pgRes.primaryHazard?.hazardType, 'flood_1_100');
  });

  test('Check 2: SQL migration and TypeScript service align on HAZARD_PRECEDENCE, empty-table guard, and Null Island 1e-4', () => {
    const sqlPath = path.resolve(
      process.cwd(),
      'src/db/migrations/environmental_hazards.sql'
    );
    const sqlText = fs.readFileSync(sqlPath, 'utf8');

    // Coordinate guards in SQL
    assert.ok(sqlText.includes('p_lng IS NULL OR p_lat IS NULL'), 'SQL must reject NULL');
    assert.ok(sqlText.includes("'NaN'::DOUBLE PRECISION"), 'SQL must reject NaN');
    assert.ok(sqlText.includes('p_lng < -180.0 OR p_lng > 180.0'), 'SQL must check lng range');
    assert.ok(sqlText.includes('p_lat < -90.0 OR p_lat > 90.0'), 'SQL must check lat range');
    assert.ok(
      sqlText.includes('ABS(p_lng) < 1e-4 AND ABS(p_lat) < 1e-4'),
      'SQL must enforce Null Island 1e-4 epsilon'
    );
    assert.ok(
      sqlText.includes('IF NOT EXISTS (SELECT 1 FROM public.planning_environmental_hazard_zones LIMIT 1)'),
      'SQL must fail closed when hazard table is empty'
    );

    // BUFFER_PROXIMITY tie-breaking: precedence CASE must come before ST_Distance in ORDER BY
    const bufferSection = sqlText.slice(sqlText.indexOf("'BUFFER_PROXIMITY'"));
    const orderByIdx = bufferSection.indexOf('ORDER BY');
    const orderByClause = bufferSection.slice(orderByIdx, orderByIdx + 450);
    const caseIdx = orderByClause.indexOf('CASE h.hazard_type');
    const distIdx = orderByClause.indexOf('ST_Distance(');
    assert.ok(caseIdx !== -1 && distIdx !== -1 && caseIdx < distIdx, 'BUFFER_PROXIMITY must order by HAZARD_PRECEDENCE before distance');

    // TypeScript Null Island 1e-4 parity
    assert.equal(EnvironmentalHazardService.evaluateCoordinate([0.00005, -0.00005]).verdict, 'UNKNOWN');
    assert.equal(EnvironmentalHazardService.evaluateCoordinate([0, 0]).verdict, 'UNKNOWN');
    assert.equal(EnvironmentalHazardService.evaluateCoordinate([NaN, -33.9]).verdict, 'UNKNOWN');
    assert.equal(EnvironmentalHazardService.evaluateCoordinate([181, -33.9]).verdict, 'UNKNOWN');

    // TypeScript BUFFER_PROXIMITY tie-breaking: higher precedence wins over closer lower precedence
    const tieBreakRepo = new EnvironmentalHazardRepository({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 'closer-flood-50',
          properties: {
            hazardId: 'closer-flood-50',
            hazardType: 'flood_1_50',
            category: 'RIVERINE_FLOOD',
            recurrenceIntervalYears: 50,
            watercourseOrReach: 'Closer 1:50',
            sourceAuthority: 'City of Cape Town',
            gazetteRef: 'Policy 21142',
            regulatoryNotice: '1:50 flood',
            effectiveDate: '2021-01-01',
            developmentRestricted: true,
          },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [18.5002, -33.921],
                [18.5010, -33.921],
                [18.5010, -33.919],
                [18.5002, -33.919],
                [18.5002, -33.921],
              ],
            ],
          },
        },
        {
          type: 'Feature',
          id: 'farther-coastal-25',
          properties: {
            hazardId: 'farther-coastal-25',
            hazardType: 'coastal_setback_25yr',
            category: 'COASTAL_SETBACK',
            recurrenceIntervalYears: 25,
            watercourseOrReach: 'Farther Coastal 25yr',
            sourceAuthority: 'City of Cape Town',
            gazetteRef: 'By-Law 2020',
            regulatoryNotice: 'Coastal 25yr',
            effectiveDate: '2021-01-01',
            developmentRestricted: true,
          },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [18.5006, -33.921],
                [18.5015, -33.921],
                [18.5015, -33.919],
                [18.5006, -33.919],
                [18.5006, -33.921],
              ],
            ],
          },
        },
      ],
    });
    const tieBreakService = new EnvironmentalHazardService(tieBreakRepo);
    const proxRes = tieBreakService.evaluateCoordinate([18.5000, -33.920]);
    assert.equal(proxRes.verdict, 'BUFFER_PROXIMITY');
    assert.equal(proxRes.primaryHazard?.hazardType, 'coastal_setback_25yr');
  });

  test('Check 3: toBlockerContext includes flood_1_50 and preserves UNKNOWN for StatutoryHardBlockerService', () => {
    // Liesbeek 1:50 floodline polygon
    const flood50Res = EnvironmentalHazardService.evaluateCoordinate([18.475, -33.935]);
    assert.equal(flood50Res.verdict, 'HAZARD_INTERSECTS');
    assert.equal(flood50Res.primaryHazard?.hazardType, 'flood_1_50');

    const flood50Blocker = EnvironmentalHazardService.toBlockerContext(flood50Res);
    assert.equal(flood50Blocker.verdict, 'HAZARD_INTERSECTS');
    assert.ok(flood50Blocker.hazardTypes.includes('50YR_FLOOD'));

    const blockerEval50 = StatutoryHardBlockerService.evaluate('C01600070000102900000', {
      subScreeners: {
        environmentalScreener: flood50Blocker,
      },
    });
    assert.equal(blockerEval50.hasFatalBlocker, true);

    // UNKNOWN verdict preserved (never coerced to NO_MAPPED_INTERSECTION)
    const unknownRes = EnvironmentalHazardService.evaluateCoordinate([0, 0]);
    const unknownBlocker = EnvironmentalHazardService.toBlockerContext(unknownRes);
    assert.equal(unknownBlocker.verdict, 'UNKNOWN');
    assert.deepEqual(unknownBlocker.hazardTypes, []);

    const blockerEvalUnknown = StatutoryHardBlockerService.evaluate('C01600070000102900000', {
      subScreeners: {
        environmentalScreener: unknownBlocker,
      },
    });
    assert.equal(blockerEvalUnknown.verdict, 'INSUFFICIENT_EVIDENCE');
  });

  test('Check 4: evaluateFloodAndWaterTableRisk consumes coordinates and FloodWaterTableRiskCard renders Unverified / Unknown', () => {
    // Missing coordinates and null flood flag -> fail closed to Unverified
    const missingRisk = evaluateFloodAndWaterTableRisk('Gardens', 60, null, null);
    assert.equal(missingRisk.floodRiskTier, 'Unverified');
    assert.equal(missingRisk.floodHazardStatus, 'UNKNOWN');
    assert.equal(missingRisk.statutoryVerdict, 'UNKNOWN');
    assert.equal(missingRisk.hasStatutoryWarning, true);

    // Coordinates inside Diep River 1:100yr floodline override missing flood flag
    const diepRisk = evaluateFloodAndWaterTableRisk('Milnerton', 15, null, [18.4912, -33.9249]);
    assert.equal(diepRisk.isFloodHazardArea, true);
    assert.equal(diepRisk.floodHazardStatus, 'INTERSECTS');
    assert.equal(diepRisk.floodRiskTier, 'Critical');
    assert.equal(diepRisk.statutoryVerdict, 'HAZARD_INTERSECTS');

    // FloodWaterTableRiskCard renders neutral Unverified / Unknown when flood data is absent
    const htmlMissing = renderToStaticMarkup(
      React.createElement(FloodWaterTableRiskCard, {
        feature: { suburb: 'Gardens' },
        elevationM: 60,
      })
    );
    assert.ok(htmlMissing.includes('Unverified / Unknown'), 'Card must render Unverified / Unknown');
    assert.equal(htmlMissing.includes('Outside Floodline'), false, 'Card must never render Outside Floodline');
    assert.equal(htmlMissing.includes('text-state-success'), false, 'Card must not use green state-success styling for missing flood status');
  });

  test('Check 5: floodRiskTool delegates to EnvironmentalHazardService, places False Bay coastlines within 1 km, and fails closed on UNKNOWN', async () => {
    // Actual False Bay shoreline reference points
    const realMuizenberg: [number, number] = [18.4717, -34.1089];
    const realStrandfontein: [number, number] = [18.5608, -34.0847];
    const realGordonsBay: [number, number] = [18.8672, -34.1650];

    const minDistKm = (target: [number, number]) =>
      Math.min(...COASTLINE_POINTS.map((p) => haversineKilometersLngLat(target, p)));

    assert.ok(minDistKm(realMuizenberg) <= 1.0, `Muizenberg distance ${minDistKm(realMuizenberg)} km must be <= 1 km`);
    assert.ok(minDistKm(realStrandfontein) <= 1.0, `Strandfontein distance ${minDistKm(realStrandfontein)} km must be <= 1 km`);
    assert.ok(minDistKm(realGordonsBay) <= 1.0, `Gordon's Bay distance ${minDistKm(realGordonsBay)} km must be <= 1 km`);

    // UNKNOWN never maps to LOW
    assert.notEqual(floodIndexFromVerdict('UNKNOWN'), 'LOW');
    assert.equal(floodIndexFromVerdict('UNKNOWN'), 'UNVERIFIED');

    // Statutory polygon delegation: Diep River 1:100yr floodline triggers HAZARD_INTERSECTS even with includeCoastalSetback: false
    const diepToolRes = await floodRiskTool.handler(
      { center: [18.4912, -33.9249], includeCoastalSetback: false },
      AGENT_CTX
    );
    const diepData = diepToolRes.content.find((c) => c.type === 'json')?.data as Record<string, unknown>;
    assert.equal(diepData.verdict, 'HAZARD_INTERSECTS');
    assert.equal(diepData.floodVulnerabilityIndex, 'HIGH');
  });

  test('Check 6: ClimateResilienceService & cross-surface statutory verdict consistency', async () => {
    // False Bay 25-yr coastal setback parcel
    const falseBayProfile = await ClimateResilienceService.assessParcelResilience({
      id: 'fb-1',
      erfNumber: 'FB100',
      suburb: 'Muizenberg',
      center: { lng: 18.475, lat: -34.105 },
    } as any);
    const coastalFactor = falseBayProfile.hazards.find((h) => h.hazard === 'coastal_storm_surge');
    assert.ok(coastalFactor && coastalFactor.exposureRating !== 'None', 'False Bay coastal parcel must have non-None storm surge exposure');
    assert.ok(
      falseBayProfile.resilienceRating === 'High Risk' ||
        falseBayProfile.resilienceRating === 'Critical Exposure',
      `Expected High Risk or Critical Exposure, got ${falseBayProfile.resilienceRating} (${falseBayProfile.compositeClimateRiskScore})`
    );
    assert.ok(falseBayProfile.compositeClimateRiskScore >= 75);

    // Liesbeek 1:50 floodline parcel -> High Risk (55+)
    const liesbeekProfile = await ClimateResilienceService.assessParcelResilience({
      id: 'lb-1',
      erfNumber: 'LB50',
      suburb: 'Observatory',
      center: { lng: 18.475, lat: -33.935 },
    } as any);
    assert.ok(
      liesbeekProfile.compositeClimateRiskScore >= 55 &&
        (liesbeekProfile.resilienceRating === 'High Risk' ||
          liesbeekProfile.resilienceRating === 'Critical Exposure'),
      `Expected High Risk (55+), got ${liesbeekProfile.resilienceRating} (${liesbeekProfile.compositeClimateRiskScore})`
    );

    // Empty repository fails closed in ClimateResilienceService
    const emptySvc = new EnvironmentalHazardService(new EnvironmentalHazardRepository(null));
    const unknownProfile = await ClimateResilienceService.assessParcelResilience(
      {
        id: 'unk-1',
        erfNumber: 'UNK1',
        suburb: 'Gardens',
        center: { lng: 18.42, lat: -33.93 },
      } as any,
      emptySvc
    );
    assert.equal(unknownProfile.sourceDatasetVersions.flood_risk, 'UNVERIFIED');
    assert.notEqual(unknownProfile.resilienceRating, 'Resilient');

    // Cross-surface consistency for Diep River parcel [18.4912, -33.9249]
    const diepCoord: [number, number] = [18.4912, -33.9249];
    const canonical = EnvironmentalHazardService.evaluateCoordinate(diepCoord);
    const riskSvc = evaluateFloodAndWaterTableRisk('Milnerton', 12, null, diepCoord);
    const dossier = buildDossierModel({ erfNumber: '4401', zoning: 'SR1' }, diepCoord);
    const spatialCtx = await PropertySpatialContextService.getInstance().assemblePropertyDossier({
      erfNumber: '4401',
      coordinates: diepCoord,
      suburb: 'Milnerton',
    });

    assert.equal(canonical.verdict, 'HAZARD_INTERSECTS');
    assert.equal(riskSvc.statutoryVerdict, 'HAZARD_INTERSECTS');
    assert.equal(dossier.environmentalHazardVerdict, 'HAZARD_INTERSECTS');
    assert.equal(dossier.riskTrend, 'High');
    assert.equal(spatialCtx.environmentalContext.environmentalHazardVerdict, 'HAZARD_INTERSECTS');
    assert.equal(spatialCtx.environmentalContext.floodVulnerabilityIndex, 'HIGH');
  });
});
