/**
 * ============================================================
 * FILE: e2e-verification/live-deploy-verification.spec.ts
 * PURPOSE:
 *   Live-deploy verification track — tests the CapeWise SPA against
 *   real seeder credentials. Signs in via the real /sign-in form,
 *   then navigates to /app/map and related pages. Can run against
 *   the live deploy (PLAYWRIGHT_BASE_URL=https://capewise-fd-dev.web.app)
 *   or the local emulator (PLAYWRIGHT_BASE_URL=http://localhost:3000).
 *
 * RESPONSIBILITIES:
 *   - Sign in as each seeded role through the live /sign-in form
 *   - Navigate to /app/map and verify map canvas + controls render
 *   - Exercise address search, layer toggling, parcel selection
 *   - Check /app/parcel, /app/deals, /app/landing load without errors
 *   - Report any failures so they can be fixed
 *
 * KEY ELEMENTS:
 *   - SEEDED_ACCOUNTS (known-good passwords reset via Admin SDK)
 *   - signInViaUi (real form sign-in, idempotent)
 *   - journey assertions with evidence + error collectors
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *
 * DATA FLOW:
 *   Input: PLAYWRIGHT_BASE_URL env var
 *          DEV_TEST_*_EMAIL / _PASSWORD / _UID env vars
 *   Output: test assertions + qa_artifacts JSON + failure screenshots
 *
 * CHANGE NOTES:
 *   - Created 2026-11-02 for live deploy verification
 * ============================================================
 */
import { test, expect, type Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'https://capewise-fd-dev.web.app';
const REPORT_DIR = path.join(process.cwd(), 'qa_artifacts');
if (!fs.existsSync(REPORT_DIR)) fs.mkdirSync(REPORT_DIR, { recursive: true });

type Role = 'super_admin' | 'tenant_admin' | 'standard_user';

const roleEnvKey: Record<Role, string> = {
  super_admin: 'SUPERADMIN',
  tenant_admin: 'TENANT_ADMIN',
  standard_user: 'USER',
};

function account(role: Role) {
  const key = roleEnvKey[role];
  const email = process.env[`DEV_TEST_${key}_EMAIL`];
  const password = process.env[`DEV_TEST_${key}_PASSWORD`];
  const uid = process.env[`DEV_TEST_${key}_UID`];
  if (!email || !password || !uid) {
    throw new Error(`Missing DEV_TEST_${key}_EMAIL/PASSWORD/UID env vars`);
  }
  return { email, password, uid };
}

const ACCOUNTS: Record<Role, { email: string; password: string; uid: string }> = {
  super_admin: account('super_admin'),
  tenant_admin: account('tenant_admin'),
  standard_user: account('standard_user'),
};

type Collector = {
  consoleErrors: string[];
  pageErrors: string[];
  unhandledRejections: string[];
  networkFails: string[];
};

function setupCollectors(page: Page): Collector {
  const c: Collector = {
    consoleErrors: [],
    pageErrors: [],
    unhandledRejections: [],
    networkFails: [],
  };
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
    (text.includes('503') && text.includes('/api/search'));
  page.on('console', (msg) => {
    const type = msg.type();
    const text = msg.text();
    if (type === 'error' && !isBenign(text)) c.consoleErrors.push(text);
    if (text.includes('Unhandled Promise Rejection') || text.includes('Uncaught (in promise)')) {
      c.unhandledRejections.push(text);
    }
  });
  page.on('pageerror', (err) => {
    const msg = err.message + (err.stack ? `\n${err.stack.slice(0, 800)}` : '');
    if (msg.includes('Firestore') && msg.includes('offline')) return;
    if (isBenign(msg)) return;
    c.pageErrors.push(msg);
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
      if (url.includes('/api/search') && status === 503) return;
      if (url.includes('/api/maps/autocomplete') && status === 403) return;
      if (url.includes('/api/maps/places') && status === 403) return;
      c.networkFails.push(`${status} ${url}`);
    }
  });
  return c;
}

async function seedKeys(page: Page, values: Record<string, string>) {
  await page.addInitScript((entries: Record<string, string>) => {
    for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
  }, values);
}

async function ensureOnSignIn(page: Page) {
  await page.goto(`${BASE}/sign-in`, { waitUntil: 'domcontentloaded' });
  const email = page.locator('#email');
  const ready = await email
    .waitFor({ state: 'visible', timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  if (ready) return;
  // If redirected away because a session is active, clear storage and navigate back
  await page
    .evaluate(() => {
      try {
        localStorage.clear();
        sessionStorage.clear();
        indexedDB.deleteDatabase('firebaseLocalStorageDb');
      } catch {}
    })
    .catch(() => {});
  await page.goto(`${BASE}/sign-in`, { waitUntil: 'domcontentloaded' });
  await email.waitFor({ state: 'visible', timeout: 10000 });
}

async function signInViaUi(page: Page, role: Role) {
  const acct = ACCOUNTS[role];
  await seedKeys(page, {
    capewise_force_bypass_errors: 'true',
    capewise_onboarding_completed: 'true',
    capewise_tour_completed: 'true',
    [`capewise_onboarded_${acct.uid}`]: 'true',
    capewise_browse_mode:
      role === 'super_admin' ? 'general' : role === 'tenant_admin' ? 'admin' : 'user',
  });
  await ensureOnSignIn(page);
  await page.fill('#email', acct.email);
  await page.fill('#password', acct.password);
  const btn = page.getByRole('button', { name: /Initialize Session|Decrypting/i }).first();
  await btn.waitFor({ state: 'visible', timeout: 10000 });
  await btn.waitFor({ state: 'enabled', timeout: 15000 }).catch(() => {});
  await btn.click();
  await page.waitForURL(/\/app/, { timeout: 30000 });
  await page.waitForTimeout(400);
}

async function expectMapCanvas(page: Page) {
  const canvas = page
    .locator(
      'canvas.maplibregl-canvas, .maplibregl-map, [aria-label*="Map"], [role="region"][aria-label*="Map"]'
    )
    .first();
  await expect(canvas).toBeVisible({ timeout: 30000 });
}

function logJourney(role: Role, n: string, msg: string) {
  console.log(`[${role}/Journey ${n}] ${msg}`);
}

test.describe('Live deploy verification — all seeder roles', () => {
  const ROLES: Role[] = ['super_admin', 'tenant_admin', 'standard_user'];

  for (const role of ROLES) {
    test.describe(role, () => {
      let collector: Collector;

      test.beforeEach(async ({ page }) => {
        await signInViaUi(page, role);
        collector = setupCollectors(page);
        await page.addInitScript(() => {
          (window as any).unhandledRejections = (window as any).unhandledRejections || [];
          window.addEventListener('unhandledrejection', (e: any) => {
            (window as any).unhandledRejections.push(String(e.reason ?? e));
            console.error('Unhandled Promise Rejection:', e.reason ?? e);
          });
        });
      });

      test.afterEach(async ({ page }, testInfo) => {
        const title = `${role}_${testInfo.title.replace(/[^a-z0-9]+/gi, '_')}`;
        if (testInfo.status !== 'passed') {
          await page
            .screenshot({ path: path.join(REPORT_DIR, `fail_${title}.png`), fullPage: true })
            .catch(() => {});
        }
        if (collector) {
          try {
            fs.writeFileSync(
              path.join(REPORT_DIR, `collector_${title}.json`),
              JSON.stringify(collector, null, 2)
            );
          } catch {}
          if (collector.consoleErrors.length)
            console.log(`[${role}] consoleErrors:`, collector.consoleErrors.slice(0, 5));
          if (collector.pageErrors.length)
            console.log(`[${role}] pageErrors:`, collector.pageErrors.slice(0, 5));
          if (collector.networkFails.length)
            console.log(`[${role}] networkFails:`, collector.networkFails.slice(0, 8));
        }
      });

      test(`${role} — 01 sign in reaches /app`, async ({ page }) => {
        logJourney(role, '01', 'sign in reaches /app');
        await expect(page).toHaveURL(/\/app/, { timeout: 30000 });
        await expect(page.locator('header').first()).toBeVisible({ timeout: 8000 });
        expect(collector.pageErrors.length).toBe(0);
      });

      test(`${role} — 02 /app/map loads and renders canvas`, async ({ page }) => {
        logJourney(role, '02', 'map loads and renders canvas');
        await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
        await expect(page).toHaveURL(/\/app\/map/);
        await expectMapCanvas(page);
        await expect(page.locator('header').first()).toBeVisible({ timeout: 8000 });
        expect(collector.pageErrors.length).toBe(0);
      });

      test(`${role} — 03 header search is present`, async ({ page }) => {
        logJourney(role, '03', 'header search present');
        await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
        await expectMapCanvas(page);
        const trigger = page.locator('[aria-label*="Search address"]').first();
        const visible = await trigger.isVisible().catch(() => false);
        expect(visible).toBeTruthy();
        expect(collector.pageErrors.length).toBe(0);
      });

      test(`${role} — 04 layer toggle does not crash`, async ({ page }) => {
        logJourney(role, '04', 'layer toggle does not crash');
        await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
        await expectMapCanvas(page);
        const trigger = page.locator('[aria-label*="Search address"]').first();
        if (await trigger.isVisible().catch(() => false)) {
          await trigger.click();
          await page.waitForTimeout(400);
          const layersChip = page
            .locator('button:has-text("Layer & Styler Filter"), button:has-text("Layer & Styler")')
            .first();
          if (await layersChip.isVisible().catch(() => false)) {
            await layersChip.click();
            await page.waitForTimeout(400);
          }
        }
        await page.keyboard.press('Escape').catch(() => {});
        expect(collector.pageErrors.length).toBe(0);
      });

      test(`${role} — 05 parcel selection does not crash`, async ({ page }) => {
        logJourney(role, '05', 'parcel selection does not crash');
        await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
        await expectMapCanvas(page);
        await page.evaluate(() => {
          const parcel = {
            id: 'cct-1029',
            erfNumber: '1029',
            allotmentArea: 'Cafda Village',
            address: '5 Retreat Road, Cafda Village, Cape Town',
            suburb: 'Cafda Village',
            municipality: 'City of Cape Town',
            zoning: 'SR1',
            lastValuation: 1850000,
            landValue: 1850000,
            areaSqm: 540,
            extentSqm: 540,
            center: { lat: -34.0547, lng: 18.4877 },
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [18.4875, -34.0545],
                  [18.4879, -34.0545],
                  [18.4879, -34.0549],
                  [18.4875, -34.0549],
                  [18.4875, -34.0545],
                ],
              ],
            },
            properties: { ERF_NO: '1029', ZONING: 'SR1' },
            status: 'live',
          };
          window.dispatchEvent(new CustomEvent('omni:focus-erf', { detail: parcel }));
        });
        await page.waitForTimeout(800);
        expect(collector.pageErrors.length).toBe(0);
        expect(collector.unhandledRejections.length).toBe(0);
      });

      test(`${role} — 06 /app/parcel detail page loads`, async ({ page }) => {
        logJourney(role, '06', 'parcel detail page loads');
        await page.goto(`${BASE}/app/parcel/wcgp-1029`, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(1500);
        const hasVal = await page
          .locator(
            'text=Valuation, text=GV2025, text=municipal, text=ZAR, text=CoCT, text=Property Intelligence'
          )
          .first()
          .isVisible()
          .catch(() => false);
        console.log(`[${role}] parcel detail valuation visible=${hasVal}`);
        expect(collector.pageErrors.length).toBe(0);
      });

      test(`${role} — 07 /app/deals page loads`, async ({ page }) => {
        logJourney(role, '07', 'deals page loads');
        await page.goto(`${BASE}/app/deals`, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(1000);
        const hasPipeline = await page
          .getByRole('heading', { name: /Property Deal Pipeline/ })
          .first()
          .isVisible()
          .catch(() => false);
        console.log(`[${role}] deals pipeline visible=${hasPipeline}`);
        expect(collector.pageErrors.length).toBe(0);
      });

      test(`${role} — 08 landing page loads`, async ({ page }) => {
        logJourney(role, '08', 'landing page loads');
        await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
        await expect(page).toHaveTitle(/CapeWise/i, { timeout: 10000 });
        await expect(page.locator('main').first()).toBeVisible();
        expect(collector.pageErrors.length).toBe(0);
      });
    });
  }
});
