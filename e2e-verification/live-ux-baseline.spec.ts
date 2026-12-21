/**
 * ============================================================
 * FILE: e2e-verification/live-ux-baseline.spec.ts
 * PURPOSE:
 *   Live-browser UX baseline capture for CapeWise map workspace
 *   redesign mission. Uses Playwright + axe-core to capture:
 *   - Console errors/warnings
 *   - Failed network requests
 *   - Horizontal overflow in px
 *   - Pairwise fragment-box intersections of interactive elements (fragment
 *     boxes, not union rects, so wrapping inline links do not ghost overlaps)
 *   - Adornment exclusion: a control inside a form field's reserved padding
 *     zone is not a collision
 *   - Occlusion detection via elementFromPoint sampling, so a
 *     pointer-events:auto overlay covering a link is reported
 *   - Accessibility violations (axe-core)
 *   - Screenshots at 7 viewports
 *
 * ARCHITECTURE ROLE:
 *   Test-only utility in e2e-verification; no product impact.
 *
 * KEY ELEMENTS:
 *   - captureRoute() - single route capture
 *   - axe-core accessibility scan
 *   - Overlap detection via fragment boxes + elementFromPoint occlusion sampling
 *   - Viewport matrix: 1920x1080, 1440x900, 1280x720, 1024x768, 768x1024, 390x844, 360x800
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *   - ./helpers/auth (emulator sign-in)
 *   - axe-core
 *
 * DATA FLOW:
 *   Input: PLAYWRIGHT_BASE_URL (dev server, e.g. :3010)
 *   Output: /tmp/opencode/ux-baseline/baseline-<runId>.jsonl (+ baseline-<runId>.meta.json) + screenshots
 *
 * AI AGENT NOTES:
 *   - Run with --project=chromium-desktop
 *   - Output: one baseline-<runId>.jsonl per worker run, plus a meta sidecar
 *     (runId, startedAt, finishedAt, recordCount). beforeAll never truncates,
 *     so filtered `-g` subsets never wipe sibling captures from earlier runs
 *     (defect t_b544552c). Do not reintroduce a shared baseline.jsonl truncation.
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

// Each Playwright worker run writes its own immutable baseline-<runId>.jsonl.
// beforeAll must never truncate a shared path: filtered -g subsets would wipe
// captures produced by earlier runs (defect t_b544552c).
const RUN_STARTED_AT = new Date().toISOString();
const RUN_ID = `${RUN_STARTED_AT.replace(/[:\-.]/g, '').slice(0, 15)}-${process.pid}`;
const OUT_FILE = path.join(OUT_DIR, `baseline-${RUN_ID}.jsonl`);
const META_FILE = path.join(OUT_DIR, `baseline-${RUN_ID}.meta.json`);

let recordCount = 0;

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

const ROLE_ROUTES: Record<SeededRole, string[]> = {
  standard_user: [
    '/app/map',
    '/app/map3d',
    '/app/dashboard',
    '/app/analytics',
    '/app/planning',
    '/app/projects',
    '/app/tasks',
    '/app/drawings',
    '/app/annotations',
    '/app/bookmarks',
    '/app/watchlists',
    '/app/import',
    '/app/saved-maps',
    '/app/deals',
    '/app/areas',
    '/app/compare',
    '/app/verification',
    '/app/profile',
    '/app/data-status',
    '/app/library',
    '/app/heritage',
    '/app/appeals',
    '/app/solar',
    '/app/rezoning-wizard',
  ],
  tenant_admin: [
    '/app/tenant-dashboard',
    '/app/team',
    '/app/team/invite',
    '/app/roles',
    '/app/roles/new',
    '/app/permissions',
    '/app/settings',
  ],
  super_admin: [
    '/app/admin-dashboard',
    '/app/admin-tenants',
    '/app/admin-users',
    '/app/admin-roles',
    '/app/admin-impersonation-logs',
  ],
};

const VIEWPORTS: Array<[number, number]> = [
  [1920, 1080],
  [1440, 900],
  [1280, 720],
  [1024, 768],
  [768, 1024],
  [390, 844],
  [360, 800],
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
    axeViolations: [],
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
      const FORM_FIELDS = new Set(['INPUT', 'SELECT', 'TEXTAREA']);

      /**
       * True when the element paints nothing at all. Tailwind's `sr-only`
       * (v4) uses clip-path: inset(50%); legacy uses clip: rect(0,0,0,0).
       * Either means the element is intentionally invisible, so an
       * "occlusion" over it is a phantom — a skip link that only reveals on
       * focus is not a covered control (see A11yManager.tsx:67, 2026-11-30).
       * Size alone is not a usable signal: `min-h-[44px]` gives the element a
       * real box while clip-path still hides every pixel.
       */
      const isVisuallyHidden = (s: CSSStyleDeclaration): boolean => {
        if ((s.clipPath || '').includes('inset(50%)')) return true;
        return (s.clip || '').includes('rect(0px, 0px, 0px, 0px)');
      };
      const candidates = Array.from(
        document.querySelectorAll('button, a[href], [role="button"], [role="tab"], input, select')
      );

      // Fragment boxes, not the union rect: an inline link that wraps across two
      // lines yields a getBoundingClientRect() union tall enough to swallow a
      // sibling link sitting on the lower line, producing a phantom overlap.
      // Each client rect is one real line box (see /support, 2026-11-30).
      const items = candidates
        .map((el) => {
          const s = window.getComputedStyle(el);
          const union = el.getBoundingClientRect();
          const boxes = Array.from(el.getClientRects()).filter((r) => r.width > 4 && r.height > 4);
          return {
            el,
            union,
            boxes: boxes.length > 0 ? boxes : [union],
            visible:
              s.visibility !== 'hidden' &&
              s.display !== 'none' &&
              s.pointerEvents !== 'none' &&
              !isVisuallyHidden(s) &&
              union.width > 4 &&
              union.height > 4 &&
              union.bottom > 0 &&
              union.top < window.innerHeight &&
              union.right > 0 &&
              union.left < window.innerWidth,
            label:
              (el.textContent || '').trim().slice(0, 40) ||
              (el as HTMLElement).tagName +
                ':' +
                String((el as HTMLElement).className).slice(0, 50),
          };
        })
        .filter((x) => x.visible);

      /**
       * True when `adorn` sits wholly inside `field`'s reserved horizontal
       * padding zone. A password-reveal toggle inside an input's `pr-12` is an
       * adornment the field deliberately reserved room for, not a collision
       * (see /sign-in, 2026-11-30).
       */
      const isAdornment = (field: HTMLElement, adorn: HTMLElement): boolean => {
        if (!FORM_FIELDS.has(field.tagName)) return false;
        const fs = window.getComputedStyle(field);
        const padL = parseFloat(fs.paddingLeft) || 0;
        const padR = parseFloat(fs.paddingRight) || 0;
        const f = field.getBoundingClientRect();
        const a = adorn.getBoundingClientRect();
        const inLeftZone = padL > 0 && a.left >= f.left - 0.5 && a.right <= f.left + padL + 0.5;
        const inRightZone = padR > 0 && a.left >= f.right - padR - 0.5 && a.right <= f.right + 0.5;
        return inLeftZone || inRightZone;
      };

      // A non-interactive layer carrying pointer-events:auto (the cinematic
      // HUD bar) can fully cover a link while never entering the interactive
      // set, so the pairwise pass cannot see it. Hit-test a 3x3 grid across
      // each interactive element and report elements whose own rect is not the
      // topmost hit (see / at 1440x900, 2026-11-30).
      const occlusions: Array<{ a: string; b: string; frac: number }> = [];
      for (const item of items) {
        const r = item.union;
        const top = Math.max(0, r.top);
        const bottom = Math.min(window.innerHeight, r.bottom);
        const left = Math.max(0, r.left);
        const right = Math.min(window.innerWidth, r.right);
        if (bottom - top < 8 || right - left < 8) continue; // off-fold or sliver
        let hits = 0;
        let probes = 0;
        let occluderLabel = '';
        for (let gy = 1; gy <= 3; gy += 1) {
          for (let gx = 1; gx <= 3; gx += 1) {
            const x = Math.round(left + ((right - left) * gx) / 4);
            const y = Math.round(top + ((bottom - top) * gy) / 4);
            const hit = document.elementFromPoint(x, y);
            probes += 1;
            if (!hit) continue;
            if (hit === item.el || item.el.contains(hit) || hit.contains(item.el)) continue;
            hits += 1;
            occluderLabel =
              (hit.textContent || '').trim().slice(0, 40) ||
              hit.tagName + ':' + String(hit.className).slice(0, 50);
          }
        }
        if (probes > 0 && hits * 2 >= probes) {
          occlusions.push({
            a: item.label,
            b: occluderLabel || 'unknown layer',
            frac: Math.round((hits / probes) * 100) / 100,
          });
        }
      }

      const pairs: Array<{ a: string; b: string; frac: number }> = [];
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          if (isAdornment(items[i].el, items[j].el) || isAdornment(items[j].el, items[i].el))
            continue;
          let best = 0;
          for (const a of items[i].boxes) {
            for (const b of items[j].boxes) {
              const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
              const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
              if (ox <= 0 || oy <= 0) continue;
              const minArea = Math.min(a.width * a.height, b.width * b.height);
              if (minArea <= 0) continue;
              const frac = (ox * oy) / minArea;
              if (frac > best) best = frac;
            }
          }
          if (best > 0.4 && pairs.length < 12) {
            pairs.push({
              a: items[i].label,
              b: items[j].label,
              frac: Math.round(best * 100) / 100,
            });
          }
        }
      }
      return {
        horizontalOverflowPx: doc.scrollWidth - window.innerWidth,
        interactiveCount: items.length,
        overlappingPairs: pairs.concat(occlusions).slice(0, 12),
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
  fs.appendFileSync(OUT_FILE, JSON.stringify(rec) + '\n');
  recordCount++;
}

test.describe('UX baseline capture', () => {
  test.setTimeout(20 * 60 * 1000);
  test.beforeAll(() => {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    // Intentional: do not truncate any shared file. Every run appends to its own
    // baseline-<RUN_ID>.jsonl, so a filtered `-g` subset never wipes sibling
    // captures produced by earlier runs (defect t_b544552c).
  });

  test.afterAll(() => {
    try {
      fs.writeFileSync(
        META_FILE,
        JSON.stringify(
          {
            runId: RUN_ID,
            outFile: OUT_FILE,
            startedAt: RUN_STARTED_AT,
            finishedAt: new Date().toISOString(),
            recordCount,
          },
          null,
          2
        )
      );
    } catch {
      // The meta sidecar must never fail a run.
    }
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
      const viewports =
        route === '/app/map'
          ? VIEWPORTS
          : [
              [1440, 900],
              [390, 844],
            ];
      for (const vp of viewports) {
        appendRecord(await captureRoute(page, 'standard_user', route, vp));
      }
    }
  });

  test('tenant_admin routes', async ({ page }) => {
    await signInViaUi(page, 'tenant_admin');
    for (const route of ROLE_ROUTES.tenant_admin) {
      for (const vp of [
        [1440, 900],
        [390, 844],
      ]) {
        appendRecord(await captureRoute(page, 'tenant_admin', route, vp));
      }
    }
  });

  test('super_admin routes', async ({ page }) => {
    await signInViaUi(page, 'super_admin');
    for (const route of ROLE_ROUTES.super_admin) {
      for (const vp of [
        [1440, 900],
        [390, 844],
      ]) {
        appendRecord(await captureRoute(page, 'super_admin', route, vp));
      }
    }
  });
});
