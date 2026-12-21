/**
 * ============================================================
 * FILE: scripts/qa/retest-appeals-fix.mjs
 * PURPOSE:
 *   Targeted real-browser verification of DEFECT-M2-001 remediation:
 *   Validates that /app/appeals renders the MPRA Section 49 Valuation Appeals
 *   console for authenticated users, properly redirects unauthenticated guests
 *   to /sign-in, and that the LeftDiscoveryRail quick-jump link navigates directly.
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const BASE_URL = process.env.QA_BASE_URL || 'http://localhost:3002';
const SCREENSHOTS_DIR = path.resolve('docs/qa/browser-audits/RUN-2026-10-27/screenshots');
fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

function resolveChromeBinary() {
  const candidates = [
    '/opt/google/chrome/chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  return null;
}

const CHROME_BINARY = resolveChromeBinary();

async function main() {
  console.log(`[RETEST] Launching Chrome binary: ${CHROME_BINARY}`);
  const browser = await chromium.launch({
    executablePath: CHROME_BINARY,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  });

  try {
    // 1. Guest Check: Unauthenticated access to /app/appeals must redirect to /sign-in
    console.log('[TEST 1] Verifying guest access to /app/appeals...');
    const guestContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const guestPage = await guestContext.newPage();
    await guestPage.goto(`${BASE_URL}/app/appeals`, {
      waitUntil: 'domcontentloaded',
      timeout: 20000,
    });
    await guestPage.waitForTimeout(2000); // Allow TenantAuthGuard to redirect
    const guestLandedPath = new URL(guestPage.url()).pathname;
    console.log(`[TEST 1] Guest landed on: ${guestLandedPath}`);
    if (guestLandedPath === '/sign-in') {
      console.log(
        '✔ [TEST 1 PASS] Guest was properly denied and redirected to /sign-in (EXPECTED_DENIAL)'
      );
    } else {
      throw new Error(`Expected guest to land on /sign-in, but landed on ${guestLandedPath}`);
    }
    await guestContext.close();

    // 2. Authenticated Standard User Check: Lands on /app/appeals and renders console
    console.log('[TEST 2] Verifying standard_user access to /app/appeals...');
    const userContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const userPage = await userContext.newPage();

    // Sign in
    await userPage.goto(`${BASE_URL}/sign-in`, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await userPage.waitForSelector('#email', { timeout: 10000 });
    await userPage.fill('#email', process.env.DEV_TEST_USER_EMAIL || 'dev-user@example.local');
    await userPage.fill('#password', process.env.DEV_TEST_USER_PASSWORD || 'CHANGE_ME_USER');
    await userPage.click('button[type="submit"]');
    await userPage.waitForURL((url) => new URL(url.href).pathname.startsWith('/app/'), {
      timeout: 20000,
    });
    await userPage.waitForTimeout(2000);

    // Navigate to /app/appeals
    console.log('[TEST 2] Navigating to /app/appeals as authenticated user...');
    await userPage.goto(`${BASE_URL}/app/appeals`, {
      waitUntil: 'domcontentloaded',
      timeout: 20000,
    });
    await userPage.waitForTimeout(2000);

    const userLandedPath = new URL(userPage.url()).pathname;
    console.log(`[TEST 2] User landed on: ${userLandedPath}`);
    if (userLandedPath !== '/app/appeals') {
      throw new Error(`Expected user to land on /app/appeals, but landed on ${userLandedPath}`);
    }

    // Verify key elements on ValuationAppealsPage
    const heading = await userPage.textContent('h1');
    console.log(`[TEST 2] Found H1: "${heading}"`);
    if (!heading || !heading.includes('Valuation Appeals')) {
      throw new Error('Valuation Appeals heading not found on page');
    }

    // Capture desktop screenshot
    const desktopShot = path.join(SCREENSHOTS_DIR, 'retest-appeals-1440x900.png');
    await userPage.screenshot({ path: desktopShot, fullPage: true });
    console.log(`✔ [TEST 2 PASS] Saved screenshot to ${desktopShot}`);

    // Test mobile reflow (375x812)
    await userPage.setViewportSize({ width: 375, height: 812 });
    await userPage.waitForTimeout(1000);
    const hasOverflow = await userPage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    console.log(`[TEST 2 MOBILE] Horizontal overflow: ${hasOverflow}`);
    if (hasOverflow) {
      throw new Error('Horizontal layout overflow detected on mobile viewport (375x812)');
    }
    const mobileShot = path.join(SCREENSHOTS_DIR, 'retest-appeals-375x812.png');
    await userPage.screenshot({ path: mobileShot, fullPage: true });
    console.log(`✔ [TEST 2 MOBILE PASS] Saved mobile screenshot to ${mobileShot}`);

    // 3. Rail Quick Jump Check: From /app/map, click link in LeftDiscoveryRail
    console.log('[TEST 3] Verifying quick-jump link on /app/map...');
    await userPage.setViewportSize({ width: 1440, height: 900 });
    await userPage.goto(`${BASE_URL}/app/map`, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await userPage.waitForTimeout(3000); // Allow map to settle

    const appealsLink = userPage
      .locator(
        'a[aria-label="MPRA Section 49 Valuation Appeals"], a[title="MPRA Section 49 Valuation Appeals"]'
      )
      .first();
    const isVisible = await appealsLink.isVisible();
    console.log(`[TEST 3] Appeals link visible in LeftDiscoveryRail: ${isVisible}`);
    if (!isVisible) {
      throw new Error('Appeals link not visible in LeftDiscoveryRail');
    }

    await appealsLink.click();
    await userPage.waitForURL((url) => new URL(url.href).pathname === '/app/appeals', {
      timeout: 10000,
    });
    console.log(
      `✔ [TEST 3 PASS] Clicking LeftDiscoveryRail quick-jump link navigated directly to ${userPage.url()}!`
    );

    await userContext.close();
    console.log('\n=============================================');
    console.log('🎉 ALL DEFECT-M2-001 RETESTS PASSED CLEANLY! 🎉');
    console.log('=============================================\n');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('❌ RETEST FAILED:', err);
  process.exit(1);
});
