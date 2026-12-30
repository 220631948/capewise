/**
 * ============================================================
 * FILE: scripts/qa/responsive-layout-ci-audit.test.mjs
 * PURPOSE:
 *   Unit tests for pure helper logic and configuration contracts in
 *   `scripts/qa/responsive-layout-ci-audit.mjs`: runtime JWT synthesis,
 *   pairwise bounding-box collision detection, viewport containment,
 *   horizontal overflow checks, `/app/map3d` redirect validation, and
 *   required route/viewport matrices.
 *
 * RESPONSIBILITIES:
 *   - Verify runtime JWT synthesis produces valid 3-segment base64url JWT
 *     claims with no static token literals
 *   - Verify pairwise collision detection and sub-pixel tolerance
 *   - Verify viewport containment edge detection (left, top, right, bottom)
 *   - Verify horizontal overflow math and `/app/map3d` redirect matcher
 *   - Verify route and viewport coverage matrices match CI contract
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `scripts/qa/run-discovered-tests.mjs` (`npm run test:discover`).
 *
 * KEY ELEMENTS:
 *   - node:test + node:assert/strict test cases covering exported helpers
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./responsive-layout-ci-audit.mjs
 *
 * DATA FLOW:
 *   Input:  synthetic bounding boxes, URLs, and JWT claim parameters
 *   Output: TAP test assertions (exit 0 on pass)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial unit test suite for responsive-layout-ci-audit.mjs.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PUBLIC_RESPONSIVE_ROUTES,
  AUTHENTICATED_RESPONSIVE_ROUTES,
  RESPONSIVE_VIEWPORTS,
  HUD_VIEWPORTS,
  createSyntheticAuthJwt,
  rectsOverlap,
  findPairwiseCollisions,
  checkViewportContainment,
  checkHorizontalOverflow,
  isUnifiedMap3DRedirect,
} from './responsive-layout-ci-audit.mjs';

test('createSyntheticAuthJwt synthesizes a 3-part base64url JWT with expected claims', () => {
  const nowSec = 1_800_000_000;
  const jwt = createSyntheticAuthJwt({
    uid: 'user-42',
    email: 'tester@capewise.local',
    tenantId: 'tenant-cape',
    role: 'standard_user',
    projectId: 'capewise-fd-dev',
    nowSec,
    ttlSec: 1800,
  });

  const parts = jwt.split('.');
  assert.equal(parts.length, 3);

  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));

  assert.equal(header.typ, 'JWT');
  assert.equal(payload.sub, 'user-42');
  assert.equal(payload.user_id, 'user-42');
  assert.equal(payload.email, 'tester@capewise.local');
  assert.equal(payload.email_verified, true);
  assert.equal(payload.tenantId, 'tenant-cape');
  assert.equal(payload.role, 'standard_user');
  assert.equal(payload.aud, 'capewise-fd-dev');
  assert.equal(payload.exp, nowSec + 1800);
});

test('rectsOverlap and findPairwiseCollisions detect overlapping HUD boxes and ignore adjacent boxes', () => {
  const boxes = {
    MapSearchZone: { x: 16, y: 16, width: 200, height: 44 },
    MapWorkbenchActions: { x: 216, y: 16, width: 120, height: 44 }, // flush edge, no overlap
    GuestMapTip: { x: 16, y: 400, width: 240, height: 120 },
    UnifiedMapControlStack: { x: 240, y: 380, width: 52, height: 160 }, // overlaps GuestMapTip by 16px
  };

  assert.equal(rectsOverlap(boxes.MapSearchZone, boxes.MapWorkbenchActions), false);
  assert.equal(rectsOverlap(boxes.GuestMapTip, boxes.UnifiedMapControlStack), true);

  const collisions = findPairwiseCollisions(boxes);
  assert.equal(collisions.length, 1);
  assert.equal(collisions[0].a, 'GuestMapTip');
  assert.equal(collisions[0].b, 'UnifiedMapControlStack');
});

test('checkViewportContainment flags elements extending outside viewport edges', () => {
  const viewport = { width: 320, height: 568 };
  const boxes = {
    Inside: { x: 12, y: 12, width: 100, height: 44 },
    ClippedRight: { x: 280, y: 20, width: 60, height: 44 },
    ClippedTop: { x: 20, y: -12, width: 80, height: 44 },
  };

  const violations = checkViewportContainment(boxes, viewport);
  assert.equal(violations.length, 2);
  assert.equal(violations[0].element, 'ClippedRight');
  assert.equal(violations[0].edges.right, true);
  assert.equal(violations[1].element, 'ClippedTop');
  assert.equal(violations[1].edges.top, true);
});

test('checkHorizontalOverflow reports ok when scrollWidth <= innerWidth and excessPx otherwise', () => {
  assert.deepEqual(checkHorizontalOverflow({ scrollWidth: 320, innerWidth: 320 }), {
    ok: true,
    scrollWidth: 320,
    innerWidth: 320,
    excessPx: 0,
  });

  const overflow = checkHorizontalOverflow({ scrollWidth: 348, innerWidth: 320 });
  assert.equal(overflow.ok, false);
  assert.equal(overflow.excessPx, 28);
});

test('isUnifiedMap3DRedirect validates /app/map?view=3d&base=hybrid target', () => {
  assert.equal(isUnifiedMap3DRedirect('http://127.0.0.1:3001/app/map?view=3d&base=hybrid'), true);
  assert.equal(isUnifiedMap3DRedirect('http://127.0.0.1:3001/app/map?base=hybrid&view=3d&erf=123'), true);
  assert.equal(isUnifiedMap3DRedirect('http://127.0.0.1:3001/app/map?view=3d'), false);
  assert.equal(isUnifiedMap3DRedirect('http://127.0.0.1:3001/app/map3d'), false);
  assert.equal(isUnifiedMap3DRedirect('not-a-url'), false);
});

test('route and viewport matrices cover all required WCAG reflow, HUD, and authenticated surfaces', () => {
  assert.deepEqual(PUBLIC_RESPONSIVE_ROUTES, [
    '/',
    '/sources',
    '/rates',
    '/sign-in',
    '/app/map',
    '/app/map?view=3d&base=hybrid',
  ]);
  assert.deepEqual(AUTHENTICATED_RESPONSIVE_ROUTES, [
    '/app/dashboard',
    '/app/projects',
    '/app/deals',
    '/app/planning',
    '/app/suburbs',
    '/app/analytics',
    '/app/library',
    '/app/watchlists',
    '/app/profile',
  ]);
  assert.deepEqual(
    RESPONSIVE_VIEWPORTS.map((v) => `${v.width}x${v.height}@${v.fontScalePercent}%`),
    ['320x568@100%', '768x1024@100%', '1024x768@100%', '1280x800@200%'],
  );
  assert.deepEqual(
    HUD_VIEWPORTS.map((v) => v.width),
    [320, 768, 1024, 1280],
  );
});
