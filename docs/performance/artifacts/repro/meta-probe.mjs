/**
 * FILE: .qa/meta-probe.mjs
 * PURPOSE: Verify per-route <title>/description after OPT-040, and prove canonical + OG
 *   tags were NOT changed (SEO regression rule). Reads the live DOM of a production build.
 * DATA FLOW: Input: argv[2]=base URL. Output: one line per public route.
 */
import { chromium } from '/home/mr/Desktop/firebase-project/node_modules/@playwright/test/index.mjs';

const base = process.argv[2] || 'http://localhost:4183';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

const read = () => page.evaluate(() => ({
  title: document.title,
  desc: document.head.querySelector('meta[name="description"]')?.content || '(none)',
  canonical: document.head.querySelector('link[rel="canonical"]')?.href || '(none)',
  ogTitle: document.head.querySelector('meta[property="og:title"]')?.content || '(none)',
  robots: document.head.querySelector('meta[name="robots"]')?.content || '(none)',
}));

const routes = ['/', '/sign-in', '/sign-up', '/register-tenant', '/sources'];
for (const r of routes) {
  await page.goto(base + r, { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(2500);
  const m = await read();
  console.log(`${r.padEnd(18)} title="${m.title}"\n${''.padEnd(18)}  desc(${m.desc.length})="${m.desc.slice(0, 90)}…"\n${''.padEnd(18)}  canonical=${m.canonical} | og:title="${m.ogTitle}" | robots=${m.robots}`);
}

// dynamic detail route: take the first real /sources/<id> link, then a bogus id
await page.goto(base + '/sources', { waitUntil: 'load', timeout: 60000 });
await page.waitForTimeout(4000);
const href = await page.evaluate(() => document.querySelector('a[href^="/sources/"]')?.getAttribute('href') || null);
for (const r of [href, '/sources/definitely-not-a-source']) {
  if (!r) continue;
  await page.goto(base + r, { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(3500);
  const m = await read();
  console.log(`${r.padEnd(18)} title="${m.title}"\n${''.padEnd(18)}  desc(${m.desc.length})="${m.desc.slice(0, 90)}…"`);
}
if (!href) console.log('/sources/<id>      (no catalogue link found — detail route not exercised)');
await browser.close();
