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
  assert(dossier.statutoryPlanning.estimatedMonthlyRatesZar > 0, 'CoCT monthly rates calculated deterministically');
  assert(dossier.environmentalContext.fireRisk !== null, 'Environmental fire hazard risk summary generated');
  assert(dossier.environmentalContext.seismicRisk !== null, 'Environmental seismic risk summary generated');
  assert(dossier.provenanceTrail.length >= 5, `Complete provenance trail attached (${dossier.provenanceTrail.length} sources)`);

  const licenses = dossier.provenanceTrail.map(p => p.license);
  assert(licenses.includes('OGL-CCT Open Government Licence'), 'Provenance contains City of Cape Town Open Data license');
  assert(licenses.includes('CC BY 4.0'), 'Provenance contains Open-Meteo CC BY 4.0 license');
  assert(licenses.includes('ODbL 1.0'), 'Provenance contains OpenStreetMap ODbL 1.0 license');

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
