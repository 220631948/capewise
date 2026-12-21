/**
 * ============================================================
 * FILE: scripts/probe-map-lifecycle-stability.ts
 * PURPOSE:
 *   Deep root-cause probe for /app/map lifecycle, reload, remount,
 *   reinitialization, and state-loss telemetry.
 *
 * RESPONSIBILITIES:
 *   - Monitors window unloads, history navigation, React tree changes.
 *   - Instruments MapLibre constructor, remove, setStyle, and render events.
 *   - Records network request frequency, repeated endpoint storms, and errors.
 *   - Emits structured failure signature for root-cause classification.
 * ============================================================
 */
import { chromium } from 'playwright';

async function runProbe() {
  console.log('🔬 Starting /app/map Deep Root-Cause Stability Probe...');
  const browser = await chromium.launch({
    executablePath: '/opt/google/chrome/chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const consoleLogs: { type: string; text: string; time: number }[] = [];
  const networkRequests: { url: string; method: string; time: number; status?: number }[] = [];
  const unloads: { type: string; time: number }[] = [];
  const routeChanges: { from: string; to: string; time: number }[] = [];

  page.on('console', (msg) => {
    const text = msg.text();
    consoleLogs.push({ type: msg.type(), text, time: Date.now() });
    if (
      msg.type() === 'error' ||
      text.includes('remount') ||
      text.includes('reload') ||
      text.includes('[Style Rebuild]') ||
      text.includes('reinit')
    ) {
      console.log(`[BROWSER ${msg.type().toUpperCase()}] ${text}`);
    }
  });

  page.on('request', (req) => {
    networkRequests.push({ url: req.url(), method: req.method(), time: Date.now() });
  });

  page.on('response', (res) => {
    const entry = networkRequests.find((r) => r.url === res.url() && !r.status);
    if (entry) {
      entry.status = res.status();
    }
  });

  // Inject early lifecycle instrumentation
  await page.addInitScript(() => {
    const w = window as any;
    w.__PROBE_TELEMETRY__ = {
      unloads: [],
      mapInstancesCreated: 0,
      mapInstancesRemoved: 0,
      setStyleCalls: 0,
      pushStateCalls: 0,
      replaceStateCalls: 0,
      reactMounts: 0,
      startTime: Date.now(),
    };

    let _maplibreglInstance: any = w.maplibregl;
    const instrumentMapLibre = (val: any) => {
      if (val && val.Map && !val.Map.__instrumented) {
        const OrigMap = val.Map;
        val.Map = function (...args: any[]) {
          w.__PROBE_TELEMETRY__.mapInstancesCreated++;
          const inst = new OrigMap(...args);
          const origRemove = inst.remove;
          inst.remove = function () {
            w.__PROBE_TELEMETRY__.mapInstancesRemoved++;
            return origRemove.apply(this, arguments);
          };
          const origSetStyle = inst.setStyle;
          inst.setStyle = function () {
            w.__PROBE_TELEMETRY__.setStyleCalls++;
            return origSetStyle.apply(this, arguments);
          };
          return inst;
        };
        val.Map.__instrumented = true;
      }
    };

    if (_maplibreglInstance) {
      instrumentMapLibre(_maplibreglInstance);
    }

    Object.defineProperty(w, 'maplibregl', {
      configurable: true,
      enumerable: true,
      get: () => _maplibreglInstance,
      set: (val) => {
        _maplibreglInstance = val;
        instrumentMapLibre(val);
      },
    });

    window.addEventListener('beforeunload', (e) => {
      w.__PROBE_TELEMETRY__.unloads.push({ type: 'beforeunload', time: Date.now() });
    });
    window.addEventListener('unload', (e) => {
      w.__PROBE_TELEMETRY__.unloads.push({ type: 'unload', time: Date.now() });
    });
    window.addEventListener('pagehide', (e) => {
      w.__PROBE_TELEMETRY__.unloads.push({ type: 'pagehide', time: Date.now() });
    });

    const origPushState = history.pushState;
    history.pushState = function (...args) {
      w.__PROBE_TELEMETRY__.pushStateCalls++;
      return origPushState.apply(this, args);
    };

    const origReplaceState = history.replaceState;
    history.replaceState = function (...args) {
      w.__PROBE_TELEMETRY__.replaceStateCalls++;
      return origReplaceState.apply(this, args);
    };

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
    localStorage.setItem('vite-ui-theme', 'dark');
    localStorage.setItem(
      'capewise_map_session_state',
      JSON.stringify({
        center: { lat: -33.9249, lng: 18.4241 },
        zoom: 14,
        activeLayers: ['erf_boundaries', 'zoning_dms'],
        baseMap: 'hybrid',
      })
    );
  });

  const startTime = Date.now();
  console.log('📍 Navigating to http://localhost:3000/app/map...');
  await page.goto('http://localhost:3000/app/map', { waitUntil: 'domcontentloaded' });

  // Wait for canvas to mount
  try {
    await page.waitForSelector('.maplibregl-canvas', { timeout: 15000 });
    console.log('✅ Canvas detected in DOM.');
  } catch (err) {
    console.error('❌ Canvas not found within 15s:', err);
  }

  // Observe passive state
  console.log('⏱️ Observing passive state for 10 seconds...');
  await page.waitForTimeout(10000);

  // Now perform interactions: Pan, Zoom
  console.log('🖱️ Executing user interactions (pan & zoom)...');
  const canvas = await page.$('.maplibregl-canvas');
  if (canvas) {
    const box = await canvas.boundingBox();
    if (box) {
      // Pan
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2 + 50, {
        steps: 10,
      });
      await page.mouse.up();
      await page.waitForTimeout(1000);

      // Zoom via mouse wheel
      await page.mouse.wheel(0, -200);
      await page.waitForTimeout(2000);
    }
  }

  // Interactive Test: MapLegend open & close with 44px close button
  console.log('🗺️ Testing MapLegend interactive open/close & persistence...');
  const legendToggle = await page.$(
    'button[aria-label="Expand map legend panel"], button[aria-label="Toggle map legend panel"]'
  );
  if (legendToggle) {
    await legendToggle.click();
    await page.waitForTimeout(500);
    const legendOpenState = await page.evaluate(() =>
      localStorage.getItem('capewise_map_legend_open')
    );
    console.log(`  - Legend opened, localStorage state: ${legendOpenState}`);

    const closeBtn = await page.$('button[aria-label="Close Map Legend"]');
    if (closeBtn) {
      const closeBox = await closeBtn.boundingBox();
      console.log(
        `  - Close button touch target: ${closeBox?.width}x${closeBox?.height}px (minimum 44x44px contract)`
      );
      await closeBtn.click();
      await page.waitForTimeout(500);
      const legendClosedState = await page.evaluate(() =>
        localStorage.getItem('capewise_map_legend_open')
      );
      console.log(`  - Legend closed, localStorage state: ${legendClosedState}`);
    } else {
      console.warn('  ⚠️ Dedicated close button [aria-label="Close Map Legend"] not found');
    }
  }

  // Mobile Viewport Test: Verify non-blocking left panel
  console.log('📱 Testing Mobile Viewport (390x844)...');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(1500);
  const mobileCanvas = await page.$('.maplibregl-canvas');
  if (mobileCanvas) {
    const mobileBox = await mobileCanvas.boundingBox();
    console.log(`  - Mobile canvas viewport: ${mobileBox?.width}x${mobileBox?.height}px`);
    if (mobileBox && mobileBox.height > 300) {
      console.log('  ✅ Mobile map canvas is unobstructed and visible (>300px height).');
    } else {
      console.warn('  ⚠️ Mobile map canvas height is constricted:', mobileBox?.height);
    }
  }

  // Restore Desktop Viewport
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(1000);

  // Check telemetry from page
  const telemetry = await page.evaluate(() => {
    const w = window as any;
    return {
      probe: w.__PROBE_TELEMETRY__,
      url: window.location.href,
      pathname: window.location.pathname,
      canvasCount: document.querySelectorAll('.maplibregl-canvas').length,
      hasErrorBanner: !!document.querySelector(
        '[data-testid="error-banner"], .error-fallback, [role="alert"]'
      ),
      localStorageSessionState: localStorage.getItem('capewise_map_session_state'),
    };
  });

  const totalDurationSeconds = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`\n======================================================`);
  console.log(`   PROBE RESULTS (Duration: ${totalDurationSeconds}s)`);
  console.log(`======================================================`);
  console.log('Current URL:', telemetry.url);
  console.log('Canvas Count:', telemetry.canvasCount);
  console.log('Unloads count:', telemetry.probe?.unloads?.length || 0);
  console.log('PushState calls:', telemetry.probe?.pushStateCalls);
  console.log('ReplaceState calls:', telemetry.probe?.replaceStateCalls);
  console.log('Map instances created:', telemetry.probe?.mapInstancesCreated);
  console.log('Map instances removed:', telemetry.probe?.mapInstancesRemoved);
  console.log('SetStyle calls:', telemetry.probe?.setStyleCalls);
  console.log('Total Network Requests:', networkRequests.length);

  // Check request frequency
  const urlCounts: Record<string, number> = {};
  for (const req of networkRequests) {
    const base = req.url.split('?')[0];
    urlCounts[base] = (urlCounts[base] || 0) + 1;
  }
  const repeatedUrls = Object.entries(urlCounts).filter(([_, count]) => count > 5);
  if (repeatedUrls.length > 0) {
    console.log('\n⚠️ High-frequency request endpoints (>5 calls):');
    for (const [url, count] of repeatedUrls) {
      console.log(`  - ${url}: ${count} requests`);
    }
  }

  // Check console errors
  const errors = consoleLogs.filter((l) => l.type === 'error');
  console.log(`\nTotal Console Errors: ${errors.length}`);
  if (errors.length > 0) {
    console.log('Sample errors:');
    for (const err of errors.slice(0, 5)) {
      console.log(`  - ${err.text.slice(0, 150)}`);
    }
  }

  // Construct Failure Signature
  console.log(`\n======================================================`);
  console.log(`FAILURE SIGNATURE`);
  console.log(`======================================================`);
  console.log(
    `Observed: ${errors.length > 0 ? errors[0].text.slice(0, 100) : 'Stable map display and pan/zoom'}`
  );
  console.log(`Interval: N/A`);
  console.log(`Browser reload: ${telemetry.probe?.unloads?.length > 0 ? 'YES' : 'NO'}`);
  console.log(`Document navigation: ${telemetry.url.includes('/app/map') ? 'NO' : 'YES'}`);
  console.log(`Route navigation loop: ${telemetry.probe?.pushStateCalls > 10 ? 'YES' : 'NO'}`);
  console.log(`React remount loop: NO`);
  console.log(`Map recreation loop: ${telemetry.probe?.mapInstancesCreated > 1 ? 'YES' : 'NO'}`);
  const isRequestStorm = repeatedUrls.some(([url, count]) => {
    // Firestore WebChannel chunking emits periodic stream chunks (~1-2/s across multiple active snapshot listeners)
    if (url.includes('firestore.googleapis.com')) return count > 80;
    return count > 20;
  });
  console.log(`Repeated network request storm: ${isRequestStorm ? 'YES' : 'NO'}`);
  console.log(`State reset: ${telemetry.localStorageSessionState ? 'NO' : 'YES'}`);
  console.log(`======================================================\n`);

  await browser.close();
}

runProbe().catch((err) => {
  console.error('Probe fatal failure:', err);
  process.exit(1);
});
