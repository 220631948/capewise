/**
 * ============================================================
 * FILE: scripts/qa/verify-aria-state-controls.test.mjs
 * PURPOSE:
 *   Static accessibility regression test for the custom ESLint rule
 *   `require-button-aria-state` and the `LayerPanel.tsx` Switch /
 *   DisclosureButton contract.
 *
 * RESPONSIBILITIES:
 *   - Verify `require-button-aria-state` flags stateful disclosure buttons
 *     lacking `aria-expanded`, stateful filter/toggle buttons lacking
 *     `aria-pressed`, and hand-rolled pill switch buttons (`rounded-full`
 *     + `translate-x-`) lacking `role="switch"` + `aria-checked`.
 *   - Verify `require-button-aria-state` allows `DisclosureButton`,
 *     `ToggleButton`, `Switch`, explicit ARIA state attributes, ARIA
 *     composite widget roles (`tab`, `menuitem`, `radio`, `option`, `switch`),
 *     and stateless action buttons.
 *   - Verify `src/components/map/LayerPanel.tsx` uses `<Switch` for its
 *     layer/overlay switches and `<DisclosureButton` for its accordions,
 *     with zero hand-rolled pill switches remaining.
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:quality` to prevent regressions against
 *   WCAG 2.2 SC 4.1.2 (Name, Role, Value, Level A).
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
const rule = require('../../eslint-rules/require-button-aria-state.cjs');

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
              'require-button-aria-state': rule,
            },
          },
        },
        rules: {
          'custom-rules/require-button-aria-state': 'error',
        },
      },
    ],
    'TestComponent.tsx',
  );
}

test('require-button-aria-state flags hand-rolled pill switches without role="switch"', () => {
  const code = `
    const Pill = ({ enabled, onToggle }: { enabled: boolean; onToggle: () => void }) => (
      <button type="button" onClick={onToggle} className={enabled ? "rounded-full bg-primary-500" : "rounded-full bg-surface-200"}>
        <span className={enabled ? "translate-x-4" : "translate-x-0"} />
      </button>
    );
  `;
  const messages = lintTsx(code);
  assert.equal(messages.length, 1, `Expected 1 lint error, got ${JSON.stringify(messages)}`);
  assert.equal(messages[0].ruleId, 'custom-rules/require-button-aria-state');
  assert.equal(messages[0].messageId, 'missingSwitchState');
});

test('require-button-aria-state flags disclosure buttons without aria-expanded', () => {
  const invalidCases = [
    `const A = ({ isOpen, setIsOpen }: any) => (
      <button type="button" onClick={() => setIsOpen(!isOpen)}>
        {isOpen ? <ChevronDown /> : <ChevronRight />}
        Section
      </button>
    );`,
    `const B = ({ expanded, toggleSection }: any) => (
      <button type="button" onClick={() => toggleSection("a")}>
        <ChevronDown className={expanded ? "rotate-180" : ""} />
        Details
      </button>
    );`,
  ];

  for (const code of invalidCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`,
    );
    assert.equal(messages[0].ruleId, 'custom-rules/require-button-aria-state');
    assert.equal(messages[0].messageId, 'missingDisclosureState');
  }
});

test('require-button-aria-state flags stateful toggle/filter buttons without aria-pressed', () => {
  const invalidCases = [
    `const A = ({ activeFilter, setActiveFilter }: any) => (
      <button
        type="button"
        onClick={() => setActiveFilter("all")}
        className={activeFilter === "all" ? "bg-primary-500 text-white" : "bg-surface-100"}
      >
        All
      </button>
    );`,
    `const B = ({ showGrid, setShowGrid }: any) => (
      <button
        type="button"
        onClick={() => setShowGrid(!showGrid)}
        className={showGrid ? "border-primary-500" : "border-surface-200"}
      >
        Grid
      </button>
    );`,
  ];

  for (const code of invalidCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`,
    );
    assert.equal(messages[0].ruleId, 'custom-rules/require-button-aria-state');
    assert.equal(messages[0].messageId, 'missingToggleState');
  }
});

test('require-button-aria-state allows shared primitives, explicit ARIA state, widget roles, and stateless buttons', () => {
  const validCases = [
    // Shared primitives
    `const A = ({ isOpen, setIsOpen }: any) => (
      <DisclosureButton expanded={isOpen} onClick={() => setIsOpen(!isOpen)}>
        <ChevronDown /> Section
      </DisclosureButton>
    );`,
    `const B = ({ active, setActive }: any) => (
      <ToggleButton pressed={active === "all"} onClick={() => setActive("all")}>
        All
      </ToggleButton>
    );`,
    `const C = ({ enabled, setEnabled }: any) => (
      <Switch checked={enabled} onCheckedChange={setEnabled} aria-label="Toggle layer" />
    );`,
    // Explicit ARIA attributes on native button
    `const D = ({ isOpen, setIsOpen }: any) => (
      <button type="button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}>
        <ChevronDown /> Details
      </button>
    );`,
    `const E = ({ active, setActive }: any) => (
      <button type="button" aria-pressed={active} onClick={() => setActive(!active)} className={active ? "bg-primary-500" : "bg-muted"}>
        Filter
      </button>
    );`,
    // Composite widget roles
    `const F = ({ selected, onSelect }: any) => (
      <button type="button" role="tab" aria-selected={selected} onClick={onSelect} className={selected ? "bg-primary-500" : ""}>
        Tab 1
      </button>
    );`,
    `const G = ({ checked, onToggle }: any) => (
      <button type="button" role="switch" aria-checked={checked} onClick={onToggle} className="rounded-full">
        <span className={checked ? "translate-x-4" : "translate-x-0"} />
      </button>
    );`,
    // Stateless action button
    `const H = ({ onSave }: any) => (
      <button type="button" onClick={onSave} className="bg-primary-500 text-white">
        Save
      </button>
    );`,
  ];

  for (const code of validCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      0,
      `Expected 0 lint errors for: ${code}, got ${JSON.stringify(messages)}`,
    );
  }
});

test('LayerPanel.tsx uses Switch for layer toggles and DisclosureButton for section accordions', () => {
  const layerPanelPath = path.resolve(process.cwd(), 'src/components/map/LayerPanel.tsx');
  const content = fs.readFileSync(layerPanelPath, 'utf8');

  // Must import and use shared Switch and DisclosureButton primitives
  assert.match(content, /from\s+["']@\/components\/ui\/Switch["']/);
  assert.match(content, /from\s+["']@\/components\/ui\/DisclosureButton["']/);

  const switchMatches = content.match(/<Switch\b/g) || [];
  assert.ok(
    switchMatches.length >= 5,
    `Expected at least 5 <Switch instances in LayerPanel.tsx, found ${switchMatches.length}`,
  );

  const disclosureMatches = content.match(/<DisclosureButton\b/g) || [];
  assert.ok(
    disclosureMatches.length >= 1,
    `Expected <DisclosureButton instances in LayerPanel.tsx, found ${disclosureMatches.length}`,
  );

  // Must not contain any hand-rolled pill switch buttons
  assert.doesNotMatch(
    content,
    /<button\b[^>]*rounded-full[^>]*>[\s\S]{0,200}translate-x-/,
    'Found hand-rolled pill switch <button> with translate-x- thumb in LayerPanel.tsx',
  );
});
