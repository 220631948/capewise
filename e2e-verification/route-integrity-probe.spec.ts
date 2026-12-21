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
import { signInViaUi } from './helpers/auth';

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

async function probe(page: Page, requested: string, label: string): Promise<Record_> {
  const sink = watch(page);
  await page.goto(requested, { waitUntil: 'domcontentloaded', timeout: 45000 });
  // Client-side redirects settle after the auth listener fires.
  await page.waitForTimeout(3000);
  const heading = await page
    .locator('h1, h2, [role="alert"]')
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
  // QA-F-006 / ADR-QA-013: unknown paths render a 404, not a landing redirect.
  expect
    .soft(unknown.finalPath, 'unknown URL keeps its path')
    .toBe('/definitely-not-a-route-qa-2026');
  expect.soft(unknown.heading, 'unknown URL shows the 404 heading').toMatch(/page not found/i);
});

test('guest: /app index redirect destination', async ({ page }) => {
  const rec = await probe(page, '/app', 'app index');
  // IndexRedirect: guest/standard -> map.
  expect.soft(rec.finalPath, '/app guest destination').toBe('/app/map');
});

test('guest: browser history after redirects', async ({ page }) => {
  // Alias uses <Navigate replace>, so back must not return to the alias.
  await page.goto('/signin', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(1500);
  await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(1200);
  const afterAliasBack = new URL(page.url()).pathname;
  records.push({
    probe: 'history: back after /signin alias',
    requested: '/signin',
    finalPath: afterAliasBack,
    heading: '',
    consoleErrors: [],
    failedResponses: [],
  });
  expect.soft(afterAliasBack, 'back must not restore the replaced alias').not.toBe('/signin');

  // RequireAuth uses <Navigate> without replace: measure whether back traps the user.
  await page.goto('/app/map', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(1500);
  await page.goto('/app/dashboard', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(1800);
  const deniedPath = new URL(page.url()).pathname;
  await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(1800);
  const afterProtectedBack = new URL(page.url()).pathname;
  records.push({
    probe: 'history: back after protected-route redirect',
    requested: '/app/dashboard',
    finalPath: `${deniedPath} -> back -> ${afterProtectedBack}`,
    heading: '',
    consoleErrors: [],
    failedResponses: [],
  });
  // Expected: back returns to /app/map (the previous page), not a redirect loop.
  expect
    .soft(afterProtectedBack, 'back from sign-in should return to the previous page')
    .toBe('/app/map');
});

test('guest: public parameterized deep links do not crash', async ({ page }) => {
  const source = await probe(page, '/sources/qa-unknown-source-id', 'deep link /sources/:id');
  expect.soft(source.finalPath).toBe('/sources/qa-unknown-source-id');
  expect.soft(source.consoleErrors.filter((e) => /unhandled|pageerror/i.test(e)).length).toBe(0);

  const seal = await probe(page, '/verify/QA-UNKNOWN-SEAL', 'deep link /verify/:sealId');
  expect.soft(seal.finalPath).toBe('/verify/QA-UNKNOWN-SEAL');
  expect.soft(seal.consoleErrors.filter((e) => /unhandled|pageerror/i.test(e)).length).toBe(0);
});

test('guest mobile: nav lock state matches route guards', async ({ page }) => {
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
  // ADR-QA-014: map3d is guest-capable, so the guest link stays live.
  expect.soft(href, 'guest sees 3D Explorer as a real link').toBe('/app/map3d');

  await explorer.click();
  await page.waitForTimeout(2500);
  const rec2: Record_ = {
    probe: 'guest drawer: 3D Explorer destination',
    requested: '/app/map',
    finalPath: new URL(page.url()).pathname,
    heading: '',
    consoleErrors: [],
    failedResponses: [],
  };
  records.push(rec2);
  // Route sits outside TenantAuthGuard (src/App.tsx:243-253).
  expect.soft(rec2.finalPath, 'guest 3D Explorer opens the route').toBe('/app/map3d');

  // ADR-QA-015: Analytics stays locked — its only data path, POST
  // /api/analytics/bigquery, is admin-gated at server.ts:6080.
  await page.goto('/app/map', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Open portal navigation' }).click();
  // Market Analytics lives in the collapsed 'pipelines' group.
  await page.getByRole('button', { name: /Toggle Pipelines & Work section/i }).click();
  const analytics = page
    .getByRole('navigation', { name: 'Sidebar Navigation' })
    .getByRole('link', { name: /Market Analytics/i })
    .first();
  await expect(analytics).toBeVisible({ timeout: 5000 });
  const analyticsHref = await analytics.getAttribute('href');
  const analyticsTitle = await analytics.getAttribute('title');
  records.push({
    probe: 'guest drawer: Market Analytics lock state',
    requested: '/app/map',
    finalPath: new URL(page.url()).pathname,
    heading: `href=${analyticsHref} title=${analyticsTitle}`,
    consoleErrors: [],
    failedResponses: [],
  });
  // ADR-QA-015: guest Market Analytics is not a live destination — its API is
  // admin-gated at server.ts:6080.
  expect
    .soft(analyticsHref, 'guest Market Analytics is not a live destination')
    .not.toBe('/app/analytics');
  expect
    .soft(analyticsTitle, 'guest Market Analytics is marked sign-in required')
    .toBe('Sign in required');
});

test('standard user: unknown-ID deep links resolve without crash', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await signInViaUi(page, 'standard_user');

  for (const path of [
    '/app/parcel/QA-UNKNOWN-PARCEL',
    '/app/areas/QA-UNKNOWN-AREA',
    '/app/projects/QA-UNKNOWN-PROJECT',
  ]) {
    const rec = await probe(page, path, `auth deep link ${path}`);
    const slug = path.replace(/[^a-z0-9]+/gi, '-');
    await page
      .screenshot({ path: `${OUT_DIR}/deep-link${slug}.png`, fullPage: false })
      .catch(() => {});
    expect.soft(rec.finalPath, `${path} should keep its URL`).toBe(path);
    expect
      .soft(
        rec.consoleErrors.filter((e) => /unhandled|pageerror/i.test(e)).length,
        `${path} unhandled errors`
      )
      .toBe(0);
  }

  // QA-F-001: an unknown parcel ID must never be presented as a live record.
  // The failed upstream lookup takes ~60s to settle (QA-F-009), so this probe
  // asserts the invariant (no fabricated live claim) rather than the end state.
  await page.goto('/app/parcel/QA-UNKNOWN-PARCEL', {
    waitUntil: 'domcontentloaded',
    timeout: 45000,
  });
  await page.waitForTimeout(6000);
  const bodyText =
    (await page
      .locator('body')
      .innerText()
      .catch(() => '')) || '';
  records.push({
    probe: 'QA-F-001: unknown parcel presentation',
    requested: '/app/parcel/QA-UNKNOWN-PARCEL',
    finalPath: new URL(page.url()).pathname,
    heading: bodyText.replace(/\s+/g, ' ').slice(0, 200),
    consoleErrors: [],
    failedResponses: [],
  });
  expect.soft(bodyText, 'unknown parcel must not claim a live record').not.toMatch(/LIVE RECORD/);
  expect.soft(bodyText, 'unknown parcel must not fabricate an ERF number').not.toMatch(/ERF \d+/);
  // The end state ("could not be found") only appears after the upstream retry
  // ladder finishes (~60s, QA-F-009); this probe bounds itself to the invariant.
  expect.soft(bodyText, 'unknown parcel page mounted').toMatch(/Parcel/);

  // Role-gated parameterized routes: standard user must be denied client-side.
  for (const path of ['/app/team/QA-UNKNOWN-UID/edit', '/app/roles/QA-UNKNOWN-ROLE/edit']) {
    const rec = await probe(page, path, `role-gated deep link ${path}`);
    expect.soft(rec.finalPath, `${path} should keep its URL`).toBe(path);
    expect
      .soft(rec.heading, `${path} should show the client denial state`)
      .toMatch(/access restricted|not authorized|permission/i);
  }
});
