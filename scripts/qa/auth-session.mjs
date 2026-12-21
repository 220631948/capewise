#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/auth-session.mjs
 * PURPOSE:   Establish and verify a reusable authenticated browser profile for the
 *   docs/performance/ audit, so the 39 auth-guarded inventory rows can be measured
 *   at all (01 §6). It is deliberately credential-blind: it reads a fixture from the
 *   environment and never writes, prints, or copies the credential anywhere.
 * RESPONSIBILITIES:
 *   - --login: sign in at /sign-in inside a persistent Chromium profile.
 *   - --verify: prove the profile still holds a live session, without credentials.
 *   - Write .qa/session.json (paths and outcome only) as the handoff to perf-matrix.
 * ARCHITECTURE ROLE: QA harness under scripts/qa/. Consumed by
 *   scripts/qa/perf-matrix.mjs via --profile, and by scripts/qa/a11y-assert.mjs.
 * KEY ELEMENTS:       login(), verify(), PROFILE, SESSION_FILE
 * DEPENDENCIES:       @playwright/test (devDep), env QA_AUTH_EMAIL / QA_AUTH_PASSWORD
 *   (gitignored, supplied by the operator — this script never invents them),
 *   env QA_BASE_URL (default http://127.0.0.1:4173).
 * DATA FLOW: Input: credentials in the environment.  Output: .qa/profile/ (IndexedDB +
 *   cookies) and .qa/session.json; stdout reports paths and the landed pathname only.
 * CHANGE NOTES:
 *   - A persistent user-data-dir is used instead of Playwright storageState because
 *     Firebase Auth keeps the refresh token in IndexedDB, which storageState does not
 *     capture; a cookie-only replay lands on /sign-in and would quietly benchmark the
 *     wrong page (PERF-00A is exactly that failure).
 *   - --login aborts with exit 3 when the fixture env vars are absent rather than
 *     creating an account: signing up would write a real document to live Firestore.
 *   - Only GET-rendered surfaces are visited. No save/bookmark/draw flow is exercised,
 *     so a benchmark run cannot mutate tenant data.
 * AI AGENT NOTES:
 *   - Never commit .qa/ (gitignored) and never copy .qa/profile into docs/ or
 *     artifacts/ — it contains a live session token in IndexedDB.
 *   - The test account must be a read-only fixture. Do not point this at a real user.
 * ============================================================
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
}

const MODE = process.argv.includes('--verify') ? 'verify' : 'login';
const BASE = process.env.QA_BASE_URL || 'http://127.0.0.1:4173';
const PROFILE = path.resolve(arg('profile', '.qa/profile'));
const SESSION_FILE = path.resolve(arg('session', '.qa/session.json'));
const PROBE = arg('probe', `${BASE}/app/dashboard`);
const EMAIL = process.env.QA_AUTH_EMAIL;
const SECRET = process.env.QA_AUTH_PASSWORD;

fs.mkdirSync(path.dirname(PROFILE), { recursive: true });

function writeSession(obj) {
  fs.writeFileSync(SESSION_FILE, JSON.stringify({ ...obj, at: new Date().toISOString() }, null, 1));
  console.log(`wrote ${SESSION_FILE}`);
}

function systemChrome() {
  for (const p of [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ]) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}
// Same reason as a11y-assert.mjs: the Playwright browser build for 1.63 is not
// installed here, and the audit's Lighthouse runs use system Chrome anyway.
const EXECUTABLE = arg('executablePath', '') || process.env.QA_CHROME_PATH || systemChrome();

async function withContext(fn) {
  let ctx;
  try {
    ctx = await chromium.launchPersistentContext(PROFILE, {
      executablePath: EXECUTABLE || undefined,
      viewport: { width: 1350, height: 900 },
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
  } catch (e) {
    console.error(
      `ERROR (exit 2): cannot launch a browser (${EXECUTABLE || 'playwright bundled chromium'}). ` +
        `Install with \`npx playwright install chromium\` or pass --executablePath. Detail: ${e.message.split('\n')[0]}`
    );
    process.exit(2);
  }
  try {
    return await fn(ctx);
  } finally {
    await ctx.close();
  }
}

if (MODE === 'login') {
  if (!EMAIL || !SECRET) {
    console.error(
      'ABORT (exit 3): QA_AUTH_EMAIL / QA_AUTH_PASSWORD are not set. ' +
        'This harness will not create an account, because sign-up writes a real document to ' +
        'live Firestore. Supply a read-only fixture account in the environment instead.'
    );
    process.exit(3);
  }
  const outcome = await withContext(async (ctx) => {
    const page = await ctx.newPage();
    await page.goto(`${BASE}/sign-in`, { waitUntil: 'networkidle', timeout: 60000 });
    await page.fill('#email', EMAIL);
    await page.fill('#password', SECRET);
    await page.click('button[type="submit"]');
    await page
      .waitForURL((u) => new URL(u.href).pathname.startsWith('/app/'), { timeout: 45000 })
      .catch(() => {});
    const landed = new URL(page.url()).pathname;
    // The auth-error alert is the only reliable in-DOM signal that the credential was
    // rejected; a stuck spinner is reported as landed='/sign-in' plus alert text length.
    const alert = await page
      .locator('[role="alert"]')
      .first()
      .textContent()
      .catch(() => null);
    return { landed, alertSeen: Boolean(alert) };
  });
  if (!outcome.landed.startsWith('/app/')) {
    console.error(
      `FAILED (exit 4): still at ${outcome.landed} — the fixture credential was rejected` +
        `${outcome.alertSeen ? ' (an error alert was rendered)' : ' (no error alert rendered — check the server is reachable)'}.`
    );
    process.exit(4);
  }
  writeSession({ base: BASE, profile: PROFILE, landedPath: outcome.landed, mode: 'login' });
  console.log(`session live in ${PROFILE}; landed at ${outcome.landed}`);
  console.log(
    'next: node scripts/qa/perf-matrix.mjs --tag baseline-auth --profile .qa/profile ...'
  );
  process.exit(0);
}

const outcome = await withContext(async (ctx) => {
  const page = await ctx.newPage();
  await page.goto(PROBE, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(3000);
  return new URL(page.url()).pathname;
});
const live = outcome !== '/sign-in' && !outcome.endsWith('/sign-in');
console.log(`${PROBE} → ${outcome} : session ${live ? 'LIVE' : 'EXPIRED (redirected to sign-in)'}`);
if (!live) {
  writeSession({ base: BASE, profile: PROFILE, landedPath: outcome, mode: 'verify', live: false });
  process.exit(5);
}
writeSession({ base: BASE, profile: PROFILE, landedPath: outcome, mode: 'verify', live: true });
process.exit(0);
