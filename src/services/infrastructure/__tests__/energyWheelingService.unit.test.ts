/**
 * ============================================================
 * FILE: src/services/infrastructure/__tests__/energyWheelingService.unit.test.ts
 * PURPOSE:
 *   Unit tests for EnergyWheelingService, ODP_SPLIT_1/FeatureServer/3 registry
 *   entries, CoCT Large User LV/MV/HV TOU tariffs, D-24 distributor neutrality,
 *   D-25 VAT reconciliation, and DATA-035 suburb load-cluster screening.
 *
 * RESPONSIBILITIES:
 *   - Verify ODP_SPLIT_1/FeatureServer/3 registration in gisEndpoints & mapLayerRegistry
 *   - Verify supply-authority lookup, host failover (citymaps -> esapqa), TTL cache,
 *     and Null Island rejection
 *   - Verify Eskom direct-supply pockets block CoCT municipal wheeling
 *   - Verify getDefaultPlanForBranch('CITY_OF_CAPE_TOWN', 'COMMERCIAL_LARGE') and LV/MV/HV plans
 *   - Verify deterministic wheeling savings calculator & D-25 VAT discrepancy flagging
 *   - Verify suburb load-cluster ranking and fail-closed degradation on unapproved rights
 *   - Verify DATA-036 prepaidElectricityDataset remains disabled (queryUrl: null)
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for Municipal Energy Wheeling & IPP Offtaker Workbench.
 *
 * KEY ELEMENTS:
 *   - querySupplyAuthority, screenParcelEnergyWheeling, calculateWheelingSavings,
 *     screenSuburbLoadClusters
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../energyWheelingService, ../gridCapacityService
 *   - ../../solar/tariffPlanStore
 *   - ../../../registry/gisEndpoints, ../../../registry/mapLayerRegistry
 *   - ../../../config/cctOpenDataConfig
 *
 * DATA FLOW:
 *   Input: Mock Esri FeatureServer responses & deterministic tariff inputs
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for Municipal Energy Wheeling & IPP Offtaker Workbench.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { COCT_ODP_LAYERS } from '../../../registry/gisEndpoints';
import { getLayer, layerDataRights } from '../../../registry/mapLayerRegistry';
import { CCT_OPEN_DATA_CONFIG } from '../../../config/cctOpenDataConfig';
import {
  COCT_LARGE_USER_HV_TOU,
  COCT_LARGE_USER_LV_TOU,
  COCT_LARGE_USER_MV_TOU,
  getDefaultPlanForBranch,
  reconcileTariffVat,
} from '../../solar/tariffPlanStore';
import { clearGridCapacityCache } from '../gridCapacityService';
import {
  EnergyWheelingInputError,
  calculateWheelingSavings,
  clearSupplyAuthorityCache,
  querySupplyAuthority,
  screenParcelEnergyWheeling,
  screenSuburbLoadClusters,
} from '../energyWheelingService';

function mockJsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
    json: async () => body,
  } as unknown as Response;
}

describe('Energy Wheeling Registry & Guardrails', () => {
  it('registers ODP_SPLIT_1/FeatureServer/3 in gisEndpoints and mapLayerRegistry as approved', () => {
    assert.ok(
      COCT_ODP_LAYERS.electricitySupplyAuthority.url.endsWith('ODP_SPLIT_1/FeatureServer/3'),
      'COCT_ODP_LAYERS.electricitySupplyAuthority must point to ODP_SPLIT_1/FeatureServer/3',
    );
    const layer = getLayer('electricity_supply_authority');
    assert.ok(layer, 'electricity_supply_authority must exist in MAP_LAYER_REGISTRY');
    assert.strictEqual(layer.category, 'infrastructure');
    assert.strictEqual(layerDataRights('electricity_supply_authority'), 'approved');
    assert.strictEqual(
      (layer.metadata as { primaryAttribute?: string })?.primaryAttribute,
      'SUPPLY_AUTHORITY',
    );
  });

  it('keeps DATA-036 prepaidElectricityDataset fail-closed with queryUrl: null', () => {
    assert.strictEqual(CCT_OPEN_DATA_CONFIG.prepaidElectricityDataset.queryUrl, null);
  });
});

describe('Large User LV/MV/HV TOU Tariffs & D-25 VAT Reconciliation', () => {
  it('resolves COMMERCIAL_LARGE to CoCT Large User TOU instead of COMMERCIAL_SMALL', () => {
    const coctLarge = getDefaultPlanForBranch('CITY_OF_CAPE_TOWN', 'COMMERCIAL_LARGE');
    assert.strictEqual(coctLarge.id, COCT_LARGE_USER_MV_TOU.id);
    assert.strictEqual(coctLarge.tariffClass, 'COMMERCIAL_LARGE');
    assert.strictEqual(coctLarge.effectiveFiscalYear, '2024/2025');
    assert.strictEqual(coctLarge.wheelingEligible, true);
    assert.strictEqual(coctLarge.requiresAmiMeter, true);

    const eskomLarge = getDefaultPlanForBranch('ESKOM_DIRECT', 'COMMERCIAL_LARGE');
    assert.strictEqual(eskomLarge.tariffClass, 'COMMERCIAL_LARGE');
    assert.strictEqual(eskomLarge.wheelingEligible, false);
  });

  it('passes reconcileTariffVat for all CoCT Large User LV, MV, and HV TOU plans', () => {
    for (const plan of [COCT_LARGE_USER_LV_TOU, COCT_LARGE_USER_MV_TOU, COCT_LARGE_USER_HV_TOU]) {
      assert.ok(plan.publishedExVatZar !== undefined, `${plan.id} must have publishedExVatZar`);
      assert.ok(plan.publishedInclVatZar !== undefined, `${plan.id} must have publishedInclVatZar`);
      const check = reconcileTariffVat(plan.publishedExVatZar!, plan.publishedInclVatZar);
      assert.strictEqual(
        check.discrepancyFlagged,
        false,
        `${plan.id} must reconcile ex-VAT * 1.15 cleanly`,
      );
    }
  });
});

describe('EnergyWheelingService — Supply Authority & Eligibility Screening', () => {
  beforeEach(() => {
    clearSupplyAuthorityCache();
    clearGridCapacityCache();
  });

  it('rejects Null Island [0, 0] coordinates with EnergyWheelingInputError', async () => {
    await assert.rejects(
      () => querySupplyAuthority({ coordinates: [0, 0] }),
      (err: unknown) => err instanceof EnergyWheelingInputError,
    );
  });

  it('fails over from citymaps.capetown.gov.za to esapqa.capetown.gov.za and resolves CCT', async () => {
    const calledUrls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.includes('citymaps.capetown.gov.za')) {
        return mockJsonResponse({ error: { code: 500, message: 'Service unavailable' } }, 200);
      }
      return mockJsonResponse({
        features: [{ attributes: { OBJECTID: 14, SUPPLY_AUTHORITY: 'CCT' } }],
      });
    };

    const result = await querySupplyAuthority(
      { coordinates: [18.5174, -33.8686] },
      { fetchImpl },
    );

    assert.strictEqual(calledUrls.length, 2);
    assert.ok(calledUrls[0].includes('citymaps.capetown.gov.za'));
    assert.ok(calledUrls[1].includes('esapqa.capetown.gov.za'));
    assert.strictEqual(result.evidenceTier, 'TIER_1_OFFICIAL_SUPPLY_AUTHORITY');
    assert.strictEqual(result.supplyAuthority, 'CCT');
    assert.strictEqual(result.applicableDistributor, 'CITY_OF_CAPE_TOWN');
  });

  it('blocks CoCT municipal wheeling explicitly when parcel falls inside Eskom direct-supply polygon', async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('ODP_SPLIT_1/FeatureServer/3')) {
        return mockJsonResponse({
          features: [{ attributes: { OBJECTID: 22, SUPPLY_AUTHORITY: 'Eskom' } }],
        });
      }
      return mockJsonResponse({ features: [] });
    };

    const screening = await screenParcelEnergyWheeling(
      { coordinates: [18.5103, -33.8932], voltageTier: 'MV', amiMeterInstalled: true },
      { fetchImpl },
    );

    assert.strictEqual(screening.supplyAuthority.supplyAuthority, 'Eskom');
    assert.strictEqual(screening.supplyAuthority.applicableDistributor, 'ESKOM_DIRECT');
    assert.strictEqual(screening.eligibilityStatus, 'INELIGIBLE');
    assert.strictEqual(screening.recommendedTariffPlan, null);
    assert.ok(screening.eligibilityHeadline.toLowerCase().includes('eskom'));
  });

  it('returns ELIGIBLE when CCT supply, substation headroom, AMI meter, and Large User TOU are confirmed', async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('ODP_SPLIT_1/FeatureServer/3')) {
        return mockJsonResponse({
          features: [{ attributes: { OBJECTID: 9, SUPPLY_AUTHORITY: 'CCT' } }],
        });
      }
      if (url.includes('ODP_SPLIT_12/FeatureServer/37')) {
        return mockJsonResponse({
          features: [
            {
              attributes: {
                OBJECTID: 101,
                MAINSUBSTATION: 'Montague Gardens',
                VOLTAGE: '132/11kV',
                Instld_MVA: 120,
                Firm_MVA: 80,
                Spare: 1,
                NumSpreBkr: 4,
              },
            },
          ],
        });
      }
      return mockJsonResponse({ features: [] });
    };

    const screening = await screenParcelEnergyWheeling(
      {
        coordinates: [18.5174, -33.8686],
        voltageTier: 'MV',
        amiMeterInstalled: true,
        onLargeUserTouTariff: true,
      },
      { fetchImpl },
    );

    assert.strictEqual(screening.eligibilityStatus, 'ELIGIBLE');
    assert.strictEqual(screening.supplyAuthority.supplyAuthority, 'CCT');
    assert.strictEqual(screening.substationHeadroom.nearestSubstationName, 'Montague Gardens');
    assert.strictEqual(screening.substationHeadroom.hasPublishedHeadroom, true);
    assert.strictEqual(screening.recommendedTariffPlan?.id, COCT_LARGE_USER_MV_TOU.id);
  });

  it('preserves D-24 distributor neutrality (applicableDistributor: null) on upstream outage', async () => {
    const fetchImpl: typeof fetch = async () => mockJsonResponse({}, 503);

    const screening = await screenParcelEnergyWheeling(
      { coordinates: [18.4241, -33.9249] },
      { fetchImpl },
    );

    assert.strictEqual(screening.supplyAuthority.evidenceTier, 'UPSTREAM_UNAVAILABLE');
    assert.strictEqual(screening.supplyAuthority.applicableDistributor, null);
    assert.strictEqual(screening.eligibilityStatus, 'UNAVAILABLE');
  });
});

describe('Wheeling Tariff Net-Savings Calculator & Suburb Load-Cluster Screening', () => {
  it('computes deterministic annual wheeling net savings for LV, MV, and HV TOU inputs', () => {
    const lv = calculateWheelingSavings({
      voltageTier: 'LV',
      annualConsumptionKwh: 1_500_000,
      monthlyMaxDemandKva: 400,
      wheeledEnergySharePercent: 60,
      ippPpaRateZarPerKwh: 1.4,
    });
    const mv = calculateWheelingSavings({
      voltageTier: 'MV',
      annualConsumptionKwh: 1_500_000,
      monthlyMaxDemandKva: 400,
      wheeledEnergySharePercent: 60,
      ippPpaRateZarPerKwh: 1.4,
    });
    const hv = calculateWheelingSavings({
      voltageTier: 'HV',
      annualConsumptionKwh: 1_500_000,
      monthlyMaxDemandKva: 400,
      wheeledEnergySharePercent: 60,
      ippPpaRateZarPerKwh: 1.4,
    });

    for (const res of [lv, mv, hv]) {
      assert.ok(res.baselineAnnualTotalExVatZar > 0);
      assert.ok(res.wheeledUseOfSystemCostExVatZar > 0);
      assert.ok(res.netAnnualSavingsExVatZar > 0);
      assert.strictEqual(
        res.netAnnualSavingsInclVatZar,
        Math.round((res.baselineAnnualTotalInclVatZar - res.wheeledAnnualTotalInclVatZar) * 100) / 100,
      );
      assert.strictEqual(res.vatReconciliation.discrepancyFlagged, false);
    }

    // D-25 discrepancy flagging without mutating published figure
    const flagged = calculateWheelingSavings({
      voltageTier: 'MV',
      annualConsumptionKwh: 1_000_000,
      monthlyMaxDemandKva: 250,
      wheeledEnergySharePercent: 50,
      ippPpaRateZarPerKwh: 1.45,
      publishedInclVatReferenceZar: 3.5,
    });
    assert.strictEqual(flagged.vatReconciliation.discrepancyFlagged, true);
    assert.strictEqual(flagged.vatReconciliation.publishedInclVatZar, 3.5);
  });

  it('ranks CoCT suburbs by DATA-035 kWh demand and fails closed when suburb_boundaries rights are unapproved', () => {
    const blocked = screenSuburbLoadClusters({
      suburbBoundariesRightsApproved: false,
      candidates: [],
    });
    assert.strictEqual(blocked.rightsApproved, false);
    assert.strictEqual(blocked.available, false);
    assert.strictEqual(blocked.entries.length, 0);

    const ranked = screenSuburbLoadClusters({
      suburbBoundariesRightsApproved: true,
      candidates: [
        {
          suburb: 'Century City',
          coordinates: [18.5103, -33.8932],
          latestAnnualizedKwh: 90_000_000,
          latestPeriod: '2026-09',
          billingAvailable: true,
          supplyAuthority: 'Eskom',
          nearestSubstation: 'Eskom Direct',
          installedMva: null,
          firmMva: null,
          spareCapacityFlag: null,
        },
        {
          suburb: 'Paarden Eiland',
          coordinates: [18.4728, -33.9125],
          latestAnnualizedKwh: 28_000_000,
          latestPeriod: '2026-09',
          billingAvailable: true,
          supplyAuthority: 'CCT',
          nearestSubstation: 'Roggebaai',
          installedMva: 90,
          firmMva: 60,
          spareCapacityFlag: 1,
        },
        {
          suburb: 'Montague Gardens',
          coordinates: [18.5174, -33.8686],
          latestAnnualizedKwh: 52_000_000,
          latestPeriod: '2026-09',
          billingAvailable: true,
          supplyAuthority: 'CCT',
          nearestSubstation: 'Montague Gardens',
          installedMva: 120,
          firmMva: 80,
          spareCapacityFlag: 1,
        },
      ],
    });

    assert.strictEqual(ranked.rightsApproved, true);
    assert.strictEqual(ranked.entries[0].suburb, 'Montague Gardens');
    assert.strictEqual(ranked.entries[1].suburb, 'Paarden Eiland');
    assert.strictEqual(ranked.entries[2].suburb, 'Century City');
    assert.strictEqual(ranked.entries[2].municipalWheelingEligible, false);
    assert.strictEqual(ranked.provenance.prepaidElectricityEnabled, false);
  });
});
