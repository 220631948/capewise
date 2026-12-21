import { test, expect } from '@playwright/test';

const BASE = 'https://capewise-fd-dev.web.app';

const pages = [
  { path: '/sign-in', name: 'Sign In' },
  { path: '/sign-up', name: 'Sign Up' },
  { path: '/register-tenant', name: 'Register Tenant' },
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

test.describe('CapeWise Live Page Load Test - All Pages', () => {
  for (const p of pages) {
    test(`${p.name} (${p.path}) loads without errors`, async ({ page }) => {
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
      await page.waitForTimeout(2000);

      const title = await page.title();
      expect(title).toBeTruthy();
      expect(title).not.toContain('Error');
      expect(title).not.toContain('404');
      expect(title).not.toContain('500');

      const bodyText = await page.locator('body').textContent();
      expect(bodyText).toBeTruthy();
      expect(bodyText.trim().length).toBeGreaterThan(10);

      const criticalErrors = consoleErrors.filter(
        (e) =>
          e.includes('Failed to load') ||
          e.includes('Failed to execute') ||
          e.includes('TypeError') ||
          e.includes('ReferenceError')
      );
      expect(criticalErrors.length).toBe(0);
      expect(networkFails.length).toBe(0);

      console.log(`[PASS] ${p.name} (${p.path}) - Title: "${title}"`);
    });
  }
});
