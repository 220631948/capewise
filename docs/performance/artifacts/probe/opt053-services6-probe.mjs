import { chromium } from '@playwright/test';
import fs from 'node:fs';

const port = process.argv[2];
const label = process.argv[3];
const SETTLE = Number(process.argv[4] || 14000);
const BASE = `http://localhost:${port}`;

const TARGETS = [
  { path: '/', mobile: false },
  { path: '/', mobile: true },
  { path: '/sign-in', mobile: false },
  { path: '/sources', mobile: false },
  { path: '/app/map', mobile: false },
];

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const out = { label, base: BASE, settleMs: SETTLE, rows: [] };

for (const t of TARGETS) {
  const ctx = await browser.newContext({
    viewport: t.mobile ? { width: 412, height: 915 } : { width: 1350, height: 900 },
  });
  const page = await ctx.newPage();
  const hits = { arcgis6: [], apiHealth: [] };
  page.on('request', (req) => {
    const u = req.url();
    if (u.includes('services6.arcgis.com')) hits.arcgis6.push(u);
    if (u.includes('/api/health')) hits.apiHealth.push(u);
  });
  await page.goto(`${BASE}${t.path}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(SETTLE);
  out.rows.push({
    path: t.path,
    device: t.mobile ? 'mobile' : 'desktop',
    landed: new URL(page.url()).pathname,
    arcgis6: hits.arcgis6.length,
    apiHealth: hits.apiHealth.length,
    arcgis6Sample: hits.arcgis6.slice(0, 2),
  });
  await ctx.close();
}

// regression check (1): no-consumer route -> client-side nav to a consumer route must still probe.
{
  const ctx = await browser.newContext({ viewport: { width: 1350, height: 900 } });
  const page = await ctx.newPage();
  const hits = { before: 0, after: 0 };
  let phase = 'before';
  page.on('request', (req) => {
    if (req.url().includes('services6.arcgis.com')) hits[phase] += 1;
  });
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(SETTLE);
  const links = await page.evaluate(() =>
    [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')),
  );
  const target = ['/app/map', '/sources', '/sources/egisz'].find((p) => links.includes(p)) || null;
  let clicked = false;
  if (target) {
    phase = 'after';
    await page.click(`a[href="${target}"]`);
    await page.waitForTimeout(Math.max(SETTLE, 25000));
    clicked = true;
  }
  out.navTest = {
    clicked,
    target,
    // Does the destination really mount a consumer? appShell = /app/* chrome present.
    shellMounted: await page.evaluate(() => ({
      hasStatusBadge: !!document.querySelector('[aria-label*="geospatial" i], [aria-label*="geo-sync" i]'),
      hasBanner: document.body.innerText.includes('Systems Normal') ||
        document.body.innerText.includes('Degraded') ||
        document.body.innerText.includes('Offline'),
    })),
    linksWithAppOrSources: links.filter((l) => l && (l.startsWith('/app') || l.startsWith('/sources'))).slice(0, 10),
    arcgis6OnLanding: hits.before,
    arcgis6AfterNav: hits.after,
    finalPath: new URL(page.url()).pathname,
  };
  await ctx.close();
}

await browser.close();
fs.writeFileSync(`.qa/opt053/probe-${label}.json`, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out.rows, null, 1));
console.log('NAV', JSON.stringify(out.navTest, null, 1));
