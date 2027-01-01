/**
 * ============================================================
 * FILE: scripts/energy-wheeling.test.ts
 * PURPOSE:
 *   Unit and integration tests for the City of Cape Town Municipal Energy
 *   Wheeling & IPP Offtaker Workbench across registry, domain service,
 *   Large User TOU tariff store, savings calculator, suburb load-cluster
 *   screening, sealed PDF dossier export, verification ledger, and routes.
 *
 * RESPONSIBILITIES:
 *   - Verify ODP_SPLIT_1/FeatureServer/3 registration and DATA-036 fail-closed guard
 *   - Verify supply-authority lookup, failover, 15-min TTL caching, Null Island
 *     rejection, and distributor neutrality on upstream failure or unmapped polygons
 *   - Verify Eskom direct supply -> INELIGIBLE and CoCT + substation headroom -> PASS/CONDITIONAL
 *   - Verify COMMERCIAL_LARGE Large User LV/MV/HV TOU tariff resolution & VAT checks
 *   - Verify wheeling tariff net-savings calculator & VAT discrepancy flagging
 *   - Verify suburb load-cluster ranking and graceful degradation
 *   - Verify sealed wheeling qualification dossier PDF bytes and verification ledger sealing
 *   - Verify HTTP route status codes (401, 400, 200, 502/504)
 *
 * ARCHITECTURE ROLE:
 *   Automated regression gate executed via `npx tsx --test scripts/energy-wheeling.test.ts`.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { COCT_ODP_LAYERS } from '../src/registry/gisEndpoints';
import { getLayer } from '../src/registry/mapLayerRegistry';
import { CCT_OPEN_DATA_CONFIG } from '../src/config/cctOpenDataConfig';
import {
  COCT_LARGE_USER_HV_TOU,
  COCT_LARGE_USER_LV_TOU,
  COCT_LARGE_USER_MV_TOU,
  ESKOM_DIRECT_LARGE_USER_MEGAFLEX,
  getCoctLargeUserTouPlan,
  getDefaultPlanForBranch,
  reconcileTariffVat,
} from '../src/services/solar/tariffPlanStore';
import {
  EnergyWheelingInputError,
  ODP_SPLIT_1_HOSTS,
  calculateWheelingTariffSavings,
  clearSupplyAuthorityCache,
  extractSupplyAuthorityAttribute,
  querySupplyAuthority,
  rankSuburbLoadClusters,
  screenEnergyWheeling,
} from '../src/services/infrastructure/energyWheelingService';
import { clearGridCapacityCache } from '../src/services/infrastructure/gridCapacityService';
import { buildWheelingQualificationDossierPdf } from '../src/services/dossierPdfService';
import {
  DossierVerificationLedger,
  recordWheelingQualificationDossier,
} from '../src/server/routes/dossierVerificationLedger';
import {
  handleEnergyWheelingRequest,
  handleWheelingDossierExportRequest,
} from '../src/server/routes/energyWheelingRoutes';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeJsonResponse(body: unknown, status = 200): globalThis.Response {
  return new globalThis.Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeMockExpressRes() {
  let statusCode = 200;
  let payload: unknown = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(body: unknown) {
      payload = body;
      return res;
    },
    getStatus: () => statusCode,
    getPayload: () => payload,
  };
  return res as unknown as ExpressResponse & {
    getStatus: () => number;
    getPayload: () => unknown;
  };
}

function makeDualFetch(opts: {
  supplyAuthority?: string | null;
  supplyStatus?: number;
  failPrimarySupply?: boolean;
  dxFeatures?: Array<{ attributes: Record<string, unknown> }>;
  hvFeatures?: Array<{ attributes: Record<string, unknown> }>;
  gridStatus?: number;
  calls?: string[];
}): typeof fetch {
  return (async (input: string | URL) => {
    const url = String(input);
    opts.calls?.push(url);

    if (url.includes('ODP_SPLIT_1/FeatureServer/3')) {
      if (opts.failPrimarySupply && url.startsWith(ODP_SPLIT_1_HOSTS[0])) {
        throw new Error('ECONNREFUSED primary host');
      }
      if (opts.supplyStatus && opts.supplyStatus !== 200) {
        return makeJsonResponse({ error: 'upstream failure' }, opts.supplyStatus);
      }
      if (opts.supplyAuthority === null) {
        return makeJsonResponse({ features: [] });
      }
      return makeJsonResponse({
        features: [
          {
            attributes: {
              OBJECTID: 42,
              SUPPLY_AUTHORITY: opts.supplyAuthority ?? 'CCT',
            },
          },
        ],
      });
    }

    if (url.includes('ODP_SPLIT_12/FeatureServer/37')) {
      if (opts.gridStatus && opts.gridStatus !== 200) {
        return makeJsonResponse({ error: 'grid error' }, opts.gridStatus);
      }
      return makeJsonResponse({
        features: opts.dxFeatures ?? [
          {
            attributes: {
              OBJECTID: 101,
              MAINSUBSTATION: 'PAARDEN EILAND MAIN',
              VOLTAGE: '132/11 kV',
              Instld_MVA: 120,
              Firm_MVA: 80,
              NumSpreBkr: 4,
              Spare: 1,
              Year: 2025,
            },
          },
        ],
      });
    }

    if (url.includes('ODP_SPLIT_12/FeatureServer/36')) {
      if (opts.gridStatus && opts.gridStatus !== 200) {
        return makeJsonResponse({ error: 'grid error' }, opts.gridStatus);
      }
      return makeJsonResponse({
        features: opts.hvFeatures ?? [
          {
            attributes: {
              OBJECTID: 202,
              Substation: 'KENSINGTON HV',
              Voltage_kV: 132,
              Instld_MVA: 240,
              NumSpreBkr: 2,
              Year: 2025,
            },
          },
        ],
      });
    }

    throw new Error(`Unexpected fetch URL in test: ${url}`);
  }) as typeof fetch;
}

// ---------------------------------------------------------------------------
// 1. Registry & Guardrails
// ---------------------------------------------------------------------------

describe('Energy Wheeling GIS Registry & Guardrails', () => {
  it('registers ODP_SPLIT_1/FeatureServer/3 in gisEndpoints and mapLayerRegistry as approved', () => {
    const endpoint = COCT_ODP_LAYERS.electricitySupplyAuthority;
    assert.ok(endpoint, 'electricitySupplyAuthority must exist in COCT_ODP_LAYERS');
    assert.equal(endpoint.layerId, 3);
    assert.match(endpoint.url, /ODP_SPLIT_1\/FeatureServer\/3$/);

    const layer = getLayer('electricity_supply_authority');
    assert.ok(layer, 'electricity_supply_authority must be registered in mapLayerRegistry');
    assert.equal(layer.category, 'infrastructure');
    assert.equal(layer.rights, 'approved');
    assert.equal(layer.licenceDatasetId, 'DATA-044');
    assert.equal(layer.url, endpoint.url);
    assert.equal(layer.metadata?.supplyAuthorityField, 'SUPPLY_AUTHORITY');
  });

  it('keeps DATA-036 prepaidElectricityDataset fail-closed with queryUrl: null', () => {
    assert.equal(
      CCT_OPEN_DATA_CONFIG.prepaidElectricityDataset.rightsLayerId,
      'cct_prepaid_electricity',
    );
    assert.equal(CCT_OPEN_DATA_CONFIG.prepaidElectricityDataset.queryUrl, null);
  });
});

// ---------------------------------------------------------------------------
// 2. Supply Authority Lookup, Failover, Cache & Distributor Neutrality
// ---------------------------------------------------------------------------

describe('querySupplyAuthority', () => {
  beforeEach(() => {
    clearSupplyAuthorityCache();
    clearGridCapacityCache();
  });

  it('resolves CCT and Eskom SUPPLY_AUTHORITY attributes accurately', () => {
    assert.deepEqual(extractSupplyAuthorityAttribute({ SUPPLY_AUTHORITY: 'CCT' }), {
      supplyAuthority: 'CCT',
      rawSupplyAuthority: 'CCT',
      applicableDistributor: 'CITY_OF_CAPE_TOWN',
      objectId: null,
    });
    assert.deepEqual(extractSupplyAuthorityAttribute({ SUPPLY_AUTHORITY: 'Eskom' }), {
      supplyAuthority: 'ESKOM',
      rawSupplyAuthority: 'Eskom',
      applicableDistributor: 'ESKOM_DIRECT',
      objectId: null,
    });
    assert.deepEqual(extractSupplyAuthorityAttribute({}), {
      supplyAuthority: 'UNKNOWN',
      rawSupplyAuthority: null,
      applicableDistributor: null,
      objectId: null,
    });
  });

  it('rejects Null Island [0, 0] and out-of-range coordinates with EnergyWheelingInputError', async () => {
    await assert.rejects(
      () => querySupplyAuthority({ coordinates: [0, 0] }),
      EnergyWheelingInputError,
    );
    await assert.rejects(
      () => querySupplyAuthority({ coordinates: [200, -33.9] }),
      EnergyWheelingInputError,
    );
  });

  it('fails over from citymaps.capetown.gov.za to esapqa.capetown.gov.za and caches for 15 minutes', async () => {
    const calls: string[] = [];
    let currentMs = 1_700_000_000_000;
    const now = () => new Date(currentMs);
    const fetchImpl = makeDualFetch({
      supplyAuthority: 'CCT',
      failPrimarySupply: true,
      calls,
    });

    const first = await querySupplyAuthority(
      { coordinates: [18.4812, -33.9095], parcelSg26: 'C01600070001234500000' },
      { fetchImpl, now },
    );

    assert.equal(first.evidenceTier, 'TIER_1_OFFICIAL_SUPPLY_AUTHORITY');
    assert.equal(first.supplyAuthority, 'CCT');
    assert.equal(first.applicableDistributor, 'CITY_OF_CAPE_TOWN');
    assert.equal(first.provenance.hostUsed, ODP_SPLIT_1_HOSTS[1]);
    assert.equal(calls.length, 2, 'should attempt primary then failover host');

    // Second call within 15-minute TTL hits cache (no extra fetches)
    currentMs += 5 * 60 * 1000;
    const cached = await querySupplyAuthority(
      { coordinates: [18.4812, -33.9095] },
      { fetchImpl, now },
    );
    assert.equal(cached.supplyAuthority, 'CCT');
    assert.equal(calls.length, 2, 'cache hit must not perform upstream HTTP requests');

    // After 16 minutes TTL expires and refetches
    currentMs += 11 * 60 * 1000;
    await querySupplyAuthority({ coordinates: [18.4812, -33.9095] }, { fetchImpl, now });
    assert.equal(calls.length, 4, 'expired cache must re-query upstream');
  });

  it('preserves distributor neutrality (applicableDistributor === null) when unmapped or unreachable', async () => {
    const unmapped = await querySupplyAuthority(
      { coordinates: [18.42, -33.92] },
      { fetchImpl: makeDualFetch({ supplyAuthority: null }) },
    );
    assert.equal(unmapped.evidenceTier, 'NO_MAPPED_SUPPLY_POLYGON');
    assert.equal(unmapped.supplyAuthority, 'UNKNOWN');
    assert.equal(unmapped.applicableDistributor, null);

    clearSupplyAuthorityCache();
    const unavailable = await querySupplyAuthority(
      { coordinates: [18.42, -33.92] },
      { fetchImpl: makeDualFetch({ supplyStatus: 503 }) },
    );
    assert.equal(unavailable.evidenceTier, 'UPSTREAM_UNAVAILABLE');
    assert.equal(unavailable.supplyAuthority, 'UNKNOWN');
    assert.equal(unavailable.applicableDistributor, null);
  });
});

// ---------------------------------------------------------------------------
// 3. Wheeling Screening (CCT vs Eskom vs Outage)
// ---------------------------------------------------------------------------

describe('screenEnergyWheeling', () => {
  beforeEach(() => {
    clearSupplyAuthorityCache();
    clearGridCapacityCache();
  });

  it('marks Eskom direct supply polygons as INELIGIBLE for CoCT municipal wheeling', async () => {
    const result = await screenEnergyWheeling(
      { coordinates: [18.631, -33.891], notifiedMaxDemandKva: 500, hasAmiMeter: true },
      { fetchImpl: makeDualFetch({ supplyAuthority: 'ESKOM' }) },
    );

    assert.equal(result.eligibilityStatus, 'INELIGIBLE');
    assert.equal(result.supplyAuthority.supplyAuthority, 'ESKOM');
    assert.equal(result.supplyAuthority.applicableDistributor, 'ESKOM_DIRECT');
    assert.equal(result.recommendedTariffPlan, null);
  });

  it('marks CCT parcel with substation headroom, demand >= 100 kVA, and AMI meter as PASS', async () => {
    const result = await screenEnergyWheeling(
      { coordinates: [18.481, -33.909], notifiedMaxDemandKva: 750, hasAmiMeter: true },
      { fetchImpl: makeDualFetch({ supplyAuthority: 'CCT' }) },
    );

    assert.equal(result.eligibilityStatus, 'PASS');
    assert.equal(result.supplyAuthority.applicableDistributor, 'CITY_OF_CAPE_TOWN');
    assert.equal(result.recommendedVoltageLevel, 'MV');
    assert.equal(result.recommendedTariffPlan?.id, COCT_LARGE_USER_MV_TOU.id);
    assert.equal(result.substationHeadroom.nearestSubstationName, 'PAARDEN EILAND MAIN');
    assert.ok((result.substationHeadroom.estimatedHeadroomMva ?? 0) > 0);
  });

  it('marks CCT parcel without confirmed AMI meter as CONDITIONAL', async () => {
    const result = await screenEnergyWheeling(
      { coordinates: [18.481, -33.909], notifiedMaxDemandKva: 250, hasAmiMeter: false },
      { fetchImpl: makeDualFetch({ supplyAuthority: 'CCT' }) },
    );

    assert.equal(result.eligibilityStatus, 'CONDITIONAL');
    assert.equal(result.recommendedVoltageLevel, 'LV');
    const amiItem = result.amiChecklist.find((item) => item.id === 'ami-smart-meter');
    assert.equal(amiItem?.status, 'action_required');
  });

  it('degrades cleanly to UNAVAILABLE when supply-authority upstream fails', async () => {
    const result = await screenEnergyWheeling(
      { coordinates: [18.481, -33.909] },
      { fetchImpl: makeDualFetch({ supplyStatus: 503 }) },
    );

    assert.equal(result.eligibilityStatus, 'UNAVAILABLE');
    assert.equal(result.supplyAuthority.applicableDistributor, null);
  });
});

// ---------------------------------------------------------------------------
// 4. COMMERCIAL_LARGE Tariff Store & Wheeling Savings Calculator
// ---------------------------------------------------------------------------

describe('COMMERCIAL_LARGE Large User TOU Plans & Wheeling Calculator', () => {
  it('resolves COMMERCIAL_LARGE to Large User TOU plans instead of COMMERCIAL_SMALL', () => {
    const coctLarge = getDefaultPlanForBranch('CITY_OF_CAPE_TOWN', 'COMMERCIAL_LARGE');
    assert.equal(coctLarge.tariffClass, 'COMMERCIAL_LARGE');
    assert.equal(coctLarge.id, COCT_LARGE_USER_MV_TOU.id);

    const eskomLarge = getDefaultPlanForBranch('ESKOM_DIRECT', 'COMMERCIAL_LARGE');
    assert.equal(eskomLarge.tariffClass, 'COMMERCIAL_LARGE');
    assert.equal(eskomLarge.id, ESKOM_DIRECT_LARGE_USER_MEGAFLEX.id);

    assert.equal(getCoctLargeUserTouPlan('LV').id, COCT_LARGE_USER_LV_TOU.id);
    assert.equal(getCoctLargeUserTouPlan('MV').id, COCT_LARGE_USER_MV_TOU.id);
    assert.equal(getCoctLargeUserTouPlan('HV').id, COCT_LARGE_USER_HV_TOU.id);
  });

  it('calculates positive net wheeling savings and reconciles 15% VAT without mutating rates', () => {
    const calc = calculateWheelingTariffSavings({
      voltageLevel: 'MV',
      annualConsumptionKwh: 3_600_000,
      notifiedMaxDemandKva: 750,
      ppaRateZarPerKwhExVat: 1.25,
      wheeledSharePercent: 75,
    });

    assert.equal(calc.tariffPlanId, COCT_LARGE_USER_MV_TOU.id);
    assert.equal(calc.wheeledEnergyKwh, 2_700_000);
    assert.equal(calc.residualMunicipalKwh, 900_000);
    assert.ok(calc.netAnnualSavingsExVat > 0, 'competitive PPA should produce positive savings');
    assert.ok(calc.netAnnualSavingsInclVat > calc.netAnnualSavingsExVat);
    assert.equal(calc.vatReconciliation.discrepancyFlagged, false);

    // Explicitly verify VAT discrepancy flagging when published incl-VAT diverges from ex-VAT * 1.15
    const discrepant = calculateWheelingTariffSavings({
      voltageLevel: 'MV',
      annualConsumptionKwh: 3_600_000,
      notifiedMaxDemandKva: 750,
      ppaRateZarPerKwhExVat: 1.25,
      wheeledSharePercent: 75,
      publishedInclVatReferenceZar: calc.baselineAnnualTotalExVat * 1.22,
    });
    assert.equal(discrepant.vatReconciliation.discrepancyFlagged, true);
    assert.equal(
      discrepant.baselineAnnualTotalExVat,
      calc.baselineAnnualTotalExVat,
      'VAT reconciliation must never mutate published ex-VAT tariff calculations',
    );

    // Sanity check reconcileTariffVat directly on Large User LV demand charge
    const vatCheck = reconcileTariffVat(COCT_LARGE_USER_LV_TOU.demandChargeZarPerKva ?? 0);
    assert.equal(vatCheck.discrepancyFlagged, false);
  });
});

// ---------------------------------------------------------------------------
// 5. Suburb Load-Cluster Screening
// ---------------------------------------------------------------------------

describe('rankSuburbLoadClusters', () => {
  it('ranks CoCT suburbs by kWh demand & headroom, excludes Eskom, and degrades unavailable billing', () => {
    const ranked = rankSuburbLoadClusters([
      {
        suburb: 'Bellville South (Eskom)',
        annualisedKwh: 90_000_000,
        annualisedBilledZar: 220_000_000,
        monthsAvailable: 12,
        billingAvailable: true,
        supplyAuthority: 'ESKOM',
        nearestSubstationName: 'STIKLAND',
        estimatedHeadroomMva: 40,
        spareBreakers: 3,
      },
      {
        suburb: 'Paarden Eiland',
        annualisedKwh: 55_000_000,
        annualisedBilledZar: 138_000_000,
        monthsAvailable: 12,
        billingAvailable: true,
        supplyAuthority: 'CCT',
        nearestSubstationName: 'PAARDEN EILAND MAIN',
        estimatedHeadroomMva: 32,
        spareBreakers: 4,
      },
      {
        suburb: 'Montague Gardens',
        annualisedKwh: 72_000_000,
        annualisedBilledZar: 180_000_000,
        monthsAvailable: 12,
        billingAvailable: true,
        supplyAuthority: 'CCT',
        nearestSubstationName: 'MONTAGUE MAIN',
        estimatedHeadroomMva: 18,
        spareBreakers: 2,
      },
      {
        suburb: 'Unbilled Industrial Node',
        annualisedKwh: null,
        annualisedBilledZar: null,
        monthsAvailable: 0,
        billingAvailable: false,
        supplyAuthority: 'CCT',
        nearestSubstationName: null,
        estimatedHeadroomMva: null,
        spareBreakers: null,
      },
    ]);

    assert.equal(ranked[0].suburb, 'Montague Gardens');
    assert.equal(ranked[0].rank, 1);
    assert.equal(ranked[0].wheelingFitTier, 'HIGH_PRIORITY');

    assert.equal(ranked[1].suburb, 'Paarden Eiland');
    assert.equal(ranked[1].rank, 2);

    const eskomRow = ranked.find((r) => r.suburb === 'Bellville South (Eskom)');
    assert.equal(eskomRow?.wheelingFitTier, 'ESKOM_EXCLUDED');
    assert.equal(eskomRow?.rank, null);

    const unbilledRow = ranked.find((r) => r.suburb === 'Unbilled Industrial Node');
    assert.equal(unbilledRow?.wheelingFitTier, 'UNAVAILABLE');
    assert.equal(unbilledRow?.rank, null);
  });
});

// ---------------------------------------------------------------------------
// 6. Sealed Wheeling Qualification Dossier PDF & Verification Ledger
// ---------------------------------------------------------------------------

describe('Sealed Wheeling Qualification Dossier PDF & Verification Ledger', () => {
  it('generates a valid PDF and records a verifiable digest + shortCode in DossierVerificationLedger', async () => {
    clearSupplyAuthorityCache();
    clearGridCapacityCache();

    const screening = await screenEnergyWheeling(
      { coordinates: [18.481, -33.909], notifiedMaxDemandKva: 750, hasAmiMeter: true },
      { fetchImpl: makeDualFetch({ supplyAuthority: 'CCT' }) },
    );
    const economics = calculateWheelingTariffSavings({
      voltageLevel: 'MV',
      annualConsumptionKwh: 3_600_000,
      notifiedMaxDemandKva: 750,
      ppaRateZarPerKwhExVat: 1.25,
      wheeledSharePercent: 75,
    });

    const ledger = new DossierVerificationLedger();
    const record = recordWheelingQualificationDossier(ledger, {
      erfNumber: '12345',
      suburb: 'Paarden Eiland',
      parcelSg26: 'C01600070001234500000',
      coordinates: [18.481, -33.909],
      tenantId: 'tenant-1',
      eligibilityStatus: screening.eligibilityStatus,
      supplyAuthority: screening.supplyAuthority.supplyAuthority,
      applicableDistributor: screening.supplyAuthority.applicableDistributor,
      nearestSubstationName: screening.substationHeadroom.nearestSubstationName,
      recommendedTariffPlanId: economics.tariffPlanId,
      netAnnualSavingsExVat: economics.netAnnualSavingsExVat,
      netAnnualSavingsInclVat: economics.netAnnualSavingsInclVat,
      statutoryNotice: screening.statutoryNotice,
      provenanceSources: [screening.supplyAuthority.provenance.sourceLayer],
    });

    assert.match(record.shortCode, /^CW-[0-9A-F]{8}$/);
    assert.equal(record.sha256Digest.length, 64);
    assert.ok(ledger.findByIdOrShortCode(record.shortCode), 'shortCode must verify in ledger');
    assert.ok(ledger.findByDigestOrPrefix(record.sha256Digest), 'SHA-256 digest must verify in ledger');

    const pdfBytes = await buildWheelingQualificationDossierPdf({
      erfNumber: '12345',
      suburb: 'Paarden Eiland',
      parcelSg26: 'C01600070001234500000',
      coordinates: [18.481, -33.909],
      screening,
      economics,
      sealDigestHex: record.sha256Digest,
      sealShortCode: record.shortCode,
    });

    assert.ok(pdfBytes instanceof Uint8Array);
    assert.ok(pdfBytes.byteLength > 1500, 'PDF must contain non-trivial document bytes');
    const header = new TextDecoder().decode(pdfBytes.slice(0, 5));
    assert.equal(header, '%PDF-');
  });
});

// ---------------------------------------------------------------------------
// 7. Express Route Handlers (Auth, Validation, Upstream Fail-Closed, Export)
// ---------------------------------------------------------------------------

describe('energyWheelingRoutes handlers', () => {
  beforeEach(() => {
    clearSupplyAuthorityCache();
    clearGridCapacityCache();
  });

  it('rejects unauthenticated requests with 401 and Null Island with 400', async () => {
    const resUnauth = makeMockExpressRes();
    await handleEnergyWheelingRequest(
      { query: { lng: '18.481', lat: '-33.909' } } as unknown as ExpressRequest,
      resUnauth,
    );
    assert.equal(resUnauth.getStatus(), 401);

    const resNullIsland = makeMockExpressRes();
    await handleEnergyWheelingRequest(
      {
        auth: { tenantId: 'tenant-1' },
        query: { lng: '0', lat: '0' },
      } as unknown as ExpressRequest,
      resNullIsland,
    );
    assert.equal(resNullIsland.getStatus(), 400);
  });

  it('returns 200 on valid authenticated screening and 502 on supply-authority outage', async () => {
    const resOk = makeMockExpressRes();
    await handleEnergyWheelingRequest(
      {
        auth: { tenantId: 'tenant-1' },
        query: { lng: '18.481', lat: '-33.909', notifiedMaxDemandKva: '750', hasAmiMeter: 'true' },
      } as unknown as ExpressRequest,
      resOk,
      { fetchImpl: makeDualFetch({ supplyAuthority: 'CCT' }) },
    );
    assert.equal(resOk.getStatus(), 200);
    const body = resOk.getPayload() as { data: { eligibilityStatus: string } };
    assert.equal(body.data.eligibilityStatus, 'PASS');

    clearSupplyAuthorityCache();
    const resDown = makeMockExpressRes();
    await handleEnergyWheelingRequest(
      {
        auth: { tenantId: 'tenant-1' },
        query: { lng: '18.481', lat: '-33.909' },
      } as unknown as ExpressRequest,
      resDown,
      { fetchImpl: makeDualFetch({ supplyStatus: 503 }) },
    );
    assert.equal(resDown.getStatus(), 502);
  });

  it('exports a sealed PDF dossier via POST handler and records it in the verification ledger', async () => {
    const ledger = new DossierVerificationLedger();
    const res = makeMockExpressRes();
    await handleWheelingDossierExportRequest(
      {
        auth: { tenantId: 'tenant-1', email: 'analyst@capewise.co.za' },
        body: {
          coordinates: [18.481, -33.909],
          erfNumber: '9876',
          suburb: 'Paarden Eiland',
          voltageLevel: 'MV',
          annualConsumptionKwh: 3_600_000,
          notifiedMaxDemandKva: 750,
          ppaRateZarPerKwhExVat: 1.25,
          wheeledSharePercent: 75,
          hasAmiMeter: true,
        },
      } as unknown as ExpressRequest,
      res,
      {
        fetchImpl: makeDualFetch({ supplyAuthority: 'CCT' }),
        verificationLedger: ledger,
      },
    );

    assert.equal(res.getStatus(), 200);
    const payload = res.getPayload() as {
      filename: string;
      pdfBase64: string;
      shortCode: string | null;
      sha256Digest: string | null;
    };
    assert.ok(payload.pdfBase64.length > 1000);
    assert.match(payload.filename, /^CapeWise-Wheeling-Qualification-Erf-.*\.pdf$/);
    assert.ok(payload.shortCode);
    assert.ok(ledger.findByIdOrShortCode(payload.shortCode!));
  });
});
