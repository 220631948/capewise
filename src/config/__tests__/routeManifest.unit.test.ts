/**
 * ============================================================
 * FILE: src/config/__tests__/routeManifest.unit.test.ts
 * PURPOSE:
 *   Automated verification suite ensuring src/App.tsx, CollapsibleSidebar,
 *   OmniSearchPalette, and route_inventory.json stay strictly synchronized
 *   with src/config/routeManifest.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify every mounted /app/* route in src/App.tsx exists in APP_ROUTE_MANIFEST
 *   - Verify all 7 previously orphaned routes are reachable in sidebar & Cmd+K
 *   - Verify duplicate aliases redirect cleanly to canonical targets
 *   - Verify strict role-based filtering in sidebar and Cmd+K search
 *   - Verify zero duplicate icons across all sidebar and utility nav items
 *   - Verify route_inventory.json matches APP_ROUTE_MANIFEST with zero drift
 *
 * ARCHITECTURE ROLE:
 *   Regression gate preventing orphaned workspace pages, icon collisions,
 *   and route manifest/inventory drift on every build.
 *
 * KEY ELEMENTS:
 *   - APP_ROUTE_MANIFEST, BOTTOM_UTILITY_NAV_ITEMS
 *   - getSidebarGroups, searchManifestRoutes, canAccessManifestRoute
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/config/routeManifest
 *
 * DATA FLOW:
 *   Input: route manifest exports, src/App.tsx source, route_inventory.json
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Updated redirect, readiness-helper, and guest search assertions
 *     after converting /app/services/arrears into a hidden redirect alias targeting
 *     /app/services/billing.
 *   - 2026-12-25: Updated navigation assertions to verify /app/solar is hidden
 *     from default sidebar and OmniSearch and surfaces only when solarPreviewEnabled
 *     is active, while keeping /app/solar mounted and its icon unique.
 *   - 2026-12-21: Initial route manifest parity, orphan coverage, redirect,
 *     role-gating, icon uniqueness, and inventory sync test suite.
 *
 * AI AGENT NOTES:
 *   - Do not weaken assertions to hide missing routes or duplicate icons.
 * ============================================================
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { APP_ROUTE_TABLE, PUBLIC_TOOL_ROUTE_TABLE } from '../appRouteTable';
import {
  PUBLIC_TOOL_CATALOG,
  PUBLIC_TOOL_ROUTES,
  getReadyPublicExplorerRoutes,
} from '../publicNavCatalog';
import {
  APP_ROUTE_MANIFEST,
  APP_ROUTE_MANIFEST_BY_PATH,
  BOTTOM_UTILITY_NAV_ITEMS,
  PUBLIC_TOOL_MANIFEST,
  UNIFIED_ROUTE_MANIFEST,
  getMapRailQuickJumps,
  getSidebarGroups,
  isArrearsDatasetReady,
  isMunicipalArrearsServiceReady,
  searchManifestRoutes,
} from '../routeManifest';
import { getPublicNavReadiness, isPublicMunicipalArrearsReady } from '../publicNavReadiness';
import { CCT_OPEN_DATA_CONFIG } from '../cctOpenDataConfig';
import { layerDataRights } from '@/registry/mapLayerRegistry';

const REPO_ROOT = path.resolve(process.cwd());

const PREVIOUSLY_ORPHANED_DEFAULT_NAV_ROUTES = [
  '/app/tasks',
  '/app/planning/wizard',
  '/app/import',
  '/app/workspaces',
  '/app/heritage',
  '/app/suburbs',
] as const;

const ALL_PUBLIC_TOOLS = [
  '/rates',
  '/second-dwelling',
  '/micro-developer',
  '/str-screener',
  '/hospitality-screener',
  '/liquor-screener',
  '/water-resilience',
  '/semigration-screener',
  '/cad-preview',
  '/sell-ready',
  '/developers',
  '/wayleave-screener',
  '/inclusionary-housing',
  '/verify',
] as const;

describe('Unified Route Manifest (src/config/routeManifest.ts)', () => {
  it('mounts every non-redirect manifest route in src/App.tsx and keeps App.tsx driven by APP_ROUTE_MANIFEST', () => {
    const appSource = fs.readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');

    assert.ok(
      appSource.includes("from '@/config/appRouteTable'"),
      'src/App.tsx must import APP_ROUTE_TABLE from @/config/appRouteTable to keep workspace icons out of the landing bundle',
    );
    assert.ok(
      !appSource.includes("from '@/config/routeManifest'"),
      'src/App.tsx must not statically import @/config/routeManifest (keeps 40+ Lucide icons out of eager landing chunk)',
    );
    assert.ok(
      appSource.includes('PUBLIC_APP_ROUTES.map') && appSource.includes('PROTECTED_APP_ROUTES.map'),
      'src/App.tsx must render /app/* routes from APP_ROUTE_TABLE',
    );

    // Enforce strict 1:1 parity between lightweight APP_ROUTE_TABLE and full APP_ROUTE_MANIFEST
    assert.deepStrictEqual(
      APP_ROUTE_TABLE.map((r) => ({
        path: r.path,
        fullPath: r.fullPath,
        canonicalTarget: r.canonicalTarget,
        disposition: r.disposition,
        guard: r.guard,
        allowedRoles: r.allowedRoles ? [...r.allowedRoles] : undefined,
        redirectTo: r.redirectTo,
      })),
      APP_ROUTE_MANIFEST.map((r) => ({
        path: r.path,
        fullPath: r.fullPath,
        canonicalTarget: r.canonicalTarget,
        disposition: r.disposition,
        guard: r.guard,
        allowedRoles: r.allowedRoles ? [...r.allowedRoles] : undefined,
        redirectTo: r.redirectTo,
      })),
      'APP_ROUTE_TABLE and APP_ROUTE_MANIFEST must stay strictly synchronized',
    );

    // Extract keys in APP_ROUTE_COMPONENTS from src/App.tsx
    const componentsBlockMatch = appSource.match(
      /const APP_ROUTE_COMPONENTS:[\s\S]*?=\s*\{([\s\S]*?)\};/,
    );
    assert.ok(componentsBlockMatch, 'APP_ROUTE_COMPONENTS map must exist in src/App.tsx');
    const componentKeys = new Set<string>();
    for (const m of componentsBlockMatch[1].matchAll(/(?:['"]([^'"]+)['"]|([a-zA-Z0-9_]+))\s*:/g)) {
      const key = m[1] || m[2];
      if (key) componentKeys.add(key);
    }

    // Every non-redirect entry in APP_ROUTE_MANIFEST must have a component binding
    for (const entry of APP_ROUTE_MANIFEST) {
      assert.ok(
        entry.disposition === 'nav' || entry.disposition === 'subroute' || entry.disposition === 'redirect',
        `Route ${entry.fullPath} must have a valid disposition`,
      );
      if (entry.disposition === 'redirect') {
        assert.ok(
          entry.redirectTo && entry.redirectTo.startsWith('/app/'),
          `Redirect route ${entry.fullPath} must declare an absolute /app/* redirectTo target`,
        );
      } else {
        assert.ok(
          componentKeys.has(entry.path),
          `Non-redirect manifest route "${entry.path}" (${entry.fullPath}) is missing from APP_ROUTE_COMPONENTS in src/App.tsx`,
        );
      }
    }

    // Every component key in src/App.tsx must exist in APP_ROUTE_MANIFEST
    for (const key of componentKeys) {
      assert.ok(
        Boolean(APP_ROUTE_MANIFEST_BY_PATH[key]),
        `Mounted route key "${key}" in src/App.tsx is missing from APP_ROUTE_MANIFEST`,
      );
    }

    // Verify no duplicate paths in manifest
    const paths = APP_ROUTE_MANIFEST.map((r) => r.path);
    assert.strictEqual(new Set(paths).size, paths.length, 'APP_ROUTE_MANIFEST must not contain duplicate paths');
  });

  it('exposes operational previously orphaned routes by default and gates /app/solar behind the solar preview flag', () => {
    const standardAccess = {
      isAuthenticated: true,
      claims: { role: 'standard_user' },
      isSuperAdmin: false,
      isTenantAdmin: false,
    };
    const tenantAdminAccess = {
      isAuthenticated: true,
      claims: { role: 'tenant_admin' },
      isSuperAdmin: false,
      isTenantAdmin: true,
    };

    const tenantAdminSidebarPaths = new Set(
      getSidebarGroups(tenantAdminAccess, 'general').flatMap((g) => g.items.map((i) => i.fullPath)),
    );
    const tenantAdminSearchPaths = new Set(
      searchManifestRoutes('', tenantAdminAccess).map((r) => r.fullPath),
    );

    for (const routePath of PREVIOUSLY_ORPHANED_DEFAULT_NAV_ROUTES) {
      assert.ok(
        tenantAdminSidebarPaths.has(routePath),
        `Previously orphaned route ${routePath} must appear in sidebar for authorized users`,
      );
      assert.ok(
        tenantAdminSearchPaths.has(routePath),
        `Previously orphaned route ${routePath} must appear in Cmd+K search for authorized users`,
      );
    }

    // /app/solar must be hidden from default sidebar and OmniSearch
    assert.ok(!tenantAdminSidebarPaths.has('/app/solar'), '/app/solar must be hidden from default sidebar');
    assert.ok(!tenantAdminSearchPaths.has('/app/solar'), '/app/solar must be hidden from default Cmd+K search');

    // Standard users should reach the 5 non-admin operational routes, NOT /app/workspaces or /app/solar
    const standardSidebarPaths = new Set(
      getSidebarGroups(standardAccess, 'general').flatMap((g) => g.items.map((i) => i.fullPath)),
    );
    const standardSearchPaths = new Set(
      searchManifestRoutes('', standardAccess).map((r) => r.fullPath),
    );
    for (const routePath of PREVIOUSLY_ORPHANED_DEFAULT_NAV_ROUTES) {
      if (routePath === '/app/workspaces') {
        assert.ok(!standardSidebarPaths.has(routePath), '/app/workspaces must not be exposed to standard_user in sidebar');
        assert.ok(!standardSearchPaths.has(routePath), '/app/workspaces must not be exposed to standard_user in Cmd+K');
      } else {
        assert.ok(standardSidebarPaths.has(routePath), `${routePath} must appear in sidebar for standard_user`);
        assert.ok(standardSearchPaths.has(routePath), `${routePath} must appear in Cmd+K for standard_user`);
      }
    }
    assert.ok(!standardSidebarPaths.has('/app/solar'), '/app/solar must be hidden from default sidebar for standard_user');
    assert.ok(!standardSearchPaths.has('/app/solar'), '/app/solar must be hidden from default Cmd+K for standard_user');
    assert.strictEqual(searchManifestRoutes('Solar', standardAccess).length, 0, 'Solar search must return no results by default');

    // Enabling the solar preview flag surfaces /app/solar in Spatial sidebar and Cmd+K search
    const solarPreviewAccess = { ...standardAccess, solarPreviewEnabled: true };
    const previewSpatialGroup = getSidebarGroups(solarPreviewAccess, 'general').find((g) => g.key === 'spatial');
    assert.ok(
      previewSpatialGroup?.items.some((item) => item.fullPath === '/app/solar'),
      '/app/solar must appear in the Spatial sidebar group when solarPreviewEnabled is true',
    );
    assert.strictEqual(
      searchManifestRoutes('Solar', solarPreviewAccess)[0]?.fullPath,
      '/app/solar',
      'Solar search must return /app/solar when solarPreviewEnabled is true',
    );

    // Keyword search spot-checks matching user scenarios
    assert.strictEqual(searchManifestRoutes('Heritage', standardAccess)[0]?.fullPath, '/app/heritage');
    assert.strictEqual(searchManifestRoutes('Workspaces', tenantAdminAccess)[0]?.fullPath, '/app/workspaces');
    assert.strictEqual(searchManifestRoutes('Rezoning', standardAccess)[0]?.fullPath, '/app/planning/wizard');
    // Experimental statutory pre-screeners live in 'lab' with Preview badges;
    // Heritage & Environmental and Valuation Appeals live in primary 'spatial' navigation.
    assert.strictEqual(APP_ROUTE_MANIFEST_BY_PATH['planning/wizard']?.navGroup, 'lab');
    assert.strictEqual(APP_ROUTE_MANIFEST_BY_PATH['planning/wizard']?.badge, 'Preview');
    assert.strictEqual(APP_ROUTE_MANIFEST_BY_PATH['heritage']?.navGroup, 'spatial');
    assert.strictEqual(APP_ROUTE_MANIFEST_BY_PATH['heritage']?.guard, 'public');
    assert.strictEqual(APP_ROUTE_MANIFEST_BY_PATH['heritage']?.badge, undefined);
    assert.strictEqual(APP_ROUTE_MANIFEST_BY_PATH['appeals']?.navGroup, 'spatial');
  });

  it('redirects duplicate legacy aliases cleanly to canonical paths', () => {
    const rezoningAlias = APP_ROUTE_MANIFEST_BY_PATH['rezoning-wizard'];
    assert.ok(rezoningAlias, 'rezoning-wizard alias must exist in manifest');
    assert.strictEqual(rezoningAlias.disposition, 'redirect');
    assert.strictEqual(rezoningAlias.canonicalTarget, '/app/planning/wizard');
    assert.strictEqual(rezoningAlias.redirectTo, '/app/planning/wizard');

    const adminWorkspacesAlias = APP_ROUTE_MANIFEST_BY_PATH['admin-workspaces'];
    assert.ok(adminWorkspacesAlias, 'admin-workspaces alias must exist in manifest');
    assert.strictEqual(adminWorkspacesAlias.disposition, 'redirect');
    assert.strictEqual(adminWorkspacesAlias.canonicalTarget, '/app/workspaces');
    assert.strictEqual(adminWorkspacesAlias.redirectTo, '/app/workspaces');

    const areasAlias = APP_ROUTE_MANIFEST_BY_PATH['areas'];
    assert.ok(areasAlias, 'areas alias must exist in manifest');
    assert.strictEqual(areasAlias.disposition, 'redirect');
    assert.strictEqual(areasAlias.canonicalTarget, '/app/suburbs');
    assert.strictEqual(areasAlias.redirectTo, '/app/suburbs');
    assert.strictEqual(areasAlias.showInSidebar, false);
    assert.strictEqual(areasAlias.searchable, false);

    const arrearsAlias = APP_ROUTE_MANIFEST_BY_PATH['services/arrears'];
    assert.ok(arrearsAlias, 'services/arrears alias must exist in manifest');
    assert.strictEqual(arrearsAlias.disposition, 'redirect');
    assert.strictEqual(arrearsAlias.canonicalTarget, '/app/services/billing');
    assert.strictEqual(arrearsAlias.redirectTo, '/app/services/billing');
    assert.strictEqual(arrearsAlias.guard, 'public');
    assert.strictEqual(arrearsAlias.showInSidebar, false);
    assert.strictEqual(arrearsAlias.searchable, false);

    const standardAccess = {
      isAuthenticated: true,
      claims: { role: 'standard_user' },
      isSuperAdmin: false,
      isTenantAdmin: false,
    };
    const allRoleContexts = [
      { isAuthenticated: false },
      standardAccess,
      {
        isAuthenticated: true,
        claims: { role: 'tenant_admin' },
        isSuperAdmin: false,
        isTenantAdmin: true,
      },
      {
        isAuthenticated: true,
        claims: { role: 'super_admin' },
        isSuperAdmin: true,
        isTenantAdmin: false,
      },
    ];
    for (const ctx of allRoleContexts) {
      const sidebarPaths = getSidebarGroups(ctx, 'general').flatMap((g) => g.items.map((i) => i.fullPath));
      assert.ok(
        !sidebarPaths.includes('/app/services/arrears'),
        'sidebar must exclude /app/services/arrears for all roles',
      );
      const searchPaths = searchManifestRoutes('', ctx).map((r) => r.fullPath);
      assert.ok(
        !searchPaths.includes('/app/services/arrears'),
        'command search must exclude /app/services/arrears for all roles',
      );
      assert.ok(
        !searchManifestRoutes('arrears', ctx).some((r) => r.fullPath === '/app/services/arrears'),
        'arrears query must not return /app/services/arrears for any role',
      );
    }

    const spatialGroup = getSidebarGroups(standardAccess, 'general').find((g) => g.key === 'spatial');
    const spatialPaths = spatialGroup?.items.map((i) => i.fullPath) ?? [];
    const servicesGroup = getSidebarGroups(standardAccess, 'general').find((g) => g.key === 'services');
    const servicesPaths = servicesGroup?.items.map((i) => i.fullPath) ?? [];
    assert.ok(spatialPaths.includes('/app/suburbs'), 'spatial sidebar group must include /app/suburbs');
    assert.ok(servicesPaths.includes('/app/services/billing'), 'services sidebar group must include /app/services/billing');
    assert.ok(servicesPaths.includes('/app/services/valuations'), 'services sidebar group must include /app/services/valuations');
    assert.ok(!spatialPaths.includes('/app/areas'), 'spatial sidebar group must not include /app/areas');
    assert.ok(!spatialPaths.includes('/app/services/arrears'), 'spatial sidebar group must not include /app/services/arrears');
    assert.ok(!servicesPaths.includes('/app/services/arrears'), 'services sidebar group must not include /app/services/arrears');
    assert.strictEqual(searchManifestRoutes('areas', standardAccess)[0]?.fullPath, '/app/suburbs');
    assert.strictEqual(searchManifestRoutes('precincts', standardAccess)[0]?.fullPath, '/app/suburbs');
  });

  it('guarantees every sidebar item and bottom utility link uses a unique icon', () => {
    const seen = new Map<string, string>();

    for (const entry of UNIFIED_ROUTE_MANIFEST) {
      if (!entry.showInSidebar && !entry.previewFlag) continue;
      const existing = seen.get(entry.iconName);
      assert.strictEqual(
        existing,
        undefined,
        `Duplicate sidebar icon "${entry.iconName}" shared by ${existing} and ${entry.fullPath}`,
      );
      seen.set(entry.iconName, entry.fullPath);
    }

    for (const util of BOTTOM_UTILITY_NAV_ITEMS) {
      const existing = seen.get(util.iconName);
      assert.strictEqual(
        existing,
        undefined,
        `Duplicate bottom utility icon "${util.iconName}" shared by ${existing} and ${util.to}`,
      );
      seen.set(util.iconName, util.to);
    }
  });

  it('splits Spatial & Planning (<= 6 default items), Municipal Services, and Public Tools, and indexes public tools in search', () => {
    const standardAccess = {
      isAuthenticated: true,
      claims: { role: 'standard_user' },
      isSuperAdmin: false,
      isTenantAdmin: false,
    };
    const guestAccess = { isAuthenticated: false };

    for (const access of [guestAccess, standardAccess]) {
      const groups = getSidebarGroups(access, 'general');
      const spatial = groups.find((g) => g.key === 'spatial');
      const services = groups.find((g) => g.key === 'services');
      const publicTools = groups.find((g) => g.key === 'publictools');

      assert.ok(spatial, 'Spatial & Planning group must be present');
      assert.ok(
        spatial.items.length <= 6,
        `Spatial & Planning must have <= 6 default items, got ${spatial.items.length}`,
      );

      assert.ok(services, 'Municipal Services group must be present');
      assert.strictEqual(services.label, 'Municipal Services');
      assert.deepStrictEqual(
        services.items.map((i) => i.fullPath),
        ['/app/services/billing', '/app/services/valuations'],
      );

      const readyServices = getSidebarGroups(
        { ...access, municipalArrearsReady: true },
        'general',
      ).find((g) => g.key === 'services');
      assert.deepStrictEqual(
        readyServices?.items.map((i) => i.fullPath),
        ['/app/services/billing', '/app/services/valuations'],
      );

      assert.ok(publicTools, 'Public Tools group must be present');
      assert.strictEqual(publicTools.label, 'Public Tools');
      assert.deepStrictEqual(
        publicTools.items.map((i) => i.fullPath),
        [...ALL_PUBLIC_TOOLS],
      );

      assert.strictEqual(searchManifestRoutes('rates', access)[0]?.fullPath, '/rates');
      assert.strictEqual(searchManifestRoutes('second dwelling', access)[0]?.fullPath, '/second-dwelling');
      assert.strictEqual(searchManifestRoutes('micro-developer', access)[0]?.fullPath, '/micro-developer');
      assert.strictEqual(searchManifestRoutes('str', access)[0]?.fullPath, '/str-screener');
      assert.strictEqual(searchManifestRoutes('hospitality', access)[0]?.fullPath, '/hospitality-screener');
      assert.strictEqual(searchManifestRoutes('liquor', access)[0]?.fullPath, '/liquor-screener');
      assert.strictEqual(searchManifestRoutes('water resilience', access)[0]?.fullPath, '/water-resilience');
      assert.strictEqual(searchManifestRoutes('semigration', access)[0]?.fullPath, '/semigration-screener');
      assert.strictEqual(searchManifestRoutes('cad', access)[0]?.fullPath, '/cad-preview');
      assert.strictEqual(searchManifestRoutes('sell ready', access)[0]?.fullPath, '/sell-ready');
      assert.strictEqual(searchManifestRoutes('developers', access)[0]?.fullPath, '/developers');
      assert.strictEqual(searchManifestRoutes('wayleave', access)[0]?.fullPath, '/wayleave-screener');
      assert.strictEqual(searchManifestRoutes('inclusionary', access)[0]?.fullPath, '/inclusionary-housing');
      assert.strictEqual(searchManifestRoutes('verify', access)[0]?.fullPath, '/verify');
    }

    // Verify publicNavCatalog.ts preserves the zero-dependency boundary (no runtime imports)
    const catalogSource = fs.readFileSync(
      path.join(REPO_ROOT, 'src/config/publicNavCatalog.ts'),
      'utf8',
    );
    assert.ok(
      !/^\s*import\s+/m.test(catalogSource),
      'src/config/publicNavCatalog.ts must have zero runtime imports',
    );

    // Verify appRouteTable.ts only imports from ./publicNavCatalog (no React, Lucide, Radix, or routeManifest)
    const routeTableSource = fs.readFileSync(
      path.join(REPO_ROOT, 'src/config/appRouteTable.ts'),
      'utf8',
    );
    const routeTableImports = [...routeTableSource.matchAll(/^\s*import\s+[\s\S]*?from\s+['"]([^'"]+)['"]/gm)].map(
      (m) => m[1],
    );
    assert.deepStrictEqual(
      routeTableImports,
      ['./publicNavCatalog.ts'],
      'src/config/appRouteTable.ts must only import from ./publicNavCatalog.ts to keep landing bundle free of UI/icon dependencies',
    );
  });

  it('keeps workspace sections visible inline alongside permitted admin sections when browseMode === admin', () => {
    const superAdminAccess = {
      isAuthenticated: true,
      claims: { role: 'super_admin' },
      isSuperAdmin: true,
      isTenantAdmin: false,
    };

    const adminModeGroups = getSidebarGroups(superAdminAccess, 'admin');
    const groupKeys = new Set(adminModeGroups.map((g) => g.key));

    assert.ok(groupKeys.has('superadmin'), 'Super Admin Suite must be visible for super_admin');
    assert.ok(groupKeys.has('tenantadmin'), 'Tenant Admin Suite must be visible for super_admin');
    assert.ok(groupKeys.has('spatial'), 'Spatial & Planning must remain visible in admin browseMode');
    assert.ok(groupKeys.has('pipelines'), 'Pipelines & Work must remain visible in admin browseMode');
    assert.ok(groupKeys.has('studio'), 'Workspace Library must remain visible in admin browseMode');

    // Guests see public routes in Spatial & Planning sidebar and Cmd+K search
    const guestSpatialGroup = getSidebarGroups({ isAuthenticated: false }, 'general').find(
      (g) => g.key === 'spatial',
    );
    assert.ok(
      guestSpatialGroup?.items.some((item) => item.fullPath === '/app/heritage'),
      'Guest Spatial & Planning sidebar group must expose /app/heritage',
    );
    const guestSearch = searchManifestRoutes('', { isAuthenticated: false });
    assert.deepStrictEqual(
      guestSearch.map((r) => r.fullPath).sort(),
      [
        '/app/heritage',
        '/app/map',
        '/app/map3d',
        '/app/services/billing',
        '/app/services/valuations',
        '/app/suburbs',
        '/cad-preview',
        '/developers',
        '/hospitality-screener',
        '/inclusionary-housing',
        '/liquor-screener',
        '/micro-developer',
        '/rates',
        '/second-dwelling',
        '/sell-ready',
        '/semigration-screener',
        '/str-screener',
        '/verify',
        '/water-resilience',
        '/wayleave-screener',
      ],
      'Guest Cmd+K search must expose public-first spatial, municipal service, and all fourteen public tool routes while hiding unready arrears',
    );
    const guestServicesGroup = getSidebarGroups({ isAuthenticated: false }, 'general').find(
      (g) => g.key === 'services',
    );
    assert.ok(
      !guestServicesGroup?.items.some((item) => item.fullPath === '/app/services/arrears'),
      'Guest Municipal Services sidebar group must hide /app/services/arrears while it redirects to /app/services/billing',
    );
    const readyGuestServicesGroup = getSidebarGroups(
      { isAuthenticated: false, municipalArrearsReady: true },
      'general',
    ).find((g) => g.key === 'services');
    assert.ok(
      !readyGuestServicesGroup?.items.some((item) => item.fullPath === '/app/services/arrears'),
      'Guest Municipal Services sidebar group must keep /app/services/arrears hidden while it is a redirect alias',
    );
    assert.strictEqual(APP_ROUTE_MANIFEST_BY_PATH['suburbs']?.guard, 'public');
    assert.strictEqual(APP_ROUTE_MANIFEST_BY_PATH['areas']?.guard, 'public');
    assert.strictEqual(APP_ROUTE_MANIFEST_BY_PATH['areas/:areaId']?.guard, 'public');
    assert.strictEqual(APP_ROUTE_MANIFEST_BY_PATH['parcel/:parcelId']?.guard, 'public');
  });

  it('withholds /app/services/arrears as a redirect alias and evaluates dataset readiness accurately', () => {
    const guestAccess = { isAuthenticated: false };
    const standardAccess = {
      isAuthenticated: true,
      claims: { role: 'standard_user' },
      isSuperAdmin: false,
      isTenantAdmin: false,
    };

    // Default dataset readiness is false while both datasets remain unapproved without queryUrl
    assert.strictEqual(isArrearsDatasetReady(), false);
    assert.strictEqual(
      isArrearsDatasetReady(
        [{ rightsLayerId: 'cct_municipal_arrears' }],
        () => 'approved',
      ),
      false,
      'Approved dataset without queryUrl must not be considered ready',
    );
    assert.strictEqual(
      isArrearsDatasetReady(
        [{ rightsLayerId: 'cct_municipal_arrears', queryUrl: 'https://example.test/FeatureServer/0' }],
        () => 'unverified',
      ),
      false,
      'Dataset with queryUrl but unverified rights must not be considered ready',
    );
    assert.strictEqual(
      isArrearsDatasetReady(
        [
          { rightsLayerId: 'cct_municipal_arrears' },
          { rightsLayerId: 'cct_prepaid_electricity', queryUrl: 'https://example.test/FeatureServer/1' },
        ],
        (id) => (id === 'cct_prepaid_electricity' ? 'approved' : 'unverified'),
      ),
      true,
      'At least one approved dataset with a live queryUrl must satisfy readiness',
    );

    // Excluded by default from sidebar and search for both guest and authenticated users
    for (const [label, access] of [
      ['guest', guestAccess],
      ['standard_user', standardAccess],
    ] as const) {
      const sidebarPaths = new Set(
        getSidebarGroups(access, 'general').flatMap((g) => g.items.map((i) => i.fullPath)),
      );
      const searchPaths = new Set(searchManifestRoutes('', access).map((r) => r.fullPath));
      assert.ok(
        !sidebarPaths.has('/app/services/arrears'),
        `/app/services/arrears must be hidden from default sidebar for ${label}`,
      );
      assert.ok(
        !searchPaths.has('/app/services/arrears'),
        `/app/services/arrears must be hidden from default search for ${label}`,
      );
      assert.strictEqual(
        searchManifestRoutes('Arrears', access).length,
        0,
        `Arrears search must return no results by default for ${label}`,
      );
    }

    // While /app/services/arrears is a redirect alias targeting /app/services/billing,
    // it remains excluded from sidebar and search even when preview or readiness overrides are set
    const guestPreview = { ...guestAccess, arrearsPreviewEnabled: true };
    const previewServices = getSidebarGroups(guestPreview, 'general').find((g) => g.key === 'services');
    assert.ok(
      !previewServices?.items.some((item) => item.fullPath === '/app/services/arrears'),
      '/app/services/arrears must stay hidden from Municipal Services sidebar while it is a redirect alias',
    );
    assert.strictEqual(
      searchManifestRoutes('Arrears', guestPreview).length,
      0,
      'Arrears search must not surface /app/services/arrears while it is a redirect alias',
    );

    const readyAccess = { ...standardAccess, arrearsDatasetsReady: true };
    const readyServices = getSidebarGroups(readyAccess, 'general').find((g) => g.key === 'services');
    assert.ok(
      !readyServices?.items.some((item) => item.fullPath === '/app/services/arrears'),
      '/app/services/arrears must stay hidden from Municipal Services sidebar while it is a redirect alias',
    );
    assert.strictEqual(
      searchManifestRoutes('Prepaid', readyAccess).length,
      0,
      'Prepaid search must not surface /app/services/arrears while it is a redirect alias',
    );
  });

  it('splits sidebar into Spatial & Planning (<= 6 default routes), Municipal Services, and Public Tools with unified public tool parity', () => {
    // 1:1 parity between PUBLIC_TOOL_ROUTE_TABLE and PUBLIC_TOOL_MANIFEST
    assert.deepStrictEqual(
      PUBLIC_TOOL_ROUTE_TABLE.map((r) => ({
        path: r.path,
        fullPath: r.fullPath,
        canonicalTarget: r.canonicalTarget,
        disposition: r.disposition,
        guard: r.guard,
      })),
      PUBLIC_TOOL_MANIFEST.map((r) => ({
        path: r.path,
        fullPath: r.fullPath,
        canonicalTarget: r.canonicalTarget,
        disposition: r.disposition,
        guard: r.guard,
      })),
      'PUBLIC_TOOL_ROUTE_TABLE and PUBLIC_TOOL_MANIFEST must stay strictly synchronized',
    );

    const standardAccess = {
      isAuthenticated: true,
      claims: { role: 'standard_user' },
      isSuperAdmin: false,
      isTenantAdmin: false,
    };

    const groups = getSidebarGroups(standardAccess, 'general');
    const spatial = groups.find((g) => g.key === 'spatial');
    const municipal = groups.find((g) => g.key === 'services');
    const tools = groups.find((g) => g.key === 'publictools');

    assert.ok(spatial, 'Spatial & Planning group must exist');
    assert.ok(
      spatial.items.length <= 6,
      `Spatial & Planning must contain <= 6 default routes (found ${spatial.items.length})`,
    );

    assert.ok(municipal, 'Municipal Services group must exist');
    assert.deepStrictEqual(
      municipal.items.map((i) => i.fullPath),
      ['/app/services/billing', '/app/services/valuations'],
    );

    assert.ok(tools, 'Public Tools group must exist');
    assert.deepStrictEqual(
      tools.items.map((i) => i.fullPath),
      [...ALL_PUBLIC_TOOLS],
    );

    // Keyword search resolves top-level public tools for both guests and signed-in users
    assert.strictEqual(searchManifestRoutes('Rates Calculator', { isAuthenticated: false })[0]?.fullPath, '/rates');
    assert.strictEqual(searchManifestRoutes('Airbnb', { isAuthenticated: false })[0]?.fullPath, '/str-screener');
    assert.strictEqual(searchManifestRoutes('MPBL 35', { isAuthenticated: false })[0]?.fullPath, '/second-dwelling');
    assert.strictEqual(searchManifestRoutes('SSRU', { isAuthenticated: false })[0]?.fullPath, '/micro-developer');
    assert.strictEqual(searchManifestRoutes('WCLA', { isAuthenticated: false })[0]?.fullPath, '/liquor-screener');
    assert.strictEqual(searchManifestRoutes('borehole', { isAuthenticated: false })[0]?.fullPath, '/water-resilience');
    assert.strictEqual(searchManifestRoutes('DXF', { isAuthenticated: false })[0]?.fullPath, '/cad-preview');
    assert.strictEqual(searchManifestRoutes('Section 118', { isAuthenticated: false })[0]?.fullPath, '/sell-ready');
    assert.strictEqual(searchManifestRoutes('MCP', { isAuthenticated: false })[0]?.fullPath, '/developers');
    assert.strictEqual(searchManifestRoutes('SHA-256', { isAuthenticated: false })[0]?.fullPath, '/verify');

    // Map discovery rail quick jumps adapt to authentication state
    const guestJumps = getMapRailQuickJumps(false);
    assert.ok(guestJumps.some((j) => j.fullPath === '/app/suburbs' && j.guard === 'public'));
    assert.ok(guestJumps.some((j) => j.fullPath === '/app/heritage' && j.guard === 'public'));
    assert.ok(guestJumps.some((j) => j.fullPath === '/app/services/billing' && j.guard === 'public'));
    assert.ok(guestJumps.some((j) => j.fullPath === '/app/services/valuations' && j.guard === 'public'));
    assert.ok(guestJumps.some((j) => j.fullPath === '/rates' && j.guard === 'public'));
    assert.ok(guestJumps.some((j) => j.fullPath === '/app/dashboard' && j.guard !== 'public'));

    const authJumps = getMapRailQuickJumps(true);
    assert.deepStrictEqual(
      authJumps.map((j) => j.fullPath),
      ['/app/dashboard', '/app/planning', '/app/appeals', '/app/library'],
    );
  });

  it('keeps route_inventory.json synchronized with APP_ROUTE_MANIFEST', () => {
    const inventory = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'route_inventory.json'), 'utf8'),
    );

    const appChildren: Array<{ path: string }> = inventory.routes.app[0].children;
    const publicAppPaths = appChildren
      .map((c) => c.path)
      .filter((p) => p.startsWith('/app/') && !p.includes('*') && p !== '/app/');
    const protectedAppPaths: string[] = inventory.routes.app_protected.map(
      (r: { path: string }) => r.path,
    );

    const inventoryAppPaths = new Set([...publicAppPaths, ...protectedAppPaths]);
    const manifestPaths = new Set(APP_ROUTE_MANIFEST.map((r) => r.fullPath));

    assert.deepStrictEqual(
      [...inventoryAppPaths].sort(),
      [...manifestPaths].sort(),
      'route_inventory.json /app/* routes must match APP_ROUTE_MANIFEST exactly',
    );
  });

  it('enforces single-catalog public tool parity across App.tsx, PublicLayout.tsx, and AppRouteShell', () => {
    const appSource = fs.readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    const publicLayoutSource = fs.readFileSync(
      path.join(REPO_ROOT, 'src/layouts/PublicLayout.tsx'),
      'utf8',
    );

    // 1. PUBLIC_TOOL_ROUTES, PUBLIC_TOOL_ROUTE_TABLE, and PUBLIC_TOOL_MANIFEST derive 1:1 from PUBLIC_TOOL_CATALOG
    const navCatalogEntries = PUBLIC_TOOL_CATALOG.filter((entry) => entry.disposition === 'nav');
    assert.strictEqual(
      navCatalogEntries.length,
      14,
      `Expected 14 interactive public tools in PUBLIC_TOOL_CATALOG, found ${navCatalogEntries.length}`,
    );
    assert.deepStrictEqual(
      PUBLIC_TOOL_ROUTES.map((r) => r.fullPath),
      navCatalogEntries.map((r) => r.fullPath),
      'PUBLIC_TOOL_ROUTES must match all nav entries in PUBLIC_TOOL_CATALOG',
    );
    assert.deepStrictEqual(
      PUBLIC_TOOL_ROUTE_TABLE.map((r) => ({
        path: r.path,
        fullPath: r.fullPath,
        canonicalTarget: r.canonicalTarget,
        disposition: r.disposition,
      })),
      PUBLIC_TOOL_CATALOG.map((r) => ({
        path: r.path,
        fullPath: r.fullPath,
        canonicalTarget: r.canonicalTarget,
        disposition: r.disposition,
      })),
      'PUBLIC_TOOL_ROUTE_TABLE must derive 1:1 from PUBLIC_TOOL_CATALOG',
    );
    assert.deepStrictEqual(
      PUBLIC_TOOL_MANIFEST.map((r) => ({
        path: r.path,
        fullPath: r.fullPath,
        canonicalTarget: r.canonicalTarget,
        disposition: r.disposition,
        iconName: r.iconName,
      })),
      PUBLIC_TOOL_CATALOG.map((r) => ({
        path: r.path,
        fullPath: r.fullPath,
        canonicalTarget: r.canonicalTarget,
        disposition: r.disposition,
        iconName: r.iconName,
      })),
      'PUBLIC_TOOL_MANIFEST must derive 1:1 from PUBLIC_TOOL_CATALOG',
    );

    // 2. App.tsx mounts PUBLIC_TOOL_ROUTE_TABLE declaratively under <Route element={<AppRouteShell />}>
    const publicToolsShellBlock = appSource.match(
      /<Route element=\{<AppRouteShell \/>\}>([\s\S]*?)<\/Route>/,
    );
    assert.ok(
      publicToolsShellBlock,
      'src/App.tsx must mount public tools inside <Route element={<AppRouteShell />}>',
    );
    assert.ok(
      publicToolsShellBlock[1].includes('PUBLIC_TOOL_ROUTE_TABLE.map'),
      'src/App.tsx must declaratively map PUBLIC_TOOL_ROUTE_TABLE under AppRouteShell',
    );

    // Extract keys in PUBLIC_TOOL_COMPONENTS from src/App.tsx
    const publicComponentsBlock = appSource.match(
      /const PUBLIC_TOOL_COMPONENTS:[\s\S]*?=\s*\{([\s\S]*?)\};/,
    );
    assert.ok(publicComponentsBlock, 'PUBLIC_TOOL_COMPONENTS map must exist in src/App.tsx');
    const publicComponentKeys = new Set<string>();
    for (const m of publicComponentsBlock[1].matchAll(/(?:['"]([^'"]+)['"]|([a-zA-Z0-9_]+))\s*:/g)) {
      const key = m[1] || m[2];
      if (key) publicComponentKeys.add(key);
    }

    const catalogPaths = new Set(PUBLIC_TOOL_CATALOG.map((entry) => entry.path));
    for (const entry of PUBLIC_TOOL_CATALOG) {
      assert.ok(
        publicComponentKeys.has(entry.path),
        `Public tool "${entry.path}" (${entry.fullPath}) is missing from PUBLIC_TOOL_COMPONENTS in src/App.tsx`,
      );
    }
    for (const key of publicComponentKeys) {
      assert.ok(
        catalogPaths.has(key),
        `Mounted public tool key "${key}" in PUBLIC_TOOL_COMPONENTS is missing from PUBLIC_TOOL_CATALOG`,
      );
    }

    // 3. Zero public tools may be mounted inside <Route element={<PublicLayout />}>
    const publicLayoutBlock = appSource.match(
      /<Route element=\{<PublicLayout \/>\}>([\s\S]*?)<\/Route>\s*\n\s*\{\/\* Interactive Public Tools/,
    );
    assert.ok(publicLayoutBlock, 'src/App.tsx must contain <Route element={<PublicLayout />}> block');
    for (const entry of PUBLIC_TOOL_CATALOG) {
      assert.ok(
        !publicLayoutBlock[1].includes(`path="${entry.fullPath}"`) &&
          !publicLayoutBlock[1].includes(`path='${entry.fullPath}'`),
        `Public tool ${entry.fullPath} must be mounted under AppRouteShell, not PublicLayout`,
      );
    }

    // 4. PublicLayout.tsx must contain zero hardcoded /cad-preview, /sell-ready, or /developers links
    for (const forbiddenHardcodedPath of ['/cad-preview', '/sell-ready', '/developers']) {
      assert.ok(
        !publicLayoutSource.includes(`to="${forbiddenHardcodedPath}"`) &&
          !publicLayoutSource.includes(`to='${forbiddenHardcodedPath}'`),
        `src/layouts/PublicLayout.tsx must not hardcode links to ${forbiddenHardcodedPath}; drive all tools from PUBLIC_TOOL_ROUTES`,
      );
    }
    assert.ok(
      publicLayoutSource.includes('PUBLIC_TOOL_ROUTES.map'),
      'src/layouts/PublicLayout.tsx must render all public tools from PUBLIC_TOOL_ROUTES',
    );
  });

  it('keeps lightweight public readiness helper in parity with isMunicipalArrearsServiceReady()', () => {
    assert.strictEqual(
      isPublicMunicipalArrearsReady(),
      isMunicipalArrearsServiceReady(),
      'isPublicMunicipalArrearsReady() must agree with isMunicipalArrearsServiceReady() so public and workspace gates cannot drift',
    );

    const arrearsDatasets = [
      CCT_OPEN_DATA_CONFIG.municipalArrearsDataset,
      CCT_OPEN_DATA_CONFIG.prepaidElectricityDataset,
    ];
    for (const dataset of arrearsDatasets) {
      assert.strictEqual(
        dataset.rights,
        layerDataRights(dataset.rightsLayerId),
        `CCT_OPEN_DATA_CONFIG rights for ${dataset.rightsLayerId} must match mapLayerRegistry`,
      );
    }

    const defaultReadyPaths = getReadyPublicExplorerRoutes(getPublicNavReadiness()).map(
      (entry) => entry.fullPath,
    );
    assert.deepStrictEqual(defaultReadyPaths, [
      '/app/suburbs',
      '/app/heritage',
      '/app/services/billing',
      '/app/services/valuations',
    ]);

    const overriddenReadyPaths = getReadyPublicExplorerRoutes(
      getPublicNavReadiness({ municipalArrearsReady: true }),
    ).map((entry) => entry.fullPath);
    assert.ok(
      overriddenReadyPaths.includes('/app/services/arrears'),
      'getReadyPublicExplorerRoutes must expose /app/services/arrears when municipalArrearsReady is true',
    );

    const readinessSource = fs.readFileSync(
      path.join(REPO_ROOT, 'src/config/publicNavReadiness.ts'),
      'utf8',
    );
    assert.ok(
      !/from\s+['"][^'"]*(?:lucide-react|@radix-ui|mapLayerRegistry|routeManifest)['"]/.test(
        readinessSource,
      ),
      'src/config/publicNavReadiness.ts must not import Lucide, Radix, mapLayerRegistry, or routeManifest',
    );
  });
});
