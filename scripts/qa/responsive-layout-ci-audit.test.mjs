/**
 * ============================================================
 * FILE: scripts/qa/responsive-layout-ci-audit.test.mjs
 * PURPOSE:
 *   Unit tests for pure geometry, HUD overlap detection, synthetic CI auth
 *   token construction, and viewport/route matrix invariants in
 *   `scripts/qa/responsive-layout-ci-audit.mjs`.
 *
 * RESPONSIBILITIES:
 *   - Verify `rectsOverlap` and `findPairwiseOverlaps` boundary conditions
 *   - Verify `buildSyntheticAuthToken` produces a valid 3-segment base64url JWT
 *     with required custom claims (`role`, `tenantId`, `user_id`)
 *   - Verify required CI viewports (320px, 768px, 1024px, 200% zoom), 3D map
 *     mode, and authenticated `/app/*` routes remain covered in the matrix
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover`; guards the responsive CI harness.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./responsive-layout-ci-audit.mjs
 *
 * DATA FLOW:
 *   Input:  synthetic bounding boxes and claim payloads
 *   Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created alongside `scripts/qa/responsive-layout-ci-audit.mjs`.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_VIEWPORTS,
  HUD_VIEWPORTS,
  ZOOM_VIEWPORT,
  PUBLIC_LAYOUT_ROUTES,
  MAP_MODE_STATES,
  AUTH_APP_ROUTES,
  rectsOverlap,
  findPairwiseOverlaps,
  buildSyntheticAuthToken,
} from './responsive-layout-ci-audit.mjs';

test('rectsOverlap detects overlapping boxes and allows edge-touching boxes', () => {
  const a = { x: 10, y: 10, width: 100, height: 40 };
  const overlapping = { x: 100, y: 20, width: 50, height: 40 };
  const touchingRight = { x: 110, y: 10, width: 50, height: 40 };
  const separated = { x: 200, y: 10, width: 50, height: 40 };

  assert.equal(rectsOverlap(a, overlapping), true);
  assert.equal(rectsOverlap(a, touchingRight), false);
  assert.equal(rectsOverlap(a, separated), false);
});

test('findPairwiseOverlaps returns only colliding HUD zone pairs', () => {
  const overlaps = findPairwiseOverlaps({
    MapSearchZone: { x: 12, y: 64, width: 128, height: 44 },
    MapWorkbenchActions: { x: 164, y: 64, width: 144, height: 44 },
    UnifiedMapControlStack: { x: 230, y: 90, width: 78, height: 300 },
    GuestMapTip: null,
  });

  assert.equal(overlaps.length, 1);
  assert.equal(overlaps[0].a, 'MapWorkbenchActions');
  assert.equal(overlaps[0].b, 'UnifiedMapControlStack');
});

test('buildSyntheticAuthToken encodes standard_user and tenantId claims at runtime', () => {
  const token = buildSyntheticAuthToken({
    uid: 'ci-user-42',
    email: 'ci@capewise.test',
    role: 'standard_user',
    tenantId: 'tenant_ci_audit',
    nowSec: 1700000000,
  });

  const parts = token.split('.');
  assert.equal(parts.length, 3);
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  assert.equal(payload.user_id, 'ci-user-42');
  assert.equal(payload.sub, 'ci-user-42');
  assert.equal(payload.role, 'standard_user');
  assert.equal(payload.tenantId, 'tenant_ci_audit');
  assert.equal(payload.exp, 1700003600);
});

test('responsive CI matrix covers 320px, 768px, 1024px, 200% zoom, 3D map mode, and authenticated /app/* routes', () => {
  const widths = DEFAULT_VIEWPORTS.map((v) => v.width);
  assert.deepEqual(widths, [320, 768, 1024]);
  assert.ok(HUD_VIEWPORTS.some((v) => v.width === 1280));
  assert.equal(ZOOM_VIEWPORT.width, 1280);
  assert.ok(PUBLIC_LAYOUT_ROUTES.includes('/'));
  assert.ok(PUBLIC_LAYOUT_ROUTES.includes('/app/map'));
  assert.ok(MAP_MODE_STATES.some((m) => m.path.includes('view=3d')));
  assert.ok(AUTH_APP_ROUTES.includes('/app/dashboard'));
  assert.ok(AUTH_APP_ROUTES.every((r) => r.startsWith('/app/')));
});
