/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/compensationCalculatorService.unit.test.ts
 * PURPOSE:
 *   Unit test suite for `CompensationCalculatorService.ts`, plus structured
 *   taking/servitude overlap and fail-closed `UNKNOWN_COVERAGE` verification
 *   for `StatutoryHardBlockerService.ts` and `CadastralAssemblyService.ts`.
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite discovered by `npm run test:discover` / `npm run test:all`.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Feature, Polygon } from 'geojson';
import type { ComparableSale } from '../../../types/valuation';
import {
  buildApproximateParcelPolygon,
  simulatePartialTaking,
} from '../PartialTakingService';
import {
  EXPROPRIATION_PROCEDURAL_MILESTONES,
  SERVITUDE_DISCOUNT_FACTORS,
  calculatePartialTakingCompensation,
  evaluateNilCompensationRisk,
} from '../CompensationCalculatorService';
import { StatutoryHardBlockerService } from '../StatutoryHardBlockerService';
import { evaluateAssembly } from '../CadastralAssemblyService';

const PARCEL_CENTER: [number, number] = [18.465, -33.985];
const PARCEL_750_SQM: Polygon = buildApproximateParcelPolygon(PARCEL_CENTER, 750, 1.2);

const SAMPLE_COMPARABLES: ComparableSale[] = [
  {
    id: 'comp-1',
    price: 3_750_000,
    areaSqm: 750,
    date: '2026-10-01',
    distanceMeter: 120,
    zoning: 'SR1',
    coordinates: [18.4655, -33.9852],
  },
  {
    id: 'comp-2',
    price: 4_000_000,
    areaSqm: 800,
    date: '2026-11-15',
    distanceMeter: 180,
    zoning: 'SR1',
    coordinates: [18.4645, -33.9848],
  },
  {
    id: 'comp-3',
    price: 3_500_000,
    areaSqm: 700,
    date: '2026-12-01',
    distanceMeter: 240,
    zoning: 'SR1',
    coordinates: [18.466, -33.9855],
  },
];

describe('CompensationCalculatorService', () => {
  test('computes before-and-after valuation, severed land value, and injurious affection via comparable sales', () => {
    const simulation = simulatePartialTaking({
      parcelGeometry: PARCEL_750_SQM,
      zoningCode: 'SR1',
      taking: {
        mode: 'frontage_strip',
        edge: 'south',
        widthMeters: 6,
      },
    });

    const result = calculatePartialTakingCompensation({
      simulation,
      valuation: {
        parcelCoordinates: PARCEL_CENTER,
        municipality: 'City of Cape Town',
        recentSalesNearby: SAMPLE_COMPARABLES,
      },
    });

    assert.strictEqual(result.valuationMethod, 'Distance-Weighted Comparable Sales Model');
    assert.strictEqual(result.comparablesUsedCount, 3);
    assert.ok(result.beforeMarketValueZar !== null && result.beforeMarketValueZar > 3_500_000);
    assert.ok(result.afterMarketValueZar !== null && result.afterMarketValueZar < result.beforeMarketValueZar!);
    assert.ok(result.severedLandValueZar !== null && result.severedLandValueZar > 0);
    assert.ok(result.injuriousAffectionZar !== null && result.injuriousAffectionZar >= 0);
    assert.strictEqual(
      result.totalEstimatedCompensationZar,
      Math.min(
        result.beforeMarketValueZar!,
        result.severedLandValueZar! + result.injuriousAffectionZar!,
      ),
    );
    assert.strictEqual(result.evidenceStatus, 'USER_SUPPLIED_UNVERIFIED');
    assert.strictEqual(result.authoritativeLayerCoverage, 'UNKNOWN_COVERAGE');
    assert.ok(result.advisoryDisclaimer.includes('Expropriation Act 13 of 2024'));
    assert.ok(
      result.statutoryCitations.some((c) => c.key === 'EXPROPRIATION_ACT_2024_SECTION_12_1'),
    );
  });

  test('falls back to municipal valuation roll and computes servitude encumbrance discount', () => {
    const simulation = simulatePartialTaking({
      parcelGeometry: PARCEL_750_SQM,
      zoningCode: 'GR2',
      taking: {
        mode: 'servitude_corridor',
        widthMeters: 4,
        alignment: 'east_west',
      },
    });

    const result = calculatePartialTakingCompensation({
      simulation,
      valuation: {
        municipality: 'City of Cape Town',
        landValueZar: 2_000_000,
        improvementValueZar: 1_000_000,
        servitudeType: 'stormwater',
      },
    });

    assert.strictEqual(result.valuationMethod, 'Municipal Valuation Roll');
    assert.strictEqual(result.beforeMarketValueZar, 3_000_000);
    assert.strictEqual(result.servitudeDiscountFactor, SERVITUDE_DISCOUNT_FACTORS.stormwater);
    assert.ok(
      result.servitudeEncumbranceDiscountZar !== null &&
        result.servitudeEncumbranceDiscountZar > 0 &&
        result.servitudeEncumbranceDiscountZar < result.beforeMarketValueZar!,
    );
    assert.strictEqual(
      result.afterMarketValueZar,
      result.beforeMarketValueZar! - result.servitudeEncumbranceDiscountZar!,
    );
  });

  test('evaluates Expropriation Act 13 of 2024 Section 12(3) nil-compensation screening and Sections 7-11 milestones', () => {
    const low = evaluateNilCompensationRisk({});
    assert.strictEqual(low.riskBand, 'LOW');
    assert.strictEqual(low.triggeredCriteria.length, 0);
    assert.strictEqual(low.proceduralMilestones.length, EXPROPRIATION_PROCEDURAL_MILESTONES.length);
    assert.ok(low.proceduralMilestones.some((m) => m.section === 'Section 7'));
    assert.ok(low.proceduralMilestones.some((m) => m.section === 'Section 11'));

    const elevated = evaluateNilCompensationRisk({ heldSolelyForSpeculation: true });
    assert.strictEqual(elevated.riskBand, 'ELEVATED');
    assert.strictEqual(elevated.triggeredCriteria.length, 1);
    assert.ok(elevated.triggeredCriteria[0].sectionRef.includes('Section 12(3)(a)'));

    const high = evaluateNilCompensationRisk({
      heldSolelyForSpeculation: true,
      ownerAbandonedLand: true,
      stateSubsidyExceedsMarketValue: true,
    });
    assert.strictEqual(high.riskBand, 'HIGH_STATUTORY_SCRUTINY');
    assert.strictEqual(high.triggeredCriteria.length, 3);
    assert.ok(high.statutoryCitations.some((c) => c.key === 'EXPROPRIATION_ACT_2024_SECTION_12_3'));
    assert.ok(high.statutoryCitations.some((c) => c.key === 'EXPROPRIATION_ACT_2024_SECTIONS_7_11'));
  });
});

describe('StatutoryHardBlockerService & CadastralAssemblyService fail-closed coverage & overlap metrics', () => {
  test('StatutoryHardBlockerService fails closed to UNKNOWN_COVERAGE when road/servitude layers are absent and supports structured metrics', () => {
    const emptyAssessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', {});
    assert.strictEqual(emptyAssessment.roadReserveCoverageStatus, 'UNKNOWN_COVERAGE');
    assert.strictEqual(emptyAssessment.servitudeCoverageStatus, 'UNKNOWN_COVERAGE');

    // Backwards-compatible boolean hasRoadReservation
    const boolAssessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', {
      hasRoadReservation: true,
    });
    assert.strictEqual(boolAssessment.hasFatalBlocker, true);
    assert.strictEqual(boolAssessment.roadReserveCoverageStatus, 'USER_SUPPLIED_UNVERIFIED');
    assert.ok(
      boolAssessment.statutoryNotices.some((n) => n.includes('Expropriation Act 13 of 2024')),
    );

    // Structured roadReservationMetrics & servitudeOverlapMetrics
    const metricAssessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', {
      roadReservationMetrics: {
        severedAreaSqm: 145.5,
        severedPercent: 19.4,
        takingWidthMeters: 6,
        isUneconomicRemnant: false,
      },
      servitudeOverlapMetrics: {
        encumberedAreaSqm: 62.0,
        encumberedPercent: 8.3,
        servitudeType: 'stormwater',
      },
    });
    assert.strictEqual(metricAssessment.hasFatalBlocker, true);
    assert.strictEqual(metricAssessment.conditionalGatesCount, 1);
    assert.strictEqual(metricAssessment.roadReserveCoverageStatus, 'USER_SUPPLIED_UNVERIFIED');
    assert.strictEqual(metricAssessment.servitudeCoverageStatus, 'USER_SUPPLIED_UNVERIFIED');
    assert.ok(
      metricAssessment.statutoryNotices.some((n) => n.includes('145.5 m²')),
    );
    assert.ok(
      metricAssessment.statutoryNotices.some((n) => n.includes('62.0 m²')),
    );
  });

  test('CadastralAssemblyService fails closed to UNKNOWN_COVERAGE and accepts structured servitude overlap metrics', () => {
    const parcelA: Feature<Polygon> = {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.465, -33.985],
            [18.4652, -33.985],
            [18.4652, -33.9848],
            [18.465, -33.9848],
            [18.465, -33.985],
          ],
        ],
      },
    };
    const parcelB: Feature<Polygon> = {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.4652, -33.985],
            [18.4654, -33.985],
            [18.4654, -33.9848],
            [18.4652, -33.9848],
            [18.4652, -33.985],
          ],
        ],
      },
    };

    const baseline = evaluateAssembly({
      parcels: [
        {
          sg26: 'C01600070000102900000',
          erfNumber: '1029',
          allotmentArea: 'Claremont',
          zoningCode: 'SR1',
          areaSqm: 410,
          geometry: parcelA,
        },
        {
          sg26: 'C01600070000103000000',
          erfNumber: '1030',
          allotmentArea: 'Claremont',
          zoningCode: 'SR1',
          areaSqm: 410,
          geometry: parcelB,
        },
      ],
    });

    assert.strictEqual(baseline.servitudeCoverageStatus, 'UNKNOWN_COVERAGE');
    assert.ok(
      baseline.advisories.some(
        (a) => a.code === 'SERVITUDE_INVESTIGATION_ADVISORY' && a.message.includes('UNKNOWN_COVERAGE'),
      ),
    );

    const withOverlap = evaluateAssembly({
      parcels: [
        {
          sg26: 'C01600070000102900000',
          erfNumber: '1029',
          allotmentArea: 'Claremont',
          zoningCode: 'SR1',
          areaSqm: 410,
          geometry: parcelA,
        },
        {
          sg26: 'C01600070000103000000',
          erfNumber: '1030',
          allotmentArea: 'Claremont',
          zoningCode: 'SR1',
          areaSqm: 410,
          geometry: parcelB,
        },
      ],
      options: {
        servitudeOverlaps: [
          {
            servitudeType: 'stormwater',
            corridorWidthMeters: 4,
            encumberedAreaSqm: 96,
            affectedSg26s: ['C01600070000102900000'],
          },
        ],
      },
    });

    assert.strictEqual(withOverlap.servitudeCoverageStatus, 'USER_SUPPLIED_UNVERIFIED');
    assert.ok(withOverlap.servitudeSummary);
    assert.strictEqual(withOverlap.servitudeSummary!.totalEncumberedAreaSqm, 96);
    assert.ok(
      withOverlap.advisories.some(
        (a) => a.code === 'SERVITUDE_INVESTIGATION_ADVISORY' && a.severity === 'WARNING' && a.message.includes('96.0 m²'),
      ),
    );
  });
});
