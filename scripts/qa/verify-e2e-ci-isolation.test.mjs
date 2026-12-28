/**
 * ============================================================
 * FILE: scripts/qa/verify-e2e-ci-isolation.test.mjs
 * PURPOSE:
 *   Static contract guard ensuring `playwright.ci.config.ts` and all specs
 *   under `e2e/ci/` stay isolated from legacy `e2e-verification/` auth helpers,
 *   hardcoded Chrome paths, `DEV_TEST_*` secrets, and external production hosts.
 *
 * RESPONSIBILITIES:
 *   - Verify `playwright.ci.config.ts` targets `e2e/ci`, has no hardcoded
 *     `/opt/google/chrome/chrome`, does not disable GPU, and enables SwiftShader
 *     WebGL2 flags
 *   - Verify every spec in `e2e/ci/` never imports `e2e-verification/helpers/auth`
 *     or references `DEV_TEST_*` or external production hosts
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover`; guards the CI E2E boundary.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *
 * DATA FLOW:
 *   Input: `playwright.ci.config.ts` and `e2e/ci/*.spec.ts`
 *   Output: Pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created alongside `playwright.ci.config.ts` and `e2e/ci/`.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('playwright.ci.config.ts targets e2e/ci with SwiftShader WebGL2 and no hardcoded Chrome path', () => {
  const rawConfig = readFileSync(resolve(REPO_ROOT, 'playwright.ci.config.ts'), 'utf8');
  const config = rawConfig
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

  assert.match(config, /testDir:\s*['"]e2e\/ci['"]/);
  assert.doesNotMatch(config, /\/opt\/google\/chrome\/chrome/);
  assert.doesNotMatch(config, /--disable-gpu\b/);
  assert.match(config, /--use-gl=angle/);
  assert.match(config, /--use-angle=swiftshader/);
  assert.match(config, /--enable-unsafe-swiftshader/);
  assert.match(config, /retries:\s*process\.env\.CI\s*\?\s*1\s*:\s*0/);
  assert.match(config, /reuseExistingServer:\s*!process\.env\.CI/);
});

test('e2e/ci specs are credential-free and never import e2e-verification/helpers/auth or production hosts', () => {
  const ciDir = resolve(REPO_ROOT, 'e2e/ci');
  const specFiles = readdirSync(ciDir)
    .filter((name) => name.endsWith('.spec.ts'))
    .sort();

  assert.ok(specFiles.length > 0, 'Expected at least one .spec.ts file under e2e/ci/');

  const forbiddenPatterns = [
    { label: 'e2e-verification/helpers/auth import', regex: /helpers\/auth/ },
    { label: 'DEV_TEST_* secret reference', regex: /\bDEV_TEST_[A-Z0-9_]+\b/ },
    { label: 'hardcoded production host', regex: /https?:\/\/[^'"`\s]*(azurewebsites\.net|web\.app|firebaseapp\.com|capewise\.)/i },
  ];

  for (const file of specFiles) {
    const content = readFileSync(resolve(ciDir, file), 'utf8');
    // Strip comment lines when checking for forbidden runtime references
    const codeOnly = content
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');

    for (const rule of forbiddenPatterns) {
      assert.doesNotMatch(
        codeOnly,
        rule.regex,
        `e2e/ci/${file} must not contain ${rule.label}`,
      );
    }
  }
});
