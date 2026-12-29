#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/responsive-layout-ci-audit.mjs
 * PURPOSE:
 *   Blocking Playwright responsive layout, reflow, 200% zoom, 3D map mode,
 *   HUD non-overlap, and authenticated `/app/*` verification suite for CI
 *   (`jobs.a11y-audit` in `.github/workflows/ci.yml`).
 *
 * RESPONSIBILITIES:
 *   - Assert zero horizontal overflow (`scrollWidth <= innerWidth`) and
 *     render-sanity across 320x568 (WCAG 1.4.10 Reflow), 768x1024 (tablet),
 *     1024x768 (compact desktop), and 1280x800 at 200% root font scaling.
 *   - Verify `/app/map3d` redirects into unified 3D map mode (`/app/map?view=3d&base=hybrid`).
 *   - Assert zero pairwise HUD/control bounding-box collisions and viewport
 *     containment across 2D and 3D map modes at 320px, 768px, 1024px, and 1280px.
 *   - Verify HUD mutual exclusivity (GIS agent rail vs Suitability Studio) and
 *     mobile Discovery sheet yielding `GuestMapTip`.
 *   - Verify authenticated `/app/*` routes using Playwright route-mocked
 *     Firebase Auth REST responses with runtime-synthesized JWT claims
 *     (zero live external secrets, zero production auth bypasses).
 *   - Write machine-readable JSON diagnostics (`summary.json`) for CI artifact upload.
 *
 * ARCHITECTURE ROLE:
 *   Blocking CI browser gate under `scripts/qa/`, peer of `scripts/qa/a11y-ci-audit.mjs`.
 *   Invoked by `.github/workflows/ci.yml` (`jobs.a11y-audit`).
 *
 * KEY ELEMENTS:
 *   - DEFAULT_VIEWPORTS, PUBLIC_LAYOUT_ROUTES, AUTH_APP_ROUTES, AUTH_ZOOM_ROUTES
 *   - rectsOverlap(), findPairwiseOverlaps(), buildSyntheticAuthToken()
 *   - installMockFirebaseAuthRoutes(), runResponsiveAudit(), main()
 *
 * DEPENDENCIES:
 *   - scripts/qa/a11y-assert.mjs (launchBrowser)
 *   - node:fs, node:path, node:url
 *
 * DATA FLOW:
 *   Input:  --base-url (default http://127.0.0.1:3001)
 *           --out-dir  (default qa_artifacts/responsive-ci)
 *           --screenshots-dir (optional directory for verification PNGs)
 *   Output: <out-dir>/summary.json, stdout diagnostics, exit code (0/1/2).
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to expand blocking Playwright CI verification across
 *     320px, 768px, 1024px, 200% zoom, 3D map mode, HUD non-overlap, and
 *     authenticated `/app/*` routes.
 *
 * AI AGENT NOTES:
 *   - Never embed static JWT literals (`eyJ...`) or real credentials; tokens
 *     are synthesized at runtime solely for mocked browser Auth REST responses.
 *   - Never loosen layout assertions to mask regressions; fix root layout CSS.
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './a11y-assert.mjs';

export const DEFAULT_VIEWPORTS = [
  { name: 'mobile-320', width: 320, height: 568 },
  { name: 'tablet-768', width: 768, height: 1024 },
  { name: 'compact-1024', width: 1024, height: 768 },
];

export const HUD_VIEWPORTS = [
  ...DEFAULT_VIEWPORTS,
  { name: 'desktop-1280', width: 1280, height: 800 },
];

export const ZOOM_VIEWPORT = { name: 'zoom-200-1280', width: 1280, height: 800 };

export const PUBLIC_LAYOUT_ROUTES = [
  '/',
  '/sources',
  '/rates',
  '/sign-in',
  '/app/map',
  '/app/map?view=3d&base=hybrid',
];

export const MAP_MODE_STATES = [
  { label: 'map-2d', path: '/app/map' },
  { label: 'map-3d', path: '/app/map?view=3d&base=hybrid' },
];

export const AUTH_APP_ROUTES = [
  '/app/dashboard',
  '/app/projects',
  '/app/deals',
  '/app/planning',
  '/app/suburbs',
  '/app/analytics',
  '/app/library',
  '/app/watchlists',
  '/app/profile',
];

export const AUTH_ZOOM_ROUTES = [
  '/app/dashboard',
  '/app/projects',
  '/app/deals',
  '/app/planning',
  '/app/profile',
];

export const HUD_ZONES = [
  ['MapSearchZone', '[data-zone="map-search"]'],
  ['MapWorkbenchActions', '[data-zone="map-workbench-actions"]'],
  ['GuestMapTip', 'aside[aria-label="Guest map getting started tip"]'],
  ['Discovery', 'button[aria-label="Open discovery panel"]'],
  ['UnifiedMapControlStack', '[data-overlay-id="map-controls"]'],
  ['RecentActivityPanel', '#open-recent-activities-btn'],
  ['MapLibreAttribution', '.maplibregl-ctrl-bottom-right'],
];

const RAIL_SELECTOR = '[data-overlay-id="map-right-rail"]';
const STUDIO_SELECTOR = '[role="dialog"]:has(h2:text-is("Spatial Suitability Studio")), [aria-label^="Spatial Suitability Studio"]';

/**
 * Axis-aligned bounding box intersection check (strict overlap, touching edges allowed).
 */
export function rectsOverlap(a, b, tolerance = 0.5) {
  return (
    a.x < b.x + b.width - tolerance &&
    a.x + a.width > b.x + tolerance &&
    a.y < b.y + b.height - tolerance &&
    a.y + a.height > b.y + tolerance
  );
}

/**
 * Returns all pairwise overlapping zone pairs from a map of `{ [zoneName]: Box }`.
 */
export function findPairwiseOverlaps(boxes, tolerance = 0.5) {
  const keys = Object.keys(boxes).filter((k) => Boolean(boxes[k]));
  const overlaps = [];
  for (let i = 0; i < keys.length; i += 1) {
    for (let j = i + 1; j < keys.length; j += 1) {
      const aName = keys[i];
      const bName = keys[j];
      if (rectsOverlap(boxes[aName], boxes[bName], tolerance)) {
        overlaps.push({
          a: aName,
          b: bName,
          boxA: boxes[aName],
          boxB: boxes[bName],
        });
      }
    }
  }
  return overlaps;
}

/**
 * Synthesizes an unsigned test-only JWT payload at runtime for Playwright's
 * mocked Firebase Auth REST handler. Avoids static token literals in source.
 */
export function buildSyntheticAuthToken({
  uid = 'ci-audit-user-001',
  email = 'ci-audit@capewise.test',
  role = 'standard_user',
  tenantId = 'tenant_ci_audit',
  nowSec = Math.floor(Date.now() / 1000),
} = {}) {
  const encodeSegment = (obj) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const header = { alg: 'none', typ: 'JWT' };
  const payload = {
    iss: 'https://securetoken.google.com/capewise-fd-dev',
    aud: 'capewise-fd-dev',
    auth_time: nowSec - 60,
    user_id: uid,
    sub: uid,
    iat: nowSec - 60,
    exp: nowSec + 3600,
    email,
    email_verified: true,
    role,
    tenantId,
    firebase: {
      identities: { email: [email] },
      sign_in_provider: 'password',
    },
  };
  return [encodeSegment(header), encodeSegment(payload), 'ci-mock-sig'].join('.');
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function routeSlug(routePath) {
  return routePath.replace(/^\/|\/$/g, '').replace(/[^a-zA-Z0-9]+/g, '-') || 'root';
}

async function measureOverflowAndSanity(page) {
  return page.evaluate(() => {
    const scrollWidth = document.documentElement.scrollWidth;
    const innerWidth = window.innerWidth;
    const overflow = scrollWidth > innerWidth;
    const offenders = [];

    if (overflow) {
      for (const el of document.querySelectorAll('body *')) {
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0 || rect.right <= innerWidth + 1) continue;
        const cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        offenders.push({
          tag: el.tagName.toLowerCase(),
          className: String(el.className || '').slice(0, 80),
          right: Math.round(rect.right),
          width: Math.round(rect.width),
          text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 50),
        });
        if (offenders.length >= 6) break;
      }
    }

    return {
      pathname: window.location.pathname,
      search: window.location.search,
      scrollWidth,
      innerWidth,
      overflow,
      offenders,
      nodes: document.querySelectorAll('*').length,
      controls: document.querySelectorAll('button, a[href], input, select, textarea').length,
      h1: document.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 80) || null,
      onboardingGate: Boolean(document.querySelector('[data-testid="tenant-onboarding-gate"]')),
    };
  });
}

async function applyRootFont200(page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    root.style.setProperty('font-size', '200%', 'important');
    const px = Number.parseFloat(window.getComputedStyle(root).fontSize);
    return { rootFontSizePx: px, applied: Number.isFinite(px) && px >= 30 };
  });
}

async function measureVisibleHudBoxes(page) {
  const boxes = {};
  for (const [label, selector] of HUD_ZONES) {
    const loc = page.locator(selector).first();
    if ((await loc.count()) > 0 && (await loc.isVisible())) {
      const box = await loc.boundingBox();
      if (box && box.width > 0 && box.height > 0) {
        boxes[label] = {
          x: Math.round(box.x * 10) / 10,
          y: Math.round(box.y * 10) / 10,
          width: Math.round(box.width * 10) / 10,
          height: Math.round(box.height * 10) / 10,
        };
      }
    }
  }
  return boxes;
}

async function installMockFirebaseAuthRoutes(context, session) {
  const { uid, email, displayName, idToken } = session;
  await context.route(/identitytoolkit\.googleapis\.com/, async (route) => {
    const url = route.request().url();
    if (url.includes('accounts:signInWithPassword')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          kind: 'identitytoolkit#VerifyPasswordResponse',
          localId: uid,
          email,
          displayName,
          idToken,
          registered: true,
          refreshToken: 'ci-mock-refresh',
          expiresIn: '3600',
        }),
      });
      return;
    }
    if (url.includes('accounts:lookup')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          kind: 'identitytoolkit#GetAccountInfoResponse',
          users: [
            {
              localId: uid,
              email,
              displayName,
              emailVerified: true,
              providerUserInfo: [{ providerId: 'password', email, federatedId: email }],
            },
          ],
        }),
      });
      return;
    }
    await route.abort();
  });

  await context.route(/securetoken\.googleapis\.com/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        access_token: idToken,
        expires_in: '3600',
        token_type: 'Bearer',
        refresh_token: 'ci-mock-refresh',
        id_token: idToken,
        user_id: uid,
        project_id: 'capewise-fd-dev',
      }),
    });
  });

  await context.route(/firestore\.googleapis\.com/, (route) => route.abort());
}

async function createAuthenticatedPage(browser, viewport, baseUrl) {
  const uid = 'ci-audit-user-001';
  const email = 'ci-audit@capewise.test';
  const displayName = 'CI Audit User';
  const idToken = buildSyntheticAuthToken({
    uid,
    email,
    role: 'standard_user',
    tenantId: 'tenant_ci_audit',
  });

  const ctx = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
  await installMockFirebaseAuthRoutes(ctx, { uid, email, displayName, idToken });

  const page = await ctx.newPage();
  await page.addInitScript((userId) => {
    localStorage.setItem('capewise_onboarding_completed', 'true');
    localStorage.setItem('capewise_tour_completed', 'true');
    localStorage.setItem(`capewise_onboarded_${userId}`, 'true');
  }, uid);

  await page.goto(`${baseUrl}/sign-in`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('#email', { timeout: 15000 });
  await page.fill('#email', email);
  await page.fill('#password', 'ci-mock-session-input');
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/app\//, { timeout: 20000 });
  return { ctx, page };
}

async function maybeCaptureScreenshot(page, screenshotsDir, filename) {
  if (!screenshotsDir) return;
  fs.mkdirSync(screenshotsDir, { recursive: true });
  await page.screenshot({ path: path.join(screenshotsDir, filename), fullPage: false });
}

async function main() {
  const baseUrl = arg('base-url', 'http://127.0.0.1:3001').replace(/\/$/, '');
  const outDir = arg('out-dir', 'qa_artifacts/responsive-ci');
  const screenshotsDir = arg('screenshots-dir', '');

  // Preflight: unreachable server must abort fail-closed.
  try {
    const res = await fetch(`${baseUrl}/`, { method: 'GET' });
    if (!res.ok) {
      console.error(`ERROR: ${baseUrl}/ returned HTTP ${res.status}. Aborting fail-closed.`);
      process.exit(2);
    }
  } catch (err) {
    console.error(`ERROR: ${baseUrl}/ is not reachable (${err.message}). Start dist/server.cjs first.`);
    process.exit(2);
  }

  fs.mkdirSync(outDir, { recursive: true });
  const browser = await launchBrowser();

  const failures = [];
  let toolingError = false;
  const recordCheck = (category, name, ok, detail = '') => {
    const tag = ok ? 'PASS' : 'FAIL';
    console.log(`${tag} [${category}] ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) {
      failures.push({ category, name, detail });
    }
  };

  const report = {
    at: new Date().toISOString(),
    baseUrl,
    publicReflow: [],
    zoom200: [],
    mapHudMatrix: [],
    map3dRedirect: null,
    hudExclusivity: [],
    authenticatedRoutes: [],
    authenticatedZoom200: [],
  };

  try {
    // 1. Public & guest routes across 320px, 768px, 1024px
    for (const vp of DEFAULT_VIEWPORTS) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      const page = await ctx.newPage();
      for (const route of PUBLIC_LAYOUT_ROUTES) {
        await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForTimeout(route.startsWith('/app/map') ? 3500 : 1000);
        const m = await measureOverflowAndSanity(page);
        if (m.nodes <= 20 || m.controls <= 0) {
          console.error(`ERROR: ${route} [${vp.name}] failed render-sanity (nodes=${m.nodes}, controls=${m.controls}).`);
          toolingError = true;
        }
        const ok = !m.overflow;
        const detail = ok
          ? `scrollWidth=${m.scrollWidth} <= innerWidth=${m.innerWidth}`
          : `scrollWidth=${m.scrollWidth} > innerWidth=${m.innerWidth} offenders=${JSON.stringify(m.offenders)}`;
        recordCheck('public-reflow', `${vp.name} ${route}`, ok, detail);
        report.publicReflow.push({ viewport: vp.name, route, ...m, ok });

        if (
          screenshotsDir &&
          ((vp.name === 'mobile-320' && (route === '/' || route === '/app/map')) ||
            (vp.name === 'tablet-768' && (route === '/' || route === '/app/map?view=3d&base=hybrid')) ||
            (vp.name === 'compact-1024' && route === '/app/map?view=3d&base=hybrid'))
        ) {
          await maybeCaptureScreenshot(page, screenshotsDir, `responsive-${vp.name}-${routeSlug(route)}.png`);
        }
      }
      await ctx.close();
    }

    // 2. 200% root font zoom at 1280x800 on public & guest routes
    {
      const ctx = await browser.newContext({
        viewport: { width: ZOOM_VIEWPORT.width, height: ZOOM_VIEWPORT.height },
      });
      const page = await ctx.newPage();
      for (const route of PUBLIC_LAYOUT_ROUTES) {
        await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForTimeout(route.startsWith('/app/map') ? 3500 : 1000);
        const applied = await applyRootFont200(page);
        if (!applied.applied) {
          console.error(`ERROR: 200% root font scaling did not apply on ${route} (fontSize=${applied.rootFontSizePx}px).`);
          toolingError = true;
        }
        await page.waitForTimeout(250);
        const m = await measureOverflowAndSanity(page);
        const ok = applied.applied && !m.overflow;
        const detail = ok
          ? `rootFont=${applied.rootFontSizePx}px scrollWidth=${m.scrollWidth}/${m.innerWidth}`
          : `rootFont=${applied.rootFontSizePx}px scrollWidth=${m.scrollWidth}/${m.innerWidth} offenders=${JSON.stringify(m.offenders)}`;
        recordCheck('zoom-200', `${route}`, ok, detail);
        report.zoom200.push({ route, ...applied, ...m, ok });
      }
      await ctx.close();
    }

    // 3. /app/map3d redirect verification
    {
      const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
      const page = await ctx.newPage();
      await page.goto(`${baseUrl}/app/map3d`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForURL(/\/app\/map\?.*view=3d/, { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(3000);
      const landedUrl = new URL(page.url());
      const redirected = landedUrl.pathname === '/app/map' && landedUrl.searchParams.get('view') === '3d';
      const hasControls = (await page.locator('[data-overlay-id="map-controls"]').count()) > 0;
      const ok = redirected && hasControls;
      recordCheck(
        'map-3d-redirect',
        '/app/map3d -> /app/map?view=3d',
        ok,
        `landed=${landedUrl.pathname}${landedUrl.search} controls=${hasControls}`
      );
      report.map3dRedirect = { landed: `${landedUrl.pathname}${landedUrl.search}`, redirected, hasControls, ok };
      await ctx.close();
    }

    // 4. 2D & 3D Map HUD non-overlap + containment matrix across 320px, 768px, 1024px, 1280px
    for (const mode of MAP_MODE_STATES) {
      for (const vp of HUD_VIEWPORTS) {
        const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
        const page = await ctx.newPage();
        await page.goto(`${baseUrl}${mode.path}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForTimeout(4000);

        const boxes = await measureVisibleHudBoxes(page);
        const overlaps = findPairwiseOverlaps(boxes);
        const controlsBox = boxes.UnifiedMapControlStack || null;
        const controlsContained =
          Boolean(controlsBox) &&
          controlsBox.y >= -1 &&
          controlsBox.y + controlsBox.height <= vp.height + 1;

        const hasCoreHud = Boolean(boxes.MapSearchZone && boxes.MapWorkbenchActions && controlsBox);
        if (!hasCoreHud) {
          console.error(`ERROR: ${mode.label} [${vp.name}] missing core HUD zones: ${Object.keys(boxes).join(', ')}`);
          toolingError = true;
        }

        const overlapOk = overlaps.length === 0;
        recordCheck(
          'hud-collision',
          `${mode.label} ${vp.name} zero pairwise overlaps`,
          overlapOk,
          overlapOk
            ? `zones=${Object.keys(boxes).join(',')}`
            : overlaps.map((o) => `${o.a}<->${o.b} (${JSON.stringify(o.boxA)} vs ${JSON.stringify(o.boxB)})`).join('; ')
        );
        recordCheck(
          'hud-containment',
          `${mode.label} ${vp.name} UnifiedMapControlStack within viewport`,
          controlsContained,
          controlsBox ? `y=${controlsBox.y}..${Math.round(controlsBox.y + controlsBox.height)} viewportH=${vp.height}` : 'missing'
        );

        report.mapHudMatrix.push({
          mode: mode.label,
          viewport: vp.name,
          boxes,
          overlaps,
          controlsContained,
          ok: hasCoreHud && overlapOk && controlsContained,
        });

        // Mobile 320px Discovery sheet yields GuestMapTip
        if (mode.label === 'map-2d' && vp.name === 'mobile-320') {
          const openBtn = page.locator('button[aria-label="Open discovery panel"]').first();
          await openBtn.click();
          await page.waitForTimeout(400);
          const tipOpenCount = await page.locator('aside[aria-label="Guest map getting started tip"]').count();
          recordCheck(
            'hud-exclusivity',
            'mobile-320 GuestMapTip yields when Discovery sheet opens',
            tipOpenCount === 0,
            `matches=${tipOpenCount}`
          );
          const closeBtn = page.locator('button[aria-label="Close discovery panel"]').first();
          await closeBtn.click();
          await page.waitForTimeout(400);
          const tipClosedCount = await page.locator('aside[aria-label="Guest map getting started tip"]').count();
          recordCheck(
            'hud-exclusivity',
            'mobile-320 GuestMapTip restores when Discovery sheet closes',
            tipClosedCount > 0,
            `matches=${tipClosedCount}`
          );
          report.hudExclusivity.push({
            check: 'mobile-320-discovery-yield',
            tipOpenCount,
            tipClosedCount,
            ok: tipOpenCount === 0 && tipClosedCount > 0,
          });
        }

        // Compact 1024px GIS agent rail <-> Suitability Studio mutual exclusivity
        if (mode.label === 'map-2d' && vp.name === 'compact-1024') {
          await page.evaluate(() => {
            window.dispatchEvent(new CustomEvent('capewise:open-gis-agent'));
          });
          await page.locator(RAIL_SELECTOR).first().waitFor({ state: 'attached', timeout: 5000 }).catch(() => {});
          const railOpen = await page.locator(RAIL_SELECTOR).count();
          await page.evaluate(() => {
            window.dispatchEvent(
              new CustomEvent('capewise:hud:exclusive-expand', { detail: { source: 'suitability-studio' } })
            );
          });
          await page.locator(RAIL_SELECTOR).first().waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
          const railAfterStudio = await page.locator(RAIL_SELECTOR).count();
          await page.evaluate(() => {
            window.dispatchEvent(
              new CustomEvent('capewise:open-suitability-studio', {
                detail: { selectedParcel: { erf: '123456', ward: 'Test', areaSqm: 400 }, coordinates: [18.42, -33.92] },
              })
            );
          });
          await page.locator(STUDIO_SELECTOR).first().waitFor({ state: 'attached', timeout: 5000 }).catch(() => {});
          const studioOpen = await page.locator(STUDIO_SELECTOR).count();
          await page.evaluate(() => {
            window.dispatchEvent(
              new CustomEvent('capewise:hud:exclusive-expand', { detail: { source: 'gis-agent' } })
            );
          });
          await page.locator(STUDIO_SELECTOR).first().waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
          const studioAfterRail = await page.locator(STUDIO_SELECTOR).count();

          const exclOk = railOpen > 0 && railAfterStudio === 0 && studioOpen > 0 && studioAfterRail === 0;
          recordCheck(
            'hud-exclusivity',
            'compact-1024 GIS agent rail <-> Suitability Studio mutual exclusivity',
            exclOk,
            `rail=${railOpen}->${railAfterStudio} studio=${studioOpen}->${studioAfterRail}`
          );
          report.hudExclusivity.push({
            check: 'compact-1024-rail-studio-exclusivity',
            railOpen,
            railAfterStudio,
            studioOpen,
            studioAfterRail,
            ok: exclOk,
          });
        }

        await ctx.close();
      }
    }

    // 5. Authenticated /app/* routes across 320px, 768px, 1024px
    for (const vp of DEFAULT_VIEWPORTS) {
      const { ctx, page } = await createAuthenticatedPage(browser, vp, baseUrl);
      for (const route of AUTH_APP_ROUTES) {
        await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.locator('h1').first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
        await page.waitForTimeout(350);
        const m = await measureOverflowAndSanity(page);
        const landedOnRoute = m.pathname === route && !m.onboardingGate;
        const ok = landedOnRoute && Boolean(m.h1) && !m.overflow;
        const detail = ok
          ? `h1="${m.h1}" scrollWidth=${m.scrollWidth}/${m.innerWidth}`
          : `landed=${m.pathname} onboarding=${m.onboardingGate} h1=${JSON.stringify(m.h1)} scrollWidth=${m.scrollWidth}/${m.innerWidth} offenders=${JSON.stringify(m.offenders)}`;
        recordCheck('auth-reflow', `${vp.name} ${route}`, ok, detail);
        report.authenticatedRoutes.push({ viewport: vp.name, route, ...m, ok });

        if (
          screenshotsDir &&
          route === '/app/dashboard' &&
          (vp.name === 'mobile-320' || vp.name === 'compact-1024')
        ) {
          await maybeCaptureScreenshot(page, screenshotsDir, `responsive-auth-${vp.name}-dashboard.png`);
        }
      }
      await ctx.close();
    }

    // 6. Authenticated /app/* routes at 200% root font scaling (1280x800)
    {
      const { ctx, page } = await createAuthenticatedPage(browser, ZOOM_VIEWPORT, baseUrl);
      for (const route of AUTH_ZOOM_ROUTES) {
        await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.locator('h1').first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
        const applied = await applyRootFont200(page);
        if (!applied.applied) {
          console.error(`ERROR: 200% root font scaling did not apply on ${route}.`);
          toolingError = true;
        }
        await page.waitForTimeout(300);
        const m = await measureOverflowAndSanity(page);
        const ok = applied.applied && m.pathname === route && !m.onboardingGate && Boolean(m.h1) && !m.overflow;
        const detail = ok
          ? `rootFont=${applied.rootFontSizePx}px scrollWidth=${m.scrollWidth}/${m.innerWidth}`
          : `rootFont=${applied.rootFontSizePx}px landed=${m.pathname} scrollWidth=${m.scrollWidth}/${m.innerWidth} offenders=${JSON.stringify(m.offenders)}`;
        recordCheck('auth-zoom-200', `${route}`, ok, detail);
        report.authenticatedZoom200.push({ route, ...applied, ...m, ok });
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
  }

  const summary = {
    ...report,
    toolingError,
    failureCount: failures.length,
    failures,
  };
  const summaryPath = path.join(outDir, 'summary.json');
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
  console.log(`\nWrote responsive layout diagnostics to ${summaryPath}`);

  if (toolingError) {
    console.error('ABORT: one or more checks encountered a tooling or render-sanity error.');
    process.exit(2);
  }
  if (failures.length > 0) {
    console.error(`FAIL: ${failures.length} responsive layout / HUD check(s) failed.`);
    process.exit(1);
  }
  console.log('PASS: all responsive layout, reflow, 200% zoom, 3D map, HUD non-overlap, and authenticated /app/* checks passed.');
  process.exit(0);
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  await main();
}
