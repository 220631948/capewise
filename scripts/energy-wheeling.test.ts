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
  createEnergyWheelingRouter,
  handleEnergyWheelingRequest,
  handleWheelingDossierExportRequest,
} from '../src/server/routes/energyWheelingRoutes';
import { computeArtifactDigest } from '../src/services/reports/ReportSealEngine';
import { ReportSealStore } from '../src/services/reports/ReportSealStore';
import {
  handleArtifactLookup,
  handleArtifactVerification,
} from '../src/services/reports/ReportVerificationService';
import type { ReportSealRecord } from '../src/services/reports/types';
import { SubscriptionStore } from '../src/services/billing/SubscriptionStore';
import type { SubscriptionRecord } from '../src/services/billing/types';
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
// 7. Express Route Handlers (Auth, Tenant Isolation, Fail-Closed Sealing, Quota)
// ---------------------------------------------------------------------------

function makeAuthedShape(overrides: {
  uid?: string;
  email?: string;
  role?: 'super_admin' | 'tenant_admin' | 'standard_user';
  isSuperAdmin?: boolean;
  tenantId?: string | null;
} = {}) {
  const uid = overrides.uid ?? 'user-1';
  const email = overrides.email ?? 'analyst@capewise.co.za';
  const role = overrides.role ?? 'standard_user';
  const isSuperAdmin = overrides.isSuperAdmin ?? role === 'super_admin';
  const tenantId = overrides.tenantId === undefined ? 'tenant-alpha' : overrides.tenantId;
  return {
    decodedToken: { uid, email, role, tenantId },
    identity: {
      uid,
      email,
      role,
      isSuperAdmin,
      tenantId,
    },
  };
}

function makeInMemoryFirestore(initialSubscriptions: Record<string, SubscriptionRecord> = {}) {
  const collections = new Map<string, Map<string, Record<string, unknown>>>();
  collections.set('report_seals', new Map());
  const subs = new Map<string, Record<string, unknown>>();
  for (const [k, v] of Object.entries(initialSubscriptions)) {
    subs.set(k, { ...v });
  }
  collections.set('subscriptions', subs);

  const ensureCol = (name: string) => {
    let col = collections.get(name);
    if (!col) {
      col = new Map();
      collections.set(name, col);
    }
    return col;
  };

  const makeDocRef = (colName: string, id: string) => ({
    id,
    _colName: colName,
    async get() {
      const col = ensureCol(colName);
      const val = col.get(id);
      return {
        exists: val !== undefined,
        id,
        data: () => (val ? { ...val } : undefined),
      };
    },
    async set(data: Record<string, unknown>, opts?: { merge?: boolean }) {
      const col = ensureCol(colName);
      const existing = opts?.merge ? (col.get(id) ?? {}) : {};
      col.set(id, { ...existing, ...data });
    },
    async update(data: Record<string, unknown>) {
      const col = ensureCol(colName);
      const existing = col.get(id) ?? {};
      col.set(id, { ...existing, ...data });
    },
  });

  const db = {
    collection(name: string) {
      return {
        doc: (id: string) => makeDocRef(name, id),
        where: (field: string, _op: string, val: unknown) => ({
          limit: (n: number) => ({
            async get() {
              const col = ensureCol(name);
              const matches: Array<{ id: string; data: () => Record<string, unknown> }> = [];
              for (const [docId, docVal] of col.entries()) {
                if (docVal[field] === val) {
                  matches.push({ id: docId, data: () => ({ ...docVal }) });
                  if (matches.length >= n) break;
                }
              }
              return { empty: matches.length === 0, docs: matches };
            },
          }),
        }),
      };
    },
    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const tx = {
        get: (ref: ReturnType<typeof makeDocRef>) => ref.get(),
        set: (ref: ReturnType<typeof makeDocRef>, data: Record<string, unknown>, opts?: { merge?: boolean }) =>
          ref.set(data, opts),
        update: (ref: ReturnType<typeof makeDocRef>, data: Record<string, unknown>) =>
          ref.update(data),
      };
      return await fn(tx);
    },
    _collections: collections,
  };
  return db;
}

describe('energyWheelingRoutes handlers', () => {
  beforeEach(() => {
    clearSupplyAuthorityCache();
    clearGridCapacityCache();
  });

  it('rejects unauthenticated requests with 401, missing tenant with 403, and Null Island with 400', async () => {
    const resUnauth = makeMockExpressRes();
    await handleEnergyWheelingRequest(
      { query: { lng: '18.481', lat: '-33.909' } } as unknown as ExpressRequest,
      resUnauth,
    );
    assert.equal(resUnauth.getStatus(), 401);

    // Non-super-admin without tenantId must fail closed with 403 TENANT_REQUIRED (never fall back to 'default')
    const resMissingTenant = makeMockExpressRes();
    await handleEnergyWheelingRequest(
      {
        auth: makeAuthedShape({ tenantId: null }),
        query: { lng: '18.481', lat: '-33.909' },
      } as unknown as ExpressRequest,
      resMissingTenant,
    );
    assert.equal(resMissingTenant.getStatus(), 403);
    assert.equal((resMissingTenant.getPayload() as { code: string }).code, 'TENANT_REQUIRED');

    // Super-admin without tenant claim and without explicit target tenant also fails closed with 403
    const resSuperNoTenant = makeMockExpressRes();
    await handleEnergyWheelingRequest(
      {
        auth: makeAuthedShape({ role: 'super_admin', isSuperAdmin: true, tenantId: null }),
        query: { lng: '18.481', lat: '-33.909' },
      } as unknown as ExpressRequest,
      resSuperNoTenant,
    );
    assert.equal(resSuperNoTenant.getStatus(), 403);
    assert.equal((resSuperNoTenant.getPayload() as { code: string }).code, 'TENANT_REQUIRED');

    const resNullIsland = makeMockExpressRes();
    await handleEnergyWheelingRequest(
      {
        auth: makeAuthedShape({ tenantId: 'tenant-1' }),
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
        auth: makeAuthedShape({ tenantId: 'tenant-1' }),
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
        auth: makeAuthedShape({ tenantId: 'tenant-1' }),
        query: { lng: '18.481', lat: '-33.909' },
      } as unknown as ExpressRequest,
      resDown,
      { fetchImpl: makeDualFetch({ supplyStatus: 503 }) },
    );
    assert.equal(resDown.getStatus(), 502);
  });

  it('rejects POST dossier export with 403 TENANT_REQUIRED when tenant claim is missing', async () => {
    const db = makeInMemoryFirestore();
    const res = makeMockExpressRes();
    await handleWheelingDossierExportRequest(
      {
        auth: makeAuthedShape({ tenantId: null }),
        body: { coordinates: [18.481, -33.909], erfNumber: '9876', suburb: 'Paarden Eiland' },
      } as unknown as ExpressRequest,
      res,
      {
        fetchImpl: makeDualFetch({ supplyAuthority: 'CCT' }),
        getDb: () => db,
      },
    );
    assert.equal(res.getStatus(), 403);
    assert.equal((res.getPayload() as { code: string }).code, 'TENANT_REQUIRED');
    assert.equal(db._collections.get('report_seals')!.size, 0);
  });

  it('rejects POST dossier export with 402 QUOTA_EXHAUSTED when monthly quota is exhausted or subscription inactive', async () => {
    let fetchCalled = false;
    const db = makeInMemoryFirestore({
      'tenant-alpha': {
        tenantId: 'tenant-alpha',
        planId: 'free',
        status: 'active',
        currentPeriodStart: new Date(Date.now() - 86_400_000).toISOString(),
        currentPeriodEnd: new Date(Date.now() + 29 * 86_400_000).toISOString(),
        exportQuota: 3,
        exportsUsed: 3,
        maxUsers: 1,
        monthlyPriceZar: 0,
        cancelAtPeriodEnd: false,
        canceledAt: null,
        updatedAt: new Date().toISOString(),
      },
    });
    const res = makeMockExpressRes();
    await handleWheelingDossierExportRequest(
      {
        auth: makeAuthedShape({ tenantId: 'tenant-alpha' }),
        body: { coordinates: [18.481, -33.909], erfNumber: '1234', suburb: 'Cape Town' },
      } as unknown as ExpressRequest,
      res,
      {
        fetchImpl: async (...args) => {
          fetchCalled = true;
          return makeDualFetch({ supplyAuthority: 'CCT' })(...args);
        },
        getDb: () => db,
      },
    );

    assert.equal(res.getStatus(), 402);
    assert.equal((res.getPayload() as { code: string }).code, 'QUOTA_EXHAUSTED');
    assert.equal(fetchCalled, false, 'must block before screening or PDF rendering');
    assert.equal(db._collections.get('report_seals')!.size, 0, 'must not write any seal');
  });

  it('fails closed with 503 when Firestore stores are unavailable or throw', async () => {
    const resNoDb = makeMockExpressRes();
    await handleWheelingDossierExportRequest(
      {
        auth: makeAuthedShape({ tenantId: 'tenant-alpha' }),
        body: { coordinates: [18.481, -33.909], erfNumber: '1234', suburb: 'Cape Town' },
      } as unknown as ExpressRequest,
      resNoDb,
      {
        fetchImpl: makeDualFetch({ supplyAuthority: 'CCT' }),
        getDb: () => null,
      },
    );
    assert.equal(resNoDb.getStatus(), 503);
    assert.equal((resNoDb.getPayload() as { code: string }).code, 'SEAL_PERSISTENCE_UNAVAILABLE');

    let usageRecorded = false;
    const resSaveFails = makeMockExpressRes();
    await handleWheelingDossierExportRequest(
      {
        auth: makeAuthedShape({ tenantId: 'tenant-alpha' }),
        body: { coordinates: [18.481, -33.909], erfNumber: '1234', suburb: 'Cape Town' },
      } as unknown as ExpressRequest,
      resSaveFails,
      {
        fetchImpl: makeDualFetch({ supplyAuthority: 'CCT' }),
        sealStore: {
          async saveSeal() {
            throw new Error('Firestore write failed');
          },
        },
        subscriptionStore: {
          async checkExportEntitlement() {
            return { allowed: true, remaining: 3, exportsUsed: 0, exportQuota: 3, planId: 'free' };
          },
          async recordExportUsage() {
            usageRecorded = true;
            return { allowed: true, remaining: 2, exportsUsed: 1, exportQuota: 3, planId: 'free' };
          },
        },
      },
    );
    assert.equal(resSaveFails.getStatus(), 503);
    assert.equal((resSaveFails.getPayload() as { code: string }).code, 'SEAL_PERSISTENCE_UNAVAILABLE');
    assert.equal(usageRecorded, false, 'must not deduct quota when seal persistence fails');
  });

  it('rejects POST dossier export with 503 on UPSTREAM_UNAVAILABLE without sealing or deducting quota', async () => {
    const db = makeInMemoryFirestore({
      'tenant-alpha': {
        tenantId: 'tenant-alpha',
        planId: 'starter',
        status: 'active',
        currentPeriodStart: new Date(Date.now() - 86_400_000).toISOString(),
        currentPeriodEnd: new Date(Date.now() + 29 * 86_400_000).toISOString(),
        exportQuota: 10,
        exportsUsed: 1,
        maxUsers: 3,
        monthlyPriceZar: 499,
        cancelAtPeriodEnd: false,
        canceledAt: null,
        updatedAt: new Date().toISOString(),
      },
    });
    const res = makeMockExpressRes();
    await handleWheelingDossierExportRequest(
      {
        auth: makeAuthedShape({ tenantId: 'tenant-alpha' }),
        body: { coordinates: [18.481, -33.909], erfNumber: '9876', suburb: 'Paarden Eiland' },
      } as unknown as ExpressRequest,
      res,
      {
        fetchImpl: makeDualFetch({ supplyStatus: 503 }),
        getDb: () => db,
      },
    );

    assert.equal(res.getStatus(), 503);
    assert.equal((res.getPayload() as { code: string }).code, 'UPSTREAM_UNAVAILABLE');
    assert.equal(db._collections.get('report_seals')!.size, 0, 'no seal written on upstream outage');
    const sub = db._collections.get('subscriptions')!.get('tenant-alpha') as SubscriptionRecord;
    assert.equal(sub.exportsUsed, 1, 'no quota deducted on upstream outage');
  });

  it('exports a sealed PDF dossier, persists pdfBinarySha256 to ReportSealStore, deducts quota after seal, attributes real tenantId, and passes intact/tampered artifact verification', async () => {
    const db = makeInMemoryFirestore({
      'tenant-alpha': {
        tenantId: 'tenant-alpha',
        planId: 'starter',
        status: 'active',
        currentPeriodStart: new Date(Date.now() - 86_400_000).toISOString(),
        currentPeriodEnd: new Date(Date.now() + 29 * 86_400_000).toISOString(),
        exportQuota: 10,
        exportsUsed: 2,
        maxUsers: 3,
        monthlyPriceZar: 499,
        cancelAtPeriodEnd: false,
        canceledAt: null,
        updatedAt: new Date().toISOString(),
      },
    });
    const callOrder: string[] = [];
    const realSealStore = new ReportSealStore({ db });
    const realSubStore = new SubscriptionStore({ db });

    const ledger = new DossierVerificationLedger();
    const res = makeMockExpressRes();
    await handleWheelingDossierExportRequest(
      {
        auth: makeAuthedShape({ uid: 'uid-alpha', tenantId: 'tenant-alpha', email: 'analyst@capewise.co.za' }),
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
        sealStore: {
          async saveSeal(record: ReportSealRecord) {
            callOrder.push('saveSeal');
            await realSealStore.saveSeal(record);
          },
        },
        subscriptionStore: {
          async checkExportEntitlement(tId: string) {
            callOrder.push('checkExportEntitlement');
            return realSubStore.checkExportEntitlement(tId);
          },
          async recordExportUsage(tId: string) {
            callOrder.push('recordExportUsage');
            return realSubStore.recordExportUsage(tId);
          },
        },
      },
    );

    assert.equal(res.getStatus(), 200);
    assert.deepEqual(callOrder, ['checkExportEntitlement', 'saveSeal', 'recordExportUsage']);

    const payload = res.getPayload() as {
      dossierId: string;
      filename: string;
      pdfBase64: string;
      shortCode: string | null;
      sha256Digest: string | null;
    };
    assert.ok(payload.pdfBase64.length > 1000);
    assert.match(payload.filename, /^CapeWise-Wheeling-Qualification-Erf-.*\.pdf$/);
    assert.ok(payload.shortCode);
    assert.ok(payload.sha256Digest);

    // 1. Ledger attribution must match real tenantId, never 'default'
    const ledgerEntry = ledger.findByIdOrShortCode(payload.shortCode!);
    assert.ok(ledgerEntry);
    assert.equal(ledgerEntry.tenantId, 'tenant-alpha');
    assert.equal((ledgerEntry.metadata as { tenantId: string }).tenantId, 'tenant-alpha');

    // 2. Persistent Firestore seal must contain reportType, tenantId, and exact pdfBinarySha256
    const pdfBytes = Buffer.from(payload.pdfBase64, 'base64');
    const expectedArtifactHash = computeArtifactDigest(pdfBytes);
    const persisted = await realSealStore.getSealById(payload.sha256Digest!);
    assert.ok(persisted);
    assert.equal(persisted.reportType, 'energy_wheeling_dossier');
    assert.equal(persisted.tenantId, 'tenant-alpha');
    assert.equal(persisted.pdfBinarySha256, expectedArtifactHash);

    // 3. Export quota incremented from 2 -> 3
    const sub = db._collections.get('subscriptions')!.get('tenant-alpha') as SubscriptionRecord;
    assert.equal(sub.exportsUsed, 3);

    // 4. Artifact verification via ReportVerificationService (simulating post-restart Firestore-only lookup)
    const verifyDeps = {
      getSeal: (q: string) => realSealStore.getSealByIdOrShortCode(q),
      getSealByPdfBinarySha256: (h: string) => realSealStore.getSealByPdfBinarySha256(h),
    };

    const resLookup = makeMockExpressRes();
    await handleArtifactLookup(
      { body: { pdfBase64: payload.pdfBase64 } } as unknown as ExpressRequest,
      resLookup,
      verifyDeps,
    );
    assert.equal(resLookup.getStatus(), 200);
    const lookupBody = resLookup.getPayload() as Record<string, unknown>;
    assert.equal(lookupBody.status, 'verified');
    assert.equal(lookupBody.sealId, payload.sha256Digest);
    assert.equal('tenantId' in lookupBody, false, 'public verification must not expose tenantId');

    const resVerifyIntact = makeMockExpressRes();
    await handleArtifactVerification(
      { params: { sealId: payload.shortCode! }, body: { pdfBase64: payload.pdfBase64 } } as unknown as ExpressRequest,
      resVerifyIntact,
      verifyDeps,
    );
    assert.equal(resVerifyIntact.getStatus(), 200);
    assert.equal((resVerifyIntact.getPayload() as { status: string }).status, 'verified');

    // Flip a single byte of the PDF and confirm 'tampered'
    const tamperedBytes = Buffer.from(pdfBytes);
    tamperedBytes[tamperedBytes.length - 1] ^= 0xff;
    const resVerifyTampered = makeMockExpressRes();
    await handleArtifactVerification(
      {
        params: { sealId: payload.shortCode! },
        body: { pdfBase64: tamperedBytes.toString('base64') },
      } as unknown as ExpressRequest,
      resVerifyTampered,
      verifyDeps,
    );
    assert.equal(resVerifyTampered.getStatus(), 200);
    assert.equal((resVerifyTampered.getPayload() as { status: string }).status, 'tampered');
  });

  it('allows super-admin with valid tenantId to bypass quota deduction while persisting Firestore seal', async () => {
    const db = makeInMemoryFirestore();
    let quotaChecked = false;
    let quotaRecorded = false;
    const res = makeMockExpressRes();
    await handleWheelingDossierExportRequest(
      {
        auth: makeAuthedShape({ role: 'super_admin', isSuperAdmin: true, tenantId: 'tenant-admin' }),
        body: { coordinates: [18.481, -33.909], erfNumber: '777', suburb: 'Bellville' },
      } as unknown as ExpressRequest,
      res,
      {
        fetchImpl: makeDualFetch({ supplyAuthority: 'CCT' }),
        getDb: () => db,
        subscriptionStore: {
          async checkExportEntitlement() {
            quotaChecked = true;
            return { allowed: false, remaining: 0, exportsUsed: 3, exportQuota: 3, planId: 'free' };
          },
          async recordExportUsage() {
            quotaRecorded = true;
            return { allowed: false, remaining: 0, exportsUsed: 3, exportQuota: 3, planId: 'free' };
          },
        },
      },
    );

    assert.equal(res.getStatus(), 200);
    assert.equal(quotaChecked, false);
    assert.equal(quotaRecorded, false);
    const payload = res.getPayload() as { sha256Digest: string; pdfBase64: string };
    const sealStore = new ReportSealStore({ db });
    const persisted = await sealStore.getSealById(payload.sha256Digest);
    assert.ok(persisted);
    assert.equal(persisted.tenantId, 'tenant-admin');
    assert.equal(
      persisted.pdfBinarySha256,
      computeArtifactDigest(Buffer.from(payload.pdfBase64, 'base64')),
    );
  });

  it('wires dossierEntitlementMiddleware onto POST /api/infrastructure/energy-wheeling/dossier in createEnergyWheelingRouter', () => {
    let entitlementInvoked = false;
    const router = createEnergyWheelingRouter(
      (_req, _res, next) => next(),
      {
        dossierEntitlementMiddleware: (_req, res) => {
          entitlementInvoked = true;
          res.status(402).json({ code: 'QUOTA_EXHAUSTED' });
        },
      },
    );

    const postLayer = (router as unknown as { stack: Array<{ route?: { path: string; methods: Record<string, boolean>; stack: Array<{ handle: (req: ExpressRequest, res: ExpressResponse, next: () => void) => void }> } }> }).stack.find(
      (layer) => layer.route?.path === '/api/infrastructure/energy-wheeling/dossier' && layer.route.methods.post,
    );
    assert.ok(postLayer?.route, 'POST dossier route must be registered');
    assert.ok(postLayer.route.stack.length >= 4, 'must include auth, tenant, entitlement middleware, and handler');

    // Run middleware chain with valid tenant -> entitlement middleware blocks with 402
    const req = {
      auth: makeAuthedShape({ tenantId: 'tenant-alpha' }),
      body: { coordinates: [18.481, -33.909] },
    } as unknown as ExpressRequest;
    const res = makeMockExpressRes();
    const handlers = postLayer.route.stack.map((s) => s.handle);
    let idx = 0;
    const next = () => {
      const fn = handlers[idx++];
      if (fn) fn(req, res, next);
    };
    next();
    assert.equal(entitlementInvoked, true);
    assert.equal(res.getStatus(), 402);
  });
});
