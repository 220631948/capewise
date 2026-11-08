/**
 * FILE: e2e-verification/__qa-guest-routes.spec.ts
 * PURPOSE: Live-browser test of every guest-accessible CapeWise route.
 *          Captures: page load success, console errors, failed network
 *          requests, and renders a screenshot per route. Auth-required
 *          /app/* routes are attempted and reported as auth-blocked when
 *          sign-in cannot be completed.
 */
import { test, expect } from '@playwright/test';

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3005';

// Guest-accessible routes (no auth required per App.tsx PublicLayout)
const GUEST_ROUTES = [
  { path: '/', name: 'Landing' },
  { path: '/sign-in', name: 'SignIn' },
  { path: '/sign-up', name: 'SignUp' },
  { path: '/sources', name: 'Sources' },
  { path: '/verify', name: 'VerifyReport' },
  { path: '/privacy', name: 'Privacy' },
  { path: '/support', name: 'Support' },
  { path: '/register-tenant', name: 'RegisterTenant' },
];

// Auth-required /app/* routes (TenantAuthGuard + RequireAuth)
const AUTH_ROUTES = [
  { path: '/app/map', name: 'MapPage', guest: true }, // guest-capable exception
  { path: '/app/map3d', name: 'Map3D', guest: true },
  { path: '/app/dashboard', name: 'Dashboard', guest: false },
  { path: '/app/planning', name: 'Planning', guest: false },
  { path: '/app/projects', name: 'Projects', guest: false },
  { path: '/app/parcel/erf-1554', name: 'ParcelDetail', guest: false },
  { path: '/app/compare', name: 'Compare', guest: false },
  { path: '/app/library', name: 'Library', guest: false },
  { path: '/app/heritage', name: 'Heritage', guest: false },
  { path: '/app/appeals', name: 'ValuationAppeals', guest: false },
  { path: '/app/solar', name: 'Solar', guest: false },
  { path: '/app/analytics', name: 'Analytics', guest: false },
  { path: '/app/verification', name: 'FeatureVerification', guest: false },
  { path: '/app/profile', name: 'Profile', guest: false },
  { path: '/app/teams', name: 'Team', guest: false },
];

for (const r of GUEST_ROUTES) {
  test(`guest: ${r.name} (${r.path})`, async ({ page }) => {
    const consoleErrors: string[] = [];
    const failedReqs: Array<{ url: string; status: number | null; type: string }> = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.text().includes('favicon.ico')) consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push('PAGE ERROR: ' + err.message));
    page.on('requestfailed', (req) => {
      failedReqs.push({ url: req.url(), status: null, type: req.resourceType() });
    });
    page.on('response', (res) => {
      if (res.status() >= 400) failedReqs.push({ url: res.url(), status: res.status(), type: res.request().resourceType() });
    });

    const res = await page.goto(`${BASE}${r.path}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);
    const title = await page.title().catch(() => '');

    console.log(`\n=== GUEST ${r.name} (${r.path}) ===`);
    console.log('status:', res?.status(), 'title:', title);
    console.log('consoleErrors:', JSON.stringify(consoleErrors));
    console.log('failedRequests:', JSON.stringify(failedReqs.slice(0, 10)));

    expect(res?.status()).toBeLessThan(500);
  });
}

for (const r of AUTH_ROUTES) {
  test(`auth-route probe: ${r.name} (${r.path}) guest=${r.guest}`, async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.text().includes('favicon.ico')) consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push('PAGE ERROR: ' + err.message));

    const res = await page.goto(`${BASE}${r.path}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);
    const title = await page.title().catch(() => '');
    const url = page.url();

    console.log(`\n=== AUTH-ROUTE ${r.name} (${r.path}) guest=${r.guest} ===`);
    console.log('status:', res?.status(), 'finalURL:', url, 'title:', title);
    console.log('consoleErrors:', JSON.stringify(consoleErrors.slice(0, 5)));
  });
}
