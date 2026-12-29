/**
 * ============================================================
 * FILE: src/services/hospitality/__tests__/hospitalityDomain.unit.test.ts
 * PURPOSE:
 *   Unit tests for DMS 2015 hospitality zoning reconciliation, Item 137
 *   guest-room parking, FY2026/27 & FY2025 commercial rates reclassification
 *   deltas, user-parameterized seasonal STR yield, and 1-to-8 room sensitivity
 *   matrices.
 *
 * RESPONSIBILITIES:
 *   - Verify SR1 Bed & Breakfast reconciliation across ZoningEnvelopeMassingService
 *     and dms2015RulesMatrix (Additional Use, not Primary Use)
 *   - Verify all 10 newly added sub-zones (LB1, LB2, GR3, GR5, GR6, GB2, GB3,
 *     GB5, GB6, MU3) and STR aliases in INTENT_MAPPINGS
 *   - Verify DMS Schedule 3 Item 137 parking bays across Standard, PT1, PT2
 *   - Verify FY2026/27 & FY2025 rates deltas match municipalRatesService
 *   - Verify fail-closed seasonal yield when assumptions are absent and
 *     preservation of calculateRentalEstimate fail-closed LTR baseline
 *   - Verify 1-to-8 room sensitivity threshold triggers for SR1
 *
 * ARCHITECTURE ROLE:
 *   Domain test suite for /app/hospitality engines.
 *
 * KEY ELEMENTS:
 *   - Node built-in test runner (node:test + node:assert/strict)
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../../ZoningEnvelopeMassingService.ts
 *   - ../../permitwise/dms2015RulesMatrix.ts
 *   - ../../planning/DevelopmentRightsService.ts
 *   - ../../municipalRatesService.ts
 *   - ../../rentalService.ts
 *   - ../HospitalityScreeningEngine.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial unit test suite for hospitality domain engines.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DMS_ZONING_DATABASE,
  getDmsZoningParams,
} from '../../ZoningEnvelopeMassingService';
import {
  DMS_2015_RULES_MATRIX,
  getDmsZoningRules,
  matchLandUseIntent,
  resolveStatutoryUseName,
} from '../../permitwise/dms2015RulesMatrix';
import { DevelopmentRightsService } from '../../planning/DevelopmentRightsService';
import { computeCoctRates, coctFY2025 } from '../../municipalRatesService';
import { calculateRentalEstimate } from '../../rentalService';
import {
  buildRoomCountSensitivityMatrix,
  computeHospitalityRatesDelta,
  computeSeasonalStrYield,
  evaluateHospitalityCompliance,
  rankScreenedParcels,
  screenHospitalityParcel,
} from '../HospitalityScreeningEngine';
import type {
  HospitalityParcelInput,
  SeasonalYieldAssumptions,
} from '../../../types/hospitality';

const SAMPLE_PARCEL: HospitalityParcelInput = {
  erfId: 'ERF-5001',
  erfNumber: '5001',
  suburb: 'Sea Point',
  centroid: [18.388, -33.917],
  zoningCode: 'SR1',
  marketValueZar: 5_000_000,
  erfAreaSqm: 500,
  parkingZone: 'Standard',
};

const FULL_ASSUMPTIONS: SeasonalYieldAssumptions = {
  guestRooms: 3,
  residentOperator: true,
  adrZar: 2800,
  peakOccupancyPct: 80,
  shoulderOccupancyPct: 60,
  offPeakOccupancyPct: 40,
  operatingExpensePct: 30,
  parkingZone: 'Standard',
};

describe('DMS 2015 Hospitality Zoning Reconciliation & Expansion', () => {
  it('reconciles SR1 Bed and breakfast establishment as Additional Use (not Primary Use)', () => {
    const massingSr1 = DMS_ZONING_DATABASE.SR1;
    assert.ok(massingSr1, 'SR1 must exist in DMS_ZONING_DATABASE');
    assert.ok(
      !massingSr1.primaryUses.some((u) => /bed\s*(and|&)\s*breakfast/i.test(u)),
      'SR1 primaryUses must not contain Bed and breakfast establishment'
    );
    assert.ok(
      (massingSr1.additionalUses ?? []).some((u) => /bed\s*and\s*breakfast/i.test(u)),
      'SR1 additionalUses must contain Bed and breakfast establishment'
    );

    const matrixSr1 = DMS_2015_RULES_MATRIX.SR1;
    assert.ok(matrixSr1, 'SR1 must exist in DMS_2015_RULES_MATRIX');
    assert.ok(!matrixSr1.primaryUses.some((u) => u.useName === 'Bed and breakfast establishment'));
    assert.ok(matrixSr1.additionalUses.some((u) => u.useName === 'Bed and breakfast establishment'));
  });

  it('includes all 10 required hospitality sub-zones in DMS_2015_RULES_MATRIX', () => {
    const requiredZones = [
      'LB1',
      'LB2',
      'GR3',
      'GR5',
      'GR6',
      'GB2',
      'GB3',
      'GB5',
      'GB6',
      'MU3',
    ] as const;

    for (const code of requiredZones) {
      const entry = DMS_2015_RULES_MATRIX[code];
      assert.ok(entry, `${code} must exist in DMS_2015_RULES_MATRIX`);
      assert.equal(entry.code, code);
      const lookedUp = getDmsZoningRules(code);
      assert.ok(lookedUp, `getDmsZoningRules('${code}') must resolve`);
      assert.equal(lookedUp.code, code);
    }

    assert.ok(getDmsZoningParams('LB1'), 'LB1 must resolve in ZoningEnvelopeMassingService');
    assert.ok(getDmsZoningParams('LB2'), 'LB2 must resolve in ZoningEnvelopeMassingService');
  });

  it('maps STR and boutique hospitality aliases in INTENT_MAPPINGS', () => {
    const aliases = [
      'short-term rental',
      'airbnb',
      'holiday let',
      'vacation rental',
      'serviced apartment',
      'transient lodging',
      'boutique hotel',
    ];

    for (const alias of aliases) {
      const statutory = resolveStatutoryUseName(alias);
      assert.ok(statutory, `resolveStatutoryUseName("${alias}") must resolve`);
      const matched = matchLandUseIntent(alias, 'GB5');
      assert.ok(matched, `matchLandUseIntent("${alias}", "GB5") must return a match`);
    }
  });
});

describe('DMS Schedule 3 Item 137 Guest-Room Parking', () => {
  it('calculates Item 137 parking bays across Standard, PT1, and PT2 for B&B, Guest house, and Hotel', () => {
    // B&B: 3 guest rooms + resident operator
    const bnbStd = DevelopmentRightsService.calculateHospitalityParkingBays({
      accommodationType: 'bed_and_breakfast',
      guestRooms: 3,
      parkingZone: 'Standard',
      residentOperator: true,
    });
    assert.equal(bnbStd.requiredGuestBays, 3);
    assert.equal(bnbStd.residentOrManagerBays, 1);
    assert.equal(bnbStd.totalBaysRequired, 4);

    const bnbPt1 = DevelopmentRightsService.calculateHospitalityParkingBays({
      accommodationType: 'bed_and_breakfast',
      guestRooms: 3,
      parkingZone: 'PT1',
      residentOperator: true,
    });
    assert.equal(bnbPt1.requiredGuestBays, 3); // ceil(3 * 0.75) = 3
    assert.equal(bnbPt1.totalBaysRequired, 4);

    const bnbPt2 = DevelopmentRightsService.calculateHospitalityParkingBays({
      accommodationType: 'bed_and_breakfast',
      guestRooms: 3,
      parkingZone: 'PT2',
      residentOperator: true,
    });
    assert.equal(bnbPt2.totalBaysRequired, 0);

    // Guest house: 5 guest rooms
    const ghStd = DevelopmentRightsService.calculateHospitalityParkingBays({
      accommodationType: 'guest_house',
      guestRooms: 5,
      parkingZone: 'Standard',
    });
    assert.equal(ghStd.requiredGuestBays, 7); // ceil(5 * 1.25) = 7
    assert.equal(ghStd.totalBaysRequired, 8); // +1 manager bay

    const ghPt1 = DevelopmentRightsService.calculateHospitalityParkingBays({
      accommodationType: 'guest_house',
      guestRooms: 5,
      parkingZone: 'PT1',
    });
    assert.equal(ghPt1.requiredGuestBays, 4); // ceil(5 * 0.75) = 4
    assert.equal(ghPt1.totalBaysRequired, 4);

    const ghPt2 = DevelopmentRightsService.calculateHospitalityParkingBays({
      accommodationType: 'guest_house',
      guestRooms: 5,
      parkingZone: 'PT2',
    });
    assert.equal(ghPt2.totalBaysRequired, 0);

    // Hotel: 10 guest rooms
    const hotelStd = DevelopmentRightsService.calculateHospitalityParkingBays({
      accommodationType: 'hotel',
      guestRooms: 10,
      parkingZone: 'Standard',
    });
    assert.equal(hotelStd.totalBaysRequired, 8); // ceil(10 * 0.75) = 8

    const hotelPt1 = DevelopmentRightsService.calculateHospitalityParkingBays({
      accommodationType: 'hotel',
      guestRooms: 10,
      parkingZone: 'PT1',
    });
    assert.equal(hotelPt1.totalBaysRequired, 5); // ceil(10 * 0.5) = 5

    const hotelPt2 = DevelopmentRightsService.calculateHospitalityParkingBays({
      accommodationType: 'hotel',
      guestRooms: 10,
      parkingZone: 'PT2',
    });
    assert.equal(hotelPt2.totalBaysRequired, 0);
  });
});

describe('Hospitality Compliance, Rates Delta & Seasonal Yield Engine', () => {
  it('fails closed to ZONING_UNAVAILABLE for missing or unrecognized zoning', () => {
    const missing = evaluateHospitalityCompliance({
      zoningCode: '',
      guestRooms: 2,
      residentOperator: true,
    });
    assert.equal(missing.status, 'ZONING_UNAVAILABLE');

    const unknown = evaluateHospitalityCompliance({
      zoningCode: 'XYZ99',
      guestRooms: 2,
      residentOperator: true,
    });
    assert.equal(unknown.status, 'ZONING_UNAVAILABLE');
  });

  it('distinguishes SR1 B&B Additional Use (1-3 rooms), Consent Use (4-6 rooms), and Rezoning (7+ rooms)', () => {
    const sr1Three = evaluateHospitalityCompliance({
      zoningCode: 'SR1',
      guestRooms: 3,
      residentOperator: true,
    });
    assert.equal(sr1Three.status, 'ADDITIONAL_USE');
    assert.equal(sr1Three.commercialRatesTriggered, false);

    const sr1Four = evaluateHospitalityCompliance({
      zoningCode: 'SR1',
      guestRooms: 4,
      residentOperator: true,
    });
    assert.equal(sr1Four.status, 'CONSENT_REQUIRED');
    assert.equal(sr1Four.commercialRatesTriggered, true);

    const sr1Seven = evaluateHospitalityCompliance({
      zoningCode: 'SR1',
      guestRooms: 7,
      residentOperator: true,
    });
    assert.equal(sr1Seven.status, 'REZONING_REQUIRED');
    assert.equal(sr1Seven.commercialRatesTriggered, true);

    const gb5Eight = evaluateHospitalityCompliance({
      zoningCode: 'GB5',
      guestRooms: 8,
      residentOperator: false,
    });
    assert.equal(gb5Eight.status, 'PRIMARY_RIGHT');
    assert.equal(gb5Eight.accommodationType, 'hotel');
  });

  it('delegates FY2026/27 & FY2025 rates deltas to municipalRatesService without tariff drift', () => {
    const mv = 5_000_000;
    const expectedRes26 = computeCoctRates({ marketValueZar: mv, category: 'residential' }).annualRatesZar;
    const expectedComm26 = computeCoctRates({ marketValueZar: mv, category: 'commercial' }).annualRatesZar;
    const expectedRes25 = Math.round(coctFY2025(mv, 'Single Residential 1').monthlyPropertyRatesZar * 12);
    const expectedComm25 = Math.round(coctFY2025(mv, 'General Business GB1').monthlyPropertyRatesZar * 12);

    const delta = computeHospitalityRatesDelta(mv);
    assert.ok(delta, 'Rates delta must be computed for valid market value');
    assert.equal(delta.fy2026_27.residentialAnnualZar, expectedRes26);
    assert.equal(delta.fy2026_27.commercialAnnualZar, expectedComm26);
    assert.equal(delta.fy2026_27.annualDeltaZar, expectedComm26 - expectedRes26);
    assert.ok(delta.fy2026_27.multiplier !== null && delta.fy2026_27.multiplier > 2.7 && delta.fy2026_27.multiplier < 2.8);

    assert.equal(delta.fy2025.residentialAnnualZar, expectedRes25);
    assert.equal(delta.fy2025.commercialAnnualZar, expectedComm25);
    assert.equal(delta.fy2025.annualDeltaZar, expectedComm25 - expectedRes25);

    assert.throws(() => computeHospitalityRatesDelta(0), RangeError);
  });

  it('fails closed on seasonal STR yield when ADR/occupancy assumptions are absent and preserves calculateRentalEstimate fail-closed LTR baseline', () => {
    const ratesDelta = computeHospitalityRatesDelta(5_000_000);
    const blankAssumptions: SeasonalYieldAssumptions = {
      guestRooms: 3,
      residentOperator: true,
      adrZar: null,
      peakOccupancyPct: null,
      shoulderOccupancyPct: null,
      offPeakOccupancyPct: null,
      operatingExpensePct: 30,
      parkingZone: 'Standard',
    };

    const unconfigured = computeSeasonalStrYield({
      parcel: SAMPLE_PARCEL,
      assumptions: blankAssumptions,
      commercialRatesTriggered: false,
      ratesDelta,
    });
    assert.equal(unconfigured.status, 'ASSUMPTIONS_REQUIRED');
    assert.equal(unconfigured.grossAnnualRevenueZar, null);
    assert.equal(unconfigured.netOperatingIncomeZar, null);

    // Verify calculateRentalEstimate itself remains fail-closed when comparables are absent
    const ltrBaseline = calculateRentalEstimate(
      500,
      'SR1',
      'City of Cape Town',
      'Residential',
      3,
      [],
      5_000_000
    );
    assert.equal(ltrBaseline.estimatedMonthlyRent, null);
    assert.equal(unconfigured.longTermRentalBaseline.estimatedMonthlyRentZar, null);

    // Provided user assumptions -> COMPUTED
    const computed = computeSeasonalStrYield({
      parcel: SAMPLE_PARCEL,
      assumptions: FULL_ASSUMPTIONS,
      commercialRatesTriggered: false,
      ratesDelta,
    });
    assert.equal(computed.status, 'COMPUTED');
    assert.ok((computed.grossAnnualRevenueZar ?? 0) > 0);
    assert.ok(computed.netOperatingIncomeZar !== null);
  });

  it('generates 1-to-8 room sensitivity matrix highlighting SR1 room 4 consent/rates and room 7 rezoning triggers', () => {
    const rows = buildRoomCountSensitivityMatrix({
      parcel: SAMPLE_PARCEL,
      assumptions: FULL_ASSUMPTIONS,
    });

    assert.equal(rows.length, 8);
    assert.equal(rows[2].guestRooms, 3);
    assert.equal(rows[2].complianceStatus, 'ADDITIONAL_USE');
    assert.equal(rows[2].isConsentThreshold, false);
    assert.equal(rows[2].commercialRatesTriggered, false);

    assert.equal(rows[3].guestRooms, 4);
    assert.equal(rows[3].complianceStatus, 'CONSENT_REQUIRED');
    assert.equal(rows[3].isConsentThreshold, true);
    assert.equal(rows[3].isCommercialRatesThreshold, true);
    assert.equal(rows[3].commercialRatesTriggered, true);

    assert.equal(rows[6].guestRooms, 7);
    assert.equal(rows[6].complianceStatus, 'REZONING_REQUIRED');
    assert.equal(rows[6].isRezoningThreshold, true);
  });

  it('ranks screened parcels descending by net yield with ZONING_UNAVAILABLE placed unranked at the bottom', () => {
    const pUnavailable = screenHospitalityParcel(
      {
        erfId: 'ERF-UNAVAIL',
        erfNumber: '101',
        suburb: 'Sea Point',
        centroid: [18.388, -33.917],
        zoningCode: null,
      },
      { ...FULL_ASSUMPTIONS, guestRooms: 6 }
    );
    const pLowerYield = screenHospitalityParcel(
      {
        erfId: 'ERF-HIGH-MV',
        erfNumber: '102',
        suburb: 'Camps Bay',
        centroid: [18.377, -33.951],
        zoningCode: 'SR1',
        marketValueZar: 12_000_000,
      },
      { ...FULL_ASSUMPTIONS, guestRooms: 6 }
    );
    const pHigherYield = screenHospitalityParcel(
      {
        erfId: 'ERF-GB5',
        erfNumber: '103',
        suburb: 'Sea Point',
        centroid: [18.391, -33.915],
        zoningCode: 'GB5',
        marketValueZar: 6_000_000,
      },
      { ...FULL_ASSUMPTIONS, guestRooms: 6, residentOperator: false }
    );

    const ranked = rankScreenedParcels([pUnavailable, pLowerYield, pHigherYield]);
    assert.equal(ranked[0].erfId, 'ERF-GB5');
    assert.equal(ranked[0].rank, 1);
    assert.equal(ranked[1].erfId, 'ERF-HIGH-MV');
    assert.equal(ranked[1].rank, 2);
    assert.equal(ranked[2].erfId, 'ERF-UNAVAIL');
    assert.equal(ranked[2].rank, null);
  });
});
