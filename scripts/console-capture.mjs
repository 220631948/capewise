/**
 * ============================================================
 * FILE: scripts/console-capture.mjs
 * PURPOSE:
 *   Automates browser session authentication and captures console logs,
 *   warnings, runtime exceptions, and network failures on /app/map.
 *
 * RESPONSIBILITIES:
 *   - Authenticate via /api/auth/dev-login or UI login form
 *   - Navigate to /app/map and await idle/map initialization
 *   - Collect all console messages, page errors, and failed requests
 *   - Save detailed JSON report to /tmp/map-diagnostics-baseline.json
 *
 * ARCHITECTURE ROLE:
 *   Diagnostic automation test script for Lighthouse & console audit.
 *
 * KEY ELEMENTS:
 *   - Playwright chromium launcher pointing to system google-chrome
 *   - Dev authentication flow with SuperAdmin credentials
 *   - EMAIL / PASSWORD consts (both currently unused)
 *
 * DEPENDENCIES:
 *   - @playwright/test (chromium), node:fs
 *   - env CONSOLE_CAPTURE_SUPER_ADMIN_PASSWORD (optional; no throw)
 *
 * DATA FLOW:
 *   Input: SuperAdmin credentials, http://127.0.0.1:3000
 *   Output: Console inventory JSON, terminal summary
 *
 * CHANGE NOTES:
 *   - PASSWORD no longer holds a committed literal; it reads
 *     CONSOLE_CAPTURE_SUPER_ADMIN_PASSWORD. No throw because EMAIL and
 *     PASSWORD are dead code - auth injects capewise_dev_user into
 *     localStorage before any page script runs.
 *
 * AI AGENT NOTES:
 *   - Do not wire PASSWORD into a login path without adding a fail-fast
 *     check that names the missing variable.
 * ============================================================
 */
import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:3000';
const EMAIL = 'fdavids0214@gmail.com';
const PASSWORD = process.env.CONSOLE_CAPTURE_SUPER_ADMIN_PASSWORD;

async function run() {
  console.log('Launching browser with /usr/bin/google-chrome...');
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/usr/bin/google-chrome',
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
    ],
  });

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();

  // Inject SuperAdmin dev authentication before page scripts run
  await page.addInitScript(() => {
    localStorage.setItem('capewise_dev_user', JSON.stringify({
      uid: 'o2U7PpFq2ofuPvVXNtxF9foxZdw1',
      email: 'fdavids0214@gmail.com',
      role: 'super_admin',
      tenantId: null,
      displayName: 'SuperAdmin'
    }));
    localStorage.setItem('capewise_browse_mode', 'general');
    localStorage.setItem('capewise_tour_completed', 'true');
  });

  const messages = [];
  const pageErrors = [];
  const failedRequests = [];
  const network4xx5xx = [];

  page.on('console', (msg) => {
    messages.push({
      type: msg.type(),
      text: msg.text(),
      location: msg.location(),
    });
  });

  page.on('pageerror', (err) => {
    pageErrors.push({
      message: err.message,
      stack: err.stack,
    });
  });

  page.on('requestfailed', (req) => {
    failedRequests.push({
      url: req.url(),
      failure: req.failure()?.errorText,
      resourceType: req.resourceType(),
      method: req.method(),
    });
  });

  page.on('response', (res) => {
    if (res.status() >= 400) {
      network4xx5xx.push({
        url: res.url(),
        status: res.status(),
        statusText: res.statusText(),
      });
    }
  });

  console.log('Navigating directly to /app/map with SuperAdmin session...');
  await page.goto(`${BASE_URL}/app/map`, { waitUntil: 'domcontentloaded', timeout: 30000 });

  console.log('Waiting on /app/map for map rendering and settled state (8s)...');
  await page.waitForTimeout(8000);

  const report = {
    url: page.url(),
    timestamp: new Date().toISOString(),
    pageErrors,
    consoleMessages: messages,
    failedRequests,
    network4xx5xx,
  };

  writeFileSync('/tmp/map-diagnostics-baseline.json', JSON.stringify(report, null, 2));

  console.log('--- AUDIT BASELINE SUMMARY ---');
  console.log(`Page Errors (Uncaught Exceptions): ${pageErrors.length}`);
  console.log(`Console Messages: ${messages.length}`);
  const errors = messages.filter(m => m.type === 'error');
  const warnings = messages.filter(m => m.type === 'warning');
  const logs = messages.filter(m => m.type === 'log');
  console.log(`  Errors: ${errors.length}`);
  console.log(`  Warnings: ${warnings.length}`);
  console.log(`  Logs/Info: ${logs.length}`);
  console.log(`Failed Requests: ${failedRequests.length}`);
  console.log(`HTTP 4xx/5xx Responses: ${network4xx5xx.length}`);

  if (pageErrors.length > 0) {
    console.log('\n--- PAGE ERRORS ---');
    pageErrors.forEach((e, i) => console.log(`[${i+1}] ${e.message}`));
  }

  if (errors.length > 0) {
    console.log('\n--- CONSOLE ERRORS ---');
    errors.forEach((e, i) => console.log(`[${i+1}] ${e.text} (${e.location?.url}:${e.location?.lineNumber})`));
  }

  if (warnings.length > 0) {
    console.log('\n--- CONSOLE WARNINGS ---');
    warnings.forEach((w, i) => console.log(`[${i+1}] ${w.text}`));
  }

  await browser.close();
}

run().catch(console.error);

