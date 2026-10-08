/**
 * ============================================================
 * FILE: .qa/cls-cause.mjs
 * PURPOSE: Find the DOM node inserted above the landing hero that pushes it down
 *   ~400px (the CLS source is the victim, not the cause). Samples the hero's
 *   ancestor-child list and a MutationObserver log of added elements >=120px tall.
 * DATA FLOW: Input: argv[2]=url argv[3]=WxH. Output: stdout timeline + added-node list.
 * ============================================================
 */
import { chromium } from '/home/mr/Desktop/firebase-project/node_modules/@playwright/test/index.mjs';

const url = process.argv[2] || 'http://localhost:4183/';
const [w, h] = (process.argv[3] || '1350x900').split('x').map(Number);

const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage({ viewport: { width: w, height: h } });

await page.addInitScript(() => {
  window.__added = [];
  window.__marks = [];
  document.addEventListener('DOMContentLoaded', () => {
    const obs = new MutationObserver((recs) => {
      for (const r of recs) {
        for (const n of r.addedNodes) {
          if (n.nodeType !== 1) continue;
          const rect = n.getBoundingClientRect();
          if (rect.height < 120) continue;
          window.__added.push({
            t: Math.round(performance.now()),
            tag: n.tagName.toLowerCase(),
            cls: (n.className || '').toString().slice(0, 80),
            txt: (n.textContent || '').trim().slice(0, 60),
            y: Math.round(rect.y),
            hh: Math.round(rect.height),
            parent: `${r.parentElement?.tagName.toLowerCase()}.${(r.parentElement?.className || '').toString().slice(0, 50)}`,
          });
        }
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });
  });
  window.__sample = () => {
    const hero = document.querySelector('section[aria-label="CapeWise spatial intelligence hero"]');
    const parent = hero?.parentElement;
    return {
      now: Math.round(performance.now()),
      scrollY: Math.round(window.scrollY),
      heroTop: hero ? Math.round(hero.getBoundingClientRect().top) : null,
      heroH: hero ? Math.round(hero.getBoundingClientRect().height) : null,
      siblings: parent
        ? [...parent.children].map((c) => `${c.tagName.toLowerCase()}.${(c.className || '').toString().split(' ').slice(0, 2).join('.')}@${Math.round(c.getBoundingClientRect().top)}h${Math.round(c.getBoundingClientRect().height)}`)
        : null,
    };
  };
});

await page.goto(url, { waitUntil: 'load', timeout: 60000 });
for (let t = 0; t < 8; t++) {
  const s = await page.evaluate(() => window.__sample());
  console.log(`t~${t * 400}+ms scrollY=${s.scrollY} heroTop=${s.heroTop} heroH=${s.heroH} :: ${s.siblings?.join(' | ')}`);
  await page.waitForTimeout(400);
}
const added = await page.evaluate(() => window.__added);
console.log('\nADDED nodes >=120px tall:');
for (const a of added) console.log(`  @${a.t}ms <${a.tag}> "${a.txt}" class=${a.cls} y=${a.y} h=${a.hh} parent=${a.parent}`);
await browser.close();
