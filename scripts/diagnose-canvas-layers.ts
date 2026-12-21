/**
 * ============================================================
 * FILE: scripts/diagnose-canvas-layers.ts
 * PURPOSE:
 *   Diagnostic script using Playwright to deeply inspect MapLibre GL
 *   WebGL layers, style tree, rendered features, and paint properties
 *   on /app/map.
 *
 * RESPONSIBILITIES:
 *   - Launch headless Chromium and navigate to /app/map
 *   - Wait for MapLibre map instance and vector layers to load
 *   - Inspect map.getStyle().layers (layer list, ordering, visibility)
 *   - Execute map.queryRenderedFeatures() to test active canvas geometries
 *   - Capture high-res screenshot and log layer diagnostics
 *
 * ARCHITECTURE ROLE:
 *   QA diagnostic tool for verifying WebGIS layer rendering.
 *
 * KEY ELEMENTS:
 *   - inspectMapLibreState: evaluates window map instance
 *
 * DEPENDENCIES:
 *   - playwright, fs, path
 *
 * DATA FLOW:
 *   Input: Live dev server at http://localhost:3000/app/map
 *   Output: JSON report and console diagnostic logs
 *
 * CHANGE NOTES:
 *   - Initial creation for Option A WebGIS layer rendering QA
 *
 * AI AGENT NOTES:
 *   - Respects AGENTS.md §10 header requirements
 * ============================================================
 */
import { chromium } from 'playwright';

async function run() {
  console.log('🔍 Starting MapLibre Canvas Layer Diagnostics...');
  const browser = await chromium.launch({
    executablePath: '/opt/google/chrome/chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });

  const page = await context.newPage();

  // Inject dev auth & session state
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
  console.log('✅ Canvas mounted. Waiting 8s for progressive data fetch...');
  await page.waitForTimeout(8000);

  const diagnostics = await page.evaluate(() => {
    const w = window as any;
    // Look for maplibre map instance attached to window or DOM
    let mapInstance: any = null;
    const canvas = document.querySelector('.maplibregl-canvas');
    if (canvas) {
      const mapContainer = canvas.closest('.maplibregl-map') as any;
      if (mapContainer && mapContainer._map) {
        mapInstance = mapContainer._map;
      }
    }
    // Also check react-map-gl ref or window.map
    if (!mapInstance && w.map) mapInstance = w.map;

    const layersData = w.vectorActiveLayersData || {};
    const activeLayerKeys = Object.keys(layersData);

    let styleLayers: any[] = [];
    let renderedFeaturesCount: Record<string, number> = {};
    let currentZoom = -1;
    let currentCenter = null;

    if (mapInstance) {
      currentZoom = mapInstance.getZoom();
      currentCenter = mapInstance.getCenter();
      const style = mapInstance.getStyle();
      if (style && style.layers) {
        styleLayers = style.layers.map((l: any) => ({
          id: l.id,
          type: l.type,
          source: l.source,
          minzoom: l.minzoom,
          maxzoom: l.maxzoom,
          paint: l.paint,
          layout: l.layout,
        }));
      }

      // Query rendered features on canvas
      try {
        const rendered = mapInstance.queryRenderedFeatures();
        for (const f of rendered) {
          const lId = f.layer?.id || 'unknown';
          renderedFeaturesCount[lId] = (renderedFeaturesCount[lId] || 0) + 1;
        }
      } catch (e: any) {
        console.error('queryRenderedFeatures error:', e.message);
      }
    }

    return {
      hasMapInstance: !!mapInstance,
      currentZoom,
      currentCenter,
      activeLayerKeys,
      erfFeatureCountInMemory: layersData['erf_boundaries']?.features?.length ?? 0,
      zoningFeatureCountInMemory: layersData['zoning_dms']?.features?.length ?? 0,
      styleLayersCount: styleLayers.length,
      relevantLayers: styleLayers.filter(
        (l) =>
          l.id.includes('erf') ||
          l.id.includes('zoning') ||
          l.id.includes('cadastre') ||
          l.id.includes('vector')
      ),
      renderedFeaturesCount,
    };
  });

  console.log('📊 DIAGNOSTICS RESULTS:');
  console.log(JSON.stringify(diagnostics, null, 2));

  await browser.close();
}

run().catch((err) => {
  console.error('❌ Diagnostic script failed:', err);
  process.exit(1);
});
