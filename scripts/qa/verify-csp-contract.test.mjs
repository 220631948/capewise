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
 *   - 2026-12-30: Added assertions for the five geospatial origins
 *     (esapqa.capetown.gov.za, overpass-api.de, overpass.kumi.systems,
 *     earthquake.usgs.gov, planetarycomputer.microsoft.com) in connect-src.
 *   - 2026-12-30: Added static AST scan of client src/ fetch targets verifying
 *     every external host is either covered by PRODUCTION_CONTENT_SECURITY_POLICY
 *     connect-src or routed through /api/proxy and present in server.ts allowedDomains.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, relative, resolve } from 'node:path';
import ts from 'typescript';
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
    'https://gis.westerncape.gov.za',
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

// ============================================================
// Static client fetch() <-> CSP connect-src / /api/proxy parity gate
// ============================================================

const SERVER_ONLY_TOP_DIRS = new Set(['server', 'backend', 'agent-core', 'mcp', 'db', 'data']);

// Server-only services that live under src/services/ rather than src/server/.
const SERVER_ONLY_SRC_FILES = new Set([
  'src/services/commercial/CommercialRecoveryEmailService.ts',
  'src/services/commercial/PaymentGatewayService.ts',
  'src/services/tenancy/InviteEmailService.ts',
  'src/services/suburbRegistryService.ts',
]);

const REQUIRED_PROXIED_GEOSPATIAL_HOSTS = [
  'esapqa.capetown.gov.za',
  'overpass-api.de',
  'overpass.kumi.systems',
  'earthquake.usgs.gov',
  'planetarycomputer.microsoft.com',
];

function extractProxyAllowedDomains(serverSource) {
  const match = serverSource.match(/const\s+allowedDomains\s*=\s*new\s+Set\s*\(\s*\[([\s\S]*?)\]\s*\)/);
  assert.ok(match, 'server.ts must define allowedDomains = new Set([...]) for /api/proxy');
  const hosts = new Set();
  for (const m of match[1].matchAll(/['"]([^'"]+)['"]/g)) {
    hosts.add(m[1]);
  }
  return hosts;
}

function isOriginAllowedByConnectSrc(urlString, connectSrcValues) {
  let parsed;
  try {
    parsed = new URL(urlString);
  } catch {
    return true;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return true;
  }
  for (const token of connectSrcValues) {
    if (token === parsed.origin) return true;
    const wildcardPrefix = `${parsed.protocol}//*.`;
    if (token.startsWith(wildcardPrefix)) {
      const suffix = `.${token.slice(wildcardPrefix.length)}`;
      if (parsed.hostname.endsWith(suffix) && parsed.hostname.length > suffix.length) {
        return true;
      }
    }
  }
  return false;
}

function collectClientSourceFiles(dir, rootDir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = resolve(dir, entry.name);
    const relPath = relative(rootDir, fullPath).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue;
      if (dir === resolve(rootDir, 'src') && SERVER_ONLY_TOP_DIRS.has(entry.name)) continue;
      collectClientSourceFiles(fullPath, rootDir, out);
    } else if (
      /\.(?:ts|tsx|js|mjs)$/.test(entry.name) &&
      !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry.name) &&
      !SERVER_ONLY_SRC_FILES.has(relPath)
    ) {
      out.push(fullPath);
    }
  }
  return out;
}

function extractLeadingUrl(str) {
  const match = str.match(/^https?:\/\/[^\s'"`]+/);
  return match ? match[0] : null;
}

function scanSourceForFetchViolations(relPath, sourceText, { connectSrc, allowedDomains }) {
  const scriptKind = relPath.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : relPath.endsWith('.ts')
      ? ts.ScriptKind.TS
      : ts.ScriptKind.JS;
  const sourceFile = ts.createSourceFile(relPath, sourceText, ts.ScriptTarget.Latest, true, scriptKind);

  /** @type {Map<string, Array<{ url: string, proxied: boolean }>>} */
  const bindings = new Map();

  function addBinding(name, entries) {
    if (!entries || entries.length === 0) return;
    const existing = bindings.get(name) ?? [];
    for (const item of entries) {
      if (!existing.some((e) => e.url === item.url && e.proxied === item.proxied)) {
        existing.push(item);
      }
    }
    bindings.set(name, existing);
  }

  function resolveExpr(node, localEnv = new Map()) {
    if (!node) return [];

    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) {
      return resolveExpr(node.expression, localEnv);
    }

    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const url = extractLeadingUrl(node.text);
      return url ? [{ url, proxied: false }] : [];
    }

    if (ts.isTemplateExpression(node)) {
      const headUrl = extractLeadingUrl(node.head.text);
      if (headUrl) {
        return [{ url: headUrl, proxied: false }];
      }
      if (node.head.text === '' && node.templateSpans.length > 0) {
        return resolveExpr(node.templateSpans[0].expression, localEnv);
      }
      return [];
    }

    if (ts.isIdentifier(node)) {
      if (localEnv.has(node.text)) return localEnv.get(node.text);
      return bindings.get(node.text) ?? [];
    }

    if (ts.isPropertyAccessExpression(node)) {
      const propName = node.name.text;
      if (node.expression.kind === ts.SyntaxKind.ThisKeyword) {
        return bindings.get(`this.${propName}`) ?? [];
      }
      if (ts.isIdentifier(node.expression)) {
        return (
          localEnv.get(`${node.expression.text}.${propName}`) ??
          bindings.get(`${node.expression.text}.${propName}`) ??
          []
        );
      }
      return [];
    }

    if (ts.isArrayLiteralExpression(node)) {
      const results = [];
      for (const el of node.elements) {
        results.push(...resolveExpr(el, localEnv));
      }
      return results;
    }

    if (ts.isObjectLiteralExpression(node)) {
      let urlEntries = [];
      let proxyFlag = false;
      for (const prop of node.properties) {
        if (!ts.isPropertyAssignment(prop)) continue;
        const key = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : null;
        if (key === 'url') {
          urlEntries = resolveExpr(prop.initializer, localEnv);
        } else if (key === 'proxyInBrowser' && prop.initializer.kind === ts.SyntaxKind.TrueKeyword) {
          proxyFlag = true;
        }
      }
      return urlEntries.map((entry) => ({ url: entry.url, proxied: entry.proxied || proxyFlag }));
    }

    if (ts.isBinaryExpression(node)) {
      if (
        node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
        node.operatorToken.kind === ts.SyntaxKind.BarBarToken
      ) {
        return [...resolveExpr(node.left, localEnv), ...resolveExpr(node.right, localEnv)];
      }
      if (node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        const left = resolveExpr(node.left, localEnv);
        if (left.length > 0) return left;
        return resolveExpr(node.right, localEnv);
      }
      return [];
    }

    if (ts.isConditionalExpression(node)) {
      const conditionText = node.condition.getText(sourceFile);
      const whenTrue = resolveExpr(node.whenTrue, localEnv);
      const whenFalse = resolveExpr(node.whenFalse, localEnv);
      // Pattern: `proxyInBrowser ? resolveBrowserProxyUrl(endpoint) : endpoint`
      if (/\bproxyInBrowser\b/.test(conditionText) && localEnv.has('__endpoints')) {
        return localEnv.get('__endpoints');
      }
      // Pattern: `deps.endpoint ? upstreamUrl : resolveBrowserProxyUrl(upstreamUrl)`
      // When the test-only override branch is absent in production, the fallback branch executes.
      if (/\bdeps\.endpoint\b/.test(conditionText)) {
        return whenFalse;
      }
      return [...whenTrue, ...whenFalse];
    }

    if (ts.isCallExpression(node)) {
      const calleeText = node.expression.getText(sourceFile);
      if (calleeText === 'resolveBrowserProxyUrl' || calleeText.endsWith('.resolveBrowserProxyUrl')) {
        const inner = resolveExpr(node.arguments[0], localEnv);
        return inner.map((entry) => ({ url: entry.url, proxied: true }));
      }
      if (calleeText.endsWith('.toString') && ts.isPropertyAccessExpression(node.expression)) {
        return resolveExpr(node.expression.expression, localEnv);
      }
    }

    return [];
  }

  // Pass 1: collect top-level, local, and class-property URL bindings.
  function collectBindings(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      addBinding(node.name.text, resolveExpr(node.initializer));
    } else if (ts.isPropertyDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      addBinding(`this.${node.name.text}`, resolveExpr(node.initializer));
    }
    ts.forEachChild(node, collectBindings);
  }
  collectBindings(sourceFile);

  const violations = [];

  function isFetchCall(node) {
    if (!ts.isCallExpression(node)) return false;
    const expr = node.expression;
    if (ts.isIdentifier(expr)) {
      return expr.text === 'fetch' || expr.text === 'fetchImpl';
    }
    if (ts.isPropertyAccessExpression(expr) && expr.name.text === 'fetch') {
      const obj = expr.expression.getText(sourceFile);
      return obj === 'window' || obj === 'globalThis';
    }
    return false;
  }

  function inspectNode(node, localEnv) {
    let nextEnv = localEnv;

    if (ts.isForOfStatement(node)) {
      const collectionEntries = resolveExpr(node.expression, localEnv);
      if (collectionEntries.length > 0 && ts.isVariableDeclarationList(node.initializer)) {
        const decl = node.initializer.declarations[0];
        nextEnv = new Map(localEnv);
        if (decl && ts.isIdentifier(decl.name)) {
          nextEnv.set(decl.name.text, collectionEntries);
        } else if (decl && ts.isObjectBindingPattern(decl.name)) {
          nextEnv.set('__endpoints', collectionEntries);
          for (const el of decl.name.elements) {
            const propName = el.propertyName ? el.propertyName.getText(sourceFile) : el.name.getText(sourceFile);
            if (propName === 'url' && ts.isIdentifier(el.name)) {
              nextEnv.set(el.name.text, collectionEntries);
            }
          }
        }
      }
    } else if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'map' &&
      node.arguments.length > 0 &&
      (ts.isArrowFunction(node.arguments[0]) || ts.isFunctionExpression(node.arguments[0]))
    ) {
      const arrayEntries = resolveExpr(node.expression.expression, localEnv);
      const param = node.arguments[0].parameters[0];
      if (arrayEntries.length > 0 && param && ts.isIdentifier(param.name)) {
        const mapEnv = new Map(localEnv);
        mapEnv.set(param.name.text, arrayEntries);
        inspectNode(node.arguments[0].body, mapEnv);
        return;
      }
    } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const resolved = resolveExpr(node.initializer, localEnv);
      if (resolved.length > 0) {
        nextEnv = new Map(localEnv);
        nextEnv.set(node.name.text, resolved);
      }
    }

    if (isFetchCall(node) && node.arguments.length > 0) {
      const targets = resolveExpr(node.arguments[0], nextEnv);
      for (const { url, proxied } of targets) {
        let parsed;
        try {
          parsed = new URL(url);
        } catch {
          continue;
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
        const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        if (proxied) {
          if (!allowedDomains.has(parsed.hostname)) {
            violations.push(
              `${relPath}:${line + 1} proxies "${parsed.hostname}" through /api/proxy, but "${parsed.hostname}" is missing from server.ts allowedDomains`,
            );
          }
        } else if (!isOriginAllowedByConnectSrc(url, connectSrc)) {
          violations.push(
            `${relPath}:${line + 1} performs a direct browser fetch to "${parsed.origin}" which is missing from PRODUCTION_CONTENT_SECURITY_POLICY connect-src and not routed through /api/proxy`,
          );
        }
      }
    }

    ts.forEachChild(node, (child) => inspectNode(child, nextEnv));
  }

  inspectNode(sourceFile, new Map());
  return violations;
}

test('server.ts /api/proxy allowedDomains includes all five proxied geospatial hosts', () => {
  const serverSource = readFileSync(resolve(ROOT, 'server.ts'), 'utf8');
  const allowedDomains = extractProxyAllowedDomains(serverSource);

  for (const host of REQUIRED_PROXIED_GEOSPATIAL_HOSTS) {
    assert.ok(
      allowedDomains.has(host),
      `server.ts /api/proxy allowedDomains is missing required geospatial host: ${host}`,
    );
  }
});

test('client src/ fetch targets are covered by connect-src or routed through /api/proxy with allowedDomains parity', () => {
  const policy = directives(PRODUCTION_CONTENT_SECURITY_POLICY);
  const connectSrc = policy.get('connect-src') ?? [];
  const serverSource = readFileSync(resolve(ROOT, 'server.ts'), 'utf8');
  const allowedDomains = extractProxyAllowedDomains(serverSource);

  const clientFiles = collectClientSourceFiles(resolve(ROOT, 'src'), ROOT);
  assert.ok(clientFiles.length > 0, 'Expected client source files under src/');

  const violations = [];
  for (const absPath of clientFiles) {
    const relPath = relative(ROOT, absPath).replace(/\\/g, '/');
    const sourceText = readFileSync(absPath, 'utf8');
    violations.push(
      ...scanSourceForFetchViolations(relPath, sourceText, { connectSrc, allowedDomains }),
    );
  }

  assert.deepEqual(
    violations,
    [],
    `Found client fetch() calls targeting external hosts blocked by production CSP or missing from /api/proxy allowedDomains:\n${violations.join('\n')}`,
  );
});

test('CSP static parity gate rejects unallowed direct external fetch() and unallowlisted proxy targets', () => {
  const policy = directives(PRODUCTION_CONTENT_SECURITY_POLICY);
  const connectSrc = policy.get('connect-src') ?? [];
  const serverSource = readFileSync(resolve(ROOT, 'server.ts'), 'utf8');
  const allowedDomains = extractProxyAllowedDomains(serverSource);

  const directViolation = scanSourceForFetchViolations(
    'src/services/syntheticDirectViolation.ts',
    `
      export async function loadUnallowed() {
        return fetch('https://blocked-geospatial.example.com/v1/data');
      }
    `,
    { connectSrc, allowedDomains },
  );
  assert.equal(directViolation.length, 1, 'Direct fetch to unallowed external host must fail parity gate');
  assert.equal(
    directViolation[0],
    'src/services/syntheticDirectViolation.ts:3 performs a direct browser fetch to "https://blocked-geospatial.example.com" which is missing from PRODUCTION_CONTENT_SECURITY_POLICY connect-src and not routed through /api/proxy',
  );

  const unallowlistedProxyViolation = scanSourceForFetchViolations(
    'src/services/syntheticProxyViolation.ts',
    `
      import { resolveBrowserProxyUrl } from '@/utils/apiConfig';
      export async function loadUnallowlistedProxy() {
        return fetch(resolveBrowserProxyUrl('https://not-in-proxy-allowlist.example.com/v1/data'));
      }
    `,
    { connectSrc, allowedDomains },
  );
  assert.equal(
    unallowlistedProxyViolation.length,
    1,
    'Proxied fetch to host missing from server.ts allowedDomains must fail parity gate',
  );
  assert.equal(
    unallowlistedProxyViolation[0],
    'src/services/syntheticProxyViolation.ts:4 proxies "not-in-proxy-allowlist.example.com" through /api/proxy, but "not-in-proxy-allowlist.example.com" is missing from server.ts allowedDomains',
  );

  const validProxied = scanSourceForFetchViolations(
    'src/services/syntheticValidProxy.ts',
    `
      import { resolveBrowserProxyUrl } from '@/utils/apiConfig';
      export async function loadAllowedProxy() {
        return fetch(resolveBrowserProxyUrl('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson'));
      }
    `,
    { connectSrc, allowedDomains },
  );
  assert.deepEqual(validProxied, [], 'Proxied fetch to allowlisted host must pass parity gate');
});
