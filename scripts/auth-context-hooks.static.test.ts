/**
 * ============================================================
 * FILE: scripts/auth-context-hooks.static.test.ts
 * PURPOSE:
 *   Static regression guard for the authentication funnel's crash class:
 *   a React hook invoked inside the onIdTokenChanged listener callback in
 *   src/contexts/AuthContext.tsx. React throws "Invalid hook call" whenever
 *   that path runs, so every token change used to either throw or leave
 *   refreshCustomClaims undefined - stale role/tenantId claims and a blocked
 *   signup/sign-in path for every visitor of the authenticated funnel.
 *
 * RESPONSIBILITIES:
 *   - Extract the onIdTokenChanged listener callback body by lexical window
 *   - Assert no React hook call appears inside that callback
 *   - Assert refreshCustomClaims is not assigned a hook result
 *   - Self-check the detector against a pre-fix fixture so the guard can
 *     never pass vacuously
 *
 * ARCHITECTURE ROLE:
 *   Runs under npm run test:authz (scripts/*.static.test.ts family) and thus
 *   inside npm run test:all; complements scripts/security-guardrails.test.ts.
 *   No Firebase, network, or emulator initialisation.
 *
 * KEY ELEMENTS:
 *   - HOOK_CALL_RE: React hook call-site pattern
 *   - extractListenerWindow: lexical slice of the listener callback
 *   - PRE_FIX_FIXTURE: the known-bad onIdTokenChanged body
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - src/contexts/AuthContext.tsx (read as text, never imported)
 *
 * DATA FLOW:
 *   Input: AuthContext.tsx source text
 *   Output: TAP assertions; non-zero exit if a hook call sits inside the listener
 *
 * CHANGE NOTES:
 *   - 2026-11-28 (growth/reliability loop C1): introduced. The working-tree
 *     fix replaced `refreshCustomClaims = useCallback(...)` with a plain
 *     function assignment inside the listener because a hook cannot be called
 *     from a callback.
 *
 * AI AGENT NOTES:
 *   - The window closes at the first top-level useEffect after the listener
 *     registration, so adding a useEffect INSIDE the listener callback is
 *     rejected by this guard. Do not "fix" that by widening the window.
 *   - Keep this file free of runtime Firebase imports; the whole auth-guard
 *     test family runs credential-free in CI.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const AUTH_CONTEXT_PATH = path.resolve(process.cwd(), 'src/contexts/AuthContext.tsx');

/**
 * React hook call sites. Deliberately exhaustive on the built-in hooks and
 * anchored on a word boundary so `useAppStore.getState()` and
 * `isMountedRef.current` are never treated as hook invocations.
 */
const HOOK_CALL_RE =
  /\buse(?:State|Reducer|Context|Effect|LayoutEffect|InsertionEffect|Callback|Memo|Ref|Transition|Action|Optimistic|SyncExternalStore|Id|DebugValue)\s*\(/;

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
 * Lexical slice covering the onIdTokenChanged callback: from the registration
 * to the first top-level useEffect that follows it. Brace counting is avoided
 * because the callback body contains `${...}` interpolations and object
 * literals whose braces are not reliably balanced in prose comments.
 */
function extractListenerWindow(source: string): string {
  const start = source.indexOf('onIdTokenChanged(');
  assert.notStrictEqual(start, -1, 'onIdTokenChanged( registration not found in AuthContext.tsx');

  const nextEffectRe = /\n\s*(?:\/\/[^\n]*\n\s*)*useEffect\(/g;
  nextEffectRe.lastIndex = start;
  const match = nextEffectRe.exec(source);
  const end = match ? match.index : source.length;
  assert.ok(end > start, 'could not bound the onIdTokenChanged listener callback');
  return source.slice(start, end);
}

test('onIdTokenChanged listener invokes no React hooks', () => {
  const source = readAuthContext();
  const window = extractListenerWindow(source);
  const match = HOOK_CALL_RE.exec(window);
  if (match) {
    assert.fail(
      `React hook called inside the onIdTokenChanged listener callback (matched "${match[0]}").\n` +
        'A hook cannot run from a listener callback - React throws "Invalid hook call", which\n' +
        'crashes AuthProvider on every token change and blocks signup. Assign a plain function\n' +
        'instead of wrapping the assignment in useCallback/useMemo/useRef.'
    );
  }
});

test('refreshCustomClaims is not assigned a hook result', () => {
  const source = readAuthContext();
  const assignmentRe = /refreshCustomClaims\s*=\s*(use[A-Z]\w*\s*\()/;
  const match = assignmentRe.exec(source);
  if (match) {
    assert.fail(
      `refreshCustomClaims is assigned from ${match[1]} inside AuthContext. ` +
        'refreshCustomClaims is a module-scope mutable binding consumed by the auth context;\n' +
        'assign a plain async function, never a hook result.'
    );
  }
});

test('detector is not vacuous (pre-fix fixture still trips it)', () => {
  // Positive sanity: the pattern must recognise a real hook call site.
  assert.ok(HOOK_CALL_RE.test('useState(0)'), 'HOOK_CALL_RE must match useState(');
  assert.ok(HOOK_CALL_RE.test('const r = useCallback(() => {}, [auth]);'), 'HOOK_CALL_RE must match useCallback(');
  // Negative sanity: non-hook `use*` identifiers must not trip the guard.
  assert.ok(!HOOK_CALL_RE.test('useAppStore.getState().setAuth(null, null);'), 'store accessor must not match');
  assert.ok(!HOOK_CALL_RE.test('if (!isMountedRef.current) return;'), 'ref property access must not match');

  assert.ok(HOOK_CALL_RE.test(PRE_FIX_FIXTURE), 'detector must flag the known-bad fixture');
  const window = extractListenerWindow(PRE_FIX_FIXTURE);
  assert.ok(HOOK_CALL_RE.test(window), 'window extraction must preserve the violation');
});

test('the real fix does not trip the guard', () => {
  assert.ok(!HOOK_CALL_RE.test(extractListenerWindow(readAuthContext())), 'current listener body must be hook-free');
});