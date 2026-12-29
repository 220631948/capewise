/**
 * ============================================================
 * FILE: scripts/pbi027.departure_delta.test.ts
 * PURPOSE:
 *   Test suite for PBI-027 / FEAT-PERM-002 (Section 42 Departure
 *   Delta Calculator & Hard Blocker Rules Engine under CoCT DMS 2015).
 * RESPONSIBILITIES:
 *   - Verify dimensional delta calculations across 6 building envelope parameters
 *   - Verify statutory Section 42(b) departure trigger conditions
 *   - Verify pre-flight statutory Hard Blocker detection (Heritage, Coastal, Floodline, Road Reserve)
 *   - Verify deterministic capping of feasibility score at <= 25/100 on hard blockers
 *   - Verify weighted MCDA risk scoring and MPT approval pathway recommendations
 *   - Verify Express endpoint handler and SG26 validation
 * ARCHITECTURE ROLE: Runtime regression suite executed by test:quality.
 * KEY ELEMENTS: Domain, handler and mounted authentication contract tests.
 * DEPENDENCIES: node:test, node:assert/strict, Express, shared auth guard, PermitWise services.
 * DATA FLOW: Synthetic requests and verified-token fakes produce HTTP and JSON assertions.
 * CHANGE NOTES: 2026-10-27: Adds zoning fail-closed controls — an absent or blank zone yields
 *   400 MISSING_PARCEL_FACTS, and a zone the DMS schedule does not carry (R1, MU3) yields 400
 *   INVALID_SCENARIO_INPUT rather than scoring against the matrix's synthetic fallback envelope.
 *   The three authentication cases now send `zoneCode` explicitly; they previously reached 200
 *   only because the handler defaulted a missing zone to SR1.
 *   2026-10-15: PBI-036 handover adds malformed credentials, invalid principals,
 *   middleware principal reuse and mounted HTTP rejection controls.
 * AI AGENT NOTES: Test credentials are synthetic; no live Firebase or tenant store is contacted.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { once } from 'node:events';
import { createRequireAuth } from '../src/server/authGuard';
import {
  DepartureDeltaService,
  handleDepartureEvaluationRequest,
  isValidSg26,
  type ProposedBuildingEnvelope,
  type ParcelSpatialContext,
} from '../src/services/permitwise/DepartureDeltaService';
import { PermitWiseScreeningOrchestrator } from '../src/services/permitwise/PermitWiseScreeningOrchestrator';


const VALID_SG26 = 'C0160001000004920000100000';
const INVALID_SG26 = 'SHORT_SG26';

function responseCapture() {
  return {
    statusCode: 200,
    body: undefined as any,
    status(code: number) { this.statusCode = code; return this; },
    json(body: any) { this.body = body; return this; },
  };
}

test('departure authentication rejects malformed headers before using a verifier', async (t) => {
  for (const authorization of ['', 'Basic opaque', 'Bearer ', 'Bearer two tokens', ['Bearer opaque']]) {
    await t.test(JSON.stringify(authorization), async () => {
      const res = responseCapture();
      let verifierCalls = 0;
      await handleDepartureEvaluationRequest({
        params: { sg26: VALID_SG26 }, headers: { authorization }, body: {},
      }, res, { verifyToken: async () => { verifierCalls++; return { uid: 'must-not-admit' }; } });
      assert.equal(res.statusCode, 401);
      assert.equal(res.body.code, 'UNAUTHENTICATED');
      assert.equal(res.body.data, undefined);
      assert.equal(verifierCalls, 0);
    });
  }
});

test('departure authentication requires a nonempty verified Firebase uid', async (t) => {
  for (const principal of [null, undefined, {}, { uid: '' }, { uid: ' ' }, { uid: 7 }, { sub: 'only-sub' }]) {
    await t.test(JSON.stringify(principal) ?? 'undefined', async () => {
      const res = responseCapture();
      await handleDepartureEvaluationRequest({
        params: { sg26: VALID_SG26 }, headers: { authorization: 'Bearer opaque' }, body: {},
      }, res, { verifyToken: async () => principal });
      assert.equal(res.statusCode, 401);
      assert.equal(res.body.code, 'UNAUTHENTICATED');
      assert.equal(res.body.data, undefined);
    });
  }
});

test('departure authentication reuses middleware decoded principal without another verification', async () => {
  const res = responseCapture();
  await handleDepartureEvaluationRequest({
    params: { sg26: VALID_SG26 }, body: { zoneCode: 'SR1' },
    auth: { decodedToken: { uid: 'verified-principal' }, identity: { role: 'standard_user' } },
  } as any, res, { verifyToken: async () => { throw new Error('must reuse middleware verification'); } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
});

test('departure authentication accepts case-insensitive Bearer scheme and Admin verifier', async () => {
  const res = responseCapture();
  await handleDepartureEvaluationRequest({
    params: { sg26: VALID_SG26 }, headers: { authorization: 'bearer opaque' }, body: { zoneCode: 'SR1' },
  }, res, { adminAuth: { verifyIdToken: async () => ({ uid: 'admin-verified' }) } as any });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
});

test('mounted departure guard returns structured 401 and passes one verified principal to handler', async (t) => {
  let handlerCalls = 0;
  let verifierCalls = 0;
  const app = express();
  app.use(express.json());
  const guard = createRequireAuth({
    verifyToken: async (token) => {
      verifierCalls++;
      if (token === 'opaque-empty') return {} as any;
      if (token !== 'opaque-valid') throw new Error('invalid test credential');
      return { uid: 'mounted-principal' } as any;
    },
    resolveIdentity: async () => ({ role: 'standard_user', isSuperAdmin: false }),
  }, { structuredErrors: true });
  const departureTestLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 100,
    standardHeaders: false,
    legacyHeaders: false,
    validate: { trustProxy: false, forwardedHeader: false },
  });
  app.post('/api/permitwise/parcels/:sg26/departure-eval', departureTestLimiter, guard, async (req, res) => {
    handlerCalls++;
    await handleDepartureEvaluationRequest(req, res);
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((err) => err ? reject(err) : resolve());
    server.closeAllConnections();
  }));
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/api/permitwise/parcels/${VALID_SG26}/departure-eval`;
  for (const authorization of [undefined, 'Basic opaque', 'Bearer opaque-invalid', 'Bearer opaque-empty']) {
    const response = await fetch(url, {
      method: 'POST', headers: authorization ? { authorization } : {}, signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, 401);
    assert.equal((await response.json()).code, 'UNAUTHENTICATED');
    assert.equal(handlerCalls, 0);
  }
  const response = await fetch(url, {
    method: 'POST', headers: { authorization: 'bearer opaque-valid', 'content-type': 'application/json' },
    body: JSON.stringify({ zoneCode: 'SR1', proposal: { proposedHeightM: 8 } }), signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).success, true);
  assert.equal(handlerCalls, 1);
  assert.equal(verifierCalls, 3, 'Only bearer requests invoke verification, once each');
});

test('DepartureDeltaService - computes compliant envelope with 0 departures', () => {
  const service = new DepartureDeltaService();
  const proposal: ProposedBuildingEnvelope = {
    proposedHeightM: 8.5, // limit is 10.0m in SR1
    proposedFloorFactor: 0.8, // limit is 1.0
    proposedCoveragePct: 40, // limit is 50%
    proposedStreetSetbackM: 4.0, // limit is 3.5m (relaxation needed if < 3.5)
    proposedCommonSetbackM: 3.5, // limit is 3.0m (relaxation needed if < 3.0)
    proposedParkingBays: 2, // 1 unit * 1.0 ratio = 1 bay required
    expectedUnits: 1,
  };

  const result = service.evaluateDepartures(VALID_SG26, 'SR1', proposal);

  assert.strictEqual(result.sg26, VALID_SG26);
  assert.strictEqual(result.zoneCode, 'SR1');
  assert.strictEqual(result.departuresRequiredCount, 0, 'No departures should be required');
  assert.strictEqual(result.fatalBlockerDetected, false);
  assert.strictEqual(result.hardBlockers.filter((b) => b.active).length, 0);
  assert.strictEqual(result.feasibilityScore, 100);
  assert.strictEqual(result.riskCategory, 'LOW');
  assert.ok(result.approvalPathway.includes('Conforms'));

  // Verify all deltas are flagged departureRequired = false
  for (const delta of result.deltas) {
    assert.strictEqual(delta.departureRequired, false, `${delta.dimension} should not require departure`);
    assert.strictEqual(delta.deltaAbs, 0);
  }
});

test('DepartureDeltaService - calculates dimensional variance and flags Section 42(b) departures', () => {
  const service = new DepartureDeltaService();
  const proposal: ProposedBuildingEnvelope = {
    proposedHeightM: 12.0, // 10.0m limit -> +2.0m (+20.0%)
    proposedFloorFactor: 1.5, // 1.0 limit -> +0.5 (+50.0%)
    proposedCoveragePct: 60, // 50% limit -> +10.0% (+20.0%)
    proposedStreetSetbackM: 2.0, // 3.5m limit -> 1.5m relaxation (42.9%)
    proposedCommonSetbackM: 1.5, // 3.0m limit -> 1.5m relaxation (50.0%)
    proposedParkingBays: 1, // 2 units * 1.0 = 2 bays required -> 1 shortfall
    expectedUnits: 2,
  };

  const result = service.evaluateDepartures(VALID_SG26, 'SR1', proposal);

  assert.strictEqual(result.departuresRequiredCount, 6, 'All 6 parameters exceed envelope');
  assert.strictEqual(result.riskCategory, 'HIGH');
  assert.ok(result.approvalPathway.includes('Municipal Planning Tribunal'));

  // 1. Height delta
  const heightDelta = result.deltas.find((d) => d.dimension === 'HEIGHT');
  assert.ok(heightDelta);
  assert.strictEqual(heightDelta.departureRequired, true);
  assert.strictEqual(heightDelta.statutoryLimit, 10.0);
  assert.strictEqual(heightDelta.proposedValue, 12.0);
  assert.strictEqual(heightDelta.deltaAbs, 2.0);
  assert.strictEqual(heightDelta.deltaPct, 20.0);
  assert.strictEqual(heightDelta.statutoryAuthority, 'City of Cape Town Municipal Planning By-Law MPBL §42(b)');
  assert.strictEqual(heightDelta.policyItem, 'CoCT MPBL Item 22 Height Regulations');

  // 2. Floor factor delta
  const floorDelta = result.deltas.find((d) => d.dimension === 'FLOOR_FACTOR');
  assert.ok(floorDelta);
  assert.strictEqual(floorDelta.departureRequired, true);
  assert.strictEqual(floorDelta.deltaAbs, 0.5);
  assert.strictEqual(floorDelta.deltaPct, 50.0);

  // 3. Coverage delta
  const coverageDelta = result.deltas.find((d) => d.dimension === 'COVERAGE');
  assert.ok(coverageDelta);
  assert.strictEqual(coverageDelta.departureRequired, true);
  assert.strictEqual(coverageDelta.deltaAbs, 10.0);
  assert.strictEqual(coverageDelta.deltaPct, 20.0);

  // 4. Street setback delta
  const streetSetbackDelta = result.deltas.find((d) => d.dimension === 'STREET_SETBACK');
  assert.ok(streetSetbackDelta);
  assert.strictEqual(streetSetbackDelta.departureRequired, true);
  assert.strictEqual(streetSetbackDelta.deltaAbs, 1.5);
  assert.strictEqual(streetSetbackDelta.deltaPct, 42.9);

  // 5. Common setback delta
  const commonSetbackDelta = result.deltas.find((d) => d.dimension === 'COMMON_SETBACK');
  assert.ok(commonSetbackDelta);
  assert.strictEqual(commonSetbackDelta.departureRequired, true);
  assert.strictEqual(commonSetbackDelta.deltaAbs, 1.5);
  assert.strictEqual(commonSetbackDelta.deltaPct, 50.0);

  // 6. Parking shortfall delta
  const parkingDelta = result.deltas.find((d) => d.dimension === 'PARKING');
  assert.ok(parkingDelta);
  assert.strictEqual(parkingDelta.departureRequired, true);
  assert.strictEqual(parkingDelta.deltaAbs, 1.0);
});

test('DepartureDeltaService - hard blocker pre-flight gate triggers and caps feasibility <= 25', () => {
  const service = new DepartureDeltaService();
  const compliantProposal: ProposedBuildingEnvelope = {
    proposedHeightM: 8.0,
    proposedFloorFactor: 0.5,
    proposedCoveragePct: 35,
    proposedStreetSetbackM: 4.0,
    proposedCommonSetbackM: 4.0,
    proposedParkingBays: 2,
    expectedUnits: 1,
  };

  // Case 1: Heritage Grade 1/2 Site
  const heritageContext: ParcelSpatialContext = {
    isHeritageGrade1Or2: true,
  };
  const heritageResult = service.evaluateDepartures(VALID_SG26, 'SR1', compliantProposal, heritageContext);
  assert.strictEqual(heritageResult.fatalBlockerDetected, true);
  assert.strictEqual(heritageResult.riskCategory, 'SEVERE_BLOCKER');
  assert.ok(heritageResult.feasibilityScore <= 25, 'Feasibility must be capped at <= 25');
  const heritageBlocker = heritageResult.hardBlockers.find((b) => b.key === 'HERITAGE_GRADE_1_OR_2');
  assert.ok(heritageBlocker);
  assert.strictEqual(heritageBlocker.active, true);
  assert.ok(heritageBlocker.statute.includes('National Heritage Resources Act'));

  // Case 2: High-Risk Coastal Hazard Line (fatal) vs Coastal Protection Zone (conditional)
  const coastalContext: ParcelSpatialContext = {
    isCoastalHazardZone: true,
  };
  const coastalResult = service.evaluateDepartures(VALID_SG26, 'SR1', compliantProposal, coastalContext);
  assert.strictEqual(coastalResult.fatalBlockerDetected, true);
  assert.ok(coastalResult.feasibilityScore <= 25);
  const coastalBlocker = coastalResult.hardBlockers.find((b) => b.key === 'COASTAL_HAZARD_BUFFER');
  assert.ok(coastalBlocker);
  assert.strictEqual(coastalBlocker.active, true);
  assert.ok(coastalBlocker.statute.includes('Integrated Coastal Management Act'));

  // 100m Coastal Protection Zone (isCoastalSetbackZone) stays a conditional gate, not fatal
  const cpzResult = service.evaluateDepartures(VALID_SG26, 'SR1', compliantProposal, {
    isCoastalSetbackZone: true,
  });
  assert.strictEqual(cpzResult.fatalBlockerDetected, false);
  assert.strictEqual(cpzResult.feasibilityScore, 100);

  // Case 3: 1:100yr Floodline Hazard Corridor
  const floodContext: ParcelSpatialContext = {
    is100YrFloodline: true,
  };
  const floodResult = service.evaluateDepartures(VALID_SG26, 'SR1', compliantProposal, floodContext);
  assert.strictEqual(floodResult.fatalBlockerDetected, true);
  assert.ok(floodResult.feasibilityScore <= 25);
  const floodBlocker = floodResult.hardBlockers.find((b) => b.key === 'STORMWATER_100YR_FLOODLINE');
  assert.ok(floodBlocker);
  assert.strictEqual(floodBlocker.active, true);
  assert.ok(floodBlocker.statute.includes('Stormwater Management'));

  // Case 4: Road Widening Reserve
  const roadContext: ParcelSpatialContext = {
    isRoadWideningReserve: true,
  };
  const roadResult = service.evaluateDepartures(VALID_SG26, 'SR1', compliantProposal, roadContext);
  assert.strictEqual(roadResult.fatalBlockerDetected, true);
  assert.ok(roadResult.feasibilityScore <= 25);
  const roadBlocker = roadResult.hardBlockers.find((b) => b.key === 'STATUTORY_ROAD_RESERVATION');
  assert.ok(roadBlocker);
  assert.strictEqual(roadBlocker.active, true);
  assert.ok(roadBlocker.statute.includes('Roads Ordinance'));
});

test('DepartureDeltaService - handles multiple hard blockers simultaneously', () => {
  const service = new DepartureDeltaService();
  const proposal: ProposedBuildingEnvelope = {
    proposedHeightM: 10.0,
    proposedFloorFactor: 1.0,
    proposedCoveragePct: 50,
  };
  const multiContext: ParcelSpatialContext = {
    isHeritageGrade1Or2: true,
    isCoastalHazardZone: true,
    is100YrFloodline: true,
    isRoadWideningReserve: true,
  };

  const result = service.evaluateDepartures(VALID_SG26, 'SR1', proposal, multiContext);
  assert.strictEqual(result.fatalBlockerDetected, true);
  assert.strictEqual(
    result.hardBlockers.filter((b) => b.active).length,
    4,
    'All 4 hard blockers should be active'
  );
  assert.ok(result.feasibilityScore <= 25);
  assert.strictEqual(result.riskCategory, 'SEVERE_BLOCKER');
});

test('isValidSg26 - validates 26-character Surveyor General cadastral code', () => {
  assert.strictEqual(isValidSg26(VALID_SG26), true);
  assert.strictEqual(isValidSg26('c0160001000004920000100000'), true, 'Case insensitive alphanumeric');
  assert.strictEqual(isValidSg26(INVALID_SG26), false, 'Too short');
  assert.strictEqual(isValidSg26('C0160001000004920000100000EXTRA'), false, 'Too long');
  assert.strictEqual(isValidSg26('C016-0001-00000492-000010'), false, 'Non-alphanumeric punctuation rejected');
  assert.strictEqual(isValidSg26(''), false);
});

test('handleDepartureEvaluationRequest - rejects invalid SG26 code with 400', async () => {
  let statusCode = 0;
  let jsonPayload: any = null;

  const mockReq: any = {
    params: { sg26: INVALID_SG26 },
    body: {},
  };
  const mockRes: any = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: any) {
      jsonPayload = payload;
      return this;
    },
  };

  await handleDepartureEvaluationRequest(mockReq, mockRes);

  assert.strictEqual(statusCode, 400);
  assert.strictEqual(jsonPayload?.code, 'INVALID_SG26_CODE');
  assert.ok(jsonPayload?.error.includes('SG26'));
});

test('handleDepartureEvaluationRequest - rejects unauthenticated request with 401 UNAUTHENTICATED', async () => {
  let statusCode = 200;
  let jsonPayload: any = null;

  const mockReq: any = {
    params: { sg26: VALID_SG26 },
    headers: {},
    body: { zoneCode: 'SR1', proposal: { proposedHeightM: 10 } },
  };
  const mockRes: any = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: any) {
      jsonPayload = payload;
      return this;
    },
  };

  await handleDepartureEvaluationRequest(mockReq, mockRes, {
    verifyToken: async () => ({ uid: 'user_1' }),
  });

  assert.strictEqual(statusCode, 401);
  assert.strictEqual(jsonPayload?.success, false);
  assert.strictEqual(jsonPayload?.code, 'UNAUTHENTICATED');
});

test('handleDepartureEvaluationRequest - rejects invalid token with 401 UNAUTHENTICATED', async () => {
  let statusCode = 200;
  let jsonPayload: any = null;

  const mockReq: any = {
    params: { sg26: VALID_SG26 },
    headers: { authorization: 'Bearer bad-token' },
    body: { zoneCode: 'SR1', proposal: { proposedHeightM: 10 } },
  };
  const mockRes: any = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: any) {
      jsonPayload = payload;
      return this;
    },
  };

  await handleDepartureEvaluationRequest(mockReq, mockRes, {
    verifyToken: async () => {
      throw new Error('Invalid token');
    },
  });

  assert.strictEqual(statusCode, 401);
  assert.strictEqual(jsonPayload?.success, false);
  assert.strictEqual(jsonPayload?.code, 'UNAUTHENTICATED');
});

test('handleDepartureEvaluationRequest - returns 401 fail-closed when deps are omitted and no token is passed', async () => {
  let statusCode = 200;
  let jsonPayload: any = null;

  const mockReq: any = {
    params: { sg26: VALID_SG26 },
    headers: {},
    body: { zoneCode: 'SR1', proposal: { proposedHeightM: 10 } },
  };
  const mockRes: any = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: any) {
      jsonPayload = payload;
      return this;
    },
  };

  await handleDepartureEvaluationRequest(mockReq, mockRes);

  assert.strictEqual(statusCode, 401);
  assert.strictEqual(jsonPayload?.success, false);
  assert.strictEqual(jsonPayload?.code, 'UNAUTHENTICATED');
});

test('handleDepartureEvaluationRequest - returns 500 AUTH_PROVIDER_UNAVAILABLE when token is passed but deps omitted', async () => {
  let statusCode = 200;
  let jsonPayload: any = null;

  const mockReq: any = {
    params: { sg26: VALID_SG26 },
    headers: { authorization: 'Bearer some-token' },
    body: { zoneCode: 'SR1', proposal: { proposedHeightM: 10 } },
  };
  const mockRes: any = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: any) {
      jsonPayload = payload;
      return this;
    },
  };

  await handleDepartureEvaluationRequest(mockReq, mockRes);

  assert.strictEqual(statusCode, 500);
  assert.strictEqual(jsonPayload?.success, false);
  assert.strictEqual(jsonPayload?.code, 'AUTH_PROVIDER_UNAVAILABLE');
});

test('handleDepartureEvaluationRequest - evaluates valid SG26 and proposal payload for authenticated user', async () => {
  let statusCode = 200;
  let jsonPayload: any = null;

  const mockReq: any = {
    params: { sg26: VALID_SG26 },
    headers: { authorization: 'Bearer valid-token' },
    body: {
      zoneCode: 'SR1',
      proposal: {
        proposedHeightM: 11.0,
        proposedFloorFactor: 1.2,
        proposedCoveragePct: 55,
      },
      spatialContext: {
        isCoastalSetbackZone: false,
      },
    },
  };
  const mockRes: any = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: any) {
      jsonPayload = payload;
      return this;
    },
  };

  await handleDepartureEvaluationRequest(mockReq, mockRes, {
    verifyToken: async (_t: string) => ({ uid: 'test_user_1', tenantId: 'tenant_1' }),
  });

  assert.strictEqual(statusCode, 200);
  assert.strictEqual(jsonPayload?.success, true);
  assert.strictEqual(jsonPayload?.data?.sg26, VALID_SG26);
  assert.strictEqual(jsonPayload?.data?.zoneCode, 'SR1');
  assert.ok(Array.isArray(jsonPayload?.data?.deltas));
  assert.strictEqual(typeof jsonPayload?.data?.feasibilityScore, 'number');
  assert.strictEqual(typeof jsonPayload?.data?.riskCategory, 'string');
});

test('handleDepartureEvaluationRequest - behavioral execution matches route contract with parcels store', async () => {
  let statusCode = 200;
  let jsonPayload: any = null;
  const mockReq: any = {
    params: { sg26: VALID_SG26 },
    headers: { authorization: 'Bearer test-token' },
    body: {
      proposal: {
        proposedHeightM: 8.0,
        proposedFloorFactor: 0.8,
        proposedCoveragePct: 40,
        proposedStreetSetbackM: 4.0,
        proposedCommonSetbackM: 3.5,
      },
    },
  };
  const mockRes: any = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: any) {
      jsonPayload = payload;
      return this;
    },
  };

  const parcelsStore = [
    {
      id: VALID_SG26,
      zoning: 'SR1',
      areaSqm: 500,
      isHeritage: false,
      isCoastalSetback: false,
      isFloodline100Yr: false,
      hasRoadReservation: false,
    },
  ];

  await handleDepartureEvaluationRequest(mockReq, mockRes, {
    verifyToken: async () => ({ uid: 'user_contract_test' }),
    orchestrator: PermitWiseScreeningOrchestrator.fromParcelStore(parcelsStore, {
      defaultMatchMode: 'legacyErfFallback',
    }),
  });

  assert.strictEqual(statusCode, 200);
  assert.strictEqual(jsonPayload?.success, true);
  assert.strictEqual(jsonPayload?.data?.sg26, VALID_SG26);
  assert.strictEqual(jsonPayload?.data?.zoneCode, 'SR1');
  assert.strictEqual(jsonPayload?.data?.feasibilityScore, 100);
  assert.strictEqual(jsonPayload?.data?.fatalBlockerDetected, false);
  assert.ok(Array.isArray(jsonPayload?.data?.deltas));
  assert.strictEqual(jsonPayload?.data?.deltas.length, 6);
});

test('departure evaluation rejects an unresolvable zoning code instead of fabricating SR1', async () => {
  for (const body of [{}, { zoneCode: '' }, { zoneCode: '   ' }]) {
    await test(JSON.stringify(body), async () => {
      const res = responseCapture();
      await handleDepartureEvaluationRequest(
        { params: { sg26: VALID_SG26 }, body, auth: { decodedToken: { uid: 'verified-principal' }, identity: { role: 'standard_user' } } } as any,
        res,
        {
          orchestrator: PermitWiseScreeningOrchestrator.fromParcelStore([], {
            defaultMatchMode: 'legacyErfFallback',
          }),
        },
      );
      assert.equal(res.statusCode, 400);
      assert.equal(res.body.code, 'MISSING_PARCEL_FACTS');
      assert.ok(!JSON.stringify(res.body).includes('SR1'), 'a rejection must not leak a fabricated zone');
    });
  }
});

test('departure evaluation refuses to score a zone the DMS schedule does not carry', async () => {
  for (const zoneCode of ['R1', 'MU3', 'NOTAZONE']) {
    await test(zoneCode, async () => {
      const res = responseCapture();
      await handleDepartureEvaluationRequest(
        { params: { sg26: VALID_SG26 }, body: { zoneCode, proposal: { proposedHeightM: 8 } }, auth: { decodedToken: { uid: 'verified-principal' }, identity: { role: 'standard_user' } } } as any,
        res,
      );
      assert.equal(res.statusCode, 400);
      assert.equal(res.body.code, 'INVALID_SCENARIO_INPUT');
    });
  }
});

test('DepartureDeltaService - GB1 1,000m² office computes DMS Item 137 bays across Standard, PT1, PT2 and flags departure', () => {
  const baseProposal: ProposedBuildingEnvelope = {
    proposedHeightM: 12.0,
    proposedFloorFactor: 1.0,
    proposedCoveragePct: 80,
    proposedStreetSetbackM: 3.5,
    proposedCommonSetbackM: 3.0,
    proposedParkingBays: 2,
    proposedLandUseClass: 'office',
    proposedGlaSqm: 1000,
  };

  // Standard area: 4 bays / 100m² = 40 bays -> 38 bay shortfall
  const stdRes = DepartureDeltaService.evaluateDepartures(VALID_SG26, 'GB1', {
    ...baseProposal,
    parkingZone: 'STANDARD',
  });
  const stdParking = stdRes.deltas.find((d) => d.dimension === 'PARKING');
  assert.ok(stdParking);
  assert.strictEqual(stdParking.statutoryLimit, 40);
  assert.strictEqual(stdParking.proposedValue, 2);
  assert.strictEqual(stdParking.deltaAbs, 38);
  assert.strictEqual(stdParking.departureRequired, true);
  assert.strictEqual(
    stdParking.policyItem,
    'CoCT MPBL Schedule 3 (DMS) Chapter 15, Item 137'
  );
  assert.ok(!stdParking.policyItem.includes('CoCT Parking Minimum Standards By-Law'));

  // PT1 area: 2 bays / 100m² = 20 bays -> 18 bay shortfall
  const pt1Res = DepartureDeltaService.evaluateDepartures(VALID_SG26, 'GB1', {
    ...baseProposal,
    parkingZone: 'PT1',
  });
  const pt1Parking = pt1Res.deltas.find((d) => d.dimension === 'PARKING');
  assert.ok(pt1Parking);
  assert.strictEqual(pt1Parking.statutoryLimit, 20);
  assert.strictEqual(pt1Parking.deltaAbs, 18);
  assert.strictEqual(pt1Parking.departureRequired, true);

  // PT2 area: 0 bays required -> compliant
  const pt2Res = DepartureDeltaService.evaluateDepartures(VALID_SG26, 'GB1', {
    ...baseProposal,
    parkingZone: 'PT2',
  });
  const pt2Parking = pt2Res.deltas.find((d) => d.dimension === 'PARKING');
  assert.ok(pt2Parking);
  assert.strictEqual(pt2Parking.statutoryLimit, 0);
  assert.strictEqual(pt2Parking.deltaAbs, 0);
  assert.strictEqual(pt2Parking.departureRequired, false);

  // Derived GLA from proposedFloorFactor * areaSqm when proposedGlaSqm is omitted
  const derivedRes = DepartureDeltaService.evaluateDepartures(
    VALID_SG26,
    'GB1',
    {
      proposedHeightM: 12.0,
      proposedFloorFactor: 1.0,
      proposedCoveragePct: 80,
      proposedStreetSetbackM: 3.5,
      proposedCommonSetbackM: 3.0,
      proposedParkingBays: 2,
    },
    { areaSqm: 1000 }
  );
  const derivedParking = derivedRes.deltas.find((d) => d.dimension === 'PARKING');
  assert.ok(derivedParking);
  assert.strictEqual(derivedParking.statutoryLimit, 40);
  assert.strictEqual(derivedParking.deltaAbs, 38);
  assert.strictEqual(derivedParking.departureRequired, true);
});

test('DepartureDeltaService - GR2 10-unit flats, 250m² restaurant, and SR1 erf threshold parking rules', () => {
  // 10-unit GR2 flats: 20 bays Standard, 13 bays PT1, 0 PT2
  const flatsStd = DepartureDeltaService.evaluateDepartures(VALID_SG26, 'GR2', {
    proposedHeightM: 15.0,
    proposedFloorFactor: 1.0,
    proposedCoveragePct: 60,
    proposedStreetSetbackM: 3.5,
    proposedCommonSetbackM: 3.0,
    expectedUnits: 10,
    proposedParkingBays: 10,
    proposedLandUseClass: 'flats',
    parkingZone: 'STANDARD',
  });
  const flatsStdParking = flatsStd.deltas.find((d) => d.dimension === 'PARKING');
  assert.strictEqual(flatsStdParking?.statutoryLimit, 20);
  assert.strictEqual(flatsStdParking?.deltaAbs, 10);
  assert.strictEqual(flatsStdParking?.departureRequired, true);

  const flatsPt1 = DepartureDeltaService.evaluateDepartures(VALID_SG26, 'GR2', {
    proposedHeightM: 15.0,
    proposedFloorFactor: 1.0,
    proposedCoveragePct: 60,
    proposedStreetSetbackM: 3.5,
    proposedCommonSetbackM: 3.0,
    expectedUnits: 10,
    proposedParkingBays: 10,
    proposedLandUseClass: 'flats',
    parkingZone: 'PT1',
  });
  const flatsPt1Parking = flatsPt1.deltas.find((d) => d.dimension === 'PARKING');
  assert.strictEqual(flatsPt1Parking?.statutoryLimit, 13);
  assert.strictEqual(flatsPt1Parking?.deltaAbs, 3);
  assert.strictEqual(flatsPt1Parking?.departureRequired, true);

  // 250m² restaurant: 20 bays Standard, 10 bays PT1
  const restStd = DepartureDeltaService.evaluateDepartures(VALID_SG26, 'GB1', {
    proposedHeightM: 10.0,
    proposedFloorFactor: 1.0,
    proposedCoveragePct: 50,
    proposedStreetSetbackM: 3.5,
    proposedCommonSetbackM: 3.0,
    proposedLandUseClass: 'restaurant',
    proposedGlaSqm: 250,
    parkingZone: 'STANDARD',
  });
  assert.strictEqual(
    restStd.deltas.find((d) => d.dimension === 'PARKING')?.statutoryLimit,
    20
  );

  const restPt1 = DepartureDeltaService.evaluateDepartures(VALID_SG26, 'GB1', {
    proposedHeightM: 10.0,
    proposedFloorFactor: 1.0,
    proposedCoveragePct: 50,
    proposedStreetSetbackM: 3.5,
    proposedCommonSetbackM: 3.0,
    proposedLandUseClass: 'restaurant',
    proposedGlaSqm: 250,
    parkingZone: 'PT1',
  });
  assert.strictEqual(
    restPt1.deltas.find((d) => d.dimension === 'PARKING')?.statutoryLimit,
    10
  );

  // SR1 dwelling house erf thresholds (<=350m² vs >350m²)
  const sr1Base: ProposedBuildingEnvelope = {
    proposedHeightM: 8.0,
    proposedFloorFactor: 0.5,
    proposedCoveragePct: 40,
    proposedStreetSetbackM: 3.5,
    proposedCommonSetbackM: 3.0,
    proposedLandUseClass: 'dwelling_house',
  };
  const sr1SmallStd = DepartureDeltaService.evaluateDepartures(
    VALID_SG26,
    'SR1',
    { ...sr1Base, parkingZone: 'STANDARD' },
    { areaSqm: 350 }
  );
  assert.strictEqual(
    sr1SmallStd.deltas.find((d) => d.dimension === 'PARKING')?.statutoryLimit,
    1
  );

  const sr1LargeStd = DepartureDeltaService.evaluateDepartures(
    VALID_SG26,
    'SR1',
    { ...sr1Base, parkingZone: 'STANDARD' },
    { areaSqm: 500 }
  );
  assert.strictEqual(
    sr1LargeStd.deltas.find((d) => d.dimension === 'PARKING')?.statutoryLimit,
    2
  );

  const sr1LargePt1 = DepartureDeltaService.evaluateDepartures(
    VALID_SG26,
    'SR1',
    { ...sr1Base, parkingZone: 'PT1' },
    { areaSqm: 500 }
  );
  assert.strictEqual(
    sr1LargePt1.deltas.find((d) => d.dimension === 'PARKING')?.statutoryLimit,
    1
  );

  const sr1LargePt2 = DepartureDeltaService.evaluateDepartures(
    VALID_SG26,
    'SR1',
    { ...sr1Base, parkingZone: 'PT2' },
    { areaSqm: 500 }
  );
  assert.strictEqual(
    sr1LargePt2.deltas.find((d) => d.dimension === 'PARKING')?.statutoryLimit,
    0
  );
});

test('DepartureDeltaService - emits zone-specific DMS height item citations across all 12 zones', () => {
  const expectedHeightItems: Record<string, string> = {
    SR1: 'Item 22',
    SR2: 'Item 27',
    GR1: 'Item 35',
    GR2: 'Item 41',
    GR4: 'Item 41',
    GB1: 'Item 61',
    GB4: 'Item 61',
    GB7: 'Item 61',
    MU1: 'Item 64',
    MU2: 'Item 64',
    GI1: 'Item 68',
    GI2: 'Item 68',
  };

  for (const [zoneCode, expectedItem] of Object.entries(expectedHeightItems)) {
    const result = DepartureDeltaService.evaluateDepartures(VALID_SG26, zoneCode, {
      proposedHeightM: 20,
      proposedFloorFactor: 1.0,
      proposedCoveragePct: 50,
      proposedStreetSetbackM: 3.5,
      proposedCommonSetbackM: 3.0,
    });
    const heightDelta = result.deltas.find((d) => d.dimension === 'HEIGHT');
    assert.ok(heightDelta, `Height delta missing for ${zoneCode}`);
    assert.ok(
      heightDelta.policyItem.includes(expectedItem),
      `Expected ${zoneCode} height policyItem to include ${expectedItem}, got "${heightDelta.policyItem}"`
    );
    if (!zoneCode.startsWith('GB')) {
      assert.ok(
        !heightDelta.policyItem.includes('Item 61'),
        `Non-GB zone ${zoneCode} must not cite Item 61`
      );
    }
  }
});

test('handleDepartureEvaluationRequest - supports optional proposedLandUseClass, proposedGlaSqm, and parkingZone', async () => {
  const res = responseCapture();
  await handleDepartureEvaluationRequest(
    {
      params: { sg26: VALID_SG26 },
      headers: { authorization: 'Bearer valid-token' },
      body: {
        zoneCode: 'GB1',
        proposal: {
          proposedHeightM: 12,
          proposedFloorFactor: 1.0,
          proposedCoveragePct: 80,
          proposedStreetSetbackM: 3.5,
          proposedCommonSetbackM: 3.0,
          proposedParkingBays: 2,
          proposedLandUseClass: 'office',
          proposedGlaSqm: 1000,
          parkingZone: 'STANDARD',
        },
      },
    },
    res,
    { verifyToken: async () => ({ uid: 'planner_1' }) }
  );

  assert.strictEqual(res.statusCode, 200);
  const parkingDelta = res.body?.data?.deltas?.find(
    (d: any) => d.dimension === 'PARKING'
  );
  assert.strictEqual(parkingDelta?.statutoryLimit, 40);
  assert.strictEqual(parkingDelta?.deltaAbs, 38);
  assert.strictEqual(
    parkingDelta?.policyItem,
    'CoCT MPBL Schedule 3 (DMS) Chapter 15, Item 137'
  );

  // Rejects invalid parkingZone
  const badZoneRes = responseCapture();
  await handleDepartureEvaluationRequest(
    {
      params: { sg26: VALID_SG26 },
      headers: { authorization: 'Bearer valid-token' },
      body: {
        zoneCode: 'GB1',
        proposal: { parkingZone: 'PT99' },
      },
    },
    badZoneRes,
    { verifyToken: async () => ({ uid: 'planner_1' }) }
  );
  assert.strictEqual(badZoneRes.statusCode, 400);
  assert.strictEqual(badZoneRes.body?.code, 'INVALID_SCENARIO_INPUT');
});
