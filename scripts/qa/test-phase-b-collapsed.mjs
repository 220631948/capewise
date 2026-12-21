import { chromium } from 'playwright';

async function testCollapsedLeft() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await ctx.newPage();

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

  await page.goto('http://localhost:3000/app/map', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#map-canvas', { timeout: 25000 });
  await page.waitForTimeout(3000);

  // Click collapse panel button
  console.log('Clicking Collapse Panel button...');
  const collapseBtn = page.getByRole('button', { name: /collapse panel/i }).first();
  await collapseBtn.click();
  await page.waitForTimeout(1000);

  const leftBox = await page.$eval('[data-panel-id="left-discovery"]', (el) => {
    const r = el.getBoundingClientRect();
    return { w: r.width, h: r.height };
  });
  console.log('Left panel size after collapse:', leftBox);

  const mapBox = await page.$eval('[data-panel-id="map-viewport"]', (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  console.log('Map viewport size after collapse:', mapBox);

  const expandBtn = await page.$('[data-overlay-id="expand-discovery-rail"]');
  console.log('Has expand discovery rail affordance:', !!expandBtn);

  await page.screenshot({ path: 'artifacts/qa/screenshots/phase-b-left-collapsed.png' });
  console.log('Saved artifacts/qa/screenshots/phase-b-left-collapsed.png');

  // Now click expand button to test expand
  console.log('Clicking Expand Discovery Rail affordance...');
  await page.click('[data-overlay-id="expand-discovery-rail"]');
  await page.waitForTimeout(1000);

  const leftBoxExpanded = await page.$eval('[data-panel-id="left-discovery"]', (el) => {
    const r = el.getBoundingClientRect();
    return { w: r.width, h: r.height };
  });
  console.log('Left panel size after expand:', leftBoxExpanded);

  await page.screenshot({ path: 'artifacts/qa/screenshots/phase-b-left-expanded.png' });
  console.log('Saved artifacts/qa/screenshots/phase-b-left-expanded.png');

  await browser.close();
}

testCollapsedLeft().catch(console.error);
