import { test, expect } from '@playwright/test';

const BASE = 'https://capewise-fd-dev.web.app';

const pages = [
  { path: '/sign-in', name: 'Sign In' },
  { path: '/sign-up', name: 'Sign Up' },
  { path: '/', name: 'Landing' },
  { path: '/verify', name: 'Verify Report' },
  { path: '/app/map', name: 'Map' },
  { path: '/app/planning', name: 'Planning' },
  { path: '/app/parcel', name: 'Parcel Detail' },
  { path: '/app/property', name: 'Property' },
  { path: '/app/projects', name: 'Projects' },
  { path: '/app/tasks', name: 'Tasks' },
  { path: '/app/dashboard', name: 'Dashboard' },
  { path: '/app/profile', name: 'Profile' },
  { path: '/app/3d', name: 'Map 3D' },
  { path: '/app/tenants', name: 'Tenants' },
  { path: '/app/tenant-users', name: 'Tenant Users' },
  { path: '/app/tenant-permissions', name: 'Tenant Permissions' },
  { path: '/app/tenant-roles', name: 'Tenant Roles' },
  { path: '/app/super-admin', name: 'Super Admin Dashboard' },
  { path: '/app/super-admin-roles', name: 'Super Admin Roles' },
  { path: '/app/super-admin-users', name: 'Super Admin Users' },
  { path: '/app/impersonation-logs', name: 'Impersonation Logs' },
  { path: '/app/saved-maps', name: 'Saved Maps' },
  { path: '/app/bookmarks', name: 'Bookmarks' },
  { path: '/app/annotations', name: 'Annotations' },
  { path: '/app/feature-verification', name: 'Feature Verification' },
  { path: '/app/report', name: 'Report' },
  { path: '/app/analytics', name: 'Analytics' },
  { path: '/app/sources', name: 'Sources' },
  { path: '/app/heritage', name: 'Heritage' },
  { path: '/app/library', name: 'Library' },
  { path: '/app/workspaces', name: 'Workspaces' },
  { path: '/app/feasibility', name: 'Feasibility' },
  { path: '/app/area-index', name: 'Area Index' },
];

test.describe('CapeWise Live Lighthouse Performance Scan - All Pages', () => {
  for (const p of pages) {
    test(`${p.name} (${p.path}) - Lighthouse metrics`, async ({ page }) => {
      const consoleErrors: string[] = [];
      const networkFails: string[] = [];

      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          const text = msg.text();
          if (
            !text.includes('favicon') &&
            !text.includes('.map') &&
            !text.includes('hot-update') &&
            !text.includes('font')
          ) {
            consoleErrors.push(text);
          }
        }
      });
      page.on('response', (res) => {
        if (res.status() >= 400) {
          const url = res.url();
          if (
            !url.includes('favicon') &&
            !url.includes('.map') &&
            !url.includes('hot-update') &&
            !url.includes('font')
          ) {
            networkFails.push(`${res.status()} ${url}`);
          }
        }
      });

      await page.goto(`${BASE}${p.path}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(3000);

      // Collect Core Web Vitals via Performance API
      const perfData = await page.evaluate(() => {
        const navEntry = performance.getEntriesByType(
          'navigation'
        )[0] as PerformanceNavigationTiming;
        const paintEntries = performance.getEntriesByType('paint');
        const lcpEntry = performance.getEntriesByType(
          'largest-contentful-paint'
        )[0] as PerformanceEntry;
        const clsEntries = performance.getEntriesByType('layout-shift') as PerformanceEntry[];

        const firstContentfulPaint =
          paintEntries.find((e) => e.name === 'first-contentful-paint')?.startTime || 0;
        const largestContentfulPaint = lcpEntry?.startTime || 0;
        const cumulativeLayoutShift = clsEntries.reduce((sum, entry) => {
          if (!entry.hadRecentInput) return sum + entry.value;
          return sum;
        }, 0);

        return {
          domContentLoaded: navEntry?.domContentLoadedEventEnd - navEntry.navigationStart || 0,
          loadComplete: navEntry?.loadEventEnd - navEntry.navigationStart || 0,
          firstContentfulPaint,
          largestContentfulPaint,
          cumulativeLayoutShift,
        };
      });

      console.log(`[LIGHTHOUSE] ${p.name} (${p.path}):`);
      console.log(
        `  Performance - FCP: ${perfData.firstContentfulPaint.toFixed(0)}ms, LCP: ${perfData.largestContentfulPaint.toFixed(0)}ms, CLS: ${perfData.cumulativeLayoutShift.toFixed(3)}, DCL: ${perfData.domContentLoaded.toFixed(0)}ms, Load: ${perfData.loadComplete.toFixed(0)}ms`
      );

      if (consoleErrors.length > 0) {
        console.log(`  Console errors: ${consoleErrors.length}`);
        consoleErrors.slice(0, 5).forEach((e) => console.log(`    - ${e.slice(0, 80)}`));
      }
      if (networkFails.length > 0) {
        console.log(`  Network failures: ${networkFails.length}`);
        networkFails.slice(0, 5).forEach((e) => console.log(`    - ${e}`));
      }
    });
  }

  test.afterAll(async () => {
    console.log('\n=== Lighthouse Performance Scan Complete ===');
    console.log(`Total pages tested: ${pages.length}`);
  });
});
