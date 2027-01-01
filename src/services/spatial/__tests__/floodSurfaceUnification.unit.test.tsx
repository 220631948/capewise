/**
 * ============================================================
 * FILE: src/services/spatial/__tests__/floodSurfaceUnification.unit.test.tsx
 * PURPOSE:
 *   Comprehensive unit and regression test suite verifying that all flood,
 *   stormwater, climate resilience, statutory hard-blocker, and map drawer UI
 *   surfaces are unified on EnvironmentalHazardService with PostGIS backing
 *   and fail-closed UNKNOWN / Unverified semantics.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { EnvironmentalHazardRepository } from '../EnvironmentalHazardRepository';
import {
  EnvironmentalHazardService,
  handleEnvironmentalHazardRequest,
} from '../EnvironmentalHazardService';
import { StatutoryHardBlockerService } from '../../permitwise/StatutoryHardBlockerService';
import { evaluateFloodAndWaterTableRisk } from '../../riskService';
import { ClimateResilienceService } from '../../planning/ClimateResilienceService';
import { FloodWaterTableRiskCard } from '../../../components/map/drawer/FloodWaterTableRiskCard';
import { PropertySpatialContextCard } from '../../../components/map/PropertySpatialContextCard';
import type { ErfRecord } from '../../../types/spatial';

function makeResMock() {
  const captured: { status: number; body: any } = { status: 200, body: null };
  const res = {
    status(code: number) {
      captured.status = code;
      return {
        json(payload: unknown) {
          captured.body = payload;
          return payload;
        },
      };
    },
    json(payload: unknown) {
      captured.body = payload;
      return payload;
    },
  };
  return { res, captured };
}

describe('1. EnvironmentalHazardRepository & Service PostGIS async evaluation', () => {
  it('queries PostGIS executor when configured and attaches postgis provenance', async () => {
    let calledWith: [number, number] | null = null;
    const repo = new EnvironmentalHazardRepository({
      postgisExecutor: async (lng, lat) => {
        calledWith = [lng, lat];
        return [
          {
            verdict: 'HAZARD_INTERSECTS',
            hazard_id: 'pg-liesbeek-50',
            hazard_type: 'flood_1_50',
            recurrence_interval: 50,
            watercourse_or_reach: 'Liesbeek & Black River Confluence',
            source_authority: 'City of Cape Town',
            distance_meters: 0,
            development_restricted: true,
            statutory_notice: 'PostGIS 1:50 floodline intersection verified.',
          },
        ];
      },
    });
    const service = new EnvironmentalHazardService(repo);
    const result = await service.evaluateCoordinateAsync([18.475, -33.935]);

    assert.deepEqual(calledWith, [18.475, -33.935]);
    assert.equal(result.verdict, 'HAZARD_INTERSECTS');
    assert.equal(result.hazardIntersects, true);
    assert.equal(result.primaryHazard?.hazardType, 'flood_1_50');
    assert.equal(result.datasetProvenance?.mode, 'postgis');
    assert.equal(result.datasetProvenance?.authoritative, true);
    assert.equal(
      result.datasetProvenance?.source,
      'postgis://public.planning_environmental_hazard_zones'
    );
  });

  it('degrades fail-closed to UNKNOWN (never NO_MAPPED_INTERSECTION) on PostGIS query failure', async () => {
    const repo = new EnvironmentalHazardRepository({
      postgisExecutor: async () => {
        throw new Error('ECONNREFUSED: PostGIS database unavailable');
      },
    });
    const service = new EnvironmentalHazardService(repo);
    const result = await service.evaluateCoordinateAsync([18.4912, -33.9249]);

    assert.equal(result.verdict, 'UNKNOWN');
    assert.equal(result.hazardIntersects, false);
    assert.equal(result.nearestDistanceMeters, -1);
    assert.equal(result.datasetProvenance?.mode, 'postgis_error');
    assert.equal(result.datasetProvenance?.authoritative, false);
    assert.ok(result.statutoryNotice.toLowerCase().includes('manual civil engineering verification'));
  });

  it('handleEnvironmentalHazardRequest uses async PostGIS path and returns UNKNOWN on DB failure', async () => {
    const repo = new EnvironmentalHazardRepository({
      postgisExecutor: async () => {
        throw new Error('PostGIS timeout');
      },
    });
    const service = new EnvironmentalHazardService(repo);
    const { res, captured } = makeResMock();
    const req = {
      params: { sg26: 'C01600070000102900000' },
      body: { coordinates: [18.4912, -33.9249] as [number, number] },
      headers: { authorization: 'Bearer test-token' },
      user: { uid: 'usr-1' },
    };

    await handleEnvironmentalHazardRequest(req, res, { service });
    assert.equal(captured.status, 200);
    assert.equal(captured.body?.verdict, 'UNKNOWN');
    assert.equal(captured.body?.datasetProvenance?.mode, 'postgis_error');
  });

  it('records in_memory_seed provenance when PostGIS pool is not configured', async () => {
    const service = new EnvironmentalHazardService();
    const result = await service.evaluateCoordinateAsync([18.4912, -33.9249]);

    assert.equal(result.verdict, 'HAZARD_INTERSECTS');
    assert.equal(result.datasetProvenance?.mode, 'in_memory_seed');
    assert.equal(result.datasetProvenance?.source, 'local://coctEnvironmentalHazards');
  });
});

describe('2. EnvironmentalHazardService.toBlockerContext & StatutoryHardBlockerService', () => {
  it('preserves UNKNOWN verdict without coercing to NO_MAPPED_INTERSECTION', () => {
    const unknownResult = EnvironmentalHazardService.evaluateCoordinate([0, 0]);
    assert.equal(unknownResult.verdict, 'UNKNOWN');

    const blockerCtx = EnvironmentalHazardService.toBlockerContext(unknownResult);
    assert.equal(blockerCtx.verdict, 'UNKNOWN');
    assert.deepEqual(blockerCtx.hazardTypes, []);

    const assessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', {
      isHeritageProtected: false,
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
      subScreeners: {
        environmentalScreener: blockerCtx,
      },
    });
    assert.equal(assessment.verdict, 'INSUFFICIENT_EVIDENCE');
  });

  it('maps flood_1_50 to 50YR_FLOOD and triggers STORMWATER_50YR_FLOODLINE fatal blocker', () => {
    // Liesbeek & Black River Confluence 1:50 floodline polygon
    const flood50Result = EnvironmentalHazardService.evaluateCoordinate([18.475, -33.935]);
    assert.equal(flood50Result.verdict, 'HAZARD_INTERSECTS');
    assert.equal(flood50Result.primaryHazard?.hazardType, 'flood_1_50');

    const blockerCtx = EnvironmentalHazardService.toBlockerContext(flood50Result);
    assert.equal(blockerCtx.verdict, 'HAZARD_INTERSECTS');
    assert.ok(blockerCtx.hazardTypes.includes('50YR_FLOOD'));

    const assessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', {
      isHeritageProtected: false,
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
      subScreeners: {
        environmentalScreener: blockerCtx,
      },
    });
    assert.equal(assessment.hasFatalBlocker, true);
    assert.equal(assessment.scoreCap, 25);
    assert.equal(assessment.verdict, 'AUTHORITATIVE_FATAL_BLOCKER');
    const finding = assessment.findings.find((f) => f.key === 'STORMWATER_50YR_FLOODLINE');
    assert.equal(finding?.active, true);
  });
});

describe('3. evaluateFloodAndWaterTableRisk spatial delegation & fail-closed behavior', () => {
  it('evaluates coordinates via EnvironmentalHazardService even when floodHazardArea flag is false/missing', () => {
    // Inside Diep River 1:100 floodline polygon
    const risk = evaluateFloodAndWaterTableRisk('Milnerton', 20, false, [18.4912, -33.9249]);
    assert.equal(risk.isFloodHazardArea, true);
    assert.equal(risk.floodRiskTier, 'Critical');
    assert.equal(risk.hazardVerdict, 'HAZARD_INTERSECTS');
    assert.equal(risk.hasStatutoryWarning, true);
  });

  it('returns Unverified (never Low) for Cape Town metro parcels with missing or Null-Island coordinates', () => {
    const missingCoordsRisk = evaluateFloodAndWaterTableRisk('Constantia Upper', 120, false, null);
    assert.equal(missingCoordsRisk.floodRiskTier, 'Unverified');
    assert.equal(missingCoordsRisk.hazardVerdict, 'UNKNOWN');
    assert.equal(missingCoordsRisk.hasStatutoryWarning, true);
    assert.ok(missingCoordsRisk.statutoryWarning?.toLowerCase().includes('unverified'));

    const nullIslandRisk = evaluateFloodAndWaterTableRisk('Constantia Upper', 120, false, [0, 0]);
    assert.equal(nullIslandRisk.floodRiskTier, 'Unverified');
    assert.equal(nullIslandRisk.hazardVerdict, 'UNKNOWN');
  });

  it('accepts pre-computed UNKNOWN hazardAssessment and returns Unverified', () => {
    const unknownHazard = EnvironmentalHazardService.evaluateCoordinate(null);
    const risk = evaluateFloodAndWaterTableRisk('Constantia Upper', 120, false, [18.42, -34.02], {
      hazardAssessment: unknownHazard,
    });
    assert.equal(risk.floodRiskTier, 'Unverified');
    assert.equal(risk.hazardVerdict, 'UNKNOWN');
  });

  it('preserves Western Cape provincial farm screening branch', () => {
    const provincial = evaluateFloodAndWaterTableRisk('Stellenbosch', null, false, [18.86, -33.93], {
      isProvincialFarm: true,
      municipality: 'Stellenbosch',
      district: 'Cape Winelands',
    });
    assert.equal(provincial.isProvincialScreening, true);
    assert.equal(provincial.floodRiskTier, 'Unverified');
    assert.equal(provincial.catchmentJurisdiction, 'western_cape_provincial');
  });
});

describe('4. ClimateResilienceService spatial hazard scoring', () => {
  it('reaches Critical Exposure (75+) for 1:50 and 1:100 floodline intersections', async () => {
    const flood50Parcel = {
      id: 'erf-liesbeek-50',
      erfNumber: '5010',
      suburb: 'Observatory',
      center: { lng: 18.475, lat: -33.935 },
    } as unknown as ErfRecord;
    const prof50 = await ClimateResilienceService.assessParcelResilience(flood50Parcel, {
      disableLiveExternalQueries: true,
    });
    const riverine50 = prof50.hazards.find((h) => h.hazard === 'riverine_flood');
    assert.equal(riverine50?.exposureRating, 'Critical');
    assert.ok(prof50.compositeClimateRiskScore >= 75);
    assert.equal(prof50.resilienceRating, 'Critical Exposure');

    const flood100Parcel = {
      id: 'erf-diep-100',
      erfNumber: '10010',
      suburb: 'Milnerton',
      center: { lng: 18.4912, lat: -33.9249 },
    } as unknown as ErfRecord;
    const prof100 = await ClimateResilienceService.assessParcelResilience(flood100Parcel, {
      disableLiveExternalQueries: true,
    });
    assert.ok(prof100.compositeClimateRiskScore >= 75);
    assert.equal(prof100.resilienceRating, 'Critical Exposure');
  });

  it('reaches Critical Exposure (75+) for 25yr coastal setback and High Risk (55+) for 100yr coastal setback', async () => {
    const coastal25Parcel = {
      id: 'erf-falsebay-25',
      erfNumber: '2501',
      suburb: 'Muizenberg',
      center: { lng: 18.475, lat: -34.105 },
    } as unknown as ErfRecord;
    const prof25 = await ClimateResilienceService.assessParcelResilience(coastal25Parcel, {
      disableLiveExternalQueries: true,
    });
    const coastal25 = prof25.hazards.find((h) => h.hazard === 'coastal_storm_surge');
    assert.equal(coastal25?.exposureRating, 'Critical');
    assert.ok(prof25.compositeClimateRiskScore >= 75);
    assert.equal(prof25.resilienceRating, 'Critical Exposure');

    const coastal100Parcel = {
      id: 'erf-atlantic-100',
      erfNumber: '10001',
      suburb: 'Sea Point',
      center: { lng: 18.382, lat: -33.915 },
    } as unknown as ErfRecord;
    const prof100 = await ClimateResilienceService.assessParcelResilience(coastal100Parcel, {
      disableLiveExternalQueries: true,
    });
    const coastal100 = prof100.hazards.find((h) => h.hazard === 'coastal_storm_surge');
    assert.equal(coastal100?.exposureRating, 'Severe');
    assert.ok(prof100.compositeClimateRiskScore >= 55);
    assert.equal(prof100.resilienceRating, 'High Risk');
  });
});

describe('5. UI Surface Consolidation (FloodWaterTableRiskCard, PropertySpatialContextCard, EnvironmentTab)', () => {
  it('FloodWaterTableRiskCard never renders green Outside Floodline badges and shows Unverified when coordinates are missing', () => {
    const noCoordsHtml = renderToStaticMarkup(
      React.createElement(FloodWaterTableRiskCard, {
        feature: {
          id: 'erf-no-coords',
          suburb: 'Constantia Upper',
          municipality: 'City of Cape Town',
        },
        elevationM: 120,
      })
    );
    assert.ok(!noCoordsHtml.includes('Outside Floodline'));
    assert.ok(!noCoordsHtml.includes('text-state-success'));
    assert.ok(noCoordsHtml.includes('Unverified'));

    const outsideMappedHtml = renderToStaticMarkup(
      React.createElement(FloodWaterTableRiskCard, {
        feature: {
          id: 'erf-dry',
          suburb: 'Constantia Upper',
          municipality: 'City of Cape Town',
          center: { lng: 18.42, lat: -34.02 },
        },
        elevationM: 120,
        hazardAssessment: EnvironmentalHazardService.evaluateCoordinate([18.42, -34.02]),
      })
    );
    assert.ok(!outsideMappedHtml.includes('Outside Floodline'));
    assert.ok(!outsideMappedHtml.includes('text-state-success'));
    assert.ok(outsideMappedHtml.includes('No Mapped Intersection'));
  });

  it('PropertySpatialContextCard renders UNVERIFIED instead of LOW when floodVulnerabilityIndex is missing', () => {
    const html = renderToStaticMarkup(
      React.createElement(PropertySpatialContextCard, {
        feature: {
          id: 'erf-ctx-1',
          erfNumber: '101',
          suburb: 'Constantia Upper',
          center: { lng: 18.42, lat: -34.02 },
        } as unknown as ErfRecord,
      })
    );
    assert.ok(html.includes('UNVERIFIED'));
    assert.ok(!html.includes('>LOW<'));
  });

  it('EnvironmentTab passes canonical hazardAssessment to FloodWaterTableRiskCard and PropertySpatialContextCard', () => {
    const envTabSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/map/drawer/EnvironmentTab.tsx'),
      'utf8'
    );
    assert.ok(envTabSource.includes('<PropertySpatialContextCard feature={feature} hazardAssessment={hazardAssessment}'));
    assert.ok(envTabSource.includes('hazardAssessment={hazardAssessment}'));
  });
});
