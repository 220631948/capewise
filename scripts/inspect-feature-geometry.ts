import { chromium } from 'playwright';

async function run() {
  const browser = await chromium.launch({
    executablePath: '/opt/google/chrome/chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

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
      JSON.stringify({ uid: devUser.uid, email: devUser.email })
    );
    localStorage.setItem(
      'capewise_mock_profile',
      JSON.stringify({
        uid: devUser.uid,
        defaultZoom: 15,
        defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
      })
    );
    localStorage.setItem('capewise_onboarding_completed', 'true');
    localStorage.setItem('capewise_tour_completed', 'true');
    localStorage.setItem(
      'capewise_map_session_state',
      JSON.stringify({
        center: { lat: -33.9249, lng: 18.4241 },
        zoom: 15,
        activeLayers: ['erf_boundaries', 'zoning_dms'],
      })
    );
  });

  await page.goto('http://localhost:3000/app/map', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);

  const debugInfo = await page.evaluate(() => {
    const w = window as any;
    const erf = w.vectorActiveLayersData?.['erf_boundaries'];
    const firstFeat = erf?.features?.[0];

    // Find all MapLibre style layers
    let mapLayers: any[] = [];
    let mapSources: any[] = [];
    let renderedFeaturesCount = 0;

    // Find map instance from canvas or react-map-gl
    const canvas = document.querySelector('.maplibregl-canvas');
    const mapDiv = document.querySelector('.maplibregl-map') as any;

    // Check if react-map-gl attached map or if any global holds it
    let map = mapDiv?.__map;
    if (!map) {
      // Find react internal fiber
      const key = Object.keys(mapDiv || {}).find(
        (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')
      );
      if (key) {
        let fiber = mapDiv[key];
        while (fiber) {
          if (fiber.stateNode?.getMap) {
            map = fiber.stateNode.getMap();
            break;
          }
          if (fiber.memoizedProps?.map) {
            map = fiber.memoizedProps.map.getMap
              ? fiber.memoizedProps.map.getMap()
              : fiber.memoizedProps.map;
            break;
          }
          fiber = fiber.child || fiber.return;
        }
      }
    }

    if (map) {
      const style = map.getStyle();
      mapLayers =
        style?.layers?.map((l: any) => ({
          id: l.id,
          type: l.type,
          source: l.source,
          visible: l.layout?.visibility,
        })) || [];
      mapSources = Object.keys(style?.sources || {});
      try {
        renderedFeaturesCount = map.queryRenderedFeatures().length;
      } catch (e) {
        renderedFeaturesCount = -1;
      }
    }

    return {
      featureCount: erf?.features?.length,
      geomType: firstFeat?.geometry?.type,
      sampleCoordinates: firstFeat?.geometry?.coordinates?.[0]?.slice(0, 4),
      mapFound: !!map,
      mapSources,
      mapLayers: mapLayers.slice(-15), // last 15 layers
      renderedFeaturesCount,
    };
  });

  console.log('🔍 GEOMETRY & MAPLIBRE DEBUG INFO:');
  console.log(JSON.stringify(debugInfo, null, 2));

  await browser.close();
}

run().catch(console.error);
