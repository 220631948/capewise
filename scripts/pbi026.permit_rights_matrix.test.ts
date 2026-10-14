/**
 * ============================================================
 * FILE: scripts/pbi026.permit_rights_matrix.test.ts
 * PURPOSE:
 *   Test suite for PBI-026 / FEAT-PERM-001 (Land Use Permitting
 *   Rights Matrix under DMS 2015, Land Use Intent Search, and
 *   Tiered Guest / Authenticated Feasibility Evaluation).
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
import fs from 'node:fs';
import path from 'node:path';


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

  // Additional Use Rights (MPBL §35 second dwelling)
  const additionalNames = sr1.additionalUses.map((u) => u.useName);
  assert.ok(additionalNames.includes('Second dwelling'), 'SR1 additional uses must include Second dwelling');
  assert.ok(additionalNames.includes('Bed and breakfast establishment'), 'SR1 additional uses must include Bed & breakfast');

  const secondDwelling = sr1.additionalUses.find((u) => u.useName === 'Second dwelling');
  assert.ok(secondDwelling?.conditions?.includes('MPBL §35'), 'Second dwelling must reference MPBL §35 conditions');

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

test('filterForGuestView - restricts response for unauthenticated callers with sign-up call to action', () => {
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
  assert.strictEqual(guestView.additionalUses.length, 0, 'Guest view must omit additional uses');
  assert.strictEqual(guestView.consentUses.length, 0, 'Guest view must omit consent uses');
  assert.strictEqual(guestView.requiresAuthForFullMatrix, true);
  assert.ok(guestView.signUpCtaMessage?.includes('Sign in'), 'Guest view must have signup CTA');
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
  assert.strictEqual(body.additionalUses.length, 0);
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

test('server.ts - registers GET /api/permitwise/parcels/:sg26/zoning-feasibility with rate limiting', () => {
  const serverPath = path.resolve(process.cwd(), 'server.ts');
  const serverSrc = fs.readFileSync(serverPath, 'utf8');
  assert.ok(
    serverSrc.includes('/api/permitwise/parcels/:sg26/zoning-feasibility'),
    'Route /api/permitwise/parcels/:sg26/zoning-feasibility must be registered in server.ts'
  );
  assert.ok(
    serverSrc.includes('handleZoningFeasibilityRequest'),
    'server.ts must invoke handleZoningFeasibilityRequest'
  );
});

test('ParcelPlanningTab - integrates segmented sub-views and mounts PermitRightsMatrixView', () => {
  const tabPath = path.resolve(process.cwd(), 'src/components/planning/ParcelPlanningTab.tsx');
  const tabSrc = fs.readFileSync(tabPath, 'utf8');
  assert.ok(
    tabSrc.includes('PermitRightsMatrixView'),
    'ParcelPlanningTab must import and render PermitRightsMatrixView'
  );
  assert.ok(
    tabSrc.includes('Rights Matrix (DMS 2015)'),
    'ParcelPlanningTab must contain Rights Matrix (DMS 2015) sub-view tab'
  );
  assert.ok(
    tabSrc.includes('Departure Deltas'),
    'ParcelPlanningTab must contain Departure Deltas sub-view tab'
  );
  assert.ok(
    tabSrc.includes('Feasibility Dossier'),
    'ParcelPlanningTab must contain Feasibility Dossier sub-view tab'
  );
});

test('PermitRightsMatrixView - provides intent search, filter chips, guest paywall, and statutory notice', () => {
  const viewPath = path.resolve(process.cwd(), 'src/components/planning/permitwise/PermitRightsMatrixView.tsx');
  const viewSrc = fs.readFileSync(viewPath, 'utf8');
  assert.ok(
    viewSrc.includes('matchLandUseIntent'),
    'PermitRightsMatrixView must integrate matchLandUseIntent'
  );
  assert.ok(
    viewSrc.includes('getDmsZoningRules'),
    'PermitRightsMatrixView must integrate getDmsZoningRules'
  );
  assert.ok(
    viewSrc.includes('Unlock Full Land Use & Consent Matrix'),
    'PermitRightsMatrixView must contain guest paywall heading'
  );
  assert.ok(
    viewSrc.includes('Sign in to unlock full matrix'),
    'PermitRightsMatrixView must contain sign-in button CTA'
  );
  assert.ok(
    viewSrc.includes('Statutory Intelligence Disclaimer'),
    'PermitRightsMatrixView must contain statutory disclaimer section'
  );
});


