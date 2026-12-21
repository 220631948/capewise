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

  await page.goto('http://localhost:3000/app/map', { waitUntil: 'networkidle' });

  const htmlSummary = await page.evaluate(() => {
    return {
      url: window.location.href,
      h1: Array.from(document.querySelectorAll('h1, h2, h3')).map((h) => h.textContent),
      canvasCount: document.querySelectorAll('canvas').length,
      canvasClasses: Array.from(document.querySelectorAll('canvas')).map((c) => c.className),
      modals: Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]')).map(
        (d) => d.textContent?.slice(0, 100)
      ),
    };
  });

  console.log('DOM summary:', JSON.stringify(htmlSummary, null, 2));
  await browser.close();
}

run();
