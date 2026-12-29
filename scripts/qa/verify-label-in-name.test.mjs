/**
 * ============================================================
 * FILE: scripts/qa/verify-label-in-name.test.mjs
 * PURPOSE:
 *   Unit tests for the custom ESLint rule `custom-rules/require-label-in-name`
 *   (WCAG 2.2 SC 2.5.3 Label in Name, Level A) and the shared `Button`
 *   component's `accessibleDescription` (`aria-describedby`) contract.
 *
 * RESPONSIBILITIES:
 *   - Verify literal mismatches, split phrases, responsive secondary text
 *     omissions, and dynamic/toggled-state mismatches trigger lint errors.
 *   - Verify compliant G208 (prefixed visible label), G211 (no aria-label),
 *     icon-only buttons, and single-symbol buttons (+, -, x, ×) pass.
 *   - Verify `Button` wires `accessibleDescription` via `aria-describedby`
 *     both directly and with `asChild` composition.
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:quality` to guard against WCAG 2.2 SC 2.5.3
 *   Label in Name regressions across `src/**\/*.{ts,tsx}`.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Linter } from 'eslint';
import tsParser from '@typescript-eslint/parser';
import { Button } from '../../src/components/ui/Button.tsx';

const require = createRequire(import.meta.url);
const rule = require('../../eslint-rules/require-label-in-name.cjs');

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
              'require-label-in-name': rule,
            },
          },
        },
        rules: {
          'custom-rules/require-label-in-name': 'error',
        },
      },
    ],
    'TestComponent.tsx'
  );
}

test('require-label-in-name flags literal mismatches, split phrases, and dynamic state omissions', () => {
  const invalidCases = [
    // Literal mismatch
    'const A = () => <button type="button" aria-label="View property on map">Locate</button>;',
    // Split phrase (words inserted inside visible label)
    'const B = () => <button type="button" aria-label="Mark all watchlist alerts as read">Mark all read</button>;',
    // Split phrase in template literal
    'const C = ({ erf }: { erf: string }) => <button type="button" aria-label={`Export ERF ${erf} as AutoCAD DXF`}>Export DXF</button>;',
    // Dynamic toggled state mismatch (Copied omitted)
    'const D = ({ copied }: { copied: boolean }) => <button type="button" aria-label="Copy WGS84 coordinates">{copied ? "Copied" : "Copy Coordinates"}</button>;',
    // Paired conditional mismatch
    'const E = ({ open }: { open: boolean }) => <button type="button" aria-label={open ? "Hide parametric buffer tools" : "Show parametric buffer tools"}>{open ? "Hide Buffer" : "Buffer Tools"}</button>;',
    // Responsive secondary text omitted (.csv)
    'const F = () => <Button aria-label="Export 10 records as CSV"><span>CSV</span><span className="hidden sm:inline">.csv</span></Button>;',
    // Responsive secondary text omitted (EPSG:4326)
    'const G = () => <button type="button" aria-label="Live sync — click to re-check"><span>Live sync</span><span aria-hidden="true">|</span><span className="hidden lg:inline">EPSG:4326</span></button>;',
    // Link component with omitted visible subtitle
    'const H = () => <Link to="/app/map" aria-label="CapeWise GIS — go to map"><span>CapeWise GIS</span><span>Cape Town property intelligence</span></Link>;',
    // role="button", role="link", TabsTrigger, and role="tab"
    'const I = () => <div role="button" aria-label="Activate view">Enter Interactive Mode</div>;',
    'const J = () => <span role="link" aria-label="Open documentation">Read Docs</span>;',
    'const K = () => <TabsTrigger value="valuation" aria-label="Valuation & Rates">Value</TabsTrigger>;',
    'const L = () => <div role="tab" aria-label="Valuation & Rates">Value</div>;',
  ];

  for (const code of invalidCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].ruleId, 'custom-rules/require-label-in-name');
  }
});

test('require-label-in-name allows G208, G211, paired dynamic states, icon-only, and single-symbol buttons', () => {
  const validCases = [
    // G211: no aria-label override
    'const A = () => <button type="button">Export DXF</button>;',
    // G208: aria-label starts with exact visible label
    'const B = () => <button type="button" aria-label="Mark all read — watchlist alerts">Mark all read</button>;',
    // G208 with template literal
    'const C = ({ addr }: { addr: string }) => <button type="button" aria-label={`Locate ${addr} on map`}>Locate</button>;',
    // Paired dynamic states matching both branches
    'const D = ({ open }: { open: boolean }) => <button type="button" aria-label={open ? "Hide Buffer — parametric buffer tools" : "Buffer Tools — show parametric buffer tools"}>{open ? "Hide Buffer" : "Buffer Tools"}</button>;',
    // Collapsed-only aria-label paired with negated optional text
    'const E = ({ isCollapsed }: { isCollapsed: boolean }) => <Link to="/app/map" aria-label={isCollapsed ? "CapeWise GIS — go to map" : undefined}>{!isCollapsed && <span>CapeWise GIS</span>}</Link>;',
    // Icon-only buttons
    'const F = () => <button type="button" aria-label="Close modal"><X aria-hidden="true" /></button>;',
    // Single-symbol buttons (+, -, x, ×)
    'const G = () => <button type="button" aria-label="Zoom in">+</button>;',
    'const H = () => <button type="button" aria-label="Zoom out">-</button>;',
    'const I = () => <button type="button" aria-label="Dismiss">x</button>;',
    'const J = () => <button type="button" aria-label="Close">×</button>;',
    // aria-hidden decorative separator ignored
    'const K = () => <button type="button" aria-label="Live sync — status"><span aria-hidden="true">|</span><span>Live sync</span></button>;',
    // sr-only text ignored as non-visible
    'const L = () => <button type="button" aria-label="Close"><span className="sr-only">Close dialog</span><X aria-hidden="true" /></button>;',
    // Non-interactive element with aria-label is ignored
    'const M = () => <section aria-label="Scenario weighting"><h2>Weights</h2></section>;',
    // Button using accessibleDescription instead of aria-label
    'const N = () => <Button accessibleDescription="Export 5 records as CSV"><span>CSV</span><span>.csv</span></Button>;',
    // Chained ternary matching all branches
    "const O = ({ m }: { m: string }) => <button type=\"button\" aria-label={m === 'a' ? 'Off — mode' : m === 'b' ? 'Valuation — mode' : 'Zoning — mode'}>{m === 'a' ? 'Off' : m === 'b' ? 'Valuation' : 'Zoning'}</button>;",
    // TabsTrigger and role="tab" with compliant G208 aria-label
    'const P = () => <TabsTrigger value="valuation" aria-label="Value & Rates">Value</TabsTrigger>;',
    'const Q = () => <div role="tab" aria-label="Value & Rates">Value</div>;',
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

test('Button renders accessibleDescription via aria-describedby without overriding visible label or breaking asChild', () => {
  const html = renderToStaticMarkup(
    React.createElement(
      Button,
      { type: 'button', accessibleDescription: 'Export 12 records as CSV' },
      'CSV'
    )
  );
  const describedByMatch = html.match(/aria-describedby="([^"]+)"/);
  assert.ok(describedByMatch, `Expected aria-describedby attribute in: ${html}`);
  const descId = describedByMatch[1];
  assert.ok(
    html.includes(`<span id="${descId}" class="sr-only">Export 12 records as CSV</span>`),
    `Expected matching sr-only description span in: ${html}`
  );
  assert.ok(!html.includes('aria-label='), 'Button must not set aria-label when using accessibleDescription');

  // Verify merging with existing aria-describedby and asChild composition
  const asChildHtml = renderToStaticMarkup(
    React.createElement(
      Button,
      {
        asChild: true,
        'aria-describedby': 'external-hint',
        accessibleDescription: 'Opens full CSV export',
      },
      React.createElement('a', { href: '/export' }, 'Export CSV')
    )
  );
  const mergedMatch = asChildHtml.match(/aria-describedby="external-hint ([^"]+)"/);
  assert.ok(mergedMatch, `Expected merged aria-describedby on asChild anchor in: ${asChildHtml}`);
  assert.ok(
    asChildHtml.includes(`<span id="${mergedMatch[1]}" class="sr-only">Opens full CSV export</span>`),
    `Expected sr-only span for asChild Button in: ${asChildHtml}`
  );

  // Verify default Button without accessibleDescription renders no extra sr-only span
  const plainHtml = renderToStaticMarkup(React.createElement(Button, { type: 'button' }, 'Save'));
  assert.ok(!plainHtml.includes('aria-describedby='), 'Plain Button should not emit aria-describedby');
  assert.ok(!plainHtml.includes('sr-only'), 'Plain Button should not emit sr-only span');
});
