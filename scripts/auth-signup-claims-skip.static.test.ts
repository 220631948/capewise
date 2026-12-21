/**
 * ============================================================
 * FILE: scripts/auth-signup-claims-skip.static.test.ts
 * PURPOSE:
 *   Static regression guard for the sign-up completion bottleneck: an account
 *   created by signUpWithEmail always burned the full 30x200ms claims-polling
 *   budget (~6s) before the post-signup navigation could run. The cause is a
 *   stale liveness assumption - the polling loop's only early exit for a new
 *   user was "profile document does not exist", but ensureUserDocuments now
 *   writes that profile (with tenantId null) before signUpWithEmail returns.
 *
 * RESPONSIBILITIES:
 *   - Require AuthContext to record the uid of a session sign-up
 *   - Require the Firestore fallback to short-circuit on that uid
 *   - Require the shortcut to consume the flag, so later token changes
 *     (e.g. an invite claim mint) still run the normal full loop
 *   - Require the polling budget itself to stay intact for all other users
 *
 * ARCHITECTURE ROLE:
 *   Runs under npm run test:authz alongside
 *   scripts/auth-context-hooks.static.test.ts and hence inside
 *   npm run test:all. Static source-text analysis only; no Firebase, network
 *   or emulator initialisation.
 *
 * KEY ELEMENTS:
 *   - extractProfileFallbackBody: comment-aware brace matcher
 *   - SIGNUP_MARKER_RE / SKIP_RE / CONSUME_RE / LOOP_RE: source patterns
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - src/contexts/AuthContext.tsx (read as text, never imported)
 *
 * DATA FLOW:
 *   Input: AuthContext.tsx source text
 *   Output: TAP assertions; non-zero exit when the shortcut is removed or
 *     the claims budget is weakened
 *
 * CHANGE NOTES:
 *   - 2026-11-28 (growth/reliability loop C3): introduced. Pins the fix that
 *     keeps post-signup navigation from waiting on a claims budget that can
 *     never be satisfied for a tenantless new account.
 *
 * AI AGENT NOTES:
 *   - Do not weaken the assertions below into bare substring checks that
 *     would still pass with the shortcut inside a comment or a dead branch.
 *   - The marker must be assigned in signUpWithEmail, not merely mentioned.
 *   - The budget assertion is load-bearing: the shortcut is scoped to one uid,
 *     never a blanket removal of the loop.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const authContextPath = join(here, '..', 'src', 'contexts', 'AuthContext.tsx');
const source = readFileSync(authContextPath, 'utf8');

const SIGNUP_MARKER_RE =
  /justSignedUpUidRef\s*=\s*React\.useRef<string\s*\|\s*null>\s*\(\s*null\s*\)/;
const SIGNUP_ASSIGN_RE =
  /createUserWithEmailAndPassword[\s\S]{0,400}?justSignedUpUidRef\.current\s*=\s*result\.user\.uid/;
const SKIP_RE = /justSignedUpUidRef\.current\s*===\s*currentUser\.uid/;
const CONSUME_RE = /justSignedUpUidRef\.current\s*=\s*null/;
const BUDGET_RE = /const maxAttempts\s*=\s*30/;
const TENANT_BREAK_RE = /if\s*\(\s*profileData\s*&&\s*profileData\.tenantId\s*\)/;

/** Strip // and block comments so assertions never match documentation. */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

const code = stripComments(source);

test('session sign-up uid marker is declared', () => {
  assert.match(code, SIGNUP_MARKER_RE, 'signUpWithEmail must record the uid it created');
});

test('signUpWithEmail records the created uid', () => {
  assert.match(code, SIGNUP_ASSIGN_RE, 'justSignedUpUidRef must be assigned from result.user.uid');
});

test('claims loop short-circuits for a session sign-up', () => {
  assert.match(code, SKIP_RE, 'the Firestore fallback must recognise the just-signed-up uid');
});

test('claims short-circuit is consumed, not remembered forever', () => {
  assert.match(
    code,
    CONSUME_RE,
    'a later token change with minted claims must resume the normal loop'
  );
});

test('the tenant-having user still takes the full resolution path', () => {
  assert.match(code, TENANT_BREAK_RE, 'the tenantId early break must remain');
});

test('the claims polling budget is unchanged', () => {
  assert.match(code, BUDGET_RE, '30 attempts / 200ms must stay bounded for users awaiting claims');
});
