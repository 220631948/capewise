import { test, expect } from '@playwright/test';

const BASE = 'https://capewise-fd-dev.web.app';

const pages = [
  { path: '/sign-in', name: 'Sign In' },
  { path: '/sign-up', name: 'Sign Up' },
  { path: '/', name: 'Landing' },
  { path: '/verify', name: 'Verify Report' },
  { path: '/app/map', name: 'Map' },
  { path: '/app/dashboard', name: 'Dashboard' },
  { path: '/app/profile', name: 'Profile' },
  { path: '/app/parcel', name: 'Parcel Detail' },
  { path: '/app/projects', name: 'Projects' },
  { path: '/app/super-admin', name: 'Super Admin Dashboard' },
  { path: '/app/tenant-users', name: 'Tenant Users' },
  { path: '/app/impersonation-logs', name: 'Impersonation Logs' },
  { path: '/app/saved-maps', name: 'Saved Maps' },
  { path: '/app/bookmarks', name: 'Bookmarks' },
  { path: '/app/annotations', name: 'Annotations' },
  { path: '/app/feature-verification', name: 'Feature Verification' },
  { path: '/app/analytics', name: 'Analytics' },
  { path: '/app/sources', name: 'Sources' },
  { path: '/app/heritage', name: 'Heritage' },
  { path: '/app/library', name: 'Library' },
];

test.describe('CapeWise Live Accessibility Audit', () => {
  for (const p of pages) {
    test(`${p.name} (${p.path}) - no critical a11y violations`, async ({ page }) => {
      await page.goto(`${BASE}${p.path}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(3000);

      // Map page needs "Load interactive map" button clicked first
      const loadBtn = page.locator('text=Load interactive map').first();
      if (await loadBtn.isVisible().catch(() => false)) {
        await loadBtn.click();
        await page.waitForTimeout(5000);
      }

      const axeResults = await page.evaluate(() => {
        const issues: string[] = [];

        const imgs = document.querySelectorAll('img');
        imgs.forEach((img) => {
          if (
            !img.getAttribute('alt') &&
            !img.getAttribute('aria-label') &&
            !img.getAttribute('aria-labelledby')
          ) {
            issues.push(`Image missing alt text: ${img.src || ''}`);
          }
        });

        const buttons = document.querySelectorAll('button');
        buttons.forEach((btn) => {
          const text =
            btn.textContent?.trim() ||
            btn.getAttribute('aria-label') ||
            btn.getAttribute('aria-labelledby');
          if (!text) {
            issues.push(`Button without accessible name`);
          }
        });

        const links = document.querySelectorAll('a');
        links.forEach((link) => {
          const text =
            link.textContent?.trim() ||
            link.getAttribute('aria-label') ||
            link.getAttribute('aria-labelledby');
          if (!text) {
            issues.push(`Link without accessible name: ${link.href}`);
          }
        });

        const inputs = document.querySelectorAll('input');
        inputs.forEach((input) => {
          const id = input.getAttribute('id');
          const label = id ? document.querySelector(`label[for="${id}"]`) : null;
          const ariaLabel = input.getAttribute('aria-label');
          const ariaLabelledBy = input.getAttribute('aria-labelledby');
          const placeholder = input.getAttribute('placeholder');
          if (!label && !ariaLabel && !ariaLabelledBy && !placeholder) {
            issues.push(`Input without label: ${input.type || 'text'}`);
          }
        });

        const h1s = document.querySelectorAll('h1');
        if (h1s.length > 1) {
          issues.push(`Multiple h1 elements found (${h1s.length})`);
        }

        return issues;
      });

      const criticalIssues = axeResults.filter(
        (e) =>
          e.includes('missing alt text') ||
          e.includes('without accessible name') ||
          e.includes('Multiple h1')
      );

      expect(criticalIssues.length).toBe(0);

      if (axeResults.length > 0) {
        console.log(`[A11Y] ${p.name} (${p.path}) - Issues:`, axeResults.slice(0, 5));
      }
    });
  }
});
