/**
 * ============================================================
 * FILE: scripts/qa/verify-truncation-and-zoom.mjs
 * PURPOSE:   Settle two open questions with measurements rather than
 *            screenshots: whether map zoom controls are genuinely
 *            non-actionable, and which text nodes in the MapPage
 *            workspace are truncated enough to lose meaning.
 * RESPONSIBILITIES:   - Drive zoom in/out with a realistic timeout and read
 *                       MapLibre's actual zoom level before/after
 *                     - Enumerate elements where scrollWidth exceeds clientWidth
 *                       while overflow hides text, split by dock region
 *                     - Report the drawer tab strip and stat-card values explicitly
 * ARCHITECTURE ROLE:  QA verification harness; read-only against the running app.
 * KEY ELEMENTS:       - main()
 * DEPENDENCIES:       - playwright
 * DATA FLOW:  Input: argv[2]=url  Output: stdout measurements + PNG
 * CHANGE NOTES:  - Zoom is judged by the map's own getZoom() value, not by whether
 *                  a click landed, because a click can succeed without changing zoom.
 *                - Truncation is measured on the DOM, so a clipped label is reported
 *                  even when the ellipsis is visually subtle.
 * AI AGENT NOTES:  - Do not treat a 1200ms probe timeout as proof of a broken
 *                  control; this file exists precisely to avoid that error.
 * ============================================================
 */
import { chromium } from 'playwright';

const url = `${process.argv[2] || 'http://127.0.0.1:3005'}/app/map`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));

await page.addInitScript(() => {
  const devUser = {
    uid: 'dev-qa-tester-uid',
    email: 'qa@capewise.co.za',
    displayName: 'QA Test Engineer',
    role: 'super_admin',
    tenantId: 'tenant_default',
  };
  localStorage.setItem('capewise_dev_user', JSON.stringify(devUser));
  localStorage.setItem('capewise_onboarding_completed', 'true');
  localStorage.setItem('capewise_tour_completed', 'true');
  localStorage.setItem(`capewise_onboarded_${devUser.uid}`, 'true');
  localStorage.setItem(
    'capewise_map_session_state',
    JSON.stringify({
      center: { lat: -33.9249, lng: 18.4241 },
      zoom: 14,
      pitch: 0,
      bearing: 0,
      activeLayers: ['erf_boundaries', 'zoning_dms'],
      baseMap: 'roadmap',
    })
  );
});

await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
await page.waitForSelector('#map-canvas', { timeout: 40000 });
await page.waitForTimeout(8000);

// ---- ZOOM: judged by the map's own zoom value, with a realistic budget ----
const readZoom = () =>
  page.evaluate(() => {
    const c = document.querySelector('.maplibregl-canvas');
    const holder = c?.closest('[data-maplibre-map]') || null;
    if (window.__map && typeof window.__map.getZoom === 'function') return window.__map.getZoom();
    void holder;
    return null;
  });

const before = await readZoom();
console.log(`\n=== ZOOM TEST ===\n  zoom before (via window.__map): ${before}`);

const zoomBtn = page.locator('.maplibregl-ctrl-zoom-in').first();
const found = await zoomBtn.count();
console.log(`  .maplibregl-ctrl-zoom-in present: ${found > 0}`);
if (found) {
  const box = await zoomBtn.boundingBox();
  console.log(`  boundingBox: ${JSON.stringify(box)}`);
  const covered = box
    ? await page.evaluate(
        ({ x, y }) => {
          const el = document.elementFromPoint(x, y);
          return el
            ? `${el.className?.toString().slice(0, 70)} <${el.tagName.toLowerCase()}>`
            : 'null';
        },
        { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      )
    : 'n/a';
  console.log(`  elementFromPoint at button centre: ${covered}`);
  const z0 = await page.evaluate(() => {
    const m = document.querySelector('.maplibregl-map')?.__maplibre_map;
    return m ? m.getZoom() : null;
  });
  await zoomBtn
    .click({ timeout: 8000 })
    .catch((e) => console.log(`  click failed: ${e.message.slice(0, 90)}`));
  await page.waitForTimeout(2500);
  const z1 = await page.evaluate(() => {
    const m = document.querySelector('.maplibregl-map')?.__maplibre_map;
    return m ? m.getZoom() : null;
  });
  console.log(
    `  maplibre getZoom before=${z0} after=${z1} -> ${z0 !== null && z1 !== null && z1 > z0 ? 'ZOOM WORKS' : z0 === null ? 'zoom unreadable' : 'ZOOM DID NOT CHANGE'}`
  );
  void before;
}

// ---- TRUNCATION: DOM-measured, grouped by region ----
const trunc = await page.evaluate(() => {
  const out = [];
  const all = document.querySelectorAll('body *');
  for (const el of all) {
    if (!el.children.length && el.textContent && el.textContent.trim().length) {
      const cs = getComputedStyle(el);
      const hides = cs.overflow === 'hidden' || cs.textOverflow === 'ellipsis';
      if (hides && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) {
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) continue;
        out.push({
          text: el.textContent.trim().slice(0, 42),
          shown: el.clientWidth,
          needed: el.scrollWidth,
          hasTitle: el.hasAttribute('title') || !!el.closest('[title]'),
          region: r.left < 320 ? 'left-dock' : r.left > 1030 ? 'right-drawer' : 'map-zone',
        });
      }
    }
  }
  return out;
});

console.log(`\n=== TRUNCATED TEXT (DOM-measured) : ${trunc.length} node(s) ===`);
for (const region of ['left-dock', 'right-drawer', 'map-zone']) {
  const rows = trunc.filter((t) => t.region === region);
  console.log(`\n  [${region}] ${rows.length} node(s)`);
  rows
    .slice(0, 14)
    .forEach((t) =>
      console.log(
        `    "${t.text}" shown=${t.shown}px needs=${t.needed}px title=${t.hasTitle ? 'yes' : 'NO'}`
      )
    );
}

const noTitle = trunc.filter((t) => !t.hasTitle);
console.log(`\n=== SUMMARY ===`);
console.log(`  truncated nodes: ${trunc.length}`);
console.log(
  `  truncated WITHOUT any title/hover recovery: ${noTitle.length}  <- these lose meaning permanently`
);
noTitle.slice(0, 12).forEach((t) => console.log(`    [${t.region}] "${t.text}"`));
console.log(`  pageerrors: ${errs.length}`);

await page.screenshot({ path: 'artifacts/qa/verify-truncation.png' });
await browser.close();
