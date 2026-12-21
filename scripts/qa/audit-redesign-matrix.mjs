import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const BASE_URL = process.env.QA_BASE_URL || 'http://localhost:5173';
const OUT_DIR = path.resolve('docs/performance/artifacts/screenshots/redesign');
fs.mkdirSync(OUT_DIR, { recursive: true });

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
  return undefined;
}

const sampleParcel = {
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

const VIEWPORTS = [
  { name: '1-desktop-1920x1080', width: 1920, height: 1080, isMobile: false },
  { name: '2-desktop-1440x900', width: 1440, height: 900, isMobile: false },
  { name: '3-laptop-1280x720', width: 1280, height: 720, isMobile: false },
  { name: '4-tablet-1024x768', width: 1024, height: 768, isMobile: false },
  { name: '5-mobile-390x844', width: 390, height: 844, isMobile: true },
];

async function main() {
  const executablePath = resolveChromeBinary();
  console.log(`Starting Map Redesign Visual QA Audit on ${BASE_URL}...`);
  console.log(`Using Chrome binary: ${executablePath || 'Playwright bundled Chromium'}`);

  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-features=CDPScreenshotNewSurface', '--disable-dev-shm-usage'],
  });

  const auditReport = {
    at: new Date().toISOString(),
    baseUrl: BASE_URL,
    viewportsTested: [],
    featuresVerified: {
      pbi052_wildfire: false,
      pbi053_accessibility: false,
      pbi054_ndvi: false,
      zone_search_strip: false,
      zone_tools: false,
      zone_status: false,
    },
    overflowsDetected: [],
  };

  for (const vp of VIEWPORTS) {
    console.log(`\n--- Auditing Viewport: ${vp.name} (${vp.width}x${vp.height}) ---`);
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 1,
      isMobile: vp.isMobile,
      hasTouch: vp.isMobile,
    });

    const page = await context.newPage();

    await page.addInitScript(() => {
      localStorage.setItem('capewise_tour_completed', 'true');
      localStorage.setItem('capewise_onboarding_completed', 'true');
      localStorage.setItem('hasSeenGuidedTour', 'true');
      localStorage.setItem('capewise_tour_dismissed', 'true');
      localStorage.setItem('vite-ui-theme', 'light');
    });

    await page.goto(`${BASE_URL}/app/map`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000); // Allow MapLibre canvas & zones to mount

    // Dismiss any residual modals or tours
    await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      for (const b of btns) {
        const label = b.getAttribute('aria-label') || '';
        const text = b.textContent || '';
        if (label.includes('Close') || text.includes('Skip') || text.includes('Dismiss')) {
          b.click();
        }
      }
    });

    // 1. Initial State Screenshot
    const initialShot = path.join(OUT_DIR, `${vp.name}-01-map-zones.png`);
    await page.screenshot({ path: initialShot });
    console.log(`  ✓ Saved base zones: ${initialShot}`);

    // Verify Zone Search Strip presence
    const searchZone = await page.$('input[placeholder*="Search"], button:has-text("Search")');
    if (searchZone) auditReport.featuresVerified.zone_search_strip = true;

    // 2. Select Sample Parcel
    await page.evaluate((erf) => {
      window.dispatchEvent(new CustomEvent('omni:select-property', { detail: erf }));
    }, sampleParcel);
    await page.waitForTimeout(1500); // Wait for drawer open transition

    const drawerShot = path.join(OUT_DIR, `${vp.name}-02-drawer-overview.png`);
    await page.screenshot({ path: drawerShot });
    console.log(`  ✓ Saved parcel overview drawer: ${drawerShot}`);

    // 3. Switch to Environment Tab (PBI-052 Wildfire Risk + PBI-054 NDVI)
    const envClicked = await page.evaluate(() => {
      const tab = Array.from(document.querySelectorAll('button[role="tab"], button')).find(
        (b) => b.textContent && b.textContent.toLowerCase().includes('environment')
      );
      if (tab) {
        tab.click();
        return true;
      }
      return false;
    });

    if (envClicked) {
      await page.waitForTimeout(1000);
      const envShot = path.join(OUT_DIR, `${vp.name}-03-tab-environment.png`);
      await page.screenshot({ path: envShot });
      console.log(`  ✓ Saved Environment tab (PBI-052/PBI-054): ${envShot}`);

      // Check card text
      const envContent = await page.content();
      if (envContent.includes('Wildfire') || envContent.includes('Fire Risk')) {
        auditReport.featuresVerified.pbi052_wildfire = true;
      }
      if (envContent.includes('NDVI') || envContent.includes('Vegetation')) {
        auditReport.featuresVerified.pbi054_ndvi = true;
      }
    }

    // 4. Switch to Property Tab (PBI-053 Accessibility Scorecard)
    const propClicked = await page.evaluate(() => {
      const tab = Array.from(document.querySelectorAll('button[role="tab"], button')).find(
        (b) =>
          b.textContent &&
          (b.textContent.toLowerCase().includes('property') ||
            b.textContent.toLowerCase().includes('overview'))
      );
      if (tab) {
        tab.click();
        return true;
      }
      return false;
    });

    if (propClicked) {
      await page.waitForTimeout(1000);
      const propShot = path.join(OUT_DIR, `${vp.name}-04-tab-property.png`);
      await page.screenshot({ path: propShot });
      console.log(`  ✓ Saved Property tab (PBI-053): ${propShot}`);

      const propContent = await page.content();
      if (propContent.includes('Accessibility') || propContent.includes('Transit Score')) {
        auditReport.featuresVerified.pbi053_accessibility = true;
      }
    }

    // 5. Check Horizontal Overflow
    const overflowMetrics = await page.evaluate(() => {
      const hasHorizontalOverflow = document.documentElement.scrollWidth > window.innerWidth;
      const overflowDiff = document.documentElement.scrollWidth - window.innerWidth;
      return {
        hasHorizontalOverflow,
        overflowDiff,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    });

    if (overflowMetrics.hasHorizontalOverflow) {
      console.warn(
        `  ⚠ Horizontal overflow detected on ${vp.name}: ${overflowMetrics.overflowDiff}px`
      );
      auditReport.overflowsDetected.push({ viewport: vp.name, ...overflowMetrics });
    } else {
      console.log(`  ✓ Clean responsive containment (0px overflow)`);
    }

    auditReport.viewportsTested.push({
      viewport: vp.name,
      dimensions: `${vp.width}x${vp.height}`,
      overflow: overflowMetrics.hasHorizontalOverflow
        ? `${overflowMetrics.overflowDiff}px`
        : 'none',
      status: overflowMetrics.hasHorizontalOverflow ? 'FLAGGED' : 'PASS',
    });

    await context.close();
  }

  await browser.close();

  const reportPath = path.resolve(
    'docs/performance/artifacts/diagnostics/map-redesign-visual-audit.json'
  );
  fs.writeFileSync(reportPath, JSON.stringify(auditReport, null, 2));
  console.log(`\nAudit completed successfully. Report written to ${reportPath}`);
}

main().catch((err) => {
  console.error('Audit failed:', err);
  process.exit(1);
});
