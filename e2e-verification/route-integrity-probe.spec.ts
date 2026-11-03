/**
 * ============================================================
 * FILE: e2e-verification/route-integrity-probe.spec.ts
 * PURPOSE:
 *   Probe the route behaviours that docs/qa/ROUTE_TEST_MATRIX.md
 *   lists as NOT VERIFIED: root alias redirects, wildcard
 *   catch-all, /app index destination, public parameterized deep
 *   links, guest-visible sidebar items whose routes require auth,
 *   mobile drawer navigation, and authenticated unknown-ID deep
 *   links.
 * RESPONSIBILITIES:
 *   - Navigate real browser sessions (guest + one standard-user
 *     sign-in) against the configured baseURL.
 *   - Record final pathname, heading, console errors, and failed
 *     HTTP responses per probe into /tmp/opencode JSON.
 *   - Use expect.soft so one deviation does not hide the rest.
 * ARCHITECTURE ROLE:
 *   Read-only QA harness. No application source is imported or
 *   modified; it drives the deployed SPA over HTTP.
 * KEY ELEMENTS:
 *   - records[] evidence buffer, watch(), probe()
 * DEPENDENCIES:
 *   - @playwright/test, ./helpers/auth, node:fs
 * DATA FLOW:
 *   Input: PLAYWRIGHT_BASE_URL (or config baseURL), DEV_TEST_USER_*
 *   Output: assertions + /tmp/opencode/route-integrity-probe.json
 * CHANGE NOTES:
 *   - Created 2026-11-03 for the route-matrix gap closure.
 *   - Guest probes never sign in; only the last test authenticates,
 *     to stay inside Firebase Auth rate limits.
 * AI AGENT NOTES:
 *   - Do not add assertions that a client guard proves backend denial;
 *     this harness measures routing only.
 *   - Keep every probe additive; deleting a probe loses evidence.
 * ============================================================
 */
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import { signInViaUi, SEEDED_ACCOUNTS } from './helpers/auth';

const OUT_DIR = '/tmp/opencode';
const OUT_FILE = `${OUT_DIR}/route-integrity-probe.json`;

type Record_ = {
  probe: string;
  requested: string;
  finalPath: string;
  heading: string;
  consoleErrors: string[];
  failedResponses: string[];
};

const records: Record_[] = [];

function watch(page: Page) {
  const consoleErrors: string[] = [];
  const failedResponses: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300));
  });
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message.slice(0, 300)}`));
  page.on('response', (r) => {
    if (r.status() >= 400) failedResponses.push(`${r.status()} ${r.url().slice(0, 160)}`);
  });
  return { consoleErrors, failedResponses };
}

async function probe(
  page: Page,
  requested: string,
  label: string,
): Promise<Record_> {
  const sink = watch(page);
  await page.goto(requested, { waitUntil: 'domcontentloaded', timeout: 45000 });
  // Client-side redirects settle after the auth listener fires.
  await page.waitForTimeout(1800);
  const heading = await page
    .locator('h1, h2')
    .first()
    .textContent({ timeout: 2000 })
    .catch(() => '');
  const rec: Record_ = {
    probe: label,
    requested,
    finalPath: new URL(page.url()).pathname,
    heading: (heading ?? '').trim().slice(0, 120),
    consoleErrors: sink.consoleErrors,
    failedResponses: sink.failedResponses,
  };
  records.push(rec);
  return rec;
}

test.describe.configure({ mode: 'serial' });

test.afterAll(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(records, null, 2));
});

test('guest: root admin aliases redirect to canonical app paths (auth-gated)', async ({ page }) => {
  for (const alias of [
    '/admin-dashboard',
    '/admin-tenants',
    '/admin-users',
    '/admin-roles',
    '/admin-impersonation-logs',
  ]) {
    const rec = await probe(page, alias, `alias ${alias}`);
    // Alias -> /app/<same> -> RequireAuth -> /sign-in for a guest.
    expect.soft(rec.finalPath, `${alias} should not stay on the alias`).not.toBe(alias);
    expect.soft(rec.finalPath, `${alias} guest should reach /sign-in`).toBe('/sign-in');
  }
});

test('guest: public aliases and wildcard catch-all resolve', async ({ page }) => {
  const signin = await probe(page, '/signin', 'alias /signin');
  expect.soft(signin.finalPath).toBe('/sign-in');

  const signup = await probe(page, '/signup', 'alias /signup');
  expect.soft(signup.finalPath).toBe('/sign-up');

  const unknown = await probe(page, '/definitely-not-a-route-qa-2026', 'wildcard unknown');
  expect.soft(unknown.finalPath, 'unknown URL should fall back to landing').toBe('/');
});

test('guest: /app index redirect destination', async ({ page }) => {
  const rec = await probe(page, '/app', 'app index');
  // IndexRedirect: guest/standard -> map.
  expect.soft(rec.finalPath, '/app guest destination').toBe('/app/map');
});

test('guest: public parameterized deep links do not crash', async ({ page }) => {
  const source = await probe(page, '/sources/qa-unknown-source-id', 'deep link /sources/:id');
  expect.soft(source.finalPath).toBe('/sources/qa-unknown-source-id');
  expect
    .soft(source.consoleErrors.filter((e) => /unhandled|pageerror/i.test(e)).length)
    .toBe(0);

  const seal = await probe(page, '/verify/QA-UNKNOWN-SEAL', 'deep link /verify/:sealId');
  expect.soft(seal.finalPath).toBe('/verify/QA-UNKNOWN-SEAL');
  expect
    .soft(seal.consoleErrors.filter((e) => /unhandled|pageerror/i.test(e)).length)
    .toBe(0);
});

test('guest mobile: sidebar exposes auth-required items as unlocked', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app/map', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(2000);

  await page.getByRole('button', { name: 'Open portal navigation' }).click();
  const drawer = page.getByRole('navigation', { name: 'Sidebar Navigation' });
  await expect(drawer).toBeVisible();

  const explorer = drawer.getByRole('link', { name: /3D Explorer/i });
  await expect(explorer).toBeVisible();
  const href = await explorer.getAttribute('href');
  const rec1: Record_ = {
    probe: 'guest drawer: 3D Explorer link',
    requested: '/app/map',
    finalPath: new URL(page.url()).pathname,
    heading: `href=${href}`,
    consoleErrors: [],
    failedResponses: [],
  };
  records.push(rec1);
  // public:true in CollapsibleSidebar.tsx means the guest link is live.
  expect.soft(href, 'guest sees 3D Explorer as a real link').not.toBe('#');

  await explorer.click();
  await page.waitForTimeout(1800);
  const rec2: Record_ = {
    probe: 'guest drawer: 3D Explorer destination',
    requested: '/app/map',
    finalPath: new URL(page.url()).pathname,
    heading: '',
    consoleErrors: [],
    failedResponses: [],
  };
  records.push(rec2);
  // Route element wraps Map3DPage in RequireAuth (src/App.tsx:255-263).
  expect
    .soft(rec2.finalPath, 'guest 3D Explorer lands on sign-in (nav/route mismatch)')
    .toBe('/sign-in');
});

test('standard user: unknown-ID deep links resolve without crash', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await signInViaUi(page, SEEDED_ACCOUNTS.standard_user);

  for (const path of [
    '/app/parcel/QA-UNKNOWN-PARCEL',
    '/app/areas/QA-UNKNOWN-AREA',
    '/app/projects/QA-UNKNOWN-PROJECT',
  ]) {
    const rec = await probe(page, path, `auth deep link ${path}`);
    expect.soft(rec.finalPath, `${path} should keep its URL`).toBe(path);
    expect
      .soft(rec.consoleErrors.filter((e) => /unhandled|pageerror/i.test(e)).length, `${path} unhandled errors`)
      .toBe(0);
  }

  // Role-gated parameterized routes: standard user must be denied client-side.
  for (const path of ['/app/team/QA-UNKNOWN-UID/edit', '/app/roles/QA-UNKNOWN-ROLE/edit']) {
    const rec = await probe(page, path, `role-gated deep link ${path}`);
    expect.soft(rec.finalPath, `${path} should keep its URL`).toBe(path);
    expect
      .soft(rec.heading, `${path} should show the client denial state`)
      .toMatch(/access restricted|not authorized|permission/i);
  }
});
