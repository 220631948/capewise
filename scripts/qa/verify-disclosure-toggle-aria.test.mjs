/**
 * ============================================================
 * FILE: scripts/qa/verify-disclosure-toggle-aria.test.mjs
 * PURPOSE:
 *   Static accessibility regression test for the custom ESLint rule
 *   `require-stateful-button-aria` and the shared `Disclosure` /
 *   `ToggleButton` / `ToggleGroup` UI primitives.
 *
 * RESPONSIBILITIES:
 *   - Verify `require-stateful-button-aria` flags disclosure triggers missing
 *     `aria-expanded`, toggle/filter/mode buttons missing `aria-pressed`, and
 *     buttons setting both `aria-expanded` and `aria-pressed`.
 *   - Verify `require-stateful-button-aria` allows `DisclosureTrigger`,
 *     `ToggleButton`, `asChild` composition, explicit `aria-expanded`/`aria-pressed`,
 *     and composite ARIA widget roles (`tab`, `switch`, `checkbox`, `radio`).
 *   - Verify `src/components/ui/Disclosure.tsx`, `src/components/ui/ToggleButton.tsx`,
 *     and `src/components/ui/index.ts` export the required primitives and props.
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:quality` to prevent regressions against
 *   WCAG 2.2 SC 4.1.2 (Name, Role, Value, Level A) and failure F15.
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
const rule = require('../../eslint-rules/require-stateful-button-aria.cjs');

function lintTsx(code, options = []) {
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
              'require-stateful-button-aria': rule,
            },
          },
        },
        rules: {
          'custom-rules/require-stateful-button-aria': ['error', ...options],
        },
      },
    ],
    'TestComponent.tsx'
  );
}

test('require-stateful-button-aria flags disclosure buttons missing aria-expanded', () => {
  const invalidCases = [
    'const A = () => <button type="button" onClick={() => setExpanded(!expanded)}>Details</button>;',
    'const B = () => <Button onClick={() => setShowSchemaGuide((p) => !p)}>Guide</Button>;',
    'const C = () => <IconButton icon={ChevronDown} label="Toggle" onClick={onToggleExpand} />;',
    'const D = () => <button type="button" onClick={() => setIsPanelOpen(!isPanelOpen)}>Panel</button>;',
  ];

  for (const code of invalidCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].ruleId, 'custom-rules/require-stateful-button-aria');
    assert.match(messages[0].message, /aria-expanded/);
  }
});

test('require-stateful-button-aria flags toggle/filter/mode buttons missing aria-pressed', () => {
  const invalidCases = [
    'const A = () => <button type="button" onClick={() => setIsPlaying(!isPlaying)}>Play</button>;',
    'const B = () => <button type="button" onClick={handleToggleMask}>Mask</button>;',
    'const C = () => <button type="button" onClick={() => setSelectedFilter("ALL")} className={selectedFilter === "ALL" ? "bg-primary-500" : "bg-muted"}>All</button>;',
    'const D = () => <Button onClick={() => setMetric("roi")} variant={metric === "roi" ? "default" : "outline"}>ROI</Button>;',
  ];

  for (const code of invalidCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].ruleId, 'custom-rules/require-stateful-button-aria');
    assert.match(messages[0].message, /aria-pressed/);
  }
});

test('require-stateful-button-aria flags conflicting aria-expanded and aria-pressed', () => {
  const code =
    'const A = () => <button type="button" aria-expanded={open} aria-pressed={open} onClick={() => setOpen(!open)}>Toggle</button>;';
  const messages = lintTsx(code);
  assert.equal(messages.length, 1);
  assert.match(messages[0].message, /Do not set both aria-expanded and aria-pressed/);
});

test('require-stateful-button-aria allows DisclosureTrigger, ToggleButton, asChild, explicit ARIA, and composite roles', () => {
  const validCases = [
    'const A = () => <DisclosureTrigger expanded={open} onClick={() => setOpen(!open)}>Details</DisclosureTrigger>;',
    'const B = () => <DisclosureTrigger expanded={open} asChild><Button onClick={() => setOpen(!open)}>Guide</Button></DisclosureTrigger>;',
    'const C = () => <ToggleButton pressed={active} onClick={() => setActive(!active)}>Play</ToggleButton>;',
    'const D = () => <ToggleButton pressed={active} asChild><Button onClick={handleToggleMask}>Mask</Button></ToggleButton>;',
    'const E = () => <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Details</button>;',
    'const F = () => <button type="button" aria-pressed={active} onClick={() => setSelectedFilter("ALL")} className={selectedFilter === "ALL" ? "a" : "b"}>All</button>;',
    'const G = () => <button type="button" role="tab" onClick={() => setActiveTab("a")} className={activeTab === "a" ? "a" : "b"}>Tab</button>;',
    'const H = () => <button type="button" role="switch" onClick={() => setIsActive(!isActive)}>Switch</button>;',
    'const I = () => <button type="button" onClick={() => onSubmit()}>Save</button>;',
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

test('Disclosure.tsx, ToggleButton.tsx, and ui/index.ts export required primitives', () => {
  const disclosurePath = path.resolve(process.cwd(), 'src/components/ui/Disclosure.tsx');
  const togglePath = path.resolve(process.cwd(), 'src/components/ui/ToggleButton.tsx');
  const indexPath = path.resolve(process.cwd(), 'src/components/ui/index.ts');

  const disclosureSrc = fs.readFileSync(disclosurePath, 'utf8');
  assert.match(disclosureSrc, /export function Disclosure\b/);
  assert.match(disclosureSrc, /export function DisclosureTrigger\b/);
  assert.match(disclosureSrc, /export function DisclosureContent\b/);
  assert.match(disclosureSrc, /expanded:\s*boolean/);
  assert.match(disclosureSrc, /aria-expanded=\{expanded\}/);
  assert.match(disclosureSrc, /React\.useId\(\)/);

  const toggleSrc = fs.readFileSync(togglePath, 'utf8');
  assert.match(toggleSrc, /export function ToggleButton\b/);
  assert.match(toggleSrc, /export function ToggleGroup\b/);
  assert.match(toggleSrc, /pressed:\s*boolean/);
  assert.match(toggleSrc, /aria-pressed=\{pressed\}/);
  assert.match(toggleSrc, /role="group"/);
  assert.match(toggleSrc, /aria-label=\{label\}/);

  const indexSrc = fs.readFileSync(indexPath, 'utf8');
  assert.match(indexSrc, /\bDisclosure\b/);
  assert.match(indexSrc, /\bDisclosureTrigger\b/);
  assert.match(indexSrc, /\bDisclosureContent\b/);
  assert.match(indexSrc, /\bToggleButton\b/);
  assert.match(indexSrc, /\bToggleGroup\b/);
});
