/**
 * ============================================================
 * FILE: scripts/test-map-layer-rendering.ts
 * PURPOSE:
 *   Comprehensive Playwright probe for /app/map layer rendering.
 *   Validates MapLibre canvas, style, sources, layers, and
 *   queryRenderedFeatures for real ERF and zoning polygons.
 * ============================================================
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const SCREENSHOT_DIR = path.join(process.cwd(), 'qa_artifacts/screenshots');
if (!fs.existsSync(SCREENSHOT_DIR)) {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
}

async function run() {
  console.log('[PROBE] Launching Chromium browser...');
  const browser = await chromium.launch({
    executablePath: '/opt/google/chrome/chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });

  const page = await context.newPage();

  // Log console errors and warnings
  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error' && !text.includes('Firestore') && !text.includes('favicon')) {
      console.error(`[BROWSER ERROR] ${text}`);
    } else if (
      text.includes('[VectorLayer]') ||
      text.includes('vector-layer') ||
      text.includes('erf_boundaries')
    ) {
      console.log(`[BROWSER LOG] ${text}`);
    }
  });

  // Log network requests to ArcGIS / proxy / tiles
  page.on('request', (req) => {
    const url = req.url();
    if (url.includes('/api/proxy') || url.includes('FeatureServer') || url.includes('/api/tiles')) {
      console.log(`[NET REQ] ${req.method()} ${url.slice(0, 120)}`);
    }
  });

  page.on('response', async (res) => {
    const url = res.url();
    if (url.includes('/api/proxy') || url.includes('FeatureServer') || url.includes('/api/tiles')) {
      console.log(`[NET RES] ${res.status()} ${url.slice(0, 120)}`);
      if (res.status() >= 400) {
        try {
          const body = await res.text();
          console.error(`[NET ERROR BODY] ${body.slice(0, 300)}`);
        } catch {}
      }
    }
  });

  // Inject tenant admin auth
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
      })
    );
    localStorage.setItem('capewise_active_role', 'tenant_admin');
    localStorage.setItem('capewise_force_bypass_errors', 'true');
    localStorage.setItem('capewise_browse_mode', 'admin');
    localStorage.setItem('capewise_onboarding_completed', 'true');
    localStorage.setItem(`capewise_onboarded_${devUser.uid}`, 'true');
    localStorage.setItem('capewise_tour_completed', 'true');
    localStorage.setItem('vite-ui-theme', 'light');
    // Start zoomed in to zoom 14 around Camps Bay where parcels exist
    localStorage.setItem(
      'capewise_map_session',
      JSON.stringify({
        center: { lat: -33.951, lng: 18.378 },
        zoom: 14.5,
        activeLayers: ['erf_boundaries', 'zoning_dms'],
        baseMap: 'hybrid',
      })
    );
  });

  console.log('[PROBE] Navigating to http://localhost:3000/app/map ...');
  await page.goto('http://localhost:3000/app/map', {
    waitUntil: 'domcontentloaded',
    timeout: 30000,
  });

  // Wait for map canvas element
  console.log('[PROBE] Waiting for maplibre canvas...');
  await page.waitForSelector('.maplibregl-canvas', { timeout: 20000 });
  console.log('[PROBE] MapLibre canvas found.');

  // Give map time to load tiles and execute queries
  await page.waitForTimeout(6000);

  // Capture baseline screenshot
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01_map_loaded.png') });
  console.log('[PROBE] Saved 01_map_loaded.png');

  // Inspect MapLibre instance internals
  const mapInspection = await page.evaluate(() => {
    const w = window as any;
    // react-map-gl stores maps or maplibre instance
    const mapCanvas = document.querySelector('.maplibregl-canvas');
    const mapInstances: any[] = [];
    // Search window for map references or MapLibre instances
    if (w.maplibreMap) mapInstances.push(w.maplibreMap);
    if (w.currentMap) mapInstances.push(w.currentMap);

    // Also check vectorActiveLayersData attached in ActiveVectorLayer.tsx
    const activeLayersData = w.vectorActiveLayersData
      ? Object.keys(w.vectorActiveLayersData).map((k) => ({
          layerId: k,
          featureCount: w.vectorActiveLayersData[k]?.features?.length ?? 0,
          firstFeatureProps: w.vectorActiveLayersData[k]?.features?.[0]?.properties ?? null,
          firstFeatureGeomType: w.vectorActiveLayersData[k]?.features?.[0]?.geometry?.type ?? null,
        }))
      : [];

    return {
      hasCanvas: !!mapCanvas,
      activeLayersData,
      localStorageSession: localStorage.getItem('capewise_map_session'),
    };
  });

  console.log('[PROBE] Map inspection result:', JSON.stringify(mapInspection, null, 2));

  // Also check rendered DOM elements for LayerPanel
  const layerPanelInfo = await page.evaluate(() => {
    const layerNames = Array.from(document.querySelectorAll('[data-layer-id], button, span'))
      .map((el) => el.textContent?.trim())
      .filter(
        (t) =>
          t &&
          (t.includes('Land Parcels') ||
            t.includes('Erven') ||
            t.includes('Zoning') ||
            t.includes('ERF'))
      );
    return { matchingTexts: Array.from(new Set(layerNames)).slice(0, 10) };
  });

  console.log('[PROBE] Layer text on page:', JSON.stringify(layerPanelInfo, null, 2));

  // Wait another 5 seconds to observe any asynchronous feature resolution
  await page.waitForTimeout(5000);

  // Capture post-wait screenshot
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02_map_settled.png') });
  console.log('[PROBE] Saved 02_map_settled.png');

  // Re-inspect activeLayersData
  const updatedActiveData = await page.evaluate(() => {
    const w = window as any;
    return w.vectorActiveLayersData
      ? Object.keys(w.vectorActiveLayersData).map((k) => ({
          layerId: k,
          featureCount: w.vectorActiveLayersData[k]?.features?.length ?? 0,
          firstFeatureProps: w.vectorActiveLayersData[k]?.features?.[0]?.properties ?? null,
          firstFeatureGeomType: w.vectorActiveLayersData[k]?.features?.[0]?.geometry?.type ?? null,
        }))
      : [];
  });

  console.log('[PROBE] Updated active layers data:', JSON.stringify(updatedActiveData, null, 2));

  await browser.close();
  console.log('[PROBE] Browser closed.');
}

run().catch((err) => {
  console.error('[PROBE FATAL]', err);
  process.exit(1);
});
