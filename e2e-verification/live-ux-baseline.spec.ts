/**
 * ============================================================
 * FILE: e2e-verification/live-ux-baseline.spec.ts
 * PURPOSE:
 *   Live-browser UX baseline capture for CapeWise map workspace
 *   redesign mission. Uses Playwright + axe-core to capture:
 *   - Console errors/warnings
 *   - Failed network requests
 *   - Horizontal overflow in px
 *   - Pairwise bounding-box intersections of interactive elements
 *   - Accessibility violations (axe-core)
 *   - Screenshots at 7 viewports
 *
 * ARCHITECTURE ROLE:
 *   Test-only utility in e2e-verification; no product impact.
 *
 * KEY ELEMENTS:
 *   - captureRoute() - single route capture
 *   - axe-core accessibility scan
 *   - Overlap detection via bounding boxes
 *   - Viewport matrix: 1920x1080, 1440x900, 1280x720, 1024x768, 768x1024, 390x844, 360x800
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *   - ./helpers/auth (emulator sign-in)
 *   - axe-core
 *
 * DATA FLOW:
 *   Input: PLAYWRIGHT_BASE_URL (dev server, e.g. :3010)
 *   Output: /tmp/opencode/ux-baseline/baseline.jsonl + screenshots
 *
 * AI AGENT NOTES:
 *   - Run with --project=chromium-desktop
 *   - SwiftShotRenderer: DOM/geometry assertions only
 *   - Soft-fail design: per-route errors are recorded, not thrown
 *   - Authentication: signInViaUi via /sign-in form
 * ============================================================
 */
import { test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { AxeBuilder } from '@axe-core/playwright';
import { signInViaUi, type SeededRole } from './helpers/auth';

const OUT_DIR = '/tmp/opencode/ux-baseline';
const SHOT_DIR = path.join(OUT_DIR, 'shots');

const PUBLIC_ROUTES = ['/', '/sign-in', '/sign-up', '/register-tenant', '/sources', '/verify', '/privacy', '/support'];

const ROLE_ROUTES: Record<SeededRole, string[]> = {
  standard_user: [
    '/app/map', '/app/map3d', '/app/dashboard', '/app/analytics', '/app/planning',
    '/app/projects', '/app/tasks', '/app/drawings', '/app/annotations', '/app/bookmarks',
    '/app/watchlists', '/app/import', '/app/saved-maps', '/app/deals', '/app/areas',
    '/app/compare', '/app/verification', '/app/profile', '/app/data-status', '/app/library',
    '/app/heritage', '/app/appeals', '/app/solar', '/app/rezoning-wizard',
  ],
  tenant_admin: ['/app/tenant-dashboard', '/app/team', '/app/team/invite', '/app/roles', '/app/roles/new', '/app/permissions', '/app/settings'],
  super_admin: ['/app/admin-dashboard', '/app/admin-tenants', '/app/admin-users', '/app/admin-roles', '/app/admin-impersonation-logs'],
};

const VIEWPORTS: Array<[number, number]> = [
  [1920, 1080], [1440, 900], [1280, 720], [1024, 768], [768, 1024], [390, 844], [360, 800],
];

type Capture = {
  role: string;
  route: string;
  viewport: string;
  status: 'ok' | 'error';
  error?: string;
  consoleErrors: string[];
  consoleWarnings: string[];
  pageErrors: string[];
  httpFails: Array<{ url: string; status?: number; failure?: string }>;
  horizontalOverflowPx: number;
  interactiveCount: number;
  overlappingPairs: Array<{ a: string; b: string; frac: number }>;
  axeViolations: Array<{ id: string; impact: string; description: string; nodes: number }>;
  screenshot?: string;
  durationMs: number;
};

function safe(s: string): string {
  return s.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
}

async function captureRoute(
  page: Page,
  role: string,
  route: string,
  viewport: [number, number],
): Promise<Capture> {
  const started = Date.now();
  const [w, h] = viewport;
  const base: Capture = {
    role, route, viewport: `${w}x${h}`, status: 'ok',
    consoleErrors: [], consoleWarnings: [], pageErrors: [], httpFails: [],
    horizontalOverflowPx: 0, interactiveCount: 0, overlappingPairs: [], axeViolations: [],
    durationMs: 0,
  };

  const onConsole = (msg: { type: () => string; text: () => string }): void => {
    if (msg.type() === 'error' && base.consoleErrors.length < 15) base.consoleErrors.push(msg.text().slice(0, 300));
    if (msg.type() === 'warning' && base.consoleWarnings.length < 15) base.consoleWarnings.push(msg.text().slice(0, 300));
  };
  const onPageError = (err: Error): void => {
    if (base.pageErrors.length < 15) base.pageErrors.push(String(err).slice(0, 300));
  };
  const onResponse = (res: { status: () => number; url: () => string }): void => {
    if (res.status() >= 400 && base.httpFails.length < 15) {
      base.httpFails.push({ url: res.url().split('?')[0].slice(-120), status: res.status() });
    }
  };
  const onRequestFailed = (req: { url: () => string; failure: () => { errorText?: string } | null }): void => {
    if (base.httpFails.length < 15) {
      base.httpFails.push({ url: req.url().split('?')[0].slice(-120), failure: req.failure()?.errorText });
    }
  };
  page.on('console', onConsole);
  page.on('pageerror', onPageError);
  page.on('response', onResponse);
  page.on('requestfailed', onRequestFailed);

  try {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(route, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(route.includes('/app/map') ? 6000 : 2500);

    const probe = await page.evaluate(() => {
      const doc = document.documentElement;
      const candidates = Array.from(
        document.querySelectorAll('button, a[href], [role="button"], [role="tab"], input, select'),
      );
      const rects = candidates
        .map((el) => {
          const r = el.getBoundingClientRect();
          const s = window.getComputedStyle(el);
          return {
            r,
            visible:
              s.visibility !== 'hidden' &&
              s.display !== 'none' &&
              s.pointerEvents !== 'none' &&
              r.width > 4 && r.height > 4 &&
              r.bottom > 0 && r.top < window.innerHeight &&
              r.right > 0 && r.left < window.innerWidth,
            label: ((el.textContent || '').trim().slice(0, 40) ||
              (el as HTMLElement).tagName + ':' + String((el as HTMLElement).className).slice(0, 50)),
          };
        })
        .filter((x) => x.visible);

      const pairs: Array<{ a: string; b: string; frac: number }> = [];
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          const a = rects[i].r;
          const b = rects[j].r;
          const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (ox <= 0 || oy <= 0) continue;
          const inter = ox * oy;
          const minArea = Math.min(a.width * a.height, b.width * b.height);
          const frac = inter / minArea;
          if (frac > 0.4 && pairs.length < 12) {
            pairs.push({ a: rects[i].label, b: rects[j].label, frac: Math.round(frac * 100) / 100 });
          }
        }
      }
      return {
        horizontalOverflowPx: doc.scrollWidth - window.innerWidth,
        interactiveCount: rects.length,
        overlappingPairs: pairs,
      };
    });

    base.horizontalOverflowPx = probe.horizontalOverflowPx;
    base.interactiveCount = probe.interactiveCount;
    base.overlappingPairs = probe.overlappingPairs;

    // Axe-core accessibility scan
    const axeResults = await new AxeBuilder({ page }).analyze();
    base.axeViolations = axeResults.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      description: v.description,
      nodes: v.nodes.length,
    }));

    const shot = path.join(SHOT_DIR, `${safe(role)}_${safe(route)}_${w}x${h}.png`);
    await page.screenshot({ path: shot, fullPage: false }).catch(() => {});
    base.screenshot = shot;
  } catch (err) {
    base.status = 'error';
    base.error = String(err).slice(0, 300);
  } finally {
    page.off('console', onConsole);
    page.off('pageerror', onPageError);
    page.off('response', onResponse);
    page.off('requestfailed', onRequestFailed);
    base.durationMs = Date.now() - started;
  }
  return base;
}

function appendRecord(rec: Capture): void {
  fs.appendFileSync(path.join(OUT_DIR, 'baseline.jsonl'), JSON.stringify(rec) + '\n');
}

test.describe('UX baseline capture', () => {
  test.setTimeout(20 * 60 * 1000);
  test.beforeAll(() => {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, 'baseline.jsonl'), '');
  });

  test('public routes (unauthenticated)', async ({ page }) => {
    for (const route of PUBLIC_ROUTES) {
      for (const vp of VIEWPORTS) {
        appendRecord(await captureRoute(page, 'public', route, vp));
      }
    }
  });

  test('standard_user routes', async ({ page }) => {
    await signInViaUi(page, 'standard_user');
    for (const route of ROLE_ROUTES.standard_user) {
      const viewports = route === '/app/map' ? VIEWPORTS : [[1440, 900], [390, 844]];
      for (const vp of viewports) {
        appendRecord(await captureRoute(page, 'standard_user', route, vp));
      }
    }
  });

  test('tenant_admin routes', async ({ page }) => {
    await signInViaUi(page, 'tenant_admin');
    for (const route of ROLE_ROUTES.tenant_admin) {
      for (const vp of [[1440, 900], [390, 844]]) {
        appendRecord(await captureRoute(page, 'tenant_admin', route, vp));
      }
    }
  });

  test('super_admin routes', async ({ page }) => {
    await signInViaUi(page, 'super_admin');
    for (const route of ROLE_ROUTES.super_admin) {
      for (const vp of [[1440, 900], [390, 844]]) {
        appendRecord(await captureRoute(page, 'super_admin', route, vp));
      }
    }
  });
});