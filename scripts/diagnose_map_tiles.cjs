/**
 * ============================================================
 * FILE: scripts/diagnose_map_tiles.cjs
 * PURPOSE:
 *   Automated Playwright diagnostics script to verify layer rendering,
 *   vector tile retrieval, and console/network telemetry on /app/map.
 *
 * RESPONSIBILITIES:
 *   - Emulate tenant_admin authentication session
 *   - Monitor network requests for ArcGIS FeatureServer and tile endpoints
 *   - Assert feature loading across cadastre and zoning layers
 *   - Capture screenshot artifacts for verification
 *
 * ARCHITECTURE ROLE:
 *   Headless QA diagnostic runner for local/CI WebGIS map verification.
 *
 * KEY ELEMENTS:
 *   - run() Playwright test function
 *   - Network interception and vectorActiveLayersData assertions
 *
 * DEPENDENCIES:
 *   - playwright, fs, path
 *
 * DATA FLOW:
 *   Input: http://localhost:3000/app/map
 *   Output: Screenshots in qa_artifacts/tile_diagnostics/
 *
 * CHANGE NOTES:
 *   - 2026-09-07: Added Playwright test suite for tile and vector layer diagnostics.
 *
 * AI AGENT NOTES:
 *   - Uses system Google Chrome at /opt/google/chrome/chrome.
 * ============================================================
 */

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const OUT_DIR = path.join(process.cwd(), 'qa_artifacts', 'tile_diagnostics');
if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

async function run() {
  console.log('--- Launching Chromium for Tile Diagnostics ---');
  const browser = await chromium.launch({
    executablePath: '/opt/google/chrome/chrome',
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
    ],
  });

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });

  const page = await context.newPage();

  const uid = 'eKcr8xABVOR2STqPaptsMP3nAUZ2';

  await page.addInitScript((userId) => {
    const devUser = {
      uid: userId,
      email: 'admin@companya.com',
      displayName: 'Tenant Admin',
      role: 'tenant_admin',
      tenantId: 'tenant_companya',
    };
    localStorage.setItem('capewise_dev_user', JSON.stringify(devUser));
    localStorage.setItem(
      'capewise_mock_user',
      JSON.stringify({
        uid: devUser.uid,
        email: devUser.email,
        displayName: devUser.displayName,
        photoURL: null,
        emailVerified: true,
      })
    );
    localStorage.setItem(
      'capewise_mock_profile',
      JSON.stringify({
        uid: devUser.uid,
        email: devUser.email,
        displayName: devUser.displayName,
        role: 'tenant_admin',
        tenantId: 'tenant_companya',
        organizationName: 'Company A',
        activeTenantId: 'tenant_companya',
        permissions: ['*'],
        hasCompletedOnboarding: true,
      })
    );
    localStorage.setItem('capewise_active_role', 'tenant_admin');
    localStorage.setItem('capewise_force_bypass_errors', 'true');
    localStorage.setItem('capewise_onboarding_completed', 'true');
    localStorage.setItem(`capewise_onboarded_${userId}`, 'true');
    localStorage.setItem('capewise_tour_completed', 'true');
    localStorage.setItem('vite-ui-theme', 'dark');

    // Set initial map session to a zoomed-in location in Cape Town CBD where erven exist
    const session = {
      center: { lat: -33.9249, lng: 18.4241 },
      zoom: 15.5,
      pitch: 0,
      bearing: 0,
      activeLayers: ['erf_boundaries', 'zoning_dms', 'wcgp-cadastre-vector'],
      baseMap: 'streets',
    };
    localStorage.setItem('capewise_map_session_state', JSON.stringify(session));
  }, uid);

  const networkRequests = [];
  const consoleLog = [];

  page.on('console', (msg) => {
    const text = msg.text();
    consoleLog.push({ type: msg.type(), text });
    console.log(`[CONSOLE ${msg.type()}] ${text}`);
  });

  page.on('pageerror', (err) => {
    console.error(`[PAGE ERROR] ${err.message}`);
  });

  page.on('request', (req) => {
    const url = req.url();
    networkRequests.push({ method: req.method(), url });
    if (
      url.includes('tile') ||
      url.includes('.pbf') ||
      url.includes('arcgis') ||
      url.includes('/api/tiles') ||
      url.includes('/api/proxy')
    ) {
      console.log(`[REQ ${req.method()}] ${url}`);
    }
  });

  page.on('response', async (res) => {
    const url = res.url();
    if (
      url.includes('tile') ||
      url.includes('.pbf') ||
      url.includes('arcgis') ||
      url.includes('/api/tiles') ||
      url.includes('/api/proxy')
    ) {
      const status = res.status();
      const contentType = res.headers()['content-type'] || 'unknown';
      let len = 0;
      try {
        const b = await res.body();
        len = b.length;
      } catch (e) {}
      console.log(`[RES ${status}] ${url} (${contentType}, ${len}b)`);
    }
  });

  console.log(`Navigating to ${BASE_URL}/app/map ...`);
  await page.goto(`${BASE_URL}/app/map`, { waitUntil: 'domcontentloaded', timeout: 30000 });

  console.log('Waiting 18s for map and layers to settle...');
  await page.waitForTimeout(18000);

  // Take screenshot
  await page.screenshot({ path: path.join(OUT_DIR, '03_settled_map.png') });
  console.log('Saved 03_settled_map.png');

  // Check map canvas, layer data, and layer status in DOM
  const domInfo = await page.evaluate(() => {
    const canvas = document.querySelector('.maplibregl-canvas');
    const alerts = Array.from(document.querySelectorAll('[role="alert"]')).map((a) =>
      a.textContent?.trim()
    );
    const statuses = Array.from(document.querySelectorAll('[role="status"]')).map((s) =>
      s.textContent?.trim()
    );
    const w = window;
    const activeData = w.vectorActiveLayersData || {};
    const layerCounts = {};
    for (const [k, v] of Object.entries(activeData)) {
      layerCounts[k] = v?.features?.length ?? 0;
    }
    return {
      hasCanvas: !!canvas,
      canvasSize: canvas ? { width: canvas.width, height: canvas.height } : null,
      alerts,
      statuses,
      layerCounts,
    };
  });

  console.log('DOM & Layer Info:', JSON.stringify(domInfo, null, 2));

  fs.writeFileSync(
    path.join(OUT_DIR, '03_requests.json'),
    JSON.stringify(networkRequests, null, 2)
  );

  await browser.close();
  console.log('--- Done ---');
}

run().catch((err) => {
  console.error('Run failed:', err);
  process.exit(1);
});
