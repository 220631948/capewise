#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/solar-report-smoke.mjs
 * PURPOSE:
 *   OPT-IN end-to-end smoke for the PBI-050 solar report endpoints against
 *   real Firebase emulators. Signs a throwaway user into the Auth emulator,
 *   then hits the running Express API with a real Bearer token so the full
 *   chain (token verification -> handler -> seal-store write) is exercised.
 *
 *   This script is NOT part of `npm run test:quality` and never runs in CI by
 *   default. Run it manually when changing auth wiring, the seal store, or the
 *   solar routes.
 *
 * HOW TO RUN (three terminals):
 *   1. Emulators (Auth 9099, Firestore 18080 — ports from firebase.json):
 *        npx firebase emulators:start --only auth,firestore
 *   2. API pointed at the emulators (firebase-admin reads these env vars):
 *        FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
 *        FIRESTORE_EMULATOR_HOST=127.0.0.1:18080 \
 *        npx tsx server.ts
 *   3. Smoke:
 *        node scripts/qa/solar-report-smoke.mjs
 *
 *   Overrides: SOLAR_SMOKE_API_BASE (default http://127.0.0.1:3000),
 *   SOLAR_SMOKE_EMAIL, SOLAR_SMOKE_PASSWORD.
 *
 * RESPONSIBILITIES:
 *   - Fail loudly (never silently skip) when the Auth or Firestore emulator,
 *     or the API, is not reachable.
 *   - Create-or-sign-in a test user and obtain a real ID token.
 *   - POST a SEALED dossier with the token; assert non-401 and a seal record.
 *   - GET tariff staleness with the same token; assert the documented shape.
 *
 * ARCHITECTURE ROLE:
 *   Manual verification aid alongside scripts/pbi050.solarReportRoutes.test.ts
 *   (in-process, no emulator). Registered by the orchestrator as
 *   `test:smoke:solar`; deliberately absent from test:quality.
 *
 * KEY ELEMENTS:
 *   - fail(): actionable, non-zero exit.
 *   - probeReachable(): emulator/API reachability gate.
 *   - getEmulatorIdToken(): Auth emulator REST sign-up/sign-in.
 *
 * DEPENDENCIES:
 *   - Node 22+ global fetch, node:buffer
 *   - Firebase Auth + Firestore emulators, running Express API
 *
 * DATA FLOW:
 *   Input:  env vars above; emulator state.
 *   Output: stdout step log; exit 0 on pass, exit 1 with instructions on fail.
 *
 * CHANGE NOTES:
 *   - Authored for PBI-050 verification wiring (2026-11-04).
 *   - Uses the identitytoolkit REST surface, not firebase-admin, so the smoke
 *     holds no service-account credentials.
 *
 * AI AGENT NOTES:
 *   - Never add this to test:quality or to a CI job that lacks emulators.
 *   - Do not weaken the emulator gate into a skip; a skipped smoke is a lie.
 * ============================================================
 */

import { Buffer } from 'node:buffer';

const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:18080';
const API_BASE = (process.env.SOLAR_SMOKE_API_BASE || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const EMAIL = process.env.SOLAR_SMOKE_EMAIL || 'solar-smoke@example.test';
const PASSWORD = process.env.SOLAR_SMOKE_PASSWORD || 'solar-smoke-password';

const FAILURE_HINTS = [
  'Start the emulators:  npx firebase emulators:start --only auth,firestore',
  'Start the API with:   FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 FIRESTORE_EMULATOR_HOST=127.0.0.1:18080 npx tsx server.ts',
  'Then re-run:          node scripts/qa/solar-report-smoke.mjs',
];

function fail(title, detail, hints = FAILURE_HINTS) {
  console.error(`\n✖ SOLAR SMOKE FAILED: ${title}`);
  if (detail) console.error(`  ${detail}`);
  for (const hint of hints) console.error(`  → ${hint}`);
  process.exit(1);
}

function pass(message) {
  console.log(`✔ ${message}`);
}

async function probeReachable(url, label) {
  try {
    await fetch(url, { signal: AbortSignal.timeout(3000) });
    return;
  } catch (err) {
    fail(`${label} is not reachable at ${url}`, String(err?.message || err));
  }
}

async function getEmulatorIdToken() {
  const key = 'fake-api-key';
  const signUpUrl = `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${key}`;
  const body = JSON.stringify({ email: EMAIL, password: PASSWORD, returnSecureToken: true });
  const headers = { 'content-type': 'application/json' };

  let res = await fetch(signUpUrl, { method: 'POST', headers, body });
  let json = await res.json().catch(() => ({}));

  if (!res.ok && String(json?.error?.message || '').startsWith('EMAIL_EXISTS')) {
    const signInUrl = `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${key}`;
    res = await fetch(signInUrl, { method: 'POST', headers, body });
    json = await res.json().catch(() => ({}));
  }

  if (!res.ok || !json?.idToken) {
    fail(
      'Auth emulator sign-in failed',
      `HTTP ${res.status} ${JSON.stringify(json).slice(0, 400)}`,
      ['Check the Auth emulator log for rule or API-key errors, then retry.']
    );
  }
  return json.idToken;
}

async function main() {
  console.log('Solar report emulator smoke (opt-in)');
  console.log(`  auth=${AUTH_HOST}  firestore=${FIRESTORE_HOST}  api=${API_BASE}\n`);

  await probeReachable(`http://${AUTH_HOST}/`, 'Firebase Auth emulator');
  pass(`Auth emulator reachable at ${AUTH_HOST}`);

  await probeReachable(`http://${FIRESTORE_HOST}/`, 'Firestore emulator (needed for the SEALED seal write)');
  pass(`Firestore emulator reachable at ${FIRESTORE_HOST}`);

  await probeReachable(`${API_BASE}/api/health`, 'CapeWise API');
  pass(`API reachable at ${API_BASE}`);

  const idToken = await getEmulatorIdToken();
  pass(`Obtained ID token for ${EMAIL}`);

  const dossierRes = await fetch(`${API_BASE}/api/solar/reports/dossier`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${idToken}` },
    body: JSON.stringify({
      siteId: 'smoke-site-1',
      pv: { systemCapacityKwp: 5.0, derateFactor: 0.85 },
      coordinates: [18.4241, -33.9249],
      systemCapexZar: 140_000,
      solarRadiationKwhM2Year: 1895,
      mainCircuitBreakerRatingKva: 13.8,
      tier: 'SEALED',
    }),
  });

  const dossierBody = await dossierRes.json().catch(() => ({}));

  if (dossierRes.status === 401) {
    fail(
      'POST /api/solar/reports/dossier rejected the emulator bearer token (401)',
      JSON.stringify(dossierBody).slice(0, 400),
      [
        'The API must run with FIREBASE_AUTH_EMULATOR_HOST pointing at the same Auth emulator.',
        ...FAILURE_HINTS,
      ]
    );
  }
  if (!dossierRes.ok || dossierBody?.status !== 'ok') {
    fail(
      `POST /api/solar/reports/dossier returned HTTP ${dossierRes.status}`,
      JSON.stringify(dossierBody).slice(0, 400)
    );
  }
  if (dossierBody.isSealed !== true || !dossierBody.sealRecord?.shortCode) {
    fail('SEALED dossier response is missing the seal record', JSON.stringify(dossierBody).slice(0, 400));
  }

  const pdfBytes = Buffer.from(String(dossierBody.pdfBase64 || ''), 'base64');
  const magic = pdfBytes.subarray(0, 5).toString('latin1');
  if (magic !== '%PDF-') fail(`Dossier payload is not a PDF (magic="${magic}")`);
  pass(`Dossier sealed: ${dossierBody.sealRecord.shortCode}, ${pdfBytes.length} PDF bytes`);

  const stalenessRes = await fetch(`${API_BASE}/api/solar/tariffs/staleness`, {
    headers: { authorization: `Bearer ${idToken}` },
  });
  const stalenessBody = await stalenessRes.json().catch(() => ({}));

  if (stalenessRes.status === 401) {
    fail('GET /api/solar/tariffs/staleness rejected the emulator bearer token (401)');
  }
  if (!stalenessRes.ok || stalenessBody?.status !== 'ok') {
    fail(
      `GET /api/solar/tariffs/staleness returned HTTP ${stalenessRes.status}`,
      JSON.stringify(stalenessBody).slice(0, 400)
    );
  }
  if (!Array.isArray(stalenessBody.warnings) || typeof stalenessBody.warningCount !== 'number') {
    fail('Staleness response is missing warnings/warningCount', JSON.stringify(stalenessBody).slice(0, 400));
  }
  pass(`Staleness checkedAt=${stalenessBody.checkedAt}, warnings=${stalenessBody.warningCount}`);

  console.log('\n✔ SOLAR SMOKE PASSED (auth + dossier seal + staleness)');
}

main().catch((err) => {
  fail('Unexpected error', err?.stack || String(err));
});
