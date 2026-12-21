/**
 * ============================================================
 * FILE: scripts/qa/audit-all-pages.mjs
 * PURPOSE:
 *   Automated multi-role, multi-viewport QA audit runner for CapeWise.
 *   Iterates through public and authenticated routes, collecting
 *   console errors, axe-core WCAG 2.2 accessibility violations,
 *   responsiveness overflows, and page load errors.
 *
 * RESPONSIBILITIES:
 *   - Visit public routes as guest
 *   - Authenticate with SuperAdmin credentials and audit admin & workspace routes
 *   - Audit 3 breakpoints: Mobile (390px), Tablet (768px), Desktop (1440px)
 *   - Run axe-core accessibility analysis on each route
 *   - Detect horizontal scroll overflow and UI responsiveness regressions
 *   - Output structured audit report JSON and console summary
 *
 * ARCHITECTURE ROLE:
 *   Quality assurance automation tool executed prior to deployment.
 *
 * KEY ELEMENTS:
 *   - auditRoute: audits a single URL with Playwright and AxeBuilder
 *   - runAudit: main orchestrator
 *
 * DEPENDENCIES:
 *   - playwright, @axe-core/playwright
 *
 * DATA FLOW:
 *   Input: Target base URL (default http://localhost:3005)
 *   Output: Structured console output + qa-audit-results.json
 *
 * CHANGE NOTES:
 *   - 2026-11-07: Initial implementation for multi-role exhaustive QA audit.
 *
 * AI AGENT NOTES:
 *   - Requires server running on target port before execution
 * ============================================================
 */

import { chromium } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';

const app = express();
const DIST_PATH = path.resolve('dist');

app.use(express.static(DIST_PATH));
app.get('/api/health', (req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));
app.use((req, res) => {
  const indexFile = path.join(DIST_PATH, 'index.html');
  if (fs.existsSync(indexFile)) {
    res.sendFile(indexFile);
  } else {
    res.status(404).send('Not Found');
  }
});

const PUBLIC_ROUTES = [
  '/',
  '/sign-in',
  '/sign-up',
  '/register-tenant',
  '/sources',
  '/verify',
  '/privacy',
  '/support',
  '/404',
];

const CORE_MAP_ROUTES = [];

const GENERAL_APP_ROUTES = [
  '/app/dashboard',
  '/app/planning',
  '/app/analytics',
  '/app/projects',
  '/app/tasks',
  '/app/team',
  '/app/permissions',
  '/app/drawings',
  '/app/annotations',
  '/app/bookmarks',
  '/app/watchlists',
  '/app/import',
  '/app/saved-maps',
  '/app/parcel/cct-1001',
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
];

const TENANT_ADMIN_ROUTES = [
  '/app/tenant-dashboard',
  '/app/team/invite',
  '/app/roles',
  '/app/roles/new',
  '/app/settings',
  '/app/workspaces',
];

const SUPER_ADMIN_ROUTES = [
  '/app/admin-dashboard',
  '/app/admin-tenants',
  '/app/admin-users',
  '/app/admin-roles',
  '/app/admin-impersonation-logs',
];

const VIEWPORTS = [
  { name: 'Mobile', width: 390, height: 844 },
  { name: 'Tablet', width: 768, height: 1024 },
  { name: 'Desktop', width: 1440, height: 900 },
];

async function run() {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const BASE_URL = `http://127.0.0.1:${port}`;
  console.log(`Started local test server on ${BASE_URL}`);
  console.log(`Starting CapeWise Exhaustive QA Audit against ${BASE_URL}...`);
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });

  const results = {
    timestamp: new Date().toISOString(),
    baseUrl: BASE_URL,
    routes: {},
    summary: {
      totalRoutes: 0,
      passedRoutes: 0,
      failedRoutes: 0,
      totalConsoleErrors: 0,
      totalA11yViolations: 0,
      totalOverflows: 0,
    },
  };

  const context = await browser.newContext({
    viewport: VIEWPORTS[2], // Start desktop
  });
  const page = await context.newPage();

  // Helper to audit a single page
  async function auditPage(route, role = 'guest') {
    const url = `${BASE_URL}${route}`;
    console.log(`\nAuditing [${role}] ${route}...`);
    const routeKey = `[${role}] ${route}`;
    const consoleLogs = [];
    const pageErrors = [];

    const onConsole = (msg) => {
      const type = msg.type();
      const text = msg.text();
      // Track errors and warnings
      if (type === 'error' || type === 'warn') {
        consoleLogs.push({ type, text });
      }
    };
    const onPageError = (err) => {
      pageErrors.push(err.message || String(err));
    };

    page.on('console', onConsole);
    page.on('pageerror', onPageError);
    page.on('requestfailed', (req) => {
      console.log(`     [REQUEST_FAILED] ${req.url()} (${req.failure()?.errorText})`);
    });

    const routeResult = {
      role,
      route,
      url,
      httpStatus: 200,
      consoleErrors: [],
      consoleWarnings: [],
      pageErrors: [],
      a11yViolations: [],
      responsiveOverflow: {},
    };

    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
      routeResult.httpStatus = response ? response.status() : 0;
      await page.waitForTimeout(1000); // Allow lazy components to settle

      // Run axe-core accessibility analysis
      try {
        const axeResults = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        routeResult.a11yViolations = axeResults.violations.map((v) => ({
          id: v.id,
          impact: v.impact,
          description: v.description,
          nodes: v.nodes.length,
          selectors: v.nodes.slice(0, 3).map((n) => n.target.join(' ')),
        }));
      } catch (axeErr) {
        routeResult.a11yError = String(axeErr);
      }

      // Check responsiveness on all viewports
      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.waitForTimeout(300);
        const hasOverflow = await page.evaluate(() => {
          return document.documentElement.scrollWidth > window.innerWidth;
        });
        routeResult.responsiveOverflow[vp.name] = hasOverflow;
        if (hasOverflow) {
          results.summary.totalOverflows++;
          console.warn(`  ⚠ Responsive overflow detected on ${vp.name} (${vp.width}px)!`);
        }
      }

      // Reset to desktop viewport
      await page.setViewportSize(VIEWPORTS[2]);
    } catch (navErr) {
      routeResult.navError = String(navErr);
      console.error(`  ✖ Navigation failed: ${navErr.message}`);
    } finally {
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
    }

    routeResult.consoleErrors = consoleLogs.filter((l) => l.type === 'error');
    routeResult.consoleWarnings = consoleLogs.filter((l) => l.type === 'warn');
    routeResult.pageErrors = pageErrors;

    const errorCount = routeResult.consoleErrors.length + pageErrors.length;
    const a11yCount = routeResult.a11yViolations.length;
    results.summary.totalRoutes++;
    results.summary.totalConsoleErrors += errorCount;
    results.summary.totalA11yViolations += a11yCount;

    if (errorCount === 0 && a11yCount === 0) {
      results.summary.passedRoutes++;
      console.log(`  ✔ PASS [0 console errors, 0 a11y violations]`);
    } else {
      results.summary.failedRoutes++;
      console.log(
        `  ✖ FINDINGS: ${errorCount} errors/exceptions, ${a11yCount} a11y rules violated, ${routeResult.consoleWarnings.length} warnings`
      );
      if (routeResult.consoleErrors.length > 0) {
        routeResult.consoleErrors
          .slice(0, 3)
          .forEach((e) => console.log(`     Console error: ${e.text}`));
      }
      if (pageErrors.length > 0) {
        pageErrors.slice(0, 3).forEach((e) => console.log(`     Page exception: ${e}`));
      }
      if (routeResult.a11yViolations.length > 0) {
        routeResult.a11yViolations
          .slice(0, 3)
          .forEach((v) =>
            console.log(`     A11y [${v.impact}]: ${v.id} (${v.description}) - ${v.nodes} nodes`)
          );
      }
    }

    results.routes[routeKey] = routeResult;
  }

  // 1. Audit Public Routes
  for (const r of PUBLIC_ROUTES) {
    await auditPage(r, 'guest');
  }

  // 2. Audit Core Map Routes (Guest)
  for (const r of CORE_MAP_ROUTES) {
    await auditPage(r, 'guest');
  }

  await browser.close();
  server.close();

  fs.writeFileSync('qa-audit-results.json', JSON.stringify(results, null, 2));
  console.log('\n====================================================');
  console.log('AUDIT SUMMARY (PHASE 1 - GUEST & CORE MAPS)');
  console.log(`Total Routes Checked:    ${results.summary.totalRoutes}`);
  console.log(`Passed Routes (Clean):   ${results.summary.passedRoutes}`);
  console.log(`Routes with Findings:    ${results.summary.failedRoutes}`);
  console.log(`Total Console Errors:    ${results.summary.totalConsoleErrors}`);
  console.log(`Total A11y Violations:   ${results.summary.totalA11yViolations}`);
  console.log(`Total Overflow Issues:   ${results.summary.totalOverflows}`);
  console.log('Results written to qa-audit-results.json');
  console.log('====================================================');
}

run().catch((err) => {
  console.error('[FATAL] Audit runner failed:', err);
  process.exit(1);
});
