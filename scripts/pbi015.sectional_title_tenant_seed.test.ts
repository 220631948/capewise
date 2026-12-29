/**
 * ============================================================
 * FILE: scripts/pbi015.sectional_title_tenant_seed.test.ts
 * PURPOSE:
 *   PBI-015 per-tenant demo seeding + live wiring contract tests.
 *   Covers seedDemoForTenant (idempotency, tenant isolation, PQ
 *   integrity, map-layer coordinate metadata) and the static wiring
 *   that makes the sandbox preview reachable in the browser
 *   (AuthContext seed-on-sign-in, MapPage scheme enrichment +
 *   SectionalUnitsLayer mount, SectionalUnitsTab event listener).
 *
 * VERIFICATION COVERAGE:
 *   1. seedDemoForTenant creates a tenant-owned scheme with 42 sections
 *   2. PQ sum of the seeded roster is exactly 1.0000
 *   3. Seeding is idempotent per tenant (same scheme id on repeat)
 *   4. Tenant A's scheme is invisible to tenant B (exact-match isolation)
 *   5. Per-tenant scheme numbers coexist without cross-tenant collision
 *   6. Seeded units carry renderable metadata.center coordinates
 *   7. The reserved 'system' tenant and blank ids get no per-tenant demo
 *   8. The 'system' pre-seed stays visible to system callers only
 *   9. upsertScheme still rejects the reserved 'system' tenant
 *   10. AuthContext seeds on claims.tenantId
 *   11. MapPage enriches the drawer feature and mounts the layer
 *   12. SectionalUnitsTab listens for 'capewise:unit-selected'
 *
 * DEPENDENCIES:
 *   - ../src/services/property/SectionalTitleStore
 *   - ../src/services/property/SectionalTitleIngestService (regression)
 *
 * DATA FLOW:
 *   Input: tenantId strings
 *   Output: tenant-scoped schemes + sections; static source assertions
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SectionalTitleStore,
  SEA_POINT_DEMO_ERF,
} from '../src/services/property/SectionalTitleStore.ts';
import { sectionalTitleStore } from '../src/services/property/SectionalTitleStore.ts';

const TENANT_A = 'tenant-seed-a';
const TENANT_B = 'tenant-seed-b';

const WC_MIN_LNG = 17.5;
const WC_MAX_LNG = 20.0;
const WC_MIN_LAT = -35.0;
const WC_MAX_LAT = -30.0;

describe('PBI-015: Per-Tenant Demo Seeding (C-2)', () => {
  let store: SectionalTitleStore;

  beforeEach(() => {
    store = new SectionalTitleStore();
  });

  it('1. seedDemoForTenant creates a tenant-owned scheme with 42 sections', () => {
    const scheme = store.seedDemoForTenant(TENANT_A);
    assert.ok(scheme);
    assert.equal(scheme.tenantId, TENANT_A);
    assert.equal(scheme.schemeNumber, 'SS 124/2018');
    assert.equal(scheme.parentErfId, SEA_POINT_DEMO_ERF);
    assert.equal(scheme.totalSections, 42);
    assert.equal(scheme.totalFloorAreaSqm, 3605.0);
    assert.equal(scheme.provenance, 'DEMO_FIXTURE_CADASTRE');
    const sections = store.getSectionsBySchemeId(scheme.id);
    assert.equal(sections.length, 42);
    assert.equal(sections[0].sectionNumber, 1);
    assert.equal(sections[41].sectionNumber, 42);
    const totalArea = sections.reduce((acc, s) => acc + s.floorAreaM2, 0);
    assert.equal(totalArea, 3605.0);
    assert.equal(
      sections[41].participationQuota.toFixed(4),
      (120.0 / 3605.0).toFixed(4),
      'penthouse PQ must match 120.0 / 3605.0 within 4-decimal rounding'
    );
  });

  it('2. PQ sum of the seeded roster is exactly 1.0000', () => {
    const scheme = store.seedDemoForTenant(TENANT_A);
    assert.ok(scheme);
    const sections = store.getSectionsBySchemeId(scheme.id);
    const pqSum = sections.reduce((acc, s) => acc + s.participationQuota, 0);
    assert.ok(
      Math.abs(pqSum - 1) < 0.00005,
      `PQ sum must equal 1.0000 (statutory STA 95/1986), got ${pqSum}`
    );
  });

  it('3. Seeding is idempotent per tenant (same scheme id on repeat)', () => {
    const first = store.seedDemoForTenant(TENANT_A);
    const second = store.seedDemoForTenant(TENANT_A);
    assert.ok(first && second);
    assert.equal(first.id, second.id);
    // A repeat seed must not duplicate sections.
    assert.equal(store.getSectionsBySchemeId(first.id).length, 42);
  });

  it('4. Tenant A scheme is invisible to tenant B (exact-match isolation)', () => {
    store.seedDemoForTenant(TENANT_A);
    const crossRead = store.getSchemeByParentErf(SEA_POINT_DEMO_ERF, TENANT_B);
    assert.equal(crossRead, null);
    const ownRead = store.getSchemeByParentErf(SEA_POINT_DEMO_ERF, TENANT_A);
    assert.ok(ownRead);
    assert.equal(ownRead.tenantId, TENANT_A);
  });

  it('5. Per-tenant scheme numbers coexist without cross-tenant collision', () => {
    store.seedDemoForTenant(TENANT_A);
    store.seedDemoForTenant(TENANT_B);
    const schemeA = store.getSchemeByNumber('SS 124/2018', TENANT_A);
    const schemeB = store.getSchemeByNumber('SS 124/2018', TENANT_B);
    assert.ok(schemeA);
    assert.ok(schemeB);
    assert.notEqual(schemeA.id, schemeB.id);
    assert.equal(schemeA.tenantId, TENANT_A);
    assert.equal(schemeB.tenantId, TENANT_B);
  });

  it('6. Seeded units carry renderable metadata.center coordinates', () => {
    const scheme = store.seedDemoForTenant(TENANT_A);
    assert.ok(scheme);
    const sections = store.getSectionsBySchemeId(scheme.id);
    const seen = new Set<string>();
    for (const section of sections) {
      const center = (section.metadata as { center?: [number, number] } | undefined)?.center;
      assert.ok(center, `section ${section.sectionNumber} must carry metadata.center`);
      const [lng, lat] = center;
      assert.ok(Number.isFinite(lng) && Number.isFinite(lat));
      assert.ok(!(lng === 0 && lat === 0), 'Null Island must be rejected');
      assert.ok(lng >= WC_MIN_LNG && lng <= WC_MAX_LNG, `lng ${lng} outside Western Cape bounds`);
      assert.ok(lat >= WC_MIN_LAT && lat <= WC_MAX_LAT, `lat ${lat} outside Western Cape bounds`);
      const key = `${lng.toFixed(6)},${lat.toFixed(6)}`;
      assert.ok(!seen.has(key), 'unit centers must be distinct so cluster breakout works');
      seen.add(key);
    }
  });

  it('7. The reserved system tenant and blank ids get no per-tenant demo', () => {
    assert.equal(store.seedDemoForTenant('system'), null);
    assert.equal(store.seedDemoForTenant(''), null);
    assert.equal(store.seedDemoForTenant('   '), null);
  });

  it("8. The 'system' pre-seed stays visible to system callers only", () => {
    const systemScheme = store.getSchemeByParentErf(SEA_POINT_DEMO_ERF, 'system');
    assert.ok(systemScheme);
    assert.equal(systemScheme.tenantId, 'system');
    assert.equal(store.getSchemeByParentErf(SEA_POINT_DEMO_ERF, TENANT_A), null);
  });

  it('9. upsertScheme still rejects the reserved system tenant', () => {
    assert.throws(
      () =>
        store.upsertScheme({
          id: 'x-1',
          schemeNumber: 'SS 999/9999',
          name: 'BAD',
          parentErfId: SEA_POINT_DEMO_ERF,
          totalSections: 1,
          totalFloorAreaSqm: 1,
          registrationDate: '2026-01-01',
          status: 'DRAFT',
          tenantId: 'system',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        }),
      /system/
    );
  });

  it('10. The module singleton is exported for client-side seeding', () => {
    assert.ok(sectionalTitleStore instanceof SectionalTitleStore);
    const scheme = sectionalTitleStore.seedDemoForTenant(TENANT_A);
    assert.ok(scheme);
    assert.equal(scheme.tenantId, TENANT_A);
  });
});

describe('PBI-015: Live Sandbox Wiring Contract (static source checks)', () => {
  const readRepoFile = (relativePath: string): string =>
    readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8');

  it('11. AuthContext seeds sectionalDemo for claims.tenantId exactly once per tenant', () => {
    const src = readRepoFile('src/contexts/AuthContext.tsx');
    assert.ok(
      src.includes("import { sectionalTitleStore } from '@/services/property/SectionalTitleStore'") ||
        src.includes("import('@/services/property/SectionalTitleStore')"),
      'AuthContext must import the sectional title store'
    );
    assert.ok(
      src.includes('sectionalTitleStore.seedDemoForTenant(tenantId)'),
      'AuthContext must call seedDemoForTenant on first tenant sign-in'
    );
    assert.ok(
      src.includes('seededSectionalDemoTenants'),
      'AuthContext must guard the seed once per tenant'
    );
    assert.ok(
      src.includes('isSectionalDemoSeedingEnabled'),
      'AuthContext must gate demo seeding behind explicit non-production demo flag'
    );
  });

  it('12. MapPage enriches the drawer feature and mounts SectionalUnitsLayer', () => {
    const src = readRepoFile('src/pages/app/MapPage.tsx');
    assert.ok(src.includes('sectionalSchemeRecord'), 'MapPage must resolve the scheme record');
    assert.ok(
      src.includes('sectionalTitleStore.getSchemeByParentErf('),
      'MapPage must resolve the scheme by parent erf for the signed-in tenant'
    );
    assert.ok(src.includes('feature={drawerFeature}'), 'drawer must receive the enriched feature');
    assert.ok(src.includes('<SectionalUnitsLayer'), 'MapPage must mount the sectional units layer');
    assert.ok(
      src.includes("setRightDrawerTab('scheme-units'"),
      'marker click must open the drawer on the Scheme Units tab'
    );
  });

  it("13. SectionalUnitsTab listens for 'capewise:unit-selected'", () => {
    const src = readRepoFile('src/components/map/drawer/SectionalUnitsTab.tsx');
    assert.ok(
      src.includes("window.addEventListener('capewise:unit-selected'"),
      'SectionalUnitsTab must listen for map marker selection events'
    );
    assert.ok(
      src.includes("window.removeEventListener('capewise:unit-selected'"),
      'SectionalUnitsTab must clean up the listener on unmount'
    );
  });
});