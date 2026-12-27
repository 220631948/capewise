/**
 * ============================================================
 * FILE: scripts/qa/verify-custom-eslint-rules.test.mjs
 * PURPOSE:
 *   Contract test ensuring every custom ESLint rule file under `eslint-rules/`
 *   is exported by `eslint-rules/index.cjs` and actively enabled (`error` or
 *   `warn`) under `custom-rules/<rule-name>` in `eslint.config.js` for
 *   `src/**\/*.{ts,tsx}`. Prevents custom rules from silently becoming unwired
 *   after merges or refactors.
 *
 * RESPONSIBILITIES:
 *   - Discover every `.cjs` rule file in `eslint-rules/` (excluding `index.cjs`
 *     and any explicitly listed non-rule helper modules).
 *   - Verify `eslint-rules/index.cjs` exports each rule name with a valid
 *     ESLint rule object (`create` function) and has no orphaned exports.
 *   - Verify `eslint.config.js` registers `custom-rules` and enables every
 *     discovered rule at `'error'` or `'warn'` in the `src/**\/*.{ts,tsx}`
 *     config block (normalizing string, numeric, and tuple severity forms).
 *   - Unit-test severity normalization against valid and invalid ESLint rule
 *     configurations (`'error'`, `'warn'`, `2`, `1`, tuples, `'off'`, `0`,
 *     missing).
 *
 * ARCHITECTURE ROLE:
 *   Automatically discovered and executed by `scripts/qa/run-discovered-tests.mjs`
 *   in `npm run test:discover`, `npm run test:all`, `npm run gates`, and CI.
 *
 * KEY ELEMENTS:
 *   - `EXCLUDED_HELPER_FILES`: explicit allowlist for non-rule `.cjs` files in `eslint-rules/`
 *   - `normalizeRuleSeverity()`: normalizes ESLint rule entries to `'error' | 'warn' | 'off' | null`
 *   - `isEnabledRuleSeverity()`: checks whether a rule entry is actively enforced (`'error'` or `'warn'`)
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:module, node:path, node:url
 *   - ../../eslint-rules/index.cjs
 *   - ../../eslint.config.js
 *
 * DATA FLOW:
 *   Input:  `eslint-rules/*.cjs` directory listing, `eslint-rules/index.cjs`, `eslint.config.js`
 *   Output: node:test pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to prevent regressions like commit 931aba63 where
 *     `no-nested-main-landmark` and `require-label-in-name` remained on disk
 *     while being dropped from `eslint-rules/index.cjs` and `eslint.config.js`.
 *
 * AI AGENT NOTES:
 *   - If you add a shared non-rule helper `.cjs` file under `eslint-rules/`,
 *     register its filename in `EXCLUDED_HELPER_FILES` with a clear reason.
 *   - Do not weaken severity checks to accept `'off'` or `0`.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import eslintConfig from '../../eslint.config.js';

const require = createRequire(import.meta.url);
const localRules = require('../../eslint-rules/index.cjs');

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ESLINT_RULES_DIR = resolve(ROOT, 'eslint-rules');

/**
 * Explicit allowlist of non-rule `.cjs` files inside `eslint-rules/`.
 * Add shared helper modules here if introduced in the future.
 */
const EXCLUDED_HELPER_FILES = new Set(['index.cjs']);

/**
 * Normalize an ESLint flat-config rule entry into `'error'`, `'warn'`, `'off'`,
 * or `null` when missing/unrecognized.
 * Supports string severities (`'error'`, `'warn'`, `'off'`), numeric severities
 * (`2`, `1`, `0`), and tuple forms (`['error', ...options]`).
 */
function normalizeRuleSeverity(entry) {
  const raw = Array.isArray(entry) ? entry[0] : entry;
  if (raw === 'error' || raw === 2) return 'error';
  if (raw === 'warn' || raw === 1) return 'warn';
  if (raw === 'off' || raw === 0) return 'off';
  return null;
}

function isEnabledRuleSeverity(entry) {
  const severity = normalizeRuleSeverity(entry);
  return severity === 'error' || severity === 'warn';
}

function discoverRuleNames() {
  return readdirSync(ESLINT_RULES_DIR)
    .filter((file) => file.endsWith('.cjs') && !EXCLUDED_HELPER_FILES.has(file))
    .map((file) => basename(file, '.cjs'))
    .sort();
}

function findSrcCustomRulesBlock(configBlocks) {
  assert.ok(Array.isArray(configBlocks), 'eslint.config.js must default-export a flat config array');
  return configBlocks.find(
    (block) =>
      block &&
      typeof block === 'object' &&
      Array.isArray(block.files) &&
      block.files.includes('src/**/*.{ts,tsx}') &&
      block.plugins &&
      Object.prototype.hasOwnProperty.call(block.plugins, 'custom-rules')
  );
}

test('normalizeRuleSeverity handles string, numeric, tuple, disabled, and missing entries', () => {
  assert.equal(normalizeRuleSeverity('error'), 'error');
  assert.equal(normalizeRuleSeverity(2), 'error');
  assert.equal(normalizeRuleSeverity(['error', { allow: [] }]), 'error');
  assert.equal(normalizeRuleSeverity([2, { allow: [] }]), 'error');

  assert.equal(normalizeRuleSeverity('warn'), 'warn');
  assert.equal(normalizeRuleSeverity(1), 'warn');
  assert.equal(normalizeRuleSeverity(['warn', { strict: true }]), 'warn');
  assert.equal(normalizeRuleSeverity([1]), 'warn');

  assert.equal(normalizeRuleSeverity('off'), 'off');
  assert.equal(normalizeRuleSeverity(0), 'off');
  assert.equal(normalizeRuleSeverity(['off']), 'off');
  assert.equal(normalizeRuleSeverity([0, {}]), 'off');

  assert.equal(normalizeRuleSeverity(undefined), null);
  assert.equal(normalizeRuleSeverity(null), null);
  assert.equal(normalizeRuleSeverity([]), null);

  assert.equal(isEnabledRuleSeverity('error'), true);
  assert.equal(isEnabledRuleSeverity('warn'), true);
  assert.equal(isEnabledRuleSeverity(2), true);
  assert.equal(isEnabledRuleSeverity(1), true);
  assert.equal(isEnabledRuleSeverity(['error', {}]), true);
  assert.equal(isEnabledRuleSeverity(['warn', {}]), true);
  assert.equal(isEnabledRuleSeverity('off'), false);
  assert.equal(isEnabledRuleSeverity(0), false);
  assert.equal(isEnabledRuleSeverity(['off']), false);
  assert.equal(isEnabledRuleSeverity([0]), false);
  assert.equal(isEnabledRuleSeverity(undefined), false);
});

test('every custom ESLint rule file in eslint-rules/ is exported by eslint-rules/index.cjs', () => {
  const ruleNames = discoverRuleNames();
  assert.ok(ruleNames.length > 0, 'Expected at least one custom ESLint rule file in eslint-rules/');
  assert.ok(
    localRules && typeof localRules.rules === 'object' && localRules.rules !== null,
    'eslint-rules/index.cjs must export a `rules` object'
  );

  const missingExports = [];
  const invalidExports = [];

  for (const ruleName of ruleNames) {
    if (!Object.prototype.hasOwnProperty.call(localRules.rules, ruleName)) {
      missingExports.push(ruleName);
      continue;
    }
    const ruleModule = localRules.rules[ruleName];
    if (!ruleModule || typeof ruleModule.create !== 'function') {
      invalidExports.push(ruleName);
    }
  }

  assert.deepEqual(
    missingExports,
    [],
    `Custom ESLint rule(s) on disk are missing from eslint-rules/index.cjs: ${missingExports.join(', ')}`
  );
  assert.deepEqual(
    invalidExports,
    [],
    `Custom ESLint rule(s) in eslint-rules/index.cjs do not export a valid create() function: ${invalidExports.join(', ')}`
  );

  const exportedNames = Object.keys(localRules.rules).sort();
  assert.deepEqual(
    exportedNames,
    ruleNames,
    'eslint-rules/index.cjs exports must match the rule files in eslint-rules/ 1:1'
  );
});

test('every custom ESLint rule is enabled in eslint.config.js for src/**/*.{ts,tsx}', () => {
  const ruleNames = discoverRuleNames();
  const srcBlock = findSrcCustomRulesBlock(eslintConfig);

  assert.ok(
    srcBlock,
    'Could not find the `src/**/*.{ts,tsx}` config block with `custom-rules` plugin in eslint.config.js'
  );
  assert.ok(
    srcBlock.rules && typeof srcBlock.rules === 'object',
    'The `src/**/*.{ts,tsx}` config block in eslint.config.js must define a `rules` object'
  );

  const unwiredOrDisabled = [];
  for (const ruleName of ruleNames) {
    const qualifiedName = `custom-rules/${ruleName}`;
    const configEntry = srcBlock.rules[qualifiedName];
    if (!isEnabledRuleSeverity(configEntry)) {
      unwiredOrDisabled.push(`${qualifiedName} (${JSON.stringify(configEntry)})`);
    }
  }

  assert.deepEqual(
    unwiredOrDisabled,
    [],
    `Custom ESLint rule(s) must be enabled at 'error' or 'warn' in eslint.config.js for src/**/*.{ts,tsx}: ${unwiredOrDisabled.join(', ')}`
  );
});
