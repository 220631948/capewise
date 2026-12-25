/**
 * ============================================================
 * FILE: scripts/qa/verify-focus-visible-rings.test.mjs
 * PURPOSE:
 *   Static accessibility regression test for the custom ESLint rule
 *   `no-bare-outline-none`.
 *
 * RESPONSIBILITIES:
 *   - Verify `no-bare-outline-none` flags interactive JSX elements
 *     (button, a, input, select, textarea, label, interactive role,
 *     non-negative tabIndex) that apply outline-none, outline-0,
 *     focus:outline-none, or focus-visible:outline-none without a
 *     visible focus ring, border, outline, or ancestor focus-within /
 *     has-[:focus-visible] indicator.
 *   - Verify `focus:ring-0` / `focus-visible:ring-0` are NOT treated
 *     as valid visible focus fallbacks.
 *   - Verify all excluded false-positive patterns pass cleanly:
 *     non-focusable <div> containers, tabIndex={-1} modal backdrops,
 *     inputs inside focus-within:* wrappers, has-[:focus-visible]:*
 *     ancestors, and controls with canonical focus-visible rings.
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:quality` to prevent regressions against
 *   WCAG 2.2 SC 2.4.7 (Focus Visible) and Failure F78.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Linter } from 'eslint';
import tsParser from '@typescript-eslint/parser';

const require = createRequire(import.meta.url);
const rule = require('../../eslint-rules/no-bare-outline-none.cjs');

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
              'no-bare-outline-none': rule,
            },
          },
        },
        rules: {
          'custom-rules/no-bare-outline-none': 'error',
        },
      },
    ],
    'TestComponent.tsx'
  );
}

test('no-bare-outline-none flags interactive controls without visible focus fallback', () => {
  const invalidCases = [
    'const A = () => <button type="button" className="px-3 py-1 focus:outline-none">Mask</button>;',
    'const B = () => <button type="button" className="border-0 outline-0">Roles</button>;',
    'const C = () => <a href="/app" className="outline-none">Home</a>;',
    'const D = () => <input type="text" className="flex-1 bg-transparent border-0 outline-none" />;',
    'const E = () => <input type="password" readOnly className="bg-transparent focus:outline-none focus:ring-0 outline-none" />;',
    'const F = () => <select className="w-full bg-surface-50 focus:outline-none"><option>SR1</option></select>;',
    'const G = () => <textarea className="w-full focus-visible:outline-none" />;',
    'const H = () => <label className="relative flex cursor-pointer focus:outline-none"><input type="radio" className="sr-only" />Admin</label>;',
    'const I = () => <div role="button" className="outline-none">Custom</div>;',
    'const J = () => <div tabIndex={0} className="focus-visible:outline-none">Focusable</div>;',
    'const K = () => <button className={cn("px-2", active && "focus:outline-none")}>Dynamic</button>;',
  ];

  for (const code of invalidCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].ruleId, 'custom-rules/no-bare-outline-none');
  }
});

test('no-bare-outline-none allows non-focusable containers, tabIndex=-1 backdrops, focus-within wrappers, and valid focus rings', () => {
  const validCases = [
    // 1. Non-focusable div without tabIndex or interactive role
    'const A = () => <div className="outline-none">Plain container</div>;',
    // 2. tabIndex={-1} modal container / backdrop (AddBookmarkDialog, MapPresetSelector)
    'const B = () => <div tabIndex={-1} className="outline-none">Modal dialog</div>;',
    'const C = () => <div tabIndex="-1" className="focus:outline-none">Backdrop</div>;',
    // 3. Inputs inside parent focus-within:border-* wrappers (ImpersonationLogs, SuperAdminUsers, TenantDashboard, TenantsPage)
    'const D = () => <div className="border focus-within:border-state-success"><input className="outline-none" /></div>;',
    // 4. Inputs inside parent focus-within:ring-* wrappers (OmniSearchPalette, MunicipalitySelector)
    'const E = () => <div className="focus-within:ring-2 focus-within:ring-focus-ring focus-within:ring-inset"><input className="outline-none" /></div>;',
    // 5. Select inside parent focus-within wrapper (AnalyticsPage region select)
    'const F = () => <div className="focus-within:ring-2 focus-within:ring-focus-ring focus-within:border-primary-500"><select className="focus:outline-none"><option>All</option></select></div>;',
    // 6. Standalone controls with canonical focus-visible rings
    'const G = () => <button type="button" className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50">Mask</button>;',
    'const H = () => <select className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:border-primary-500"><option>SR1</option></select>;',
    // 7. Existing focus:ring-* / focus:border-* fallback
    'const I = () => <input className="focus:outline-none focus:ring-1 focus:ring-primary-500" />;',
    // 8. Ancestor has-[:focus-visible]:* indicator
    'const J = () => <div className="has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus-ring"><button className="outline-none">Item</button></div>;',
    // 9. Radio card label with focus-within ring
    'const K = () => <label className="focus-within:ring-2 focus-within:ring-focus-ring focus-within:ring-offset-2"><input type="radio" className="sr-only" />Admin</label>;',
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
