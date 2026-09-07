import { chromium } from 'playwright';

async function run() {
  const browser = await chromium.launch({
    executablePath: '/opt/google/chrome/chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
  });

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  page.on('console', msg => console.log(`[PAGE] ${msg.type()}: ${msg.text()}`));
  page.on('pageerror', err => console.error(`[PAGE ERROR]`, err));

  await page.addInitScript(() => {
    const devUser = {
      uid: 'eKcr8xABVOR2STqPaptsMP3nAUZ2',
      email: 'admin@companya.com',
      displayName: 'Tenant Admin',
      role: 'tenant_admin',
      tenantId: 'tenant_companya',
    };
    localStorage.setItem('capewise_dev_user', JSON.stringify(devUser));
    localStorage.setItem('capewise_mock_user', JSON.stringify({ uid: devUser.uid, email: devUser.email, displayName: devUser.displayName, photoURL: null, emailVerified: true }));
    localStorage.setItem('capewise_mock_profile', JSON.stringify({ uid: devUser.uid, email: devUser.email, displayName: devUser.displayName, role: 'tenant_admin', tenantId: 'tenant_companya', organizationName: 'Company A', activeTenantId: 'tenant_companya', permissions: ['*'] }));
    localStorage.setItem('capewise_active_role', 'tenant_admin');
    localStorage.setItem('capewise_force_bypass_errors', 'true');
    localStorage.setItem('capewise_browse_mode', 'admin');
    localStorage.setItem('capewise_onboarding_completed', 'true');
    localStorage.setItem(`capewise_onboarded_${devUser.uid}`, 'true');
    localStorage.setItem('capewise_tour_completed', 'true');
    localStorage.setItem('vite-ui-theme', 'light');
    localStorage.setItem('capewise_map_session', JSON.stringify({
      center: { lat: -33.951, lng: 18.378 },
      zoom: 14.5,
      activeLayers: ['erf_boundaries', 'zoning_dms'],
      baseMap: 'hybrid'
    }));
  });

  await page.goto('http://localhost:3000/app/map', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.maplibregl-canvas', { timeout: 20000 });

  // Listen for vector-layer-status events in window
  await page.evaluate(() => {
    (window as any).__vectorLayerEvents = [];
    window.addEventListener('vector-layer-status', (e: any) => {
      console.log('EVENT vector-layer-status:', JSON.stringify(e.detail));
      (window as any).__vectorLayerEvents.push(e.detail);
    });
  });

  // Check map zoom and bounds
  const mapState = await page.evaluate(() => {
    const w = window as any;
    // Inspect DOM and any global variables
    return {
      vectorActiveLayersData: w.vectorActiveLayersData ? Object.keys(w.vectorActiveLayersData) : null,
      events: w.__vectorLayerEvents
    };
  });

  console.log('Initial mapState:', mapState);

  // Wait 10 seconds and check again
  await page.waitForTimeout(10000);

  const finalState = await page.evaluate(() => {
    const w = window as any;
    return {
      vectorActiveLayersData: w.vectorActiveLayersData,
      events: w.__vectorLayerEvents
    };
  });

  console.log('Final State:', JSON.stringify(finalState, null, 2));

  await browser.close();
}

run();
