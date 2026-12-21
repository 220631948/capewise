/**
 * ============================================================
 * FILE: scripts/auth-context-hooks.static.test.ts
 * PURPOSE:
 *   Static regression guard for a crash class in the authentication funnel:
 *   a React hook invoked from a callback that is not part of the component
 *   render path in src/contexts/AuthContext.tsx. React throws "Invalid hook
 *   call" when that runs, which takes down AuthProvider - and with it sign-up,
 *   sign-in and every authenticated route - for every visitor.
 *
 * RESPONSIBILITIES:
 *   - Locate the onIdTokenChanged listener registration (not the docs comment)
 *   - Brace-match the listener callback body, skipping comments
 *   - Assert the listener invokes no React hook
 *   - Assert no module-scope `export let` binding is assigned a hook result
 *   - Self-check the detector against a known-bad fixture so the guard can
 *     never pass vacuously
 *
 * ARCHITECTURE ROLE:
 *   Runs under npm run test:authz (scripts/*.static.test.ts family) and hence
 *   inside npm run test:all; complements scripts/security-guardrails.test.ts
 *   and scripts/firestore_rules.static.test.ts. No Firebase, network or
 *   emulator initialisation.
 *
 * KEY ELEMENTS:
 *   - HOOK_CALL_RE: React hook call-site pattern
 *   - LISTENER_REGISTRATION_RE: matches the real onIdTokenChanged(auth, ...) call
 *   - extractListenerBody: comment-aware brace matcher
 *   - PRE_FIX_FIXTURE: the known-bad listener body
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - src/contexts/AuthContext.tsx (read as text, never imported)
 *
 * DATA FLOW:
 *   Input: AuthContext.tsx source text
 *   Output: TAP assertions; non-zero exit when a hook call sits in the listener
 *
 * CHANGE NOTES:
 *   - 2026-11-28 (growth/reliability loop C1): introduced. First version
 *     matched `onIdTokenChanged(` in the file-level doc comment, so its window
 *     started at line 33 and falsely flagged component-body hooks; the
 *     registration regex now requires the `auth` argument.
 *   - AuthContext is under concurrent edit by the live-site audit remediation
 *     work. This guard reads the file at run time, so it always checks the
 *     code that actually ships.
 *
 * AI AGENT NOTES:
 *   - Do not weaken the registration regex back to a bare `onIdTokenChanged(`
 *     substring: the file header documents the import and the readiness
 *     contract, so a comment match produces a false positive.
 *   - If the listener is ever refactored to a different Firebase API, update
 *     LISTENER_REGISTRATION_RE deliberately; a silently-unmatched guard that
 *     passes by finding nothing is worse than no guard.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const AUTH_CONTEXT_PATH = path.resolve(process.cwd(), 'src/contexts/AuthContext.tsx');

/**
 * React hook call sites. Word-boundary anchored so `useAppStore.getState()`
 * and `isMountedRef.current` are never mistaken for hook invocations.
 */
const HOOK_CALL_RE =
  /\buse(?:State|Reducer|Context|Effect|LayoutEffect|InsertionEffect|Callback|Memo|Ref|Transition|Action|Optimistic|SyncExternalStore|Id|DebugValue)\s*\(/;

/**
 * The real registration carries the `auth` instance as its first argument; the
 * import statement and the readiness contract in the header do not.
 */
const LISTENER_REGISTRATION_RE = /onIdTokenChanged\(\s*auth\b/;

/** The known-bad listener body, kept as a fixture so the guard self-checks. */
const PRE_FIX_FIXTURE = `
  const unsubscribe = onIdTokenChanged(auth, async (currentUser) => {
    if (currentUser) {
      const tokenResult = await currentUser.getIdTokenResult(true);
      if (tokenResult && tokenResult.claims && tokenResult.claims.role) {
        (currentUser as any).role = tokenResult.claims.role;
      }
    }
    refreshCustomClaims = useCallback(async () => {
      const u = auth.currentUser;
      if (!u) return;
      await u.getIdTokenResult(true);
    }, [auth]);
  });
`;

function readAuthContext(): string {
  return fs.readFileSync(AUTH_CONTEXT_PATH, 'utf8');
}

/**
 * Comment-aware brace matcher: returns the source span of the listener
 * callback body, from its opening `{` to the matching `}`. Line and block
 * comments are skipped so a brace in prose cannot skew the depth count.
 * Template interpolation `${...}` is always brace-balanced in valid JS, so no
 * special case is needed.
 */
function extractListenerBody(source: string): string {
  const registration = LISTENER_REGISTRATION_RE.exec(source);
  assert.ok(registration, 'onIdTokenChanged(auth, ...) registration not found in AuthContext.tsx');

  const arrowIndex = source.indexOf('=>', registration.index);
  assert.notStrictEqual(arrowIndex, -1, 'listener callback arrow not found');
  const openIndex = source.indexOf('{', arrowIndex);
  assert.notStrictEqual(openIndex, -1, 'listener callback body not found');

  let depth = 0;
  for (let i = openIndex; i < source.length; i += 1) {
    const char = source[i];
    if (char === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (char === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 1;
      continue;
    }
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(openIndex, i + 1);
    }
  }
  throw new Error('unbalanced listener callback body: could not find the closing brace');
}

test('onIdTokenChanged listener invokes no React hooks', () => {
  const body = extractListenerBody(readAuthContext());
  const match = HOOK_CALL_RE.exec(body);
  if (match) {
    assert.fail(
      `React hook called inside the onIdTokenChanged listener (matched "${match[0]}").\n` +
        'A hook cannot run from a listener callback - React throws "Invalid hook call", which\n' +
        'crashes AuthProvider on every token change and blocks signup and sign-in. Compute the value\n' +
        'in the component body and close over it, or assign a plain function.'
    );
  }
});

test('no module-scope export let binding is assigned a hook result', () => {
  const source = readAuthContext();
  const bindings = [...source.matchAll(/^export let (\w+)/gm)].map((m) => m[1]);
  assert.ok(bindings.length > 0, 'expected module-scope `export let` bindings in AuthContext.tsx');
  for (const name of bindings) {
    const assignment = new RegExp(`\\b${name}\\s*=\\s*(use[A-Z]\\w*\\s*\\()`).exec(source);
    if (assignment) {
      assert.fail(
        `\`${name}\` is assigned from ${assignment[1]}. A module-scope binding cannot hold a ` +
          'hook result: hooks only exist inside a component render. This is the exact shape that ' +
          'crashed AuthProvider before. Assign a plain function instead.'
      );
    }
  }
});

test('detector is not vacuous (pre-fix fixture still trips it)', () => {
  assert.ok(HOOK_CALL_RE.test('useState(0)'), 'HOOK_CALL_RE must match useState(');
  assert.ok(
    HOOK_CALL_RE.test('const r = useCallback(() => {}, [auth]);'),
    'HOOK_CALL_RE must match useCallback('
  );
  assert.ok(
    !HOOK_CALL_RE.test('useAppStore.getState().setAuth(null, null);'),
    'store accessor must not match'
  );
  assert.ok(
    !HOOK_CALL_RE.test('if (!isMountedRef.current) return;'),
    'ref property access must not match'
  );

  assert.ok(HOOK_CALL_RE.test(PRE_FIX_FIXTURE), 'detector must flag the known-bad fixture');
  assert.ok(
    HOOK_CALL_RE.test(extractListenerBody(PRE_FIX_FIXTURE)),
    'body extraction must preserve the violation'
  );
});

test('current AuthContext listener body is hook-free', () => {
  const body = extractListenerBody(readAuthContext());
  assert.ok(
    !HOOK_CALL_RE.test(body),
    `listener body must be hook-free; hook-shaped match: ${HOOK_CALL_RE.exec(body)?.[0]}`
  );
});
