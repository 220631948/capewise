/**
 * ============================================================
 * FILE: scripts/qa/verify-loading-buttons.test.mjs
 * PURPOSE:
 *   Static accessibility regression test for the custom ESLint rule
 *   `no-nameless-loading-button`.
 *
 * RESPONSIBILITIES:
 *   - Verify `no-nameless-loading-button` rejects <button> and <Button>
 *     elements whose conditional branch or direct children render only a
 *     spinner icon without text, aria-label, or aria-labelledby.
 *   - Verify `no-nameless-loading-button` allows <Button loading={...}>,
 *     buttons preserving sibling text alongside a spinner, buttons with
 *     aria-label / aria-labelledby, and branches with visible or sr-only text.
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:quality` and `npm run test:discover` to prevent
 *   regressions against WCAG 2.2 SC 4.1.2 (Name, Role, Value) and SC 1.1.1
 *   (Non-text Content).
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Linter } from 'eslint';
import tsParser from '@typescript-eslint/parser';

const require = createRequire(import.meta.url);
const rule = require('../../eslint-rules/no-nameless-loading-button.cjs');

function lintTsx(code) {
  const linter = new Linter({ configType: 'flat' });
  return linter.verify(
    code,
    [
      {
        files: ['**/*.tsx'],
        languageOptions: {
          parser: tsParser,
          parserOptions: {
            ecmaFeatures: { jsx: true },
          },
        },
        plugins: {
          'custom-rules': {
            rules: {
              'no-nameless-loading-button': rule,
            },
          },
        },
        rules: {
          'custom-rules/no-nameless-loading-button': 'error',
        },
      },
    ],
    'TestLoadingButton.tsx'
  );
}

test('no-nameless-loading-button rejects buttons that swap their label for a bare spinner', () => {
  const invalidCases = [
    'const A = () => <button disabled={loading}>{loading ? <Loader2 className="w-4 h-4 animate-spin" /> : "Submit"}</button>;',
    'const B = () => <Button disabled={loading}>{loading ? <Loader2 className="w-4 h-4 animate-spin" /> : "Apply"}</Button>;',
    'const C = () => <button disabled={loading}>{loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : "Verify Certificate"}</button>;',
    'const D = () => <button disabled={loading}>{loading ? <span className="inline-flex"><Loader2 className="animate-spin" /></span> : "Save"}</button>;',
    'const E = () => <button disabled={loading}>{loading && <Loader2 className="animate-spin" />}</button>;',
    'const F = () => <button disabled><svg className="h-4 w-4 animate-spin" /></button>;',
    'const G = () => <Button disabled={loading}>{!loading ? "Export" : <Loader2 className="w-4 h-4 animate-spin" />}</Button>;',
  ];

  for (const code of invalidCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].ruleId, 'custom-rules/no-nameless-loading-button');
  }
});

test('no-nameless-loading-button allows shared Button loading prop, sibling labels, aria-label, and sr-only text', () => {
  const validCases = [
    'const A = () => <Button loading={isSubmitting}>Create Workspace</Button>;',
    'const B = () => <Button loading={isSubmitting} loadingLabel="Creating...">Create Workspace</Button>;',
    'const C = () => <Button disabled={loading}>{loading ? <Loader2 className="animate-spin" /> : <RefreshCw />} Sync & Import</Button>;',
    'const D = () => <Button disabled={loading}>{loading ? <Loader2 className="animate-spin" /> : <RefreshCw />}{hasFolder ? "Sync Folder" : "Create Folder"}</Button>;',
    'const E = () => <button disabled={loading} aria-label="Refresh telemetry">{loading ? <Loader2 className="animate-spin" /> : <RefreshCw />}</button>;',
    'const F = () => <button disabled={loading} aria-labelledby="refresh-heading">{loading ? <Loader2 className="animate-spin" /> : <RefreshCw />}</button>;',
    'const G = () => <button disabled={loading}>{loading ? <><Loader2 className="animate-spin" aria-hidden="true" /> Saving...</> : "Save"}</button>;',
    'const H = () => <button disabled={loading}>{loading ? <><Loader2 className="animate-spin" aria-hidden="true" /><span className="sr-only">Submitting</span></> : "Submit"}</button>;',
  ];

  for (const code of validCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      0,
      `Expected 0 lint errors for: ${code}, got ${JSON.stringify(messages)}`
    );
  }
});
