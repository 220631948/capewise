/**
 * ============================================================
 * FILE: scripts/pbi026.permit_rights_matrix.test.ts
 * PURPOSE:
 *   Test suite for PBI-026 / FEAT-PERM-001 (Land Use Permitting
 *   Rights Matrix under DMS 2015, Land Use Intent Search, and
 *   Tiered Guest / Authenticated Feasibility Evaluation).
 * RESPONSIBILITIES: Exercise rules, guest filtering, verified-principal resolution and input rejection.
 * ARCHITECTURE ROLE: Runtime regression suite executed by test:quality.
 * KEY ELEMENTS: Domain and request-handler behavioural tests.
 * DEPENDENCIES: node:test, node:assert/strict, PermitWise services and drawer components.
 * DATA FLOW: Synthetic cadastral requests and injected verifier results produce JSON assertions.
 * CHANGE NOTES:
 *   - 2026-10-27: Adds zoning fail-closed controls (absent / empty / whitespace query values
 *     must yield 400 MISSING_PARCEL_FACTS with no fabricated zone in the body) and confirms a
 *     store-supplied zone is honoured. The malformed-header case now supplies `zoning`
 *     explicitly: it previously reached 200 only because the handler defaulted a missing zone.
 *   - 2026-10-15: PBI-036 handover adds invalid-principal and malformed-header cases.
 * AI AGENT NOTES: Synthetic credentials only; these checks do not validate gazetted rules or tenancy.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  getDmsZoningRules,
  matchLandUseIntent,
  DMS_2015_RULES_MATRIX,
  type DmsZoneRules,
  type LandUseIntentMatch,
} from '../src/services/permitwise/dms2015RulesMatrix';
import {
  PermitFeasibilityService,
  filterForGuestView,
  handleZoningFeasibilityRequest,
  isValidSg26,
  type ZoningFeasibilityResponse,
} from '../src/services/permitwise/PermitFeasibilityService';

test('GET feasibility never grants full results for a verifier result without a valid uid', async (t) => {
  for (const principal of [null, {}, { uid: '' }, { uid: ' ' }, { uid: 7 }]) {
    await t.test(JSON.stringify(principal), async () => {
      let statusCode = 200;
      let body: any;
      await handleZoningFeasibilityRequest({
        params: { sg26: 'C01600070000102900000' }, headers: { authorization: 'Bearer opaque' },
      }, {
        status(code: number) { statusCode = code; return this; },
        json(payload: any) { body = payload; return this; },
      }, { verifyToken: async () => principal });
      assert.equal(statusCode, 401);
      assert.equal(body.code, 'UNAUTHENTICATED');
      assert.equal(body.primaryUses, undefined);
    });
  }
});

test('GET feasibility handles malformed header arrays as guest without a server error', async () => {
  let statusCode = 200;
  let body: any;
  await handleZoningFeasibilityRequest({
    params: { sg26: 'C01600070000102900000' }, headers: { authorization: ['Bearer opaque'] },
    query: { zoning: 'SR1' },
  }, {
    status(code: number) { statusCode = code; return this; },
    json(payload: any) { body = payload; return this; },
  });
  assert.equal(statusCode, 200);
  assert.equal(body.requiresAuthForFullMatrix, true);
  assert.equal(body.primaryUses.length, 3);
});



test('dms2015RulesMatrix - resolves statutory SR1 base zone rights correctly', () => {
  const sr1 = getDmsZoningRules('SR1');
  assert.ok(sr1, 'SR1 rules must exist');
  assert.strictEqual(sr1.code, 'SR1');
  assert.strictEqual(sr1.name, 'Single Residential 1: Conventional Housing');
  assert.strictEqual(sr1.category, 'RESIDENTIAL');

  // Primary Permitted Uses
  const primaryNames = sr1.primaryUses.map((u) => u.useName);
  assert.ok(primaryNames.includes('Dwelling house'), 'SR1 primary uses must include Dwelling house');
  assert.ok(primaryNames.includes('Private road'), 'SR1 primary uses must include Private road');
  assert.ok(primaryNames.includes('Home occupation'), 'SR1 primary uses must include Home occupation');

  // Additional Use Rights (DMS Item 21(b): second dwelling, 2019 third dwelling, 2025 SSRU)
  const additionalNames = sr1.additionalUses.map((u) => u.useName);
  assert.ok(additionalNames.includes('Second dwelling'), 'SR1 additional uses must include Second dwelling');
  assert.ok(additionalNames.includes('Third dwelling'), 'SR1 additional uses must include Third dwelling');
  assert.ok(additionalNames.includes('Small-scale rental units'), 'SR1 additional uses must include Small-scale rental units');
  assert.ok(additionalNames.includes('Bed and breakfast establishment'), 'SR1 additional uses must include Bed & breakfast');

  const secondDwelling = sr1.additionalUses.find((u) => u.useName === 'Second dwelling');
  assert.ok(secondDwelling?.sectionReference?.includes('Item 21(b)'), 'Second dwelling must reference DMS Item 21(b)');
  assert.ok(secondDwelling?.conditions?.some((c) => c.includes('Item 25A')), 'Second dwelling conditions must reference DMS Item 25A');
  assert.ok(!secondDwelling?.conditions?.some((c) => c.includes('MPBL §35')), 'Second dwelling must not cite fabricated MPBL §35');

  // Consent Uses
  const consentNames = sr1.consentUses.map((u) => u.useName);
  assert.ok(consentNames.includes('Place of instruction'), 'SR1 consent uses must include Place of instruction');
  assert.ok(consentNames.includes('Place of worship'), 'SR1 consent uses must include Place of worship');
  assert.ok(consentNames.includes('House shop'), 'SR1 consent uses must include House shop');
  assert.ok(consentNames.includes('Guest house'), 'SR1 consent uses must include Guest house');

  const placeOfInstruction = sr1.consentUses.find((u) => u.useName === 'Place of instruction');
  assert.strictEqual(placeOfInstruction?.applicationType, 'Section 42(i) Consent Use');
});

test('dms2015RulesMatrix - resolves GB1 (General Business 1) and GI1 (General Industrial 1)', () => {
  const gb1 = getDmsZoningRules('GB1');
  assert.ok(gb1, 'GB1 rules must exist');
  assert.strictEqual(gb1.category, 'COMMERCIAL');

  const gb1Primary = gb1.primaryUses.map((u) => u.useName);
  assert.ok(gb1Primary.includes('Business premises'), 'GB1 must include Business premises');
  assert.ok(gb1Primary.includes('Restaurant'), 'GB1 must include Restaurant');
  assert.ok(gb1Primary.includes('Place of instruction'), 'GB1 allows Place of instruction as Primary Right');

  const gi1 = getDmsZoningRules('GI1');
  assert.ok(gi1, 'GI1 rules must exist');
  assert.strictEqual(gi1.category, 'INDUSTRIAL');
  const gi1Primary = gi1.primaryUses.map((u) => u.useName);
  assert.ok(gi1Primary.includes('Industry'), 'GI1 must include Industry');
  assert.ok(gi1Primary.includes('Warehouse'), 'GI1 must include Warehouse');
});

test('dms2015RulesMatrix - handles unknown zoning codes with safe fallback', () => {
  const unknown = getDmsZoningRules('XYZ_INVALID');
  assert.ok(unknown, 'Must return fallback rules for invalid zone');
  assert.strictEqual(unknown.category, 'OTHER');
  assert.ok(unknown.statutoryNotice.includes('indicative'), 'Must include indicative notice');
});

test('matchLandUseIntent - maps natural language queries to statutory definitions', () => {
  // 1. Daycare in SR1 (Consent use) vs GB1 (Primary right)
  const daycareInSr1 = matchLandUseIntent('daycare', 'SR1');
  assert.ok(daycareInSr1, 'Daycare must match a statutory use');
  assert.strictEqual(daycareInSr1?.statutoryUseName, 'Place of instruction');
  assert.strictEqual(daycareInSr1?.regulatoryStatus, 'CONSENT_REQUIRED');
  assert.strictEqual(daycareInSr1?.applicationType, 'Section 42(i) Consent Use');

  const daycareInGb1 = matchLandUseIntent('daycare', 'GB1');
  assert.strictEqual(daycareInGb1?.regulatoryStatus, 'PRIMARY_RIGHT');

  // 2. Granny flat in SR1 (Additional use)
  const grannyFlat = matchLandUseIntent('granny flat', 'SR1');
  assert.strictEqual(grannyFlat?.statutoryUseName, 'Second dwelling');
  assert.strictEqual(grannyFlat?.regulatoryStatus, 'ADDITIONAL_USE');

  // 3. Restaurant in SR1 (Prohibited / requires rezoning) vs GB1 (Primary right)
  const restaurantInSr1 = matchLandUseIntent('restaurant', 'SR1');
  assert.strictEqual(restaurantInSr1?.regulatoryStatus, 'REZONING_REQUIRED');

  const restaurantInGb1 = matchLandUseIntent('restaurant', 'GB1');
  assert.strictEqual(restaurantInGb1?.regulatoryStatus, 'PRIMARY_RIGHT');

  // 4. Warehouse in SR1 (Prohibited) vs GI1 (Primary right)
  const warehouseInSr1 = matchLandUseIntent('warehouse', 'SR1');
  assert.strictEqual(warehouseInSr1?.regulatoryStatus, 'REZONING_REQUIRED');

  const warehouseInGi1 = matchLandUseIntent('warehouse', 'GI1');
  assert.strictEqual(warehouseInGi1?.regulatoryStatus, 'PRIMARY_RIGHT');
});

test('PermitFeasibilityService - evaluates full feasibility response for authenticated users', () => {
  const service = new PermitFeasibilityService();
  const response = service.evaluateZoningFeasibility({
    sg26: 'C01600070000102900000',
    zoningCode: 'SR1',
    erfNumber: 1029,
    allotmentArea: 'Retreat',
  });

  assert.strictEqual(response.sg26, 'C01600070000102900000');
  assert.strictEqual(response.erfNumber, 1029);
  assert.strictEqual(response.allotmentArea, 'Retreat');
  assert.strictEqual(response.baseZone.code, 'SR1');
  assert.strictEqual(response.baseZone.category, 'RESIDENTIAL');
  assert.ok(response.primaryUses.length >= 4, 'Should include primary uses');
  assert.ok(response.additionalUses.length >= 2, 'Should include additional uses');
  assert.ok(response.consentUses.length >= 4, 'Should include consent uses');
  assert.strictEqual(response.requiresAuthForFullMatrix, false);
  assert.ok(response.statutoryNotice.includes('DMS 2015'), 'Notice must cite DMS 2015');
});

test('filterForGuestView - restricts response for unauthenticated callers with bounded SR1 Second dwelling preview', () => {
  const service = new PermitFeasibilityService();
  const fullResponse = service.evaluateZoningFeasibility({
    sg26: 'C01600070000102900000',
    zoningCode: 'SR1',
    erfNumber: 1029,
    allotmentArea: 'Retreat',
  });

  const guestView = filterForGuestView(fullResponse);

  assert.strictEqual(guestView.sg26, 'C01600070000102900000');
  assert.strictEqual(guestView.primaryUses.length, 3, 'Guest view must cap primary uses to 3');
  assert.strictEqual(guestView.additionalUses.length, 1, 'SR1 guest view must include bounded Second dwelling additional use');
  assert.strictEqual(guestView.additionalUses[0].useName, 'Second dwelling');
  assert.strictEqual(guestView.consentUses.length, 0, 'Guest view must omit consent uses');
  assert.strictEqual(guestView.requiresAuthForFullMatrix, true);
  assert.ok(guestView.signUpCtaMessage?.includes('Sign in'), 'Guest view must have signup CTA');

  // SR2 keeps Second dwelling in top 3 primary uses and omits non-second-dwelling additional uses
  const sr2Full = service.evaluateZoningFeasibility({
    sg26: 'C01600070000103000000',
    zoningCode: 'SR2',
  });
  const sr2Guest = filterForGuestView(sr2Full);
  assert.strictEqual(sr2Guest.primaryUses.length, 3);
  assert.ok(sr2Guest.primaryUses.some((u) => u.useName === 'Second dwelling'));
  assert.strictEqual(sr2Guest.additionalUses.length, 0, 'SR2 guest view must omit House shop and Home child care');
  assert.strictEqual(sr2Guest.consentUses.length, 0);
  assert.strictEqual(sr2Guest.requiresAuthForFullMatrix, true);

  // Non-SR1/SR2 zones omit all additionalUses and consentUses
  const gb1Full = service.evaluateZoningFeasibility({
    sg26: 'C01600070000103100000',
    zoningCode: 'GB1',
  });
  const gb1Guest = filterForGuestView(gb1Full);
  assert.strictEqual(gb1Guest.primaryUses.length, 3);
  assert.strictEqual(gb1Guest.additionalUses.length, 0, 'Non-SR1/SR2 guest view must omit all additional uses');
  assert.strictEqual(gb1Guest.consentUses.length, 0);
  assert.strictEqual(gb1Guest.requiresAuthForFullMatrix, true);
});

test('isValidSg26 - validates South African cadastre SG26 identifiers', () => {
  assert.strictEqual(isValidSg26('C01600070000102900000'), true);
  assert.strictEqual(isValidSg26('C0160000000010290000000000'), true);
  assert.strictEqual(isValidSg26('invalid'), false);
  assert.strictEqual(isValidSg26('123'), false);
  assert.strictEqual(isValidSg26(''), false);
});

test('handleZoningFeasibilityRequest - returns guest view for unauthenticated request (HTTP 200)', async () => {
  const req = {
    params: { sg26: 'C01600070000102900000' },
    headers: {},
    query: { zoning: 'SR1' },
  };
  let statusCode = 200;
  let body: any = null;
  const res = {
    status(code: number) { statusCode = code; return this; },
    json(data: any) { body = data; return this; }
  };

  await handleZoningFeasibilityRequest(req as any, res as any);

  assert.strictEqual(statusCode, 200);
  assert.strictEqual(body.success, true);
  assert.strictEqual(body.baseZone.code, 'SR1');
  assert.strictEqual(body.primaryUses.length, 3, 'Guest view must cap primary uses to 3');
  assert.strictEqual(body.additionalUses.length, 1, 'SR1 guest view returns bounded Second dwelling additional use');
  assert.strictEqual(body.additionalUses[0].useName, 'Second dwelling');
  assert.strictEqual(body.consentUses.length, 0);
  assert.strictEqual(body.requiresAuthForFullMatrix, true);
  assert.ok(body.statutoryNotice.includes('DMS 2015'));
});

test('handleZoningFeasibilityRequest - returns full schedule for authenticated request (HTTP 200)', async () => {
  const req = {
    params: { sg26: 'C01600070000102900000' },
    headers: { authorization: 'Bearer mock-valid-token' },
    query: { zoning: 'SR1' },
  };
  let statusCode = 200;
  let body: any = null;
  const res = {
    status(code: number) { statusCode = code; return this; },
    json(data: any) { body = data; return this; }
  };

  const deps = {
    verifyToken: async (_token: string) => ({ uid: 'user-123', role: 'standard_user' }),
  };

  await handleZoningFeasibilityRequest(req as any, res as any, deps);

  assert.strictEqual(statusCode, 200);
  assert.strictEqual(body.success, true);
  assert.strictEqual(body.baseZone.code, 'SR1');
  assert.ok(body.primaryUses.length >= 4);
  assert.ok(body.additionalUses.length >= 2);
  assert.ok(body.consentUses.length >= 4);
  assert.strictEqual(body.requiresAuthForFullMatrix, false);
});

test('handleZoningFeasibilityRequest - returns guest tier when token passed without deps (fail-closed, no mock bypass)', async () => {
  const req = {
    params: { sg26: 'C01600070000102900000' },
    headers: { authorization: 'Bearer mock-test-token' },
    query: { zoning: 'SR1' },
  };
  let statusCode = 200;
  let body: any = null;
  const res = {
    status(code: number) { statusCode = code; return this; },
    json(data: any) { body = data; return this; }
  };

  // Calling without deps
  await handleZoningFeasibilityRequest(req as any, res as any);

  assert.strictEqual(statusCode, 200);
  assert.strictEqual(body.success, true);
  assert.strictEqual(body.requiresAuthForFullMatrix, true, 'Fail closed: must require auth if auth verification is unavailable');
  assert.strictEqual(body.primaryUses.length, 3, 'Guest view must cap primary uses to 3');
});

test('handleZoningFeasibilityRequest - rejects invalid SG26 code with HTTP 400', async () => {
  const req = {
    params: { sg26: 'INVALID_SHORT' },
    headers: {},
    query: {},
  };
  let statusCode = 200;
  let body: any = null;
  const res = {
    status(code: number) { statusCode = code; return this; },
    json(data: any) { body = data; return this; }
  };

  await handleZoningFeasibilityRequest(req as any, res as any);

  assert.strictEqual(statusCode, 400);
  assert.strictEqual(body.success, false);
  assert.strictEqual(body.code, 'INVALID_SG26_CODE');
});

test('handleZoningFeasibilityRequest - handles parcelsStore integration and header propagation', async () => {
  const req = {
    params: { sg26: 'C01600070000102900000' },
    headers: { authorization: 'Bearer valid-user-token' },
    query: {},
  };
  let statusCode = 200;
  let body: any = null;
  const res = {
    status(code: number) { statusCode = code; return this; },
    json(data: any) { body = data; return this; }
  };

  const parcelsStore = [
    {
      id: 'C01600070000102900000',
      sg26Code: 'C01600070000102900000',
      zoning: 'GB1',
      erfNumber: 1029,
      areaSqm: 850,
      suburb: 'Cape Town City Centre',
    },
  ];

  const deps = {
    verifyToken: async (_token: string) => ({ uid: 'user_456', role: 'standard_user' }),
    parcelsStore,
  };

  await handleZoningFeasibilityRequest(req as any, res as any, deps);

  assert.strictEqual(statusCode, 200);
  assert.strictEqual(body.success, true);
  assert.strictEqual(body.baseZone.code, 'GB1', 'Should resolve zoning from injected parcelsStore');
  assert.strictEqual(body.requiresAuthForFullMatrix, false);
  assert.ok(body.primaryUses.length >= 5);
});

test('ParcelPlanningTab - exports valid React component for planning drawer integration', async () => {
  const { ParcelPlanningTab } = await import('../src/components/planning/ParcelPlanningTab');
  assert.strictEqual(typeof ParcelPlanningTab, 'function', 'ParcelPlanningTab must export a valid component function');
});

test('PermitRightsMatrixView - exports valid component and verifies intent matching and statutory rules integration', async () => {
  const { PermitRightsMatrixView } = await import('../src/components/planning/permitwise/PermitRightsMatrixView');
  assert.strictEqual(typeof PermitRightsMatrixView, 'function', 'PermitRightsMatrixView must export a valid component function');

  // Behavioral verification of intent search and DMS 2015 rules integration
  const intentMatch = matchLandUseIntent('granny flat', 'SR1');
  assert.ok(intentMatch, 'matchLandUseIntent must resolve granny flat');
  assert.strictEqual(intentMatch?.statutoryUseName, 'Second dwelling');

  const rules = getDmsZoningRules('SR1');
  assert.ok(rules, 'getDmsZoningRules must return rules for SR1');
  const additionalNames = rules.additionalUses.map((u) => u.useName);
  assert.ok(additionalNames.includes('Second dwelling'), 'SR1 must include Second dwelling as additional permitted use');
});

test('GET feasibility rejects an unresolvable zoning code instead of fabricating SR1', async () => {
  const cases: Array<[string, any]> = [
    ['no zoning at all', {}],
    ['empty-string zoning must not be treated as supplied', { zoning: '' }],
    ['whitespace-only zoning', { zoning: '   ' }],
  ];
  for (const [label, query] of cases) {
    await test(label, async () => {
      let statusCode = 200;
      let body: any;
      await handleZoningFeasibilityRequest(
        { params: { sg26: 'C01600070000102900000' }, headers: {}, query },
        { status(code: number) { statusCode = code; return this; }, json(payload: any) { body = payload; return this; } },
        { parcelsStore: [] },
      );
      assert.equal(statusCode, 400);
      assert.equal(body.code, 'MISSING_PARCEL_FACTS');
      assert.ok(!JSON.stringify(body).includes('SR1'), 'a rejection must not leak a fabricated zone');
    });
  }
});

test('GET feasibility still resolves zoning from the parcel store when the caller omits it', async () => {
  let statusCode = 200;
  let body: any;
  await handleZoningFeasibilityRequest(
    { params: { sg26: 'C01600070000102900000' }, headers: {}, query: {} },
    { status(code: number) { statusCode = code; return this; }, json(payload: any) { body = payload; return this; } },
    { parcelsStore: [{ id: 'C01600070000102900000', erfNumber: '1029', zoning: 'GB1' }] },
  );
  assert.equal(statusCode, 200);
  assert.equal(body.baseZone.code, 'GB1', 'store-supplied zone must be honoured, not defaulted');
});

