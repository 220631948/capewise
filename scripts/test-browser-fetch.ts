import { chromium } from 'playwright';

async function run() {
  const browser = await chromium.launch({
    executablePath: '/opt/google/chrome/chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });

  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

  page.on('console', (msg) => console.log(`[PAGE LOG] ${msg.type()}: ${msg.text()}`));
  page.on('pageerror', (err) => console.error(`[PAGE ERROR]`, err));

  await page.goto('http://localhost:3000/app/map', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);

  const fetchResult = await page.evaluate(async () => {
    try {
      const targetUrl =
        'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0/query';
      const body = new URLSearchParams({
        where: '1=1',
        geometry: '18.375,-33.955,18.385,-33.945',
        geometryType: 'esriGeometryEnvelope',
        inSR: '4326',
        spatialRel: 'esriSpatialRelIntersects',
        returnIdsOnly: 'true',
        f: 'json',
      });

      console.log('Testing in-browser proxied fetch to:', targetUrl);
      const res = await fetch(`/api/proxy?url=${encodeURIComponent(targetUrl)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      });

      const text = await res.text();
      return {
        status: res.status,
        statusText: res.statusText,
        headers: Object.fromEntries(res.headers.entries()),
        bodySnippet: text.slice(0, 300),
      };
    } catch (err: any) {
      return { error: err.message, stack: err.stack };
    }
  });

  console.log('Browser fetch result:', JSON.stringify(fetchResult, null, 2));

  await browser.close();
}

run();
