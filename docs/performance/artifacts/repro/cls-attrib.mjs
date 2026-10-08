/**
 * ============================================================
 * FILE: .qa/cls-attrib.mjs
 * PURPOSE: Attribute CLS on a route to the exact DOM node that moved, printing
 *   unambiguous previous/next rects (the earlier probe's "y:A->B" format was
 *   unclear about direction). Diagnostic only; gitignored, never committed.
 * RESPONSIBILITIES:
 *   - install a layout-shift PerformanceObserver before navigation
 *   - for each shift source emit tag/classes/rect deltas + ancestor positions
 *   - emit total session CLS for the viewport
 * DATA FLOW: Input: argv[2]=url argv[3]=WxH argv[4]=settle ms. Output: stdout lines + JSON to argv[5].
 * ============================================================
 */
import { chromium } from '/home/mr/Desktop/firebase-project/node_modules/@playwright/test/index.mjs';

const url = process.argv[2];
const [w, h] = (process.argv[3] || '1350x900').split('x').map(Number);
const settle = Number(process.argv[4] || 7000);
const out = process.argv[5];

const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage({ viewport: { width: w, height: h } });

await page.addInitScript(() => {
  window.__cls = { total: 0, entries: [] };
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      if (e.hadRecentInput) continue;
      window.__cls.total += e.value;
      window.__cls.entries.push({
        t: Math.round(e.startTime),
        v: Number(e.value.toFixed(4)),
        sources: (e.sources || []).map((s) => {
          const n = s.node;
          const p = s.previousRect || {};
          const c = s.currentRect || {};
          const chain = [];
          let el = n?.parentElement;
          for (let i = 0; el && i < 4; i++) {
            const cs = getComputedStyle(el);
            chain.push(`${el.tagName.toLowerCase()}.${(el.className || '').toString().split(' ').slice(0, 3).join('.')}[${cs.position}]`);
            el = el.parentElement;
          }
          return {
            tag: n?.nodeName?.toLowerCase() || '?',
            cls: (n?.className || '').toString().slice(0, 90),
            txt: (n?.textContent || '').trim().slice(0, 50),
            prev: { x: Math.round(p.x), y: Math.round(p.y), w: Math.round(p.width), hh: Math.round(p.height) },
            next: { x: Math.round(c.x), y: Math.round(c.y), w: Math.round(c.width), hh: Math.round(c.height) },
            chain,
          };
        }),
      });
    }
  }).observe({ type: 'layout-shift', buffered: true });
});

await page.goto(url, { waitUntil: 'load', timeout: 60000 });
await page.waitForTimeout(settle);
const data = await page.evaluate(() => window.__cls);

console.log(`${w}x${h} ${url}  CLS=${data.total.toFixed(4)}`);
for (const e of data.entries.filter((x) => x.v >= 0.005).sort((a, b) => b.v - a.v)) {
  console.log(`\n>> ${e.v} @${e.t}ms`);
  for (const s of e.sources) {
    console.log(`   <${s.tag}> "${s.txt}" class=${s.cls}`);
    console.log(`      prev x=${s.prev.x} y=${s.prev.y} w=${s.prev.w} h=${s.prev.hh}`);
    console.log(`      next x=${s.next.x} y=${s.next.y} w=${s.next.w} h=${s.next.hh}`);
    console.log(`      dy=${s.next.y - s.prev.y} dh=${s.next.hh - s.prev.hh} chain=${s.chain.join(' < ')}`);
  }
}
const { writeFileSync } = await import('node:fs');
if (out) writeFileSync(out, JSON.stringify(data, null, 2));
await browser.close();
