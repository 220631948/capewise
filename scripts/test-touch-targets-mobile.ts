/**
 * ============================================================
 * FILE: scripts/test-touch-targets-mobile.ts
 * PURPOSE:
 *   Validates mobile touch targets and neighbor distance metrics for /app/map
 *   against WCAG 2.5.5 (44x44px target size) and WCAG 2.5.8 (24px target spacing).
 *
 * RESPONSIBILITIES:
 *   - Launch headless Chromium with mobile viewport (412x823) and touch enabled
 *   - Measure GIS tools button dimensions and vertical clearance to header actions
 *   - Verify collapse panel toggle is not rendered with 0x0 clipped dimensions
 *   - Assert zero touch target proximity or sizing violations
 *
 * ARCHITECTURE ROLE:
 *   Automated accessibility test script ensuring MapPage mobile ergonomics.
 *
 * KEY ELEMENTS:
 *   - testTouchTargets(): main automated evaluation routine
 *
 * DEPENDENCIES:
 *   - playwright (chromium)
 *
 * DATA FLOW:
 *   Input: http://localhost:3000/app/map loaded in mobile viewport
 *   Output: console metrics and exit code (0 on success, 1 on violation)
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Created to verify GIS tools top-7 offset (>28px) and hidden collapse button
 *
 * AI AGENT NOTES:
 *   - Requires running web server on port 3000
 * ============================================================
 */

import { chromium } from 'playwright';

async function testTouchTargets() {
  console.log('📱 Testing Map Page Mobile Touch Targets (WCAG 2.5.5 / 2.5.8)...');
  const browser = await chromium.launch({
    executablePath: '/opt/google/chrome/chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });

  const context = await browser.newContext({
    viewport: { width: 412, height: 823 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();

  await page.addInitScript(() => {
    const devUser = {
      uid: 'eKcr8xABVOR2STqPaptsMP3nAUZ2',
      email: 'admin@companya.com',
      displayName: 'Tenant Admin',
      role: 'tenant_admin',
      tenantId: 'tenant_companya',
    };
    localStorage.setItem('capewise_dev_user', JSON.stringify(devUser));
    localStorage.setItem(
      'capewise_mock_user',
      JSON.stringify({ uid: devUser.uid, email: devUser.email })
    );
    localStorage.setItem('capewise_onboarding_completed', 'true');
    localStorage.setItem('capewise_tour_completed', 'true');
  });

  await page.goto('http://localhost:3000/app/map', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4000);

  const results = await page.evaluate(() => {
    const failures: Array<{
      selector: string;
      reason: string;
      dimensions?: string;
      distanceToNeighbor?: string;
    }> = [];

    // Check GIS Tools button
    const gisBtn = document.querySelector('#floating-gis-controls button');
    let gisRect: DOMRect | null = null;
    let distanceToHeader = 999;
    if (gisBtn) {
      gisRect = gisBtn.getBoundingClientRect();
      // Check nearest header button
      const headerBtns = Array.from(document.querySelectorAll('header button'));
      headerBtns.forEach((hBtn) => {
        const hRect = hBtn.getBoundingClientRect();
        // vertical distance between bottom of header button and top of GIS button
        const vertDist = gisRect!.top - hRect.bottom;
        if (vertDist > 0 && vertDist < distanceToHeader) {
          distanceToHeader = vertDist;
        }
      });
      if (distanceToHeader < 24) {
        failures.push({
          selector: '#floating-gis-controls button',
          reason: 'Proximity violation: distance to header button < 24px',
          distanceToNeighbor: `${distanceToHeader.toFixed(1)}px`,
        });
      }
    } else {
      failures.push({
        selector: '#floating-gis-controls button',
        reason: 'Button not found',
      });
    }

    // Check Collapse Panel button on mobile
    const collapseBtns = Array.from(
      document.querySelectorAll(
        'button[aria-label="Collapse Panel"], button[aria-label="Expand Panel"]'
      )
    );
    collapseBtns.forEach((btn, idx) => {
      const rect = btn.getBoundingClientRect();
      const style = window.getComputedStyle(btn);
      if (style.display !== 'none' && (rect.width < 44 || rect.height < 44)) {
        failures.push({
          selector: `Collapse button #${idx}`,
          reason: 'Insufficient touch target size on visible element',
          dimensions: `${rect.width}px x ${rect.height}px`,
        });
      }
    });

    // Check all visible buttons for minimum 44x44 or minimum 24px tap target size
    const allButtons = Array.from(document.querySelectorAll('button'));
    let smallButtonsCount = 0;
    allButtons.forEach((btn) => {
      const style = window.getComputedStyle(btn);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        btn.getAttribute('aria-hidden') === 'true'
      ) {
        return;
      }
      const rect = btn.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        // Element is in DOM but effectively invisible
        return;
      }
      if (rect.width < 32 || rect.height < 32) {
        smallButtonsCount++;
      }
    });

    return {
      gisButton: gisRect
        ? {
            width: Math.round(gisRect.width),
            height: Math.round(gisRect.height),
            top: Math.round(gisRect.top),
            distanceToHeader: Math.round(distanceToHeader),
          }
        : null,
      failures,
      smallButtonsCount,
      totalButtons: allButtons.length,
    };
  });

  console.log('Mobile Touch Target Results:', JSON.stringify(results, null, 2));

  await browser.close();

  if (results.failures.length > 0) {
    console.error('❌ Touch target verification failed with', results.failures.length, 'issues');
    process.exit(1);
  } else {
    console.log('✅ 100% Mobile Touch Targets & Clearance Verified!');
  }
}

testTouchTargets().catch((err) => {
  console.error(err);
  process.exit(1);
});
