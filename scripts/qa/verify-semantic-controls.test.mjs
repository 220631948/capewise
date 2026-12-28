/**
 * ============================================================
 * FILE: scripts/qa/verify-semantic-controls.test.mjs
 * PURPOSE:
 *   Static accessibility regression test for the custom ESLint rule
 *   `no-clickable-non-semantic` and shared `SortableTableHead` contract.
 *
 * RESPONSIBILITIES:
 *   - Verify `no-clickable-non-semantic` flags actionable clickable
 *     non-semantic elements (div, span, th, tr, li, img, article, motion.div).
 *   - Verify `no-clickable-non-semantic` allows native interactive elements,
 *     stopPropagation-only wrappers, aria-hidden="true" backdrop scrims,
 *     and ARIA composite widgets with keyboard handlers.
 *   - Verify `src/components/ui/Table.tsx` exports `SortableTableHead`
 *     with `aria-sort` and `<button type="button">`.
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:quality` to prevent regressions against
 *   WCAG 2.2 SC 2.1.1 (Keyboard) and SC 4.1.2 (Name, Role, Value).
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
const rule = require('../../eslint-rules/no-clickable-non-semantic.cjs');
const noCustomRadioRule = require('../../eslint-rules/no-custom-radio-button.cjs');

function lintTsx(code) {
  const linter = new Linter({ configType: 'flat' });
  return linter.verify(code, [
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
            'no-clickable-non-semantic': rule,
          },
        },
      },
      rules: {
        'custom-rules/no-clickable-non-semantic': 'error',
      },
    },
  ], 'TestComponent.tsx');
}

test('no-clickable-non-semantic flags actionable non-semantic elements', () => {
  const invalidCases = [
    'const A = () => <div onClick={() => doThing()}>Click</div>;',
    'const B = () => <th onClick={() => sort()}>Name</th>;',
    'const C = () => <tr onClick={() => open()}><td>Row</td></tr>;',
    'const D = () => <li role="button" onClick={() => pick()}>Item</li>;',
    'const E = () => <img src="x.png" alt="x" onClick={() => zoom()} />;',
    'const F = () => <article onClick={() => select()}>Card</article>;',
    'const G = () => <motion.div onClick={() => nav()}>Card</motion.div>;',
  ];

  for (const code of invalidCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].ruleId, 'custom-rules/no-clickable-non-semantic');
  }
});

test('no-clickable-non-semantic allows native controls, scrims, stopPropagation, and composite widgets', () => {
  const validCases = [
    'const A = () => <button type="button" onClick={() => doThing()}>Click</button>;',
    'const B = () => <a href="/app" onClick={() => track()}>Link</a>;',
    'const C = () => <div aria-hidden="true" onClick={() => close()} />;',
    'const D = () => <motion.div aria-hidden="true" onClick={() => close()} />;',
    'const E = () => <div onClick={(e) => e.stopPropagation()}>Dialog</div>;',
    'const F = () => <div role="slider" tabIndex={0} onClick={() => snap()} onKeyDown={() => step()} />;',
    'const G = () => <tr role="row" tabIndex={0} onClick={() => focus()} onKeyDown={() => nav()} />;',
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

test('Table.tsx exports SortableTableHead with aria-sort and native button', () => {
  const tablePath = path.resolve(process.cwd(), 'src/components/ui/Table.tsx');
  const content = fs.readFileSync(tablePath, 'utf8');
  assert.match(content, /\bSortableTableHead\b/);
  assert.match(content, /export\s*\{[^}]*\bSortableTableHead\b[^}]*\}/);
  assert.match(content, /aria-sort=/);
  assert.match(content, /<button\b[\s\S]*?type="button"/);
});

function lintRadioTsx(code, filename = 'TestComponent.tsx') {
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
              'no-custom-radio-button': noCustomRadioRule,
            },
          },
        },
        rules: {
          'custom-rules/no-custom-radio-button': 'error',
        },
      },
    ],
    filename
  );
}

test('no-custom-radio-button flags hand-rolled role="radio" controls outside RadioGroup.tsx', () => {
  const invalidCases = [
    'const A = () => <button type="button" role="radio" aria-checked={true}>Opt A</button>;',
    'const B = () => <div role="radio" aria-checked={false}>Opt B</div>;',
    'const C = () => <button type="button" role={"radio"} aria-checked={false}>Opt C</button>;',
  ];

  for (const code of invalidCases) {
    const messages = lintRadioTsx(code, 'src/components/ExampleGroup.tsx');
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].ruleId, 'custom-rules/no-custom-radio-button');
  }
});

test('no-custom-radio-button allows native radio inputs, role="radiogroup", and RadioGroup.tsx', () => {
  const validCases = [
    {
      code: 'const A = () => <label className="relative"><input type="radio" name="g" value="a" className="sr-only" />A</label>;',
      filename: 'src/components/ExampleGroup.tsx',
    },
    {
      code: 'const B = () => <div role="radiogroup" aria-label="Theme"><RadioGroupOption value="light">Light</RadioGroupOption></div>;',
      filename: 'src/components/ExampleGroup.tsx',
    },
    {
      code: 'const C = () => <button type="button" role="radio" aria-checked={true}>Primitive</button>;',
      filename: 'src/components/ui/RadioGroup.tsx',
    },
  ];

  for (const { code, filename } of validCases) {
    const messages = lintRadioTsx(code, filename);
    assert.equal(
      messages.length,
      0,
      `Expected 0 lint errors for: ${code} (${filename}), got ${JSON.stringify(messages)}`
    );
  }
});
