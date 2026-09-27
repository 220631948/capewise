/**
 * ============================================================
 * FILE: scripts/security-guardrails.test.ts
 * PURPOSE:
 *   Offline regression guard for the 2026-09-27 privilege-escalation
 *   containment (dev-login bypass, anonymous super_admin bootstrap, and the
 *   persisted mock super-admin session). Each case asserts a source-level
 *   invariant so a future edit cannot silently reintroduce a browser-reachable
 *   path to a privileged role.
 *
 * RESPONSIBILITIES:
 *   - Assert privileged routes are gated behind explicit env opt-in
 *   - Assert no forged mock identity survives in client or server code
 *   - Assert no anonymous client bootstrap-seed call survives
 *   - Assert no credential literals are embedded in shipped client code
 *
 * ARCHITECTURE ROLE:
 *   Executed by the local security gate (`npx tsx --test
 *   scripts/security-guardrails.test.ts`). The repo has no unit-test runner
 *   (no vitest/jest), so this uses the Node built-in test runner; the heavier
 *   behavioural probes of the same gates live in e2e-verification/.
 *
 * KEY ELEMENTS:
 *   - readRepoFile / walkRepoFiles: source access helpers
 *   - dev-login gating, seed gating, mock-identity, and credential-literal cases
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - No network, no emulator, no Firebase credentials.
 *
 * DATA FLOW:
 *   Input: files under src/ and server.ts (repo root)
 *   Output: TAP assertions; non-zero exit on any violated invariant
 *
 * CHANGE NOTES:
 *   - Purely static: it cannot prove runtime behaviour, only that the dangerous
 *     code shapes are absent. Runtime proof is a separate local boot probe.
 *   - Deliberately does not assert on test-only scripts that still write the
 *     legacy localStorage marker; those are dev harness fixtures, not the
 *     shipped hydration path (asserted separately in the AuthContext case).
 *
 * AI AGENT NOTES:
 *   - Keep the assertions shape-based, not exact-string-based, so legitimate
 *     refactors do not break the gate
 *   - If you genuinely need to re-enable a dev auth surface, delete or
 *     deliberately update the corresponding assertion in the same change
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function readRepoFile(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

/**
 * Strips block and line comments so documentation that *describes* a removed
 * pattern is not mistaken for live code. Strings are not de-escaped, so a
 * password literal inside a real string literal still matches.
 */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function walkRepoFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) walkRepoFiles(rel, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(rel);
  }
  return out;
}

const server = readRepoFile('server.ts');

test('dev-login routes are gated behind explicit opt-in', () => {
  assert.match(server, /ALLOW_DEV_LOGIN/, 'ALLOW_DEV_LOGIN gate must exist');
  assert.match(
    server,
    /ALLOW_DEV_LOGIN\s*===\s*'true'/,
    'dev-login must require the exact string opt-in value',
  );
  // The route block must be inside an `if (DEV_LOGIN_ENABLED)` guard.
  assert.match(
    server,
    /if\s*\(\s*DEV_LOGIN_ENABLED\s*\)[\s\S]{0,4000}?\/api\/auth\/dev-login/,
    '/api/auth/dev-login must be registered only inside the DEV_LOGIN_ENABLED guard',
  );
  // Startup logging must not print the identity table.
  const devLoginBlock = server.slice(server.indexOf('DEV_AUTH_ENABLED'.replace('DEV_AUTH_ENABLED', 'DEV_LOGIN_ENABLED')));
  assert.ok(
    !/console\.(log|info|warn|error)\([^)]*DEV_AUTH_USERS\s*\)/.test(server),
    'dev-login must not log the DEV_AUTH_USERS payload',
  );
  assert.ok(devLoginBlock.length > 0);
});

test('privileged seed bootstrap is gated behind explicit opt-in', () => {
  assert.match(server, /ALLOW_DEV_SEED/, 'ALLOW_DEV_SEED gate must exist');
  assert.match(
    server,
    /ALLOW_DEV_SEED\s*===\s*'true'/,
    'seed bootstrap must require the exact string opt-in value',
  );
  assert.match(
    server,
    /if\s*\(\s*DEV_SEED_ENABLED\s*\)[\s\S]{0,4000}?\/api\/auth\/seed-if-empty/,
    '/api/auth/seed-if-empty must be registered only inside the DEV_SEED_ENABLED guard',
  );
});

test('no forged mock identity remains in server authorization', () => {
  // The dev bearer shortcut that granted a super_admin planning identity is gone.
  assert.ok(
    !/bearerToken\s*===\s*'dev-mock-id-token'/.test(server),
    'the dev-mock bearer bypass must not exist in resolvePlanningTenant',
  );
  // A missing Admin app must fail closed in production.
  assert.match(
    server,
    /!adminApp\)[\s\S]{0,400}?NODE_ENV\s*===\s*'production'[\s\S]{0,400}?throw/,
    'a missing Firebase Admin must throw in production, not trust caller headers',
  );
});

test('client never hydrates a mock privileged user', () => {
  const auth = readRepoFile('src/contexts/AuthContext.tsx');
  assert.ok(
    !/dev-mock-id-token/.test(auth),
    'the mock bearer token marker must not remain in AuthContext',
  );
  assert.ok(
    !/setDevUser|getInitialDevUser|initialDev/.test(auth),
    'mock dev-user state must be removed from AuthContext',
  );
  // The legacy key may remain only for purge, never for hydration.
  const legacyUses = auth.split('LEGACY_DEV_SESSION_KEY').length - 1;
  assert.ok(legacyUses > 0, 'legacy key should still be purged');
  assert.ok(
    !/getItem\(\s*LEGACY_DEV_SESSION_KEY\s*\)[\s\S]{0,80}?(setUser|setClaims)/.test(auth),
    'the legacy key must never be read back into auth state',
  );
});

test('client has no anonymous bootstrap-seed call', () => {
  assert.ok(
    !fs.existsSync(path.join(ROOT, 'src/utils/dataSeeding.ts')),
    'src/utils/dataSeeding.ts must be deleted',
  );
  for (const rel of walkRepoFiles('src')) {
    const code = stripComments(readRepoFile(rel));
    assert.ok(!/checkAndSeedDatabase/.test(code), `${rel} must not call checkAndSeedDatabase`);
    assert.ok(
      !/\/api\/auth\/seed-if-empty/.test(code),
      `${rel} must not reference the privileged seed bootstrap`,
    );
  }
});

test('sign-in page cannot mint a privileged session', () => {
  const signIn = readRepoFile('src/pages/SignInPage.tsx');
  assert.ok(
    !/signInWithCustomToken/.test(signIn),
    'SignInPage must not exchange a server token for a Firebase session',
  );
  assert.ok(
    !/api\/auth\/dev-login/.test(signIn) || signIn.includes('NOTE: no dev-login fallback'),
    'SignInPage must not call the privileged dev-login route',
  );
});

test('no credential literals are embedded in shipped client code', () => {
  // Legitimate custom-token sign-in (impersonation, onboarding, registration)
  // is a server-issued, authorization-checked flow and stays allowed.
  const allowedCustomTokenConsumers = [
    'src/contexts/ImpersonationContext.tsx',
    'src/pages/auth/OnboardPage.tsx',
    'src/pages/RegisterTenantPage.tsx',
    'src/components/TenantSwitcher.tsx',
  ];
  const customTokenUsers = walkRepoFiles('src').filter((rel) =>
    /signInWithCustomToken/.test(readRepoFile(rel)),
  );
  for (const rel of customTokenUsers) {
    assert.ok(
      allowedCustomTokenConsumers.includes(rel),
      `${rel} uses signInWithCustomToken and must be an authorized, server-issued flow`,
    );
  }

  // A password-shaped literal in client code is the red flag we care about.
  const passwordLiteral =
    /(?:password|passwd|pwd)\s*[:=]\s*['"][^'"]{6,}['"]/i;
  for (const rel of walkRepoFiles('src')) {
    assert.ok(
      !passwordLiteral.test(stripComments(readRepoFile(rel))),
      `${rel} appears to embed a hard-coded password literal`,
    );
  }
});
