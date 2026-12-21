// Diagnostic helper (Phase 11): dump full axe violations with target selectors
// + console errors across desktop webkit/firefox for the landing 3D page.
// Usage: node scripts/qa/axe-diag.mjs
import { chromium, webkit, firefox } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';

const base = process.env.BASE_URL || 'http://localhost:3000';

async function runOn(browser, name) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const consoleErr = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErr.push(m.text());
  });
  page.on('pageerror', (e) => consoleErr.push(`pageerror: ${e.message}`));
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  const serious = axe.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''));
  const detail = serious.map((v) => ({
    id: v.id,
    help: v.help,
    nodes: v.nodes.slice(0, 5).map((n) => ({ target: n.target, html: n.html?.slice(0, 160) })),
  }));
  const hasWebGL = await page.evaluate(() => {
    try {
      return !!document.createElement('canvas').getContext('webgl');
    } catch {
      return false;
    }
  });
  console.log(`=== ${name} webgl=${hasWebGL}`);
  console.log('violations:', JSON.stringify(detail, null, 2));
  console.log('console errors:', consoleErr.slice(0, 10));
  await ctx.close();
}

const out = {};
for (const [name, type] of [
  ['chromium', chromium],
  ['webkit', webkit],
  ['firefox', firefox],
]) {
  const b = await type.launch();
  await runOn(b, name);
  await b.close();
}
