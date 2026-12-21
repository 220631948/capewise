/**
 * ============================================================
 * FILE: scripts/qa/crash-probe.mjs
 * PURPOSE:   Reproduce the MapPage root-boundary crash under the
 *            exact auth seed used by the Playwright composition spec
 *            (no tenant-guard bypass) and print the captured stack.
 * RESPONSIBILITIES:   - Seed localStorage identically to injectAuth()
 *                     - Report whether the root error boundary rendered
 *                     - Dump pageerror stacks, console errors, failed requests
 * ARCHITECTURE ROLE:  QA diagnostic harness; consumed by humans and by
 *                     scripts/qa runs, never by application code.
 * KEY ELEMENTS:       - main()
 * DEPENDENCIES:       - playwright
 * DATA FLOW:  Input: argv[2]=url, argv[3]=mode(seed name)  Output: stdout report + PNG
 * CHANGE NOTES:  - Uses the spec seed by default because diag-page.mjs sets
 *                  capewise_force_bypass_errors, which skips TenantAuthGuard
 *                  and therefore cannot reproduce guard-path failures.
 *                - Detects the crash via main.tsx boundary copy, not via
 *                  scroll/visibility heuristics that pass on a dead page.
 * AI AGENT NOTES:  - Do not add the bypass flag to make this pass; that hides
 *                  the defect instead of locating it.
 *                - Exit code is 1 when the boundary text is present.
 * ============================================================
 */
import { chromium } from 'playwright';

const url = process.argv[2] || 'http://127.0.0.1:3000/app/map';
const useBypass = process.argv[3] === 'bypass';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();

const pageErrors = [];
const consoleErrors = [];
const failedRequests = [];
const apiResponses = [];

page.on('pageerror', (e) =>
  pageErrors.push(`${e.message}\n${(e.stack || '').split('\n').slice(1, 6).join('\n')}`)
);
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text());
});
page.on('requestfailed', (r) =>
  failedRequests.push(`${r.failure()?.errorText} ${r.url().slice(0, 110)}`)
);
page.on('response', (r) => {
  if (r.status() >= 400) apiResponses.push(`${r.status()} ${r.url().slice(0, 110)}`);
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
  localStorage.setItem('capewise_onboarded_default', 'true');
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

console.log(`\n=== MODE: ${useBypass ? 'WITH tenant-guard bypass' : 'NO bypass (spec seed)'} ===`);
console.log(`=== TARGET: ${url} ===\n`);

await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
try {
  await page.waitForSelector('#map-canvas', { timeout: 30000 });
  console.log('[ok] #map-canvas mounted');
} catch {
  console.log('[!!] #map-canvas never mounted');
}
await page.waitForTimeout(6000);

const crashed = await page.evaluate(() =>
  /Something went wrong|Network Error/.test(document.body.innerText)
);
console.log(`[root-boundary rendered?] ${crashed ? 'YES — CRASHED' : 'no'}`);

if (!crashed) {
  const before = pageErrors.length + consoleErrors.length;
  console.log('\n--- attempting to open RightDetailDrawer via parcel selection ---');
  for (const [x, y] of [
    [720, 450],
    [640, 400],
    [800, 520],
    [560, 470],
    [880, 380],
  ]) {
    await page.mouse.click(x, y);
    await page.waitForTimeout(2500);
    const nowCrashed = await page.evaluate(() =>
      /Something went wrong|Network Error/.test(document.body.innerText)
    );
    const drawer = await page
      .locator('[data-testid="right-detail-drawer"], [role="dialog"][aria-label*="etail"]')
      .count();
    console.log(`  click(${x},${y}) -> boundary=${nowCrashed} drawerNodes=${drawer}`);
    if (nowCrashed || drawer > 0) break;
  }
  void before;
}

await page.screenshot({ path: 'artifacts/qa/crash-probe.png' });

console.log(`\n--- pageerror (${pageErrors.length}) ---`);
pageErrors.slice(0, 6).forEach((e, i) => console.log(`[${i}] ${e}`));
console.log(`\n--- console.error (${consoleErrors.length}) ---`);
consoleErrors.slice(0, 12).forEach((e, i) => console.log(`[${i}] ${e.slice(0, 300)}`));
console.log(`\n--- HTTP >=400 (${apiResponses.length}) ---`);
apiResponses.slice(0, 12).forEach((e) => console.log(`  ${e}`));
console.log(`\n--- requestfailed (${failedRequests.length}) ---`);
failedRequests.slice(0, 8).forEach((e) => console.log(`  ${e}`));

const finalCrash = await page.evaluate(() =>
  /Something went wrong|Network Error/.test(document.body.innerText)
);
const finalText = await page.evaluate(() =>
  document.body.innerText.slice(0, 200).replace(/\n/g, ' | ')
);
console.log(`\n=== FINAL: boundary=${finalCrash} ===\n  ${finalText}`);
console.log(`  saved artifacts/qa/crash-probe.png`);

await browser.close();
process.exit(finalCrash ? 1 : 0);
