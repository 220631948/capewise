/**
 * ============================================================
 * FILE: scripts/qa/verify-target-size-guardrails.test.mjs
 * PURPOSE:
 *   Static accessibility regression test for the custom ESLint rule
 *   `no-undersized-custom-controls` and shared UI kit target-size
 *   contracts (`Switch`, `Checkbox`, `IconButton`).
 *
 * RESPONSIBILITIES:
 *   - Verify `no-undersized-custom-controls` flags raw checkboxes (both
 *     author-sized below 24px and un-dimensioned) without a >=24px label
 *     or explicit >=24px min-w/min-h, hand-rolled switch pills, compact
 *     icon-only `<button>` elements, and sub-24px compact `<button>` elements.
 *   - Verify `no-undersized-custom-controls` allows shared `Checkbox`,
 *     `Switch`, `IconButton`, raw checkboxes inside >=24px wrapping
 *     `<label>` elements, `min-h-6` / `target-min-24` compact buttons,
 *     and true inline-sentence triggers (WCAG 2.2 SC 2.5.8 Inline exception).
 *   - Verify `Switch.tsx`, `Checkbox.tsx`, and `IconButton.tsx` preserve
 *     their WCAG 2.2 SC 2.5.8 target-size contracts.
 *   - Verify `LayerPanel.tsx` uses the shared `Switch` primitive for all
 *     five overlay toggles with zero hand-rolled pill switches.
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:quality` and `npm run test:discover` to
 *   prevent regressions against WCAG 2.2 SC 2.5.8 Target Size (Minimum).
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
const rule = require('../../eslint-rules/no-undersized-custom-controls.cjs');

function lintTsx(code, filename = 'src/components/TestComponent.tsx') {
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
              'no-undersized-custom-controls': rule,
            },
          },
        },
        rules: {
          'custom-rules/no-undersized-custom-controls': 'error',
        },
      },
    ],
    filename
  );
}

test('no-undersized-custom-controls flags sub-24px raw checkboxes, un-dimensioned checkboxes, hand-rolled switch pills, compact icon-only buttons, and sub-24px compact buttons', () => {
  const invalidCases = [
    'const A = () => <input type="checkbox" className="h-3 w-3" />;',
    'const B = () => <input type="checkbox" className="h-3.5 w-3.5 rounded" />;',
    'const C = () => <input type="checkbox" className="h-4 w-4" />;',
    'const D = () => <label className="flex items-center gap-1 py-0.5 text-xs"><input type="checkbox" className="w-3.5 h-3.5" /><span>Toggle</span></label>;',
    'const E = () => <button role="switch" aria-checked={true} onClick={() => {}} className="w-9 h-5 rounded-full" />;',
    'const F = () => <button onClick={() => {}} className={cn("w-8 h-4 rounded-full flex items-center", true ? "bg-primary-500" : "bg-surface-300")} />;',
    // Un-dimensioned raw checkboxes (bare or inside unpadded label)
    'const G = () => <input type="checkbox" />;',
    'const H = () => <input type="checkbox" className="rounded border-surface-300 text-primary-600" />;',
    'const I = () => <label className="flex items-center gap-2 text-xs"><input type="checkbox" className="rounded" /><span>Enable</span></label>;',
    // Compact icon-only buttons lacking >=24x24px sizing
    'const J = () => <button type="button" onClick={() => {}} className="p-1 text-surface-400" aria-label="Close"><X className="w-3.5 h-3.5" /></button>;',
    'const K = () => <button type="button" onClick={() => {}} className="text-surface-400" aria-label="Clear"><X className="w-3 h-3" /></button>;',
    // Sub-24px compact pill/text buttons
    'const L = () => <button type="button" onClick={() => {}} className="px-2 py-0.5 text-[10px] rounded-full">ERF 123</button>;',
    'const M = () => <button type="button" onClick={() => {}} className="text-xs text-primary-500">Reset</button>;',
  ];

  for (const code of invalidCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].ruleId, 'custom-rules/no-undersized-custom-controls');
  }
});

test('no-undersized-custom-controls allows shared primitives, >=24px controls, and inline-sentence triggers', () => {
  const validCases = [
    'const A = () => <Checkbox checked={true} onCheckedChange={() => {}} />;',
    'const B = () => <Switch checked={true} onCheckedChange={() => {}} />;',
    'const C = () => <IconButton size="compact" icon={X} label="Dismiss" />;',
    'const D = () => <label className="inline-flex min-h-[44px] items-center gap-2"><input type="checkbox" className="h-4 w-4" /><span>Include</span></label>;',
    'const E = () => <label className="flex items-center justify-between p-4"><input type="checkbox" className="w-5 h-5" /></label>;',
    'const F = () => <input type="checkbox" className="min-h-[44px] min-w-[44px]" />;',
    'const G = () => <button type="button" className="h-6 w-6 rounded-full" aria-label="Color" />;',
    // Raw checkboxes with >=24px label wrapper or explicit min-h-6 min-w-6
    'const H = () => <label className="inline-flex min-h-6 min-w-6 items-center gap-2 text-xs"><input type="checkbox" className="rounded" /><span>Include</span></label>;',
    'const I = () => <input type="checkbox" className="min-h-6 min-w-6 rounded" />;',
    // Compact pill/text buttons meeting >=24px height via min-h-6 or target-min-24
    'const J = () => <button type="button" onClick={() => {}} className="px-2 py-0.5 text-[11px] min-h-6 rounded-full">ERF 123</button>;',
    'const K = () => <button type="button" onClick={() => {}} className="px-2 py-0.5 text-[10px] target-min-24 rounded">FY2025</button>;',
    // True inline-sentence trigger allowed under WCAG 2.2 SC 2.5.8 Inline exception
    'const L = () => <p className="text-xs">Need help? <button type="button" onClick={() => {}} className="text-xs underline">Reset password</button> now.</p>;',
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

test('shared UI primitives enforce WCAG 2.2 SC 2.5.8 target-size contracts', () => {
  const checkboxSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ui/Checkbox.tsx'),
    'utf8'
  );
  assert.match(checkboxSrc, /\bsize-6\b/, 'Checkbox.tsx must enforce size-6 (24x24px)');
  assert.match(
    checkboxSrc,
    /data-\[state=indeterminate\]/,
    'Checkbox.tsx must style indeterminate state'
  );

  const switchSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ui/Switch.tsx'),
    'utf8'
  );
  assert.match(switchSrc, /\bh-6 w-11\b/, 'Switch.tsx must enforce h-6 w-11 (44x24px)');

  const iconButtonSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ui/IconButton.tsx'),
    'utf8'
  );
  assert.match(
    iconButtonSrc,
    /compact:\s*"min-h-6 min-w-6 h-6 w-6"/,
    'IconButton.tsx must define compact size at 24x24px minimum (Technique C42)'
  );
  assert.match(iconButtonSrc, /sm:\s*"h-11 w-11"/, 'IconButton.tsx must keep sm at 44x44px');
  assert.match(iconButtonSrc, /md:\s*"h-11 w-11"/, 'IconButton.tsx must keep md at 44x44px');
});

test('LayerPanel.tsx uses shared Switch primitive with zero hand-rolled pill switches', () => {
  const layerPanelSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/map/LayerPanel.tsx'),
    'utf8'
  );
  assert.match(
    layerPanelSrc,
    /import\s*\{\s*Switch\s*\}\s*from\s*["']@\/components\/ui\/Switch["']/,
    'LayerPanel.tsx must import shared Switch primitive'
  );
  const switchUsages = layerPanelSrc.match(/<Switch\b/g) || [];
  assert.ok(
    switchUsages.length >= 5,
    `Expected at least 5 <Switch> usages in LayerPanel.tsx, found ${switchUsages.length}`
  );
  assert.doesNotMatch(
    layerPanelSrc,
    /role="switch"/,
    'LayerPanel.tsx must not contain hand-rolled role="switch" buttons'
  );
});
