/**
 * ============================================================
 * FILE: scripts/qa/run-full-site-audit.mjs
 * PURPOSE:
 *   Executes automated multi-route Lighthouse audits across
 *   representative CapeWise archetypes (Public, Auth, GIS, Data,
 *   Admin) on live production hosting.
 *   Captures Performance, Accessibility, Best Practices, SEO,
 *   and Web Vitals (FCP, LCP, TBT, CLS, Speed Index).
 * ============================================================
 */

import { chromium } from '@playwright/test';
import lighthouse from 'lighthouse';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const BASE_URL = process.env.BASE_URL || 'https://capewise-fd-dev.web.app';
const ARTIFACTS_DIR = path.resolve('docs/performance/artifacts');
const CDP_PORT = 9335;

const TARGET_ROUTES = [
  { id: 'PAGE-001', route: '/', label: 'Landing Page', auth: false },
  { id: 'PAGE-002', route: '/sign-in', label: 'Sign In Page', auth: false },
  { id: 'PAGE-005', route: '/sources', label: 'Sources Catalog', auth: false },
  { id: 'PAGE-008', route: '/app/map', label: 'Map GIS Canvas', auth: true },
  { id: 'PAGE-009', route: '/app/dashboard', label: 'Tenant Dashboard', auth: true },
  { id: 'PAGE-010', route: '/app/planning', label: 'Planning DMS 2015', auth: true },
  { id: 'PAGE-021', route: '/app/deals', label: 'Deals Pipeline', auth: true },
  { id: 'PAGE-025', route: '/app/analytics', label: 'Analytics Studio', auth: true },
  { id: 'PAGE-029', route: '/app/library', label: 'Planning Library', auth: true },
  { id: 'PAGE-037', route: '/app/settings', label: 'Tenant Settings', auth: true },
  { id: 'PAGE-038', route: '/app/admin-dashboard', label: 'SuperAdmin Dashboard', auth: true },
];

async function runAuditForRoute({ routeObj, profileName, isMobile }) {
  console.log(`\n========================================`);
  console.log(`[${routeObj.id}] ${routeObj.label} (${profileName.toUpperCase()})`);
  console.log(`URL: ${BASE_URL}${routeObj.route}`);
  console.log(`========================================`);

  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      executablePath: '/usr/bin/google-chrome',
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        `--remote-debugging-port=${CDP_PORT}`,
      ],
    });

    const context = await browser.newContext({
      viewport: isMobile ? { width: 360, height: 800 } : { width: 1440, height: 900 },
    });

    const page = await context.newPage();

    if (routeObj.auth) {
      await page.addInitScript(() => {
        const uid = 'o2U7PpFq2ofuPvVXNtxF9foxZdw1';
        localStorage.setItem(
          'capewise_dev_user',
          JSON.stringify({
            uid,
            email: 'fdavids0214@gmail.com',
            role: 'super_admin',
            tenantId: null,
            displayName: 'SuperAdmin',
            hasCompletedOnboarding: true,
          })
        );
        localStorage.setItem(`capewise_onboarded_${uid}`, 'true');
        localStorage.setItem('capewise_onboarded', 'true');
        localStorage.setItem('capewise_onboarding_completed', 'true');
        localStorage.setItem('capewise_browse_mode', 'general');
        localStorage.setItem('capewise_tour_completed', 'true');
        localStorage.setItem('vite-ui-theme', 'light');
      });
    }

    // Initial navigation
    await page.goto(`${BASE_URL}${routeObj.route}`, {
      waitUntil: 'domcontentloaded',
      timeout: 35000,
    });
    await page.waitForTimeout(2000);

    // Clear cache for cold load
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.clearBrowserCache');
    await cdp.detach();

    const lhFlags = {
      port: CDP_PORT,
      output: 'json',
      logLevel: 'error',
      onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
      formFactor: isMobile ? 'mobile' : 'desktop',
      throttlingMethod: 'simulate',
      maxWaitForLoad: 25000,
      throttling: isMobile
        ? {
            rttMs: 150,
            throughputKbps: 1600,
            cpuSlowdownMultiplier: 4,
            requestLatencyMs: 0,
            downloadThroughputKbps: 0,
            uploadThroughputKbps: 0,
          }
        : {
            rttMs: 40,
            throughputKbps: 10240,
            cpuSlowdownMultiplier: 1,
            requestLatencyMs: 0,
            downloadThroughputKbps: 0,
            uploadThroughputKbps: 0,
          },
      screenEmulation: isMobile
        ? { mobile: true, width: 360, height: 800, deviceScaleFactor: 2, disabled: false }
        : { mobile: false, width: 1440, height: 900, deviceScaleFactor: 1, disabled: false },
      disableStorageReset: true,
    };

    const result = await lighthouse(`${BASE_URL}${routeObj.route}`, lhFlags);

    mkdirSync(ARTIFACTS_DIR, { recursive: true });
    const rawFilename = `lh-${routeObj.id.toLowerCase()}-${profileName}.json`;
    writeFileSync(path.join(ARTIFACTS_DIR, rawFilename), JSON.stringify(result.lhr, null, 2));

    const pct = (cat) => {
      const s = result.lhr.categories[cat]?.score;
      return s === null || s === undefined ? null : Math.round(s * 100);
    };

    const record = {
      id: routeObj.id,
      route: routeObj.route,
      label: routeObj.label,
      profile: profileName,
      performance: pct('performance'),
      accessibility: pct('accessibility'),
      bestPractices: pct('best-practices'),
      seo: pct('seo'),
      fcp: result.lhr.audits['first-contentful-paint']?.displayValue || 'N/A',
      lcp: result.lhr.audits['largest-contentful-paint']?.displayValue || 'N/A',
      tbt: result.lhr.audits['total-blocking-time']?.displayValue || 'N/A',
      cls: result.lhr.audits['cumulative-layout-shift']?.displayValue || 'N/A',
      speedIndex: result.lhr.audits['speed-index']?.displayValue || 'N/A',
    };

    console.log(
      `Scores: Perf=${record.performance}, A11y=${record.accessibility}, BP=${record.bestPractices}, SEO=${record.seo}`
    );
    console.log(
      `Vitals: FCP=${record.fcp}, LCP=${record.lcp}, TBT=${record.tbt}, CLS=${record.cls}`
    );

    return record;
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
  return record;
}

async function main() {
  console.log(`Starting Site-Wide Multi-Route Audit on ${BASE_URL}...`);
  const allResults = [];

  for (const r of TARGET_ROUTES) {
    try {
      const desktop = await runAuditForRoute({
        routeObj: r,
        profileName: 'desktop',
        isMobile: false,
      });
      const mobile = await runAuditForRoute({ routeObj: r, profileName: 'mobile', isMobile: true });
      allResults.push({ ...r, desktop, mobile });
    } catch (err) {
      console.error(`Failed audit for ${r.id} (${r.route}):`, err.message);
    }
  }

  writeFileSync(
    path.join(ARTIFACTS_DIR, 'site-wide-after-summary.json'),
    JSON.stringify(allResults, null, 2)
  );
  console.log(
    `\nAudit complete! Saved summary to ${path.join(ARTIFACTS_DIR, 'site-wide-after-summary.json')}`
  );
}

main().catch(console.error);
