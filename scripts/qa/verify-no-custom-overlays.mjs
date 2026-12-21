#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/verify-no-custom-overlays.mjs
 * PURPOSE:
 *   Static QA regression gate that prevents new hand-rolled `fixed inset-0`
 *   modal, drawer, command-palette, or click-catcher overlays outside the
 *   shared Radix UI primitives in `src/components/ui/`.
 *
 * RESPONSIBILITIES:
 *   - Recursively scan `src/**\/*.{ts,tsx}` excluding `src/components/ui/`
 *   - Ignore comments (single-line `//` and block `/* ... *\/`)
 *   - Flag any non-allowlisted `fixed inset-0` or `inset-0 fixed` class usage
 *   - Exit 1 on any violation with `file:line` diagnostics, exit 0 when clean
 *
 * ARCHITECTURE ROLE:
 *   Accessibility & UI-primitive regression gate. Ensures all modals, side
 *   drawers, bottom sheets, and command palettes inherit Radix UI focus
 *   trapping, Escape dismissal, focus restoration, and ARIA dialog semantics.
 *
 * KEY ELEMENTS:
 *   - findCustomOverlayPatterns(text, filePath): pure detector exported for unit tests
 *   - ALLOWLIST: narrow, reasoned non-modal viewport exceptions (backgrounds / splash)
 *
 * DEPENDENCIES:
 *   - node:fs
 *   - node:path
 *   - node:url
 *
 * DATA FLOW:
 *   Input:  TypeScript/TSX source files under `src/`
 *   Output: exit code + per-offender `file:line` report on stderr
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created as part of custom overlay migration to shared Radix
 *     Dialog / Sheet / Drawer primitives.
 *
 * AI AGENT NOTES:
 *   - Never add a modal, drawer, bottom sheet, or dropdown click-catcher to
 *     ALLOWLIST. Migrate it to `Dialog`, `Sheet`, `Drawer`, or ref-based
 *     outside-click listeners instead.
 * ============================================================
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OVERLAY_PATTERN = /\b(?:fixed\s+inset-0|inset-0\s+fixed)\b/;

/**
 * Narrow, documented non-modal exceptions that legitimately span the viewport
 * (decorative backgrounds and pre-auth full-page loading splashes).
 * Every entry maps a repo-relative path to a reason and an optional line guard.
 */
export const ALLOWLIST = new Map([
  [
    'src/pages/Landing.tsx',
    {
      reason: 'Non-modal decorative pointer-events-none background gradient',
      allowLine: (line) => line.includes('pointer-events-none'),
    },
  ],
  [
    'src/layouts/AppLayout.tsx',
    {
      reason: 'Non-modal full-page auth initialization splash screen',
      allowLine: (line) => line.includes('bg-surface-50') && line.includes('z-50'),
    },
  ],
]);

/**
 * Strip block (`/* ... *\/`) and single-line (`// ...`) comments while
 * preserving line numbers so reported line indices match the original source.
 * Avoids tracking quotes across JSX text nodes (which routinely contain
 * apostrophes like "don't").
 */
function stripCommentsPreserveLines(source) {
  const withoutBlocks = source.replace(/\/\*[\s\S]*?\*\//g, (match) =>
    match.replace(/[^\n]/g, ' ')
  );
  return withoutBlocks
    .split(/\r?\n/)
    .map((line) => line.replace(/(^|[^:\\])\/\/.*$/, '$1'))
    .join('\n');
}

/**
 * Detect disallowed custom `fixed inset-0` overlay patterns in a source string.
 * @param {string} text
 * @param {string} [relPath]
 * @returns {Array<{ line: number, text: string }>}
 */
export function findCustomOverlayPatterns(text, relPath = '') {
  const normalizedPath = relPath.replace(/\\/g, '/');
  if (normalizedPath.startsWith('src/components/ui/')) {
    return [];
  }
  if (/(?:^|\/)__tests__\//.test(normalizedPath) || /\.test\.tsx?$/.test(normalizedPath)) {
    return [];
  }

  const allowEntry = ALLOWLIST.get(normalizedPath);
  const rawLines = text.split(/\r?\n/);
  const strippedLines = stripCommentsPreserveLines(text).split(/\r?\n/);
  const hits = [];

  for (let i = 0; i < strippedLines.length; i += 1) {
    const stripped = strippedLines[i];
    if (!OVERLAY_PATTERN.test(stripped)) continue;
    if (allowEntry && allowEntry.allowLine(rawLines[i])) continue;
    hits.push({ line: i + 1, text: rawLines[i].trim().slice(0, 120) });
  }

  return hits;
}

function walkSourceFiles(dir, results = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkSourceFiles(full, results);
    } else if (/\.tsx?$/.test(entry)) {
      results.push(full);
    }
  }
  return results;
}

function main() {
  const rootDir = resolve(process.cwd());
  const srcDir = join(rootDir, 'src');
  const files = walkSourceFiles(srcDir);
  const offenders = [];

  for (const absPath of files) {
    const relPath = relative(rootDir, absPath).replace(/\\/g, '/');
    const content = readFileSync(absPath, 'utf8');
    const hits = findCustomOverlayPatterns(content, relPath);
    for (const hit of hits) {
      offenders.push({ file: relPath, ...hit });
    }
  }

  if (offenders.length === 0) {
    console.log(`custom overlays: none outside src/components/ui/ (${files.length} files scanned)`);
    return;
  }

  console.error(
    `FAIL: ${offenders.length} custom fixed inset-0 overlay pattern(s) found outside src/components/ui/:\n`
  );
  for (const o of offenders) {
    console.error(`  ${o.file}:${o.line}  ${o.text}`);
  }
  console.error(
    '\nMigrate overlays to shared Radix primitives in src/components/ui/ (Dialog, Sheet, Drawer) or ref-based outside-click listeners.'
  );
  process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main();
}
