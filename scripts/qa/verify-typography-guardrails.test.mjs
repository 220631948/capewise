/**
 * ============================================================
 * FILE: scripts/qa/verify-typography-guardrails.test.mjs
 * PURPOSE:
 *   Static typography regression test for the custom ESLint rule
 *   `custom-rules/no-arbitrary-text-size`, native variable font weight
 *   ranges in `src/index.css`, and migrated hotspot exclusion from
 *   `eslint-arbitrary-text-size-legacy-allowlist.mjs`.
 *
 * RESPONSIBILITIES:
 *   - Verify `no-arbitrary-text-size` rejects any `text-[...px]` class
 *     (including responsive/state variants and sub-10px values) by default.
 *   - Verify `{ minAllowedPx: 10 }` (legacy allowlist mode) still errors
 *     on sub-10px classes while permitting >=10px legacy debt.
 *   - Verify semantic `@theme` typography classes (`text-meta`, `text-small`,
 *     `text-body`, `text-h1`..`text-display-xl`) and non-px arbitrary values
 *     (`text-[#fff]`, `text-[var(--fg)]`) pass cleanly.
 *   - Verify `src/index.css` declares `font-weight: 100 900` for Inter and
 *     `font-weight: 400 800` for JetBrains Mono.
 *   - Verify the 4 migrated hotspot files are absent from the legacy allowlist
 *     and contain zero `text-[...px]` utilities.
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:discover` to prevent regressions against the
 *   CapeWise semantic typography scale and variable font contracts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:module
 *   - eslint (Linter), @typescript-eslint/parser
 *   - eslint-rules/no-arbitrary-text-size.cjs
 *   - eslint-arbitrary-text-size-legacy-allowlist.mjs
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial typography guardrail test suite.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Linter } from 'eslint';
import tsParser from '@typescript-eslint/parser';
import { ARBITRARY_TEXT_SIZE_LEGACY_ALLOWLIST } from '../../eslint-arbitrary-text-size-legacy-allowlist.mjs';

const require = createRequire(import.meta.url);
const rule = require('../../eslint-rules/no-arbitrary-text-size.cjs');

function lintTsx(code, ruleSetting = 'error', filename = 'src/components/NewPanel.tsx') {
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
              'no-arbitrary-text-size': rule,
            },
          },
        },
        rules: {
          'custom-rules/no-arbitrary-text-size': ruleSetting,
        },
      },
    ],
    filename
  );
}

test('no-arbitrary-text-size rejects any text-[...px] in non-allowlisted files', () => {
  const invalidCases = [
    'const A = () => <span className="text-[9px] uppercase">Badge</span>;',
    'const B = () => <span className="text-[8px] font-bold">Micro</span>;',
    'const C = () => <span className="text-[9.5px]">Half</span>;',
    'const D = () => <span className="text-[10px] font-mono">Erf 123</span>;',
    'const E = () => <span className="text-[11px] text-fg-secondary">Meta</span>;',
    'const F = () => <span className={cn("font-medium", "sm:text-[10px]")}>Resp</span>;',
    'const G = () => <span className={`font-bold text-[10px] ${"a"}`}>Tpl</span>;',
  ];

  for (const code of invalidCases) {
    const messages = lintTsx(code, 'error');
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].ruleId, 'custom-rules/no-arbitrary-text-size');
  }
});

test('no-arbitrary-text-size with minAllowedPx: 10 still blocks sub-10px while allowing >=10px legacy debt', () => {
  const sub10Cases = [
    'const A = () => <span className="text-[9px]">Legacy micro</span>;',
    'const B = () => <span className="text-[8px]">Legacy micro 8</span>;',
    'const C = () => <span className="md:text-[9.5px]">Legacy 9.5</span>;',
  ];
  for (const code of sub10Cases) {
    const messages = lintTsx(code, ['error', { minAllowedPx: 10 }]);
    assert.equal(messages.length, 1, `Expected sub-10px error for: ${code}`);
    assert.equal(messages[0].messageId, 'sub10pxTextSize');
  }

  const ge10Cases = [
    'const A = () => <span className="text-[10px]">Legacy 10</span>;',
    'const B = () => <span className="text-[11px]">Legacy 11</span>;',
    'const C = () => <span className="sm:text-[13px]">Legacy 13</span>;',
  ];
  for (const code of ge10Cases) {
    const messages = lintTsx(code, ['error', { minAllowedPx: 10 }]);
    assert.equal(messages.length, 0, `Expected 0 errors for legacy >=10px: ${code}`);
  }
});

test('no-arbitrary-text-size allows semantic @theme tokens, primitives, and non-px text utilities', () => {
  const validCases = [
    'const A = () => <Text variant="meta" tone="secondary">Label</Text>;',
    'const B = () => <MetricValue variant="small" weight="bold">R 1,250,000</MetricValue>;',
    'const C = () => <span className="text-meta text-fg-secondary">Meta</span>;',
    'const D = () => <span className="text-small text-h2 text-body">Scale</span>;',
    'const E = () => <span className="text-[var(--fg-primary)]">Var color</span>;',
  ];

  for (const code of validCases) {
    const messages = lintTsx(code, 'error');
    assert.equal(
      messages.length,
      0,
      `Expected 0 lint errors for: ${code}, got ${JSON.stringify(messages)}`
    );
  }
});

test('src/index.css unlocks native variable font weight ranges for Inter and JetBrains Mono', () => {
  const css = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
  assert.match(
    css,
    /@font-face\s*\{[^}]*font-family:\s*"Inter";[^}]*font-weight:\s*100\s+900;/s,
    'Expected Inter @font-face to declare font-weight: 100 900'
  );
  assert.match(
    css,
    /@font-face\s*\{[^}]*font-family:\s*"JetBrains Mono";[^}]*font-weight:\s*400\s+800;/s,
    'Expected JetBrains Mono @font-face to declare font-weight: 400 800'
  );
});

test('migrated hotspot files are excluded from legacy allowlist and have zero text-[...px] utilities', () => {
  const hotspots = [
    'src/components/workspace/PropertyWorkspacePanel.tsx',
    'src/components/search/OmniSearchPalette.tsx',
    'src/components/map/PropertySpatialContextCard.tsx',
    'src/components/map/ExportDataModal.tsx',
  ];
  const allowlistSet = new Set(ARBITRARY_TEXT_SIZE_LEGACY_ALLOWLIST);
  const arbitraryPxRe = /(?:^|[\s"'`])(?:[a-z0-9-]+:)*text-\[\d+(?:\.\d+)?px\](?=$|[\s"'`])/;

  for (const file of hotspots) {
    assert.ok(
      !allowlistSet.has(file),
      `Migrated hotspot ${file} must not be in ARBITRARY_TEXT_SIZE_LEGACY_ALLOWLIST`
    );
    const content = fs.readFileSync(path.resolve(file), 'utf8');
    assert.ok(
      !arbitraryPxRe.test(content),
      `Migrated hotspot ${file} must not contain any arbitrary text-[...px] utility`
    );
  }
});
