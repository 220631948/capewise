/**
 * ============================================================
 * FILE: scripts/qa/verify-accessible-overlays.test.mjs
 * PURPOSE:
 *   Static accessibility regression guard for modal overlays, drawers,
 *   and bottom sheets across src/.
 *
 * RESPONSIBILITIES:
 *   - Fail if any component under src/ renders a raw `fixed inset-0`
 *     overlay without using a Radix dialog primitive (Dialog, Sheet,
 *     Drawer, AlertDialog) or the shared `useAccessibleModal` hook.
 *   - Explicitly permit only non-interactive decorative background
 *     layers (`pointer-events-none`) and pre-mount loading splashes
 *     (`role="status"`).
 *   - Guard against regressions of the `OmniSearchPalette` search input
 *     focus indicator (`outline-none focus:ring-0`) per WCAG 2.2 SC 2.4.7.
 *   - Verify that `WorkspacePanelLayout` wires `useAccessibleModal` on
 *     its mobile bottom sheets.
 *
 * ARCHITECTURE ROLE:
 *   Part of `npm run test:quality` CI gate.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *
 * DATA FLOW:
 *   Input:  src/**\/*.{ts,tsx} source files
 *   Output: Pass/fail test assertions with file:line violation reports
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Initial static QA contract for accessible modals and
 *     overlays (WCAG 2.2 SC 2.1.2, 2.4.3, 2.4.7, 4.1.2).
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SRC_DIR = resolve(ROOT, 'src');

/** Radix overlay primitives that legitimately own `fixed inset-0` backdrops. */
const ALLOWED_PRIMITIVE_FILES = new Set([
  'src/components/ui/Dialog.tsx',
  'src/components/ui/Sheet.tsx',
  'src/components/ui/Drawer.tsx',
  'src/components/ui/AlertDialog.tsx',
]);

/** Recursively collect all non-test TypeScript/TSX source files under dir. */
function walkSourceFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (entry === '__tests__' || entry === 'node_modules') continue;
      results.push(...walkSourceFiles(full));
    } else if (
      (entry.endsWith('.tsx') || entry.endsWith('.ts')) &&
      !entry.includes('.test.') &&
      !entry.includes('.spec.')
    ) {
      results.push(full);
    }
  }
  return results;
}

/**
 * Strip single-line `//` and block comments while preserving line count
 * so line numbers in failure messages remain accurate.
 */
function stripCommentsPreserveLines(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/[^\n]*/g, (match, prefix) => `${prefix}${' '.repeat(match.length - prefix.length)}`);
}

/** Match `fixed inset-0` or `inset-0 ... fixed` within a single className line. */
const FIXED_INSET_RE = /\bfixed\b[^"'`\n]*\binset-0\b|\binset-0\b[^"'`\n]*\bfixed\b/;

/**
 * Check if a matched `fixed inset-0` element is explicitly exempted:
 *   1. Non-interactive decorative background (`pointer-events-none` on same element)
 *   2. Pre-mount loading splash (`role="status"` on same element)
 */
function isExemptNonModalElement(lines, lineIdx) {
  const start = Math.max(0, lineIdx - 4);
  const end = Math.min(lines.length - 1, lineIdx + 4);
  const snippet = lines.slice(start, end + 1).join('\n');
  if (/\bpointer-events-none\b/.test(snippet)) return true;
  if (/role=(?:"status"|'status')/.test(snippet)) return true;
  return false;
}

test('all fixed inset-0 overlays use Radix Dialog/Sheet/Drawer or useAccessibleModal', () => {
  const files = walkSourceFiles(SRC_DIR);
  const violations = [];

  for (const file of files) {
    const rel = relative(ROOT, file).replace(/\\/g, '/');
    if (ALLOWED_PRIMITIVE_FILES.has(rel)) continue;

    const raw = readFileSync(file, 'utf8');
    const clean = stripCommentsPreserveLines(raw);
    const lines = clean.split('\n');

    const usesAccessibleModal =
      /\buseAccessibleModal\b/.test(clean) &&
      /from\s+['"][^'"]*useAccessibleModal['"]/.test(clean);

    for (let i = 0; i < lines.length; i += 1) {
      if (!FIXED_INSET_RE.test(lines[i])) continue;
      if (usesAccessibleModal) continue;
      if (isExemptNonModalElement(lines, i)) continue;

      violations.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 120)}`);
    }
  }

  assert.equal(
    violations.length,
    0,
    `Found unmigrated fixed inset-0 overlay(s) without Radix Dialog/Sheet/Drawer or useAccessibleModal:\n${violations.join('\n')}`,
  );
});

test('OmniSearchPalette search input does not strip focus indicator (WCAG 2.2 SC 2.4.7)', () => {
  const source = readFileSync(
    resolve(ROOT, 'src/components/search/OmniSearchPalette.tsx'),
    'utf8',
  );
  assert.doesNotMatch(
    source,
    /outline-none\s+focus:ring-0/,
    'OmniSearchPalette must not suppress the focus ring with `outline-none focus:ring-0`',
  );
  assert.match(
    source,
    /useAccessibleModal/,
    'OmniSearchPalette must use useAccessibleModal for focus trapping and inert background',
  );
});

test('WorkspacePanelLayout wires useAccessibleModal on mobile bottom sheets', () => {
  const source = readFileSync(
    resolve(ROOT, 'src/components/layout/WorkspacePanelLayout.tsx'),
    'utf8',
  );
  const hookCalls = source.match(/useAccessibleModal\s*\(/g) ?? [];
  assert.ok(
    hookCalls.length >= 3,
    `Expected at least 3 useAccessibleModal calls in WorkspacePanelLayout (left-discovery, layer-panel, detail-drawer), found ${hookCalls.length}`,
  );
});
