/**
 * ============================================================
 * FILE: scripts/test-zoom-timing.ts
 * PURPOSE:
 *   Test script to inspect the timeline of MapLibre map initialization,
 *   zoom level progression, and vector layer loading state from T=0 to T=8s.
 *
 * RESPONSIBILITIES:
 *   - Launch headless Chrome and open /app/map with persisted session
 *   - Sample map.getZoom(), map.loaded(), and vector data every second
 *   - Verify if initial zoom is ready when useVectorLayer first mounts
 *
 * ARCHITECTURE ROLE:
 *   QA diagnostic script for isolating initial load zoom-gating race condition.
 *
 * KEY ELEMENTS:
 *   - run (async function)
 *
 * DEPENDENCIES:
 *   - playwright
 *
 * DATA FLOW:
 *   Input: http://localhost:3000/app/map
 *   Output: Console log of zoom and layer count over 8 seconds
 *
 * CHANGE NOTES:
 *   - Created to verify zoom-gating race condition hypothesis
 *
 * AI AGENT NOTES:
 *   - Follows AGENTS.md §10 header requirements
 * ============================================================
 */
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
    if (text.includes('vector-layer') || text.includes('loadData') || text.includes('zoomGated')) {
      console.log(`[PAGE LOG] ${text}`);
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
    localStorage.removeItem('capewise_map_session');
    localStorage.setItem(
      'capewise_map_session_state',
      JSON.stringify({
        center: { lat: -33.9249, lng: 18.4241 },
        zoom: 14.5,
        pitch: 0,
        bearing: 0,
        activeLayers: ['erf_boundaries', 'zoning_dms'],
        baseMap: 'hybrid',
      })
    );
  });

  await page.goto('http://localhost:3000/app/map', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.maplibregl-canvas', { timeout: 20000 });

  for (let sec = 0; sec <= 8; sec++) {
    const info = await page.evaluate(() => {
      const w = window as any;
      let zoom: number | null = null;
      let isLoaded: boolean | null = null;
      let isStyleLoaded: boolean | null = null;
      let center: any = null;

      const m = w.maplibreMap;
      if (m) {
        zoom = m.getZoom();
        isLoaded = m.loaded();
        isStyleLoaded = m.isStyleLoaded();
        center = m.getCenter();
      }

      const erfCollection = w.vectorActiveLayersData?.['erf_boundaries'];
      const zoningCollection = w.vectorActiveLayersData?.['zoning_dms'];

      return {
        zoom,
        isLoaded,
        isStyleLoaded,
        center,
        erfFeatures: erfCollection?.features?.length ?? null,
        zoningFeatures: zoningCollection?.features?.length ?? null,
      };
    });

    console.log(`[T=${sec}s]`, JSON.stringify(info));
    await page.waitForTimeout(1000);
  }

  await browser.close();
}

run().catch(console.error);
