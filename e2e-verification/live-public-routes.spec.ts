/**
 * ============================================================
 * FILE: e2e-verification/live-public-routes.spec.ts
 * PURPOSE:
 *   Live public-route verification for CapeWise @
 *   https://capewise-fd-dev.web.app. Navigates every public route
 *   that requires NO Firebase Auth sign-in (/ , /sign-in, /sign-up,
 *   /register-tenant, /sources, /verify) and asserts each loads
 *   without a page crash or unhandled rejection. Independent of the
 *   Firebase Auth rate limit that currently blocks /app/* routes.
 *
 * RESPONSIBILITIES:
 *   - Navigate each public route
 *   - Assert page loads without page error / unhandled rejection
 *   - Capture console/page/network evidence per route
 *   - Screenshot on failure
 *
 * ARCHITECTURE ROLE:
 *   Test-only verification harness for public routes on live deploy.
 *
 * KEY ELEMENTS:
 *   - PUBLIC_ROUTES: the six auth-free routes in src/App.tsx
 *   - error/network collectors
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *
 * DATA FLOW:
 *   Input: PLAYWRIGHT_BASE_URL=https://capewise-fd-dev.web.app
 *   Output: test assertions + qa_artifacts JSON + failure screenshots
 *
 * CHANGE NOTES:
 *   - Created 2026-11-02 for public-route QA unaffected by Auth rate limit
 * ============================================================
 */
import { test, expect, type Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'https://capewise-fd-dev.web.app';
const REPORT_DIR = path.join(process.cwd(), 'qa_artifacts');
if (!fs.existsSync(REPORT_DIR)) fs.mkdirSync(REPORT_DIR, { recursive: true });

const PUBLIC_ROUTES = [
  { path: '/', label: 'landing' },
  { path: '/sign-in', label: 'sign-in' },
  { path: '/sign-up', label: 'sign-up' },
  { path: '/register-tenant', label: 'register-tenant' },
  { path: '/sources', label: 'sources' },
  { path: '/verify', label: 'verify' },
];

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
    text.includes('API_KEY_HTTP_REFERRER_BLOCKED');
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
      c.networkFails.push(`${status} ${url}`);
    }
  });
  return c;
}

test.describe('Live public routes — no auth required', () => {
  for (const r of PUBLIC_ROUTES) {
    test(`${r.label} (${r.path}) loads without crash`, async ({ page }) => {
      const collector = setupCollectors(page);
      await page.goto(`${BASE}${r.path}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1000);
      const hasCrash = collector.pageErrors.length > 0;
      const hasUnhandled = collector.unhandledRejections.length > 0;
      console.log(
        `[public/${r.label}] url=${page.url()} pageErrors=${collector.pageErrors.length} unhandled=${collector.unhandledRejections.length} networkFails=${collector.networkFails.length}`
      );
      if (collector.consoleErrors.length)
        console.log(`[public/${r.label}] consoleErrors:`, collector.consoleErrors.slice(0, 3));
      if (collector.networkFails.length)
        console.log(`[public/${r.label}] networkFails:`, collector.networkFails.slice(0, 6));
      expect(hasCrash).toBe(false);
      expect(hasUnhandled).toBe(false);
      if (r.label === 'landing') {
        await expect(page).toHaveTitle(/CapeWise/i, { timeout: 10000 });
      }
      if (r.label === 'sign-in') {
        await expect(page.locator('#email')).toBeVisible({ timeout: 10000 });
      }
    });
  }
});
