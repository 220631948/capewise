/**
 * ============================================================
 * FILE: scripts/qa/verify-scroll-padding.test.mjs
 * PURPOSE:
 *   Accessibility regression tests for the custom ESLint rule
 *   `require-scroll-padding` and the Technique C43 CSS rules in
 *   `src/index.css` (WCAG 2.2 SC 2.4.11 Focus Not Obscured — Minimum).
 *
 * RESPONSIBILITIES:
 *   - Verify `require-scroll-padding` flags local scroll containers wrapping
 *     `sticky top-0` elements when `scroll-pad-sticky-header`,
 *     `scroll-pad-project-header`, or `data-scroll-padding-container` is absent.
 *   - Verify `require-scroll-padding` allows protected sticky-header scroll
 *     containers and top-level sticky headers without local overflow containers.
 *   - Verify `require-scroll-padding` flags `fixed bottom-*` non-modal bars
 *     outside `src/components/ui/` that omit `data-fixed-bottom-bar="true"`
 *     (or `fixedBottomBar` on `NonModalDrawer`).
 *   - Verify `require-scroll-padding` allows compliant bottom bars, UI
 *     primitives under `src/components/ui/`, full-height side drawers,
 *     and transient alerts/dialogs.
 *   - Verify `src/index.css` includes the sibling-aware
 *     `main:has([data-fixed-bottom-bar="true"]) .scroll-pad-has-bottom-bar` rule.
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:discover` and `npx tsx --test` to guard
 *   against WCAG 2.2 SC 2.4.11 focus obscuration regressions.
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
const rule = require('../../eslint-rules/require-scroll-padding.cjs');

function lintTsx(code, filename = 'src/components/example/Sample.tsx') {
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
              'require-scroll-padding': rule,
            },
          },
        },
        rules: {
          'custom-rules/require-scroll-padding': 'error',
        },
      },
    ],
    filename
  );
}

test('require-scroll-padding rejects sticky top-0 inside an unprotected scroll container', () => {
  const invalidCases = [
    `const A = () => (
      <div className="overflow-auto max-h-96">
        <table>
          <thead className="sticky top-0 bg-muted"><tr><th scope="col">Col</th></tr></thead>
        </table>
      </div>
    );`,
    `const B = () => (
      <div className="flex-1 overflow-y-auto">
        <div className="sticky top-0 z-10">Header</div>
      </div>
    );`,
    `const C = () => (
      <div className="overflow-x-auto max-h-44">
        <table>
          <thead className="sticky top-0"><tr><th scope="col">Col</th></tr></thead>
        </table>
      </div>
    );`,
  ];

  for (const code of invalidCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].ruleId, 'custom-rules/require-scroll-padding');
    assert.equal(messages[0].messageId, 'missingStickyHeaderScrollPadding');
  }
});

test('require-scroll-padding allows sticky top-0 inside protected scroll containers and top-level headers', () => {
  const validCases = [
    `const A = () => (
      <div className="overflow-x-auto max-h-96 scroll-pad-sticky-header">
        <table>
          <thead className="sticky top-0"><tr><th scope="col">Col</th></tr></thead>
        </table>
      </div>
    );`,
    `const B = () => (
      <div data-scroll-padding-container="true" className="flex-1 overflow-auto">
        <div className="sticky top-0">Header</div>
      </div>
    );`,
    `const C = () => (
      <div className="flex flex-col overflow-y-auto scroll-pad-project-header">
        <div className="sticky top-0">Project header</div>
      </div>
    );`,
    `const D = () => (
      <div className="min-h-screen">
        <header className="sticky top-0 z-50">Top-level page header</header>
      </div>
    );`,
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

test('require-scroll-padding rejects fixed bottom-* non-modal bars without data-fixed-bottom-bar', () => {
  const invalidCases = [
    `const A = () => <div className="fixed bottom-6 left-4 right-6 z-50">Tray</div>;`,
    `const B = () => <div className="fixed bottom-0 left-0 right-0 z-dock">Action bar</div>;`,
    `const C = () => (
      <NonModalDrawer open={true} className="fixed bottom-6 right-6 z-50">
        <div>Drawer</div>
      </NonModalDrawer>
    );`,
  ];

  for (const code of invalidCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].ruleId, 'custom-rules/require-scroll-padding');
    assert.equal(messages[0].messageId, 'missingFixedBottomBarAttr');
  }
});

test('require-scroll-padding allows compliant fixed bottom bars, UI primitives, side drawers, and alerts', () => {
  const validCases = [
    {
      code: `const A = () => <div data-fixed-bottom-bar="true" className="fixed bottom-6 left-4 right-6 z-50">Tray</div>;`,
      file: 'src/components/compare/CompareTray.tsx',
    },
    {
      code: `const B = () => <NonModalDrawer open={true} fixedBottomBar className="fixed bottom-6 right-6 z-50"><div>Studio</div></NonModalDrawer>;`,
      file: 'src/components/map/SpatialSuitabilityStudioDrawer.tsx',
    },
    {
      code: `const C = () => <div className="fixed bottom-0 inset-x-0 z-drawer">UI Primitive</div>;`,
      file: 'src/components/ui/Drawer.tsx',
    },
    {
      code: `const D = () => <NonModalDrawer open={true} className="fixed top-16 right-4 bottom-8 w-[540px]"><div>Side Drawer</div></NonModalDrawer>;`,
      file: 'src/components/valuation/ValuationAppealStudioDrawer.tsx',
    },
    {
      code: `const E = () => <InlineAlert className="fixed bottom-6 right-6 z-50">Toast</InlineAlert>;`,
      file: 'src/contexts/ImpersonationContext.tsx',
    },
    {
      code: `const F = () => <div role="dialog" className="fixed bottom-8 left-1/2 z-50">Dialog</div>;`,
      file: 'src/components/solar/ScreenTab.tsx',
    },
  ];

  for (const { code, file } of validCases) {
    const messages = lintTsx(code, file);
    assert.equal(
      messages.length,
      0,
      `Expected 0 lint errors for ${file}: ${code}, got ${JSON.stringify(messages)}`
    );
  }
});

test('src/index.css defines sibling-aware bottom-bar :has() rule and shared scroll-pad utilities', () => {
  const cssPath = path.resolve(process.cwd(), 'src/index.css');
  const css = fs.readFileSync(cssPath, 'utf8');

  assert.match(
    css,
    /\.scroll-pad-has-bottom-bar:has\(\[data-fixed-bottom-bar="true"\]\)/,
    'Expected descendant .scroll-pad-has-bottom-bar:has([data-fixed-bottom-bar="true"]) selector'
  );
  assert.match(
    css,
    /main:has\(\[data-fixed-bottom-bar="true"\]\)\s+\.scroll-pad-has-bottom-bar/,
    'Expected sibling-aware main:has([data-fixed-bottom-bar="true"]) .scroll-pad-has-bottom-bar selector'
  );
  assert.match(css, /@utility scroll-pad-sticky-header/);
  assert.match(css, /@utility scroll-pad-frozen-cols/);
});
