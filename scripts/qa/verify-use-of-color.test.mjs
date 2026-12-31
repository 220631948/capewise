/**
 * ============================================================
 * FILE: scripts/qa/verify-use-of-color.test.mjs
 * PURPOSE:
 *   Automated regression test suite for WCAG 2.2 SC 1.4.1 (Use of Color)
 *   and Technique G183 link contrast & shape-coded status indicators.
 *
 * RESPONSIBILITIES:
 *   - Verify src/index.css defines --link-prose tokens (:root G183 >=3.0:1 vs
 *     prose and >=4.5:1 vs bg; .dark and .public-editorial >=4.5:1 across
 *     bg-canvas, bg-elevated, and bg-muted)
 *   - Verify all five remediated components pass with zero violations and
 *     consume the expected InlineLink, Badge, and shared statusIconMap
 *   - Verify synthetic regressions (standalone color-only bg-state-* dots,
 *     non-underlined dark/editorial inline links, and low-contrast light links)
 *     are reliably caught
 *   - Verify valid patterns (non-prose button links, resting underlines,
 *     decorative dots paired with visible text) produce zero false positives
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by scripts/qa/run-discovered-tests.mjs and executed
 *   in CI (jobs.tests) to prevent SC 1.4.1 regressions.
 *
 * KEY ELEMENTS:
 *   - verifyCssLinkTokens, parseCssTokenTables, scanSourceForColorOnlyViolations
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ./verify-use-of-color.mjs
 *
 * DATA FLOW:
 *   Input:  src/index.css, 5 remediated TSX files, synthetic TSX snippets
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Updated assertions after removing obsolete @utility inline-prose-link
 *     and replacing dark color-only G183 checks with resting underline enforcement.
 *   - 2026-12-27: Initial test suite for SC 1.4.1 / G183 remediation.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  REMEDIATED_TARGET_FILES,
  parseCssTokenTables,
  verifyCssLinkTokens,
  scanSourceForColorOnlyViolations,
} from './verify-use-of-color.mjs';

const cssText = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
const tokenTables = parseCssTokenTables(cssText);

test('src/index.css defines AA link tokens across :root, .dark, and .public-editorial surfaces', () => {
  const errors = verifyCssLinkTokens(cssText);
  assert.deepEqual(errors, [], `Expected 0 CSS token errors, got:\n${errors.join('\n')}`);
});

test('all five remediated components pass SC 1.4.1 static checks with zero violations', () => {
  for (const rel of REMEDIATED_TARGET_FILES) {
    const code = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    const violations = scanSourceForColorOnlyViolations(code, rel, tokenTables);
    assert.deepEqual(
      violations,
      [],
      `Expected 0 SC 1.4.1 violations in ${rel}, got: ${JSON.stringify(violations)}`
    );
  }
});

test('remediated components use shared InlineLink and StatusBadge primitives', () => {
  const signInSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/SignInPage.tsx'), 'utf8');
  assert.match(signInSrc, /<InlineLink\b[^>]*>Create an account<\/InlineLink>/);

  const librarySrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/app/LibraryPage.tsx'), 'utf8');
  const libraryMatches = librarySrc.match(/<InlineLink\b[^>]*>Manage /g) || [];
  assert.equal(libraryMatches.length, 5, 'LibraryPage.tsx must apply InlineLink to all 5 empty-state links');

  const watchlistsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/app/WatchlistsPage.tsx'), 'utf8');
  assert.match(watchlistsSrc, /<StatusBadge\b/);

  const diagnosticsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/map/SpatialDiagnosticsOverlay.tsx'),
    'utf8'
  );
  assert.match(diagnosticsSrc, /<StatusBadge\b/);
  assert.doesNotMatch(diagnosticsSrc, /w-2 h-2 rounded-full.*bg-state-/);

  const layerPanelSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/map/LayerPanel.tsx'),
    'utf8'
  );
  assert.match(layerPanelSrc, /<StatusBadge\b[^>]*appearance="icon"/);
  assert.doesNotMatch(layerPanelSrc, /h-2 w-2 rounded-full bg-state-warning/);
});

test('catches synthetic standalone color-only bg-state-* dots', () => {
  const syntheticDotCases = [
    'const A = () => <button aria-label="Symbology"><Palette /><span aria-hidden="true" className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-state-warning" /></button>;',
    'const B = () => <div className="flex items-center gap-1.5"><span>12ms</span><span className="w-2 h-2 rounded-full bg-state-success" /></div>;',
    'const C = () => <div className="flex items-center gap-2"><div className={cn("h-2 w-2 rounded-full", unread ? "bg-state-error" : "bg-surface-300")} /></div>;',
  ];

  for (const code of syntheticDotCases) {
    const violations = scanSourceForColorOnlyViolations(code, 'SyntheticDot.tsx', tokenTables);
    assert.ok(
      violations.some((v) => v.rule === 'color-only-dot'),
      `Expected color-only-dot violation for: ${code}, got ${JSON.stringify(violations)}`
    );
  }
});

test('catches synthetic low-contrast and non-underlined dark inline prose links', () => {
  const syntheticLinkCases = [
    'const A = () => <div className="bg-surface-950"><p className="text-xs text-surface-200">New here? <Link to="/sign-up" className="text-primary-400 hover:text-primary-300">Create an account</Link></p></div>;',
    'const B = () => <p className="text-sm text-surface-500">No items. <Link to="/app/drawings" className="font-semibold text-primary-600 hover:underline">Manage drawings</Link></p>;',
    'const C = () => <p className="text-sm text-fg-primary">See <Link to="/app/watchlists" className="dark:text-primary-400 hover:underline focus-visible:underline">Watchlists</Link>.</p>;',
  ];

  for (const code of syntheticLinkCases) {
    const violations = scanSourceForColorOnlyViolations(code, 'SyntheticLink.tsx', tokenTables);
    assert.ok(
      violations.some((v) => v.rule === 'low-contrast-inline-link'),
      `Expected low-contrast-inline-link violation for: ${code}, got ${JSON.stringify(violations)}`
    );
  }
});

test('allows resting underlines, non-prose button links, and dots paired with visible text', () => {
  const validCases = [
    'const A = () => <div className="bg-surface-950"><p className="text-xs text-surface-200">New here? <Link to="/sign-up" className="underline text-primary-400 hover:text-primary-300">Create an account</Link></p></div>;',
    'const B = () => <p className="text-xs text-state-warning">2 alerts — see <Link to="/app/watchlists" className="underline">Watchlists</Link>.</p>;',
    'const C = () => <div><Link to="/app/map" className="inline-flex items-center rounded-lg border px-3 py-2 text-xs text-primary-600">Open map</Link></div>;',
    'const D = () => <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-state-success" aria-hidden="true" /><span>Healthy</span></span>;',
  ];

  for (const code of validCases) {
    const violations = scanSourceForColorOnlyViolations(code, 'ValidCase.tsx', tokenTables);
    assert.deepEqual(
      violations,
      [],
      `Expected 0 violations for valid case: ${code}, got ${JSON.stringify(violations)}`
    );
  }
});
