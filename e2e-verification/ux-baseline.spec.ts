/**
 * ============================================================
 * FILE: e2e-verification/ux-baseline.spec.ts
 * PURPOSE:
 *   Route-by-route UX baseline capture for the map workspace
 *   redesign mission. For every accessible route (per role) and
 *   viewport it records: console errors/warnings, page errors,
 *   failed/HTTP>=400 responses, horizontal overflow in px, and
 *   pairwise bounding-box intersections of visible interactive
 *   elements — plus a viewport screenshot. Output is raw
 *   evidence (JSONL + PNG) under /tmp/opencode/ux-baseline;
 *   curated evidence is committed later by the mission ledger.
 *
 * ARCHITECTURE ROLE:
 *   Test-only utility in e2e-verification; no product impact.
 *
 * KEY ELEMENTS:
 *   - PUBLIC_ROUTES / ROLE_ROUTES, captureRoute(), overlap probe
 *
 * DEPENDENCIES:
 *   - @playwright/test, ./helpers/auth (emulator sign-in)
 *
 * DATA FLOW:
 *   Input: PLAYWRIGHT_BASE_URL (dev server, e.g. :3010)
 *   Output: /tmp/opencode/ux-baseline/baseline.jsonl + screenshots
 *
 * AI AGENT NOTES:
 *   - Run with --project=chromium-desktop only (viewports are set
 *     inside the spec; the mobile project would double every test).
 *   - SwiftShader: DOM/geometry assertions only, no GPU claims.
 *   - Soft-fail design: per-route errors are recorded, not thrown,
 *     so one broken route never blocks the remaining captures.
 * ============================================================
 */
import { test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { signInViaUi, type SeededRole } from './helpers/auth';

const OUT_DIR = '/tmp/opencode/ux-baseline';
const SHOT_DIR = path.join(OUT_DIR, 'shots');

const PUBLIC_ROUTES = [
  '/',
  '/sign-in',
  '/sign-up',
  '/register-tenant',
  '/sources',
  '/verify',
  '/privacy',
  '/support',
];

// /app/map and /app/map3d sit outside TenantAuthGuard (App.tsx lines 244-258) and are
// guest-accessible; every other /app/* route requires authenticated emulator sessions,
// which this host's Firebase emulator processes keep dying on mid-capture. Authenticated
// route coverage is therefore deferred as a known limitation (see baseline ledger).
const GUEST_MAP_ROUTES = ['/app/map', '/app/map3d', '/app/'];

const MAP_VIEWPORTS: Array<[number, number]> = [
  [1920, 1080],
  [1440, 900],
  [1280, 720],
  [1024, 768],
  [768, 1024],
  [390, 844],
  [360, 800],
];
const DEFAULT_VIEWPORTS: Array<[number, number]> = [
  [1440, 900],
  [390, 844],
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
  screenshot?: string;
  durationMs: number;
};

function safe(s: string): string {
  return s
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
}

async function captureRoute(
  page: Page,
  role: string,
  route: string,
  viewport: [number, number]
): Promise<Capture> {
  const started = Date.now();
  const [w, h] = viewport;
  const base: Capture = {
    role,
    route,
    viewport: `${w}x${h}`,
    status: 'ok',
    consoleErrors: [],
    consoleWarnings: [],
    pageErrors: [],
    httpFails: [],
    horizontalOverflowPx: 0,
    interactiveCount: 0,
    overlappingPairs: [],
    durationMs: 0,
  };

  const onConsole = (msg: { type: () => string; text: () => string }): void => {
    if (msg.type() === 'error' && base.consoleErrors.length < 15)
      base.consoleErrors.push(msg.text().slice(0, 300));
    if (msg.type() === 'warning' && base.consoleWarnings.length < 15)
      base.consoleWarnings.push(msg.text().slice(0, 300));
  };
  const onPageError = (err: Error): void => {
    if (base.pageErrors.length < 15) base.pageErrors.push(String(err).slice(0, 300));
  };
  const onResponse = (res: { status: () => number; url: () => string }): void => {
    if (res.status() >= 400 && base.httpFails.length < 15) {
      base.httpFails.push({ url: res.url().split('?')[0].slice(-120), status: res.status() });
    }
  };
  const onRequestFailed = (req: {
    url: () => string;
    failure: () => { errorText?: string } | null;
  }): void => {
    if (base.httpFails.length < 15) {
      base.httpFails.push({
        url: req.url().split('?')[0].slice(-120),
        failure: req.failure()?.errorText,
      });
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
        document.querySelectorAll('button, a[href], [role="button"], [role="tab"], input, select')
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
              r.width > 4 &&
              r.height > 4 &&
              r.bottom > 0 &&
              r.top < window.innerHeight &&
              r.right > 0 &&
              r.left < window.innerWidth,
            label:
              (el.textContent || '').trim().slice(0, 40) ||
              (el as HTMLElement).tagName +
                ':' +
                String((el as HTMLElement).className).slice(0, 50),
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
            pairs.push({
              a: rects[i].label,
              b: rects[j].label,
              frac: Math.round(frac * 100) / 100,
            });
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
  });

  test('public routes (unauthenticated)', async ({ page }) => {
    for (const route of PUBLIC_ROUTES) {
      for (const vp of DEFAULT_VIEWPORTS) {
        appendRecord(await captureRoute(page, 'public', route, vp));
      }
    }
  });

  test('guest map routes (all 7 viewports)', async ({ page }) => {
    for (const route of GUEST_MAP_ROUTES) {
      for (const vp of MAP_VIEWPORTS) {
        appendRecord(await captureRoute(page, 'guest', route, vp));
      }
    }
  });
});
