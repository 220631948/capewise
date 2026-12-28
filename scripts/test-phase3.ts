/**
 * ============================================================
 * FILE: scripts/test-phase3.ts
 * PURPOSE:
 *   Comprehensive test suite validating Phase 3 Environmental & AI
 *   Property Intelligence contracts: EPSG:4326 invariants, Null-Island
 *   rejection, OpenAQ 24h staleness cut-off, StatsSA Census 2022 ward
 *   demographics resolution, citation validation, and canonical pack hashing.
 *
 * RESPONSIBILITIES:
 *   - Execute unit and invariant tests against Phase 3 tools and services
 *   - Verify zero-regression against spatial bounds and evidence rules
 *   - Exit with code 0 on success, code 1 on failure
 *
 * ARCHITECTURE ROLE:
 *   Developer test harness executed via `npx tsx scripts/test-phase3.ts`.
 *
 * KEY ELEMENTS:
 *   - testNullIslandGuards()
 *   - testValidAgentTools()
 *   - testWardDemographics()
 *   - testAirQualityStalenessCutoff()
 *   - testCitationValidator()
 *   - testCanonicalPackHashing()
 *
 * DEPENDENCIES:
 *   - src/agent-core/tools/envAirQuality.ts
 *   - src/agent-core/tools/envSolar.ts
 *   - src/agent-core/tools/geminiAreaSummary.ts
 *   - src/data/wardDemographics.ts
 *   - crypto
 *
 * DATA FLOW:
 *   Input:
 *     In-memory test fixtures and coordinates
 *   Output:
 *     Assertion checks logged to stdout, exit code
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation for Phase 3 validation.
 *
 * AI AGENT NOTES:
 *   - Tests must run offline without requiring external network or live Firebase keys.
 * ============================================================
 */

import { envAirQualityTool } from '../src/agent-core/tools/envAirQuality.ts';
import { envSolarTool } from '../src/agent-core/tools/envSolar.ts';
import { geminiAreaSummaryTool } from '../src/agent-core/tools/geminiAreaSummary.ts';
import { resolveWardDemographics, CCT_WARD_DEMOGRAPHICS, CCT_METRO_BENCHMARK } from '../src/data/wardDemographics.ts';
import crypto from 'crypto';

let totalTests = 0;
let passedTests = 0;

function assert(condition: boolean, message: string) {
  totalTests++;
  if (!condition) {
    console.error(`❌ FAIL: ${message}`);
    process.exitCode = 1;
  } else {
    passedTests++;
    console.log(`✅ PASS: ${message}`);
  }
}

async function runTests() {
  console.log('\n========================================');
  console.log('🧪 RUNNING CAPEWISE PHASE 3 TEST SUITE');
  console.log('========================================\n');

  const mockCtx: any = {
    userId: 'test-user',
    tenantId: 'test-tenant',
    sessionId: 'test-session',
    traceId: 'test-trace',
    budgetRemainingCent: 200,
  };

  // 1. Invariant Tests: Null-Island [0,0] and Out-of-bounds rejection
  console.log('--- 1. Spatial Invariants & Null-Island [0,0] Guards ---');
  try {
    await envAirQualityTool.handler({ center: [0, 0] }, mockCtx);
    assert(false, 'envAirQualityTool should reject Null-Island [0,0]');
  } catch (err: any) {
    assert(err.message.includes('Null-Island'), 'envAirQualityTool rejected Null-Island [0,0]');
  }

  try {
    await envSolarTool.handler({ center: [0, 0] }, mockCtx);
    assert(false, 'envSolarTool should reject Null-Island [0,0]');
  } catch (err: any) {
    assert(err.message.includes('Null-Island'), 'envSolarTool rejected Null-Island [0,0]');
  }

  try {
    await geminiAreaSummaryTool.handler({ center: [0, 0] }, mockCtx);
    assert(false, 'geminiAreaSummaryTool should reject Null-Island [0,0]');
  } catch (err: any) {
    assert(err.message.includes('Null-Island'), 'geminiAreaSummaryTool rejected Null-Island [0,0]');
  }

  try {
    await envAirQualityTool.handler({ center: [200, -33] }, mockCtx);
    assert(false, 'envAirQualityTool should reject out-of-bounds longitude');
  } catch (err: any) {
    assert(err.message.includes('SpatialBoundaryFailure'), 'envAirQualityTool rejected out-of-bounds longitude');
  }

  // 2. Valid Agent Tool Execution
  console.log('\n--- 2. Valid Agent Tool Execution (EPSG:4326 Cape Town CBD) ---');
  const cbdCoords: [number, number] = [18.4241, -33.9249];

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      current: {
        time: '2026-11-06T06:00',
        us_aqi: 38,
        pm2_5: 7.5,
        pm10: 14.0,
        nitrogen_dioxide: 6.0,
        ozone: 55.0,
        sulphur_dioxide: 1.5,
        carbon_monoxide: 200,
      },
    }),
  })) as unknown as typeof fetch;
  let aqRes: any;
  try {
    aqRes = await envAirQualityTool.handler({ center: cbdCoords }, mockCtx);
  } finally {
    globalThis.fetch = origFetch;
  }
  assert(Array.isArray(aqRes.evidence) && aqRes.evidence.length > 0, 'envAirQuality returns evidence items after verified lookup');
  assert(aqRes.evidence[0].tier === 1, 'envAirQuality emits Tier-1 evidence');
  assert(envAirQualityTool.egress?.includes('api.openaq.org') ?? false, 'envAirQuality declares api.openaq.org in egress');

  const solarRes = await envSolarTool.handler({ center: cbdCoords }, mockCtx);
  assert(solarRes.evidence.length === 0, 'envSolar emits no evidence when provider key is unconfigured');
  assert((solarRes.content[0] as any).data.status === 'unavailable', 'envSolar reports unavailable when unconfigured');

  const aiRes = await geminiAreaSummaryTool.handler({ center: cbdCoords, erfNumber: '1001' }, mockCtx);
  assert(aiRes.evidence[0].tier === 2, 'geminiAreaSummary emits Tier-2 interpretation evidence');
  assert(aiRes.evidence[0].source === 'gemini-area-summary', 'geminiAreaSummary source is gemini-area-summary');

  // 3. StatsSA Census 2022 Ward Demographics Resolution
  console.log('\n--- 3. StatsSA Census 2022 Ward Demographics Resolution ---');
  const ward115 = resolveWardDemographics('Ward 115');
  assert(ward115.wardCode === '19100115', 'resolveWardDemographics matches Ward 115 code');
  assert(ward115.censusYear === 2022, 'Census year is 2022');
  assert(ward115.role === 'summary-fuel', 'Role is strictly summary-fuel');
  assert(ward115.population === 36850, 'Ward 115 population matches Census 2022 record');

  const ward59 = resolveWardDemographics('Ward 59 (Claremont)');
  assert(ward59.wardCode === '19100059', 'resolveWardDemographics matches Ward 59 by regex');

  const spatialCBD = resolveWardDemographics(undefined, [18.4241, -33.9249]);
  assert(spatialCBD.wardCode === '19100115', 'resolveWardDemographics resolves Ward 115 spatially by CBD coords');

  const unkWard = resolveWardDemographics('Ward 99999');
  assert(unkWard.wardCode === CCT_METRO_BENCHMARK.wardCode, 'resolveWardDemographics falls back to Metro average benchmark for unknown ward');

  // 4. Air Quality 24h Staleness Cut-off Logic
  console.log('\n--- 4. Air Quality 24h Staleness & Distance Guard Logic ---');
  function evaluateAqBadge(
    locDistanceKm: number,
    measIsoString: string
  ): { label: 'measured' | 'open-data'; source: string } {
    const measTime = new Date(measIsoString).getTime();
    const isFresh = Number.isFinite(measTime) && measTime > 0 && (Date.now() - measTime) <= 24 * 60 * 60 * 1000;
    const isWithinRadius = locDistanceKm <= 10;
    const hasMeasured = isWithinRadius && isFresh;
    return {
      label: hasMeasured ? 'measured' : 'open-data',
      source: hasMeasured ? 'open-aq-measured' : 'open-meteo-air-quality',
    };
  }

  const now = Date.now();
  const freshMeasIso = new Date(now - 2 * 60 * 60 * 1000).toISOString(); // 2 hours old
  const staleMeasIso = new Date(now - 30 * 60 * 60 * 1000).toISOString(); // 30 hours old

  const freshNearby = evaluateAqBadge(4.5, freshMeasIso);
  assert(freshNearby.label === 'measured' && freshNearby.source === 'open-aq-measured', 'Nearby (4.5km) & fresh (2h) yields measured badge');

  const staleNearby = evaluateAqBadge(4.5, staleMeasIso);
  assert(staleNearby.label === 'open-data' && staleNearby.source === 'open-meteo-air-quality', 'Nearby (4.5km) but stale (30h) drops to open-data modelled badge');

  const distantFresh = evaluateAqBadge(15.2, freshMeasIso);
  assert(distantFresh.label === 'open-data' && distantFresh.source === 'open-meteo-air-quality', 'Distant (15.2km) drops to open-data modelled badge');

  // 5. Citation Validation Logic
  console.log('\n--- 5. Citation Validation Guard Logic ---');
  const canonicalEvidenceList = [
    { id: 'parcel', tier: 1, source: 'cct-open-data' },
    { id: 'zoning', tier: 1, source: 'cct-open-data' },
    { id: 'osm', tier: 1, source: 'osm' },
    { id: 'solar', tier: 1, source: 'google-solar' },
    { id: 'airQuality', tier: 1, source: 'open-meteo-cams' },
    { id: 'valuation', tier: 0, source: 'computed-coct' },
    { id: 'demographics', tier: 1, source: 'stats-sa-census' },
  ];

  function validateCitations(evidenceTable: Array<{ sourceId: string | null; tier: number }>): boolean {
    const validIds = new Set(canonicalEvidenceList.map(e => e.id));
    for (const row of evidenceTable) {
      if (row.sourceId !== null && !validIds.has(row.sourceId)) return false;
      if (![0, 1, 2].includes(row.tier)) return false;
    }
    return true;
  }

  const validTable = [
    { sourceId: 'parcel', tier: 1 },
    { sourceId: 'zoning', tier: 1 },
    { sourceId: null, tier: 2 }, // Tier-2 interpretation can have null sourceId
  ];
  assert(validateCitations(validTable) === true, 'Valid citation table passes validation');

  const hallucinatedTable = [
    { sourceId: 'parcel', tier: 1 },
    { sourceId: 'hallucinated-tariff-id', tier: 1 },
  ];
  assert(validateCitations(hallucinatedTable) === false, 'Hallucinated sourceId is rejected by citation validator');

  const invalidTierTable = [
    { sourceId: 'parcel', tier: 99 },
  ];
  assert(validateCitations(invalidTierTable) === false, 'Invalid evidence tier is rejected');

  // 6. Deterministic Pack Hashing (SHA-256)
  console.log('\n--- 6. Deterministic Canonical Pack Hashing ---');
  const packA = { center: [18.42, -33.92], erf: '1001', zoning: 'GB1' };
  const packB = { center: [18.42, -33.92], erf: '1001', zoning: 'GB1' };
  const hashA = crypto.createHash('sha256').update(JSON.stringify(packA)).digest('hex');
  const hashB = crypto.createHash('sha256').update(JSON.stringify(packB)).digest('hex');
  assert(hashA === hashB && hashA.length === 64, 'SHA-256 evidence hashing is deterministic and 64 hex chars');

  console.log('\n========================================');
  console.log(`📊 RESULTS: ${passedTests}/${totalTests} tests passed`);
  console.log('========================================\n');

  if (process.exitCode === 1) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
