import { chromium } from 'playwright';
import path from 'path';

async function run() {
  const browser = await chromium.launch({
    executablePath: '/opt/google/chrome/chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  page.on('console', (msg) => {
    const text = msg.text();
    if (
      text.includes('vector-layer') ||
      text.includes('erf_boundaries') ||
      text.includes('zoning_dms') ||
      msg.type() === 'error'
    ) {
      console.log(`[BROWSER ${msg.type().toUpperCase()}] ${text}`);
    }
  });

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

    // Correct storage key: capewise_map_session_state
    localStorage.setItem(
      'capewise_map_session_state',
      JSON.stringify({
        center: { lat: -33.951, lng: 18.378 }, // Camps Bay
        zoom: 15,
        activeLayers: ['erf_boundaries', 'zoning_dms'],
        baseMap: 'hybrid',
      })
    );
  });

  console.log('[PROBE] Navigating to http://localhost:3000/app/map ...');
  await page.goto('http://localhost:3000/app/map', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.maplibregl-canvas', { timeout: 20000 });

  console.log('[PROBE] Waiting 10 seconds for vector layers...');
  await page.waitForTimeout(10000);

  const state = await page.evaluate(() => {
    const w = window as any;
    const erfData = w.vectorActiveLayersData?.['erf_boundaries'];
    const zoningData = w.vectorActiveLayersData?.['zoning_dms'];
    return {
      erfCount: erfData?.features?.length ?? 0,
      zoningCount: zoningData?.features?.length ?? 0,
      sampleErfProps: erfData?.features?.[0]?.properties ?? null,
      sampleZoningProps: zoningData?.features?.[0]?.properties ?? null,
    };
  });

  console.log('[PROBE] Layer State at Zoom 15:', JSON.stringify(state, null, 2));

  await page.screenshot({
    path: path.join(process.cwd(), 'qa_artifacts/screenshots/03_zoom15_cadastre.png'),
  });
  console.log('[PROBE] Saved 03_zoom15_cadastre.png');

  await browser.close();
}

run();
