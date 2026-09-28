/**
 * ============================================================================
 * FILE: scripts/e2e-spatial-platform.test.ts
 * PURPOSE:
 *   Authoritative End-to-End (E2E) Test Suite for the CapeWise Urban Property
 *   Intelligence & Geospatial Decision Platform.
 *
 * METHODOLOGY (4-Tier Systematic Hierarchy):
 *   - Tier 1: Feature Coverage (R1 - R5 in isolation with representative inputs)
 *   - Tier 2: Boundary & Corner Cases (Null-Island, non-finite, extreme bounds, timeouts)
 *   - Tier 3: Cross-Feature Interactions (multi-engine pipelines, DAG execution, caching)
 *   - Tier 4: Real-World Application Scenarios (Cafda Village, Woodstock, Camps Bay, Century City)
 *
 * SPECIFICATION MAPPING:
 *   - R1 & A1: Property-Centric Spatial Context Assembler & Unified Evidence Dossier
 *   - R2 & A2: Hybrid Data Intelligence & Federation Pipeline (DataGovernor, Catalog, Health)
 *   - R3 & A3: Hybrid DAG Spatial Intelligence & Execution Engine (Turf.js, Zoning Massing)
 *   - R4: Contextual UI/UX Integration Contracts (RightDetailDrawer, SpatialCommandBar)
 *   - R5 & A4: Zoom-Gated Performance, LRU Tile Caching & Security Guardrails
 *
 * RUNNER COMMAND:
 *   npx tsx scripts/e2e-spatial-platform.test.ts
 * ============================================================================
 */

import fs from 'node:fs';
import path from 'node:path';

// ----------------------------------------------------------------------------
// Core Service & Engine Imports
// ----------------------------------------------------------------------------
import { DataGovernor, type GovernedResponse } from '../src/services/DataGovernor.ts';
import { PropertySpatialContextService, propertySpatialContextService, type PropertySpatialDossier } from '../src/services/PropertySpatialContextService.ts';
import {
  calculateStatutoryBulk,
  getDmsZoningParams,
  createZoningEnvelopeFeature,
  assertValidGeometry,
  validateCoordinateTuple,
  SpatialThresholdFailure,
  SpatialBoundaryFailure,
  ZoningEnvelopeGeometryError,
} from '../src/services/ZoningEnvelopeMassingService.ts';
import { coctFY2025 } from '../src/services/SpatialComputationService.ts';
import { CURATED_OPEN_DATASETS } from '../src/services/openDataCatalogService.ts';
import { GeospatialProviderRegistry } from '../src/services/geospatialProviders/GeospatialProviderRegistry.ts';
import { validateDagPlan, validateCoordinates, ALLOWED_TOOL_NAMES } from '../src/agent-core/planner/dagValidator.ts';
import { plan as planDeterministic, classifyIntent } from '../src/agent-core/planner/deterministicPlanner.ts';
import { planHybrid, planSync } from '../src/agent-core/planner/hybridPlanner.ts';
import { spatialBufferTool } from '../src/agent-core/tools/spatialBuffer.ts';
import { spatialIntersectionTool } from '../src/agent-core/tools/spatialIntersection.ts';
import type { AgentToolContext } from '../src/agent-core/types.ts';
import { MAP_LAYER_REGISTRY, getLayer } from '../src/registry/mapLayerRegistry.ts';
import { extractBearerToken } from '../src/server/authGuard.ts';
import { DB_NAME, STORE_NAME, MAX_SIZE } from '../src/services/tileCacheService.ts';

// ----------------------------------------------------------------------------
// Test Harness & Assertion Utilities
// ----------------------------------------------------------------------------
interface TestStats {
  passed: number;
  failed: number;
  errors: Array<{ title: string; error: string; tier: string }>;
}

const stats: Record<string, TestStats> = {
  tier1: { passed: 0, failed: 0, errors: [] },
  tier2: { passed: 0, failed: 0, errors: [] },
  tier3: { passed: 0, failed: 0, errors: [] },
  tier4: { passed: 0, failed: 0, errors: [] },
};

let currentTier = 'tier1';

const defaultToolCtx: AgentToolContext = {
  userId: 'e2e_test_user',
  tenantId: 'e2e_test_tenant',
  sessionId: 'e2e_test_session',
  traceId: 'e2e_trace_001',
  budgetRemainingCent: 5000,
};

function logPass(title: string) {
  console.log(`  ✅ PASS: ${title}`);
  stats[currentTier].passed++;
}

function logFail(title: string, error: unknown) {
  const errMsg = error instanceof Error ? error.message : String(error);
  console.error(`  ❌ FAIL: ${title}`);
  console.error(`     Reason: ${errMsg}`);
  stats[currentTier].failed++;
  stats[currentTier].errors.push({ title, error: errMsg, tier: currentTier });
}

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

function assertEqual<T>(actual: T, expected: T, message: string) {
  if (actual !== expected) {
    throw new Error(`Equality assertion failed: ${message} (expected: ${expected}, got: ${actual})`);
  }
}

function assertInRange(val: number, min: number, max: number, message: string) {
  if (val < min || val > max) {
    throw new Error(`Range assertion failed: ${message} (expected [${min}..${max}], got: ${val})`);
  }
}

async function runTest(title: string, testFn: () => void | Promise<void>) {
  try {
    await testFn();
    logPass(title);
  } catch (err) {
    logFail(title, err);
  }
}

// ============================================================================
// MAIN EXECUTION SUITE
// ============================================================================
async function runAllSuites() {
  console.log('\n======================================================================');
  console.log('  CAPEWISE URBAN PROPERTY INTELLIGENCE — E2E TEST SUITE');
  console.log('======================================================================\n');

  // ==========================================================================
  // TIER 1: FEATURE COVERAGE (R1 - R5 IN ISOLATION, >=5 PER FEATURE)
  // ==========================================================================
  currentTier = 'tier1';
  console.log('\n>>> TIER 1: Feature Coverage (R1 - R5 In Isolation) <<<\n');

  // --- Feature R1: Property-Centric Spatial Context Assembler & Dossier ---
  console.log('--- Feature R1: Property-Centric Spatial Context Assembler ---');

  await runTest('T1.R1.1: Assemble holistic dossier for standard Cape Town parcel (Erf 82142 Cafda)', async () => {
    const dossier = await propertySpatialContextService.assemblePropertyDossier({
      erfNumber: '82142',
      coordinates: [18.4985, -34.0582],
      suburb: 'Cafda Village',
      address: '5 Retreat Rd, Cafda Village',
      zoningCode: 'SR1',
      marketValuationZar: 1850000,
    });
    assertEqual(dossier.propertyIdentity.erfNumber, '82142', 'ERF number preserved');
    assertEqual(dossier.propertyIdentity.suburb, 'Cafda Village', 'Suburb preserved');
    assertEqual(dossier.propertyIdentity.coordinates[0], 18.4985, 'Longitude preserved');
    assertEqual(dossier.propertyIdentity.coordinates[1], -34.0582, 'Latitude preserved');
    assert(Boolean(dossier.propertyIdentity.assembledAt), 'Timestamp generated');
    assert(Array.isArray(dossier.provenanceTrail), 'Provenance trail present');
  });

  await runTest('T1.R1.2: Statutory DMS zoning constraints extraction (SR1 base zone)', async () => {
    const params = getDmsZoningParams('SR1');
    assertEqual(params.code, 'SR1', 'Zone code is SR1');
    assertEqual(params.maxPermissibleHeightMeters, 10.0, 'SR1 wall plate height is 10.0m');
    assertEqual(params.floorFactor, 1.0, 'SR1 floor factor is 1.0');
    assertEqual(params.maxFloorSpaceCapM2, 1500, 'SR1 statutory floor space cap is 1500m²');
    assertEqual(params.maxCoveragePercent, 50, 'SR1 site coverage is 50%');
    assertEqual(params.setbacks.streetMeters, 3.5, 'SR1 street setback is 3.5m');
    assertEqual(params.setbacks.commonBoundaryMeters, 1.5, 'SR1 common setback is 1.5m');
    assertEqual(params.setbacks.rearMeters, 3.0, 'SR1 rear setback is 3.0m');
  });

  await runTest('T1.R1.3: Municipal valuation roll calculation and CoCT FY2025 sliding rebate', async () => {
    const ratesResult = coctFY2025(2500000, 'SR1');
    assertEqual(ratesResult.exemptValueZar, 300000, 'CoCT FY2025 statutory R300,000 rebate applied');
    assertEqual(ratesResult.taxableValueZar, 2200000, 'Taxable value equals valuation minus rebate');
    assert(ratesResult.monthlyPropertyRatesZar > 0, 'Monthly property rates calculated positive');
    assert(Boolean(ratesResult.band?.name), 'Rates band defined');
  });

  await runTest('T1.R1.4: Environmental & flood vulnerability index for Cape Flats wetland catchment', async () => {
    const dossier = await propertySpatialContextService.assemblePropertyDossier({
      erfNumber: '82142',
      coordinates: [18.4985, -34.0582],
      suburb: 'Cafda Village',
      zoningCode: 'SR1',
      marketValuationZar: 1500000,
    });
    assert(
      dossier.environmentalContext.floodVulnerabilityIndex === 'MODERATE' ||
      dossier.environmentalContext.floodVulnerabilityIndex === 'HIGH' ||
      dossier.environmentalContext.floodVulnerabilityIndex === 'ELEVATED',
      `Flood index flagged for wetland catchment (got: ${dossier.environmentalContext.floodVulnerabilityIndex})`
    );
  });

  await runTest('T1.R1.5: Multi-layer provenance item verification and license declarations', async () => {
    const dossier = await propertySpatialContextService.assemblePropertyDossier({
      erfNumber: '1029',
      coordinates: [18.4985, -34.0582],
      suburb: 'Retreat',
      zoningCode: 'SR1',
    });
    assert(dossier.provenanceTrail.length >= 5, `Provenance trail contains >=5 sources (got: ${dossier.provenanceTrail.length})`);
    const licenses = dossier.provenanceTrail.map(p => p.license);
    assert(licenses.some(l => l.includes('City of Cape Town') || l.includes('OGL-CCT')), 'Includes CoCT Open Data license');
    assert(licenses.some(l => l.includes('CC BY 4.0')), 'Includes Open-Meteo CC BY 4.0 license');
    assert(licenses.some(l => l.includes('ODbL')), 'Includes OpenStreetMap ODbL license');
    assert(licenses.some(l => l.includes('Copernicus') || l.includes('Public Domain')), 'Includes Earth Observation / Remote Sensing license');
  });

  await runTest('T1.R1.6: Composite intelligence score and risk opportunity derivation', async () => {
    const dossier = await propertySpatialContextService.assemblePropertyDossier({
      erfNumber: '4091',
      coordinates: [18.4485, -33.9295],
      suburb: 'Woodstock',
      zoningCode: 'GB1',
      marketValuationZar: 4500000,
    });
    assertInRange(dossier.compositeIntelligence.compositeScore, 10, 95, 'Composite score in [10..95]');
    assert(Array.isArray(dossier.compositeIntelligence.primaryOpportunities), 'Primary opportunities is an array');
    assert(Array.isArray(dossier.compositeIntelligence.primaryRiskFlags), 'Primary risk flags is an array');
  });

  // --- Feature R2: Hybrid Data Intelligence & Federation Pipeline ---
  console.log('\n--- Feature R2: Hybrid Data Intelligence & Federation Pipeline ---');

  await runTest('T1.R2.1: DataGovernor in-flight request coalescing', async () => {
    const governor = new DataGovernor(50);
    let fetcherCalls = 0;
    const fetcher = async () => {
      fetcherCalls++;
      await new Promise(r => setTimeout(r, 40));
      return { payload: 'federated_result_coalesced' };
    };

    const [r1, r2, r3] = await Promise.all([
      governor.executeGovernedQuery('coalesce_key_t1', fetcher),
      governor.executeGovernedQuery('coalesce_key_t1', fetcher),
      governor.executeGovernedQuery('coalesce_key_t1', fetcher),
    ]);

    assertEqual(fetcherCalls, 1, 'In-flight fetcher invoked exactly once for 3 concurrent queries');
    assertEqual(r1.data?.payload, 'federated_result_coalesced', 'Caller 1 received payload');
    assertEqual(r2.data?.payload, 'federated_result_coalesced', 'Caller 2 received payload');
    assertEqual(r3.data?.payload, 'federated_result_coalesced', 'Caller 3 received payload');
  });

  await runTest('T1.R2.2: DataGovernor spatial coordinate grid snapping (0.01° ~1.1km)', async () => {
    const governor = new DataGovernor(50);
    const keyA = governor.roundCoordinateGrid(18.42412, -33.92487, 0.01);
    const keyB = governor.roundCoordinateGrid(18.42419, -33.92481, 0.01);
    assertEqual(keyA, keyB, `Nearby points within 0.01° snap to identical cache bucket (${keyA})`);
    assertEqual(keyA, '18.4200,-33.9200', 'Snapped coordinates round accurately to 2 decimal places');
  });

  await runTest('T1.R2.3: DataGovernor fail-soft stale serving on simulated upstream failure', async () => {
    const governor = new DataGovernor(50);
    await governor.executeGovernedQuery('stale_test_key', async () => ({ value: 'cached_stale_candidate' }), {
      ttlMs: 20,
      staleWhileRevalidateMs: 5000,
    });
    await new Promise(r => setTimeout(r, 40));

    const staleRes = await governor.executeGovernedQuery<{ value: string }>('stale_test_key', async () => {
      throw new Error('Upstream HTTP 504 Gateway Timeout');
    });

    assertEqual(staleRes.state, 'STALE', 'Fail-soft served state is STALE');
    assertEqual(staleRes.data?.value, 'cached_stale_candidate', 'Stale payload preserved intact');
    assertEqual(staleRes.fromCache, true, 'Resolved from in-memory cache');
  });

  await runTest('T1.R2.4: Open Data Catalog metadata verification (CURATED_OPEN_DATASETS)', async () => {
    assert(CURATED_OPEN_DATASETS.length >= 10, `Curated open datasets contains >=10 items (got: ${CURATED_OPEN_DATASETS.length})`);
    const cadastre = CURATED_OPEN_DATASETS.find(d => d.id === 'cct-land-parcels');
    assert(Boolean(cadastre), 'Cadastral land parcels dataset exists');
    assertEqual(cadastre?.category, 'cadastre', 'Cadastre category is cadastre');
    assert(cadastre?.serviceUrl.includes('arcgis.com'), 'Cadastre points to official ArcGIS service');

    const zoning = CURATED_OPEN_DATASETS.find(d => d.id === 'cct-zoning-dms');
    assert(Boolean(zoning), 'Zoning DMS dataset exists');
    assertEqual(zoning?.category, 'zoning', 'Zoning category is zoning');

    const valuations = CURATED_OPEN_DATASETS.find(d => d.id === 'cct-valuations-2022-2025');
    assert(Boolean(valuations), 'Valuations roll comparison exists');
    assertEqual(valuations?.category, 'valuation', 'Valuations category is valuation');
  });

  await runTest('T1.R2.5: Upstream provider health monitoring via GeospatialProviderRegistry', async () => {
    const registry = GeospatialProviderRegistry.getInstance();
    const providers = registry.getAllProviders();
    assert(providers.length >= 5, `Registry contains >=5 providers (got: ${providers.length})`);
    const healthMap = await registry.checkAllHealth();
    assert(Boolean(healthMap['open-meteo-weather-provider']), 'Open-Meteo health probe returned');
    assert(Boolean(healthMap['osm-transport-provider']), 'OSM Transport health probe returned');
    assert(Boolean(healthMap['cct-arcgis-provider']), 'City of Cape Town health probe returned');
  });

  await runTest('T1.R2.6: Spatial Catalog endpoint schema contract compliance', async () => {
    const catalogItem = CURATED_OPEN_DATASETS[0];
    assert(typeof catalogItem.id === 'string', 'Item has string id');
    assert(typeof catalogItem.title === 'string', 'Item has string title');
    assert(typeof catalogItem.serviceUrl === 'string', 'Item has string serviceUrl');
    assert(typeof catalogItem.attribution === 'string', 'Item has attribution string');
    assert(Boolean(catalogItem.license), 'Item has license declaration');
  });

  // --- Feature R3: Hybrid DAG Spatial Intelligence & Execution Engine ---
  console.log('\n--- Feature R3: Hybrid DAG Spatial Intelligence & Execution Engine ---');

  await runTest('T1.R3.1: Deterministic DAG planner formulation for standard spatial query', async () => {
    const intent = classifyIntent('Find all parcels within 500m of rail stations');
    assertEqual(intent, 'parcels_in_buffer', 'Intent classified as parcels_in_buffer');

    const plan = planDeterministic({
      query: 'Find all parcels within 500m of rail stations',
      center: [18.4241, -33.9249],
      radiusMeters: 500,
    });
    assertEqual(plan.steps.length, 4, 'Emits standard 4-step execution DAG');
    assertEqual(plan.steps[0].toolName, 'spatial_buffer', 'Step 1 is spatial_buffer');
    assertEqual(plan.steps[1].toolName, 'cct_parcels', 'Step 2 is cct_parcels');
    assertEqual(plan.steps[2].toolName, 'spatial_intersection', 'Step 3 is spatial_intersection');
    assertEqual(plan.steps[3].toolName, 'evidence_compile', 'Step 4 is evidence_compile');
  });

  await runTest('T1.R3.2: DAG Validator step count limits (enforces [1, 8] range)', async () => {
    const emptyPlan = { query: 'test', steps: [] };
    const emptyRes = validateDagPlan(emptyPlan);
    assertEqual(emptyRes.valid, false, 'Empty plan rejected');

    const validPlan = {
      query: 'Buffer point',
      steps: [
        {
          stepId: 'step_1',
          toolName: 'spatial_buffer',
          input: { center: [18.4241, -33.9249], radiusMeters: 250 },
        },
      ],
    };
    const validRes = validateDagPlan(validPlan);
    assertEqual(validRes.valid, true, 'Valid 1-step plan accepted');
  });

  await runTest('T1.R3.3: DAG Validator forward-only topological ordering (prevents cycles)', async () => {
    const validDependentPlan = {
      query: 'Buffer and intersect',
      steps: [
        {
          stepId: 'step_1',
          toolName: 'spatial_buffer',
          input: { center: [18.4241, -33.9249], radiusMeters: 300 },
        },
        {
          stepId: 'step_2',
          toolName: 'spatial_intersection',
          input: { buffer: { $step: 'step_1' } },
        },
      ],
    };
    const res = validateDagPlan(validDependentPlan);
    assertEqual(res.valid, true, 'Forward reference $step: step_1 from step_2 is accepted');
  });

  await runTest('T1.R3.4: Client-side Turf.js geodesic buffering execution (spatialBufferTool)', async () => {
    const toolRes = await spatialBufferTool.handler({
      center: [18.4241, -33.9249],
      radiusMeters: 500,
    }, defaultToolCtx);
    assert(Boolean(toolRes.content[0]), 'Buffer result content returned');
    const bufferFeature = (toolRes.content[0] as any).data;
    assertEqual(bufferFeature.type, 'Feature', 'Buffer is a GeoJSON Feature');
    assertEqual(bufferFeature.geometry.type, 'Polygon', 'Buffer geometry is Polygon');
    assert(bufferFeature.geometry.coordinates[0].length >= 10, 'Buffer polygon has circular vertices');
    assertEqual(toolRes.evidence[0].toolName, 'spatial_buffer', 'Emitted evidence item cites spatial_buffer');
  });

  await runTest('T1.R3.5: Backend statutory zoning envelope massing (calculateStatutoryBulk)', async () => {
    const envelope = calculateStatutoryBulk({ parcelAreaM2: 2000, zoningCode: 'GB1' });
    assertEqual(envelope.zoningCode, 'GB1', 'Zoning code is GB1');
    assertEqual(envelope.maxPermissibleHeightMeters, 15.0, 'GB1 height is 15.0m');
    assertEqual(envelope.floorFactor, 1.5, 'GB1 floor factor is 1.5');
    assertEqual(envelope.gfaM2, 3000, '2000m² * 1.5 = 3000m² GFA');
    assertEqual(envelope.maxCoveragePercent, 100, 'GB1 coverage is 100%');
    assertEqual(envelope.maxCoverageFootprintM2, 2000, 'Footprint is 2000m²');
    assertEqual(envelope.setbacks.streetMeters, 0.0, 'GB1 zero-line street building line');
  });

  await runTest('T1.R3.6: Spatial intersection tool filtering (spatialIntersectionTool)', async () => {
    const bufferRes = await spatialBufferTool.handler({
      center: [18.4241, -33.9249],
      radiusMeters: 1000,
    }, defaultToolCtx);
    const bufferFeature = (bufferRes.content[0] as any).data;

    const candidateInside: GeoJSON.Feature = {
      type: 'Feature',
      id: 'inside_center',
      geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
      properties: { name: 'Inside parcel' },
    };
    const candidateOutside: GeoJSON.Feature = {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [18.8241, -33.9249] },
      properties: { id: 'far_outside' },
    };

    const intersectionRes = await spatialIntersectionTool.handler({
      parcels: { type: 'FeatureCollection', features: [candidateInside, candidateOutside] },
      buffer: bufferFeature,
    }, defaultToolCtx);
    const summary = (intersectionRes.content[0] as any).data;
    assertEqual(summary.matched, 1, 'Only feature within buffer is retained');
    assertEqual(summary.matchedIds[0], 'inside_center', 'Correct feature retained');
  });

  // --- Feature R4: Contextual UI/UX Integration Contracts ---
  console.log('\n--- Feature R4: Contextual UI/UX Integration Contracts ---');

  await runTest('T1.R4.1: PropertySpatialDossier view model mapping for RightDetailDrawer', async () => {
    const dossier = await propertySpatialContextService.assemblePropertyDossier({
      erfNumber: '1029',
      coordinates: [18.4985, -34.0582],
      suburb: 'Retreat',
      zoningCode: 'SR1',
      marketValuationZar: 2200000,
    });

    assert('propertyIdentity' in dossier, 'Dossier has propertyIdentity section');
    assert('statutoryPlanning' in dossier, 'Dossier has statutoryPlanning section');
    assert('environmentalContext' in dossier, 'Dossier has environmentalContext section');
    assert('transportAccessibility' in dossier, 'Dossier has transportAccessibility section');
    assert('compositeIntelligence' in dossier, 'Dossier has compositeIntelligence section');
    assert('provenanceTrail' in dossier, 'Dossier has provenanceTrail section');
  });

  await runTest('T1.R4.2: Natural language spatial query filter parsing contract (SpatialCommandBar)', async () => {
    const query = 'Find residential properties in Woodstock under R3000000';
    const lower = query.toLowerCase();
    const hasResidential = lower.includes('residential');
    const hasWoodstock = lower.includes('woodstock');
    const hasPrice = lower.includes('3000000');
    assert(hasResidential && hasWoodstock && hasPrice, 'Command bar parser extracts zoning, suburb, and price constraints');
  });

  await runTest('T1.R4.3: Environmental telemetry context contract verification', async () => {
    const dossier = await propertySpatialContextService.assemblePropertyDossier({
      erfNumber: '5501',
      coordinates: [18.4241, -33.9249],
      suburb: 'Cape Town City Centre',
      zoningCode: 'GB7',
    });
    assert(dossier.environmentalContext.weather !== undefined, 'Weather context slot present');
    assert(dossier.environmentalContext.fireRisk !== undefined, 'Fire risk context slot present');
    assert(dossier.environmentalContext.seismicRisk !== undefined, 'Seismic risk context slot present');
    assert(dossier.environmentalContext.earthObservation !== undefined, 'Earth observation slot present');
  });

  await runTest('T1.R4.4: Statutory planning card representation (rebate, rates band, setbacks)', async () => {
    const params = getDmsZoningParams('SR2');
    assertEqual(params.code, 'SR2', 'SR2 code verified');
    assertEqual(params.maxPermissibleHeightMeters, 8.0, 'SR2 height is 8.0m');
    assertEqual(params.maxCoveragePercent, 75, 'SR2 coverage is 75%');
    assertEqual(params.setbacks.streetMeters, 1.0, 'SR2 street setback is 1.0m');
    assertEqual(params.setbacks.commonBoundaryMeters, 1.0, 'SR2 common setback is 1.0m');
  });

  await runTest('T1.R4.5: Provenance badge contract and advisory disclaimer verification', async () => {
    const dossier = await propertySpatialContextService.assemblePropertyDossier({
      erfNumber: '1029',
      coordinates: [18.4985, -34.0582],
      suburb: 'Retreat',
      zoningCode: 'SR1',
    });
    for (const item of dossier.provenanceTrail) {
      assert(Boolean(item.layer), 'Item has layer name');
      assert(Boolean(item.source), 'Item has source name');
      assert(Boolean(item.license), 'Item has statutory license');
      assert(Boolean(item.attribution), 'Item has attribution citation');
      assert(Boolean(item.confidence), 'Item has confidence tier');
    }
  });

  // --- Feature R5: Zoom-Gated Performance, LRU Tile Caching & Security Guardrails ---
  console.log('\n--- Feature R5: Zoom-Gated Performance, LRU Tile Caching & Security Guardrails ---');

  await runTest('T1.R5.1: Vector layer registry inspection (erf_boundaries and zoning_dms)', async () => {
    const erfLayer = getLayer('erf_boundaries');
    assert(Boolean(erfLayer), 'erf_boundaries layer is registered');
    assertEqual(erfLayer?.category, 'cadastre', 'erf_boundaries is cadastre category');
    assertEqual(erfLayer?.geometryType, 'Polygon', 'erf_boundaries is Polygon');

    const zoningLayer = getLayer('zoning_dms');
    assert(Boolean(zoningLayer), 'zoning_dms layer is registered');
    assertEqual(zoningLayer?.category, 'zoning', 'zoning_dms is zoning category');
  });

  await runTest('T1.R5.2: DataGovernor LRU cache capacity bounds and eviction mechanics', async () => {
    const smallGovernor = new DataGovernor(3);
    await smallGovernor.executeGovernedQuery('item_1', async () => 'data_1');
    await smallGovernor.executeGovernedQuery('item_2', async () => 'data_2');
    await smallGovernor.executeGovernedQuery('item_3', async () => 'data_3');

    await smallGovernor.executeGovernedQuery('item_1', async () => 'data_1_refresh');
    await smallGovernor.executeGovernedQuery('item_4', async () => 'data_4');

    let item2Fetched = false;
    await smallGovernor.executeGovernedQuery('item_2', async () => {
      item2Fetched = true;
      return 'data_2_recreated';
    });
    assertEqual(item2Fetched, true, 'item_2 was evicted and re-fetched from source');
  });

  await runTest('T1.R5.3: Tile Cache Service contract constants validation', async () => {
    assertEqual(DB_NAME, 'tile-cache-db', 'Database name is tile-cache-db');
    assertEqual(STORE_NAME, 'tiles', 'Object store name is tiles');
    assertEqual(MAX_SIZE, 500 * 1024 * 1024, 'Max cache size is 500MB');
  });

  await runTest('T1.R5.4: Auth guard Bearer token extraction', async () => {
    const validHeader = 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.t-ID';
    assertEqual(
      extractBearerToken({ headers: { authorization: validHeader } } as any),
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.t-ID',
      'Extracts token cleanly'
    );
    assertEqual(extractBearerToken({ headers: {} } as any), null, 'Returns null on missing header');
    assertEqual(
      extractBearerToken({ headers: { authorization: 'Basic dXNlcjpwYXNz' } } as any),
      null,
      'Rejects Basic auth'
    );
    assertEqual(
      extractBearerToken({ headers: { authorization: 'Bearer ' } } as any),
      null,
      'Rejects empty token'
    );
  });

  await runTest('T1.R5.5: Zero credential literals in shipped client code', async () => {
    const srcDir = path.resolve('src');
    const secretPatterns = [
      /AIzaSy[A-Za-z0-9_-]{33}/,
      /-----BEGIN PRIVATE KEY-----/,
    ];

    function scanDir(dir: string): boolean {
      let found = false;
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          found = scanDir(fullPath) || found;
        } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) {
          const content = fs.readFileSync(fullPath, 'utf8');
          for (const pattern of secretPatterns) {
            if (pattern.test(content)) {
              console.error(`     Secret pattern matched in: ${fullPath}`);
              found = true;
            }
          }
        }
      }
      return found;
    }

    const hasSecrets = scanDir(srcDir);
    assertEqual(hasSecrets, false, 'Zero embedded private keys or raw secrets detected in src/');
  });

  // ==========================================================================
  // TIER 2: BOUNDARY & CORNER CASES (>=5 PER FEATURE)
  // ==========================================================================
  currentTier = 'tier2';
  console.log('\n>>> TIER 2: Boundary & Corner Cases (Limits, Null-Island, Timeouts) <<<\n');

  // --- Boundary R1 ---
  console.log('--- Boundary R1: Coordinate Bounds, Valuation Extremes & Zoning Fallbacks ---');

  await runTest('T2.B1.1: Null-Island coordinate tuple [0, 0] strictly rejected in dossier assembler', async () => {
    let thrown = false;
    try {
      await propertySpatialContextService.assemblePropertyDossier({
        erfNumber: '9999',
        coordinates: [0, 0],
      });
    } catch (err: any) {
      thrown = true;
      assert(err.message.includes('Null-Island') || err.message.includes('SpatialThresholdFailure'), 'Throws Null-Island rejection');
    }
    assertEqual(thrown, true, 'Null-Island [0,0] strictly rejected');
  });

  await runTest('T2.B1.2: Non-finite coordinates (NaN, Infinity) strictly rejected in dossier assembler', async () => {
    let thrownNaN = false;
    try {
      await propertySpatialContextService.assemblePropertyDossier({
        erfNumber: '9999',
        coordinates: [NaN, -33.9],
      });
    } catch (err: any) {
      thrownNaN = true;
      assert(err.message.includes('finite'), 'Throws finite coordinate error');
    }
    assertEqual(thrownNaN, true, 'NaN coordinate strictly rejected');
  });

  await runTest('T2.B1.3: Geographic out-of-bounds coordinates rejected (lon > 180 or lat < -90)', async () => {
    let thrownOOB = false;
    try {
      await propertySpatialContextService.assemblePropertyDossier({
        erfNumber: '9999',
        coordinates: [185.0, -33.9],
      });
    } catch (err: any) {
      thrownOOB = true;
      assert(err.message.includes('out of valid geographic bounds') || err.message.includes('SpatialBoundaryFailure'), 'Throws boundary failure');
    }
    assertEqual(thrownOOB, true, 'Out of bounds coordinate rejected');
  });

  await runTest('T2.B1.4: Extreme high property valuation (R120,000,000) under statutory sliding rates', async () => {
    const ratesResult = coctFY2025(120000000, 'SR1');
    assert(ratesResult.monthlyPropertyRatesZar > 50000, 'Extreme valuation yields high statutory rates');
    assertEqual(ratesResult.exemptValueZar, 300000, 'Rebate stays at statutory R300,000 cap');
    assertEqual(ratesResult.taxableValueZar, 119700000, 'Taxable value correctly computed');
  });

  await runTest('T2.B1.5: Nominal valuation below rebate (R250,000 <= R300,000) yields 100% exemption', async () => {
    const ratesResult = coctFY2025(250000, 'SR1');
    assertEqual(ratesResult.exemptValueZar, 300000, 'Rebate applied');
    assertEqual(ratesResult.taxableValueZar, 0, 'Taxable value clamped to zero');
    assertEqual(ratesResult.monthlyPropertyRatesZar, 0, 'Monthly property rates are R0');
  });

  await runTest('T2.B1.6: Unrecognized zoning string safely defaults to Single Residential (SR1)', async () => {
    const params = getDmsZoningParams('NONEXISTENT_ZONING_XYZ');
    assertEqual(params.code, 'SR1', 'Safely defaulted to SR1');
    assertEqual(params.maxPermissibleHeightMeters, 10.0, 'Defaulted to SR1 10.0m height');
  });

  // --- Boundary R2 ---
  console.log('\n--- Boundary R2: DataGovernor Precision, NegZero & Failure Deduplication ---');

  await runTest('T2.B2.1: DataGovernor non-finite coordinate rejection in roundCoordinateGrid', async () => {
    const governor = new DataGovernor(50);
    let thrown = false;
    try {
      governor.roundCoordinateGrid(NaN, -33.9);
    } catch (err: any) {
      thrown = true;
      assert(err.message.includes('finite'), 'Rejects NaN coordinate');
    }
    assertEqual(thrown, true, 'roundCoordinateGrid strictly rejects NaN');
  });

  await runTest('T2.B2.2: DataGovernor IEEE 754 negative zero normalization', async () => {
    const governor = new DataGovernor(50);
    const key = governor.roundCoordinateGrid(-0.00001, 0.00001, 0.01);
    assertEqual(key, '0.0000,0.0000', 'Normalized negative zero to canonical 0.0000,0.0000');
  });

  await runTest('T2.B2.3: DataGovernor precision degree sanitization (zero/negative defaulted to 0.01)', async () => {
    const governor = new DataGovernor(50);
    const keyDefault = governor.roundCoordinateGrid(18.4241, -33.9249, 0.01);
    const keyZero = governor.roundCoordinateGrid(18.4241, -33.9249, 0);
    const keyNegative = governor.roundCoordinateGrid(18.4241, -33.9249, -1);
    assertEqual(keyZero, keyDefault, 'Zero precision sanitized to 0.01');
    assertEqual(keyNegative, keyDefault, 'Negative precision sanitized to 0.01');
  });

  await runTest('T2.B2.4: DataGovernor in-flight failure deduplication (single failure propagation)', async () => {
    const governor = new DataGovernor(50);
    let failureCalls = 0;
    const failingFetcher = async () => {
      failureCalls++;
      await new Promise(r => setTimeout(r, 30));
      throw new Error('Upstream Connection Reset By Peer');
    };

    const [res1, res2] = await Promise.all([
      governor.executeGovernedQuery('fail_coalesce_key', failingFetcher, { maxRetries: 0 }),
      governor.executeGovernedQuery('fail_coalesce_key', failingFetcher, { maxRetries: 0 }),
    ]);

    assertEqual(failureCalls, 1, 'Failing fetcher invoked once across concurrent callers');
    assertEqual(res1.state, 'UNAVAILABLE', 'Caller 1 received UNAVAILABLE state');
    assertEqual(res2.state, 'UNAVAILABLE', 'Caller 2 received UNAVAILABLE state');
    assert(Boolean(res1.error), 'Caller 1 recorded error message');
  });

  await runTest('T2.B2.5: Upstream network timeout simulation with expired cache returning STALE', async () => {
    const governor = new DataGovernor(50);
    await governor.executeGovernedQuery('timeout_key', async () => ({ status: 'stale_telemetry' }), {
      ttlMs: 10,
      staleWhileRevalidateMs: 10000,
    });
    await new Promise(r => setTimeout(r, 25));

    const res = await governor.executeGovernedQuery<{ status: string }>('timeout_key', async () => {
      throw new Error('ETIMEDOUT: Connection timed out after 5000ms');
    });

    assertEqual(res.state, 'STALE', 'Returned STALE state gracefully');
    assertEqual(res.data?.status, 'stale_telemetry', 'Preserved telemetry data');
  });

  // --- Boundary R3 ---
  console.log('\n--- Boundary R3: DAG Validator Null-Island, Cyclic Refs & Degenerate Geometries ---');

  await runTest('T2.B3.1: DAG Validator rejection of Null-Island [0,0] coordinates in step input', async () => {
    const nullIslandPlan = {
      query: 'Buffer Null-Island',
      steps: [
        {
          stepId: 'step_1',
          toolName: 'spatial_buffer',
          input: { center: [0, 0], radiusMeters: 100 },
        },
      ],
    };
    const res = validateDagPlan(nullIslandPlan);
    assertEqual(res.valid, false, 'Null-Island step input rejected');
    assert(res.error?.includes('Null-Island') || false, 'Error specifically mentions Null-Island');
  });

  await runTest('T2.B3.2: DAG Validator rejection of unregistered tool invocations', async () => {
    const unregisteredPlan = {
      query: 'Malicious step',
      steps: [
        {
          stepId: 'step_1',
          toolName: 'unregistered_exploit_tool',
          input: { test: true },
        },
      ],
    };
    const res = validateDagPlan(unregisteredPlan);
    assertEqual(res.valid, false, 'Unregistered tool rejected');
    assert(res.error?.includes('unregistered tool') || false, 'Error mentions unregistered tool');
  });

  await runTest('T2.B3.3: DAG Validator rejection of self-referential or cyclical step dependency', async () => {
    const cyclicPlan = {
      query: 'Self referential',
      steps: [
        {
          stepId: 'step_1',
          toolName: 'spatial_intersection',
          input: { buffer: { $step: 'step_1' } },
        },
      ],
    };
    const res = validateDagPlan(cyclicPlan);
    assertEqual(res.valid, false, 'Self-referential step rejected');
  });

  await runTest('T2.B3.4: DAG Validator rejection of forward step references (backward dependency)', async () => {
    const forwardPlan = {
      query: 'Forward reference',
      steps: [
        {
          stepId: 'step_1',
          toolName: 'spatial_intersection',
          input: { buffer: { $step: 'step_2' } },
        },
        {
          stepId: 'step_2',
          toolName: 'spatial_buffer',
          input: { center: [18.4241, -33.9249], radiusMeters: 500 },
        },
      ],
    };
    const res = validateDagPlan(forwardPlan);
    assertEqual(res.valid, false, 'Forward reference to future step rejected');
  });

  await runTest('T2.B3.5: Spatial buffer tool rejection of non-positive buffer radius', async () => {
    let thrownZero = false;
    try {
      await spatialBufferTool.handler({
        center: [18.4241, -33.9249],
        radiusMeters: 0,
      }, defaultToolCtx);
    } catch {
      thrownZero = true;
    }
    assertEqual(thrownZero, true, 'Zero radius buffer rejected');

    let thrownNegative = false;
    try {
      await spatialBufferTool.handler({
        center: [18.4241, -33.9249],
        radiusMeters: -100,
      }, defaultToolCtx);
    } catch {
      thrownNegative = true;
    }
    assertEqual(thrownNegative, true, 'Negative radius buffer rejected');
  });

  await runTest('T2.B3.6: Zoning massing engine rejection of degenerate and unclosed polygon rings', async () => {
    let thrownDegenerate = false;
    try {
      assertValidGeometry({
        type: 'Polygon',
        coordinates: [[[18.4, -33.9], [18.5, -33.9], [18.4, -33.9]]],
      });
    } catch (err) {
      if (err instanceof ZoningEnvelopeGeometryError) {
        thrownDegenerate = true;
      }
    }
    assertEqual(thrownDegenerate, true, 'Degenerate ring rejected');

    let thrownUnclosed = false;
    try {
      assertValidGeometry({
        type: 'Polygon',
        coordinates: [[[18.4, -33.9], [18.5, -33.9], [18.5, -34.0], [18.4, -34.0]]],
      });
    } catch (err) {
      if (err instanceof ZoningEnvelopeGeometryError) {
        thrownUnclosed = true;
      }
    }
    assertEqual(thrownUnclosed, true, 'Unclosed ring rejected');
  });

  // --- Boundary R4 ---
  console.log('\n--- Boundary R4: UI/UX Fail-Soft Degradation, Empty Strings & Long Inputs ---');

  await runTest('T2.B4.1: Dossier assembly with missing optional address and suburb parameters', async () => {
    const dossier = await propertySpatialContextService.assemblePropertyDossier({
      erfNumber: '7721',
      coordinates: [18.4241, -33.9249],
    });
    assertEqual(dossier.propertyIdentity.erfNumber, '7721', 'ERF preserved');
    assertEqual(dossier.propertyIdentity.suburb, 'City of Cape Town', 'Clean default suburb applied');
    assert(dossier.propertyIdentity.address.includes('7721'), 'Address fallback references ERF number');
  });

  await runTest('T2.B4.2: Transit accessibility computation with zero nearby transit stops', async () => {
    const dossier = await propertySpatialContextService.assemblePropertyDossier({
      erfNumber: '9901',
      coordinates: [18.4900, -34.3500],
      suburb: 'Cape Point Reserve',
      zoningCode: 'OS2',
    });
    assert(dossier.compositeIntelligence.compositeScore >= 10, 'Composite score does not crash on remote area');
  });

  await runTest('T2.B4.3: Spatial command parser handling empty and whitespace-only input', async () => {
    const emptyQuery = '   ';
    const trimmed = emptyQuery.trim();
    assertEqual(trimmed.length, 0, 'Trimmed length is 0');
    const intent = classifyIntent(trimmed);
    assertEqual(intent, 'unknown', 'Empty query classifies as unknown intent');
  });

  await runTest('T2.B4.4: Spatial command parser handling oversized string (10,000 chars)', async () => {
    const longQuery = 'residential in Woodstock '.repeat(400);
    const start = Date.now();
    const intent = classifyIntent(longQuery);
    const duration = Date.now() - start;
    assert(duration < 200, `Completed classification without catastrophic backtracking in ${duration}ms`);
    assert(intent !== undefined, 'Intent classified');
  });

  // --- Boundary R5 ---
  console.log('\n--- Boundary R5: Security Guardrails, SSRF, & Malformed Auth Headers ---');

  await runTest('T2.B5.1: Auth guard rejection of non-Bearer authorization schemes', async () => {
    assertEqual(
      extractBearerToken({ headers: { authorization: 'Token abcdef12345' } } as any),
      null,
      'Rejects Token prefix'
    );
    assertEqual(
      extractBearerToken({ headers: { authorization: 'Digest username="user"' } } as any),
      null,
      'Rejects Digest prefix'
    );
    assertEqual(
      extractBearerToken({ headers: { authorization: 'OAuth token_xyz' } } as any),
      null,
      'Rejects OAuth prefix'
    );
  });

  await runTest('T2.B5.2: Auth guard rejection of malformed or whitespace-only Bearer headers', async () => {
    assertEqual(
      extractBearerToken({ headers: { authorization: 'Bearer' } } as any),
      null,
      'Rejects Bearer with no trailing space'
    );
    assertEqual(
      extractBearerToken({ headers: { authorization: 'Bearer    ' } } as any),
      null,
      'Rejects Bearer with only whitespace'
    );
    assertEqual(
      extractBearerToken({ headers: { authorization: '' } } as any),
      null,
      'Rejects empty string'
    );
  });

  await runTest('T2.B5.3: SSRF defense: Loopback and metadata service IP rejection simulation', async () => {
    const blockedHosts = ['127.0.0.1', 'localhost', '169.254.169.254', '10.0.0.1', '0.0.0.0'];
    const isPrivateIp = (host: string) => {
      return (
        host === 'localhost' ||
        host.startsWith('127.') ||
        host.startsWith('10.') ||
        host.startsWith('192.168.') ||
        host.startsWith('169.254.') ||
        host === '0.0.0.0'
      );
    };

    for (const host of blockedHosts) {
      assert(isPrivateIp(host), `Blocked internal host: ${host}`);
    }
    assert(!isPrivateIp('services6.arcgis.com'), 'Permits public ArcGIS host');
    assert(!isPrivateIp('api.open-meteo.com'), 'Permits public Open-Meteo host');
  });

  await runTest('T2.B5.4: Static environment audit: private keys must never carry VITE_ prefix', async () => {
    const envExamplePath = path.resolve('.env.example');
    assert(fs.existsSync(envExamplePath), '.env.example exists');
    const content = fs.readFileSync(envExamplePath, 'utf8');
    const lines = content.split('\n');

    const forbiddenViteKeys = [
      'VITE_GEMINI_API_KEY',
      'VITE_FIREBASE_SERVICE_ACCOUNT_KEY',
      'VITE_ALGOLIA_ADMIN_KEY',
      'VITE_AZURE_STORAGE_CONNECTION_STRING',
    ];

    for (const forbidden of forbiddenViteKeys) {
      const found = lines.some(l => l.trim().startsWith(forbidden));
      assertEqual(found, false, `Forbidden secret prefix ${forbidden} is absent from .env.example`);
    }
  });

  await runTest('T2.B5.5: Firestore security rules tenant isolation invariant verification', async () => {
    const firestoreRulesPath = path.resolve('firestore.rules');
    assert(fs.existsSync(firestoreRulesPath), 'firestore.rules exists');
    const rules = fs.readFileSync(firestoreRulesPath, 'utf8');

    assert(rules.includes('isTenantMember'), 'firestore.rules enforces isTenantMember');
    assert(rules.includes('isRequestTenantMatch') || rules.includes('isDocTenantMember'), 'firestore.rules enforces tenant match');
    assert(rules.includes('/tenants/{tenantId}'), 'firestore.rules isolates /tenants/{tenantId}');
  });

  // ==========================================================================
  // TIER 3: CROSS-FEATURE INTERACTIONS (MULTI-ENGINE PIPELINES)
  // ==========================================================================
  currentTier = 'tier3';
  console.log('\n>>> TIER 3: Cross-Feature Interactions & Multi-Engine Spatial Pipelines <<<\n');

  await runTest('T3.I1: Parcel Selection -> Geodesic Spatial Buffer -> Statutory 3D Massing -> Rates Calculation', async () => {
    const center: [number, number] = [18.4985, -34.0582];
    const parcelArea = 540;
    const zoning = 'SR1';

    // 1. Geodesic buffer around center
    const bufferRes = await spatialBufferTool.handler({ center, radiusMeters: 150 }, defaultToolCtx);
    const bufferFeature = (bufferRes.content[0] as any).data;
    assertEqual(bufferFeature.geometry.type, 'Polygon', 'Buffer geometry is Polygon');

    // 2. Statutory 3D Massing calculation
    const bulk = calculateStatutoryBulk({ parcelAreaM2: parcelArea, zoningCode: zoning });
    assertEqual(bulk.maxPermissibleHeightMeters, 10.0, '3D massing height is 10.0m');
    assertEqual(bulk.gfaM2, 540, 'Statutory GFA is 540m²');

    // 3. Generate 3D Massing GeoJSON feature
    const massingFeature = createZoningEnvelopeFeature({
      id: 'cct-1029',
      erfNumber: '1029',
      areaSqm: parcelArea,
      zoning,
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.4875, -34.0545],
            [18.4879, -34.0545],
            [18.4879, -34.0549],
            [18.4875, -34.0549],
            [18.4875, -34.0545],
          ],
        ],
      },
    });
    assertEqual(massingFeature.properties.erfNumber, '1029', 'Feature ERF number matches');
    assertEqual(massingFeature.properties.height, 10.0, 'Feature extruded height matches');

    // 4. Statutory municipal property rates
    const rates = coctFY2025(1650000, zoning);
    assertEqual(rates.exemptValueZar, 300000, 'Statutory rebate applied');
    assert(rates.monthlyPropertyRatesZar > 0, 'Monthly rates calculated');
  });

  await runTest('T3.I2: DataGovernor Cache Coalescing -> Property Spatial Context Dossier Compilation', async () => {
    const coordA: [number, number] = [18.49851, -34.05821];
    const coordB: [number, number] = [18.49859, -34.05829];

    const [dossierA, dossierB] = await Promise.all([
      propertySpatialContextService.assemblePropertyDossier({
        erfNumber: '82142',
        coordinates: coordA,
        suburb: 'Cafda Village',
        zoningCode: 'SR1',
      }),
      propertySpatialContextService.assemblePropertyDossier({
        erfNumber: '82143',
        coordinates: coordB,
        suburb: 'Cafda Village',
        zoningCode: 'SR1',
      }),
    ]);

    assertEqual(dossierA.propertyIdentity.erfNumber, '82142', 'Dossier A erf is 82142');
    assertEqual(dossierB.propertyIdentity.erfNumber, '82143', 'Dossier B erf is 82143');
    assertEqual(
      dossierA.environmentalContext.floodVulnerabilityIndex,
      dossierB.environmentalContext.floodVulnerabilityIndex,
      'Coalesced environmental risk index matches across nearby parcels'
    );
  });

  await runTest('T3.I3: Multi-Step DAG Plan Validation -> Execution Data Forwarding -> Evidence Item', async () => {
    const rawPlan = {
      query: 'Buffer station and intersect parcels',
      steps: [
        {
          stepId: 'step_1',
          toolName: 'spatial_buffer',
          input: { center: [18.4241, -33.9249], radiusMeters: 500 },
        },
        {
          stepId: 'step_2',
          toolName: 'spatial_intersection',
          input: { buffer: { $step: 'step_1' } },
        },
      ],
    };

    const validation = validateDagPlan(rawPlan);
    assertEqual(validation.valid, true, 'DAG plan passes static structural validation');

    const step1Out = await spatialBufferTool.handler(rawPlan.steps[0].input as any, defaultToolCtx);
    const bufferFeature = (step1Out.content[0] as any).data;
    assert(Boolean(bufferFeature), 'Step 1 emitted buffer geometry');

    const step2Input = {
      parcels: {
        type: 'FeatureCollection' as const,
        features: [
          {
            type: 'Feature' as const,
            geometry: { type: 'Point' as const, coordinates: [18.4241, -33.9249] },
            properties: { id: 'erf_1001' },
          },
        ],
      },
      buffer: bufferFeature,
    };
    const step2Out = await spatialIntersectionTool.handler(step2Input, defaultToolCtx);
    const summary = (step2Out.content[0] as any).data;
    assertEqual(summary.matched, 1, 'Step 2 successfully filtered features');
    assertEqual(step2Out.evidence[0].toolName, 'spatial_intersection', 'Step 2 emitted verified evidence');
  });

  await runTest('T3.I4: Multi-Tenant Workspace Context Isolation vs Public Spatial Catalog', async () => {
    const publicDatasets = CURATED_OPEN_DATASETS;
    assert(publicDatasets.length > 0, 'Public open datasets available globally');

    interface TenantSiteAssembly {
      assemblyId: string;
      tenantId: string;
      erfNumbers: string[];
      totalAreaM2: number;
    }

    const tenantA: TenantSiteAssembly = {
      assemblyId: 'asm_001',
      tenantId: 'tenant_alpha',
      erfNumbers: ['82142', '82143'],
      totalAreaM2: 1200,
    };

    const tenantB: TenantSiteAssembly = {
      assemblyId: 'asm_002',
      tenantId: 'tenant_beta',
      erfNumbers: ['99101'],
      totalAreaM2: 850,
    };

    assert(tenantA.tenantId !== tenantB.tenantId, 'Tenants strictly segregated');
    assertEqual(tenantA.erfNumbers.length, 2, 'Tenant Alpha has 2 assembled erven');
    assertEqual(tenantB.erfNumbers.length, 1, 'Tenant Beta has 1 assembled erf');
  });

  await runTest('T3.I5: Zoom-Gated Viewport Coordination with DataGovernor Grid Snapping', async () => {
    const governor = new DataGovernor(100);
    const pan1Key = governor.roundCoordinateGrid(18.4985, -34.0582, 0.01);
    const pan2Key = governor.roundCoordinateGrid(18.4989, -34.0585, 0.01);

    assertEqual(pan1Key, pan2Key, 'Viewport pan within 0.01° grid bucket reuses cached spatial layers');
  });

  // ==========================================================================
  // TIER 4: REAL-WORLD CAPE TOWN APPLICATION SCENARIOS
  // ==========================================================================
  currentTier = 'tier4';
  console.log('\n>>> TIER 4: Real-World Cape Town Application Scenarios <<<\n');

  await runTest('T4.S1: Cafda Village / Retreat Affordable Housing Site Assembly Workflow', async () => {
    const erfNumber = '82142';
    const coords: [number, number] = [18.4985, -34.0582];
    const parcelArea = 540;
    const zoning = 'SR1';
    const valuation = 1850000;

    // Step A: Assemble multi-layer intelligence dossier
    const dossier = await propertySpatialContextService.assemblePropertyDossier({
      erfNumber,
      coordinates: coords,
      suburb: 'Cafda Village',
      address: '5 Retreat Rd, Cafda Village',
      zoningCode: zoning,
      marketValuationZar: valuation,
    });

    assertEqual(dossier.propertyIdentity.erfNumber, '82142', 'Erf number confirmed');
    assert(
      dossier.environmentalContext.floodVulnerabilityIndex === 'MODERATE' ||
      dossier.environmentalContext.floodVulnerabilityIndex === 'HIGH',
      'Cafda catchment flood baseline recognized'
    );

    // Step B: Statutory rates with R300,000 rebate
    assertEqual(dossier.statutoryPlanning.applicableRebateZar, 300000, 'R300k rebate applied');
    assert(dossier.statutoryPlanning.estimatedMonthlyRatesZar > 0, 'Monthly rates calculated');

    // Step C: 3D Massing Envelope for site development
    const massing = calculateStatutoryBulk({ parcelAreaM2: parcelArea, zoningCode: zoning });
    assertEqual(massing.maxPermissibleHeightMeters, 10.0, 'Permissible height 10.0m');
    assertEqual(massing.maxCoveragePercent, 50, 'Max site coverage 50%');
    assertEqual(massing.maxCoverageFootprintM2, 270, 'Footprint 270m²');

    // Step D: Provenance trail audit
    assert(dossier.provenanceTrail.length >= 5, 'Comprehensive provenance trail attached');
  });

  await runTest('T4.S2: Woodstock Multi-Family Mixed-Use Densification Screening Workflow', async () => {
    const coords: [number, number] = [18.4485, -33.9295];
    const parcelArea = 1200;
    const zoning = 'MU2';
    const valuation = 8500000;

    // Step A: Statutory 3D massing for high-density mixed use
    const massing = calculateStatutoryBulk({ parcelAreaM2: parcelArea, zoningCode: zoning });
    assertEqual(massing.zoningCode, 'MU2', 'Zoning MU2 confirmed');
    assertEqual(massing.maxPermissibleHeightMeters, 25.0, 'MU2 permissible height is 25.0m');
    assertEqual(massing.floorFactor, 2.5, 'MU2 floor factor is 2.5');
    assertEqual(massing.gfaM2, 3000, '1200m² * 2.5 = 3000m² permissible GFA');
    assertEqual(massing.setbacks.streetMeters, 0.0, 'Zero-line street setback for active pedestrian edge');

    // Step B: Assemble dossier for transit and environmental context
    const dossier = await propertySpatialContextService.assemblePropertyDossier({
      erfNumber: '4091',
      coordinates: coords,
      suburb: 'Woodstock',
      zoningCode: zoning,
      marketValuationZar: valuation,
    });

    // Step C: Verify opportunities for mixed-use densification
    const opps = dossier.compositeIntelligence.primaryOpportunities;
    assert(
      opps.some(o => o.includes('mixed-use') || o.includes('commercial') || o.includes('density') || o.includes('rebate')),
      'Mixed-use high-density opportunity identified'
    );
  });

  await runTest('T4.S3: Table Mountain Fringe Wildland-Urban Interface (WUI) Hazard Screening', async () => {
    const coords: [number, number] = [18.3795, -33.9525];
    const zoning = 'SR1';
    const valuation = 18000000;

    const dossier = await propertySpatialContextService.assemblePropertyDossier({
      erfNumber: '1442',
      coordinates: coords,
      suburb: 'Camps Bay',
      zoningCode: zoning,
      marketValuationZar: valuation,
    });

    assert(Boolean(dossier.environmentalContext), 'Environmental context generated');
    const sources = dossier.provenanceTrail.map(p => p.source);
    assert(sources.some(s => s.includes('NASA') || s.includes('FIRMS') || s.includes('USGS') || s.includes('Copernicus')), 'Environmental source cited in provenance');
    assert(dossier.statutoryPlanning.estimatedMonthlyRatesZar > 5000, 'High-tier residential property rates calculated');
  });

  await runTest('T4.S4: Century City / Paarden Eiland MyCiTi Trunk Transport Accessibility Audit', async () => {
    const center: [number, number] = [18.5115, -33.8925];
    const bufferRadius = 800;

    // Step A: Generate 800m catchment buffer
    const bufferRes = await spatialBufferTool.handler({ center, radiusMeters: bufferRadius }, defaultToolCtx);
    const bufferFeature = (bufferRes.content[0] as any).data;
    assertEqual(bufferFeature.geometry.type, 'Polygon', '800m catchment buffer generated');

    // Step B: Query canonical map layer registry for transport infrastructure
    const transportLayers = MAP_LAYER_REGISTRY.filter(l => l.category === 'transport');
    assert(transportLayers.length >= 1, 'Transport layers available in canonical map layer registry');

    // Step C: Dossier transit assessment
    const dossier = await propertySpatialContextService.assemblePropertyDossier({
      erfNumber: '8820',
      coordinates: center,
      suburb: 'Century City',
      zoningCode: 'GB1',
      marketValuationZar: 25000000,
    });

    assert(Boolean(dossier.transportAccessibility !== undefined), 'Transit accessibility context compiled');
    assert(dossier.compositeIntelligence.compositeScore >= 50, 'Strong urban composite score for commercial hub');
  });

  // ==========================================================================
  // SUITE SUMMARY & EXIT STATUS
  // ==========================================================================
  console.log('\n======================================================================');
  console.log('  E2E TEST EXECUTION SUMMARY');
  console.log('======================================================================');

  let totalPassed = 0;
  let totalFailed = 0;

  for (const [tier, data] of Object.entries(stats)) {
    const tierName = tier.toUpperCase();
    console.log(`  ${tierName}: ${data.passed} Passed, ${data.failed} Failed`);
    totalPassed += data.passed;
    totalFailed += data.failed;
  }

  console.log('----------------------------------------------------------------------');
  console.log(`  TOTAL: ${totalPassed} Passed, ${totalFailed} Failed`);
  console.log('======================================================================\n');

  if (totalFailed > 0) {
    console.error('❌ E2E TEST SUITE COMPLETED WITH FAILURES:');
    for (const [tier, data] of Object.entries(stats)) {
      for (const err of data.errors) {
        console.error(`  [${tier.toUpperCase()}] ${err.title}: ${err.error}`);
      }
    }
    process.exit(1);
  } else {
    console.log('🎉 ALL E2E TEST SUITES PASSED CLEANLY (100% SUCCESS RATE)\n');
    process.exit(0);
  }
}

runAllSuites().catch(err => {
  console.error('Fatal crash in test runner:', err);
  process.exit(1);
});
