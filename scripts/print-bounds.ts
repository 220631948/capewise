import { chromium } from 'playwright';

async function run() {
  const browser = await chromium.launch({
    executablePath: '/opt/google/chrome/chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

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
    localStorage.setItem(
      'capewise_map_session_state',
      JSON.stringify({
        center: { lat: -33.951, lng: 18.378 },
        zoom: 15,
        activeLayers: ['erf_boundaries', 'zoning_dms'],
        baseMap: 'hybrid',
      })
    );
  });

  await page.goto('http://localhost:3000/app/map', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);

  const boundsInfo = await page.evaluate(() => {
    const mapEl = document.querySelector('.maplibregl-canvas');
    // We can get bounds from maplibre instance if attached to canvas or window
    const w = window as any;
    return {
      hasMapCanvas: !!mapEl,
      canvasWidth: mapEl?.clientWidth,
      canvasHeight: mapEl?.clientHeight,
      windowKeys: Object.keys(w).filter((k) => k.toLowerCase().includes('map')),
    };
  });

  console.log('Bounds info:', JSON.stringify(boundsInfo, null, 2));
  await browser.close();
}

run();
