/**
 * ============================================================
 * FILE: scripts/diagnose-layer-fetch.ts
 * PURPOSE:
 *   Detailed network & console diagnostic script for /app/map WebGIS layer
 *   data fetching, zoom gating, and GeoJSON ingestion.
 *
 * RESPONSIBILITIES:
 *   - Monitor all network requests to /api/proxy and ArcGIS endpoints
 *   - Capture console logs and errors from browser execution
 *   - Track vector-layer-status custom events (zoomGated, loading, loaded)
 *   - Dump window.vectorActiveLayersData features and attributes
 *
 * ARCHITECTURE ROLE:
 *   QA diagnostic tool for diagnosing layer rendering issues.
 *
 * KEY ELEMENTS:
 *   - run (exported async function)
 *
 * DEPENDENCIES:
 *   - playwright
 *
 * DATA FLOW:
 *   Input: http://localhost:3000/app/map
 *   Output: Console logs detailing network, status events, and loaded layers
 *
 * CHANGE NOTES:
 *   - 2026-09-07: Added detailed network request/response logging for /api/proxy
 *     and tracked zoomGated status flags to resolve layer rendering bottlenecks.
 *
 * AI AGENT NOTES:
 *   - Adheres to AGENTS.md §10 header requirements
 * ============================================================
 */
import { chromium } from 'playwright';

async function run() {
  console.log('🚀 Starting Deep Layer Fetch Diagnostics...');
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
      t.includes('ArcGIS') ||
      t.includes('proxy') ||
      t.includes('Error') ||
      t.includes('fetch') ||
      t.includes('Zoom')
    ) {
      console.log(`[PAGE ${msg.type().toUpperCase()}] ${t}`);
    }
  });
  page.on('pageerror', (err) => console.error(`[PAGE UNCAUGHT ERROR]`, err.message));

  page.on('request', (req) => {
    const url = req.url();
    if (url.includes('/api/proxy') || url.includes('FeatureServer') || url.includes('tiles')) {
      console.log(`🌐 [REQ] ${req.method()} ${url.slice(0, 140)}...`);
    }
  });

  page.on('response', async (res) => {
    const url = res.url();
    if (url.includes('/api/proxy')) {
      console.log(`📥 [RES] ${res.status()} ${url.slice(0, 100)}...`);
      try {
        const text = await res.text();
        const json = JSON.parse(text);
        if (json.features) {
          console.log(
            `   📦 Features received: ${json.features.length} features. Sample:`,
            JSON.stringify(json.features[0]?.properties || {}).slice(0, 120)
          );
        } else if (json.objectIds) {
          console.log(`   🔢 ObjectIds count: ${json.objectIds.length}`);
        } else if (json.count !== undefined) {
          console.log(`   🔢 Count only: ${json.count}`);
        } else if (json.error) {
          console.error(`   ❌ Proxy/ArcGIS Error:`, JSON.stringify(json.error));
        } else {
          console.log(`   ℹ️ Response JSON preview:`, text.slice(0, 120));
        }
      } catch {
        // Not JSON
      }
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

    (window as any).__layerEvents = [];
    window.addEventListener('vector-layer-status', (e: any) => {
      (window as any).__layerEvents.push(e.detail);
      console.log(
        `[STATUS-EVENT] id=${e.detail.id} loading=${e.detail.loading} loaded=${e.detail.loaded} zoomGated=${e.detail.zoomGated}`
      );
    });
  });

  await page.goto('http://localhost:3000/app/map', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.maplibregl-canvas', { timeout: 20000 });
  console.log('✅ Canvas mounted. Waiting 12s to observe full request-response lifecycle...');
  await page.waitForTimeout(12000);

  const snapshot = await page.evaluate(() => {
    const w = window as any;
    return {
      activeLayersInDom: Array.from(document.querySelectorAll('[data-layer-id]')).map((el) =>
        el.getAttribute('data-layer-id')
      ),
      activeLayerBadges: Array.from(document.querySelectorAll('div, span'))
        .filter(
          (el) => el.textContent?.includes('LAND PARCELS') || el.textContent?.includes('ZONING')
        )
        .map((el) => el.textContent?.trim().slice(0, 50)),
      vectorActiveLayersData: w.vectorActiveLayersData
        ? Object.keys(w.vectorActiveLayersData).map((k) => ({
            id: k,
            featureCount: w.vectorActiveLayersData[k]?.features?.length ?? 0,
          }))
        : null,
      layerEvents: w.__layerEvents,
    };
  });

  console.log('📊 FINAL SNAPSHOT:', JSON.stringify(snapshot, null, 2));
  await browser.close();
  console.log('🏁 Diagnostic run finished.');
}

run().catch((err) => {
  console.error('Fatal diagnostic error:', err);
  process.exit(1);
});
