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
    if (
      t.includes('vector-layer') ||
      t.includes('erf_boundaries') ||
      t.includes('ArcGIS') ||
      msg.type() === 'error'
    ) {
      console.log(`[PAGE] ${t}`);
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
  });

  console.log('[PROBE] Navigating to /app/map...');
  await page.goto('http://localhost:3000/app/map', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.maplibregl-canvas', { timeout: 20000 });

  // Listen to vector-layer-status
  await page.evaluate(() => {
    (window as any).__statuses = [];
    window.addEventListener('vector-layer-status', (e: any) => {
      console.log('STATUS EVENT:', JSON.stringify(e.detail));
      (window as any).__statuses.push(e.detail);
    });
  });

  console.log('[PROBE] Clicking zoom in button 4 times...');
  // Find zoom in button
  const zoomInBtn = await page.waitForSelector(
    'button[aria-label="Zoom In"], button:has-text("+"), button[title*="Zoom In"]'
  );
  for (let i = 0; i < 4; i++) {
    await zoomInBtn.click();
    await page.waitForTimeout(500);
  }

  console.log('[PROBE] Zoomed in. Waiting 8 seconds for bbox fetch...');
  await page.waitForTimeout(8000);

  const status = await page.evaluate(() => {
    const w = window as any;
    const erf = w.vectorActiveLayersData?.['erf_boundaries'];
    return {
      statuses: w.__statuses,
      erfFeatureCount: erf?.features?.length ?? 0,
      firstErf: erf?.features?.[0]
        ? {
            id: erf.features[0].id,
            geometryType: erf.features[0].geometry?.type,
            properties: erf.features[0].properties,
          }
        : null,
    };
  });

  console.log('[PROBE] Zoom result:', JSON.stringify(status, null, 2));

  await page.screenshot({
    path: path.join(process.cwd(), 'qa_artifacts/screenshots/05_zoomed_in_parcels.png'),
  });
  console.log('[PROBE] Saved 05_zoomed_in_parcels.png');

  await browser.close();
}

run().catch(console.error);
