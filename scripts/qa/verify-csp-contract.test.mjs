/**
 * ============================================================
 * FILE: scripts/qa/verify-csp-contract.test.mjs
 * PURPOSE:
 *   Guards the Content-Security-Policy contract shared by Firebase Hosting
 *   (firebase.json) and the Express server (server.ts). A policy that drifts
 *   between the two, or loses an origin the SPA actually calls, breaks the app
 *   in production while both deploys still report success.
 *
 * RESPONSIBILITIES:
 *   - Assert both files define a CSP for the SPA
 *   - Assert the directive sets are identical
 *   - Assert the origins the browser genuinely contacts are allowed
 *
 * ARCHITECTURE ROLE:
 *   Wired into `test:quality` (CI validate job).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs
 *
 * DATA FLOW: Input: firebase.json + server.ts  Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-11-09: Created after a live deploy shipped a CSP missing the API,
 *     ArcGIS and Sentry origins, producing 1113 console violations.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function hostedPolicy() {
  const config = JSON.parse(readFileSync(resolve(ROOT, 'firebase.json'), 'utf8'));
  const header = config.hosting.headers
    .find((entry) => entry.source === '/**')
    ?.headers.find((h) => h.key === 'Content-Security-Policy');
  return header?.value;
}

function serverPolicy() {
  const source = readFileSync(resolve(ROOT, 'server.ts'), 'utf8');
  const block = source.match(/'Content-Security-Policy',([\s\S]*?)\n\s*\);/)?.[1];
  if (!block) return undefined;
  return [...block.matchAll(/"([^"]*)"/g)].map((m) => m[1]).join('');
}

function directives(policy) {
  return new Map(
    policy
      .split(';')
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => {
        const [name, ...values] = entry.split(/\s+/);
        return [name, values];
      }),
  );
}

test('firebase.json and server.ts define the same CSP', () => {
  const hosted = hostedPolicy();
  const server = serverPolicy();
  assert.ok(hosted, 'firebase.json is missing the SPA Content-Security-Policy header');
  assert.ok(server, 'server.ts is missing the Content-Security-Policy header');
  assert.deepEqual(directives(hosted), directives(server));
});

test('CSP allows every origin the SPA contacts at runtime', () => {
  const policy = directives(hostedPolicy());
  const connect = new Set(policy.get('connect-src'));

  // Exact origins observed in live traffic or required by the backend.
  for (const origin of [
    'https://capewise-fd-dev-api.azurewebsites.net',
    'https://*.googleapis.com',
    'https://*.arcgis.com',
    'https://*.arcgisonline.com',
    'https://*.sentry.io',
    'https://*.open-meteo.com',
    'https://*.blob.core.windows.net',
    'https://basemaps.cartocdn.com',
  ]) {
    assert.ok(connect.has(origin), `connect-src is missing ${origin}`);
  }
});

test('CSP keeps the hardening directives from the vulnerability report', () => {
  const policy = directives(hostedPolicy());
  assert.equal(policy.get('object-src')?.[0], "'none'");
  assert.ok(policy.get('worker-src')?.includes('blob:'), 'worker-src must allow blob: for MapLibre workers');
  assert.equal(policy.get('frame-ancestors')?.[0], "'none'");
});
