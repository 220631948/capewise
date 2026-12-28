/**
 * ============================================================
 * FILE: scripts/test_spatial_context_providers.ts
 * PURPOSE:
 *   Comprehensive test suite validating the God's Eye View spatial intelligence
 *   integration into CapeWise. Audits DataGovernor coalescing, fail-soft states,
 *   EPSG:4326 invariants, Null-Island guardrails, provider normalization, and
 *   PropertySpatialContextService holistic dossier compilation.
 *
 * RESPONSIBILITIES:
 *   - Test DataGovernor request coalescing and in-flight deduplication
 *   - Test DataGovernor cache-hit and stale-while-revalidate fail-soft behavior
 *   - Audit EPSG:4326 invariants and Null-Island [0,0] rejection across all providers
 *   - Validate Open-Meteo, NASA FIRMS, USGS Seismic, and OSM Transport providers
 *   - Verify PropertySpatialContextService holistic dossier generation for Cape Town
 *   - Check statutory CoCT FY2025 municipal rates and provenance licensing tags
 *
 * ARCHITECTURE ROLE:
 *   Continuous integration and verification script, runnable via:
 *   npx tsx scripts/test_spatial_context_providers.ts
 *
 * KEY ELEMENTS:
 *   - runAllTests() orchestration runner
 *   - DataGovernor test suite
 *   - Geospatial providers test suite
 *   - Holistic property dossier test suite
 *
 * DEPENDENCIES:
 *   - @/services/DataGovernor
 *   - @/services/geospatialProviders/OpenMeteoWeatherProvider
 *   - @/services/geospatialProviders/FirmsFireProvider
 *   - @/services/geospatialProviders/UsgsSeismicProvider
 *   - @/services/geospatialProviders/OsmTransportProvider
 *   - @/services/PropertySpatialContextService
 *
 * DATA FLOW:
 *   Input:
 *     Simulated and live coordinate pairs around Cape Town
 *   Output:
 *     Structured test assertions with pass/fail exit code
 * ============================================================
 */

import { DataGovernor } from '../src/services/DataGovernor.ts';
import { OpenMeteoWeatherProvider } from '../src/services/geospatialProviders/OpenMeteoWeatherProvider.ts';
import { FirmsFireProvider } from '../src/services/geospatialProviders/FirmsFireProvider.ts';
import { UsgsSeismicProvider } from '../src/services/geospatialProviders/UsgsSeismicProvider.ts';
import { OsmTransportProvider } from '../src/services/geospatialProviders/OsmTransportProvider.ts';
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
  console.log('  CAPEWISE × GEV — SPATIAL INTELLIGENCE VERIFICATION');
  console.log('======================================================\n');

  // -------------------------------------------------------------------------
  // 1. DataGovernor Lifecycle, Coalescing & Cache Invariants
  // -------------------------------------------------------------------------
  console.log('[1] DataGovernor Invariants & Request Coalescing');
  const governor = new DataGovernor(50);

  // Coordinate rounding check
  const gridKey1 = governor.roundCoordinateGrid(18.42411, -33.92489, 0.01);
  const gridKey2 = governor.roundCoordinateGrid(18.42419, -33.92481, 0.01);
  assert(gridKey1 === gridKey2, `Spatial grid snapping coalesces coordinates (${gridKey1})`);

  // In-flight coalescing check: 2 parallel calls trigger fetcher only ONCE
  let fetcherCalls = 0;
  const sharedFetcher = async () => {
    fetcherCalls++;
    await new Promise(r => setTimeout(r, 50));
    return { status: 'ok', value: 42 };
  };

  const [res1, res2] = await Promise.all([
    governor.executeGovernedQuery('test_key_coalesce', sharedFetcher),
    governor.executeGovernedQuery('test_key_coalesce', sharedFetcher)
  ]);

  assert(fetcherCalls === 1, `In-flight request coalescing executed fetcher exactly once (calls: ${fetcherCalls})`);
  assert(res1.data?.value === 42 && res2.data?.value === 42, 'Both concurrent callers received identical data');

  // Cache-hit check
  const cachedRes = await governor.executeGovernedQuery('test_key_coalesce', sharedFetcher);
  assert(cachedRes.fromCache === true, 'Subsequent query resolved from in-memory cache');
  assert(fetcherCalls === 1, 'Fetcher was not invoked on cache hit');

  // Fail-soft stale data serving check
  const failingFetcher = async (): Promise<{ reading: string }> => {
    throw new Error('Upstream network timeout 504');
  };
  // Expire the key artificially by setting an immediate ttl
  await governor.executeGovernedQuery(
    'test_key_stale',
    async () => ({ reading: 'baseline_sample' }),
    { ttlMs: 10, staleWhileRevalidateMs: 5000 }
  );
  await new Promise(r => setTimeout(r, 20)); // wait for fresh TTL to expire

  const staleRes = await governor.executeGovernedQuery('test_key_stale', failingFetcher, {
    staleWhileRevalidateMs: 5000,
    maxRetries: 0
  });
  assert(staleRes.state === 'STALE', `Fail-soft served stale data on upstream failure (state: ${staleRes.state})`);
  assert(staleRes.data?.reading === 'baseline_sample', 'Stale payload preserved intact');

  // In-flight failure coalescing: verify 2 concurrent callers execute failing fetcher only ONCE
  let failingFetcherCalls = 0;
  const failingSharedFetcher = async (): Promise<{ reading: string }> => {
    failingFetcherCalls++;
    await new Promise(r => setTimeout(r, 40));
    throw new Error('Upstream 503 Provider Unavailable');
  };

  const [failRes1, failRes2] = await Promise.all([
    governor.executeGovernedQuery('test_key_stale_shared', failingSharedFetcher, {
      ttlMs: 0,
      staleWhileRevalidateMs: 10000,
      maxRetries: 0
    }),
    governor.executeGovernedQuery('test_key_stale_shared', failingSharedFetcher, {
      ttlMs: 0,
      staleWhileRevalidateMs: 10000,
      maxRetries: 0
    })
  ]);

  assert(failingFetcherCalls === 1, `In-flight failure coalescing executed failing fetcher exactly once (calls: ${failingFetcherCalls})`);
  assert(failRes1.state === failRes2.state, `Both concurrent failing callers received identical state (${failRes1.state})`);

  // True LRU eviction check: accessing existing key promotes it and preserves it from eviction
  const lruGov = new DataGovernor(2);
  await lruGov.executeGovernedQuery('lru_k1', async () => 'v1', { ttlMs: 10000 });
  await lruGov.executeGovernedQuery('lru_k2', async () => 'v2', { ttlMs: 10000 });
  // Access k1 (promotes k1, leaves k2 as least recently used)
  await lruGov.executeGovernedQuery('lru_k1', async () => 'v1', { ttlMs: 10000 });
  // Insert k3 (should evict k2, NOT k1)
  await lruGov.executeGovernedQuery('lru_k3', async () => 'v3', { ttlMs: 10000 });

  const lruK1Check = await lruGov.executeGovernedQuery('lru_k1', async () => 'miss', { ttlMs: 10000 });
  const lruK2Check = await lruGov.executeGovernedQuery('lru_k2', async () => 'miss', { ttlMs: 10000 });
  assert(lruK1Check.fromCache === true, 'True LRU cache preserved recently accessed key (k1)');
  assert(lruK2Check.fromCache === false, 'True LRU cache evicted least recently used key (k2)');

  // Overwriting/refreshing an existing key promotes it to MRU without evicting other keys prematurely
  const lruGov2 = new DataGovernor(2);
  await lruGov2.executeGovernedQuery('k_alpha', async () => 'alpha_1', { ttlMs: 10000 });
  await lruGov2.executeGovernedQuery('k_beta', async () => 'beta_1', { ttlMs: 10000 });
  // Refresh k_beta with forceFresh (cache is full at capacity 2)
  await lruGov2.executeGovernedQuery('k_beta', async () => 'beta_2', { ttlMs: 10000, forceFresh: true });
  // Cache metrics must still show exactly 2 entries (not prematurely shrunk to 1)
  assert(lruGov2.getMetrics().entryCount === 2, 'Updating existing key maintains cache capacity without premature shrinking');
  // Now insert k_gamma (k_alpha was least recently used since k_beta was refreshed, so k_alpha is evicted)
  await lruGov2.executeGovernedQuery('k_gamma', async () => 'gamma_1', { ttlMs: 10000 });
  const betaCheck = await lruGov2.executeGovernedQuery('k_beta', async () => 'miss', { ttlMs: 10000 });
  const alphaCheck = await lruGov2.executeGovernedQuery('k_alpha', async () => 'miss', { ttlMs: 10000 });
  assert(betaCheck.fromCache === true, 'Refreshed key (k_beta) preserved at MRU position after eviction of LRU key');
  assert(alphaCheck.fromCache === false, 'Least recently used key (k_alpha) evicted on new insertion');

  // Negative zero coordinate normalization
  const negZeroKey = governor.roundCoordinateGrid(-0.00001, 0.00001, 0.01);
  assert(negZeroKey === '0.0000,0.0000', `Negative zero normalized to canonical grid key (${negZeroKey})`);

  // Precision degrees sanitization check in roundCoordinateGrid
  const zeroPrecisionKey = governor.roundCoordinateGrid(18.4241, -33.9248, 0);
  assert(zeroPrecisionKey === '18.4200,-33.9200', 'DataGovernor sanitizes zero/invalid precision to default 0.01');

  // Non-finite coordinates in roundCoordinateGrid
  let nonFiniteGridCaught = false;
  try {
    governor.roundCoordinateGrid(NaN, 18.42);
  } catch (err: any) {
    nonFiniteGridCaught = err.message.includes('SpatialBoundaryFailure');
  }
  assert(nonFiniteGridCaught, 'DataGovernor strictly rejects non-finite coordinates in roundCoordinateGrid');

  // -------------------------------------------------------------------------
  // 2. EPSG:4326 & Null-Island [0,0] Guardrails
  // -------------------------------------------------------------------------
  console.log('\n[2] EPSG:4326 Coordinate & Null-Island Guardrails');
  const weather = new OpenMeteoWeatherProvider();
  const fire = new FirmsFireProvider();
  const seismic = new UsgsSeismicProvider();
  const transport = new OsmTransportProvider();

  let weatherNullIslandCaught = false;
  try {
    await weather.getObservation(0, 0);
  } catch (err: any) {
    weatherNullIslandCaught = err.message.includes('Null-Island');
  }
  assert(weatherNullIslandCaught, 'WeatherProvider strictly rejects Null-Island [0,0]');

  let fireNullIslandCaught = false;
  try {
    await fire.getPropertyFireRisk(0, 0);
  } catch (err: any) {
    fireNullIslandCaught = err.message.includes('Null-Island');
  }
  assert(fireNullIslandCaught, 'FirmsFireProvider strictly rejects Null-Island [0,0]');

  let seismicNullIslandCaught = false;
  try {
    await seismic.getPropertySeismicRisk(0, 0);
  } catch (err: any) {
    seismicNullIslandCaught = err.message.includes('Null-Island');
  }
  assert(seismicNullIslandCaught, 'UsgsSeismicProvider strictly rejects Null-Island [0,0]');

  let outOfBoundsCaught = false;
  try {
    await weather.getObservation(250, -33.92);
  } catch (err: any) {
    outOfBoundsCaught = err.message.includes('SpatialBoundaryFailure');
  }
  assert(outOfBoundsCaught, 'Out-of-bounds coordinates (>180 lon) strictly rejected');

  // Strict NaN coordinate rejections across all providers
  let weatherNaNCaught = false;
  try {
    await weather.getObservation(NaN, -33.92);
  } catch (err: any) {
    weatherNaNCaught = err.message.includes('SpatialBoundaryFailure');
  }
  assert(weatherNaNCaught, 'WeatherProvider strictly rejects NaN coordinates');

  let fireNaNCaught = false;
  try {
    await fire.getPropertyFireRisk(18.42, NaN);
  } catch (err: any) {
    fireNaNCaught = err.message.includes('SpatialBoundaryFailure');
  }
  assert(fireNaNCaught, 'FirmsFireProvider strictly rejects NaN coordinates');

  let seismicNaNCaught = false;
  try {
    await seismic.getPropertySeismicRisk(NaN, NaN);
  } catch (err: any) {
    seismicNaNCaught = err.message.includes('SpatialBoundaryFailure');
  }
  assert(seismicNaNCaught, 'UsgsSeismicProvider strictly rejects NaN coordinates');

  let transportNaNCaught = false;
  try {
    await transport.getPropertyTransitSummary(18.42, NaN);
  } catch (err: any) {
    transportNaNCaught = err.message.includes('SpatialBoundaryFailure');
  }
  assert(transportNaNCaught, 'OsmTransportProvider strictly rejects NaN coordinates');

  // -------------------------------------------------------------------------
  // 3. Provider Discovery & Statutory Metadata
  // -------------------------------------------------------------------------
  console.log('\n[3] Provider Catalog & Statutory Metadata Declarations');
  const weatherLayers = await weather.discoverLayers();
  assert(weatherLayers.length > 0, 'Weather provider discovered valid layer definitions');
  assert(weatherLayers[0].metadata.license === 'CC BY 4.0', 'Weather provider enforces CC BY 4.0 license metadata');
  assert(weather.defaultAttribution.includes('Open-Meteo.com'), 'Weather default attribution includes Open-Meteo link');

  const fireLayers = await fire.discoverLayers();
  assert(fireLayers.length > 0, 'FIRMS fire provider discovered active fire layer');
  assert(fire.defaultAttribution.includes('NASA FIRMS'), 'FIRMS attribution includes NASA EOSDIS citation');

  const seismicLayers = await seismic.discoverLayers();
  assert(seismicLayers.length > 0, 'USGS provider discovered regional seismic layer');
  assert(seismic.defaultAttribution.includes('Geological Survey'), 'USGS attribution includes USGS citation');

  const transportLayers = await transport.discoverLayers();
  assert(transportLayers.length > 0, 'OSM transport provider discovered transit layer');
  assert(transport.defaultAttribution.includes('ODbL'), 'OSM transport enforces ODbL 1.0 attribution');

  // -------------------------------------------------------------------------
  // 4. PropertySpatialContextService Dossier Compilation (Cape Town)
  // -------------------------------------------------------------------------
  console.log('\n[4] Holistic Property Dossier Assembly (5 Retreat Rd, Cafda Village)');
  const contextService = PropertySpatialContextService.getInstance();

  // Coordinates for 5 Retreat Road, Cafda Village, Cape Town: [18.4985, -34.0582]
  const dossier = await contextService.assemblePropertyDossier({
    erfNumber: '82142',
    coordinates: [18.4985, -34.0582],
    address: '5 Retreat Road',
    suburb: 'Cafda Village',
    zoningCode: 'SR1',
    marketValuationZar: 1850000
  });

  assert(dossier.propertyIdentity.erfNumber === '82142', 'Property erf number preserved in dossier');
  assert(dossier.propertyIdentity.coordinates[0] === 18.4985, 'EPSG:4326 longitude preserved');
  assert(dossier.statutoryPlanning.applicableRebateZar === 300000, 'CoCT FY2025 R300k statutory rebate applied');
  assert(
    dossier.statutoryPlanning.estimatedMonthlyRatesZar !== null && dossier.statutoryPlanning.estimatedMonthlyRatesZar > 0,
    'CoCT monthly rates calculated deterministically'
  );
  assert(dossier.environmentalContext.fireRisk !== null, 'Environmental fire hazard risk summary generated');
  assert(dossier.environmentalContext.seismicRisk !== null, 'Environmental seismic risk summary generated');
  assert(dossier.provenanceTrail.length >= 5, `Complete provenance trail attached (${dossier.provenanceTrail.length} sources)`);

  const licenses = dossier.provenanceTrail.map(p => p.license);
  assert(licenses.includes('OGL-CCT Open Government Licence'), 'Provenance contains City of Cape Town Open Data license');
  assert(licenses.includes('CC BY 4.0'), 'Provenance contains Open-Meteo CC BY 4.0 license');
  assert(licenses.includes('ODbL 1.0'), 'Provenance contains OpenStreetMap ODbL 1.0 license');

  // Verify Cafda Village low-lying catchment sensitivity
  assert(
    dossier.environmentalContext.floodVulnerabilityIndex !== 'LOW',
    `Cafda Village low-lying catchment baseline incorporated (flood index: ${dossier.environmentalContext.floodVulnerabilityIndex})`
  );

  // Missing zoningCode & marketValuationZar must never default to SR1 / 2500000
  const unresolvedDossier = await contextService.assemblePropertyDossier({
    erfNumber: 'UNRESOLVED_999',
    coordinates: [18.4241, -33.9249]
  });
  assert(unresolvedDossier.statutoryPlanning.zoningCode === null, 'Missing zoningCode does not default to SR1');
  assert(unresolvedDossier.statutoryPlanning.municipalValuationZar === null, 'Missing marketValuationZar does not default to 2500000');
  assert(unresolvedDossier.statutoryPlanning.zoningDescription === null, 'zoningDescription is null when statutory inputs are missing');
  assert(unresolvedDossier.statutoryPlanning.estimatedMonthlyRatesZar === null, 'estimatedMonthlyRatesZar is null when statutory inputs are missing');
  assert(unresolvedDossier.statutoryPlanning.applicableRebateZar === null, 'applicableRebateZar is null when statutory inputs are missing');
  assert(unresolvedDossier.statutoryPlanning.statutoryRatesBand === null, 'statutoryRatesBand is null when statutory inputs are missing');
  const unresolvedCadastreProv = unresolvedDossier.provenanceTrail.find(
    p => p.layer === 'Statutory Municipal Cadastre & Valuation'
  );
  assert(
    unresolvedCadastreProv?.lifecycleState === 'UNAVAILABLE',
    `Cadastre provenance marked UNAVAILABLE when statutory inputs are missing (actual: ${unresolvedCadastreProv?.lifecycleState})`
  );
  assert(
    unresolvedDossier.environmentalContext !== undefined && unresolvedDossier.provenanceTrail.length >= 5,
    'Environmental and provenance layers still assemble cleanly when statutory inputs are missing'
  );

  // Partial missing input (zoning present, valuation missing) skips coctFY2025() and marks cadastre UNAVAILABLE
  const partialDossier = await contextService.assemblePropertyDossier({
    erfNumber: 'PARTIAL_999',
    coordinates: [18.4241, -33.9249],
    zoningCode: 'GR2'
  });
  assert(partialDossier.statutoryPlanning.zoningCode === 'GR2', 'Provided zoningCode preserved when valuation is missing');
  assert(partialDossier.statutoryPlanning.municipalValuationZar === null, 'Missing valuation remains null');
  assert(partialDossier.statutoryPlanning.estimatedMonthlyRatesZar === null, 'Rates calculation skipped when valuation is missing');
  const partialCadastreProv = partialDossier.provenanceTrail.find(
    p => p.layer === 'Statutory Municipal Cadastre & Valuation'
  );
  assert(
    partialCadastreProv?.lifecycleState === 'UNAVAILABLE',
    `Cadastre provenance marked UNAVAILABLE when valuation is missing (actual: ${partialCadastreProv?.lifecycleState})`
  );

  // Rejection of NaN coordinates in assemblePropertyDossier
  let dossierNaNCaught = false;
  try {
    await contextService.assemblePropertyDossier({
      erfNumber: '82142',
      coordinates: [NaN, -34.0582]
    });
  } catch (err: any) {
    dossierNaNCaught = err.message.includes('SpatialBoundaryFailure');
  }
  assert(dossierNaNCaught, 'PropertySpatialContextService strictly rejects NaN coordinates');

  // -------------------------------------------------------------------------
  // SUMMARY
  // -------------------------------------------------------------------------
  console.log('\n------------------------------------------------------');
  console.log(`  RESULTS: ${passed} Passed, ${failed} Failed`);
  console.log('------------------------------------------------------\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Unhandled test failure:', err);
  process.exit(1);
});
