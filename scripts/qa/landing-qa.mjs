// FILE: _landing-qa.mjs
// PURPOSE: Playwright landing QA probe — screenshots + DOM/token/a11y checks.
// CHANGE NOTES: filters expected 3s ConnectionHealth ?f=json probe aborts
//   (ERR_ABORTED = intentional AbortController timeout, not a failure).
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const OUT = 'artifacts/landing-qa';
mkdirSync(OUT, { recursive: true });

const b = await chromium.launch({
  executablePath: process.env.CW_CHROME,
  args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
});

const report = { console: [], failedRequests: [], viewports: {}, reducedMotion: {}, checks: {} };

async function newPage(vp, opts = {}) {
  const ctx = await b.newContext({ viewport: vp, ...opts });
  const p = await ctx.newPage();
  p.on('console', m => { if (m.type() === 'error') report.console.push(m.text().slice(0, 200)); });
  p.on('pageerror', e => report.console.push('PAGEERROR: ' + String(e).slice(0, 200)));
  // Expected noise: ConnectionHealthContext fires 3s-timeout ?f=json probes for
  // parcels/zoning on idle; AbortController.abort() surfaces as ERR_ABORTED.
  const EXPECTED_ABORT_RES = /services6\.arcgis\.com\/.*FeatureServer\/0\?f=json/;
  p.on('requestfailed', r => {
    const url = r.url();
    const err = r.failure()?.errorText ?? '';
    if (err === 'net::ERR_ABORTED' && EXPECTED_ABORT_RES.test(url)) return;
    report.failedRequests.push(`${url.slice(0, 120)} :: ${err}`);
  });
  return { ctx, p };
}

async function inspect(p, label) {
  return await p.evaluate((label) => {
    const de = document.documentElement;
    const h1s = [...document.querySelectorAll('h1')].map(h => h.textContent.replace(/\s+/g, ' ').trim().slice(0, 80));
    const headings = [...document.querySelectorAll('h1,h2,h3')].map(h => h.tagName);
    // token violations on the landing page
    const landing = document.querySelector('.landing-dark-editorial');
    const offenders = new Set();
    if (landing) {
      for (const el of landing.querySelectorAll('[class]')) {
        for (const c of (el.getAttribute('class') || '').split(/\s+/)) {
          if (/^(bg|text|border)-(slate|zinc|gray)-/.test(c)) offenders.add(c);
          if (c === 'text-white' || c === 'bg-white' || c === 'bg-black') offenders.add(c);
        }
      }
    }
    // h1 contrast sanity
    const h1 = document.querySelector('h1');
    let h1Color = null;
    if (h1) {
      const cs = getComputedStyle(h1);
      h1Color = { color: cs.color, fontSize: cs.fontSize };
    }
    return {
      label,
      overflowX: de.scrollWidth > de.clientWidth ? `${de.scrollWidth} > ${de.clientWidth}` : 'none',
      h1s,
      h1Count: h1s.length,
      h1Color,
      headingOrder: headings.slice(0, 14),
      tokenOffenders: [...offenders].slice(0, 20),
      tokenOffenderCount: offenders.size,
      hasSkipLink: !!document.querySelector('a[href="#main-content"]'),
      canvasCount: document.querySelectorAll('.maplibregl-canvas').length,
      pricingPresent: !!document.querySelector('#pricing'),
      faqPresent: !!document.querySelector('#faq'),
      faqButtons: document.querySelectorAll('[id^="faq-btn-"]').length,
      imagesNoAlt: [...document.querySelectorAll('img')].filter(i => !i.hasAttribute('alt')).length,
      url: location.pathname,
    };
  }, label);
}

// ---- Desktop ----
{
  const { ctx, p } = await newPage({ width: 1440, height: 900 });
  await p.goto('http://localhost:3000/', { waitUntil: 'load', timeout: 60000 });
  await p.waitForTimeout(7000);
  await p.screenshot({ path: `${OUT}/01-desktop-default.png` });
  report.viewports['1440x900'] = await inspect(p, 'desktop-default');

  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight * 0.35));
  await p.waitForTimeout(2500);
  await p.screenshot({ path: `${OUT}/02-desktop-scrolled.png` });

  const pricing = await p.$('#pricing');
  if (pricing) { await pricing.scrollIntoViewIfNeeded(); await p.waitForTimeout(2500);
    await p.screenshot({ path: `${OUT}/03-pricing.png` }); }

  const faq = await p.$('#faq');
  if (faq) { await faq.scrollIntoViewIfNeeded(); await p.waitForTimeout(1800);
    await p.screenshot({ path: `${OUT}/04-faq.png` }); }

  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await p.waitForTimeout(1800);
  await p.screenshot({ path: `${OUT}/05-footer.png` });
  await ctx.close();
}

// ---- Mobile ----
{
  const { ctx, p } = await newPage({ width: 390, height: 844 }, { isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await p.goto('http://localhost:3000/', { waitUntil: 'load', timeout: 60000 });
  await p.waitForTimeout(6000);
  await p.screenshot({ path: `${OUT}/06-mobile-hero.png` });
  report.viewports['390x844'] = await inspect(p, 'mobile');
  const pr = await p.$('#pricing');
  if (pr) { await pr.scrollIntoViewIfNeeded(); await p.waitForTimeout(2000);
    await p.screenshot({ path: `${OUT}/07-mobile-pricing.png` }); }
  await ctx.close();
}

// ---- Reduced motion ----
{
  const { ctx, p } = await newPage({ width: 1440, height: 900 }, { reducedMotion: 'reduce' });
  await p.goto('http://localhost:3000/', { waitUntil: 'load', timeout: 60000 });
  await p.waitForTimeout(6000);
  await p.screenshot({ path: `${OUT}/08-reduced-motion.png` });
  report.reducedMotion = await inspect(p, 'reduced-motion');
  await ctx.close();
}

console.log(JSON.stringify(report, null, 2));
await b.close();
