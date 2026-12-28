/**
 * ============================================================
 * FILE: src/config/__tests__/appRouteTitles.unit.test.ts
 * PURPOSE:
 *   Runtime unit tests for `APP_ROUTE_TITLES`, `resolveAppRouteTitle`, and
 *   `formatAppTitle` (WCAG 2.2 SC 2.4.2). Route-mounting parity and
 *   `useRouteMeta` coverage are enforced by the ESLint AST rule
 *   `custom-rules/require-route-meta-and-title`.
 *
 * RESPONSIBILITIES:
 *   - Verify every APP_ROUTE_TITLES entry is unique, non-empty, and front-loaded
 *   - Verify static-before-param precedence, trailing slashes, and fallback
 *   - Verify formatAppTitle appends the CapeWise GIS suffix without duplication
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe unit test (`npm run test:discover`).
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  APP_FALLBACK_TITLE,
  APP_ROUTE_TITLES,
  APP_TITLE_SUFFIX,
  formatAppTitle,
  resolveAppRouteTitle,
} from '@/config/appRouteTitles';
import { APP_ROUTE_TABLE } from '@/config/appRouteTable';

function materializePattern(pattern: string): string {
  return pattern.replace(/:([A-Za-z0-9_]+)/g, (_, paramName: string) => `sample-${paramName}`);
}

test('APP_ROUTE_TITLES entries are unique, non-empty, and front-loaded', () => {
  const seenPatterns = new Set<string>();
  const seenTitles = new Set<string>();

  for (const entry of APP_ROUTE_TITLES) {
    assert.ok(entry.pattern.startsWith('/app/'), `Pattern must start with /app/: ${entry.pattern}`);
    assert.ok(!seenPatterns.has(entry.pattern), `Duplicate pattern in APP_ROUTE_TITLES: ${entry.pattern}`);
    seenPatterns.add(entry.pattern);

    const trimmed = entry.title.trim();
    assert.ok(trimmed.length > 0, `Empty title for pattern ${entry.pattern}`);
    assert.ok(
      !trimmed.startsWith('CapeWise'),
      `Title for ${entry.pattern} should be front-loaded with page topic, not site name: "${trimmed}"`,
    );
    assert.ok(!seenTitles.has(trimmed), `Duplicate title "${trimmed}" for pattern ${entry.pattern}`);
    seenTitles.add(trimmed);
  }
});

test('every non-redirect APP_ROUTE_TABLE entry resolves to a non-fallback title', () => {
  for (const route of APP_ROUTE_TABLE) {
    if (route.disposition === 'redirect') continue;
    const samplePath = materializePattern(route.fullPath);
    const resolved = resolveAppRouteTitle(samplePath);
    assert.notStrictEqual(
      resolved,
      APP_FALLBACK_TITLE,
      `Route ${route.fullPath} (sample ${samplePath}) fell back to default title`,
    );
  }
});

test('resolveAppRouteTitle handles static-vs-param precedence, trailing slashes, and fallback', () => {
  assert.strictEqual(resolveAppRouteTitle('/app/map'), 'Map');
  assert.strictEqual(resolveAppRouteTitle('/app/map/'), 'Map');
  assert.strictEqual(resolveAppRouteTitle('/app/map3d'), '3D Map');
  assert.strictEqual(resolveAppRouteTitle('/app/team/invite'), 'Invite Team Member');
  assert.strictEqual(resolveAppRouteTitle('/app/team/user-42/edit'), 'Edit Team Member');
  assert.strictEqual(resolveAppRouteTitle('/app/roles/new'), 'New Role');
  assert.strictEqual(resolveAppRouteTitle('/app/roles/role-7/edit'), 'Edit Role');
  assert.strictEqual(resolveAppRouteTitle('/app/parcel/cct-104958'), 'Parcel Details');
  assert.strictEqual(resolveAppRouteTitle('/app/projects/proj-99'), 'Project Details');
  assert.strictEqual(resolveAppRouteTitle('/app/areas/cbd-precinct'), 'Area Analysis');
  assert.strictEqual(resolveAppRouteTitle('/app/unmapped-unknown-route'), APP_FALLBACK_TITLE);
});

test('formatAppTitle appends CapeWise GIS suffix cleanly without duplication', () => {
  assert.strictEqual(formatAppTitle('Map'), `Map — ${APP_TITLE_SUFFIX}`);
  assert.strictEqual(
    formatAppTitle(`Map — ${APP_TITLE_SUFFIX}`),
    `Map — ${APP_TITLE_SUFFIX}`,
  );
  assert.strictEqual(
    formatAppTitle('   '),
    `${APP_FALLBACK_TITLE} — ${APP_TITLE_SUFFIX}`,
  );
});
