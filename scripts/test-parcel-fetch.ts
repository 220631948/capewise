import { chromium } from 'playwright';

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
      text.includes('Failed to load layer') ||
      text.includes('vector-layer') ||
      text.includes('ArcGIS') ||
      msg.type() === 'error'
    ) {
      console.log(`[BROWSER ${msg.type()}]:`, text.slice(0, 140));
    }
  });

  page.on('requestfailed', (req) => {
    console.log(`[REQ FAILED]: ${req.url()} (${req.failure()?.errorText})`);
  });

  page.on('response', (res) => {
    if (res.url().includes('proxy') || res.url().includes('arcgis')) {
      console.log(`[API RESPONSE]: ${res.status()} ${res.url().slice(0, 100)}`);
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
      JSON.stringify({ uid: devUser.uid, email: devUser.email, displayName: devUser.displayName })
    );
    localStorage.setItem(
      'capewise_mock_profile',
      JSON.stringify({
        uid: devUser.uid,
        email: devUser.email,
        role: 'tenant_admin',
        defaultZoom: 14,
      })
    );
    localStorage.setItem('capewise_onboarding_completed', 'true');
    localStorage.setItem('capewise_tour_completed', 'true');
    localStorage.setItem(
      'capewise_map_session_state',
      JSON.stringify({
        center: { lat: -33.9249, lng: 18.4241 },
        zoom: 14.5,
        activeLayers: ['erf_boundaries', 'zoning_dms'],
      })
    );
  });

  console.log('Navigating...');
  await page.goto('http://localhost:3000/app/map', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(10000);

  const counts = await page.evaluate(() => {
    const w = window as any;
    return {
      zoom: document.querySelector('.maplibregl-map') ? (window as any)._lastZoom : 'no map',
      erfCount: w.vectorActiveLayersData?.['erf_boundaries']?.features?.length || 0,
      zoningCount: w.vectorActiveLayersData?.['zoning_dms']?.features?.length || 0,
      activeLayers: Array.from(document.querySelectorAll('[data-layer-id]')).map((el) =>
        el.getAttribute('data-layer-id')
      ),
    };
  });

  console.log('Results:', JSON.stringify(counts, null, 2));
  await browser.close();
}

run().catch(console.error);
