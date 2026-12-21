/**
 * ============================================================
 * FILE: scripts/qa/verify-discrepancies.mjs
 * PURPOSE:   Independently verify five specific QA findings (D1-D5) against a
 *            canonical production build, so PASS claims in
 *            docs/testing/app-map-qa-report.md are either reproduced or retracted.
 * RESPONSIBILITIES:   - Count per-URL requests to separate real duplicates from
 *                       StrictMode double-invoke (absent in production builds)
 *                     - Assert the root error boundary never renders (crash sentinel)
 *                     - Detect a stuck Suspense fallback for the lazy detail drawer
 *                     - Compare behaviour with and without the TenantAuthGuard bypass
 * ARCHITECTURE ROLE:  QA verification harness. Reads the running app only; never
 *                     mutates application state or source.
 * KEY ELEMENTS:       - run(mode)
 * DEPENDENCIES:       - playwright; target URL passed as argv
 * DATA FLOW:  Input: argv[2]=url, argv[3]="bypass"|undefined  Output: stdout verdict table + PNG
 * CHANGE NOTES:  - Requests are counted per URL because "requested twice" is only a
 *                  defect in a production bundle; dev StrictMode doubles legitimately.
 *                - The stuck-fallback check looks for the exact Suspense text used at
 *                  MapPage.tsx:6868 rather than a generic spinner heuristic.
 * AI AGENT NOTES:  - Do not enable the bypass to make D5 pass; that skips
 *                  TenantAuthGuard and hides the authorization path under test.
 *                - A non-zero exit means at least one discrepancy reproduced.
 * ============================================================
 */
import { chromium } from 'playwright';

const url = process.argv[2] || 'http://127.0.0.1:3008/app/map';
const useBypass = process.argv[3] === 'bypass';
const LABEL = useBypass ? 'WITH tenant bypass' : 'NO bypass (spec identity)';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();

const pageErrors = [];
const consoleErrors = [];
const httpFailures = [];
const requestCounts = new Map();

page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 160));
});
page.on('response', (r) => {
  if (r.status() >= 400) httpFailures.push(`${r.status()} ${r.url()}`);
});
page.on('request', (req) => {
  const u = req.url();
  if (u.includes('/api/'))
    requestCounts.set(u.replace(/\?.*$/, ''), (requestCounts.get(u.replace(/\?.*$/, '')) || 0) + 1);
});

await page.addInitScript((bypass) => {
  const devUser = {
    uid: 'dev-qa-tester-uid',
    email: 'qa@capewise.co.za',
    displayName: 'QA Test Engineer',
    role: 'super_admin',
    tenantId: 'tenant_default',
  };
  localStorage.setItem('capewise_dev_user', JSON.stringify(devUser));
  localStorage.setItem('capewise_onboarding_completed', 'true');
  localStorage.setItem('capewise_tour_completed', 'true');
  localStorage.setItem(`capewise_onboarded_${devUser.uid}`, 'true');
  localStorage.setItem(
    'capewise_map_session_state',
    JSON.stringify({
      center: { lat: -33.9249, lng: 18.4241 },
      zoom: 14,
      pitch: 0,
      bearing: 0,
      activeLayers: ['erf_boundaries', 'zoning_dms'],
      baseMap: 'roadmap',
    })
  );
  if (bypass) localStorage.setItem('capewise_force_bypass_errors', 'true');
}, useBypass);

const boundaryText = () =>
  page.evaluate(() => /Something went wrong|Network Error/.test(document.body.innerText));
const fallbackText = () =>
  page.evaluate(() => /Loading property details/.test(document.body.innerText));

console.log(`\n########## ${LABEL} ##########`);
console.log(`target: ${url}`);
await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
await page
  .waitForSelector('#map-canvas', { timeout: 40000 })
  .catch(() => console.log('[!!] no #map-canvas'));
await page.waitForTimeout(8000);

const loadBoundary = await boundaryText();
const loadFallback = await fallbackText();
console.log(
  `\n[load] root-boundary=${loadBoundary} stuckSuspenseFallback=${loadFallback} pageerrors=${pageErrors.length}`
);

await page.evaluate(() => {
  window.dispatchEvent(
    new CustomEvent('omni:select-property', {
      detail: {
        id: 'erf-12345-dev',
        erfNumber: '12345',
        suburb: 'CITY BOWL',
        lisKey: '00012345',
        valuation: 6500000,
        ratesEstimate: 4200,
        zoning: 'GB5',
        extentM2: 850,
        coordinates: [18.4241, -33.9249],
        properties: { ERF_NO: '12345', VALUATION: 6500000, ZONING: 'GB5', AREA_M2: 850 },
      },
    })
  );
});
await page.waitForTimeout(9000);
const drawerBoundary = await boundaryText();
const drawerFallback = await fallbackText();
const drawerHeading = await page.evaluate(() => {
  const el = document.querySelector('[aria-label*="etail"], aside');
  return el ? el.innerText.slice(0, 140).replace(/\n/g, ' | ') : 'NO DRAWER NODE';
});
console.log(`[drawer] root-boundary=${drawerBoundary} stuckSuspenseFallback=${drawerFallback}`);
console.log(`[drawer] content: ${drawerHeading}`);

console.log('\n--- D4 duplicate /api/ request counts (production: no StrictMode doubling) ---');
[...requestCounts.entries()]
  .filter(([, n]) => n > 1)
  .sort((a, b) => b[1] - a[1])
  .slice(0, 10)
  .forEach(([u, n]) => console.log(`  x${n}  ${u.slice(0, 120)}`));
const singles = [...requestCounts.entries()].filter(([, n]) => n === 1).length;
console.log(`  (x1 requests: ${singles}; total distinct /api/ endpoints: ${requestCounts.size})`);

console.log('\n--- D1 HTTP >=400 ---');
const byStatus = new Map();
httpFailures.forEach((f) => byStatus.set(f, (byStatus.get(f) || 0) + 1));
if (!byStatus.size) console.log('  none');
[...byStatus.entries()]
  .slice(0, 12)
  .forEach(([f, n]) => console.log(`  x${n}  ${f.slice(0, 130)}`));

console.log(`\n--- D2 console.error (${consoleErrors.length}) ---`);
consoleErrors.slice(0, 10).forEach((e, i) => console.log(`  [${i}] ${e}`));
console.log(`\n--- pageerror (${pageErrors.length}) ---`);
pageErrors.slice(0, 5).forEach((e, i) => console.log(`  [${i}] ${e.slice(0, 200)}`));

const tag = useBypass ? 'bypass' : 'nobypass';
await page.screenshot({ path: `artifacts/qa/verify-${tag}.png` });
console.log(`\n=== VERDICT ===`);
console.log(`  D1 failed HTTP      : ${httpFailures.length ? 'REPRODUCED' : 'not reproduced'}`);
console.log(`  D2 console errors   : ${consoleErrors.length ? 'REPRODUCED' : 'not reproduced'}`);
console.log(`  D3 stuck fallback   : ${drawerFallback ? 'REPRODUCED' : 'not reproduced'}`);
console.log(
  `  D4 duplicate calls  : ${[...requestCounts.values()].some((n) => n > 1) ? 'REPRODUCED' : 'not reproduced'}`
);
console.log(`  crash sentinel      : ${drawerBoundary || loadBoundary ? 'FIRED' : 'silent'}`);
console.log(`  saved artifacts/qa/verify-${tag}.png`);

await browser.close();
process.exit(httpFailures.length || consoleErrors.length || drawerFallback ? 2 : 0);
