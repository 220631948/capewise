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
const noCustomRadiogroupRule = require('../../eslint-rules/no-custom-radiogroup.cjs');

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

function lintRadiogroupTsx(code, filename = 'src/components/SampleWidget.tsx') {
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
            'no-custom-radiogroup': noCustomRadiogroupRule,
          },
        },
      },
      rules: {
        'custom-rules/no-custom-radiogroup': 'error',
      },
    },
  ], filename);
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

test('no-custom-radiogroup flags raw role="radiogroup" and role="radio" outside RadioGroup.tsx', () => {
  const invalidCases = [
    'const A = () => <div role="radiogroup"><button type="button" role="radio">One</button></div>;',
    'const B = () => <div role="radiogroup"><button type="button">One</button></div>;',
    'const C = () => <button type="button" role="radio" aria-checked={true}>One</button>;',
  ];

  for (const code of invalidCases) {
    const messages = lintRadiogroupTsx(code);
    assert.ok(
      messages.length >= 1,
      `Expected >= 1 lint error for: ${code}, got ${JSON.stringify(messages)}`
    );
    assert.ok(
      messages.every((m) => m.ruleId === 'custom-rules/no-custom-radiogroup'),
      `Unexpected ruleId in ${JSON.stringify(messages)}`
    );
  }
});

test('no-custom-radiogroup allows native <input type="radio"> groups, RadioGroup primitive, and RadioGroup.tsx', () => {
  const validCases = [
    'const A = () => <div role="radiogroup" aria-label="Scope"><label><input type="radio" name="s" value="a" />A</label></div>;',
    `function ScopeRadio() { return <label><input type="radio" name="s" /></label>; }
     const B = () => <div role="radiogroup" aria-label="Scope"><ScopeRadio /></div>;`,
    'const C = () => <RadioGroup value="a"><RadioGroupItem value="a">A</RadioGroupItem></RadioGroup>;',
  ];

  for (const code of validCases) {
    const messages = lintRadiogroupTsx(code);
    assert.equal(
      messages.length,
      0,
      `Expected 0 lint errors for: ${code}, got ${JSON.stringify(messages)}`
    );
  }

  // Exempt inside src/components/ui/RadioGroup.tsx
  const exemptMessages = lintRadiogroupTsx(
    'const P = () => <div role="radiogroup"><button type="button" role="radio">A</button></div>;',
    'src/components/ui/RadioGroup.tsx'
  );
  assert.equal(exemptMessages.length, 0);
});
