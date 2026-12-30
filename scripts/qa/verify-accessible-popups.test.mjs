/**
 * ============================================================
 * FILE: scripts/qa/verify-accessible-popups.test.mjs
 * PURPOSE:
 *   Accessibility regression tests for the custom ESLint rule
 *   `require-accessible-popup` and static ARIA/keyboard audit checks across
 *   the five remediated popup widgets in CapeWise.
 *
 * RESPONSIBILITIES:
 *   - Verify `require-accessible-popup` flags aria-haspopup triggers missing
 *     aria-controls, role="combobox" inputs missing onKeyDown or
 *     aria-activedescendant, and <button> elements nested inside role="option".
 *   - Verify `require-accessible-popup` allows compliant popup triggers,
 *     comboboxes, and option elements.
 *   - Audit PlanningPage.tsx, MunicipalitySelector.tsx, AiProviderBadge.tsx,
 *     TenantSwitcher.tsx, and MapPage.tsx for required ARIA roles, controls,
 *     keyboard handlers, and allowlist removal.
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:quality` and `npm run test:discover` to prevent
 *   regressions against WCAG 2.2 SC 2.1.1, SC 2.4.3, and SC 4.1.2.
 *
 * KEY ELEMENTS:
 *   - lintTsx() helper executing eslint-rules/require-accessible-popup.cjs
 *   - Static ARIA/keyboard audit assertions for all five popup widgets
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:module
 *   - eslint, @typescript-eslint/parser
 *   - ../../eslint-rules/require-accessible-popup.cjs
 *   - ../../eslint-jsx-a11y-legacy-allowlist.mjs
 *
 * DATA FLOW:
 *   Input:  Synthetic JSX fixtures and source files of the five audited widgets
 *   Output: Test assertions validating ESLint rule and popup ARIA/keyboard wiring
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial test suite for require-accessible-popup and popup audit.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test scripts/qa/verify-accessible-popups.test.mjs`.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Linter } from 'eslint';
import tsParser from '@typescript-eslint/parser';
import { JSX_A11Y_LEGACY_ALLOWLIST } from '../../eslint-jsx-a11y-legacy-allowlist.mjs';

const require = createRequire(import.meta.url);
const rule = require('../../eslint-rules/require-accessible-popup.cjs');
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');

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
              'require-accessible-popup': rule,
            },
          },
        },
        rules: {
          'custom-rules/require-accessible-popup': 'error',
        },
      },
    ],
    'TestPopup.tsx',
  );
}

test('require-accessible-popup flags aria-haspopup triggers missing aria-controls', () => {
  const invalidCases = [
    'const A = () => <button type="button" aria-haspopup="listbox" aria-expanded={false}>Pick</button>;',
    'const B = () => <button type="button" aria-haspopup="menu" aria-controls="">Menu</button>;',
    'const C = () => <button type="button" aria-haspopup="dialog" aria-controls={undefined}>Open</button>;',
  ];

  for (const code of invalidCases) {
    const messages = lintTsx(code);
    assert.equal(messages.length, 1, `Expected 1 error for: ${code}, got ${JSON.stringify(messages)}`);
    assert.equal(messages[0].ruleId, 'custom-rules/require-accessible-popup');
    assert.equal(messages[0].messageId, 'missingAriaControls');
  }
});

test('require-accessible-popup flags role="combobox" missing onKeyDown or aria-activedescendant', () => {
  const missingBoth = lintTsx(
    'const A = () => <input type="text" role="combobox" aria-controls="list" aria-expanded={false} />;',
  );
  assert.equal(missingBoth.length, 2);
  assert.deepEqual(
    missingBoth.map((m) => m.messageId).sort(),
    ['missingComboboxActiveDescendant', 'missingComboboxKeyDown'],
  );

  const missingKeyDown = lintTsx(
    'const B = () => <input type="text" role="combobox" aria-activedescendant={activeId} />;',
  );
  assert.equal(missingKeyDown.length, 1);
  assert.equal(missingKeyDown[0].messageId, 'missingComboboxKeyDown');

  const missingActiveDesc = lintTsx(
    'const C = () => <input type="text" role="combobox" onKeyDown={handleKeyDown} />;',
  );
  assert.equal(missingActiveDesc.length, 1);
  assert.equal(missingActiveDesc[0].messageId, 'missingComboboxActiveDescendant');
});

test('require-accessible-popup flags <button> nested inside role="option"', () => {
  const nestedButton = lintTsx(
    'const A = () => <ul role="listbox"><li role="option" aria-selected={false}><button type="button">Pick</button></li></ul>;',
  );
  assert.equal(nestedButton.length, 1);
  assert.equal(nestedButton[0].messageId, 'nestedButtonInOption');

  const nestedCustomButton = lintTsx(
    'const B = () => <div role="listbox"><div role="option" aria-selected={false}><Button>Pick</Button></div></div>;',
  );
  assert.equal(nestedCustomButton.length, 1);
  assert.equal(nestedCustomButton[0].messageId, 'nestedButtonInOption');
});

test('require-accessible-popup allows compliant popup triggers, comboboxes, and options', () => {
  const validCases = [
    'const A = () => <button type="button" aria-haspopup="listbox" aria-controls={listboxId} aria-expanded={isOpen}>Pick</button>;',
    'const B = () => <button type="button" aria-haspopup={false}>Static</button>;',
    'const C = () => <input type="text" role="combobox" aria-controls="list" aria-activedescendant={activeId} onKeyDown={onKeyDown} />;',
    'const D = () => <ul role="listbox"><li role="none"><button type="button" role="option" aria-selected={true}>Item</button></li></ul>;',
    'const E = () => <ul role="listbox"><li role="option" aria-selected={false} onClick={select}><span>Item</span></li></ul>;',
  ];

  for (const code of validCases) {
    const messages = lintTsx(code);
    assert.equal(messages.length, 0, `Expected 0 errors for: ${code}, got ${JSON.stringify(messages)}`);
  }
});

test('static ARIA and keyboard audit passes for all five remediated popup widgets', () => {
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

  const lintPopupRule = (src) =>
    lintTsx(src).filter((m) => m.ruleId === 'custom-rules/require-accessible-popup');

  // 1. PlanningPage.tsx
  const planning = read('src/pages/app/PlanningPage.tsx');
  assert.match(planning, /aria-activedescendant=\{activeOptionId\}/);
  assert.match(planning, /onKeyDown=\{handleErfInputKeyDown\}/);
  assert.match(planning, /focusout/);
  assert.doesNotMatch(planning, /setTimeout\(\(\) => setIsErfDropdownOpen\(false\), 180\)/);
  assert.match(planning, /role="status"[\s\S]{0,240}Searching Cape Town parcels/);
  assert.equal(lintPopupRule(planning).length, 0, 'PlanningPage.tsx must pass require-accessible-popup');

  // 2. MunicipalitySelector.tsx
  const muni = read('src/components/map/MunicipalitySelector.tsx');
  assert.match(muni, /usePopupKeyboard/);
  assert.match(muni, /aria-controls=\{listboxId\}/);
  assert.match(muni, /aria-label="Municipalities"/);
  assert.match(muni, /role="status"[\s\S]{0,300}Fetching municipalities/);
  assert.match(muni, /role="status"[\s\S]{0,300}No municipalities found/);
  assert.doesNotMatch(muni, /\bautoFocus\b/);
  assert.equal(lintPopupRule(muni).length, 0, 'MunicipalitySelector.tsx must pass require-accessible-popup');

  // 3. AiProviderBadge.tsx
  const aiBadge = read('src/components/ai/AiProviderBadge.tsx');
  assert.match(aiBadge, /usePopupKeyboard/);
  assert.match(aiBadge, /aria-controls=\{interactive \? listboxId : undefined\}/);
  assert.match(aiBadge, /id=\{listboxId\}/);
  assert.equal(lintPopupRule(aiBadge).length, 0, 'AiProviderBadge.tsx must pass require-accessible-popup');

  // 4. TenantSwitcher.tsx
  const tenant = read('src/components/TenantSwitcher.tsx');
  assert.match(tenant, /usePopupKeyboard/);
  const ariaControlsMatches = tenant.match(/aria-controls=\{isOpen \? listboxId : undefined\}/g) ?? [];
  assert.ok(ariaControlsMatches.length >= 2, 'TenantSwitcher must wire conditional aria-controls on collapsed and expanded triggers');
  assert.doesNotMatch(tenant, /if\s*\(isCollapsed\)\s*\{\s*return\s*\(/, 'TenantSwitcher must not return early in collapsed mode without rendering the listbox popup');
  assert.match(tenant, /role="group"\s+aria-labelledby=\{platformGroupLabelId\}/);
  assert.match(tenant, /role="group"\s+aria-labelledby=\{assignedGroupLabelId\}/);
  assert.equal(lintPopupRule(tenant).length, 0, 'TenantSwitcher.tsx must pass require-accessible-popup');

  // 5. MapPage.tsx
  const mapPage = read('src/pages/app/MapPage.tsx');
  assert.match(mapPage, /usePopupKeyboard/);
  assert.match(mapPage, /role="menu"/);
  assert.match(mapPage, /aria-label="Map coordinate actions"/);
  const menuItemMatches = mapPage.match(/role="menuitem"/g) ?? [];
  assert.ok(menuItemMatches.length >= 4, 'MapPage context menu must declare 4 role="menuitem" actions');
  assert.match(mapPage, /e\.key === 'ContextMenu' \|\| \(e\.shiftKey && e\.key === 'F10'\)/);
  assert.equal(lintPopupRule(mapPage).length, 0, 'MapPage.tsx must pass require-accessible-popup');

  // 6. Legacy allowlist cleanup
  for (const removed of [
    'src/components/TenantSwitcher.tsx',
    'src/components/ai/AiProviderBadge.tsx',
    'src/components/map/MunicipalitySelector.tsx',
  ]) {
    assert.ok(
      !JSX_A11Y_LEGACY_ALLOWLIST.includes(removed),
      `${removed} must be removed from JSX_A11Y_LEGACY_ALLOWLIST`,
    );
  }
});
