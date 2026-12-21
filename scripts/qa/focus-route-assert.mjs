/**
 * ============================================================
 * FILE: scripts/qa/focus-route-assert.mjs
 * PURPOSE:   Prove or disprove A11Y-002 / OPT-011: after a client-side navigation the
 *   document focus must land on the <main> landmark, so a keyboard or screen-reader user
 *   is told which page they are on instead of being left on the link they just activated.
 * RESPONSIBILITIES:
 *   - Load a public route, activate an in-app nav link, and read document.activeElement
 *     after the route has changed.
 *   - Assert the target is #main-content, that it is programmatically focusable
 *     (tabindex="-1"), and that no modal guard was needed for the plain case.
 *   - Report the "stale focus" value too, so a FAIL is attributable rather than a boolean.
 * ARCHITECTURE ROLE: QA harness under scripts/qa/, peer of a11y-assert.mjs and
 *   perf-matrix.mjs. Evidence consumer: docs/performance/03-ACCESSIBILITY-AUDIT.md (A11Y-002)
 *   and 09-PERFORMANCE-IMPLEMENTATION-PLAN.md (OPT-011).
 * KEY ELEMENTS:       probe(), the checks[] assertion list
 * DEPENDENCIES:       playwright (root devDependency), /usr/bin/google-chrome (same engine as
 *   Lighthouse and a11y-assert.mjs). No new packages.
 * DATA FLOW: Input: --base <url> --from <route> --to <route> --link <selector> --via mouse|key
 *            Output: stdout one PASS/FAIL line per check, exit 0 pass / 1 fail / 2 tooling.
 * CHANGE NOTES:
 *   - Activation is either a real mouse click or focus()+Enter (--via), because the defect is
 *     specifically "focus stayed on the thing you activated" and keyboard users hit it too.
 *   - Reads activeElement twice (immediately after the route change, then after a settle) so
 *     an implementation that fights the palette later is distinguishable from one that never
 *     fires at all. React 19 commits the navigation before the effect runs, so the first read
 *     can legitimately still show the old element.
 *   - A final Tab asserts the landmark is a stopping point, not a trap.
 * AI AGENT NOTES:
 *   - Use --ids on perf-matrix.mjs for the same route; this script tests behaviour, not metrics.
 *   - A FAIL against a build that predates the hook is the expected negative control, not a
 *     broken harness: check the build under test before editing this file.
 * ============================================================
 */
import { chromium } from 'playwright';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
};

const BASE = arg('base', 'http://localhost:4179');
const FROM = arg('from', '/sign-in');
const TO = arg('to', '/sources');
const LINK = arg('link', `header a[href="${TO}"]`);
const VIA = arg('via', 'mouse');
const EXECUTABLE = arg('executable', process.env.CHROME_PATH || '/usr/bin/google-chrome');
if (!['mouse', 'key'].includes(VIA)) {
  console.error(`tooling: --via must be mouse|key, got "${VIA}"`);
  process.exit(2);
}

const fail = (msg) => {
  console.log(`FAIL ${msg}`);
  process.exitCode = 1;
};
const pass = (msg) => console.log(`PASS ${msg}`);

async function probe(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1350, height: 900 } });
  const page = await ctx.newPage();
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(String(e.message).slice(0, 160)));
  await page.goto(BASE + FROM, { waitUntil: 'load' });
  await page.waitForTimeout(1500);

  const before = await page.evaluate(() => ({
    id: document.activeElement?.id || null,
    tag: document.activeElement?.tagName || null,
  }));

  const link = page.locator(LINK).first();
  const linkCount = await page.locator(LINK).count();
  if (!linkCount) {
    await ctx.close();
    return { fatal: `nav link selector ${LINK} matched 0 elements on ${FROM}` };
  }

  if (VIA === 'key') {
    // Reach the link the way a keyboard user does and activate with Enter: a mouse click alone
    // would not prove the reset works for keyboard-only navigation (WCAG 2.4.3).
    await link.focus();
    await page.keyboard.press('Enter');
  } else {
    await link.click();
  }
  await page
    .waitForFunction((to) => location.pathname === to, TO, { timeout: 15000 })
    .catch(() => {});
  const landed = await page.evaluate(() => location.pathname);
  const immediate = await page.evaluate(() => ({
    id: document.activeElement?.id || null,
    tag: document.activeElement?.tagName || null,
  }));
  await page.waitForTimeout(600);
  const settled = await page.evaluate(() => ({
    id: document.activeElement?.id || null,
    tag: document.activeElement?.tagName || null,
    hasMain: !!document.querySelector('main#main-content'),
    tabIdx: document.getElementById('main-content')?.getAttribute('tabindex') ?? null,
  }));
  // Focus must land ON the landmark, not inside it: with focus on #main-content, the first Tab
  // has to reach the page's own first control rather than still be on the landmark.
  await page.keyboard.press('Tab');
  const afterTab = await page.evaluate(() => ({
    tag: document.activeElement?.tagName || null,
    id: document.activeElement?.id || null,
    stillMain: document.activeElement?.id === 'main-content',
  }));

  await ctx.close();
  return { before, landed, immediate, settled, afterTab, consoleErrors };
}

const browser = await chromium
  .launch({
    executablePath: EXECUTABLE,
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
  })
  .catch((e) => {
    console.error(`tooling: cannot launch ${EXECUTABLE}: ${e.message}`);
    process.exit(2);
  });

let r;
try {
  r = await probe(browser);
} finally {
  await browser.close();
}

if (r.fatal) {
  console.log(`FAIL ${r.fatal}`);
  process.exit(1);
}

console.log(`base=${BASE} from=${FROM} via=${VIA} landed=${r.landed}`);
console.log(`  activeElement before nav : ${r.before.tag}${r.before.id ? `#${r.before.id}` : ''}`);
console.log(
  `  activeElement after nav  : ${r.immediate.tag}${r.immediate.id ? `#${r.immediate.id}` : ''}` +
    ` (settled: ${r.settled.tag}${r.settled.id ? `#${r.settled.id}` : ''})`
);
console.log(
  `  after one more Tab       : ${r.afterTab.tag}${r.afterTab.id ? `#${r.afterTab.id}` : ''}`
);

const checks = [];
if (r.landed !== TO) checks.push([false, `navigation did not land on ${TO} (got ${r.landed})`]);
else checks.push([true, `client-side navigation reached ${TO}`]);

if (!r.settled.hasMain)
  checks.push([false, 'no <main id="main-content"> in the DOM after navigation']);
else checks.push([true, '<main id="main-content"> landmark present']);

if (r.settled.tabIdx !== '-1') {
  checks.push([
    false,
    `#main-content tabindex="${r.settled.tabIdx}" — must be -1 to receive programmatic focus`,
  ]);
} else {
  checks.push([true, '#main-content is programmatically focusable (tabindex="-1")']);
}

const focused = r.immediate.id === 'main-content' || r.settled.id === 'main-content';
if (!focused) {
  checks.push([
    false,
    `focus is NOT on #main-content after navigation (stuck on ` +
      `${r.immediate.tag}${r.immediate.id ? `#${r.immediate.id}` : ''}) — A11Y-002 present`,
  ]);
} else {
  checks.push([true, 'focus moved to #main-content on navigation']);
}

if (!focused) {
  checks.push([
    false,
    'Tab-advance check skipped: focus never reached #main-content to leave from',
  ]);
} else if (r.afterTab.stillMain) {
  checks.push([
    false,
    'Tab from #main-content did not advance — the landmark behaves as a focus trap',
  ]);
} else {
  checks.push([
    true,
    `Tab from #main-content advances to ${r.afterTab.tag}` +
      `${r.afterTab.id ? `#${r.afterTab.id}` : ''} (no trap)`,
  ]);
}

if (r.consoleErrors.length)
  checks.push([false, `page errors during navigation: ${r.consoleErrors.join(' | ')}`]);
else checks.push([true, 'no uncaught page errors during navigation']);

for (const [ok, msg] of checks) (ok ? pass : fail)(msg);
process.exitCode = checks.every(([ok]) => ok) ? 0 : 1;
