/**
 * ============================================================
 * FILE: src/services/__tests__/propertySpatialContextFailClosed.unit.test.ts
 * PURPOSE:
 *   Regression tests verifying fail-closed statutory valuation, provenance,
 *   municipal floodline status, MCP defaults, Express provenance header
 *   derivation, and indicative TimeSeriesSliderHUD relabeling.
 *
 * RESPONSIBILITIES:
 *   - Assert omitted/null/non-positive marketValuationZar yields null statutory
 *     valuation, rates, and rebate with UNVERIFIED/UNAVAILABLE provenance.
 *   - Assert unmapped suburbs (Observatory) and former Cape Flats heuristic
 *     suburbs (Cafda Village) return UNVERIFIED floodline status while reporting
 *     Open-Meteo precipitation separately.
 *   - Assert deriveDossierProvenanceHeader never emits verified-multi-provider
 *     when statutory valuation is missing or unverified.
 *   - Assert MCP get_property_dossier omits fabricated 1029 / Cafda Village / 1450000 defaults.
 *   - Assert PropertySpatialContextCard and TimeSeriesSliderHUD carry fail-closed
 *     and indicative-model labels plus the 0.6996% GV2025 rate.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite discovered by npm run test:discover and runnable via tsx --test.
 *
 * KEY ELEMENTS:
 *   - PropertySpatialContextService.assemblePropertyDossier
 *   - deriveDossierProvenanceHeader
 *   - createCapewiseMcpServer (InMemoryTransport)
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @modelcontextprotocol/sdk (Client, InMemoryTransport)
 *   - @/services/PropertySpatialContextService
 *   - @/mcp/capewiseMcpServer
 *
 * DATA FLOW:
 *   Input:
 *     Stubbed provider registry responses and synthetic coordinates (Observatory / Cape Town)
 *   Output:
 *     Pass/fail assertions for fail-closed dossier and HUD contracts
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation covering fail-closed dossier provenance & HUD relabeling.
 *
 * AI AGENT NOTES:
 *   - Stubs GeospatialProviderRegistry methods offline so tests are deterministic and fast.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  PropertySpatialContextService,
  deriveDossierProvenanceHeader,
  type AssembleDossierParams,
  type PropertySpatialDossier,
} from '../PropertySpatialContextService.ts';
import { GeospatialProviderRegistry } from '../geospatialProviders/GeospatialProviderRegistry.ts';
import { createCapewiseMcpServer } from '../../mcp/capewiseMcpServer.ts';

function stubProviders(precipitationMm: number | null) {
  const registry = GeospatialProviderRegistry.getInstance() as unknown as Record<string, unknown>;
  const originals = {
    getWeatherProvider: registry.getWeatherProvider,
    getFireProvider: registry.getFireProvider,
    getSeismicProvider: registry.getSeismicProvider,
    getTransportProvider: registry.getTransportProvider,
    getStacSentinelProvider: registry.getStacSentinelProvider,
  };

  registry.getWeatherProvider = () =>
    precipitationMm === null
      ? null
      : {
          getObservation: async () => ({
            state: 'LIVE',
            data: {
              temperatureC: 19,
              precipitationMm,
              windSpeedKmh: 12,
              conditionDescription: precipitationMm > 0 ? 'Rain' : 'Clear sky',
            },
          }),
        };

  registry.getFireProvider = () => ({
    getPropertyFireRisk: async () => ({
      state: 'LIVE',
      data: {
        wuiRiskTier: 'LOW',
        nearestFireDistanceKm: null,
        activeFireCountRegional: 0,
        seasonalContext: 'Baseline dry-season monitoring',
      },
    }),
  });

  registry.getSeismicProvider = () => ({
    getPropertySeismicRisk: async () => ({
      state: 'LIVE',
      data: {
        baselineHazardTier: 'LOW',
        nearestFaultDistanceEstimateKm: 32,
        nearestFaultZone: 'Milnerton Fault',
        regionalEventCount30d: 0,
      },
    }),
  });

  registry.getTransportProvider = () => ({
    getPropertyTransitSummary: async () => ({
      state: 'LIVE',
      data: {
        transitScore: 72,
        busStopsCount500m: 4,
        walkabilityAssessment: 'HIGH_WALKABILITY',
        nearestTransitStop: { name: 'Observatory Station', distanceMeters: 280 },
      },
    }),
  });

  registry.getStacSentinelProvider = () => ({
    getParcelObservation: async () => ({
      state: 'LIVE',
      data: {
        ndvi: 0.42,
        reflectanceRed: 0.11,
        reflectanceNir: 0.27,
        canopyHealthRating: 'MODERATE',
        canopyHealthDescription: 'Moderate urban canopy',
        urbanHeatResilienceIndex: 'RESILIENT',
        urbanHeatResilienceDescription: 'Balanced urban cooling',
        burnScarRiskTier: 'LOW',
        acquisitionDate: '2026-12-20T08:00:00Z',
        cloudCoverPercent: 3.2,
        lifecycleStatus: 'LIVE',
        fallbackApplied: false,
      },
    }),
  });

  return () => {
    registry.getWeatherProvider = originals.getWeatherProvider;
    registry.getFireProvider = originals.getFireProvider;
    registry.getSeismicProvider = originals.getSeismicProvider;
    registry.getTransportProvider = originals.getTransportProvider;
    registry.getStacSentinelProvider = originals.getStacSentinelProvider;
  };
}

describe('PropertySpatialContextService fail-closed provenance', () => {
  let restoreProviders: (() => void) | null = null;

  beforeEach(() => {
    restoreProviders = stubProviders(0);
  });

  afterEach(() => {
    restoreProviders?.();
    restoreProviders = null;
  });

  it('returns null valuation fields, skips rebate opportunity, and marks statutory provenance UNVERIFIED when marketValuationZar is omitted, null, or non-positive', async () => {
    const service = PropertySpatialContextService.getInstance();
    const cases: AssembleDossierParams[] = [
      { erfNumber: '5512', coordinates: [18.472, -33.937], suburb: 'Observatory' },
      { erfNumber: '5512', coordinates: [18.472, -33.937], suburb: 'Observatory', marketValuationZar: null },
      { erfNumber: '5512', coordinates: [18.472, -33.937], suburb: 'Observatory', marketValuationZar: 0 },
      { erfNumber: '5512', coordinates: [18.472, -33.937], suburb: 'Observatory', marketValuationZar: -500000 },
    ];

    for (const input of cases) {
      const dossier = await service.assemblePropertyDossier(input);

      assert.equal(dossier.statutoryPlanning.municipalValuationZar, null);
      assert.equal(dossier.statutoryPlanning.estimatedMonthlyRatesZar, null);
      assert.equal(dossier.statutoryPlanning.applicableRebateZar, null);
      assert.equal(dossier.statutoryPlanning.statutoryRatesBand, null);
      assert.equal(
        dossier.compositeIntelligence.primaryOpportunities.some((op) =>
          op.toLowerCase().includes('rebate')
        ),
        false
      );
      assert.equal(dossier.provenanceTrail[0].confidence, 'UNVERIFIED');
      assert.equal(dossier.provenanceTrail[0].lifecycleState, 'UNAVAILABLE');
      assert.notEqual(deriveDossierProvenanceHeader(dossier), 'verified-multi-provider');
      assert.equal(deriveDossierProvenanceHeader(dossier), 'unverified-partial');
    }
  });

  it('returns UNVERIFIED municipal floodline status for Observatory and Cafda Village and reports Open-Meteo rainfall separately', async () => {
    const service = PropertySpatialContextService.getInstance();

    const obsDry = await service.assemblePropertyDossier({
      erfNumber: '5512',
      coordinates: [18.472, -33.937],
      suburb: 'Observatory',
    });
    assert.equal(obsDry.environmentalContext.floodVulnerabilityIndex, 'UNVERIFIED');
    assert.equal(obsDry.environmentalContext.floodLineExposure.status, 'UNVERIFIED');
    assert.equal(obsDry.environmentalContext.precipitationAdvisory.level, 'NONE');
    assert.equal(obsDry.environmentalContext.precipitationAdvisory.precipitationMm, 0);

    const cafdaDry = await service.assemblePropertyDossier({
      erfNumber: '1029',
      coordinates: [18.4985, -34.0582],
      suburb: 'Cafda Village, Retreat',
    });
    assert.equal(cafdaDry.environmentalContext.floodVulnerabilityIndex, 'UNVERIFIED');
    assert.equal(cafdaDry.environmentalContext.precipitationAdvisory.level, 'NONE');

    restoreProviders?.();
    restoreProviders = stubProviders(22);

    const obsWet = await service.assemblePropertyDossier({
      erfNumber: '5512',
      coordinates: [18.472, -33.937],
      suburb: 'Observatory',
    });
    assert.equal(obsWet.environmentalContext.floodVulnerabilityIndex, 'UNVERIFIED');
    assert.equal(obsWet.environmentalContext.precipitationAdvisory.level, 'HIGH');
    assert.equal(obsWet.environmentalContext.precipitationAdvisory.precipitationMm, 22);
    assert.equal(
      obsWet.compositeIntelligence.primaryRiskFlags.some((flag) =>
        flag.includes('Precipitation Advisory')
      ),
      true
    );
  });

  it('still rejects Null-Island [0, 0] and out-of-bounds coordinates', async () => {
    const service = PropertySpatialContextService.getInstance();
    await assert.rejects(
      () => service.assemblePropertyDossier({ coordinates: [0, 0] }),
      /SpatialThresholdFailure/
    );
    await assert.rejects(
      () => service.assemblePropertyDossier({ coordinates: [190, -33.9] }),
      /SpatialBoundaryFailure/
    );
  });

  it('derives verified-multi-provider header only when statutory and all feeds are confirmed', () => {
    const baseDossier: PropertySpatialDossier = {
      propertyIdentity: {
        erfNumber: '5512',
        suburb: 'Observatory',
        address: 'Erf 5512, Observatory',
        coordinates: [18.472, -33.937],
        assembledAt: '2026-12-28T00:00:00.000Z',
      },
      statutoryPlanning: {
        zoningCode: 'SR1',
        zoningDescription: 'Residential',
        municipalValuationZar: 3200000,
        estimatedMonthlyRatesZar: 1500,
        applicableRebateZar: 300000,
        statutoryRatesBand: 'Standard Band',
      },
      environmentalContext: {
        weather: null,
        fireRisk: null,
        seismicRisk: null,
        earthObservation: null,
        floodVulnerabilityIndex: 'UNVERIFIED',
        floodLineExposure: {
          status: 'UNVERIFIED',
          disclaimer: 'Official 1:100yr Municipal Flood Line Data Not Released',
        },
        precipitationAdvisory: {
          level: 'UNAVAILABLE',
          precipitationMm: null,
          message: 'Unavailable',
        },
      },
      transportAccessibility: null,
      compositeIntelligence: {
        compositeScore: 70,
        primaryOpportunities: [],
        primaryRiskFlags: [],
      },
      provenanceTrail: [
        {
          layer: 'Statutory Municipal Cadastre & Valuation',
          source: 'City of Cape Town Open Data Portal',
          license: 'OGL-CCT Open Government Licence',
          attribution: 'City of Cape Town Open Data Portal',
          lifecycleState: 'STATIC',
          retrievedAt: '2026-12-28T00:00:00.000Z',
          confidence: 'CONFIRMED',
        },
      ],
    };

    assert.equal(deriveDossierProvenanceHeader(baseDossier), 'verified-multi-provider');

    const unverifiedAll: PropertySpatialDossier = {
      ...baseDossier,
      statutoryPlanning: {
        ...baseDossier.statutoryPlanning,
        municipalValuationZar: null,
      },
      provenanceTrail: [
        {
          ...baseDossier.provenanceTrail[0],
          lifecycleState: 'UNAVAILABLE',
          confidence: 'UNVERIFIED',
        },
      ],
    };
    assert.equal(deriveDossierProvenanceHeader(unverifiedAll), 'unverified');
  });
});

describe('MCP get_property_dossier fail-closed defaults', () => {
  let restoreProviders: (() => void) | null = null;

  beforeEach(() => {
    restoreProviders = stubProviders(0);
  });

  afterEach(() => {
    restoreProviders?.();
    restoreProviders = null;
  });

  it('does not substitute 1029, Cafda Village, Retreat, or 1450000 when omitted', async () => {
    const server = createCapewiseMcpServer();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);

    const client = new Client({ name: 'fail-closed-test', version: '1.0.0' }, { capabilities: {} });
    await client.connect(clientTransport);

    try {
      const res = await client.callTool({
        name: 'get_property_dossier',
        arguments: {
          coordinates: [18.472, -33.937],
        },
      });

      assert.equal(res.isError, undefined);
      const payload = JSON.parse((res.content as Array<{ text: string }>)[0].text);
      const dossier = payload.dossier as PropertySpatialDossier;

      assert.notEqual(dossier.propertyIdentity.erfNumber, '1029');
      assert.notEqual(dossier.propertyIdentity.suburb, 'Cafda Village, Retreat');
      assert.equal(dossier.statutoryPlanning.municipalValuationZar, null);
      assert.equal(dossier.statutoryPlanning.estimatedMonthlyRatesZar, null);
      assert.equal(dossier.statutoryPlanning.applicableRebateZar, null);
      assert.equal(dossier.environmentalContext.floodVulnerabilityIndex, 'UNVERIFIED');
      assert.equal(dossier.provenanceTrail[0].confidence, 'UNVERIFIED');
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('Server header and map HUD relabeling contracts', () => {
  const repoRoot = path.resolve(import.meta.dirname, '../../..');

  it('server.ts derives x-capewise-provenance dynamically instead of hardcoding verified-multi-provider', () => {
    const serverSrc = fs.readFileSync(path.join(repoRoot, 'server.ts'), 'utf8');
    assert.equal(
      serverSrc.includes("res.setHeader('x-capewise-provenance', 'verified-multi-provider')"),
      false
    );
    assert.equal(
      serverSrc.includes("res.setHeader('x-capewise-provenance', deriveDossierProvenanceHeader(dossier))"),
      true
    );
  });

  it('PropertySpatialContextCard.tsx removes R2.5M fallback, defaults floodline to UNVERIFIED, and derives provenance badge', () => {
    const cardSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/map/PropertySpatialContextCard.tsx'),
      'utf8'
    );
    assert.equal(cardSrc.includes('2500000'), false);
    assert.equal(cardSrc.includes("floodVulnerabilityIndex ?? 'UNVERIFIED'"), true);
    assert.equal(cardSrc.includes('Statutory Unverified'), true);
    assert.equal(cardSrc.includes("'Partial · Unverified'"), true);
    assert.equal(cardSrc.includes("isLoading ? 'Refreshing…' : 'Verified'"), false);
  });

  it('TimeSeriesSliderHUD.tsx labels synthetic series as Indicative Model Series and uses 0.6996% GV2025 rate', () => {
    const hudSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/map/TimeSeriesSliderHUD.tsx'),
      'utf8'
    );
    assert.equal(hudSrc.includes('Indicative Model Series'), true);
    assert.equal(hudSrc.includes('Indicative Sales Index'), true);
    assert.equal(hudSrc.includes('Model Sales Volume'), true);
    assert.equal(hudSrc.includes('0.6996%'), true);
    assert.equal(hudSrc.includes('1 July 2026'), true);
    assert.equal(hudSrc.includes('CoCT Avg Sales Index'), false);
    assert.equal(hudSrc.includes('Registered Deeds'), false);
    assert.equal(hudSrc.includes("gvTariff: '0.65%'"), false);
  });
});
