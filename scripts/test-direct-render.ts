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
    const t = msg.text();
    if (msg.type() === 'error' && !t.includes('Firestore') && !t.includes('favicon')) {
      console.error(`[PAGE ERROR] ${t}`);
    } else if (t.includes('VectorLayer') || t.includes('vector-layer') || t.includes('CoCT')) {
      console.log(`[PAGE LOG] ${t}`);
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

    // Seed session at Cape Town City Bowl, zoom 14.5
    localStorage.setItem(
      'capewise_map_session_state',
      JSON.stringify({
        center: { lat: -33.9249, lng: 18.4241 },
        zoom: 14.5,
        activeLayers: ['erf_boundaries', 'zoning_dms'],
        baseMap: 'hybrid',
      })
    );
  });

  console.log('[PROBE] Navigating to http://localhost:3000/app/map ...');
  await page.goto('http://localhost:3000/app/map', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.maplibregl-canvas', { timeout: 20000 });

  console.log('[PROBE] Map canvas found. Checking map zoom and center...');
  const mapState = await page.evaluate(() => {
    const w = window as any;
    return {
      session: localStorage.getItem('capewise_map_session_state'),
    };
  });
  console.log('[PROBE] Stored session:', mapState.session);

  await page.waitForTimeout(5000);

  await page.screenshot({
    path: path.join(process.cwd(), 'qa_artifacts/screenshots/04_city_bowl_initial.png'),
  });
  console.log('[PROBE] Saved 04_city_bowl_initial.png');

  await browser.close();
}

run().catch(console.error);
