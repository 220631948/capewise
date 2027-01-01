/**
 * ============================================================
 * FILE: src/components/agent/__tests__/AgentToolCardRegistry.unit.test.tsx
 * PURPOSE:
 *   Comprehensive unit and component tests covering:
 *   - Normalized GeoJSON extraction (FeatureCollection, Feature, data.geometry,
 *     cct_parcels data.features, site_assembly_evaluate data.mergedGeometry,
 *     and malformed GeoJSON rejection)
 *   - Runtime type guards and semantic-token card renderers for all four
 *     underwriting tools, three due-diligence tools, and coct_municipal_rates
 *   - Degraded and prompt states (needs_market_value, UPSTREAM_UNAVAILABLE,
 *     NO_MAPPED_CAPACITY_ZONE, UNKNOWN, partial coverage warnings)
 *   - UnifiedIntelligenceRail step_complete + done deduplication, scratchpad
 *     GeoJSON updates, safe ReactMarkdown rendering (headings, lists, tables,
 *     raw HTML escaping), and underwriting PRESET_QUERIES chips
 *
 * RESPONSIBILITIES:
 *   - Validate pure helpers and React 19 UI rendering under JSDOM
 *   - Verify semantic design token hygiene (zero raw hex, zero surface-*,
 *     zero sub-11px copy) across all new card modules
 *
 * ARCHITECTURE ROLE:
 *   Discovered client test suite under src/components/agent/__tests__/.
 *
 * KEY ELEMENTS:
 *   - agentGeoJsonExtractor tests
 *   - AgentToolCardRegistry guard + renderer tests
 *   - UnifiedIntelligenceRail end-to-end SSE & Markdown tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/client, jsdom
 *   - @/components/agent/agentGeoJsonExtractor
 *   - @/components/agent/AgentToolCardRegistry
 *   - @/components/agent/UnifiedIntelligenceRail
 *   - @/store/agentScratchpadStore, @/store/overlayRegistryStore
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for typed underwriting cards and GeoJSON extractor.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { Feature, Polygon } from 'geojson';
import { extractGeoJsonFeaturesFromToolData } from '@/components/agent/agentGeoJsonExtractor';
import {
  AGENT_TOOL_CARD_REGISTRY,
  AgentToolCardRenderer,
  extractToolCardsFromContent,
  mergeToolCards,
  isValuationEstimateOutput,
  isSiteAssemblyEvaluateOutput,
  isParcelMcdaCompareOutput,
  isTaxUdzSimulatorPayload,
  isFloodRiskOutput,
  isGridCapacityResult,
  isDevelopmentPipelineResult,
} from '@/components/agent/AgentToolCardRegistry';
import { UnifiedIntelligenceRail } from '@/components/agent/UnifiedIntelligenceRail';
import { useAgentScratchpadStore } from '@/store/agentScratchpadStore';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import type { AgentStreamEvent } from '@/agent-core/types';
import type { ValuationEstimateOutput } from '@/agent-core/tools/valuationEstimate';
import type { SiteAssemblyEvaluateOutput } from '@/agent-core/tools/siteAssemblyEvaluate';
import type { ParcelMcdaCompareOutput } from '@/agent-core/tools/parcelMcdaCompare';
import type { FloodRiskOutput } from '@/agent-core/tools/floodRisk';
import type { GridCapacityResult } from '@/types/gridCapacity';
import type { DevelopmentPipelineResult } from '@/types/developmentPipeline';
import type { TaxUdzSimulatorPayload } from '@/components/agent/cards/TaxUdzCard';

const SAMPLE_POLYGON: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [18.42, -33.92],
      [18.43, -33.92],
      [18.43, -33.93],
      [18.42, -33.93],
      [18.42, -33.92],
    ],
  ],
};

const SAMPLE_FEATURE: Feature<Polygon> = {
  type: 'Feature',
  geometry: SAMPLE_POLYGON,
  properties: { PRTY_NMBR: '1234', OFC_SBRB_NAME: 'GARDENS' },
};

function buildValuationPayload(
  status: 'estimated' | 'needs_market_value' = 'estimated'
): ValuationEstimateOutput {
  return {
    status,
    parcelAreaSqm: 650,
    zoning: 'GR4',
    valuation: {
      estimatedValue: status === 'estimated' ? 4_850_000 : null,
      valuationMethod: 'Distance-Weighted Comparables',
      confidenceScore: status === 'estimated' ? 82 : null,
      confidenceCategory: status === 'estimated' ? 'High' : null,
      valuationTimestamp: '2026-12-31T10:00:00Z',
    },
    comparableAnalysis: {
      comparables: [],
      totalAvailable: 6,
      filteredCount: status === 'estimated' ? 4 : 0,
      medianPricePerSqm: status === 'estimated' ? 7_460 : null,
      distanceWeightedValuationZar: status === 'estimated' ? 4_850_000 : null,
      valuationRange:
        status === 'estimated'
          ? { lowZar: 4_500_000, expectedZar: 4_850_000, highZar: 5_200_000 }
          : undefined,
      municipalValuationZar: status === 'estimated' ? 4_200_000 : null,
      valuationVariancePercent: status === 'estimated' ? 15.5 : null,
      confidenceScore: status === 'estimated' ? 82 : 0,
      confidenceCategory: status === 'estimated' ? 'High' : 'Low',
    },
    ...(status === 'needs_market_value'
      ? {
          promptForMarketValue:
            'Please supply a ZAR municipal roll valuation or comparable sales.',
        }
      : {}),
  };
}

function buildSiteAssemblyPayload(): SiteAssemblyEvaluateOutput {
  return {
    parcelCount: 2,
    combinedAreaSqm: 1400,
    combinedPerimeterMeters: 160,
    mergedGeometry: SAMPLE_FEATURE,
    asIsScenario: {
      id: 'as-is',
      name: 'As-Is SR1',
      zoningCode: 'SR1',
      zoningName: 'Single Residential 1',
      far: 1.0,
      maxHeightMeters: 11,
      maxCoveragePercent: 60,
      permissibleGlaSqm: 1400,
      groundFloorFootprintSqm: 840,
      estimatedStoreys: 2,
      estimatedResidentialUnits: 2,
      requiredParkingBays: 4,
      estimatedGdvZar: 28_000_000,
      monthlyRatesZar: 4_200,
      primaryUses: ['Dwelling house'],
      setbacks: { street: '3.5m', side: '3m', rear: '3m' },
    },
    proposedScenario: {
      id: 'proposed',
      name: 'Proposed GR4',
      zoningCode: 'GR4',
      zoningName: 'General Residential 4',
      far: 1.5,
      maxHeightMeters: 24,
      maxCoveragePercent: 60,
      permissibleGlaSqm: 2100,
      groundFloorFootprintSqm: 840,
      estimatedStoreys: 6,
      estimatedResidentialUnits: 26,
      requiredParkingBays: 32,
      estimatedGdvZar: 63_000_000,
      monthlyRatesZar: 8_900,
      primaryUses: ['Flats'],
      setbacks: { street: '4.5m', side: '4.5m', rear: '4.5m' },
    },
    comparison: {
      glaDeltaSqm: 700,
      glaPercentageLift: 50,
      unitsDelta: 24,
      gdvDeltaZar: 35_000_000,
      ratesDeltaZar: 4_700,
      parkingDeltaBays: 28,
    },
  };
}

function buildParcelMcdaPayload(): ParcelMcdaCompareOutput {
  const scores = [
    {
      id: 'p-1',
      label: 'Erf 101 Gardens',
      extent: 90,
      affordability: 78,
      evidence: 85,
      total: 85,
      rank: 1,
      missing: [],
    },
    {
      id: 'p-2',
      label: 'Erf 202 Oranjezicht',
      extent: 65,
      affordability: null,
      evidence: 70,
      total: 67,
      rank: 2,
      missing: ['affordability'],
    },
  ];
  return {
    dossier: {
      schemaVersion: '1.0.0',
      generatedAt: '2026-12-31T10:00:00Z',
      statutoryDisclaimer:
        'Indicative statutory intelligence derived from City of Cape Town DMS 2015.',
      weights: { extent: 4, affordability: 3, evidence: 3 },
      entries: [],
      scores,
    },
    scores,
  };
}

function buildTaxUdzPayload(isEligible = true): TaxUdzSimulatorPayload {
  return {
    amortization: {
      projectType: 'refurbishment',
      acquisitionMode: 'direct_cost',
      deemedQualifyingPercent: 100,
      rawExpenditureZar: 15_000_000,
      totalQualifyingCapexZar: 15_000_000,
      marginalTaxRatePercent: 27,
      discountRatePercent: 10,
      totalWriteOffZar: 15_000_000,
      totalTaxSavingsZar: 4_050_000,
      npvTaxSavingsZar: 3_070_500,
      annualSchedule: [
        {
          year: 1,
          ratePercent: 20,
          writeOffZar: 3_000_000,
          taxSavingsZar: 810_000,
          cumulativeWriteOffZar: 3_000_000,
          cumulativeTaxSavingsZar: 810_000,
          discountedSavingsZar: 736_364,
        },
        {
          year: 2,
          ratePercent: 20,
          writeOffZar: 3_000_000,
          taxSavingsZar: 810_000,
          cumulativeWriteOffZar: 6_000_000,
          cumulativeTaxSavingsZar: 1_620_000,
          discountedSavingsZar: 669_421,
        },
      ],
      sarsRequirements: [],
      statutoryReference: 'Income Tax Act (Act 58 of 1962) Section 13quad',
      disclaimer: 'Strictly advisory simulation per SARS UDZ guidelines.',
    },
    eligibility: {
      isEligible,
      zoneId: isEligible ? 'udz-cbd' : null,
      zoneName: isEligible ? 'Cape Town CBD UDZ' : null,
      distanceMeters: isEligible ? 0 : 420,
      nearestZoneName: 'Cape Town CBD UDZ',
      boundaryQuality: 'indicative-approximate',
      provenanceNote:
        'Bundled polygons are indicative approximations; confirm with SARS and Government Gazette.',
      statutoryAct: 'Income Tax Act 58 of 1962',
      authority: 'SARS / City of Cape Town',
      gazettedNotice: 'GG 26862',
      qualifyingPeriod: '2003–2030',
    },
  };
}

function buildFloodRiskPayload(
  verdict: FloodRiskOutput['verdict'] = 'HAZARD_INTERSECTS'
): FloodRiskOutput {
  return {
    verdict,
    floodVulnerabilityIndex: verdict === 'HAZARD_INTERSECTS' ? 'HIGH' : 'ELEVATED',
    nearestDistanceMeters: verdict === 'HAZARD_INTERSECTS' ? 0 : 45,
    primaryHazard:
      verdict === 'UNKNOWN'
        ? null
        : {
            hazardId: 'hz-1',
            hazardType: 'flood_1_100',
            category: 'RIVERINE_FLOOD',
            recurrenceIntervalYears: 100,
            watercourseOrReach: 'Liesbeek River',
            distanceMeters: verdict === 'HAZARD_INTERSECTS' ? 0 : 45,
            developmentRestricted: true,
            citation: {
              statute: 'National Water Act (Act 36 of 1998)',
              section: 'Section 144',
              authority: 'DWS',
            },
          },
    allHazards:
      verdict === 'UNKNOWN'
        ? []
        : [
            {
              hazardId: 'hz-1',
              hazardType: 'flood_1_100',
              category: 'RIVERINE_FLOOD',
              recurrenceIntervalYears: 100,
              watercourseOrReach: 'Liesbeek River',
              distanceMeters: verdict === 'HAZARD_INTERSECTS' ? 0 : 45,
              developmentRestricted: true,
              citation: {
                statute: 'National Water Act (Act 36 of 1998)',
                section: 'Section 144',
                authority: 'DWS',
              },
            },
          ],
    statutoryNotice:
      'Indicative pre-screen only; not an authoritative floodline certificate.',
    citations: [
      {
        statute: 'National Water Act (Act 36 of 1998)',
        section: 'Section 144',
        authority: 'DWS',
      },
    ],
    contributingFactors: ['Intersects Liesbeek River 1:100 floodline'],
    recommendations: ['Commission a registered civil engineering floodline survey.'],
    advisory:
      'Indicative pre-screen — not an authoritative flood certificate.',
  };
}

function buildGridCapacityPayload(
  evidenceTier: GridCapacityResult['evidenceTier'] = 'TIER_1_OFFICIAL_GRID_CAPACITY',
  partialWarning?: string
): GridCapacityResult {
  return {
    evidenceTier,
    coordinates: [18.4241, -33.9249],
    parcelSg26: null,
    supplyAuthority: evidenceTier === 'NO_MAPPED_CAPACITY_ZONE' ? 'ESKOM' : 'CCT',
    transmissionZones:
      evidenceTier === 'TIER_1_OFFICIAL_GRID_CAPACITY'
        ? [
            {
              objectId: 1,
              substation: 'Roggebaai 132kV',
              statusCode: 'ACTIVE',
              voltageKv: 132,
              installedMva: 120,
              spareBreakers: 2,
              assessmentYear: 2026,
            },
          ]
        : [],
    distributionZones:
      evidenceTier === 'TIER_1_OFFICIAL_GRID_CAPACITY'
        ? [
            {
              objectId: 10,
              mainSubstation: 'City Main',
              voltageKv: 11,
              voltageLabel: '66/11kV',
              installedMva: 40,
              firmMva: 20,
              firmNumeric: 20,
              spareCapacityFlag: 1,
              transformerCount: 2,
              spareBreakers: 3,
              txDxClass: 'DX',
              existingFault3phKa: null,
              futureFault3phKa: null,
              assessmentYear: 2026,
            },
          ]
        : [],
    supplyAreaNote:
      evidenceTier === 'NO_MAPPED_CAPACITY_ZONE'
        ? 'No City of Cape Town capacity zone intersects this coordinate (possible Eskom direct-supply area).'
        : 'Published City of Cape Town substation footprint.',
    statutoryNotice:
      'Published electricity capacity data is an indicative municipal planning snapshot only.',
    provenance: {
      dataset: 'CoCT Electricity Capacity',
      datasetId: 'DATA-032',
      attribution: 'City of Cape Town Open Data Portal',
      licence: 'CC-BY-4.0',
      retrievedAt: '2026-12-31T10:00:00Z',
      sourcesQueried: ['ODP_SPLIT_12/FeatureServer/36'],
      ...(partialWarning ? { partialWarning } : {}),
    },
    ...(evidenceTier === 'UPSTREAM_UNAVAILABLE'
      ? { unavailableReason: 'timeout' as const }
      : {}),
  };
}

function buildDevelopmentPipelinePayload(
  evidenceTier: DevelopmentPipelineResult['evidenceTier'] = 'TIER_1_OFFICIAL_REGISTER',
  partialWarning?: string
): DevelopmentPipelineResult {
  return {
    evidenceTier,
    parcelSg26: null,
    parcelKey: null,
    center: [18.4241, -33.9249],
    radiusMeters: 250,
    parcelCases: [],
    nearbyCases: [],
    summary: {
      parcelBdmCount: evidenceTier === 'TIER_1_OFFICIAL_REGISTER' ? 1 : 0,
      parcelLumCount: evidenceTier === 'TIER_1_OFFICIAL_REGISTER' ? 2 : 0,
      nearbyBdmCount: evidenceTier === 'TIER_1_OFFICIAL_REGISTER' ? 5 : 0,
      nearbyLumCount: evidenceTier === 'TIER_1_OFFICIAL_REGISTER' ? 3 : 0,
      inCirculationCount: evidenceTier === 'TIER_1_OFFICIAL_REGISTER' ? 4 : 0,
      latestUpdateDate: '2026-12-15',
      statusBreakdown: {},
    },
    statutoryNotice:
      'Municipal case statuses are published open-data snapshots of submitted applications.',
    provenance: {
      dataset: 'CoCT Development Pipeline',
      datasetId: 'DATA-031',
      attribution: 'City of Cape Town Open Data Portal',
      licence: 'CC-BY-4.0',
      retrievedAt: '2026-12-31T10:00:00Z',
      sourcesQueried: ['ODP_SPLIT_11/FeatureServer/1'],
      ...(partialWarning ? { partialWarning } : {}),
    },
    ...(evidenceTier === 'UPSTREAM_UNAVAILABLE'
      ? { unavailableReason: 'upstream_error' as const }
      : {}),
  };
}

function makeSseStream(
  frames: Array<{ id?: number; event: AgentStreamEvent }>
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let delivered = false;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (!delivered) {
        delivered = true;
        for (const frame of frames) {
          const idLine = frame.id !== undefined ? `id: ${frame.id}\n` : '';
          const text = `${idLine}event: ${frame.event.type}\ndata: ${JSON.stringify(frame.event)}\n\n`;
          controller.enqueue(encoder.encode(text));
        }
        controller.close();
      }
    },
  });
}

async function withDom(
  fn: (ctx: {
    container: HTMLElement;
    mount: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const mount = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  try {
    await fn({ container, mount });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    Object.defineProperty(globalThis, 'navigator', {
      value: prevNavigator,
      configurable: true,
      writable: true,
    });
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('extractGeoJsonFeaturesFromToolData', () => {
  it('extracts top-level FeatureCollection, Feature, and data.geometry', () => {
    const fcFeatures = extractGeoJsonFeaturesFromToolData({
      type: 'FeatureCollection',
      features: [SAMPLE_FEATURE],
    });
    assert.equal(fcFeatures.length, 1);

    const singleFeature = extractGeoJsonFeaturesFromToolData(SAMPLE_FEATURE);
    assert.equal(singleFeature.length, 1);

    const geomWrapped = extractGeoJsonFeaturesFromToolData(
      { geometry: SAMPLE_POLYGON },
      { toolName: 'buffer_tool', stepId: 'step-2' }
    );
    assert.equal(geomWrapped.length, 1);
    assert.equal(geomWrapped[0].type, 'Feature');
    assert.deepEqual(geomWrapped[0].properties, {
      toolName: 'buffer_tool',
      stepId: 'step-2',
    });
  });

  it('extracts cct_parcels arrays under data.features and site_assembly_evaluate mergedGeometry', () => {
    const cctParcelsFeatures = extractGeoJsonFeaturesFromToolData({
      features: [SAMPLE_FEATURE],
      parcels: [{ id: '1', erfNumber: '1234' }],
      featureCount: 1,
    });
    assert.equal(cctParcelsFeatures.length, 1);
    assert.equal(cctParcelsFeatures[0].properties?.PRTY_NMBR, '1234');

    const assemblyFeatures = extractGeoJsonFeaturesFromToolData(
      buildSiteAssemblyPayload(),
      { toolName: 'site_assembly_evaluate', stepId: 'step-3' }
    );
    assert.equal(assemblyFeatures.length, 1);
    assert.equal(assemblyFeatures[0].geometry.type, 'Polygon');

    const assemblyRawGeom = extractGeoJsonFeaturesFromToolData(
      { mergedGeometry: SAMPLE_POLYGON },
      { toolName: 'site_assembly_evaluate', stepId: 'step-4' }
    );
    assert.equal(assemblyRawGeom.length, 1);
    assert.equal(assemblyRawGeom[0].properties?.stepId, 'step-4');
  });

  it('ignores malformed GeoJSON objects lacking valid type and geometry fields', () => {
    assert.deepEqual(extractGeoJsonFeaturesFromToolData(null), []);
    assert.deepEqual(extractGeoJsonFeaturesFromToolData('invalid'), []);
    assert.deepEqual(
      extractGeoJsonFeaturesFromToolData({ type: 'Feature', geometry: null }),
      []
    );
    assert.deepEqual(
      extractGeoJsonFeaturesFromToolData({
        type: 'Feature',
        geometry: { type: 'BogusType', coordinates: [18.4, -33.9] },
      }),
      []
    );
    assert.deepEqual(
      extractGeoJsonFeaturesFromToolData({
        type: 'FeatureCollection',
        features: [null, { type: 'Feature' }, { geometry: { type: 'Point', coordinates: [] } }],
      }),
      []
    );
    assert.deepEqual(
      extractGeoJsonFeaturesFromToolData({
        features: [{ type: 'NotAFeature' }, SAMPLE_FEATURE],
      }).length,
      1
    );
  });
});

describe('AgentToolCardRegistry guards, deduplication, and renderers', () => {
  it('registers all 8 required tools including coct_municipal_rates', () => {
    const names = AGENT_TOOL_CARD_REGISTRY.map((r) => r.toolName);
    assert.deepEqual(names, [
      'coct_municipal_rates',
      'valuation_estimate',
      'site_assembly_evaluate',
      'parcel_mcda_compare',
      'tax_udz_simulator',
      'flood_risk',
      'grid_capacity',
      'development_pipeline',
    ]);
  });

  it('validates positive and negative type guard cases', () => {
    assert.equal(isValuationEstimateOutput(buildValuationPayload('estimated')), true);
    assert.equal(isValuationEstimateOutput({ status: 'estimated' }), false);

    assert.equal(isSiteAssemblyEvaluateOutput(buildSiteAssemblyPayload()), true);
    assert.equal(isSiteAssemblyEvaluateOutput({ parcelCount: 2 }), false);

    assert.equal(isParcelMcdaCompareOutput(buildParcelMcdaPayload()), true);
    assert.equal(isParcelMcdaCompareOutput({ scores: [] }), false);

    assert.equal(isTaxUdzSimulatorPayload(buildTaxUdzPayload()), true);
    assert.equal(isTaxUdzSimulatorPayload({ amortization: {} }), false);

    assert.equal(isFloodRiskOutput(buildFloodRiskPayload()), true);
    assert.equal(isFloodRiskOutput({ verdict: 'INVALID' }), false);

    assert.equal(isGridCapacityResult(buildGridCapacityPayload()), true);
    assert.equal(isGridCapacityResult({ evidenceTier: 'TIER_1_OFFICIAL_GRID_CAPACITY' }), false);

    assert.equal(isDevelopmentPipelineResult(buildDevelopmentPipelinePayload()), true);
    assert.equal(isDevelopmentPipelineResult({ evidenceTier: 'TIER_1_OFFICIAL_REGISTER' }), false);
  });

  it('deduplicates entries by stepId and payloadIndex across step_complete and done', () => {
    const valPayload = buildValuationPayload('estimated');
    const floodPayload = buildFloodRiskPayload('BUFFER_PROXIMITY');

    const fromStepComplete = extractToolCardsFromContent('step-1', 'valuation_estimate', [
      { type: 'json', data: valPayload },
    ]);
    const fromDone = [
      ...extractToolCardsFromContent('step-1', 'valuation_estimate', [
        { type: 'json', data: valPayload },
      ]),
      ...extractToolCardsFromContent('step-2', 'flood_risk', [
        { type: 'json', data: floodPayload },
      ]),
    ];

    const merged = mergeToolCards(fromStepComplete, fromDone);
    assert.equal(merged.length, 2);
    assert.equal(merged[0].key, 'step-1:0');
    assert.equal(merged[1].key, 'step-2:0');
  });

  it('renders all 7 new cards including degraded and prompt states', async () => {
    await withDom(async ({ container, mount }) => {
      const entries = [
        ...extractToolCardsFromContent('s1', 'valuation_estimate', [
          { type: 'json', data: buildValuationPayload('needs_market_value') },
        ]),
        ...extractToolCardsFromContent('s2', 'site_assembly_evaluate', [
          { type: 'json', data: buildSiteAssemblyPayload() },
        ]),
        ...extractToolCardsFromContent('s3', 'parcel_mcda_compare', [
          { type: 'json', data: buildParcelMcdaPayload() },
        ]),
        ...extractToolCardsFromContent('s4', 'tax_udz_simulator', [
          { type: 'json', data: buildTaxUdzPayload(true) },
        ]),
        ...extractToolCardsFromContent('s5', 'flood_risk', [
          { type: 'json', data: buildFloodRiskPayload('UNKNOWN') },
        ]),
        ...extractToolCardsFromContent('s6', 'grid_capacity', [
          { type: 'json', data: buildGridCapacityPayload('NO_MAPPED_CAPACITY_ZONE') },
        ]),
        ...extractToolCardsFromContent('s7', 'grid_capacity', [
          { type: 'json', data: buildGridCapacityPayload('UPSTREAM_UNAVAILABLE') },
        ]),
        ...extractToolCardsFromContent('s8', 'development_pipeline', [
          {
            type: 'json',
            data: buildDevelopmentPipelinePayload(
              'TIER_1_OFFICIAL_REGISTER',
              'LUM layer timed out; BDM counts only.'
            ),
          },
        ]),
      ];

      await mount(
        React.createElement(
          'div',
          null,
          entries.map((entry) =>
            React.createElement(AgentToolCardRenderer, { key: entry.key, entry })
          )
        )
      );

      assert.ok(container.querySelector('[data-testid="valuation-needs-market-value-alert"]'));
      assert.ok(container.querySelector('[data-testid="site-assembly-card"]'));
      assert.ok(container.querySelector('[data-testid="parcel-mcda-card"]'));
      assert.ok(container.querySelector('[data-testid="tax-udz-card"]'));
      assert.ok(container.querySelector('[data-testid="flood-unknown-alert"]'));
      assert.ok(container.querySelector('[data-testid="grid-no-mapped-zone-alert"]'));
      assert.ok(container.querySelector('[data-testid="grid-upstream-unavailable-alert"]'));
      assert.ok(container.querySelector('[data-testid="pipeline-partial-coverage-alert"]'));
    });
  });

  it('uses only semantic tokens with zero raw hex colors, surface-* classes, or sub-11px copy in new cards', () => {
    const filesToCheck = [
      'src/components/agent/AgentToolCardRegistry.tsx',
      'src/components/agent/cards/ValuationEstimateCard.tsx',
      'src/components/agent/cards/SiteAssemblyCard.tsx',
      'src/components/agent/cards/ParcelMcdaCard.tsx',
      'src/components/agent/cards/TaxUdzCard.tsx',
      'src/components/agent/cards/FloodRiskCard.tsx',
      'src/components/agent/cards/AgentGridCapacityCard.tsx',
      'src/components/agent/cards/AgentDevelopmentPipelineCard.tsx',
    ];

    for (const relPath of filesToCheck) {
      const source = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
      const codeBody = source.replace(/\/\*[\s\S]*?\*\//g, '');
      const hexMatches = codeBody.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
      assert.deepStrictEqual(hexMatches, [], `Raw hex in ${relPath}: ${hexMatches.join(', ')}`);
      const surfaceMatches = codeBody.match(/\b(?:bg|text|border)-surface-\d+\b/g) ?? [];
      assert.deepStrictEqual(
        surfaceMatches,
        [],
        `Legacy surface-* token in ${relPath}: ${surfaceMatches.join(', ')}`
      );
      const sub11Matches = codeBody.match(/text-\[(?:[0-9]|10)px\]/g) ?? [];
      assert.deepStrictEqual(
        sub11Matches,
        [],
        `Sub-11px typography in ${relPath}: ${sub11Matches.join(', ')}`
      );
    }
  });
});

describe('UnifiedIntelligenceRail cards, GeoJSON extraction, safe Markdown, and underwriting presets', () => {
  beforeEach(() => {
    useAgentScratchpadStore.getState().clearScratchpad();
    useOverlayRegistry.getState().setActiveMajorOverlay('none');
  });

  it('streams underwriting cards with step_complete/done deduplication, populates scratchpad from cct_parcels and site_assembly_evaluate, and renders safe Markdown with tables', async () => {
    const prevFetch = globalThis.fetch;
    const siteAssemblyPayload = buildSiteAssemblyPayload();
    const valuationPayload = buildValuationPayload('estimated');

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      const runId = String(body.runId ?? 'run-uw-1');
      const ts = '2026-12-31T10:00:00Z';

      const stream = makeSseStream([
        {
          id: 1,
          event: {
            type: 'run_start',
            runId,
            traceId: 'trace-uw-1',
            plan: {
              intent: 'parcel_due_diligence',
              query: String(body.query ?? ''),
              steps: [
                { stepId: '1', toolName: 'cct_parcels', input: {}, rationale: 'Fetch parcels' },
                {
                  stepId: '2',
                  toolName: 'site_assembly_evaluate',
                  input: {},
                  rationale: 'Evaluate assembly lift',
                },
              ],
            },
            timestamp: ts,
          },
        },
        {
          id: 2,
          event: {
            type: 'step_complete',
            runId,
            stepId: '1',
            toolName: 'cct_parcels',
            ok: true,
            durationMs: 15,
            evidenceCount: 1,
            result: {
              content: [
                {
                  type: 'json',
                  data: {
                    features: [SAMPLE_FEATURE],
                    parcels: [{ id: '1', erfNumber: '1234' }],
                    featureCount: 1,
                  },
                },
              ],
              evidence: [],
            },
            timestamp: ts,
          },
        },
        {
          id: 3,
          event: {
            type: 'step_complete',
            runId,
            stepId: '2',
            toolName: 'site_assembly_evaluate',
            ok: true,
            durationMs: 20,
            evidenceCount: 1,
            result: {
              content: [{ type: 'json', data: siteAssemblyPayload }],
              evidence: [],
            },
            timestamp: ts,
          },
        },
        {
          id: 4,
          event: {
            type: 'done',
            runId,
            result: {
              traceId: 'trace-uw-1',
              plan: { intent: 'parcel_due_diligence', query: String(body.query ?? ''), steps: [] },
              stepResults: [
                // Duplicate of step 2 (must be deduplicated)
                {
                  stepId: '2',
                  toolName: 'site_assembly_evaluate',
                  ok: true,
                  result: {
                    content: [{ type: 'json', data: siteAssemblyPayload }],
                    evidence: [],
                  },
                },
                // Additional card only present in done (must be added)
                {
                  stepId: '3',
                  toolName: 'valuation_estimate',
                  ok: true,
                  result: {
                    content: [{ type: 'json', data: valuationPayload }],
                    evidence: [],
                  },
                },
              ],
              answer: [
                '## Underwriting Summary',
                '',
                '- **GLA Lift**: +700 m² (+50%)',
                '- **Indicative Value**: R 4,850,000',
                '',
                '| Metric | Value |',
                '| --- | --- |',
                '| Zoning | GR4 |',
                '| GDV Lift | +R 35,000,000 |',
                '',
                '<script>window.__xss = true</script>',
              ].join('\n'),
              evidence: [],
              totalCostCent: 0,
              converged: true,
              badges: [],
            },
            timestamp: ts,
          },
        },
      ]);

      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }) as typeof fetch;

    try {
      await withDom(async ({ container, mount }) => {
        await mount(
          React.createElement(UnifiedIntelligenceRail, {
            isOpen: true,
            onClose: () => {},
            viewportCenter: [18.4241, -33.9249],
          })
        );

        // Verify all 4 underwriting preset chips exist
        const buttons = Array.from(container.querySelectorAll('button'));
        const valuationChip = buttons.find((b) =>
          b.textContent?.includes('Estimate indicative property valuation')
        );
        const assemblyChip = buttons.find((b) =>
          b.textContent?.includes('Evaluate site assembly bulk')
        );
        const mcdaChip = buttons.find((b) =>
          b.textContent?.includes('Compare nearby parcels with')
        );
        const udzChip = buttons.find((b) =>
          b.textContent?.includes('Simulate SARS Section 13quad')
        );

        assert.ok(valuationChip, 'Expected valuation preset chip');
        assert.ok(assemblyChip, 'Expected site assembly preset chip');
        assert.ok(mcdaChip, 'Expected MCDA preset chip');
        assert.ok(udzChip, 'Expected UDZ preset chip');

        await act(async () => {
          assemblyChip.click();
          await new Promise((r) => setTimeout(r, 30));
        });

        const input = container.querySelector('input[aria-label="Spatial analysis query"]') as HTMLInputElement;
        assert.ok(input.value.includes('Evaluate site assembly bulk lift'));

        // Verify deduplication: exactly 1 site-assembly-card and 1 valuation-estimate-card
        assert.equal(
          container.querySelectorAll('[data-testid="site-assembly-card"]').length,
          1
        );
        assert.equal(
          container.querySelectorAll('[data-testid="valuation-estimate-card"]').length,
          1
        );

        // Verify scratchpad received both cct_parcels feature and site_assembly_evaluate mergedGeometry
        const scratchpad = useAgentScratchpadStore.getState().features;
        assert.equal(scratchpad.features.length, 2);

        // Verify safe ReactMarkdown rendering in #intelligence-rail-answer-panel
        const answerPanel = container.querySelector('#intelligence-rail-answer-panel');
        assert.ok(answerPanel, 'Expected #intelligence-rail-answer-panel');
        assert.ok(answerPanel.querySelector('h3'), 'Expected Markdown heading');
        assert.ok(answerPanel.querySelector('ul li'), 'Expected Markdown list item');
        assert.ok(answerPanel.querySelector('table'), 'Expected Markdown table');
        assert.ok(
          answerPanel.querySelector('th[scope="col"]'),
          'Expected accessible table header'
        );
        assert.equal(
          answerPanel.querySelector('script'),
          null,
          'Raw HTML <script> tag must never be rendered as an element'
        );
        assert.ok(
          answerPanel.textContent?.includes('<script>window.__xss = true</script>'),
          'Raw HTML should be escaped as literal text'
        );
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
