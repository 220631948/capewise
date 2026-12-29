/**
 * ============================================================
 * FILE: src/components/ui/__tests__/transientTimerDiscipline.test.ts
 * PURPOSE:
 *   Static regression guard preventing production files under `src/`
 *   from introducing raw `setTimeout` calls that auto-dismiss toasts,
 *   alerts, feedback banners, or modal dialogs without WCAG 2.2 SC 2.2.1
 *   timing controls (pause-on-hover, pause-on-focus, or persistent
 *   manual dismissal).
 *
 * RESPONSIBILITIES:
 *   - Walk all shipped `.ts` and `.tsx` source files under `src/` (excluding tests)
 *   - Strip comments so documentation prose never triggers false positives
 *   - Extract balanced `setTimeout(...)` call bodies and flag callbacks that
 *     clear toast, alert, feedback, status banner, or dialog-close state
 *   - Verify non-dismissal timers (copy-icon resets, debounces, URL revocation,
 *     network aborts) do not trigger false positives
 *   - Verify `ImpersonationContext` does not reintroduce `animate-bounce`
 *
 * ARCHITECTURE ROLE:
 *   Static WCAG 2.2 SC 2.2.1 / 2.2.2 regression guard alongside
 *   `chartAccessibilityDiscipline.test.ts` and `controlContrastTokens.unit.test.ts`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:os, node:path
 *
 * DATA FLOW:
 *   Input:  Shipped `.ts`/`.tsx` files under `src/` and unit test fixtures
 *   Output: Assertion failures if any raw dismissal `setTimeout` is detected
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to prevent regression of unpausable toast, alert,
 *     feedback, and dialog auto-close timers across `src/`.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO_ROOT = process.cwd();
const SRC_ROOT = path.resolve(REPO_ROOT, 'src');

/** Strip block and line comments while preserving line count for diagnostics. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/** Walk all shipped `.ts` and `.tsx` files under `dir`, excluding tests and build outputs. */
function listShippedSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '__tests__') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listShippedSourceFiles(full));
      continue;
    }
    if (!entry.name.endsWith('.ts') && !entry.name.endsWith('.tsx')) continue;
    if (/\.(test|spec)\.tsx?$/.test(entry.name)) continue;
    results.push(full);
  }
  return results;
}

function relPath(fullPath: string): string {
  return path.relative(REPO_ROOT, fullPath).split(path.sep).join('/');
}

/**
 * Extract the balanced parenthesized argument slice starting at `openParenIdx`.
 * Skips string literals so parentheses inside strings do not corrupt nesting.
 */
function extractBalancedCallArgs(code: string, openParenIdx: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = openParenIdx; i < code.length; i += 1) {
    const ch = code[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        return code.slice(openParenIdx + 1, i);
      }
    }
  }
  return code.slice(openParenIdx + 1);
}

const DISMISSAL_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern:
      /\bset(?:Toast(?:Msg)?|LassoFeedback|Feedback|SuccessMsg|ErrorMsg|Alert(?:Msg)?|Banner(?:Msg)?|Notice(?:Msg)?|Notification(?:Msg)?|StatusMsg)\s*\(\s*(?:null|false|''|""|``)\s*\)/,
    reason: 'raw setTimeout clearing toast, alert, feedback, or status banner state',
  },
  {
    pattern:
      /\b(?:onClose|closeDialog|closeModal|setShowDialog|setShowModal|setDialogOpen|setModalOpen)\s*\(\s*(?:false)?\s*\)/,
    reason: 'raw setTimeout auto-closing a dialog or modal',
  },
];

export interface TransientTimerOffender {
  file: string;
  line: number;
  reason: string;
}

/** Inspect a single source file for raw `setTimeout` notification or dialog auto-dismissals. */
export function inspectTransientTimerDiscipline(
  fileLabel: string,
  source: string,
): TransientTimerOffender[] {
  const code = stripComments(source);
  const offenders: TransientTimerOffender[] = [];
  const callRegex = /\b(?:window\.)?setTimeout\s*\(/g;

  let match: RegExpExecArray | null;
  while ((match = callRegex.exec(code)) !== null) {
    const openParenIdx = match.index + match[0].length - 1;
    const argsSlice = extractBalancedCallArgs(code, openParenIdx);
    const line = code.slice(0, match.index).split('\n').length;

    for (const { pattern, reason } of DISMISSAL_PATTERNS) {
      if (pattern.test(argsSlice)) {
        offenders.push({ file: fileLabel, line, reason });
        break;
      }
    }
  }

  return offenders;
}

/** Scan all shipped `.ts`/`.tsx` files under `rootDir` for forbidden transient dismissal timers. */
export function scanDirectoryForTransientTimers(
  rootDir: string,
): { checkedFiles: number; offenders: TransientTimerOffender[] } {
  const files = listShippedSourceFiles(rootDir);
  const offenders: TransientTimerOffender[] = [];

  for (const full of files) {
    const source = fs.readFileSync(full, 'utf8');
    offenders.push(...inspectTransientTimerDiscipline(relPath(full), source));
  }

  return { checkedFiles: files.length, offenders };
}

describe('Transient Timer & Alert Accessibility Discipline', () => {
  test('no shipped production file under src/ uses raw setTimeout to dismiss toasts, alerts, feedback, or dialogs', () => {
    const { checkedFiles, offenders } = scanDirectoryForTransientTimers(SRC_ROOT);

    assert.ok(checkedFiles >= 50, `Expected at least 50 shipped source files under src/, found ${checkedFiles}`);
    assert.deepStrictEqual(
      offenders,
      [],
      `Found forbidden raw setTimeout dismissal timer(s): ${offenders
        .map((o) => `${o.file}:${o.line} (${o.reason})`)
        .join(', ')}`,
    );
  });

  test('ImpersonationContext does not use animate-bounce on its error alert', () => {
    const impersonationSrc = stripComments(
      fs.readFileSync(path.join(SRC_ROOT, 'contexts/ImpersonationContext.tsx'), 'utf8'),
    );
    assert.doesNotMatch(
      impersonationSrc,
      /\banimate-bounce\b/,
      'ImpersonationContext must not apply animate-bounce (WCAG 2.2 SC 2.2.2)',
    );
  });

  test('guard catches raw setTimeout clearing toast, feedback, success banner, or closing a dialog', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'transient-timer-guard-'));
    try {
      const badFixture = path.join(tmpDir, 'BadTimersFixture.tsx');
      fs.writeFileSync(
        badFixture,
        [
          "import React from 'react';",
          'export function BadTimersFixture({ onClose }: { onClose: () => void }) {',
          '  setTimeout(() => setToast(null), 4000);',
          '  window.setTimeout(() => setLassoFeedback(null), 4000);',
          '  setTimeout(() => { if (true) setSuccessMsg(null); }, 5000);',
          '  setTimeout(() => {',
          '    onClose();',
          '  }, 4000);',
          '  return null;',
          '}',
        ].join('\n'),
        'utf8',
      );

      const { offenders } = scanDirectoryForTransientTimers(tmpDir);
      assert.equal(offenders.length, 4, 'should detect all 4 forbidden dismissal timers');
      assert.deepStrictEqual(
        offenders.map((o) => o.line),
        [3, 4, 5, 6],
        'should report exact lines for each forbidden timer',
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('guard allows legitimate non-dismissal timers (copy-icon resets, debounces, URL revocation, network aborts)', () => {
    const legitimateSource = [
      'export function legitimateTimers(url: string, controller: AbortController) {',
      '  setTimeout(() => setCopied(false), 2000);',
      '  setTimeout(() => setCopiedKeyId((prev) => (prev === "1" ? null : prev)), 2500);',
      '  setTimeout(() => setDebounced(value), 250);',
      '  setTimeout(() => URL.revokeObjectURL(url), 1000);',
      '  setTimeout(() => controller.abort(), 5000);',
      '  // Comment mentioning setTimeout(() => setToast(null), 3000) must be ignored',
      '}',
    ].join('\n');

    const offenders = inspectTransientTimerDiscipline('LegitimateTimers.ts', legitimateSource);
    assert.deepStrictEqual(offenders, [], 'legitimate non-dismissal timers must not trigger false positives');
  });
});
