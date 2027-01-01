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
 *   - Assert index.html carries no inline script / inline <style> / style
 *     attribute, because the production policy has no nonce — an inline
 *     anything in that document is dead code on every deployed route.
 *     (style-src-attr does allow style="" attributes set at runtime by React
 *     and MapLibre; index.html's own markup stays attribute-free.)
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
 *   - 2026-11-29 (SEC-CSP): added the index.html shape assertions. The
 *     production policy shipped all along has no nonce and no 'unsafe-inline',
 *     so the inline theme script, the inline <style> block and the boot shell's
 *     style attributes were blocked on every deployed route — a silent theme
 *     flash plus a normal-flow overlay that shifted #root. index.html now
 *     links public/boot-shell.css and public/theme-init.js instead, and this
 *     test fails if any of the three inline forms come back.
 *   - 2026-12-24: Added server.ts wiring assertions ensuring server.ts imports
 *     and applies contentSecurityPolicyForMode(), passes cspNonce to Vite in
 *     development, and contains no hardcoded 'unsafe-inline' in script-src or
 *     style-src.
 *   - 2026-12-30: Added explicit connect-src assertions for the five direct-fetch
 *     geospatial hosts (esapqa.capetown.gov.za, overpass-api.de,
 *     overpass.kumi.systems, earthquake.usgs.gov, planetarycomputer.microsoft.com)
 *     and a client src/ fetch host scanner to reject future CSP drift; excluded
 *     strictly server-only Cycle 3 services (gridCapacityService.ts,
 *     developmentPipelineService.ts, sentinelCogSampler.ts) from the client scan.
 *   - 2026-12-31: Excluded server-only outboundEmailTransport.ts,
 *     nominatimGateway.ts, energyWheelingService.ts (client callers use
 *     energyWheelingClient.ts and only import pure calculators), and the
 *     proxy-routed gisEndpoints.ts registry (whose fetch helpers are server/MCP-only)
 *     after syncing with master.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, relative, resolve } from 'node:path';
import {
  PRODUCTION_CONTENT_SECURITY_POLICY,
  contentSecurityPolicyForMode,
} from '../../src/server/contentSecurityPolicy.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function hostedPolicy() {
  const config = JSON.parse(readFileSync(resolve(ROOT, 'firebase.json'), 'utf8'));
  const header = config.hosting.headers
    .find((entry) => entry.source === '/**')
    ?.headers.find((h) => h.key === 'Content-Security-Policy');
  return header?.value;
}

function serverPolicy() {
  return PRODUCTION_CONTENT_SECURITY_POLICY;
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

test('firebase.json and the production CSP constant define the same CSP', () => {
  const hosted = hostedPolicy();
  const server = serverPolicy();
  assert.ok(hosted, 'firebase.json is missing the SPA Content-Security-Policy header');
  assert.ok(server, 'server.ts is missing the Content-Security-Policy header');
  assert.deepEqual(directives(hosted), directives(server));
});

test('server.ts wires contentSecurityPolicyForMode and has no hardcoded unsafe-inline in script-src or style-src', () => {
  const serverSource = readFileSync(resolve(ROOT, 'server.ts'), 'utf8');

  assert.match(
    serverSource,
    /import\s*\{[^}]*\bcontentSecurityPolicyForMode\b[^}]*\}\s*from\s*['"]\.\/src\/server\/contentSecurityPolicy(?:\.ts)?['"]/,
    'server.ts must import contentSecurityPolicyForMode from ./src/server/contentSecurityPolicy',
  );

  assert.match(
    serverSource,
    /\bcontentSecurityPolicyForMode\s*\(/,
    'server.ts must invoke contentSecurityPolicyForMode() to build the active CSP',
  );

  const cspHeaderMatch = serverSource.match(
    /res\.setHeader\s*\(\s*['"]Content-Security-Policy['"]\s*,\s*([^)]+)\)/,
  );
  assert.ok(
    cspHeaderMatch,
    'server.ts must set the Content-Security-Policy response header',
  );
  const cspHeaderArg = cspHeaderMatch[1].trim();
  assert.ok(
    !/^['"`]/.test(cspHeaderArg),
    `server.ts must not pass a hardcoded CSP string to Content-Security-Policy (found ${cspHeaderArg})`,
  );

  assert.match(
    serverSource,
    /cspNonce\s*:/,
    'server.ts must pass html.cspNonce to Vite createServer in development mode',
  );

  assert.doesNotMatch(
    serverSource,
    /(?:script-src|style-src)(?!-attr)\b[^;\n]*'unsafe-inline'/i,
    "server.ts must not hardcode 'unsafe-inline' in script-src or style-src",
  );
});

test('development CSP uses a nonce without weakening the production policy', () => {
  const nonce = 'test-csp-nonce';
  const development = contentSecurityPolicyForMode('development', nonce);
  const developmentDirectives = directives(development);
  const productionDirectives = directives(PRODUCTION_CONTENT_SECURITY_POLICY);

  // Nonce covers Vite's React-refresh preamble and dev-injected <style>.
  assert.ok(developmentDirectives.get('script-src')?.includes(`'nonce-${nonce}'`));
  assert.ok(developmentDirectives.get('style-src')?.includes(`'nonce-${nonce}'`));

  // R1: style attributes (React/MapLibre) are not covered by nonces, so
  // production allows them narrowly through style-src-attr.
  assert.ok(developmentDirectives.get('style-src-attr')?.includes("'unsafe-inline'"));

  // No unsafe-inline/unsafe-eval in script-src or style-src.
  assert.ok(!developmentDirectives.get('script-src')?.includes("'unsafe-inline'"));
  assert.ok(!developmentDirectives.get('style-src')?.includes("'unsafe-inline'"));
  assert.ok(!development.includes('unsafe-eval'));

  // Dev violations must not POST to the production report endpoint.
  assert.ok(!developmentDirectives.has('report-uri'));

  // R2: emulator origins reachable on loopback in development only.
  const devConnect = new Set(developmentDirectives.get('connect-src') ?? []);
  assert.ok(devConnect.has('http://127.0.0.1:18080'));
  assert.ok(devConnect.has('http://127.0.0.1:9099'));

  // Production directive set is preserved (every prod directive+value present in dev).
  // report-uri is intentionally omitted in dev so dev violations don't POST to prod.
  for (const [name, values] of productionDirectives) {
    if (name === 'report-uri') continue;
    const devValues = developmentDirectives.get(name) ?? [];
    for (const value of values) {
      assert.ok(devValues.includes(value), `dev missing production value ${value} in ${name}`);
    }
  }

  assert.throws(() => contentSecurityPolicyForMode('development'), /nonce/i);
});

test('CSP allows every origin the SPA contacts at runtime', () => {
  const policy = directives(hostedPolicy());
  const connect = new Set(policy.get('connect-src'));

  // Guest map sessions return an inline empty-protobuf tile via a data: URL.
  assert.ok(connect.has('data:'), 'connect-src must allow the data: tile fallback');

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
    'https://esapqa.capetown.gov.za',
    'https://overpass-api.de',
    'https://overpass.kumi.systems',
    'https://earthquake.usgs.gov',
    'https://planetarycomputer.microsoft.com',
  ]) {
    assert.ok(connect.has(origin), `connect-src is missing ${origin}`);
  }

  // Managed Azure Blob Storage hosts MapLibre PBF glyphs; demo server is retired.
  assert.ok(
    !connect.has('https://demotiles.maplibre.org'),
    'connect-src must not allow https://demotiles.maplibre.org',
  );
});

const SERVER_ONLY_SRC_DIRS = new Set(['__tests__', 'server', 'mcp', 'agent-core']);
const SERVER_ONLY_SRC_FILES = new Set([
  // Canonical GIS endpoint registry: client callers route through /api/proxy,
  // and its fetchWithCoctFailover/resolveCoctHubServiceUrl helpers are server/MCP-only.
  'src/registry/gisEndpoints.ts',
  'src/services/commercial/CommercialRecoveryEmailService.ts',
  'src/services/commercial/PaymentGatewayService.ts',
  'src/services/earthObservation/sentinelCogSampler.ts',
  'src/services/email/outboundEmailTransport.ts',
  'src/services/geocoding/nominatimGateway.ts',
  // Client callers route live wheeling queries through energyWheelingClient.ts
  // (/api/infrastructure/energy-wheeling) and only import pure tariff calculators.
  'src/services/infrastructure/energyWheelingService.ts',
  'src/services/infrastructure/gridCapacityService.ts',
  'src/services/planning/developmentPipelineService.ts',
  'src/services/tenancy/InviteEmailService.ts',
]);

// Non-fetch URL contexts that appear in client source files alongside fetch() calls
// (e.g. documentation links, script tags, window.open links, PDF verification text,
// redirect return URLs, or raster map tile templates covered by img-src).
const NON_FETCH_LINE_PATTERNS = [
  /\bdocumentationUrl\s*:/,
  /\bverificationText\s*:/,
  /\bVERIFY:\s+https:\/\//,
  /\bwindow\.open\s*\(/,
  /\bscript\.src\s*=/,
  /\bDEFAULT_RETURN_URL\b/,
  /\b(?:documentUrl|slideUrl)\s*=/,
  /https:\/\/drive\.google\.com\/open\?/,
  /\/\{z\}\/\{x\}\/\{y\}\.png\b/,
];

function walkClientSrcFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      if (SERVER_ONLY_SRC_DIRS.has(entry.name)) continue;
      walkClientSrcFiles(fullPath, out);
      continue;
    }
    if (!/\.(?:ts|tsx|js|jsx|mjs)$/.test(entry.name) || /\.(?:test|spec)\./.test(entry.name)) {
      continue;
    }
    const relPath = relative(ROOT, fullPath).replace(/\\/g, '/');
    if (SERVER_ONLY_SRC_FILES.has(relPath)) continue;
    out.push({ fullPath, relPath });
  }
  return out;
}

function originAllowedByConnectSrc(origin, connectSrcTokens) {
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  for (const token of connectSrcTokens) {
    if (token === origin) return true;
    const wildcardMatch = token.match(/^(https?):\/\/\*\.(.+)$/);
    if (
      wildcardMatch &&
      parsed.protocol === `${wildcardMatch[1]}:` &&
      parsed.hostname.endsWith(`.${wildcardMatch[2]}`)
    ) {
      return true;
    }
  }
  return false;
}

test('client src/ files have no direct external fetch() hosts absent from connect-src', () => {
  const policy = directives(hostedPolicy());
  const connectTokens = policy.get('connect-src') ?? [];
  const clientFiles = walkClientSrcFiles(resolve(ROOT, 'src'));
  const missing = [];

  for (const { fullPath, relPath } of clientFiles) {
    const source = readFileSync(fullPath, 'utf8');
    if (!/\b(?:globalThis\.fetch|window\.fetch|fetch|fetchImpl|robustFetch)\s*\(/.test(source)) {
      continue;
    }

    // Strip block comments before line scanning so commented URLs are ignored.
    const withoutBlockComments = source.replace(/\/\*[\s\S]*?\*\//g, (block) =>
      block.replace(/[^\n]/g, ''),
    );
    const lines = withoutBlockComments.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue;
      if (NON_FETCH_LINE_PATTERNS.some((pattern) => pattern.test(line))) continue;

      const origins = line.match(/https:\/\/[a-zA-Z0-9.-]+/g);
      if (!origins) continue;

      for (const origin of origins) {
        if (!originAllowedByConnectSrc(origin, connectTokens)) {
          missing.push(`${relPath}:${i + 1} -> ${origin}`);
        }
      }
    }
  }

  assert.deepEqual(
    missing,
    [],
    `Client src/ direct external fetch hosts missing from CSP connect-src:\n${missing.join('\n')}`,
  );
});

test('CSP keeps the hardening directives from the vulnerability report', () => {
  const policy = directives(hostedPolicy());
  assert.equal(policy.get('object-src')?.[0], "'none'");
  assert.ok(policy.get('worker-src')?.includes('blob:'), 'worker-src must allow blob: for MapLibre workers');
  assert.equal(policy.get('frame-ancestors')?.[0], "'none'");
  // Style attributes are allowed; whole <style> blocks are not.
  assert.deepEqual(policy.get('style-src-attr'), ["'unsafe-inline'"]);
  assert.ok(!policy.get('style-src')?.includes("'unsafe-inline'"));
});

// SEC-CSP 2026-11-29. The production policy has no nonce, so inline JS/CSS in
// index.html is blocked everywhere and silently does nothing. The boot shell
// and the pre-paint theme seed therefore live in public/ and are referenced
// from <head>.
test('index.html carries no inline script, inline style or style attribute', () => {
  const html = readFileSync(resolve(ROOT, 'index.html'), 'utf8');

  // Comments are stripped first: this header's own prose mentions the banned
  // forms by name, and Vite ships comments to the browser verbatim.
  const markup = html.replace(/<!--[\s\S]*?-->/g, '');

  // <script> elements without src=. JSON-LD blocks are data, never prepared
  // for execution, so they are exempt — they must keep working for SEO.
  const inlineScripts = [...markup.matchAll(/<script\b([^>]*)>/gi)]
    .map((m) => m[1])
    .filter((attrs) => !/\bsrc\s*=/.test(attrs))
    .filter((attrs) => !/application\/ld\+json/.test(attrs));
  assert.deepEqual(
    inlineScripts,
    [],
    'index.html must not contain an inline executable <script>: the production CSP has no nonce, so it never runs. Move it to public/ and reference it with src.'
  );

  const inlineStyleElements = markup.match(/<style\b/gi) ?? [];
  assert.deepEqual(
    inlineStyleElements,
    [],
    'index.html must not contain an inline <style> element: the production CSP has no nonce, so it never applies.'
  );

  const styleAttributes = markup.match(/\bstyle\s*=/gi) ?? [];
  assert.deepEqual(
    styleAttributes,
    [],
    'index.html must not contain style="..." attributes: nonces never cover attributes, and inline attributes there are dead code. Runtime style attributes are allowed through style-src-attr.'
  );
});

test('server.ts delegates its Content-Security-Policy header to contentSecurityPolicyForMode', () => {
  const serverSrc = readFileSync(resolve(ROOT, 'server.ts'), 'utf8');
  assert.match(
    serverSrc,
    /contentSecurityPolicyForMode\s*\(/,
    'server.ts must build its Content-Security-Policy via contentSecurityPolicyForMode',
  );
  assert.ok(
    !serverSrc.includes("script-src 'self' 'unsafe-inline'"),
    "server.ts must not hardcode script-src 'self' 'unsafe-inline'",
  );
});

test('index.html loads the boot shell and theme seed from external files', () => {
  const html = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
  const markup = html.replace(/<!--[\s\S]*?-->/g, '');

  assert.match(markup, /<link[^>]+href="\/boot-shell\.css"/, 'public/boot-shell.css must be linked from <head>');
  // Must stay a classic script: type="module" defers it until after the Vite
  // entry bundle, which reintroduces the light flash it exists to remove.
  assert.match(markup, /<script[^>]+src="\/theme-init\.js"[^>]*>/, 'public/theme-init.js must be referenced from <head>');
  const themeScript = markup.match(/<script[^>]+src="\/theme-init\.js"[^>]*>/)?.[0] ?? '';
  assert.ok(!/type\s*=\s*["']module["']/.test(themeScript), 'theme-init.js must stay a classic script');

  for (const asset of ['boot-shell.css', 'theme-init.js']) {
    assert.ok(existsSync(resolve(ROOT, 'public', asset)), `public/${asset} is missing`);
  }
});
