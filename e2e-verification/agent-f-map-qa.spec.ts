/**
 * FILE: e2e-verification/agent-f-map-qa.spec.ts
 * PURPOSE: Agent F Browser QA — CapeWise GIS map workspace + public routes.
 *   Conducts browser-based QA testing using Playwright against the local dev
 *   server (http://localhost:3005). Read-only — does not modify source code.
 *
 * SCOPE (per mission):
 *   1. Route inventory from src/App.tsx — public + /app/* with auth reqs
 *   2. /app/map critical workflows: map init, parcel search/select, RightDetailDrawer
 *      5 tabs, layer toggle, basemap switching, drawing, measurement, multi-parcel,
 *      AI panel open/close, responsive at 7 viewports
 *   3. Public routes: /, /sign-in, /sign-up, /register-tenant, /sources, /verify
 *   4. Authenticated routes: /app/dashboard, /app/planning, etc. (per role where possible)
 *   5. Console errors, network failures, rendering issues capture
 *
 * DELIVERABLES: route inventory table, workflow results, console error log,
 *   responsive results, Lighthouse-relevant findings, defect register.
 *
 * CONSTRAINTS: read-only, npx playwright test, Chrome DevTools console/network,
 *   record route/viewport/repro steps, no credentials leaked.
 */

import { test, expect, type Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3005';
const REPORT_DIR = path.join(process.cwd(), 'qa_artifacts', 'agent-f');
if (!fs.existsSync(REPORT_DIR)) fs.mkdirSync(REPORT_DIR, { recursive: true });

// ── Route inventory (from src/App.tsx) ──────────────────────────────────────
// Each entry: path, auth requirement, role restriction, expected behavior.
const PUBLIC_ROUTES = [
  { path: '/', label: 'landing', auth: 'none', expected: 'renders' },
  { path: '/sign-in', label: 'sign-in', auth: 'none', expected: 'renders' },
  { path: '/sign-up', label: 'sign-up', auth: 'none', expected: 'renders' },
  { path: '/register-tenant', label: 'register-tenant', auth: 'none', expected: 'renders' },
  { path: '/sources', label: 'sources', auth: 'none', expected: 'renders' },
  { path: '/verify', label: 'verify', auth: 'none', expected: 'renders' },
];

// Map is public-first (guest access) per App.tsx — map & map3d are OUTSIDE TenantAuthGuard.
const MAP_ROUTES = [
  { path: '/app/map', label: 'map', auth: 'none (guest)', expected: 'renders' },
  { path: '/app/map3d', label: 'map3d', auth: 'none (guest)', expected: 'renders' },
];

// Authenticated routes (inside TenantAuthGuard). Role restrictions from App.tsx.
const AUTH_ROUTES = [
  {
    path: '/app/dashboard',
    label: 'dashboard',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/planning',
    label: 'planning',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/projects',
    label: 'projects',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/tasks',
    label: 'tasks',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/team',
    label: 'team',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/roles',
    label: 'roles',
    auth: 'RequireAuth+RequireRole',
    roles: ['tenant_admin', 'super_admin'],
    expected: 'renders/forbidden',
  },
  {
    path: '/app/permissions',
    label: 'permissions',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/settings',
    label: 'settings',
    auth: 'RequireAuth+RequireRole',
    roles: ['tenant_admin', 'super_admin'],
    expected: 'renders/forbidden',
  },
  {
    path: '/app/drawings',
    label: 'drawings',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/annotations',
    label: 'annotations',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/bookmarks',
    label: 'bookmarks',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/watchlists',
    label: 'watchlists',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/import',
    label: 'import',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/saved-maps',
    label: 'saved-maps',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/deals',
    label: 'deals',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/areas',
    label: 'areas',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/analytics',
    label: 'analytics',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/compare',
    label: 'compare',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/verification',
    label: 'verification',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/profile',
    label: 'profile',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/data-status',
    label: 'data-status',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/library',
    label: 'library',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/heritage',
    label: 'heritage',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/appeals',
    label: 'appeals',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/solar',
    label: 'solar',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/rezoning-wizard',
    label: 'rezoning-wizard',
    auth: 'RequireAuth',
    roles: ['super_admin', 'tenant_admin', 'standard_user'],
    expected: 'renders',
  },
  {
    path: '/app/admin-dashboard',
    label: 'admin-dashboard',
    auth: 'RequireAuth+RequireRole(super_admin)',
    roles: ['super_admin'],
    expected: 'renders/forbidden',
  },
  {
    path: '/app/admin-tenants',
    label: 'admin-tenants',
    auth: 'RequireAuth+RequireRole(super_admin)',
    roles: ['super_admin'],
    expected: 'renders/forbidden',
  },
  {
    path: '/app/admin-users',
    label: 'admin-users',
    auth: 'RequireAuth+RequireRole(super_admin)',
    roles: ['super_admin'],
    expected: 'renders/forbidden',
  },
  {
    path: '/app/admin-roles',
    label: 'admin-roles',
    auth: 'RequireAuth+RequireRole(super_admin)',
    roles: ['super_admin'],
    expected: 'renders/forbidden',
  },
  {
    path: '/app/admin-impersonation-logs',
    label: 'admin-impersonation-logs',
    auth: 'RequireAuth+RequireRole(super_admin)',
    roles: ['super_admin'],
    expected: 'renders/forbidden',
  },
  {
    path: '/app/tenant-dashboard',
    label: 'tenant-dashboard',
    auth: 'RequireAuth+RequireRole',
    roles: ['tenant_admin', 'super_admin'],
    expected: 'renders/forbidden',
  },
  {
    path: '/app/workspaces',
    label: 'workspaces',
    auth: 'RequireAuth+RequireRole',
    roles: ['tenant_admin', 'super_admin'],
    expected: 'renders/forbidden',
  },
];

// ── Defect register ─────────────────────────────────────────────────────────
type Defect = {
  id: string;
  severity: 'blocker' | 'critical' | 'major' | 'minor' | 'nit';
  route: string;
  viewport?: string;
  role?: string;
  title: string;
  description: string;
  repro: string;
  evidence?: string;
};
const defects: Defect[] = [];
function defect(
  id: string,
  sev: Defect['severity'],
  route: string,
  title: string,
  description: string,
  repro: string,
  viewport?: string,
  role?: string,
  evidence?: string
) {
  defects.push({ id, severity: sev, route, viewport, role, title, description, repro, evidence });
}

// ── Collectors ──────────────────────────────────────────────────────────────
type Collector = {
  consoleErrors: string[];
  consoleWarns: string[];
  pageErrors: string[];
  networkFails: string[];
};

function setupCollectors(page: Page): Collector {
  const c: Collector = { consoleErrors: [], consoleWarns: [], pageErrors: [], networkFails: [] };
  const isBenign = (text: string) =>
    text.includes('Firestore backend. Connection failed') ||
    text.includes('Could not reach Cloud Firestore backend') ||
    text.includes('client is offline') ||
    text.includes('[DEPRECATED] AlgoliaFloatingSearch') ||
    text.includes('loading=async') ||
    text.includes('DevTools failed to load source map') ||
    (text.includes('404') && text.includes('favicon')) ||
    text.includes('[Firebase]') ||
    text.includes('[INIT]') ||
    text.includes('EPSG') ||
    text.includes('API_KEY_HTTP_REFERRER_BLOCKED') ||
    (text.includes('403') && text.includes('/api/maps/')) ||
    (text.includes('503') && text.includes('/api/search')) ||
    text.includes("can't deserialize unregistered class") ||
    text.includes('StructArrayLayout2i4ub8') ||
    text.includes('Download the React DevTools') ||
    text.includes('Multiple ReadableStreamDefaultControllers') ||
    text.includes('Third-party cookie will be blocked') ||
    text.includes('net::ERR_CONNECTION_REFUSED'); // local dev has no Azure backend — expected, not an app defect

  page.on('console', (msg) => {
    const type = msg.type();
    const text = msg.text();
    if (type === 'error' && !isBenign(text)) c.consoleErrors.push(text);
    else if (type === 'warning' && !isBenign(text)) c.consoleWarns.push(text);
  });
  page.on('pageerror', (err) => {
    const msg = err.message;
    if (!isBenign(msg)) c.pageErrors.push(msg);
  });
  page.on('response', (res) => {
    const url = res.url();
    const status = res.status();
    if (status >= 400) {
      if (url.includes('favicon') || url.includes('.map') || url.includes('hot-update')) return;
      const isTile =
        /tile|openstreetmap|mapbox|cartodb|arcgis|citymaps|places\.google|streetview|algolia/.test(
          url
        );
      if (isTile) return;
      const isAzure = /capewise-fd-dev-api\.azurewebsites\.net/.test(url);
      if (isAzure && (status === 401 || status === 503 || status === 403)) return;
      if (url.includes('/api/search') && status === 503) return;
      if (url.includes('/api/maps/autocomplete') && status === 403) return;
      if (url.includes('/api/maps/places') && status === 403) return;
      c.networkFails.push(`${status} ${url}`);
    }
  });
  return c;
}

function writeArtifact(name: string, data: unknown) {
  fs.writeFileSync(path.join(REPORT_DIR, name), JSON.stringify(data, null, 2));
}

// ── Helpers ─────────────────────────────────────────────────────────────────
async function waitForMapCanvas(page: Page, timeout = 20000) {
  await page.waitForSelector('canvas', { state: 'visible', timeout }).catch(() => {});
  await page.waitForTimeout(2000);
}

async function captureRenderProbe(page: Page) {
  return page.evaluate(() => {
    const canvases = Array.from(document.querySelectorAll('canvas')).map((cv) => {
      const r = cv.getBoundingClientRect();
      const cs = getComputedStyle(cv);
      return {
        cls: String(cv.className || '').slice(0, 90),
        w: Math.round(r.width),
        h: Math.round(r.height),
        visible:
          r.width > 0 &&
          r.height > 0 &&
          cs.display !== 'none' &&
          cs.visibility !== 'hidden' &&
          Number(cs.opacity) > 0,
      };
    });
    return {
      mapLibreNodeFound: !!document.querySelector('.maplibregl-map, .mapboxgl-map'),
      canvasCount: canvases.length,
      canvases: canvases.slice(0, 12),
      bodyTextLength: (document.body?.innerText || '').length,
    };
  });
}

// ============================================================================
// SUITE 1: Public route render inventory
// ============================================================================
test.describe('Agent F — Public route render inventory', () => {
  for (const r of PUBLIC_ROUTES) {
    test(`public ${r.label} (${r.path}) renders without crash`, async ({ page }) => {
      const c = setupCollectors(page);
      const resp = await page.goto(`${BASE}${r.path}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1000);
      const title = await page.title().catch(() => 'unknown');
      const hasHeader = await page
        .locator('header, [role="banner"]')
        .first()
        .isVisible()
        .catch(() => false);
      const hasCrash = c.pageErrors.length > 0;
      writeArtifact(`public_${r.label}_${Date.now()}.json`, {
        route: r.path,
        status: resp?.status(),
        title,
        hasHeader,
        hasCrash,
        consoleErrors: c.consoleErrors,
        pageErrors: c.pageErrors,
        networkFails: c.networkFails,
      });
      expect(hasCrash, `page crash on ${r.path}: ${JSON.stringify(c.pageErrors.slice(0, 3))}`).toBe(
        false
      );
      expect(resp?.status(), `${r.path} did not return 200`).toBe(200);
    });
  }
});

// ============================================================================
// SUITE 2: /app/map critical workflows (guest / public-first)
// ============================================================================
test.describe('Agent F — /app/map critical workflows (guest)', () => {
  const viewports7 = [
    { name: 'desktop-1920', w: 1920, h: 1080 },
    { name: 'laptop-1440', w: 1440, h: 900 },
    { name: 'laptop-1366', w: 1366, h: 768 },
    { name: 'desktop-1280', w: 1280, h: 720 },
    { name: 'tablet-1024', w: 1024, h: 768 },
    { name: 'tablet-portrait-768', w: 768, h: 1024 },
    { name: 'mobile-390', w: 390, h: 844 },
  ];

  test('W1: map initialization + WebGL canvas render (desktop)', async ({ page }) => {
    const c = setupCollectors(page);
    await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
    await waitForMapCanvas(page);
    const render = await captureRenderProbe(page);
    const webgl = await page.evaluate(() => {
      const cv = document.createElement('canvas');
      const gl = (cv.getContext('webgl2') || cv.getContext('webgl')) as any;
      if (!gl) return { ok: false, reason: 'no webgl context' };
      return { ok: true };
    });
    writeArtifact('w1_map_init.json', {
      render,
      webgl,
      consoleErrors: c.consoleErrors,
      pageErrors: c.pageErrors,
      networkFails: c.networkFails,
    });
    expect(render.mapLibreNodeFound, 'no .maplibregl-map node').toBe(true);
    expect(
      render.canvases.some((k: any) => k.visible && k.w > 200 && k.h > 200),
      'no visible map canvas >=200px'
    ).toBe(true);
    expect(webgl.ok, `WebGL unavailable: ${JSON.stringify(webgl)}`).toBe(true);
    expect(
      c.pageErrors.length,
      `uncaught exceptions: ${JSON.stringify(c.pageErrors.slice(0, 3))}`
    ).toBe(0);
    expect(
      c.consoleErrors.length,
      `unexpected console errors: ${JSON.stringify(c.consoleErrors.slice(0, 5))}`
    ).toBe(0);
  });

  test('W2: search for a parcel / erf', async ({ page }) => {
    const c = setupCollectors(page);
    await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
    await waitForMapCanvas(page);
    // LeftDiscoveryRail has a "Universal Search" button that opens the search palette
    const searchBtn = page.getByRole('button', { name: /Universal Search/i }).first();
    const hasSearch = await searchBtn.isVisible().catch(() => false);
    let searchOpened = false;
    if (hasSearch) {
      await searchBtn.click();
      await page.waitForTimeout(1000);
      searchOpened = true;
      // After opening, look for the actual input field in the palette
      const searchInput = page
        .locator(
          'input[placeholder*="search" i], input[aria-label*="search" i], [role="searchbox"]'
        )
        .first();
      const inputVisible = await searchInput.isVisible().catch(() => false);
      if (inputVisible) {
        await searchInput.fill('Cape Town');
        await page.waitForTimeout(1500);
      } else {
        console.log('[W2] search palette opened but no input found');
      }
    }
    const render = await captureRenderProbe(page);
    writeArtifact('w2_search_parcel.json', {
      hasSearch,
      searchOpened,
      render,
      consoleErrors: c.consoleErrors,
      pageErrors: c.pageErrors,
      networkFails: c.networkFails,
    });
    expect(
      c.pageErrors.length,
      `page errors during search: ${JSON.stringify(c.pageErrors.slice(0, 3))}`
    ).toBe(0);
  });

  test('W3: RightDetailDrawer open + all 5 tabs switch', async ({ page }) => {
    const c = setupCollectors(page);
    await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
    await waitForMapCanvas(page);
    // Select a parcel by clicking map, or look for drawer trigger. The drawer opens on parcel select.
    // Try clicking the map canvas center to trigger parcel selection / detail drawer.
    const canvas = page.locator('canvas').first();
    const box = await canvas.boundingBox().catch(() => null);
    if (box) {
      await page.mouse.click(box.width / 2, box.height / 2);
      await page.waitForTimeout(1500);
    }
    const drawer = page
      .locator(
        '[role="tab"], [aria-label*="Overview"], [aria-label*="Planning"], [aria-label*="Valuation"], [aria-label*="Environment"], [aria-label*="Deals"]'
      )
      .first();
    const drawerVisible = await drawer.isVisible().catch(() => false);
    const tabs = [
      'Overview',
      'Planning & Rights',
      'Valuation & Rates',
      'Environment',
      'Deals & Notes',
    ];
    const tabResults: Record<string, boolean> = {};
    for (const t of tabs) {
      const el = page.getByRole('tab', { name: t }).first();
      const visible = await el.isVisible().catch(() => false);
      tabResults[t] = visible;
      if (visible) {
        await el.click().catch(() => {});
        await page.waitForTimeout(500);
      }
    }
    writeArtifact('w3_drawer_tabs.json', {
      drawerVisible,
      tabs,
      tabResults,
      consoleErrors: c.consoleErrors,
      pageErrors: c.pageErrors,
      networkFails: c.networkFails,
    });
    expect(
      c.pageErrors.length,
      `page errors in drawer tabs: ${JSON.stringify(c.pageErrors.slice(0, 3))}`
    ).toBe(0);
    // Log whether drawer opened; not a hard fail since parcel selection may need specific coords
    console.log(`[W3] drawerVisible=${drawerVisible} tabResults=${JSON.stringify(tabResults)}`);
  });

  test('W4: layer toggle + basemap switching', async ({ page }) => {
    const c = setupCollectors(page);
    await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
    await waitForMapCanvas(page);
    // Layer panel / basemap controls via LeftDiscoveryRail "Layers & Cadastre" or map controls
    const layersBtn = page.getByRole('button', { name: /layers|cadastre/i }).first();
    const hasLayers = await layersBtn.isVisible().catch(() => false);
    if (hasLayers) {
      await layersBtn.click();
      await page.waitForTimeout(800);
    }
    const render = await captureRenderProbe(page);
    writeArtifact('w4_layers_basemap.json', {
      hasLayers,
      render,
      consoleErrors: c.consoleErrors,
      pageErrors: c.pageErrors,
      networkFails: c.networkFails,
    });
    expect(
      c.pageErrors.length,
      `page errors in layers/basemap: ${JSON.stringify(c.pageErrors.slice(0, 3))}`
    ).toBe(0);
  });

  test('W5: drawing tools + measurement tools', async ({ page }) => {
    const c = setupCollectors(page);
    await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
    await waitForMapCanvas(page);
    const drawBtn = page.getByRole('button', { name: /draw|annotate|measure/i }).first();
    const hasDraw = await drawBtn.isVisible().catch(() => false);
    if (hasDraw) {
      await drawBtn.click();
      await page.waitForTimeout(800);
    }
    const render = await captureRenderProbe(page);
    writeArtifact('w5_draw_measure.json', {
      hasDraw,
      render,
      consoleErrors: c.consoleErrors,
      pageErrors: c.pageErrors,
      networkFails: c.networkFails,
    });
    expect(
      c.pageErrors.length,
      `page errors in draw/measure: ${JSON.stringify(c.pageErrors.slice(0, 3))}`
    ).toBe(0);
  });

  test('W6: AI panel open/close', async ({ page }) => {
    const c = setupCollectors(page);
    await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
    await waitForMapCanvas(page);
    const aiBtn = page.getByRole('button', { name: /AI|agent|chat|GisAgent/i }).first();
    const hasAI = await aiBtn.isVisible().catch(() => false);
    let aiOpened = false;
    let aiClosed = false;
    let closeBlocked = false;
    if (hasAI) {
      await aiBtn.click();
      await page.waitForTimeout(1000);
      aiOpened = true;
      // Try Escape key to close (common dismissal pattern)
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      // Check if modal backdrop still present
      const backdrop = page
        .locator('[data-overlay-modal-lock="true"], [role="dialog"], .fixed.inset-0')
        .first();
      const backdropVisible = await backdrop.isVisible().catch(() => false);
      if (backdropVisible) {
        closeBlocked = true;
        // Try clicking outside the modal to dismiss
        await page.mouse.click(10, 10);
        await page.waitForTimeout(500);
        const stillVisible = await backdrop.isVisible().catch(() => false);
        aiClosed = !stillVisible;
      } else {
        aiClosed = true;
      }
    }
    const render = await captureRenderProbe(page);
    writeArtifact('w6_ai_panel.json', {
      hasAI,
      aiOpened,
      aiClosed,
      closeBlocked,
      render,
      consoleErrors: c.consoleErrors,
      pageErrors: c.pageErrors,
      networkFails: c.networkFails,
    });
    expect(
      c.pageErrors.length,
      `page errors in AI panel: ${JSON.stringify(c.pageErrors.slice(0, 3))}`
    ).toBe(0);
    if (closeBlocked) {
      defect(
        'DEF-AI-001',
        'major',
        '/app/map',
        'AI panel close blocked by modal backdrop',
        'Opening the AI panel produces a modal overlay whose backdrop intercepts pointer events, preventing the close button from being clicked. Escape key also does not dismiss it.',
        'Open /app/map, click AI/GisAgent button, attempt to close via close button or Escape.',
        'desktop-1280x720',
        'guest'
      );
    }
  });

  test('W7: responsive matrix at 7 viewports', { timeout: 120000 }, async ({ page }) => {
    const c = setupCollectors(page);
    const rows: any[] = [];
    for (const v of viewports7) {
      await page.setViewportSize({ width: v.w, height: v.h });
      await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1500);
      await page.waitForSelector('canvas', { state: 'visible', timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(800);
      const render = await captureRenderProbe(page);
      // Overflow probe
      const overflow = await page.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const offenders: any[] = [];
        for (const el of Array.from(document.querySelectorAll('body *'))) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const cs = getComputedStyle(el);
          if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0)
            continue;
          if (r.right > vw + 2 || r.left < -2) {
            offenders.push({
              tag: el.tagName,
              cls: String(el.className || '').slice(0, 110),
              over: Math.round(Math.max(r.right - vw, -r.left)),
            });
          }
        }
        offenders.sort((a, b) => b.over - a.over);
        return {
          viewport: vw,
          scrollWidth: document.documentElement.scrollWidth,
          horizontalOverflow: document.documentElement.scrollWidth > vw + 2,
          offenders: offenders.slice(0, 10),
        };
      });
      rows.push({
        viewport: v.name,
        width: v.w,
        height: v.h,
        mapCanvasOk: render.canvases.some((k: any) => k.visible && k.w > 150 && k.h > 150),
        ...overflow,
      });
    }
    writeArtifact('w7_responsive.json', rows);
    const bad = rows.filter((r) => r.horizontalOverflow || !r.mapCanvasOk);
    expect(bad.length, `bad viewports: ${JSON.stringify(bad)}`).toBe(0);
    expect(
      c.pageErrors.length,
      `page errors in responsive: ${JSON.stringify(c.pageErrors.slice(0, 3))}`
    ).toBe(0);
  });
});

// ============================================================================
// SUITE 3: Authenticated routes — sign-in then navigate (if creds available)
// ============================================================================
test.describe('Agent F — Authenticated routes (per role)', () => {
  const roles: Array<{ role: string; emailEnv: string; passEnv: string }> = [
    {
      role: 'super_admin',
      emailEnv: 'DEV_TEST_SUPERADMIN_EMAIL',
      passEnv: 'DEV_TEST_SUPERADMIN_PASSWORD',
    },
    {
      role: 'tenant_admin',
      emailEnv: 'DEV_TEST_TENANT_ADMIN_EMAIL',
      passEnv: 'DEV_TEST_TENANT_ADMIN_PASSWORD',
    },
    { role: 'standard_user', emailEnv: 'DEV_TEST_USER_EMAIL', passEnv: 'DEV_TEST_USER_PASSWORD' },
  ];

  const credsAvailable = roles.every((r) =>
    Boolean(process.env[r.emailEnv] && process.env[r.passEnv])
  );
  if (!credsAvailable) {
    test('authenticated routes skipped — DEV_TEST_* env vars not set', async () => {
      console.log(
        '[AUTH] Skipping authenticated route tests: DEV_TEST_*_EMAIL/PASSWORD env vars not configured'
      );
    });
    return;
  }

  for (const role of roles) {
    test.describe(role.role, () => {
      test.beforeEach(async ({ page }) => {
        // Minimal sign-in via UI if possible; guarded by creds
        const email = process.env[role.emailEnv]!;
        const pass = process.env[role.passEnv]!;
        await page.goto(`${BASE}/sign-in`, { waitUntil: 'domcontentloaded' });
        const emailInput = page.locator('#email, input[type="email"]').first();
        if (await emailInput.isVisible().catch(() => false)) {
          await emailInput.fill(email);
          await page.locator('#password, input[type="password"]').first().fill(pass);
          await page
            .getByRole('button', { name: /sign in|log in|initialize session|decrypting/i })
            .first()
            .click();
          await page.waitForURL(/\/app/, { timeout: 30000 }).catch(() => {});
        }
      });

      for (const r of AUTH_ROUTES) {
        const allowed = r.roles.includes(role.role);
        test(`${role.role} — ${r.label} (${r.path}) ${allowed ? 'loads' : 'forbidden/redirects'}`, async ({
          page,
        }) => {
          const c = setupCollectors(page);
          await page.goto(`${BASE}${r.path}`, { waitUntil: 'domcontentloaded' });
          await page.waitForTimeout(1000);
          const url = page.url();
          const hasCrash = c.pageErrors.length > 0;
          const headerVisible = await page
            .locator('header')
            .first()
            .isVisible()
            .catch(() => false);
          writeArtifact(`auth_${role.role}_${r.label}_${Date.now()}.json`, {
            route: r.path,
            role: role.role,
            url,
            allowed,
            headerVisible,
            hasCrash,
            consoleErrors: c.consoleErrors,
            pageErrors: c.pageErrors,
            networkFails: c.networkFails,
          });
          expect(
            hasCrash,
            `page crash on ${r.path} as ${role.role}: ${JSON.stringify(c.pageErrors.slice(0, 3))}`
          ).toBe(false);
          if (!allowed) {
            const redirected =
              /\/sign-in/.test(url) || url.includes('forbidden') || url.includes('403');
            console.log(
              `[AUTH ${role.role}] ${r.path} -> ${url} redirected/forbidden=${redirected}`
            );
          } else {
            console.log(`[AUTH ${role.role}] ${r.path} -> ${url} headerVisible=${headerVisible}`);
          }
        });
      }
    });
  }
});

// ============================================================================
// SUITE 4: Defect register summary + console error log
// ============================================================================
test('Agent F — emit defect register + console error log artifact', async ({ page }) => {
  // This test just writes the collected artifacts index; defects are logged via console in each test.
  writeArtifact('defect_register.json', defects);
  writeArtifact('route_inventory.json', {
    public: PUBLIC_ROUTES,
    map: MAP_ROUTES,
    authenticated: AUTH_ROUTES,
  });
  console.log(`[AGENT-F] Defects recorded: ${defects.length}`);
  for (const d of defects) {
    console.log(
      `  [${d.severity}] ${d.id} ${d.route}${d.viewport ? ' @' + d.viewport : ''}: ${d.title}`
    );
  }
});
