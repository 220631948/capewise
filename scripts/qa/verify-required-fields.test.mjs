/**
 * ============================================================
 * FILE: scripts/qa/verify-required-fields.test.mjs
 * PURPOSE:
 *   Static accessibility regression tests for the custom ESLint rule
 *   `require-form-field-required`, the shared `FormField` primitive,
 *   and the five remediated mandatory forms.
 *
 * RESPONSIBILITIES:
 *   - Verify `require-form-field-required` flags asterisked labels whose
 *     paired control omits both `required` and `aria-required` (including
 *     direct siblings, nested wrappers, implicit wrapping, and conditional
 *     JSX branches).
 *   - Verify `require-form-field-required` allows compliant controls with
 *     `required`, `aria-required="true"`, non-trailing asterisks, hidden
 *     inputs, and spread controlProps.
 *   - Verify the five remediated forms pass the ESLint rule and expose
 *     required-field semantics (including SupportPage legend placement).
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:quality` and `npm run test:discover` to prevent
 *   regressions against WCAG 2.2 SC 3.3.2, SC 1.3.1, SC 3.3.1, and ARIA2.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Linter } from 'eslint';
import tsParser from '@typescript-eslint/parser';

const require = createRequire(import.meta.url);
const rule = require('../../eslint-rules/require-form-field-required.cjs');

function lintTsx(code, filename = 'TestForm.tsx') {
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
              'require-form-field-required': rule,
            },
          },
        },
        rules: {
          'custom-rules/require-form-field-required': 'error',
        },
      },
    ],
    filename
  );
}

test('require-form-field-required flags asterisked labels whose paired control omits required and aria-required', () => {
  const invalidCases = [
    'const A = () => <div><label htmlFor="name">Map Title <span>*</span></label><input id="name" type="text" /></div>;',
    'const B = () => <div><label htmlFor="url">GeoJSON Endpoint URL *</label><input id="url" type="url" /></div>;',
    'const C = () => <div><label htmlFor="cat">Enquiry category <span aria-hidden="true">*</span></label><select id="cat"><option value="a">A</option></select></div>;',
    'const D = () => <div><label>Justification <span>*</span></label><textarea /></div>;',
    'const E = () => <div><label htmlFor="erf">Parcel ID *</label><div className="relative"><Input id="erf" /></div></div>;',
    'const F = () => <div><label htmlFor={selectId}>Select Project <span>*</span></label>{isLoading ? <div>Loading</div> : <select id={selectId}><option value="1">One</option></select>}</div>;',
    'const G = () => <label>Email *<input type="email" /></label>;',
    'const H = () => <div><Label htmlFor="msg">Message <span>*</span></Label><Textarea id="msg" required={false} aria-required="false" /></div>;',
  ];

  for (const code of invalidCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].ruleId, 'custom-rules/require-form-field-required');
    assert.equal(messages[0].messageId, 'missingRequiredSemantics');
  }
});

test('require-form-field-required allows compliant required controls, non-trailing asterisks, and FormField usage', () => {
  const validCases = [
    'const A = () => <div><label htmlFor="name">Map Title <span aria-hidden="true">*</span></label><input id="name" type="text" required aria-required="true" /></div>;',
    'const B = () => <div><label htmlFor="url">GeoJSON URL *</label><input id="url" type="url" required /></div>;',
    'const C = () => <div><label htmlFor="cat">Category *</label><select id="cat" aria-required="true"><option value="a">A</option></select></div>;',
    'const D = () => <div><label htmlFor="area">Width * Height</label><input id="area" type="text" /></div>;',
    'const E = () => <div><label htmlFor="opt">Description (Optional)</label><textarea id="opt" /></div>;',
    'const F = () => <div><label htmlFor={id}>Project <span>*</span></label>{isLoading ? <div>Loading</div> : <select id={id} required aria-required="true" />}</div>;',
    'const G = () => <div><label htmlFor="spread">Project <span>*</span></label><select {...controlProps} /></div>;',
    'const H = () => <FormField label="Map Title" required><input type="text" /></FormField>;',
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

test('all five remediated forms pass require-form-field-required and adopt FormField', () => {
  const remediatedFiles = [
    'src/components/admin/ViewAsJustificationDialog.tsx',
    'src/pages/SupportPage.tsx',
    'src/components/map/SaveMapDialog.tsx',
    'src/components/map/openData/CustomFeedTab.tsx',
    'src/components/workspace/LinkToProjectDialog.tsx',
  ];

  for (const relPath of remediatedFiles) {
    const fullPath = path.resolve(process.cwd(), relPath);
    const source = fs.readFileSync(fullPath, 'utf8');
    const messages = lintTsx(source, relPath);
    assert.equal(
      messages.length,
      0,
      `Expected 0 require-form-field-required errors in ${relPath}, got ${JSON.stringify(messages)}`
    );
    assert.match(
      source,
      /<FormField\b/,
      `Expected ${relPath} to use the shared FormField primitive`
    );
  }
});

test('SupportPage places the required-fields legend before the form inputs', () => {
  const supportPath = path.resolve(process.cwd(), 'src/pages/SupportPage.tsx');
  const source = fs.readFileSync(supportPath, 'utf8');
  const legendIndex = source.indexOf('Required fields are marked with');
  const firstInputIndex = source.indexOf('id="support-email"');

  assert.ok(legendIndex > -1, 'SupportPage must include the required-fields legend');
  assert.ok(firstInputIndex > -1, 'SupportPage must include #support-email');
  assert.ok(
    legendIndex < firstInputIndex,
    'SupportPage required-fields legend must appear before the first form input'
  );
});
