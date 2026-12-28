/**
 * ============================================================
 * FILE: scripts/test_earth_observation_provider.ts
 * PURPOSE:
 *   Comprehensive test suite validating the Sentinel-2 Earth Observation (STAC)
 *   environmental intelligence provider for CapeWise. Tests NDVI mathematical
 *   invariants, canopy vigor ratings, urban heat resilience indices, wildfire
 *   burn scar risk tiers, spatial coordinate boundaries, Null-Island [0,0] rejection,
 *   DataGovernor request coalescing, and cloud-cover fail-soft fallbacks.
 *
 * RESPONSIBILITIES:
 *   - Audit NDVI mathematical calculations across dense, sparse, bare, and water scenarios
 *   - Validate canopy health, urban heat island (UHI), and burn scar risk classifications
 *   - Verify strict rejection of Null-Island [0,0], NaN, and out-of-bounds coordinates
 *   - Verify DataGovernor in-flight request coalescing and spatial grid bucket snapping
 *   - Verify 15% cloud-cover fail-soft fallback to nearest clear scene within 90 days
 *   - Verify PropertySpatialContextService holistic property dossier integration
 *
 * ARCHITECTURE ROLE:
 *   Continuous integration and verification script, runnable via:
 *   npx tsx scripts/test_earth_observation_provider.ts
 *
 * KEY ELEMENTS:
 *   - runAllTests() test runner
 *   - NDVI mathematical accuracy suite
 *   - Coordinate guardrail and Null-Island suite
 *   - Request coalescing & caching suite
 *   - Cloud-cover fallback suite
 *   - Dossier integration suite
 *
 * DEPENDENCIES:
 *   - @/services/geospatialProviders/StacSentinelProvider
 *   - @/services/PropertySpatialContextService
 *   - @/services/DataGovernor
 *
 * DATA FLOW:
 *   Input:
 *     Synthesized and fixture satellite reflectance profiles across Western Cape
 *   Output:
 *     Structured test assertions with pass/fail exit code
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Created for Sentinel-2 STAC Earth Observation integration.
 *
 * AI AGENT NOTES:
 *   - Coordinates must strictly adhere to EPSG:4326 [longitude, latitude]
 *   - Strict Null-Island [0,0] rejection must throw structured exception
 * ============================================================
 */

import {
  StacSentinelProvider,
  computeNdvi,
  classifyCanopyHealth,
  classifyUrbanHeatResilience,
  classifyBurnScarRisk,
  type StacSceneSummary
} from '../src/services/geospatialProviders/StacSentinelProvider.ts';
import { PropertySpatialContextService } from '../src/services/PropertySpatialContextService.ts';

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`  ✅ PASS: ${message}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${message}`);
    failed++;
  }
}

async function runTests() {
  console.log('\n======================================================');
  console.log('  CAPEWISE — SENTINEL-2 STAC EARTH OBSERVATION TESTS');
  console.log('======================================================\n');

  // -------------------------------------------------------------------------
  // 1. NDVI Mathematical Invariants & Remote-Sensing Classifications
  // -------------------------------------------------------------------------
  console.log('[1] NDVI Formula & Classification Mathematical Invariants');

  // Scenario A: Dense Green Canopy (Vigorous Fynbos / Kirstenbosch Forest)
  // High NIR (~0.58), Low Red (~0.08) -> NDVI = (0.58 - 0.08) / (0.58 + 0.08) = 0.50 / 0.66 = 0.7576 > 0.5
  const denseNdvi = computeNdvi(0.58, 0.08);
  assert(denseNdvi > 0.5, `Dense green canopy NDVI (${denseNdvi}) exceeds 0.5 threshold`);
  const denseCanopy = classifyCanopyHealth(denseNdvi);
  assert(denseCanopy.rating === 'EXCELLENT', `Dense canopy classified as EXCELLENT (${denseCanopy.rating})`);
  const denseHeat = classifyUrbanHeatResilience(denseNdvi);
  assert(denseHeat.tier === 'HIGH', `Dense canopy heat resilience classified as HIGH (${denseHeat.tier})`);

  // Scenario B: Sparse Urban Vegetation / Suburban Lawn
  // Moderate NIR (~0.28), Moderate Red (~0.20) -> NDVI = (0.28 - 0.20) / (0.28 + 0.20) = 0.08 / 0.48 = 0.1667 (0.1 - 0.3)
  const sparseNdvi = computeNdvi(0.28, 0.20);
  assert(sparseNdvi >= 0.1 && sparseNdvi <= 0.3, `Sparse urban vegetation NDVI (${sparseNdvi}) in range [0.1, 0.3]`);
  const sparseCanopy = classifyCanopyHealth(sparseNdvi);
  assert(sparseCanopy.rating === 'SPARSE', `Sparse vegetation classified as SPARSE (${sparseCanopy.rating})`);
  const sparseHeat = classifyUrbanHeatResilience(sparseNdvi);
  assert(sparseHeat.tier === 'LOW', `Sparse vegetation heat resilience classified as LOW (${sparseHeat.tier})`);

  // Scenario C: Bare Soil / Compacted Earth / Deep Water (Table Bay)
  // Low NIR (~0.08), Higher Red (~0.24) -> NDVI = (0.08 - 0.24) / (0.08 + 0.24) = -0.16 / 0.32 = -0.5 < 0
  const waterNdvi = computeNdvi(0.08, 0.24);
  assert(waterNdvi < 0, `Water/impervious surface NDVI (${waterNdvi}) is negative (< 0)`);
  const waterCanopy = classifyCanopyHealth(waterNdvi);
  assert(waterCanopy.rating === 'DEGRADED', `Negative NDVI classified as DEGRADED (${waterCanopy.rating})`);

  // Edge cases: Zero reflectance, clamping, and non-finite guards
  assert(computeNdvi(0, 0) === 0, 'Zero reflectance sum returns 0 without divide-by-zero crash');
  assert(computeNdvi(1.0, -0.2) <= 1.0, 'Clamps upper bound correctly to 1.0');
  assert(computeNdvi(-0.2, 1.0) >= -1.0, 'Clamps lower bound correctly to -1.0');

  let nanCaught = false;
  try {
    computeNdvi(NaN, 0.5);
  } catch (err: any) {
    nanCaught = err.message.includes('SpatialBoundaryFailure');
  }
  assert(nanCaught, 'NaN reflectance throws structured SpatialBoundaryFailure exception');

  // Burn scar risk tests
  const waterBurn = classifyBurnScarRisk(-0.1, false);
  assert(waterBurn.tier === 'LOW', 'Water body burn scar risk is LOW');
  const dryBiomassBurn = classifyBurnScarRisk(0.55, true);
  assert(dryBiomassBurn.tier === 'ELEVATED', 'Dry season high-biomass burn risk is ELEVATED');
  const recentBurnScar = classifyBurnScarRisk(0.05, false);
  assert(recentBurnScar.tier === 'HIGH', 'Depressed vegetative reflectance (<0.08) flags HIGH burn scar indicator');

  // -------------------------------------------------------------------------
  // 2. Spatial Boundary Invariants & Null-Island Strict Rejection
  // -------------------------------------------------------------------------
  console.log('\n[2] Spatial Coordinate Validation & Null-Island Guardrails');
  const provider = new StacSentinelProvider();

  let nullIslandBlocked = false;
  try {
    await provider.getParcelObservation(0, 0);
  } catch (err: any) {
    nullIslandBlocked = err.message.includes('Null-Island');
  }
  assert(nullIslandBlocked, 'Strictly rejects Null-Island [0,0] with SpatialThresholdFailure');

  let nanCoordBlocked = false;
  try {
    await provider.getParcelObservation(NaN, -33.9249);
  } catch (err: any) {
    nanCoordBlocked = err.message.includes('SpatialBoundaryFailure');
  }
  assert(nanCoordBlocked, 'Strictly rejects NaN coordinates with SpatialBoundaryFailure');

  let oobBlocked = false;
  try {
    await provider.getParcelObservation(185.0, -33.9249);
  } catch (err: any) {
    oobBlocked = err.message.includes('SpatialBoundaryFailure');
  }
  assert(oobBlocked, 'Strictly rejects out-of-bounds longitude (> 180°) with SpatialBoundaryFailure');

  // -------------------------------------------------------------------------
  // 3. In-Flight Request Coalescing & Spatial Grid Bucket Snapping
  // -------------------------------------------------------------------------
  console.log('\n[3] In-Flight Request Coalescing & Spatial Grid Snapping');

  let stacFetchCount = 0;
  const mockSceneFetcher = async (bbox: [number, number, number, number], _days: number): Promise<StacSceneSummary[]> => {
    stacFetchCount++;
    await new Promise(r => setTimeout(r, 60)); // Simulate upstream latency
    return [
      {
        id: 'S2A_MSIL2A_20260908T080631_N0510_R107_T34HBH_20260908T112233',
        datetime: new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString(),
        cloudCoverPercent: 4.2,
        thumbnailUrl: 'https://sentinel-cogs.s3.amazonaws.com/preview.jpg',
        assets: {
          visualUrl: 'https://sentinel-cogs.s3.amazonaws.com/visual.tif'
        },
        properties: {
          's2:vegetation_percentage': 68
        }
      }
    ];
  };

  // Two queries within the same 0.01° grid bucket (Cape Town CBD) triggered concurrently
  const coordA: [number, number] = [18.42411, -33.92489];
  const coordB: [number, number] = [18.42418, -33.92482];

  const [obsA, obsB] = await Promise.all([
    provider.getParcelObservation(coordA[0], coordA[1], {
      customSceneFetcher: mockSceneFetcher,
      forceFresh: true
    }),
    provider.getParcelObservation(coordB[0], coordB[1], {
      customSceneFetcher: mockSceneFetcher
    })
  ]);

  assert(stacFetchCount === 1, `Concurrent queries in same 0.01° grid bucket coalesced into 1 STAC fetch (count: ${stacFetchCount})`);
  assert(obsA.data?.sceneId === obsB.data?.sceneId, 'Both concurrent callers received identical Sentinel-2 scene');
  assert(obsA.data?.cloudCoverPercent === 4.2, 'Scene cloud cover percent extracted correctly (4.2%)');
  assert(obsA.data?.lifecycleStatus === 'LIVE', `Recent acquisition (2d) tagged with LIVE status (${obsA.data?.lifecycleStatus})`);
  assert(obsA.data?.indexComputed === false, 'Without customReflectanceSampler, indexComputed is false');
  assert(obsA.data?.ndvi === null, 'Without customReflectanceSampler, ndvi is null');
  assert(obsA.data?.reflectanceRed === null && obsA.data?.reflectanceNir === null, 'Without customReflectanceSampler, reflectance fields are null');

  // -------------------------------------------------------------------------
  // 4. Cloud Cover Fail-Soft Fallback to Nearest Clear Scene (90 Days)
  // -------------------------------------------------------------------------
  console.log('\n[4] Cloud-Cover Threshold Detection & 90-Day Clear Fallback');

  const now = Date.now();
  const cloudyScene: StacSceneSummary = {
    id: 'S2B_CLOUDY_TODAY',
    datetime: new Date(now - 1 * 24 * 3600 * 1000).toISOString(), // 1 day ago
    cloudCoverPercent: 64.5, // Exceeds 15% threshold
    assets: {},
    properties: { 's2:vegetation_percentage': 15 }
  };

  const clearHistoricalScene: StacSceneSummary = {
    id: 'S2A_CLEAR_HISTORICAL',
    datetime: new Date(now - 14 * 24 * 3600 * 1000).toISOString(), // 14 days ago
    cloudCoverPercent: 8.3, // Clear <= 15%
    assets: {},
    properties: { 's2:vegetation_percentage': 72 }
  };

  const cloudyFetcher = async (): Promise<StacSceneSummary[]> => {
    return [cloudyScene, clearHistoricalScene];
  };

  // Query different coordinate bucket so we don't hit cache
  const obsCloudFallback = await provider.getParcelObservation(18.4721, -34.0531, {
    customSceneFetcher: cloudyFetcher,
    forceFresh: true
  });

  assert(obsCloudFallback.data?.fallbackApplied === true, 'Fallback applied flag set to true when latest scene exceeds 15% cloud cover');
  assert(obsCloudFallback.data?.sceneId === 'S2A_CLEAR_HISTORICAL', `Correctly selected clear historical scene (${obsCloudFallback.data?.sceneId})`);
  assert(obsCloudFallback.data?.cloudCoverPercent === 8.3, 'Cloud cover reflects chosen scene (8.3%)');
  assert(obsCloudFallback.data?.originalScene?.cloudCoverPercent === 64.5, 'Original cloudy scene metadata preserved for transparent audit');
  assert(obsCloudFallback.data?.lifecycleStatus === 'RECENT', `Historical acquisition (14d) tagged as RECENT (${obsCloudFallback.data?.lifecycleStatus})`);

  // -------------------------------------------------------------------------
  // 4b. Fail-Closed Zero-Scene Handling & Explicit Reflectance Sampler Support
  // -------------------------------------------------------------------------
  console.log('\n[4b] Zero-Scene Fail-Closed Behavior & Explicit Reflectance Sampler');

  const emptyObs = await provider.getParcelObservation(18.5123, -33.9876, {
    customSceneFetcher: async () => [],
    forceFresh: true
  });
  assert(emptyObs.data?.indexComputed === false, 'Zero-scene observation returns indexComputed: false');
  assert(emptyObs.data?.sceneId === null, 'Zero-scene observation returns sceneId: null (no synthetic baseline)');
  assert(emptyObs.data?.ndvi === null, 'Zero-scene observation returns ndvi: null');
  assert(emptyObs.data?.reflectanceRed === null && emptyObs.data?.reflectanceNir === null, 'Zero-scene observation returns null reflectances');
  assert(emptyObs.data?.lifecycleStatus === 'UNAVAILABLE', `Zero-scene observation tagged as UNAVAILABLE (${emptyObs.data?.lifecycleStatus})`);

  const sampledObs = await provider.getParcelObservation(18.5223, -33.9776, {
    customSceneFetcher: cloudyFetcher,
    customReflectanceSampler: async () => ({ nir: 0.58, red: 0.08 }),
    forceFresh: true
  });
  assert(sampledObs.data?.indexComputed === true, 'Explicit customReflectanceSampler sets indexComputed: true');
  assert(sampledObs.data?.ndvi === 0.7576, `Explicit customReflectanceSampler computes exact NDVI (${sampledObs.data?.ndvi})`);
  assert(sampledObs.data?.canopyHealthRating === 'EXCELLENT', `Explicit sampler classifies canopy (${sampledObs.data?.canopyHealthRating})`);

  // -------------------------------------------------------------------------
  // 5. PropertySpatialContextService Holistic Dossier Integration
  // -------------------------------------------------------------------------
  console.log('\n[5] Holistic Property Spatial Dossier Integration');

  const contextService = PropertySpatialContextService.getInstance();
  const dossier = await contextService.assemblePropertyDossier({
    erfNumber: 'Erf 1029',
    address: '5 Retreat Road, Cafda Village',
    suburb: 'Retreat',
    coordinates: [18.4721, -34.0531],
    zoningCode: 'SR1',
    marketValuationZar: 1450000
  });

  assert(dossier.environmentalContext.earthObservation !== null, 'Earth Observation successfully integrated into PropertySpatialDossier');
  const eoResult = dossier.environmentalContext.earthObservation;
  assert(eoResult?.indexComputed === false, 'Dossier earthObservation marks indexComputed: false without pixel sampler');
  assert(eoResult?.ndvi === null, 'Dossier earthObservation emits null NDVI without pixel sampler');
  assert(eoResult?.canopyHealthRating === null, 'Dossier earthObservation emits null canopyHealthRating without pixel sampler');
  assert(eoResult?.urbanHeatResilienceIndex === null, 'Dossier earthObservation emits null urbanHeatResilienceIndex without pixel sampler');

  // Check provenance trail has Copernicus entry
  const copernicusProvenance = dossier.provenanceTrail.find(p => p.source.toLowerCase().includes('copernicus'));
  assert(copernicusProvenance !== undefined, 'Copernicus Sentinel-2 provenance entry present in dossier trail');
  assert(Boolean(copernicusProvenance?.attribution.includes('Copernicus Sentinel')), 'Attribution specifies Copernicus Sentinel data');

  console.log('\n======================================================');
  console.log(`  RESULTS: ${passed} passed, ${failed} failed`);
  console.log('======================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
