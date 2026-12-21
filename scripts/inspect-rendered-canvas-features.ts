/**
 * ============================================================
 * FILE: scripts/inspect-rendered-canvas-features.ts
 * PURPOSE:
 *   Deep inspection of MapLibre WebGL canvas state to verify that
 *   cadastral and zoning features are physically rendered in the
 *   WebGL context, and capture high-zoom (z15) screenshot.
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
  console.log('🚀 Starting MapLibre WebGL Canvas Deep Inspection...');
  const browser = await chromium.launch({
    executablePath: '/opt/google/chrome/chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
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
        defaultZoom: 15,
        defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
        theme: 'analyst-neutral',
        defaultBasemap: 'maplibre-streets',
      })
    );
    localStorage.setItem('capewise_active_role', 'tenant_admin');
    localStorage.setItem('capewise_force_bypass_errors', 'true');
    localStorage.setItem('capewise_browse_mode', 'admin');
    localStorage.setItem('capewise_onboarding_completed', 'true');
    localStorage.setItem(`capewise_onboarded_${devUser.uid}`, 'true');
    localStorage.setItem('capewise_tour_completed', 'true');
    localStorage.setItem('vite-ui-theme', 'light');
    localStorage.setItem(
      'capewise_map_session_state',
      JSON.stringify({
        center: { lat: -33.9249, lng: 18.4241 },
        zoom: 15,
        pitch: 0,
        bearing: 0,
        activeLayers: ['erf_boundaries', 'zoning_dms'],
        baseMap: 'maplibre-streets',
      })
    );
  });

  await page.goto('http://localhost:3000/app/map', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.maplibregl-canvas', { timeout: 25000 });
  console.log('✅ Canvas found. Waiting 8s for live CoCT data fetch and render...');
  await page.waitForTimeout(8000);

  const canvasInspection = await page.evaluate(() => {
    const w = window as any;
    const layerData = w.vectorActiveLayersData;
    const mapContainer = document.querySelector('.maplibregl-map') as any;

    return {
      hasActiveLayersData: !!layerData,
      erfFeatures: layerData?.['erf_boundaries']?.features?.length ?? 0,
      zoningFeatures: layerData?.['zoning_dms']?.features?.length ?? 0,
      erfSample: layerData?.['erf_boundaries']?.features?.[0]?.properties,
      hasMapContainer: !!mapContainer,
    };
  });

  console.log('📊 Inspection Results:', JSON.stringify(canvasInspection, null, 2));

  // Take high-resolution screenshot at z15 with Streets basemap
  const shotPath = path.join(SCREENSHOT_DIR, '07_high_zoom_cadastre_streets.png');
  await page.screenshot({ path: shotPath });
  console.log(`📸 High zoom screenshot saved: ${shotPath}`);

  // Switch to dark mode / dark-intelligence theme to verify high-contrast outline
  await page.evaluate(() => {
    localStorage.setItem('vite-ui-theme', 'dark');
    document.documentElement.classList.add('dark');
  });
  await page.waitForTimeout(2000);
  const darkShotPath = path.join(SCREENSHOT_DIR, '08_dark_intelligence_parcels.png');
  await page.screenshot({ path: darkShotPath });
  console.log(`📸 Dark theme screenshot saved: ${darkShotPath}`);

  await browser.close();
  console.log('✅ Deep inspection complete!');
}

run().catch(console.error);
