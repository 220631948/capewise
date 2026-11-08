/**
 * FILE: e2e-verification/__qa-auth-routes.spec.ts
 * PURPOSE: Sign in as each role via the emulator and test all authenticated
 *          /app/* routes for load success, console errors, and network failures.
 */
import { test, expect } from '@playwright/test';
import { signInViaUi } from './helpers/auth';

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3005';

const AUTH_ROUTES = [
  { path: '/app/map', name: 'MapPage' },
  { path: '/app/map3d', name: 'Map3D' },
  { path: '/app/dashboard', name: 'Dashboard' },
  { path: '/app/planning', name: 'Planning' },
  { path: '/app/projects', name: 'Projects' },
  { path: '/app/parcel/erf-1554', name: 'ParcelDetail' },
  { path: '/app/compare', name: 'Compare' },
  { path: '/app/library', name: 'Library' },
  { path: '/app/heritage', name: 'Heritage' },
  { path: '/app/appeals', name: 'ValuationAppeals' },
  { path: '/app/solar', name: 'Solar' },
  { path: '/app/analytics', name: 'Analytics' },
  { path: '/app/verification', name: 'FeatureVerification' },
  { path: '/app/profile', name: 'Profile' },
  { path: '/app/teams', name: 'Team' },
];

const ROLES: Array<{ name: string; role: 'super_admin' | 'tenant_admin' | 'standard_user' }> = [
  { name: 'super_admin', role: 'super_admin' },
  { name: 'tenant_admin', role: 'tenant_admin' },
  { name: 'standard_user', role: 'standard_user' },
];

for (const role of ROLES) {
  for (const route of AUTH_ROUTES) {
    test(`${role.name}: ${route.name} (${route.path})`, async ({ page }) => {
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

      await signInViaUi(page, role.role);
      const res = await page.goto(`${BASE}${route.path}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(2000);
      const title = await page.title().catch(() => '');
      const url = page.url();

      console.log(`\n=== ${role.name.toUpperCase()} ${route.name} (${route.path}) ===`);
      console.log('status:', res?.status(), 'finalURL:', url, 'title:', title);
      console.log('consoleErrors:', JSON.stringify(consoleErrors));
      console.log('failedRequests:', JSON.stringify(failedReqs.slice(0, 10)));

      expect(res?.status()).toBeLessThan(500);
    });
  }
}
