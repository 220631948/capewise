/**
 * ============================================================
 * FILE: scripts/qa/verify-no-custom-overlays.test.mjs
 * PURPOSE:
 *   Unit tests for `scripts/qa/verify-no-custom-overlays.mjs` verifying
 *   positive controls (flags hand-rolled fixed inset-0 overlays), comment
 *   ignoring, `src/components/ui/` exemption, and narrow allowlist guards.
 *
 * RESPONSIBILITIES:
 *   - Verify `findCustomOverlayPatterns` catches `fixed inset-0` and `inset-0 fixed`
 *   - Verify comments mentioning `fixed inset-0` do not trigger false positives
 *   - Verify `src/components/ui/*` primitives are exempt
 *   - Verify allowlisted non-modal patterns pass while disallowed lines in the same file fail
 *
 * ARCHITECTURE ROLE:
 *   Self-test for the custom-overlay static QA regression gate.
 *
 * KEY ELEMENTS:
 *   - node:test suite over `findCustomOverlayPatterns`
 *
 * DEPENDENCIES:
 *   - node:test
 *   - node:assert/strict
 *   - ./verify-no-custom-overlays.mjs
 *
 * DATA FLOW:
 *   Input:  synthetic TSX snippets and file paths
 *   Output: pass/fail assertions via node:test
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Initial test suite for custom overlay static QA gate.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test scripts/qa/verify-no-custom-overlays.test.mjs`.
 * ============================================================
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { findCustomOverlayPatterns } from './verify-no-custom-overlays.mjs';

test('flags hand-rolled fixed inset-0 modal overlay outside src/components/ui/', () => {
  const sample = [
    'export function BadModal() {',
    '  return <div className="fixed inset-0 z-50 bg-surface-900/50">Modal</div>;',
    '}',
  ].join('\n');

  const hits = findCustomOverlayPatterns(sample, 'src/components/feature/BadModal.tsx');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 2);
});

test('flags reversed inset-0 fixed class ordering', () => {
  const sample = 'const overlay = <div className="inset-0 fixed z-40" />;';
  const hits = findCustomOverlayPatterns(sample, 'src/components/feature/Backdrop.tsx');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 1);
});

test('ignores comments mentioning fixed inset-0 including after JSX apostrophes', () => {
  const sample = [
    '// Previously used fixed inset-0 overlay here',
    '<p>Don\'t break block comments below</p>',
    '{/* Viewport-anchored by design: `fixed inset-0` */}',
    'export const Clean = () => <div className="relative" />;',
  ].join('\n');

  const hits = findCustomOverlayPatterns(sample, 'src/pages/SourcesPage.tsx');
  assert.equal(hits.length, 0);
});

test('exempts shared UI primitives under src/components/ui/', () => {
  const sample = '<DialogPrimitive.Overlay className="fixed inset-0 z-50" />';
  const hits = findCustomOverlayPatterns(sample, 'src/components/ui/Dialog.tsx');
  assert.equal(hits.length, 0);
});

test('permits allowlisted non-modal background in Landing.tsx but flags modal overlays in same file', () => {
  const decorative = '<div className="pointer-events-none fixed inset-0 z-[1]" />';
  assert.equal(findCustomOverlayPatterns(decorative, 'src/pages/Landing.tsx').length, 0);

  const modal = '<div className="fixed inset-0 z-50 bg-surface-900/60" role="dialog" />';
  assert.equal(findCustomOverlayPatterns(modal, 'src/pages/Landing.tsx').length, 1);
});
