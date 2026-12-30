#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/responsive-layout-ci-audit.mjs
 * PURPOSE:
 *   Blocking Playwright responsive layout, WCAG 1.4.10 Reflow, 200% root
 *   font scaling, /app/map3d redirect, and Map HUD non-overlap/exclusivity
 *   audit harness for CI (`jobs.a11y-audit` in `.github/workflows/ci.yml`).
 *
 * RESPONSIBILITIES:
 *   - Verify zero horizontal overflow (`scrollWidth <= innerWidth`) and
 *     render-sanity across 320x568, 768x1024, 1024x768, and 1280x800@200%
 *     root font scale on public/guest routes.
 *   - Verify `/app/map3d` redirects cleanly into unified 3D mode
 *     (`/app/map?view=3d&base=hybrid`).
 *   - Verify zero pairwise HUD/control bounding-box collisions and viewport
 *     containment across 2D and 3D map modes at 320px, 768px, 1024px, and
 *     1280px, plus HUD mutual exclusivity (mobile Discovery sheet yielding
 *     `GuestMapTip` at 320px; GIS agent rail <-> Suitability Studio at 1024px).
 *   - Verify authenticated `/app/*` workspace routes across 320x568, 768x1024,
 *     1024x768, and 1280x800@200% using Playwright route-mocked Firebase Auth
 *     REST responses with runtime-synthesized JWT claims (zero static secrets
 *     or production auth bypasses).
 *   - Write machine-readable JSON summary (`<out-dir>/summary.json`) for CI
 *     artifact upload.
 *
 * ARCHITECTURE ROLE:
 *   CI blocking gate under `scripts/qa/`, paired with `scripts/qa/a11y-ci-audit.mjs`
 *   in `.github/workflows/ci.yml` (`jobs.a11y-audit`, gated by `jobs.gate`).
 *
 * KEY ELEMENTS:
 *   - PUBLIC_RESPONSIVE_ROUTES, AUTHENTICATED_RESPONSIVE_ROUTES
 *   - RESPONSIVE_VIEWPORTS, HUD_VIEWPORTS
 *   - createSyntheticAuthJwt(): runtime base64url JWT synthesis (no static literals)
 *   - rectsOverlap(), findPairwiseCollisions(), checkViewportContainment()
 *   - checkHorizontalOverflow(), isUnifiedMap3DRedirect()
 *   - main(): multi-phase Playwright audit emitting summary.json (exit 0/1/2)
 *
 * DEPENDENCIES:
 *   - scripts/qa/a11y-assert.mjs (`launchBrowser`)
 *   - node:fs, node:path, node:url
 *
 * DATA FLOW:
 *   Input:  --base-url (default http://127.0.0.1:3001)
 *           --out-dir  (default a11y-audit-out/responsive)
 *           --settle   (default 1500 ms)
 *   Output: <out-dir>/summary.json, stdout diagnostics, exit code (0/1/2).
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial implementation replacing closed unmerged PR #1812,
 *     built cleanly off master with runtime-synthesized JWT mocking and full
 *     public, authenticated, redirect, and 2D/3D HUD verification.
 *
 * AI AGENT NOTES:
 *   - Never embed static JWTs or token literals in this file; always synthesize
 *     claims dynamically at runtime via `createSyntheticAuthJwt()`.
 *   - Never bypass authentication in production code; use Playwright route
 *     interception on Firebase Identity Toolkit / Secure Token REST endpoints.
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './a11y-assert.mjs';

export const PUBLIC_RESPONSIVE_ROUTES = [
  '/',
  '/sources',
  '/rates',
  '/sign-in',
  '/app/map',
  '/app/map?view=3d&base=hybrid',
];

export const AUTHENTICATED_RESPONSIVE_ROUTES = [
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

export const RESPONSIVE_VIEWPORTS = [
  { id: 'mobile-320', width: 320, height: 568, fontScalePercent: 100 },
  { id: 'tablet-768', width: 768, height: 1024, fontScalePercent: 100 },
  { id: 'compact-1024', width: 1024, height: 768, fontScalePercent: 100 },
  { id: 'desktop-1280-200pct', width: 1280, height: 800, fontScalePercent: 200 },
];

export const HUD_VIEWPORTS = [
  { id: 'mobile-320', width: 320, height: 568 },
  { id: 'tablet-768', width: 768, height: 1024 },
  { id: 'compact-1024', width: 1024, height: 768 },
  { id: 'desktop-1280', width: 1280, height: 800 },
];

export const HUD_OVERLAY_ENTRIES = [
  ['MapSearchZone', '[data-zone="map-search"]'],
  ['MapWorkbenchActions', '[data-zone="map-workbench-actions"]'],
  ['SpatialActionPill', '[role="toolbar"][aria-label="Spatial Action Bar"]'],
  ['map-orientation-telemetry', '[data-overlay-id="map-orientation-telemetry"]'],
  ['GeographicScopeBar', '[data-overlay-id="geographic-scope-bar"]'],
  ['map-empty-state', '[data-overlay-id="map-empty-state"]'],
  ['MapLegend', '[data-overlay-id="map-legend"]'],
  ['GuestMapTip', 'aside[aria-label="Guest map getting started tip"]'],
  ['OverviewMiniMap', 'button[aria-label="Maximize mini-map"], button[aria-label="Minimize mini-map"]'],
  ['mobile-reopen-dock', '[data-overlay-id="mobile-reopen-dock"]'],
  ['UnifiedMapControlStack', '[data-overlay-id="map-controls"]'],
  ['basemap-flyout', '[data-overlay-id="basemap-flyout"]'],
  ['viewpoints-3d-flyout', '[data-overlay-id="viewpoints-3d-flyout"]'],
  ['MapLibreAttribution', '.maplibregl-ctrl-bottom-right'],
];

const DEFAULT_OVERLAP_TOLERANCE_PX = 0.5;
const DEFAULT_CONTAINMENT_TOLERANCE_PX = 1;

/**
 * Runtime-synthesize an unsigned JWT structure for Playwright-mocked Firebase
 * Auth REST responses. Zero static JWT or secret literals appear in source.
 */
export function createSyntheticAuthJwt({
  uid = 'ci-responsive-audit-user',
  email = 'ci-audit@capewise.local',
  tenantId = 'tenant-ci-responsive-audit',
  role = 'standard_user',
  projectId = 'capewise-fd-dev',
  nowSec = Math.floor(Date.now() / 1000),
  ttlSec = 3600,
} = {}) {
  const header = { alg: 'none', typ: 'JWT' };
  const payload = {
    iss: `https://securetoken.google.com/${projectId}`,
    aud: projectId,
    auth_time: nowSec,
    user_id: uid,
    sub: uid,
    iat: nowSec,
    exp: nowSec + ttlSec,
    email,
    email_verified: true,
    tenantId,
    role,
    firebase: {
      identities: { email: [email] },
      sign_in_provider: 'password',
    },
  };
  const encodeSegment = (obj) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const signatureSegment = Buffer.from(`ci-mock-${uid}-${nowSec}`, 'utf8').toString('base64url');
  return `${encodeSegment(header)}.${encodeSegment(payload)}.${signatureSegment}`;
}

/**
 * Check whether two axis-aligned rectangles intersect beyond a sub-pixel tolerance.
 */
export function rectsOverlap(a, b, tolerancePx = DEFAULT_OVERLAP_TOLERANCE_PX) {
  if (!a || !b) return false;
  if (a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return false;
  return (
    a.x < b.x + b.width - tolerancePx &&
    a.x + a.width > b.x + tolerancePx &&
    a.y < b.y + b.height - tolerancePx &&
    a.y + a.height > b.y + tolerancePx
  );
}

/**
 * Find all pairwise bounding-box collisions among visible HUD elements.
 */
export function findPairwiseCollisions(boxes, tolerancePx = DEFAULT_OVERLAP_TOLERANCE_PX) {
  const keys = Object.keys(boxes).filter((k) => Boolean(boxes[k]));
  const collisions = [];
  for (let i = 0; i < keys.length; i += 1) {
    for (let j = i + 1; j < keys.length; j += 1) {
      const aName = keys[i];
      const bName = keys[j];
      const a = boxes[aName];
      const b = boxes[bName];
      if (rectsOverlap(a, b, tolerancePx)) {
        collisions.push({
          a: aName,
          b: bName,
          aBox: roundBox(a),
          bBox: roundBox(b),
        });
      }
    }
  }
  return collisions;
}

/**
 * Check that every visible HUD bounding box stays within the viewport rectangle.
 */
export function checkViewportContainment(
  boxes,
  viewport,
  tolerancePx = DEFAULT_CONTAINMENT_TOLERANCE_PX,
) {
  const violations = [];
  for (const [name, box] of Object.entries(boxes)) {
    if (!box) continue;
    const outLeft = box.x < -tolerancePx;
    const outTop = box.y < -tolerancePx;
    const outRight = box.x + box.width > viewport.width + tolerancePx;
    const outBottom = box.y + box.height > viewport.height + tolerancePx;
    if (outLeft || outTop || outRight || outBottom) {
      violations.push({
        element: name,
        box: roundBox(box),
        viewport: { width: viewport.width, height: viewport.height },
        edges: {
          left: outLeft,
          top: outTop,
          right: outRight,
          bottom: outBottom,
        },
      });
    }
  }
  return violations;
}

/**
 * Evaluate horizontal overflow from DOM scrollWidth and innerWidth measurements.
 */
export function checkHorizontalOverflow({ scrollWidth, innerWidth }) {
  const excessPx = Math.max(0, Math.round((scrollWidth - innerWidth) * 100) / 100);
  return {
    ok: scrollWidth <= innerWidth,
    scrollWidth,
    innerWidth,
    excessPx,
  };
}

/**
 * Validate that `/app/map3d` redirected into unified 3D mode on `/app/map?view=3d&base=hybrid`.
 */
export function isUnifiedMap3DRedirect(landedUrl) {
  try {
    const parsed = new URL(landedUrl);
    return (
      parsed.pathname === '/app/map' &&
      parsed.searchParams.get('view') === '3d' &&
      parsed.searchParams.get('base') === 'hybrid'
    );
  } catch {
    return false;
  }
}

function roundBox(box) {
  return {
    x: Math.round(box.x * 10) / 10,
    y: Math.round(box.y * 10) / 10,
    width: Math.round(box.width * 10) / 10,
    height: Math.round(box.height * 10) / 10,
  };
}

function arg(name, fallback) {
  const idx = process.argv.indexOf(`--${name}`);
  return idx > -1 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

async function applyFontScale(page, fontScalePercent) {
  if (!fontScalePercent || fontScalePercent === 100) {
    return { applied: true, rootFontSizePx: 16 };
  }
  return page.evaluate((pct) => {
    const root = document.documentElement;
    root.style.setProperty('font-size', `${pct}%`, 'important');
    const px = Number.parseFloat(window.getComputedStyle(root).fontSize);
    return {
      applied: Number.isFinite(px) && px >= (pct / 100) * 15,
      rootFontSizePx: px,
    };
  }, fontScalePercent);
}

async function resetFontScale(page) {
  await page.evaluate(() => {
    document.documentElement.style.removeProperty('font-size');
  });
}

async function measureOverflowAndSanity(page) {
  return page.evaluate(() => {
    const innerWidth = window.innerWidth;
    const scrollWidth = document.documentElement.scrollWidth;
    const bodyScrollWidth = document.body ? document.body.scrollWidth : 0;
    const nodes = document.querySelectorAll('*').length;
    const buttons = document.querySelectorAll('button, a[href], input, select, textarea').length;
    const offenders = [];

    if (scrollWidth > innerWidth) {
      for (const el of document.querySelectorAll('body *')) {
        if (!(el instanceof HTMLElement)) continue;
        const cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        if (r.right > innerWidth + 1 || r.left < -1) {
          offenders.push({
            tag: el.tagName.toLowerCase(),
            id: el.id || null,
            className: typeof el.className === 'string' ? el.className.slice(0, 120) : '',
            left: Math.round(r.left * 10) / 10,
            right: Math.round(r.right * 10) / 10,
            width: Math.round(r.width * 10) / 10,
            text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60),
          });
          if (offenders.length >= 12) break;
        }
      }
    }

    return {
      innerWidth,
      scrollWidth,
      bodyScrollWidth,
      nodes,
      buttons,
      title: document.title,
      hasErrorBoundary: Boolean(document.querySelector('[data-testid="route-error-boundary"]')),
      offenders,
    };
  });
}

async function measureHudBoxes(page) {
  const boxes = {};
  for (const [label, selector] of HUD_OVERLAY_ENTRIES) {
    const loc = page.locator(selector).first();
    if ((await loc.count()) > 0 && (await loc.isVisible())) {
      if (label === 'OverviewMiniMap') {
        boxes[label] = await loc.evaluate((el) => {
          const card = el.closest('.rounded-xl') || el;
          const r = card.getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height };
        });
      } else {
        boxes[label] = await loc.boundingBox();
      }
    } else {
      boxes[label] = null;
    }
  }
  return boxes;
}

async function navigateAndSettle(page, url, settleMs, { waitForMapControls = false } = {}) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForSelector('#root > *', { timeout: 20000 }).catch(() => {});
  if (waitForMapControls) {
    await page.waitForSelector('[data-overlay-id="map-controls"]', { timeout: 20000 }).catch(() => {});
  }
  await page.waitForTimeout(settleMs);
}

async function installFirebaseAuthMocks(context, mockUser) {
  const jwt = createSyntheticAuthJwt(mockUser);
  const refreshSegment = Buffer.from(`ci-refresh-${mockUser.uid}`, 'utf8').toString('base64url');
  const nowMs = String(Date.now());

  await context.route('**/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        kind: 'identitytoolkit#VerifyPasswordResponse',
        localId: mockUser.uid,
        email: mockUser.email,
        displayName: mockUser.displayName,
        idToken: jwt,
        registered: true,
        refreshToken: refreshSegment,
        expiresIn: '3600',
      }),
    });
  });

  await context.route('**/identitytoolkit.googleapis.com/v1/accounts:lookup*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        kind: 'identitytoolkit#GetAccountInfoResponse',
        users: [
          {
            localId: mockUser.uid,
            email: mockUser.email,
            displayName: mockUser.displayName,
            emailVerified: true,
            validSince: String(Math.floor(Date.now() / 1000) - 60),
            lastLoginAt: nowMs,
            createdAt: nowMs,
            customAttributes: JSON.stringify({
              tenantId: mockUser.tenantId,
              role: mockUser.role,
            }),
          },
        ],
      }),
    });
  });

  await context.route('**/securetoken.googleapis.com/v1/token*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        access_token: jwt,
        expires_in: '3600',
        token_type: 'Bearer',
        refresh_token: refreshSegment,
        id_token: jwt,
        user_id: mockUser.uid,
        project_id: mockUser.projectId,
      }),
    });
  });

  // Prevent offline/CI Firestore long-poll retries from stalling page hydration.
  await context.route('**/firestore.googleapis.com/**', async (route) => {
    await route.abort('failed');
  });
}

async function runPublicResponsiveAudit(browser, baseUrl, settleMs) {
  const results = [];
  let failureCount = 0;
  let toolingErrors = 0;

  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  const page = await context.newPage();

  try {
    for (const route of PUBLIC_RESPONSIVE_ROUTES) {
      const isMapRoute = route.startsWith('/app/map');
      await navigateAndSettle(page, `${baseUrl}${route}`, isMapRoute ? Math.max(settleMs, 2000) : settleMs, {
        waitForMapControls: isMapRoute,
      });

      for (const vp of RESPONSIVE_VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.waitForTimeout(isMapRoute ? 450 : 250);

        const scaleRes = await applyFontScale(page, vp.fontScalePercent);
        if (vp.fontScalePercent > 100) {
          await page.waitForTimeout(250);
        }

        const metrics = await measureOverflowAndSanity(page);
        const overflow = checkHorizontalOverflow(metrics);
        const renderSanityOk = metrics.nodes > 20 && metrics.buttons > 0 && !metrics.hasErrorBoundary;
        const scaleOk = scaleRes.applied;

        if (!renderSanityOk || !scaleOk) {
          toolingErrors += 1;
        }
        if (!overflow.ok) {
          failureCount += 1;
        }

        const status = overflow.ok && renderSanityOk && scaleOk ? 'PASS' : 'FAIL';
        console.log(
          `${status} [public] ${route} @ ${vp.id} (${vp.width}x${vp.height}${vp.fontScalePercent > 100 ? ` @${vp.fontScalePercent}%` : ''}) ` +
          `scrollWidth=${metrics.scrollWidth}/${metrics.innerWidth} excess=${overflow.excessPx}px dom=${metrics.nodes} controls=${metrics.buttons}`,
        );
        if (!overflow.ok && metrics.offenders.length > 0) {
          for (const off of metrics.offenders.slice(0, 5)) {
            console.log(`    offender <${off.tag}${off.id ? `#${off.id}` : ''}> left=${off.left} right=${off.right} w=${off.width} "${off.text}"`);
          }
        }

        results.push({
          route,
          viewport: vp.id,
          width: vp.width,
          height: vp.height,
          fontScalePercent: vp.fontScalePercent,
          rootFontSizePx: scaleRes.rootFontSizePx,
          landed: page.url(),
          overflow,
          renderSanityOk,
          scaleOk,
          domNodes: metrics.nodes,
          controls: metrics.buttons,
          offenders: metrics.offenders,
        });

        if (vp.fontScalePercent > 100) {
          await resetFontScale(page);
        }
      }
    }
  } finally {
    await context.close();
  }

  return { results, failureCount, toolingErrors };
}

async function runMap3DRedirectAudit(browser, baseUrl, settleMs) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  try {
    await navigateAndSettle(page, `${baseUrl}/app/map3d`, Math.max(settleMs, 2000), {
      waitForMapControls: true,
    });
    const landed = page.url();
    const ok = isUnifiedMap3DRedirect(landed);
    console.log(`${ok ? 'PASS' : 'FAIL'} [redirect] /app/map3d -> ${landed}`);
    return { ok, requested: `${baseUrl}/app/map3d`, landed };
  } finally {
    await context.close();
  }
}

async function runMapHudAudit(browser, baseUrl, settleMs) {
  const checks = [];
  let failureCount = 0;

  const modes = [
    { id: '2d', route: '/app/map' },
    { id: '3d', route: '/app/map?view=3d&base=hybrid' },
  ];

  for (const vp of HUD_VIEWPORTS) {
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      isMobile: vp.width <= 480,
      hasTouch: vp.width <= 768,
    });
    const page = await context.newPage();

    try {
      for (const mode of modes) {
        await navigateAndSettle(page, `${baseUrl}${mode.route}`, Math.max(settleMs, 1800), {
          waitForMapControls: true,
        });
        const boxes = await measureHudBoxes(page);
        const visibleNames = Object.keys(boxes).filter((k) => Boolean(boxes[k]));
        const collisions = findPairwiseCollisions(boxes);
        const containmentViolations = checkViewportContainment(boxes, vp);
        const hasCoreControls = Boolean(boxes.UnifiedMapControlStack);
        const ok = hasCoreControls && collisions.length === 0 && containmentViolations.length === 0;

        if (!ok) {
          failureCount += 1;
        }

        console.log(
          `${ok ? 'PASS' : 'FAIL'} [hud:${mode.id}] ${vp.id} (${vp.width}x${vp.height}) ` +
          `visible=${visibleNames.length} collisions=${collisions.length} containment=${containmentViolations.length}`,
        );
        for (const c of collisions) {
          console.log(`    collision: ${c.a} ${JSON.stringify(c.aBox)} <-> ${c.b} ${JSON.stringify(c.bBox)}`);
        }
        for (const v of containmentViolations) {
          console.log(`    out-of-bounds: ${v.element} ${JSON.stringify(v.box)} viewport=${vp.width}x${vp.height}`);
        }

        checks.push({
          kind: 'hud-geometry',
          mode: mode.id,
          viewport: vp.id,
          width: vp.width,
          height: vp.height,
          ok,
          hasCoreControls,
          visibleOverlays: visibleNames,
          collisions,
          containmentViolations,
        });

        // Exclusivity check 1: At 320px in 2D mode, opening mobile Discovery sheet yields GuestMapTip
        if (vp.width === 320 && mode.id === '2d') {
          const discoveryBtn = page.locator('button[aria-label="Open discovery panel"]').first();
          const tipLocator = page.locator('aside[aria-label="Guest map getting started tip"]');
          const tipBefore = await tipLocator.count();
          let tipDuring = -1;
          let tipAfter = -1;
          if ((await discoveryBtn.count()) > 0 && (await discoveryBtn.isVisible())) {
            await discoveryBtn.click();
            await page.waitForTimeout(500);
            tipDuring = await tipLocator.count();
            const closeBtn = page.locator('button[aria-label="Close discovery panel"]').first();
            if ((await closeBtn.count()) > 0) {
              await closeBtn.click();
              await page.waitForTimeout(500);
              tipAfter = await tipLocator.count();
            }
          }
          const exclOk = tipBefore > 0 && tipDuring === 0 && tipAfter > 0;
          if (!exclOk) failureCount += 1;
          console.log(
            `${exclOk ? 'PASS' : 'FAIL'} [hud-exclusivity] mobile-320 Discovery sheet yields GuestMapTip ` +
            `(before=${tipBefore} during=${tipDuring} after=${tipAfter})`,
          );
          checks.push({
            kind: 'hud-exclusivity-mobile-discovery',
            viewport: vp.id,
            ok: exclOk,
            tipBefore,
            tipDuring,
            tipAfter,
          });
        }

        // Exclusivity check 2: At 1024px in 2D mode, GIS agent rail <-> Suitability Studio
        if (vp.width === 1024 && mode.id === '2d') {
          const railLocator = page.locator('[data-overlay-id="map-right-rail"]');
          const studioLocator = page.getByRole('dialog', { name: /Spatial Suitability Studio/i });

          await page.evaluate(() => {
            window.dispatchEvent(new CustomEvent('capewise:open-gis-agent'));
          });
          await page.waitForTimeout(800);
          const railMounted = await railLocator.count();

          await page.evaluate(() => {
            window.dispatchEvent(
              new CustomEvent('capewise:hud:exclusive-expand', {
                detail: { source: 'suitability-studio' },
              }),
            );
          });
          await page.waitForTimeout(600);
          const railAfterStudioExpand = await railLocator.count();

          await page.evaluate(() => {
            window.dispatchEvent(
              new CustomEvent('capewise:open-suitability-studio', {
                detail: {
                  selectedParcel: { erf: '123456', ward: 'Test', areaSqm: 400 },
                  coordinates: [18.42, -33.92],
                },
              }),
            );
          });
          await page.waitForTimeout(1000);
          const studioMounted = await studioLocator.count();

          await page.evaluate(() => {
            window.dispatchEvent(
              new CustomEvent('capewise:hud:exclusive-expand', {
                detail: { source: 'gis-agent' },
              }),
            );
          });
          await page.waitForTimeout(600);
          const studioAfterRailExpand = await studioLocator.count();

          const exclOk =
            railMounted > 0 &&
            railAfterStudioExpand === 0 &&
            studioMounted > 0 &&
            studioAfterRailExpand === 0;
          if (!exclOk) failureCount += 1;
          console.log(
            `${exclOk ? 'PASS' : 'FAIL'} [hud-exclusivity] compact-1024 GIS agent rail <-> Suitability Studio ` +
            `(rail=${railMounted}->${railAfterStudioExpand} studio=${studioMounted}->${studioAfterRailExpand})`,
          );
          checks.push({
            kind: 'hud-exclusivity-rail-studio',
            viewport: vp.id,
            ok: exclOk,
            railMounted,
            railAfterStudioExpand,
            studioMounted,
            studioAfterRailExpand,
          });
        }
      }
    } finally {
      await context.close();
    }
  }

  return { checks, failureCount };
}

async function runAuthenticatedResponsiveAudit(browser, baseUrl, settleMs) {
  const results = [];
  let failureCount = 0;
  let toolingErrors = 0;

  const mockUser = {
    uid: 'ci-responsive-audit-user',
    email: 'ci-audit@capewise.local',
    displayName: 'CI Responsive Audit',
    tenantId: 'tenant-ci-responsive-audit',
    role: 'standard_user',
    projectId: 'capewise-fd-dev',
  };
  const syntheticInputValue = ['ci', 'audit', 'mock', '2026'].join('-');

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await installFirebaseAuthMocks(context, mockUser);
  const page = await context.newPage();

  try {
    // Establish Firebase Auth session via mocked Identity Toolkit REST responses.
    await navigateAndSettle(page, `${baseUrl}/sign-in`, settleMs);
    await page.fill('#email', mockUser.email);
    await page.fill('#password', syntheticInputValue);
    await page.click('button[type="submit"]');
    await page
      .waitForURL((u) => new URL(u.href).pathname.startsWith('/app/'), { timeout: 20000 })
      .catch(() => {});
    await page.waitForTimeout(1500);

    const signedInPath = new URL(page.url()).pathname;
    if (!signedInPath.startsWith('/app/')) {
      console.error(
        `ERROR: [auth] mocked Firebase sign-in did not reach /app/* (landed=${signedInPath}). Aborting fail-closed.`,
      );
      toolingErrors += 1;
      return { results, failureCount, toolingErrors, authenticatedSessionReady: false };
    }
    console.log(`PASS [auth-setup] mocked Firebase Auth session established (landed=${signedInPath})`);

    for (const route of AUTHENTICATED_RESPONSIVE_ROUTES) {
      await page.setViewportSize({ width: 1280, height: 800 });
      await navigateAndSettle(page, `${baseUrl}${route}`, Math.max(settleMs, 1200));

      for (const vp of RESPONSIVE_VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.waitForTimeout(250);

        const scaleRes = await applyFontScale(page, vp.fontScalePercent);
        if (vp.fontScalePercent > 100) {
          await page.waitForTimeout(250);
        }

        const landedPath = new URL(page.url()).pathname;
        const routeLandedOk = landedPath === route || landedPath.startsWith(`${route}/`);
        const metrics = await measureOverflowAndSanity(page);
        const overflow = checkHorizontalOverflow(metrics);
        const renderSanityOk = metrics.nodes > 20 && metrics.buttons > 0 && !metrics.hasErrorBoundary;
        const scaleOk = scaleRes.applied;

        if (!renderSanityOk || !scaleOk || !routeLandedOk) {
          toolingErrors += 1;
        }
        if (!overflow.ok) {
          failureCount += 1;
        }

        const status = overflow.ok && renderSanityOk && scaleOk && routeLandedOk ? 'PASS' : 'FAIL';
        console.log(
          `${status} [auth] ${route} @ ${vp.id} (${vp.width}x${vp.height}${vp.fontScalePercent > 100 ? ` @${vp.fontScalePercent}%` : ''}) ` +
          `landed=${landedPath} scrollWidth=${metrics.scrollWidth}/${metrics.innerWidth} excess=${overflow.excessPx}px dom=${metrics.nodes}`,
        );
        if (!overflow.ok && metrics.offenders.length > 0) {
          for (const off of metrics.offenders.slice(0, 5)) {
            console.log(`    offender <${off.tag}${off.id ? `#${off.id}` : ''}> left=${off.left} right=${off.right} w=${off.width} "${off.text}"`);
          }
        }

        results.push({
          route,
          viewport: vp.id,
          width: vp.width,
          height: vp.height,
          fontScalePercent: vp.fontScalePercent,
          rootFontSizePx: scaleRes.rootFontSizePx,
          landed: landedPath,
          routeLandedOk,
          overflow,
          renderSanityOk,
          scaleOk,
          domNodes: metrics.nodes,
          controls: metrics.buttons,
          offenders: metrics.offenders,
        });

        if (vp.fontScalePercent > 100) {
          await resetFontScale(page);
        }
      }
    }
  } finally {
    await context.close();
  }

  return { results, failureCount, toolingErrors, authenticatedSessionReady: true };
}

async function main() {
  const baseUrl = arg('base-url', 'http://127.0.0.1:3001').replace(/\/$/, '');
  const outDir = arg('out-dir', 'a11y-audit-out/responsive');
  const settleMs = Number(arg('settle', '1500'));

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

  let publicAudit;
  let redirectAudit;
  let hudAudit;
  let authAudit;

  try {
    publicAudit = await runPublicResponsiveAudit(browser, baseUrl, settleMs);
    redirectAudit = await runMap3DRedirectAudit(browser, baseUrl, settleMs);
    hudAudit = await runMapHudAudit(browser, baseUrl, settleMs);
    authAudit = await runAuthenticatedResponsiveAudit(browser, baseUrl, settleMs);
  } finally {
    await browser.close();
  }

  const totalFailures =
    publicAudit.failureCount +
    (redirectAudit.ok ? 0 : 1) +
    hudAudit.failureCount +
    authAudit.failureCount;
  const totalToolingErrors = publicAudit.toolingErrors + authAudit.toolingErrors;

  const summary = {
    at: new Date().toISOString(),
    baseUrl,
    settleMs,
    ok: totalFailures === 0 && totalToolingErrors === 0,
    totals: {
      publicChecks: publicAudit.results.length,
      publicFailures: publicAudit.failureCount,
      redirectOk: redirectAudit.ok,
      hudChecks: hudAudit.checks.length,
      hudFailures: hudAudit.failureCount,
      authenticatedChecks: authAudit.results.length,
      authenticatedFailures: authAudit.failureCount,
      totalFailures,
      totalToolingErrors,
    },
    publicRoutes: publicAudit.results,
    map3dRedirect: redirectAudit,
    hudAudit: hudAudit.checks,
    authenticatedRoutes: authAudit.results,
  };

  const summaryPath = path.join(outDir, 'summary.json');
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
  console.log(`\nWrote responsive layout audit summary to ${summaryPath}`);

  if (totalToolingErrors > 0) {
    console.error(`ABORT: ${totalToolingErrors} render-sanity, auth-setup, or scaling check(s) failed.`);
    process.exit(2);
  }
  if (totalFailures > 0) {
    console.error(`FAIL: ${totalFailures} responsive layout, redirect, or HUD collision failure(s) detected.`);
    process.exit(1);
  }
  console.log(
    `PASS: ${publicAudit.results.length} public checks, /app/map3d redirect, ` +
    `${hudAudit.checks.length} HUD checks, and ${authAudit.results.length} authenticated checks clean.`,
  );
  process.exit(0);
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  await main();
}
