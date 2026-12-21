/**
 * ============================================================
 * FILE: scripts/qa/take-map-screenshot.cjs
 * PURPOSE:
 *   Autonomous visual regression test runner and screenshot capture
 *   utility for the CapeWise GIS workspace (/app/map). Bypasses
 *   headless Linux Chromium CDPScreenshotNewSurface freeze, handles
 *   onboarding tour dismissal, viewport resizing, drawer/panel state
 *   toggles, and saves screenshots to .ai-memory/.
 * ============================================================
 */
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const sampleErf = {
  id: 'ERF-12345',
  erfNumber: '12345',
  suburb: 'Retreat',
  allotmentArea: 'Retreat',
  municipality: 'City of Cape Town',
  areaSqm: 540,
  zoning: 'SR1',
  lastValuation: 2450000,
  center: [18.4735, -34.0583],
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [18.473, -34.058],
        [18.474, -34.058],
        [18.474, -34.059],
        [18.473, -34.059],
        [18.473, -34.058],
      ],
    ],
  },
  properties: {
    ERF_NO: '12345',
    SUBURB: 'Retreat',
    ZONING: 'Single Residential 1',
    'SHAPE.STArea()': 540,
  },
};

async function run() {
  const args = process.argv.slice(2);
  const state = args[0] || 'default';
  const width = parseInt(args[1] || '1280', 10);
  const height = parseInt(args[2] || '800', 10);
  const outName = args[3] || `baseline_${state}.png`;

  const memoryDir =
    '/home/mr/Desktop/firebase-project/.ai-memory/antigravity__map-ui-remediation__2026-10-03_17-16-14';
  if (!fs.existsSync(memoryDir)) {
    fs.mkdirSync(memoryDir, { recursive: true });
  }
  const outPath = path.join(memoryDir, outName);

  const browser = await chromium.launch({
    executablePath: '/opt/google/chrome/chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-features=CDPScreenshotNewSurface'],
  });

  const context = await browser.newContext({
    viewport: { width, height },
  });

  const page = await context.newPage();

  await page.addInitScript(() => {
    localStorage.setItem('capewise_tour_completed', 'true');
    localStorage.setItem('capewise_onboarding_completed', 'true');
    localStorage.setItem('hasSeenGuidedTour', 'true');
    localStorage.setItem('capewise_tour_dismissed', 'true');
  });

  await page.goto('http://localhost:3000/app/map', {
    waitUntil: 'domcontentloaded',
    timeout: 30000,
  });

  await page.evaluate(() => {
    localStorage.setItem('capewise_tour_completed', 'true');
    localStorage.setItem('capewise_onboarding_completed', 'true');
  });

  await page.waitForSelector('[data-panel-id="map-viewport"]', { timeout: 30000 });

  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    for (const b of btns) {
      const label = b.getAttribute('aria-label') || '';
      const text = b.textContent || '';
      if (
        label.includes('Close onboarding') ||
        label.includes('Close tour') ||
        text.includes('Skip Tour')
      ) {
        b.click();
      }
    }
  });

  await page.waitForTimeout(500);

  if (state === 'default') {
    await page.evaluate(() => {
      const collapseBtn = document.querySelector('button[title="Collapse Panel"]');
      if (collapseBtn) collapseBtn.click();
    });
  } else if (state === 'left_panel') {
    await page.evaluate(() => {
      const expandBtn = document.querySelector(
        'button[title="Expand Panel"], button[data-overlay-id="expand-discovery-rail"]'
      );
      if (expandBtn) expandBtn.click();
    });
  } else if (state === 'right_drawer') {
    await page.evaluate((erf) => {
      window.dispatchEvent(new CustomEvent('omni:select-property', { detail: erf }));
    }, sampleErf);
  } else if (state === 'buffer_drawer') {
    await page.evaluate((erf) => {
      window.dispatchEvent(new CustomEvent('omni:select-property', { detail: erf }));
    }, sampleErf);
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      const bufferBtn = btns.find((b) => b.textContent && b.textContent.includes('Buffer'));
      if (bufferBtn) bufferBtn.click();
    });
  } else if (state === 'legend') {
    await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      const legendBtn = btns.find((b) => b.textContent && b.textContent.includes('MAP LEGEND'));
      if (legendBtn) legendBtn.click();
    });
  } else if (state === '3d_drawer') {
    await page.evaluate((erf) => {
      window.dispatchEvent(new CustomEvent('omni:select-property', { detail: erf }));
    }, sampleErf);
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      const btn3d = btns.find(
        (b) => b.textContent && (b.textContent.trim() === '2D' || b.textContent.trim() === '3D')
      );
      if (btn3d) btn3d.click();
    });
  }

  await page.waitForTimeout(2500);
  await page.screenshot({ path: outPath, fullPage: false });
  console.log(`[CAPTURE_OK] Saved ${outPath} (${width}x${height}) for state: ${state}`);
  await browser.close();
}

run().catch((err) => {
  console.error('[CAPTURE_ERROR]', err);
  process.exit(1);
});
