/**
 * ============================================================
 * FILE: scripts/app-layout-hooks.static.test.ts
 * PURPOSE:
 *   Static regression guard for a crash class in the app shell: a component
 *   body stranded at MODULE SCOPE after a merge/conflict resolution closed the
 *   component early and left its hooks behind the closing brace. React throws
 *   "Invalid hook call" the moment that file is imported, which takes down
 *   AppLayout and with it every route inside the authenticated shell.
 *
 *   Real incident (2026-11-28): a conflict merge left
 *
 *     };  const { profile, error: profileError } = useProfile();
 *       const { toast } = useToast();
 *       const handleSignOut = async () => { ... };
 *
 *   appended after AppLayout's closing brace. `tsc` and `vite build` both
 *   passed because module-scope `const` is legal TypeScript; only the browser
 *   saw "Invalid hook call" and the whole SPA fell into its error boundary.
 *   This guard turns that into a failing test instead of a live-site crash.
 *
 * RESPONSIBILITIES:
 *   - Reject any line that carries code after a column-0 `};` (the exact shape
 *     of the incident: `};  const { ... } = useProfile();`)
 *   - Reject any hook call site sitting at module indentation (0-1 columns)
 *   - Reject a tail of non-whitespace after the last top-level `};`
 *   - Self-check the detector against a known-bad fixture, so the guard can
 *     never pass vacuously
 *
 * ARCHITECTURE ROLE:
 *   Companion to scripts/auth-context-hooks.static.test.ts, which guards the
 *   same bug class inside the onIdTokenChanged listener of AuthContext. Runs
 *   under `npm run test:authz` and hence `npm run test:all`; no Firebase,
 *   network or emulator initialisation.
 *
 * KEY ELEMENTS:
 *   - STRANDED_TAIL_RE: `};` at column 0 followed by non-whitespace
 *   - HOOK_CALL_RE: any hook invocation, built-in OR project-local (`use[A-Z]`)
 *   - MODULE_HOOK_CALL_RE: a hook call on a line with no leading indentation
 *   - PRE_FIX_FIXTURE: the known-bad tail from the actual incident
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - src/layouts/AppLayout.tsx (read as text, never imported)
 *
 * DATA FLOW:
 *   Input: AppLayout.tsx source text
 *   Output: TAP assertions; non-zero exit when a component body is stranded
 *
 * CHANGE NOTES:
 *   - 2026-11-28: introduced after the stranded-duplicate crash shipped. First
 *     draft used a full comment/string-aware brace matcher and a built-in-only
 *     hook regex; it (a) passed vacuously because `useProfile()` is a
 *     project-local hook the alternation missed, and (b) mis-tracked braces on
 *     JSX attributes containing quotes. Replaced with line-shape checks, which
 *     are robust on JSX and still fail on the real incident.
 *
 * AI AGENT NOTES:
 *   - The `use[A-Z]` convention is deliberate: the incident hook was
 *     `useProfile()`, not a built-in. Do not narrow it back to an alternation
 *     of built-ins or this guard stops catching the bug it was written for.
 *   - STRANDED_TAIL_RE is the primary detector; keep it anchored at column 0
 *     so ordinary indented `};` inside JSX/callbacks are not false positives.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const APP_LAYOUT_PATH = path.resolve(process.cwd(), 'src/layouts/AppLayout.tsx');

/**
 * Any hook invocation, built-in OR project-local. The built-in alternation
 * used elsewhere misses `useProfile()`/`useToast()`, which is exactly what was
 * stranded in the real incident.
 */
const HOOK_CALL_RE = /\buse[A-Z][A-Za-z0-9]*\s*\(/;

/** `};` at column 0 with code after it — the incident's exact shape. */
const STRANDED_TAIL_RE = /^\};\s*\S/;

/**
 * The known-bad tail, reproduced from the incident that shipped. Kept as a
 * fixture so the guard self-checks and can never pass by finding nothing.
 */
const PRE_FIX_FIXTURE = `export const AppLayout = () => {
  const { profile } = useProfile();
  return null;
};  const { profile } = useProfile();
  const { toast } = useToast();
`;

/**
 * Comment-prefixed lines. An earlier attempt masked quotes/strings properly
 * and still broke: JSX attributes and prose apostrophes made a quote look
 * unterminated, which swallowed the rest of the file - including the very
 * `};` the guard needs to find. Line-shape checks do not need full tokenizing,
 * so comment lines are excluded by prefix instead.
 */
const COMMENT_LINE_RE = /^\s*(\*|\/\*|\/\/)/;

/** Lines that carry code after a column-0 `};`. */
function strandedTailLines(source: string): string[] {
  return source.split('\n').filter((line) => STRANDED_TAIL_RE.test(line));
}

/** Hook calls sitting at module indentation (0-1 leading columns). */
function moduleScopeHookLines(source: string): string[] {
  return source
    .split('\n')
    .map((line, i) => ({ line, i }))
    .filter(({ line }) => !COMMENT_LINE_RE.test(line))
    .filter(({ line }) => /^ ?\S/.test(line) && HOOK_CALL_RE.test(line))
    .map(({ line, i }) => `${i + 1}: ${line.trim()}`);
}

function readAppLayout(): string {
  return fs.readFileSync(APP_LAYOUT_PATH, 'utf8');
}

test('AppLayout: no line carries code after a column-0 closing brace', () => {
  const offenders = strandedTailLines(readAppLayout());
  assert.deepStrictEqual(
    offenders,
    [],
    'a component body was stranded at module scope - this is the "Invalid hook call" crash class'
  );
});

test('AppLayout: no hook call sits at module indentation', () => {
  const offenders = moduleScopeHookLines(readAppLayout());
  assert.deepStrictEqual(
    offenders,
    [],
    'a React hook is called at module scope; it will throw "Invalid hook call" on import'
  );
});

test('AppLayout: only whitespace follows the last top-level closing brace', () => {
  const lines = readAppLayout().split('\n');
  const lastTopLevelClose = lines.reduce((acc, line, i) => (/^\};/.test(line) ? i : acc), -1);
  assert.ok(lastTopLevelClose !== -1, 'no top-level `};` found - AppLayout shape changed');

  const tail = lines
    .slice(lastTopLevelClose + 1)
    .join('')
    .replace(/\s+/g, '');
  assert.strictEqual(
    tail,
    '',
    'code follows the last top-level `};` - a merge left component body stranded at module scope'
  );
});

test('self-check: the detector fires on the known-bad fixture', () => {
  // The fixture's second hook is indented, so only the `};  const ...` line is
  // at module indentation. It is still caught, by the stranded-tail rule and
  // by the trailing-tail rule below.
  assert.strictEqual(
    strandedTailLines(PRE_FIX_FIXTURE).length,
    1,
    'stranded-tail detector missed the fixture'
  );
  assert.strictEqual(
    moduleScopeHookLines(PRE_FIX_FIXTURE).length,
    1,
    'module-hook detector missed the fixture'
  );

  const lines = PRE_FIX_FIXTURE.split('\n');
  const lastTopLevelClose = lines.reduce((acc, line, i) => (/^\};/.test(line) ? i : acc), -1);
  const tail = lines
    .slice(lastTopLevelClose + 1)
    .join('')
    .replace(/\s+/g, '');
  assert.notStrictEqual(tail, '', 'trailing-tail rule must reject the fixture too');
});
