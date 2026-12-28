/**
 * ============================================================
 * FILE: scripts/test-planning-heritage.ts
 * PURPOSE:
 *   Comprehensive unit and integration test suite validating City of Cape
 *   Town Heritage Protection Overlay Zones (HPOZ) spatial engine queries
 *   and statutory Development Management Scheme (DMS 2015) development
 *   rights calculations (secondary dwelling feasibility, coverage, bulk,
 *   setbacks, and parking standards).
 *
 * RESPONSIBILITIES:
 *   - Section 1: HPOZ Spatial Engine (HeritageService)
 *     - Validate point-in-polygon resolution for Bo-Kaap (Grade 1 / National)
 *     - Validate point-in-polygon resolution for Wynberg Village (Grade 3A / Local)
 *     - Validate point-in-polygon resolution for Retreat Station (Grade 3A / Local)
 *     - Validate 50m visual advisory buffer queries for adjacent coordinates
 *     - Validate clear standing for distant coordinates (Durbanville)
 *     - Validate Null Island [0,0] and coordinate guardrails without throwing
 *     - Validate GeoJSON feature collection integrity
 *   - Section 2: DMS 2015 Development Rights Service (DevelopmentRightsService)
 *     - Validate SR1 secondary dwelling rights, 120m² cap, 50% coverage on 750m² erf
 *     - Validate SR1 coverage and setbacks on 300m² erf (65% coverage, street 2m, common 0m)
 *     - Validate PT2 zero-bay parking concession on residential erven
 *     - Validate PT1 parking standard (1 bay main, 1 bay secondary)
 *     - Validate statutory coverage tiers (<200m², 200-350m², 350-500m², 500-1000m², >1000m²)
 *     - Validate secondary dwelling footprint proportional cap (50% of existing GFA)
 *     - Validate GB5 commercial bulk math (4.0 floor factor -> 4000m² on 1000m² erf)
 *     - Validate MU2 mixed-use bulk math (4.0 floor factor -> 2000m² on 500m² erf)
 *     - Validate GB1 and GB7 commercial limits
 *     - Validate GR2, GR4, GR5 general residential bulk and coverage
 *     - Validate zoning string normalization (descriptive names, lowercase, whitespace)
 *     - Validate safe degradation on 0, negative, and NaN erf areas without throwing
 *   - Section 3: Statutory Setback & Buildable Footprint Generator (ZoningEnvelopeMassingService)
 *     - Validate 750m² parcel buildable polygon generation, area metrics, and setbacks
 *     - Validate small constrained 80m² parcel graceful collapse without throwing
 *     - Validate Null Island [0,0] and null/undefined geometry degradation
 *     - Validate buildable_envelope map layer registration in MapLayerRegistry
 *   - Section 4: Planning Tab & Dossier Model Integration (buildPlanningSection)
 *     - Validate Bo-Kaap residential heritage status (Grade 1/National) and SR1 rights
 *     - Validate Retreat residential heritage status (Grade 3A/Local) and SHAPE_Area extraction
 *     - Validate Central CBD commercial bulk rights (GB5 FAR 4.0, 4000m² GFA)
 *     - Validate clear distant coordinates (Durbanville)
 *     - Validate Null Island [0,0], out-of-range, and NaN coordinate degradation
 *
 * ARCHITECTURE ROLE:
 *   Autonomous unit test runner for the Planning Scheme & Heritage Spatial
 *   Register Package (Task 2 & 4 quality gate).
 *   Executed via:
 *     npx tsx scripts/test-planning-heritage.ts
 *
 * KEY ELEMENTS:
 *   - assert(condition, message, detail?)
 *   - Section 1: HPOZ Spatial Engine tests
 *   - Section 2: DMS 2015 Development Rights tests
 *   - Section 3: Statutory Setback & Buildable Footprint Generator tests
 *   - Section 4: Planning Tab & Dossier Model Integration tests
 *
 * DEPENDENCIES:
 *   - ../src/services/planning/HeritageService.ts
 *   - ../src/services/planning/DevelopmentRightsService.ts
 *   - ../src/services/ZoningEnvelopeMassingService.ts
 *   - ../src/registry/mapLayerRegistry.ts
 *   - ../src/services/dossierModel.ts
 *
 * DATA FLOW:
 *   Input:
 *     Authoritative geographic coordinates and statutory parcel parameters
 *   Output:
 *     Console assertions and process exit code (0 on success, 1 on failure)
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Created for Planning Scheme & Heritage Spatial Register Package (Task 2).
 *   - 2026-09-14: Added Section 3 Statutory Setback & Buildable Footprint Generator (Task 3).
 *   - 2026-09-14: Added Section 4 Planning Tab & Dossier Model Integration (Task 4).
 *
 * AI AGENT NOTES:
 *   - All spatial coordinates follow EPSG:4326 [longitude, latitude] convention.
 * ============================================================
 */

import { HeritageService, handleHeritageRequest } from '../src/services/planning/HeritageService.ts';
import { DevelopmentRightsService } from '../src/services/planning/DevelopmentRightsService.ts';
import { ZoningEnvelopeMassingService } from '../src/services/ZoningEnvelopeMassingService.ts';
import { PlanningScreeningService } from '../src/services/planning/PlanningScreeningService.ts';
import { getLayer } from '../src/registry/mapLayerRegistry.ts';
import { buildPlanningSection } from '../src/services/dossierModel.ts';

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string, detail?: string): void {
  if (condition) {
    console.log(`  ✓ [PASS] ${message}`);
    passed++;
  } else {
    console.error(`  ✗ [FAIL] ${message}${detail ? ` — ${detail}` : ''}`);
    failed++;
  }
}

console.log('====================================================');
console.log('🏛️  RUNNING PLANNING SCHEME & HERITAGE TEST SUITE');
console.log('====================================================\n');

// ============================================================================
// SECTION 1: HPOZ SPATIAL ENGINE (HeritageService)
// ============================================================================
console.log('--- SECTION 1: HPOZ Spatial Engine & Buffer Assertions ---');

// 1.1 Bo-Kaap Historic Precinct (Grade 1 / National Heritage Site, static seed -> INDICATIVE_ONLY)
const bokaapCoord: [number, number] = [18.4135, -33.9210];
const bokaapRes = HeritageService.checkHeritageStatus(bokaapCoord);
assert(bokaapRes.status === 'inside', 'Bo-Kaap coordinate resolves to inside static HPOZ seed');
assert(bokaapRes.verdict === 'INDICATIVE_ONLY', 'Bo-Kaap static seed resolves to canonical verdict INDICATIVE_ONLY');
assert(bokaapRes.grade === 'Grade 1', 'Bo-Kaap carries Grade 1 heritage grading');
assert(bokaapRes.protectionTier === 'National', 'Bo-Kaap carries National protection tier');
assert(bokaapRes.permitRequired === false, 'Bo-Kaap static seed does not assert mandatory permit determination');
assert(bokaapRes.advisoryReview === true, 'Bo-Kaap inside triggers advisory review');
assert(bokaapRes.distanceMeters === 0, 'Bo-Kaap inside distance to boundary is 0m');
assert(bokaapRes.zoneId === 'hpoz-cct-bokaap', 'Bo-Kaap zoneId matches hpoz-cct-bokaap');
assert(
  bokaapRes.proclamationGazette === 'Government Gazette No. 42479 (Notice 685, 24 May 2019)',
  'Bo-Kaap references Government Gazette No. 42479 (Notice 685, 24 May 2019)'
);

// 1.2 Wynberg Historic Village & Chelsea Core (Grade 3A / Local, static seed -> INDICATIVE_ONLY)
const wynbergCoord: [number, number] = [18.4640, -34.0010];
const wynbergRes = HeritageService.checkHeritageStatus(wynbergCoord);
assert(wynbergRes.status === 'inside', 'Wynberg Village coordinate resolves to inside static HPOZ seed');
assert(wynbergRes.verdict === 'INDICATIVE_ONLY', 'Wynberg Village static seed resolves to canonical verdict INDICATIVE_ONLY');
assert(wynbergRes.grade === 'Grade 3A', 'Wynberg Village carries Grade 3A grading');
assert(wynbergRes.protectionTier === 'Local', 'Wynberg Village carries Local protection tier');
assert(wynbergRes.permitRequired === false, 'Wynberg Village static seed does not assert mandatory permit determination');
assert(wynbergRes.zoneId === 'hpoz-cct-wynberg-village', 'Wynberg zoneId matches hpoz-cct-wynberg-village');

// 1.3 Retreat Historical Station Precinct (Grade 3A / Local, static seed -> INDICATIVE_ONLY)
const retreatCoord: [number, number] = [18.4720, -34.0540];
const retreatRes = HeritageService.checkHeritageStatus(retreatCoord);
assert(retreatRes.status === 'inside', 'Retreat Station coordinate resolves to inside static HPOZ seed');
assert(retreatRes.verdict === 'INDICATIVE_ONLY', 'Retreat Station static seed resolves to canonical verdict INDICATIVE_ONLY');
assert(retreatRes.grade === 'Grade 3A', 'Retreat Station carries Grade 3A grading');
assert(retreatRes.protectionTier === 'Local', 'Retreat Station carries Local protection tier');
assert(retreatRes.permitRequired === false, 'Retreat Station static seed does not assert mandatory permit determination');
assert(retreatRes.zoneId === 'hpoz-cct-retreat-station', 'Retreat Station zoneId matches hpoz-cct-retreat-station');

// 1.4 Proximity Indicator: ~18-20m east of Bo-Kaap border (static seed -> INDICATIVE_ONLY, no statutory buffer claim)
const bufferCoord: [number, number] = [18.4172, -33.9210];
const bufferRes = HeritageService.checkHeritageStatus(bufferCoord);
assert(bufferRes.status === 'buffer_50m', 'Coordinate 18m from Bo-Kaap resolves to buffer_50m');
assert(bufferRes.verdict === 'INDICATIVE_ONLY', 'Coordinate 18m from Bo-Kaap static seed resolves to INDICATIVE_ONLY');
assert(!bufferRes.provenanceNote.toLowerCase().includes('50m statutory buffer'), 'Proximity note must never claim a 50m statutory buffer');
assert(bufferRes.advisoryReview === true, 'Within 50m proximity triggers advisory review');
assert(bufferRes.permitRequired === false, 'Within 50m proximity does NOT require Section 34 permit');
assert(bufferRes.distanceMeters > 0 && bufferRes.distanceMeters <= 50, `Distance is within 50m (got ${bufferRes.distanceMeters}m)`);
assert(bufferRes.zoneId === 'hpoz-cct-bokaap', 'Nearest zone identified as Bo-Kaap');

// 1.5 Distant Coordinate (Durbanville, static seed -> UNKNOWN_COVERAGE, never clear)
const durbanvilleCoord: [number, number] = [18.6480, -33.8340];
const durbanvilleRes = HeritageService.checkHeritageStatus(durbanvilleCoord);
assert(durbanvilleRes.status === 'unknown', 'Durbanville coordinate on static seed fails closed to unknown (never clear)');
assert(durbanvilleRes.verdict === 'UNKNOWN_COVERAGE', 'Durbanville coordinate on static seed resolves to UNKNOWN_COVERAGE');
assert(durbanvilleRes.permitRequired === false, 'Unknown coverage coordinate requires no permit');
assert(durbanvilleRes.advisoryReview === false, 'Unknown coverage coordinate requires no advisory review');
assert(durbanvilleRes.distanceMeters > 10000, `Distant coordinate distance is >10km (got ${durbanvilleRes.distanceMeters}m)`);
assert(durbanvilleRes.provenanceNote.includes('Outside mapped HPOZ does not mean heritage-clear'), 'Outside HPOZ note warns about Section 34');

// 1.6 Null Island [0,0] & Invalid Coordinate Guardrails
const nullIslandRes = HeritageService.checkHeritageStatus([0, 0]);
assert(nullIslandRes.status === 'unknown', 'Null Island [0, 0] evaluates to unknown without throwing');
assert(nullIslandRes.verdict === 'UNKNOWN_COVERAGE', 'Null Island [0, 0] evaluates to canonical verdict UNKNOWN_COVERAGE');
assert(nullIslandRes.permitRequired === false, 'Null Island requires no permit');
assert(nullIslandRes.distanceMeters === -1, 'Null Island returns -1 distance');

const nullInputRes = HeritageService.checkHeritageStatus(null);
assert(nullInputRes.status === 'unknown', 'Null input evaluates to unknown without throwing');
assert(nullInputRes.verdict === 'UNKNOWN_COVERAGE', 'Null input evaluates to canonical verdict UNKNOWN_COVERAGE');

const objCoordRes = HeritageService.checkHeritageStatus({ lng: 18.4135, lat: -33.9210 });
assert(objCoordRes.status === 'inside', 'Object coordinates {lng, lat} evaluate correctly');
assert(objCoordRes.verdict === 'INDICATIVE_ONLY', 'Object coordinates on static seed resolve to canonical verdict INDICATIVE_ONLY');

// 1.7 Boundary GeoJSON Integrity
const hpozGeoJson = HeritageService.getHeritageBoundariesGeoJson();
assert(hpozGeoJson.type === 'FeatureCollection', 'Exports valid GeoJSON FeatureCollection');
assert(hpozGeoJson.features.length >= 5, `Contains at least 5 promulgated HPOZ features (got ${hpozGeoJson.features.length})`);
assert(HeritageService.getAllHeritageZones().length === hpozGeoJson.features.length, 'getAllHeritageZones matches feature count');

// 1.8 Section 34 NHRA Structure Age & Construction Year Evaluation (source: 'user-entered')
console.log('--- Sub-suite 1.8: Section 34 NHRA Structure Age Evaluation ---');
// Case A: User-entered construction year >= 60 years ago (e.g. 1952)
const ageOldRes = HeritageService.checkHeritageStatus(durbanvilleCoord, { yearBuilt: 1952 });
assert(ageOldRes.section34.yearBuilt === 1952, 'Section 34 records yearBuilt 1952');
assert(ageOldRes.section34.isStructureAge60Plus === true, 'Structure built 1952 evaluates to isStructureAge60Plus: true');
assert(ageOldRes.section34.source === 'user-entered', 'Structure age source is explicitly user-entered');
assert(ageOldRes.section34.section34Triggered === true, 'Section 34 demolition permit is triggered');
assert(ageOldRes.section34.advisoryNotice.includes('Heritage Western Cape (HWC)'), 'Section 34 notice references HWC permit requirement');
assert(ageOldRes.isStructureAge60Plus === true, 'Top-level convenience property isStructureAge60Plus is true');

// Case B: User-entered construction year < 60 years ago (e.g. 1995)
const ageYoungRes = HeritageService.checkHeritageStatus(durbanvilleCoord, { yearBuilt: 1995 });
assert(ageYoungRes.section34.yearBuilt === 1995, 'Section 34 records yearBuilt 1995');
assert(ageYoungRes.section34.isStructureAge60Plus === false, 'Structure built 1995 evaluates to isStructureAge60Plus: false');
assert(ageYoungRes.section34.source === 'user-entered', 'Structure age source is user-entered');
assert(ageYoungRes.section34.section34Triggered === false, 'Section 34 demolition permit not triggered');

// Case C: Explicit structureAgeYears input (e.g. 75 years)
const ageYearsRes = HeritageService.checkHeritageStatus(durbanvilleCoord, { structureAgeYears: 75 });
assert(ageYearsRes.section34.ageYears === 75, 'Section 34 records ageYears 75');
assert(ageYearsRes.section34.isStructureAge60Plus === true, 'Age 75 evaluates to isStructureAge60Plus: true');
assert(ageYearsRes.section34.source === 'user-entered', 'Structure age source is user-entered');
assert(ageYearsRes.section34.section34Triggered === true, 'Section 34 permit triggered for 75 year structure');

// Case D: Unverified structure age (omitted construction year)
const unverifiedAgeRes = HeritageService.checkHeritageStatus(durbanvilleCoord);
assert(unverifiedAgeRes.section34.yearBuilt === null, 'Omitted yearBuilt evaluates to null');
assert(unverifiedAgeRes.section34.ageYears === null, 'Omitted ageYears evaluates to null');
assert(unverifiedAgeRes.section34.isStructureAge60Plus === null, 'Unverified structure age evaluates to null');
assert(unverifiedAgeRes.section34.source === 'unverified', 'Omitted construction year has source: unverified');
assert(unverifiedAgeRes.section34.section34Triggered === false, 'Unverified age does not trigger false-positive permit');
assert(
  unverifiedAgeRes.section34.advisoryNotice.includes('Cadastral registration date must not be substituted'),
  'Unverified age notice instructs that cadastre date must not be substituted for construction year'
);

// Case E: Invalid or uninitialized yearBuilt (0, negative, or future) evaluates to unverified
const zeroYearRes = HeritageService.checkHeritageStatus(durbanvilleCoord, { yearBuilt: 0 });
assert(zeroYearRes.section34.yearBuilt === null, 'Year built 0 is treated as unverified null, never 0 AD');
assert(zeroYearRes.section34.ageYears === null, 'Year built 0 evaluates to ageYears null');
assert(zeroYearRes.section34.section34Triggered === false, 'Year built 0 does not trigger false positive 2000-year structure');

const negYearRes = HeritageService.checkHeritageStatus(durbanvilleCoord, { yearBuilt: -100 });
assert(negYearRes.section34.yearBuilt === null, 'Negative year built evaluates to unverified null');

// Case F: Exact 60-year statutory threshold boundary
const curYear = new Date().getFullYear();
const exact60Res = HeritageService.checkHeritageStatus(durbanvilleCoord, { yearBuilt: curYear - 60 });
assert(exact60Res.section34.ageYears === 60, `Year ${curYear - 60} is exactly 60 years old`);
assert(exact60Res.section34.isStructureAge60Plus === true, 'Structure exactly 60 years triggers isStructureAge60Plus: true');
assert(exact60Res.section34.section34Triggered === true, 'Structure exactly 60 years triggers section34Triggered: true');

const exact59Res = HeritageService.checkHeritageStatus(durbanvilleCoord, { yearBuilt: curYear - 59 });
assert(exact59Res.section34.ageYears === 59, `Year ${curYear - 59} is exactly 59 years old`);
assert(exact59Res.section34.isStructureAge60Plus === false, 'Structure 59 years evaluates to isStructureAge60Plus: false');
assert(exact59Res.section34.section34Triggered === false, 'Structure 59 years does not trigger section34Triggered');

// Case G: Plan Legal Wording Gate — outputs must remain review prompts, never determinations
assert(
  !ageOldRes.section34.advisoryNotice.includes('requires a formal demolition or alteration permit'),
  'Section 34 notice adheres to legal wording gate: no definitive permit determination language'
);
assert(
  ageOldRes.section34.advisoryNotice.includes('Review Prompt') ||
    ageOldRes.section34.advisoryNotice.includes('flags potential permit requirement'),
  'Section 34 notice identifies as a statutory review prompt'
);

// 1.9 HTTP API Route Handler Contract (handleHeritageRequest)
console.log('--- Sub-suite 1.9: HTTP Route Handler Contract (handleHeritageRequest) ---');
const testParcelsStore = [
  { id: 'erf-bokaap-1', erfNumber: '1029', center: { lng: 18.4135, lat: -33.9210 } },
  { id: 'erf-durbanville-1', erfNumber: '5001', center: { lng: 18.6480, lat: -33.8340 } },
];
let testRouteStatus = 200;
let testRoutePayload: any = null;
const mockRouteRes = {
  status: (code: number) => {
    testRouteStatus = code;
    return mockRouteRes;
  },
  json: (data: any) => {
    testRoutePayload = data;
    return mockRouteRes;
  },
};

// Case 1.9.A: Missing token with auth verifier -> 401 UNAUTHENTICATED
await handleHeritageRequest(
  { params: { parcelId: 'erf-bokaap-1' }, headers: {} },
  mockRouteRes,
  {
    verifyToken: async () => { throw new Error('Unauthenticated'); },
  }
);
assert(testRouteStatus === 401, 'Unauthenticated request returns HTTP 401');
assert(testRoutePayload?.code === 'UNAUTHENTICATED', 'Error code is UNAUTHENTICATED');

// Case 1.9.B: Invalid parcel ID format -> 400 INVALID_ID
await handleHeritageRequest(
  { params: { parcelId: 'INVALID!@#$' }, headers: { authorization: 'Bearer test-token' } },
  mockRouteRes,
  {
    verifyToken: async () => ({ uid: 'user_1' }),
  }
);
assert(testRouteStatus === 400, 'Invalid parcelId format returns HTTP 400');
assert(testRoutePayload?.code === 'INVALID_ID', 'Error code is INVALID_ID');

// Case 1.9.C: Authenticated request with parcel lookup -> 200 OK + INSIDE_MAPPED_HPOZ
await handleHeritageRequest(
  {
    params: { parcelId: 'erf-bokaap-1' },
    headers: { authorization: 'Bearer test-token' },
    query: { yearBuilt: '1948' },
  },
  mockRouteRes,
  {
    verifyToken: async () => ({ uid: 'user_1' }),
    parcelsStore: testParcelsStore,
  }
);
assert(testRouteStatus === 200, 'Authenticated request with parcel lookup returns HTTP 200');
assert(testRoutePayload?.success === true, 'Response indicates success: true');
assert(testRoutePayload?.data?.verdict === 'INDICATIVE_ONLY', 'Resolved parcel on gated static fallback returns INDICATIVE_ONLY');
assert(testRoutePayload?.data?.section34?.source === 'user-entered', 'Section 34 source is user-entered');
assert(testRoutePayload?.data?.section34?.section34Triggered === true, 'Section 34 triggered for year 1948');

// Case 1.9.D: Authenticated request with explicit coordinates and young structure -> 200 OK + UNKNOWN_COVERAGE (gated static fallback)
await handleHeritageRequest(
  {
    query: { lng: '18.6480', lat: '-33.8340', yearBuilt: '2010' },
    headers: { authorization: 'Bearer test-token' },
  },
  mockRouteRes,
  {
    verifyToken: async () => ({ uid: 'user_1' }),
  }
);
assert(testRouteStatus === 200, 'Explicit coordinates return HTTP 200');
assert(testRoutePayload?.data?.verdict === 'UNKNOWN_COVERAGE', 'Durbanville coords on gated static fallback return UNKNOWN_COVERAGE');
assert(testRoutePayload?.data?.status !== 'clear', 'Durbanville coords on gated static fallback never return status clear');
assert(testRoutePayload?.data?.section34?.isStructureAge60Plus === false, 'Structure built 2010 evaluates to isStructureAge60Plus: false');

// Case 1.9.E: Request with missing token and NO verifyToken (fail-closed) -> 401 UNAUTHENTICATED
await handleHeritageRequest(
  { query: { lng: '18.6480', lat: '-33.8340' }, headers: {} },
  mockRouteRes
);
assert(testRouteStatus === 401, 'Request without token or verifier fails closed with HTTP 401');
assert(testRoutePayload?.code === 'UNAUTHENTICATED', 'Fail-closed returns code UNAUTHENTICATED');

// Case 1.9.F: Request with fake bearer token and NO verifyToken (fail-closed) -> 401 UNAUTHENTICATED
await handleHeritageRequest(
  {
    query: { lng: '18.6480', lat: '-33.8340' },
    headers: { authorization: 'Bearer malicious-unverified-token' },
  },
  mockRouteRes
);
assert(testRouteStatus === 401, 'Request with unverified bearer token fails closed with HTTP 401');
assert(testRoutePayload?.code === 'UNAUTHENTICATED', 'Unverified token returns code UNAUTHENTICATED');

// Case 1.9.G: Request with pre-authenticated middleware identity -> 200 OK
await handleHeritageRequest(
  {
    query: { lng: '18.6480', lat: '-33.8340' },
    headers: { authorization: 'Bearer valid-session' },
    auth: { decodedToken: { uid: 'verified_middleware_user' } },
  },
  mockRouteRes
);
assert(testRouteStatus === 200, 'Pre-authenticated middleware user returns HTTP 200');
assert(testRoutePayload?.success === true, 'Middleware auth yields success: true');

// Case 1.9.H: Valid parcelId not found in cadastre store -> 404 PARCEL_NOT_FOUND
await handleHeritageRequest(
  {
    params: { parcelId: 'wcgp-unknown-parcel-99999' },
    headers: { authorization: 'Bearer valid-session' },
    auth: { decodedToken: { uid: 'verified_middleware_user' } },
  },
  mockRouteRes,
  { parcelsStore: testParcelsStore }
);
assert(testRouteStatus === 404, 'Unknown parcelId returns HTTP 404');
assert(testRoutePayload?.code === 'PARCEL_NOT_FOUND', 'Returns PARCEL_NOT_FOUND code');

// 1.10 PlanningScreeningService Consolidation & MapLayer Reachability
console.log('--- Sub-suite 1.10: PlanningScreeningService Consolidation & MapLayer Reachability ---');
// Case 1.10.A: PlanningScreeningService delegates to HeritageService for Bo-Kaap parcel
const boKaapScreening = PlanningScreeningService.evaluateProposal(
  {
    id: 'wcgp-bokaap',
    erfNumber: '1029',
    center: { lng: 18.4135, lat: -33.9210 },
    zoning: 'SR1',
    areaSqm: 500,
  } as any,
  {
    proposedLandUse: 'Residential Multi-Unit',
    estimatedFloorAreaM2: 250,
    estimatedUnits: 2,
  }
);
const boKaapHeritageRule = boKaapScreening.ruleEvaluations.find((r) => r.ruleId === 'NHRA-HERITAGE-04');
assert(boKaapHeritageRule?.status === 'review_required', 'Bo-Kaap parcel flags review_required on NHRA-HERITAGE-04');
assert(
  boKaapHeritageRule?.proposedValue?.includes('Bo-Kaap') === true,
  'Bo-Kaap parcel names Bo-Kaap overlay in rule evaluation'
);

// Case 1.10.B: PlanningScreeningService for distant parcel fails closed on static seed (never emits clear or 50m statutory buffer)
const clearScreening = PlanningScreeningService.evaluateProposal(
  {
    id: 'wcgp-durbanville',
    erfNumber: '5001',
    center: { lng: 18.6480, lat: -33.8340 },
    zoning: 'SR1',
    areaSqm: 800,
  } as any,
  {
    proposedLandUse: 'Residential Multi-Unit',
    estimatedFloorAreaM2: 300,
    estimatedUnits: 2,
  }
);
const clearHeritageRule = clearScreening.ruleEvaluations.find((r) => r.ruleId === 'NHRA-HERITAGE-04');
assert(clearHeritageRule?.status === 'insufficient_data', 'Durbanville parcel fails closed to insufficient_data on static fallback');
assert(
  clearHeritageRule?.message.includes('Outside mapped HPOZ does not mean heritage-clear'),
  'Durbanville parcel message explicitly preserves Section 34 non-clear notice'
);

// Case 1.10.B2: PlanningScreeningService proximity to Bo-Kaap never claims "50m statutory HPOZ buffer"
const proximityScreening = PlanningScreeningService.evaluateProposal(
  {
    id: 'wcgp-bokaap-adj',
    erfNumber: '1030',
    center: { lng: 18.4172, lat: -33.9210 },
    zoning: 'SR1',
    areaSqm: 500,
  } as any,
  {
    proposedLandUse: 'Residential Multi-Unit',
    estimatedFloorAreaM2: 250,
    estimatedUnits: 2,
  }
);
const proximityHeritageRule = proximityScreening.ruleEvaluations.find((r) => r.ruleId === 'NHRA-HERITAGE-04');
assert(proximityHeritageRule?.status === 'review_required', 'Adjacent parcel triggers review_required');
assert(
  !String(proximityHeritageRule?.thresholdValue ?? '').toLowerCase().includes('statutory hpoz buffer') &&
    !String(proximityHeritageRule?.message ?? '').toLowerCase().includes('50m statutory buffer'),
  'PlanningScreeningService never emits 50m statutory buffer claim'
);

// Case 1.10.C: MapLayer canonical ID reachability (Defect C.1)
const canonicalHeritageLayer = getLayer('heritage_protection');
assert(canonicalHeritageLayer !== undefined, 'Canonical layer heritage_protection resolves in MapLayerRegistry');
assert(canonicalHeritageLayer?.id === 'heritage_protection', 'Resolved layer has canonical id heritage_protection');
const aliasHeritageLayer = getLayer('heritage_protection_overlay');
assert(aliasHeritageLayer?.id === 'heritage_protection', 'Alias heritage_protection_overlay resolves to canonical layer');

// ============================================================================
// SECTION 2: DMS 2015 DEVELOPMENT RIGHTS SERVICE (DevelopmentRightsService)
// ============================================================================
console.log('\n--- SECTION 2: DMS 2015 Development Rights Service ---');

// 2.1 SR1 with 750m² Erf (Standard Parking Zone)
const sr1Standard = DevelopmentRightsService.evaluateDevelopmentRights({
  zoningCode: 'SR1',
  erfAreaSqm: 750,
  parkingZone: 'Standard',
});

assert(sr1Standard.zoningCode === 'SR1', 'SR1 zoning code preserved');
assert(sr1Standard.zoningCategory === 'Residential', 'SR1 categorized as Residential');
assert(sr1Standard.erfAreaSqm === 750, 'Erf area recorded as 750m²');
assert(sr1Standard.coveragePct === 50, '750m² erf evaluates to 50% site coverage ceiling');
assert(sr1Standard.maxCoverageSqm === 375, '750m² erf evaluates to 375m² max coverage footprint');
assert(sr1Standard.maxGfaSqm === 750, '750m² erf evaluates to 750m² statutory GFA');
assert(sr1Standard.commercialBulk === null, 'SR1 has no commercial bulk rights');
assert(sr1Standard.secondaryDwelling !== null, 'SR1 provides secondary dwelling feasibility');
assert(sr1Standard.secondaryDwelling?.permitted === true, 'Secondary dwelling is permitted for SR1');
assert(sr1Standard.secondaryDwelling?.status === 'primary_right', 'Secondary dwelling is a primary right under MPBL §35');
assert(sr1Standard.secondaryDwelling?.maxFootprintSqm === 120, 'Second dwelling footprint capped at 120m²');
assert(sr1Standard.secondaryDwelling?.maxHeightWallPlateM === 6.0, 'Second dwelling max wall plate height is 6.0m');
assert(sr1Standard.secondaryDwelling?.maxHeightRoofM === 8.0, 'Second dwelling max roof height is 8.0m');
assert(sr1Standard.secondaryDwelling?.parkingBaysRequired === 1, 'Standard zone requires 1 additional parking bay');
assert(sr1Standard.parkingStandard.zone === 'Standard', 'Parking standard zone is Standard');
assert(sr1Standard.parkingStandard.mainDwellingBays === 1, 'Main dwelling requires 1 parking bay');
assert(sr1Standard.parkingStandard.secondaryDwellingBays === 1, 'Secondary dwelling requires 1 parking bay');
assert(sr1Standard.parkingStandard.totalBaysRequired === 2, 'Total parking required is 2 bays');
assert(sr1Standard.setbacks.streetSetbackM === 3.5, '750m² erf street setback is 3.5m');
assert(sr1Standard.setbacks.commonSetbackM === 1.5, '750m² erf common boundary setback is 1.5m');
assert(sr1Standard.secondaryDwelling?.conditions.length === 4, 'Secondary dwelling has 4 standard conditions');

// 2.2 SR1 with 300m² Erf (Small Erf Setbacks & Coverage)
const sr1Small = DevelopmentRightsService.evaluateDevelopmentRights({
  zoningCode: 'SR1',
  erfAreaSqm: 300,
});

assert(sr1Small.coveragePct === 65, '300m² erf evaluates to 65% coverage ceiling');
assert(sr1Small.maxCoverageSqm === 195, '300m² erf max coverage is 195m² (65% of 300m²)');
assert(sr1Small.setbacks.streetSetbackM === 2.0, '300m² erf street setback is 2.0m');
assert(sr1Small.setbacks.commonSetbackM === 0.0, '300m² erf common boundary setback is 0.0m');
assert(sr1Small.setbacks.rearSetbackM === 0.0, '300m² erf rear setback is 0.0m');
assert(sr1Small.secondaryDwelling?.permitted === true, 'Second dwelling permitted on 300m² erf');

// 2.3 SR1 in PT2 Parking Zone (Zero-Bay Concession)
const sr1Pt2 = DevelopmentRightsService.evaluateDevelopmentRights({
  zoningCode: 'SR1',
  erfAreaSqm: 650,
  parkingZone: 'PT2',
});

assert(sr1Pt2.parkingStandard.zone === 'PT2', 'Parking standard zone is PT2');
assert(sr1Pt2.secondaryDwelling?.parkingBaysRequired === 0, 'PT2 zone requires 0 secondary dwelling bays');
assert(sr1Pt2.parkingStandard.mainDwellingBays === 0, 'PT2 zone requires 0 main dwelling bays');
assert(sr1Pt2.parkingStandard.secondaryDwellingBays === 0, 'PT2 zone requires 0 secondary dwelling bays');
assert(sr1Pt2.parkingStandard.totalBaysRequired === 0, 'PT2 zone total parking required is 0 bays');

// 2.4 SR1 in PT1 Parking Zone
const sr1Pt1 = DevelopmentRightsService.evaluateDevelopmentRights({
  zoningCode: 'SR1',
  erfAreaSqm: 650,
  parkingZone: 'PT1',
});

assert(sr1Pt1.parkingStandard.zone === 'PT1', 'Parking standard zone is PT1');
assert(sr1Pt1.secondaryDwelling?.parkingBaysRequired === 1, 'PT1 zone requires 1 secondary dwelling bay');
assert(sr1Pt1.parkingStandard.totalBaysRequired === 2, 'PT1 total parking required is 2 bays');

// 2.5 Coverage and Setback Tiers Across Erf Extents
const sr1Tiny = DevelopmentRightsService.evaluateDevelopmentRights({ zoningCode: 'SR1', erfAreaSqm: 150 });
assert(sr1Tiny.coveragePct === 80, '<200m² erf gets 80% coverage');
assert(sr1Tiny.maxCoverageSqm === 120, '150m² erf gets 120m² coverage');
assert(sr1Tiny.setbacks.streetSetbackM === 1.0, '<200m² erf street setback is 1.0m');
assert(sr1Tiny.setbacks.commonSetbackM === 0.0, '<200m² erf common setback is 0.0m');

const sr1Mid = DevelopmentRightsService.evaluateDevelopmentRights({ zoningCode: 'SR1', erfAreaSqm: 450 });
assert(sr1Mid.coveragePct === 60, '350-500m² erf gets 60% coverage');
assert(sr1Mid.maxCoverageSqm === 270, '450m² erf gets 270m² coverage');
assert(sr1Mid.setbacks.streetSetbackM === 3.5, '450m² erf street setback is 3.5m');
assert(sr1Mid.setbacks.commonSetbackM === 1.5, '450m² erf common setback is 1.5m');

const sr1Large = DevelopmentRightsService.evaluateDevelopmentRights({ zoningCode: 'SR1', erfAreaSqm: 1200 });
assert(sr1Large.coveragePct === 40, '>1000m² erf gets 40% coverage');
assert(sr1Large.maxCoverageSqm === 480, '1200m² erf gets 480m² coverage');
assert(sr1Large.setbacks.streetSetbackM === 4.5, '>1000m² erf street setback is 4.5m');
assert(sr1Large.setbacks.commonSetbackM === 3.0, '>1000m² erf common setback is 3.0m');

// 2.6 Second Dwelling Existing GFA Cap (50% rule)
const sr1SmallHouse = DevelopmentRightsService.evaluateDevelopmentRights({
  zoningCode: 'SR1',
  erfAreaSqm: 600,
  existingGfaSqm: 100,
});
assert(
  sr1SmallHouse.secondaryDwelling?.maxFootprintSqm === 50,
  'Second dwelling capped at 50m² (50% of 100m² existing GFA)'
);

const sr1BigHouse = DevelopmentRightsService.evaluateDevelopmentRights({
  zoningCode: 'SR1',
  erfAreaSqm: 1000,
  existingGfaSqm: 350,
});
assert(
  sr1BigHouse.secondaryDwelling?.maxFootprintSqm === 120,
  'Second dwelling capped at statutory ceiling of 120m² (even when 50% is 175m²)'
);

// 2.7 General Business 5 (GB5) Commercial Bulk Rights
const gb5Result = DevelopmentRightsService.evaluateDevelopmentRights({
  zoningCode: 'GB5',
  erfAreaSqm: 1000,
});

assert(gb5Result.zoningCode === 'GB5', 'GB5 zoning code recognized');
assert(gb5Result.zoningCategory === 'Commercial', 'GB5 categorized as Commercial');
assert(gb5Result.commercialBulk !== null, 'GB5 returns commercialBulk rights');
assert(gb5Result.commercialBulk?.floorFactor === 4.0, 'GB5 floor factor is 4.0');
assert(gb5Result.commercialBulk?.maxPermissibleGfaSqm === 4000, 'GB5 on 1000m² erf permits 4000m² GFA');
assert(gb5Result.maxGfaSqm === 4000, 'GB5 maxGfaSqm is 4000m²');
assert(gb5Result.coveragePct === 100, 'GB5 coverage ceiling is 100%');
assert(gb5Result.maxCoverageSqm === 1000, 'GB5 on 1000m² erf permits 1000m² footprint');
assert(gb5Result.commercialBulk?.maxHeightM === 25.0, 'GB5 maximum height is 25.0m');
assert(gb5Result.secondaryDwelling === null, 'GB5 has no secondary dwelling rights');
assert(gb5Result.setbacks.streetSetbackM === 0.0, 'GB5 street setback is 0.0m (zero-line edge)');
assert(
  Boolean(gb5Result.commercialBulk?.primaryUses.includes('Business premises')),
  'GB5 includes Business premises as primary use'
);

// 2.8 Mixed-Use 2 (MU2) Commercial Bulk Rights
const mu2Result = DevelopmentRightsService.evaluateDevelopmentRights({
  zoningCode: 'MU2',
  erfAreaSqm: 500,
});

assert(mu2Result.zoningCode === 'MU2', 'MU2 zoning code recognized');
assert(mu2Result.zoningCategory === 'Mixed-Use', 'MU2 categorized as Mixed-Use');
assert(mu2Result.commercialBulk !== null, 'MU2 returns commercialBulk rights');
assert(mu2Result.commercialBulk?.floorFactor === 4.0, 'MU2 floor factor is 4.0');
assert(mu2Result.commercialBulk?.maxPermissibleGfaSqm === 2000, 'MU2 on 500m² erf permits 2000m² GFA');
assert(mu2Result.maxGfaSqm === 2000, 'MU2 maxGfaSqm is 2000m²');
assert(mu2Result.coveragePct === 100, 'MU2 coverage is 100%');
assert(mu2Result.maxCoverageSqm === 500, 'MU2 max coverage on 500m² erf is 500m²');
assert(mu2Result.secondaryDwelling === null, 'MU2 has no secondary dwelling rights');

// 2.9 Other Commercial Nodes (GB1 and GB7)
const gb1Result = DevelopmentRightsService.evaluateDevelopmentRights({ zoningCode: 'GB1', erfAreaSqm: 1000 });
assert(gb1Result.commercialBulk?.floorFactor === 1.5, 'GB1 floor factor is 1.5');
assert(gb1Result.maxGfaSqm === 1500, 'GB1 on 1000m² permits 1500m² GFA');
assert(gb1Result.commercialBulk?.maxHeightM === 15.0, 'GB1 height limit is 15.0m');

const gb7Result = DevelopmentRightsService.evaluateDevelopmentRights({ zoningCode: 'GB7', erfAreaSqm: 1000 });
assert(gb7Result.commercialBulk?.floorFactor === 12.0, 'GB7 floor factor is 12.0');
assert(gb7Result.maxGfaSqm === 12000, 'GB7 on 1000m² permits 12000m² GFA');
assert(gb7Result.commercialBulk?.maxHeightM === 60.0, 'GB7 height limit is 60.0m');

// 2.10 General Residential (GR2, GR4, GR5)
const gr2Result = DevelopmentRightsService.evaluateDevelopmentRights({ zoningCode: 'GR2', erfAreaSqm: 1000 });
assert(gr2Result.zoningCategory === 'Residential', 'GR2 categorized as Residential');
assert(gr2Result.maxGfaSqm === 1000, 'GR2 on 1000m² permits 1000m² GFA (floor factor 1.0)');
assert(gr2Result.coveragePct === 60, 'GR2 coverage is 60%');
assert(gr2Result.secondaryDwelling === null, 'GR2 secondaryDwelling is null');
assert(gr2Result.commercialBulk === null, 'GR2 commercialBulk is null');

const gr4Result = DevelopmentRightsService.evaluateDevelopmentRights({ zoningCode: 'GR4', erfAreaSqm: 1000 });
assert(gr4Result.maxGfaSqm === 1500, 'GR4 on 1000m² permits 1500m² GFA (floor factor 1.5)');
assert(gr4Result.coveragePct === 50, 'GR4 coverage is 50%');

const gr5Result = DevelopmentRightsService.evaluateDevelopmentRights({ zoningCode: 'GR5', erfAreaSqm: 1000 });
assert(gr5Result.maxGfaSqm === 2500, 'GR5 on 1000m² permits 2500m² GFA (floor factor 2.5)');
assert(gr5Result.coveragePct === 40, 'GR5 coverage is 40%');

// 2.11 Zoning Normalization & Fuzzy Resolution
assert(DevelopmentRightsService.normalizeZoningCode('Single Residential 1') === 'SR1', 'Normalizes Single Residential 1 to SR1');
assert(DevelopmentRightsService.normalizeZoningCode('Single Residential 2') === 'SR2', 'Normalizes Single Residential 2 to SR2');
assert(DevelopmentRightsService.normalizeZoningCode('General Business 5') === 'GB5', 'Normalizes General Business 5 to GB5');
assert(DevelopmentRightsService.normalizeZoningCode('Mixed Use 2') === 'MU2', 'Normalizes Mixed Use 2 to MU2');
assert(DevelopmentRightsService.normalizeZoningCode('Mixed-Use 3') === 'MU3', 'Normalizes Mixed-Use 3 to MU3');
assert(DevelopmentRightsService.normalizeZoningCode('  sr1  ') === 'SR1', 'Normalizes lowercase with whitespace to SR1');
assert(DevelopmentRightsService.normalizeZoningCode('') === 'SR1', 'Normalizes empty string to SR1 default');

const descriptiveResult = DevelopmentRightsService.evaluateDevelopmentRights({
  zoningCode: 'General Business 5',
  erfAreaSqm: 1000,
});
assert(descriptiveResult.zoningCode === 'GB5', 'evaluateDevelopmentRights resolves descriptive GB5 code');
assert(descriptiveResult.maxGfaSqm === 4000, 'Descriptive GB5 calculates 4000m² GFA');

// 2.12 Edge Cases: Safe Handling of 0, Negative, and NaN Areas
const zeroAreaResult = DevelopmentRightsService.evaluateDevelopmentRights({
  zoningCode: 'SR1',
  erfAreaSqm: 0,
});
assert(zeroAreaResult.erfAreaSqm === 0, 'Zero area records as 0m²');
assert(zeroAreaResult.maxCoverageSqm === 0, 'Zero area yields 0m² coverage');
assert(zeroAreaResult.maxGfaSqm === 0, 'Zero area yields 0m² GFA');
assert(zeroAreaResult.secondaryDwelling !== null, 'Zero area still returns structural feasibility without throwing');

const negativeAreaResult = DevelopmentRightsService.evaluateDevelopmentRights({
  zoningCode: 'SR1',
  erfAreaSqm: -500,
});
assert(negativeAreaResult.erfAreaSqm === 0, 'Negative area clamped to 0m²');
assert(negativeAreaResult.maxCoverageSqm === 0, 'Negative area yields 0m² coverage');
assert(negativeAreaResult.maxGfaSqm === 0, 'Negative area yields 0m² GFA');

const nanAreaResult = DevelopmentRightsService.evaluateDevelopmentRights({
  zoningCode: 'SR1',
  erfAreaSqm: NaN,
});
assert(nanAreaResult.erfAreaSqm === 0, 'NaN area clamped to 0m² without throwing');

const zeroCommercialResult = DevelopmentRightsService.evaluateDevelopmentRights({
  zoningCode: 'GB5',
  erfAreaSqm: 0,
});
assert(zeroCommercialResult.commercialBulk?.maxPermissibleGfaSqm === 0, 'Zero commercial area yields 0m² GFA');
assert(zeroCommercialResult.maxCoverageSqm === 0, 'Zero commercial area yields 0m² coverage');

// ============================================================================
// SECTION 3: STATUTORY SETBACK & BUILDABLE FOOTPRINT GENERATOR
// ============================================================================
console.log('\n--- SECTION 3: Statutory Setback & Buildable Footprint Generator ---');

// 3.1 Normal 750m² parcel polygon (SR1)
// ~25m (E-W) by 30m (N-S) rectangular erf in Cape Town
const lng = 18.4720;
const lat = -34.0540;
const dLat30 = 30 / 111000;
const dLng25 = 25 / (111000 * Math.cos((lat * Math.PI) / 180));
const normalParcel750: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [lng, lat],
      [lng + dLng25, lat],
      [lng + dLng25, lat + dLat30],
      [lng, lat + dLat30],
      [lng, lat],
    ],
  ],
};

const footprint750 = ZoningEnvelopeMassingService.calculateBuildableFootprint(
  normalParcel750,
  'SR1',
  750
);

assert(footprint750.buildablePolygon !== null, 'Normal 750m² parcel produces non-null buildable polygon');
assert(footprint750.buildablePolygon?.type === 'Polygon', 'Buildable envelope is a GeoJSON Polygon');
assert(
  footprint750.buildableAreaSqm > 0 && footprint750.buildableAreaSqm < 750,
  `Buildable area is strictly between 0 and 750m² (got ${footprint750.buildableAreaSqm}m²)`
);
assert(
  footprint750.sterilizedAreaSqm > 0,
  `Sterilized area is strictly >0m² (got ${footprint750.sterilizedAreaSqm}m²)`
);
assert(
  footprint750.sterilizedPct > 0 && footprint750.sterilizedPct < 100,
  `Sterilized percentage is valid (got ${footprint750.sterilizedPct}%)`
);
assert(footprint750.isConstrained === false, '750m² standard parcel is not constrained');
assert(footprint750.setbackMeters.street === 3.5, 'SR1 street setback resolves to 3.5m');
assert(footprint750.setbackMeters.common === 1.5, 'SR1 common boundary setback resolves to 1.5m');
assert(footprint750.coveragePermittedSqm === 375, 'Coverage permitted is 375m² (50% of 750m²)');

// 3.2 Small constrained 80m² parcel polygon (SR1)
// Narrow 0.8m x 100m = 80m² remnant strip where statutory setback collapses boundary
const dLat100 = 100 / 111000;
const dLng08 = 0.8 / (111000 * Math.cos((lat * Math.PI) / 180));
const smallConstrainedParcel: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [lng, lat],
      [lng + dLng08, lat],
      [lng + dLng08, lat + dLat100],
      [lng, lat + dLat100],
      [lng, lat],
    ],
  ],
};

const smallFootprint = ZoningEnvelopeMassingService.calculateBuildableFootprint(
  smallConstrainedParcel,
  'SR1',
  80
);

assert(smallFootprint.isConstrained === true, 'Small 80m² constrained parcel evaluates to isConstrained: true');
assert(
  smallFootprint.buildablePolygon === null || smallFootprint.buildableAreaSqm === 0,
  'Collapsed narrow parcel gracefully produces null polygon or 0m² buildable area without throwing'
);
assert(smallFootprint.sterilizedAreaSqm === 80, 'Sterilized area reflects entire 80m² extent on collapse');
assert(smallFootprint.sterilizedPct === 100, 'Sterilized percentage is 100% on collapse');

// 3.3 Null-Island [0,0] & Invalid Coordinates Safe Rejection
const nullIslandPolygon: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [0, 0],
      [0.001, 0],
      [0.001, 0.001],
      [0, 0.001],
      [0, 0],
    ],
  ],
};

const nullIslandFootprint = ZoningEnvelopeMassingService.calculateBuildableFootprint(
  nullIslandPolygon,
  'SR1',
  500
);
assert(nullIslandFootprint.buildablePolygon === null, 'Null Island coordinates safely return null buildablePolygon');
assert(nullIslandFootprint.isConstrained === true, 'Null Island coordinates return isConstrained: true');
assert(nullIslandFootprint.buildableAreaSqm === 0, 'Null Island coordinates return 0 buildableAreaSqm');

const nullGeometryFootprint = ZoningEnvelopeMassingService.calculateBuildableFootprint(
  null,
  'SR1',
  500
);
assert(nullGeometryFootprint.buildablePolygon === null, 'Null geometry safely returns null buildablePolygon');
assert(nullGeometryFootprint.isConstrained === true, 'Null geometry returns isConstrained: true');
assert(nullGeometryFootprint.buildableAreaSqm === 0, 'Null geometry returns 0 buildableAreaSqm');

const undefinedGeometryFootprint = ZoningEnvelopeMassingService.calculateBuildableFootprint(
  undefined,
  'SR1',
  500
);
assert(undefinedGeometryFootprint.buildablePolygon === null, 'Undefined geometry safely returns null buildablePolygon');
assert(undefinedGeometryFootprint.isConstrained === true, 'Undefined geometry returns isConstrained: true');

// 3.4 Map Layer Registry Registration (buildable_envelope)
const buildableLayer = getLayer('buildable_envelope');
assert(buildableLayer !== undefined, 'Layer buildable_envelope is registered in MAP_LAYER_REGISTRY');
assert(buildableLayer?.id === 'buildable_envelope', 'Layer id matches buildable_envelope');
assert(buildableLayer?.name === 'Buildable Setback Envelope', 'Layer name matches Buildable Setback Envelope');
assert(buildableLayer?.category === 'zoning', 'Layer category is zoning');
assert(buildableLayer?.sourceType === 'vector', 'Layer sourceType is vector');
assert(buildableLayer?.geometryType === 'Polygon', 'Layer geometryType is Polygon');
assert(buildableLayer?.defaultOpacity === 0.35, 'Layer defaultOpacity is 0.35');
assert(buildableLayer?.opacity === 0.35, 'Layer opacity is 0.35');
assert(buildableLayer?.defaultVisible === false, 'Layer defaultVisible is false');
assert(buildableLayer?.visible === false, 'Layer visible is false');
assert(buildableLayer?.style.color === '#06b6d4', 'Layer style color is cyan #06b6d4');
assert(buildableLayer?.style.fillOpacity === 0.15, 'Layer style fillOpacity is 0.15');
assert(buildableLayer?.style.lineWidth === 2, 'Layer style lineWidth is 2');
assert(buildableLayer?.style.outlineColor === '#0891b2', 'Layer style outlineColor is #0891b2');
assert(
  buildableLayer?.attribution === 'CapeWise DMS 2015 Engine',
  'Layer attribution matches CapeWise DMS 2015 Engine'
);
assert(
  buildableLayer?.capabilities.supportsEditing === false,
  'Layer capabilities specifies supportsEditing: false'
);

// ============================================================================
// SECTION 4: PLANNING TAB & DOSSIER MODEL INTEGRATION
// ============================================================================
console.log('\n--- SECTION 4: Planning Tab & Dossier Model Integration ---');

// 4.1 Bo-Kaap Residential Heritage & Planning Dossier
const boKaapSection = buildPlanningSection(
  { zoning: 'SR1', area: 500 },
  [18.4135, -33.9215]
);
assert(boKaapSection.coordValid === true, 'Bo-Kaap parcel coordinates are valid');
assert(boKaapSection.heritage !== null, 'Bo-Kaap returns non-null heritage result');
assert(boKaapSection.heritage?.status === 'inside', 'Bo-Kaap parcel is inside HPOZ');
assert(boKaapSection.heritage?.zoneId === 'hpoz-cct-bokaap', 'Bo-Kaap zoneId matches hpoz-cct-bokaap');
assert(boKaapSection.heritage?.grade === 'Grade 1', 'Bo-Kaap grading is Grade 1');
assert(boKaapSection.heritage?.protectionTier === 'National', 'Bo-Kaap protection tier is National');
assert(boKaapSection.heritage?.permitRequired === false, 'Bo-Kaap static seed does not assert mandatory permit determination');
assert(boKaapSection.developmentRights !== null, 'Bo-Kaap returns non-null development rights');
assert(boKaapSection.developmentRights?.zoningCode === 'SR1', 'Bo-Kaap zoning code is SR1');
assert(boKaapSection.developmentRights?.zoningCategory === 'Residential', 'Bo-Kaap is categorized as Residential');
assert(boKaapSection.developmentRights?.secondaryDwelling?.permitted === true, 'Bo-Kaap permits secondary dwelling as primary right');
assert(boKaapSection.developmentRights?.secondaryDwelling?.maxFootprintSqm === 120, 'Bo-Kaap second dwelling capped at 120m²');
assert(boKaapSection.provenanceNote?.includes('DMS 2015') === true, 'Provenance note includes DMS 2015 reference');

// 4.2 Retreat Residential Heritage & Planning Dossier
const retreatSection = buildPlanningSection(
  { zoning: 'SR1', SHAPE_Area: 650 },
  [18.4720, -34.0540]
);
assert(retreatSection.coordValid === true, 'Retreat parcel coordinates are valid');
assert(retreatSection.heritage?.status === 'inside', 'Retreat parcel is inside HPOZ');
assert(retreatSection.heritage?.zoneId === 'hpoz-cct-retreat-station', 'Retreat zoneId matches hpoz-cct-retreat-station');
assert(retreatSection.heritage?.grade === 'Grade 3A', 'Retreat grading is Grade 3A');
assert(retreatSection.developmentRights?.erfAreaSqm === 650, 'Retreat erf area extracted from SHAPE_Area as 650m²');
assert(retreatSection.developmentRights?.secondaryDwelling?.permitted === true, 'Retreat secondary dwelling is permitted');

// 4.3 Central CBD Commercial Heritage & Bulk Rights
const cbdSection = buildPlanningSection(
  { zoning: 'GB5', areaSqm: 1000 },
  [18.4220, -33.9230]
);
assert(cbdSection.coordValid === true, 'Central CBD parcel coordinates are valid');
assert(cbdSection.heritage?.status === 'inside', 'Central CBD parcel is inside Cape Town Central HPOZ');
assert(cbdSection.heritage?.zoneId === 'hpoz-cct-central-stgeorges', 'Central CBD zone matches central-stgeorges');
assert(cbdSection.developmentRights?.zoningCategory === 'Commercial', 'CBD categorized as Commercial');
assert(cbdSection.developmentRights?.commercialBulk !== null, 'CBD returns commercial bulk rights');
assert(cbdSection.developmentRights?.commercialBulk?.floorFactor === 4.0, 'CBD GB5 floor factor is 4.0');
assert(cbdSection.developmentRights?.commercialBulk?.maxPermissibleGfaSqm === 4000, 'CBD GB5 on 1000m² permits 4000m² GFA');
assert(cbdSection.developmentRights?.secondaryDwelling === null, 'CBD commercial parcel has no secondary dwelling rights');

// 4.4 Distant Property (Durbanville, static seed -> unknown, never clear)
const durbanvilleSection = buildPlanningSection(
  { zoning: 'SR1', area: 800 },
  [18.6480, -33.8340]
);
assert(durbanvilleSection.coordValid === true, 'Durbanville parcel coordinates are valid');
assert(durbanvilleSection.heritage?.status === 'unknown', 'Durbanville parcel fails closed to unknown on static seed');
assert(durbanvilleSection.heritage?.verdict === 'UNKNOWN_COVERAGE', 'Durbanville parcel returns UNKNOWN_COVERAGE on static seed');
assert(durbanvilleSection.heritage?.permitRequired === false, 'Durbanville requires no heritage permit');
assert(durbanvilleSection.developmentRights?.secondaryDwelling?.permitted === true, 'Durbanville permits secondary dwelling');

// 4.5 Robust Degradation & Guardrails
const nullIslandSection = buildPlanningSection(
  { zoning: 'SR1', area: 500 },
  [0, 0]
);
assert(nullIslandSection.coordValid === false, 'Null Island [0,0] degrades cleanly to coordValid: false');
assert(nullIslandSection.heritage === null, 'Null Island returns null heritage');
assert(nullIslandSection.developmentRights === null, 'Null Island returns null development rights');
assert(nullIslandSection.provenanceNote === null, 'Null Island returns null provenance note');

const outOfRangeSection = buildPlanningSection(
  { zoning: 'SR1', area: 500 },
  [-200, 100]
);
assert(outOfRangeSection.coordValid === false, 'Out-of-range coordinates return coordValid: false');

const nanCoordSection = buildPlanningSection(
  { zoning: 'SR1', area: 500 },
  [NaN, NaN]
);
assert(nanCoordSection.coordValid === false, 'NaN coordinates safely degrade to coordValid: false');

const emptyPropsSection = buildPlanningSection(
  null,
  [18.4135, -33.9215]
);
assert(emptyPropsSection.coordValid === true, 'Null properties bag handles safely without throwing');
assert(emptyPropsSection.developmentRights !== null, 'Null properties bag defaults cleanly to SR1 500m²');

// 4.6 Section 34 NHRA Construction Year Integration via Dossier Model
const boKaap1952 = buildPlanningSection(
  { zoning: 'SR1', area: 500, yearBuilt: 1952 },
  [18.4135, -33.9215]
);
assert(boKaap1952.heritage?.verdict === 'INDICATIVE_ONLY', 'Bo-Kaap static seed carries INDICATIVE_ONLY in dossier');
assert(boKaap1952.heritage?.section34.isStructureAge60Plus === true, 'Dossier 1952 structure evaluates isStructureAge60Plus: true');
assert(boKaap1952.heritage?.section34.source === 'user-entered', 'Dossier structure age source is user-entered');
assert(boKaap1952.heritage?.section34.section34Triggered === true, 'Dossier 1952 structure triggers section 34 review prompt');

const durbanville1952 = buildPlanningSection(
  { zoning: 'SR1', area: 800 },
  [18.6480, -33.8340],
  { yearBuilt: 1952 }
);
assert(durbanville1952.heritage?.verdict === 'UNKNOWN_COVERAGE', 'Durbanville static seed carries UNKNOWN_COVERAGE in dossier');
assert(durbanville1952.heritage?.section34.section34Triggered === true, 'Outside HPOZ 1952 structure triggers Section 34 review prompt');

const durbanville2018 = buildPlanningSection(
  { zoning: 'SR1', area: 800, yearBuilt: 2018 },
  [18.6480, -33.8340]
);
assert(durbanville2018.heritage?.section34.isStructureAge60Plus === false, 'Structure built 2018 isStructureAge60Plus: false');
assert(durbanville2018.heritage?.section34.section34Triggered === false, 'Structure built 2018 section34Triggered: false');

const durbanvilleUnverified = buildPlanningSection(
  { zoning: 'SR1', area: 800 },
  [18.6480, -33.8340]
);
assert(durbanvilleUnverified.heritage?.section34.source === 'unverified', 'Omitted yearBuilt evaluates to source: unverified');
assert(durbanvilleUnverified.heritage?.section34.section34Triggered === false, 'Unverified age does not trigger false positive permit');
assert(durbanvilleUnverified.heritage?.section34.advisoryNotice.includes('Cadastral registration date must not be substituted'), 'Unverified notice contains mandatory legal wording');

const durbanvilleString1952 = buildPlanningSection(
  { zoning: 'SR1', area: 800, yearBuilt: '1952' },
  [18.6480, -33.8340]
);
assert(durbanvilleString1952.heritage?.section34.yearBuilt === 1952, 'Numeric string yearBuilt "1952" parses to integer 1952');
assert(durbanvilleString1952.heritage?.section34.section34Triggered === true, 'Numeric string yearBuilt "1952" triggers Section 34 permit prompt');

// 4.7 DevelopmentRightsCard Export Verification
const { DevelopmentRightsCard } = await import('../src/components/planning/DevelopmentRightsCard.tsx');
assert(typeof DevelopmentRightsCard === 'function', 'DevelopmentRightsCard is exported as a React FC');

// ============================================================================
// SUMMARY REPORT
// ============================================================================
console.log('\n====================================================');
console.log(`TEST RESULTS: ${passed} Passed, ${failed} Failed`);
console.log('====================================================\n');

if (failed > 0) {
  process.exit(1);
} else {
  process.exit(0);
}
