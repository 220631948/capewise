/**
 * FILE: scripts/site-hardening.test.ts
 * PURPOSE: Regression tests for the 2026-12-17 site-hardening slice.
 *   1. GET /api/map/style-config returns token BINDINGS, never hex, and does not
 *      pretend to be tenant-aware.
 *   2. The /api/gemini error path does not echo the upstream provider's raw
 *      error message into the HTTP response.
 * Run: npx tsx --test scripts/site-hardening.test.ts
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { MAP_ROLE_ORDER, MAP_ROLE_TOKENS, isMapRole, mapRoleCssVar } from '../src/config/mapStyleTokens.ts';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/** Strip // and block comments so assertions test code, not prose in a header. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('site-hardening — map style tokens', () => {
  it('every declared map token exists in src/index.css', () => {
    const css = read('src/index.css');
    for (const [role, token] of Object.entries(MAP_ROLE_TOKENS)) {
      assert.ok(
        css.includes(`--color-${token}:`),
        `role "${role}" maps to token ${token}, which src/index.css does not define`
      );
    }
  });

  it('the token module itself contains no hex literal', () => {
    // Comments may name the removed hexes to explain the fix; only code counts.
    const src = stripComments(read('src/config/mapStyleTokens.ts'));
    assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(src), 'mapStyleTokens.ts must name tokens, not hex values');
  });

  it('isMapRole gates unknown roles instead of reaching a renderer', () => {
    assert.equal(isMapRole('parcels'), true);
    assert.equal(isMapRole('not-a-role'), false);
    assert.equal(mapRoleCssVar('parcels'), '--color-primary-500');
  });

  it('the live route returns token bindings and no longer returns raw hex', () => {
    const src = read('server.ts');
    const route = src.slice(src.indexOf("app.get('/api/map/style-config'"));
    const body = route.slice(0, route.indexOf('});') + 3);
    // token-bound palette, not literals
    assert.match(body, /MAP_ROLE_ORDER/);
    assert.match(body, /mapRoleCssVar/);
    // the previous literals are gone (comments excluded)
    const code = stripComments(body);
    for (const hex of ['#3b82f6', '#6b7280', '#f59e0b', '#10b981']) {
      assert.ok(!code.includes(hex), `style-config still returns the raw hex ${hex}`);
    }
    // tenantId was read but never used — that dead read is gone
    assert.ok(!code.includes('tenantId'), 'style-config still reads an unused tenantId');
  });

  it('the route remains public (no auth was added or removed)', () => {
    const src = read('server.ts');
    const route = src.slice(src.indexOf("app.get('/api/map/style-config'"));
    assert.ok(!route.slice(0, 400).includes('requireAuth'), 'style-config must stay public by contract');
  });
});

describe('site-hardening — gemini error path redaction', () => {
  it('the response no longer carries the raw upstream error message', () => {
    const src = read('server.ts');
    const route = src.slice(src.indexOf("app.post('/api/gemini'"));
    const body = route.slice(0, route.indexOf("app.post('/api/spatial-analyze'"));
    assert.ok(
      !/details:\s*err\.message/.test(body),
      'the /api/gemini error path still echoes err.message verbatim to the client'
    );
    // The documented contract clients actually read must survive.
    assert.match(body, /text:\s*null/);
    assert.match(body, /fallback:\s*true/);
    assert.match(body, /isQuotaExceeded:\s*isQuotaError/);
    assert.match(body, /isUnavailable:\s*isUnavailableError/);
    // The detail still reaches the server operator, just not the caller.
    // server.ts uses double quotes here; accept either so the assertion tests
    // the behaviour (the log call survives) rather than the quote style.
    assert.match(src, /console\.error\((["'])GEMINI_PROXY_ERROR\1,\s*err\)/);
  });

  it('no client reads a `details` field from the gemini response', () => {
    const client = read('src/services/geminiService.ts');
    assert.ok(!/\.details\b/.test(client), 'a client consumer of details appeared; re-check this removal');
  });
});