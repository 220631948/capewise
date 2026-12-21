import { chromium } from 'playwright';

async function check(url) {
  console.log('Checking url:', url);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await ctx.newPage();

  page.on('console', (msg) => console.log(`[PAGE CONSOLE ${msg.type()}]`, msg.text()));
  page.on('pageerror', (err) => console.error('[PAGE ERROR]', err));

  await page.addInitScript(() => {
    const devUser = {
      uid: 'o2U7PpFq2ofuPvVXNtxF9foxZdw1',
      email: 'fdavids0214@gmail.com',
      displayName: 'Super Admin',
      role: 'super_admin',
      tenantId: null,
      isSuperAdmin: true,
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
        role: 'super_admin',
        tenantId: null,
        organizationName: 'CapeWise Platform',
        activeTenantId: null,
        permissions: ['*'],
      })
    );
    localStorage.setItem('capewise_active_role', 'super_admin');
    localStorage.setItem('capewise_force_bypass_errors', 'true');
    localStorage.setItem('capewise_browse_mode', 'general');
    localStorage.setItem('capewise_onboarding_completed', 'true');
    localStorage.setItem(`capewise_onboarded_${devUser.uid}`, 'true');
    localStorage.setItem('capewise_tour_completed', 'true');
    localStorage.setItem('vite-ui-theme', 'light');
  });

  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    console.log('DOM content loaded, waiting for #map-canvas...');
    await page.waitForSelector('#map-canvas', { timeout: 30000 });
    console.log('#map-canvas found! Waiting 3s for tile render...');
    await page.waitForTimeout(3000);
  } catch (e) {
    console.log('Navigation / wait failed:', e.message);
  }

  console.log('Current URL:', page.url());
  const bodyText = await page.evaluate(() => document.body.innerText.slice(0, 300));
  console.log('Body text sample:\n', bodyText);
  const canvas = await page.$('#map-canvas');
  console.log('Has #map-canvas:', !!canvas);
  await page.screenshot({ path: 'artifacts/qa/screenshots/diag-baseline.png' });
  console.log('Saved diag-baseline.png');
  await browser.close();
}

check(process.argv[2] || 'http://localhost:5173/app/map').catch(console.error);
