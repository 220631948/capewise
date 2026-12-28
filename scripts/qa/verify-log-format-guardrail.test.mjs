/**
 * ============================================================
 * FILE: scripts/qa/verify-log-format-guardrail.test.mjs
 * PURPOSE:
 *   Unit test suite for the custom ESLint guardrail
 *   `eslint-rules/no-dynamic-console-format.cjs` and its registration
 *   in `eslint-rules/index.cjs`.
 *
 * RESPONSIBILITIES:
 *   - Verify multi-argument console.{log,info,warn,error,debug,trace} calls
 *     with interpolated template literals as the first argument are flagged
 *   - Verify static format strings, expression-free template literals, and
 *     single-argument console.* calls are allowed
 *   - Verify eslint-rules/index.cjs exports `no-dynamic-console-format`
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Linter } from 'eslint';
import tsParser from '@typescript-eslint/parser';

const require = createRequire(import.meta.url);
const localRules = require('../../eslint-rules/index.cjs');
const rule = require('../../eslint-rules/no-dynamic-console-format.cjs');

function lintTs(code) {
  const linter = new Linter({ configType: 'flat' });
  return linter.verify(
    code,
    [
      {
        files: ['**/*.ts'],
        languageOptions: {
          parser: tsParser,
        },
        plugins: {
          'custom-rules': {
            rules: {
              'no-dynamic-console-format': rule,
            },
          },
        },
        rules: {
          'custom-rules/no-dynamic-console-format': 'error',
        },
      },
    ],
    'sample.ts'
  );
}

test('eslint-rules/index.cjs registers no-dynamic-console-format', () => {
  assert.equal(typeof localRules.rules['no-dynamic-console-format'], 'object');
  assert.equal(typeof localRules.rules['no-dynamic-console-format'].create, 'function');
});

test('no-dynamic-console-format flags multi-argument console.* calls with interpolated template literals', () => {
  const invalidCases = [
    'console.log(`[PROXY] Requesting ${url}:`, err);',
    'console.warn(`[IMPERSONATION] Warning for ${targetUid}:`, msg);',
    'console.error(`[MCP HTTP] Error processing ${req.method} for session`, sessionId, err);',
    'console.info(`User ${uid} status:`, status);',
    'console.debug(`Debug ${key}:`, value);',
    'console.trace(`Trace ${id}:`, meta);',
    'console["warn"](`Computed ${url}:`, err);',
  ];

  for (const code of invalidCases) {
    const messages = lintTs(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].ruleId, 'custom-rules/no-dynamic-console-format');
  }
});

test('no-dynamic-console-format allows static format strings and single-argument console calls', () => {
  const validCases = [
    "console.warn('[IMPERSONATION] Warning for %s: %s', sanitizeLogValue(targetUid), sanitizeLogValue(msg));",
    "console.error('[MCP HTTP] Error processing %s for session %s', method, sessionId, err);",
    'console.log(`[INIT] Static template without expressions:`, meta);',
    'console.log(`Single argument template ${uid}`);',
    "console.warn('[PROXY] Blocked URL:', url);",
    'customLogger.warn(`Non-console ${id}:`, err);',
  ];

  for (const code of validCases) {
    const messages = lintTs(code);
    assert.equal(
      messages.length,
      0,
      `Expected 0 lint errors for: ${code}, got ${JSON.stringify(messages)}`
    );
  }
});
