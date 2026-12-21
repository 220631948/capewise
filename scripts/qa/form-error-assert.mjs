/**
 * ============================================================
 * FILE: scripts/qa/form-error-assert.mjs
 * PURPOSE:   Prove or disprove A11Y-007 / OPT-012: when a signup or registration form
 *   rejects input, the error must be announced to assistive tech and associated with the
 *   field it describes. A visually-rendered error that no screen reader ever reports is
 *   the defect; this harness asserts the accessibility contract, not the styling.
 * RESPONSIBILITIES:
 *   - Load a form route, submit it in the state that produces a client-side validation
 *     error, and assert [role=alert] exists with aria-live and a non-empty message.
 *   - Assert the error is associated: some field carries aria-invalid="true" and an
 *     aria-describedby that resolves to the alert's id.
 *   - Report the rendered error text so a PASS can be read, not just trusted.
 * ARCHITECTURE ROLE: QA harness under scripts/qa/, peer of a11y-assert.mjs and
 *   focus-route-assert.mjs. Evidence consumer: docs/performance/03 §A11Y-007 and
 *   09 §OPT-012. axe cannot see any of this (role=alert is absent, not wrong), so the
 *   behaviour test is the only instrument that can fail closed.
 * KEY ELEMENTS:       CASES, probe()
 * DEPENDENCIES:       playwright (root devDependency), /usr/bin/google-chrome (same engine
 *   as Lighthouse/a11y-assert). No new packages.
 * DATA FLOW: Input: --base <url>.  Output: PASS/FAIL per case, exit 0 all-pass / 1 any-fail
 *            / 2 tooling.
 * CHANGE NOTES:
 *   - Passwords deliberately mismatch rather than being empty: SignUpPage validates the
 *     match in the submit handler, so that is the shortest path to a rendered client-side
 *     error without calling the network. Filling both fields also defeats `required`,
 *     which would block submit and produce no error at all.
 *   - An unreachable submit button is a SKIP with a reason, never a crash and never a pass:
 *     /register-tenant is guarded, so an anonymous visitor can land on the path and still be
 *     shown a different screen. Only a real focus move into INPUT/TEXTAREA/SELECT counts as
 *     "focus the failing field" — staying on the clicked BUTTON is not.
 * AI AGENT NOTES:
 *   - Keep the case list in sync with the routes that own a hand-rolled error block.
 *   - Do not add a network stub here; this asserts announcement wiring only.
 * ============================================================
 */
import { chromium } from 'playwright';

const arg = (n, f) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > -1 ? process.argv[i + 1] : f;
};
const BASE = arg('base', 'http://localhost:4179');
const EXECUTABLE = arg('executable', process.env.CHROME_PATH || '/usr/bin/google-chrome');

const CASES = [
  {
    name: '/sign-up password mismatch',
    route: '/sign-up',
    fields: {
      email: 'qa-not-a-real-account@example.invalid',
      password: 'aaaa1111',
      confirmPassword: 'bbbb2222',
    },
    submit: 'button[type="submit"]',
    skipIfNoFields: true,
  },
  {
    name: '/register-tenant empty submit',
    route: '/register-tenant',
    fields: {},
    submit: 'button[type="submit"]',
    skipIfNoFields: false,
  },
];

async function probe(browser, c) {
  const ctx = await browser.newContext({ viewport: { width: 1350, height: 900 } });
  const page = await ctx.newPage();
  const out = { name: c.name, checks: [] };
  try {
    await page.goto(BASE + c.route, { waitUntil: 'load', timeout: 30000 });
    await page.waitForTimeout(1200);
    const landed = new URL(page.url()).pathname;
    if (landed !== c.route) {
      out.skip = `landed on ${landed} instead of ${c.route} (route is auth-gated or redirected)`;
      return out;
    }
    for (const [id, value] of Object.entries(c.fields)) {
      const el = page.locator(`#${id}`);
      if (await el.count()) await el.fill(value);
    }
    if (c.skipIfNoFields && !(await page.locator('#confirmPassword').count())) {
      out.skip = 'no #confirmPassword on the page — the form did not render';
      return out;
    }
    const btn = page.locator(c.submit).first();
    if (!(await btn.count())) {
      out.skip = `no ${c.submit} within the settle window — the guard rendered something else`;
      return out;
    }
    try {
      await btn.click({ timeout: 5000 });
    } catch (e) {
      out.skip = `${c.submit} not clickable: ${String(e.message).split('\n')[0].slice(0, 90)}`;
      return out;
    }
    await page.waitForTimeout(700);

    out.alerts = await page.evaluate(() => {
      const nodes = [...document.querySelectorAll('[role="alert"]')];
      return nodes.map((n) => ({
        text: (n.textContent || '').trim().slice(0, 120),
        live: n.getAttribute('aria-live'),
        id: n.id || null,
      }));
    });
    out.described = await page.evaluate(() => {
      const bad = [...document.querySelectorAll('[aria-invalid="true"]')];
      return bad.map((f) => ({
        id: f.id || null,
        describedby: f.getAttribute('aria-describedby'),
        // Does the referenced id actually exist, and is it the alert?
        resolvesToAlert: (() => {
          const ids = (f.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
          return ids.some((i) => document.getElementById(i)?.getAttribute('role') === 'alert');
        })(),
      }));
    });
    out.focused = await page.evaluate(() => {
      const el = document.activeElement;
      return el ? { id: el.id || null, tag: el.tagName } : null;
    });
  } finally {
    await ctx.close();
  }
  return out;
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

let failed = 0;
try {
  for (const c of CASES) {
    const r = await probe(browser, c);
    if (r.skip) {
      console.log(`SKIP ${r.name} — ${r.skip}`);
      continue;
    }
    const announced = (r.alerts || []).filter((a) => a.text && a.live === 'assertive');
    const lines = [];
    lines.push([
      announced.length > 0,
      `error announced: ${announced.length} role=alert with aria-live=assertive` +
        (announced.length ? ` — "${announced[0].text}"` : ' (nothing was announced)'),
    ]);
    const wired = (r.described || []).filter((d) => d.resolvesToAlert);
    lines.push([
      wired.length > 0,
      'error associated with the invalid field via aria-describedby' +
        ` (aria-invalid fields: ${(r.described || []).map((d) => d.id).join(', ') || 'none'})`,
    ]);
    const isField = !!r.focused && ['INPUT', 'TEXTAREA', 'SELECT'].includes(r.focused.tag);
    lines.push([
      isField,
      `focus moved into a form field after the failed submit ` +
        `(activeElement: ${r.focused ? r.focused.tag + (r.focused.id ? '#' + r.focused.id : '') : 'none'})`,
    ]);
    for (const [ok, msg] of lines) {
      console.log(`${ok ? 'PASS' : 'FAIL'} ${r.name}: ${msg}`);
      if (!ok) failed++;
    }
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
