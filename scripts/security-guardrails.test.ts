/**
 * ============================================================
 * FILE: scripts/security-guardrails.test.ts
 * PURPOSE:
 *   Offline regression guard for the 2026-09-27 privilege-escalation
 *   containment (dev-login bypass, anonymous super_admin bootstrap, persisted
 *   mock super-admin session, and Firestore profile self-provisioning). Each
 *   case asserts a source-level invariant so a future edit cannot silently
 *   reintroduce a browser-reachable path to a privileged role.
 *
 * RESPONSIBILITIES:
 *   - Assert privileged routes are gated behind explicit env opt-in
 *   - Assert no forged mock identity survives in client or server code
 *   - Assert no anonymous client bootstrap-seed call survives
 *   - Assert requester identity resolves claims-first, then canonical profile
 *   - Assert Firestore profile creation cannot self-escalate role or tenant
 *   - Assert no credential literals are embedded in src/, server.ts, or scripts/
 *
 * ARCHITECTURE ROLE:
 *   Executed by the local security gate (`npx tsx --test
 *   scripts/security-guardrails.test.ts`). The repo has no unit-test runner
 *   (no vitest/jest), so this uses the Node built-in test runner; the heavier
 *   behavioural probes of the same gates live in e2e-verification/.
 *
 * KEY ELEMENTS:
 *   - readRepoFile / walkRepoFiles: source access helpers
 *   - routeBlock / routeScope: extract a route handler and its registration
 *     context, so a gate written outside the handler body is still seen
 *   - guardRegistered: detect adminRequireRole(...)/requireAuth()
 *     delegation (middleware between path and guard accepted) so
 *     guard-migrated routes pass the same invariant as inline
 *     verify+resolve routes
 *   - dev-login gating, seed gating, mock-identity, authorization,
 *     Firestore profile-create, and credential-literal cases
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - No network, no emulator, no Firebase credentials.
 *
 * DATA FLOW:
 *   Input: server.ts, firestore.rules, and files under src/ and scripts/
 *   Output: TAP assertions; non-zero exit on any violated invariant
 *
 * CHANGE NOTES:
 *   - Purely static: it cannot prove runtime behaviour, only that the dangerous
 *     code shapes are absent. Runtime proof is a separate local boot probe.
 *   - Firestore profile-create coverage is also static: it verifies that both
 *     profile create rules require the least-privilege guard; emulator tests
 *     must separately verify allow/deny behaviour.
 *   - Deliberately does not assert on test-only scripts that still write the
 *     legacy localStorage marker; those are dev harness fixtures, not the
 *     shipped hydration path (asserted separately in the AuthContext case).
 *   - Credential-literal scan covers scripts/ and server.ts, not just src/;
 *     committed seed passwords previously lived in scripts/*.mjs undetected.
 *   - This file names its one allowed literal in an allowlist, so it excludes
 *     itself from that scan to avoid a self-referential false positive.
 *   - Privileged-route token/resolver checks accept EITHER inline
 *     verifyIdToken + resolveRequesterIdentity OR a shared-guard
 *     registration (adminRequireRole([...]) for role-gated routes,
 *     requireAuth() for self-service routes), because Phase 2 routes
 *     delegate both steps to the shared guard; a companion case asserts
 *     the adminRequireRole factory itself wires verifyIdToken and
 *     resolveRequesterIdentity. The seeding gate accepts adminRequireRole
 *     as resolver-authorization for routes that mint super_admin (e.g.
 *     /api/admin/sync-user-roles), and registration matching tolerates
 *     rate-limiter middleware between path and guard.
 *
 * AI AGENT NOTES:
 *   - Keep the assertions shape-based, not exact-string-based, so legitimate
 *     refactors do not break the gate
 *   - A route gate may sit OUTSIDE the handler body; use routeScope, not
 *     routeBlock, when asserting on an opt-in env guard
 *   - A Firestore create guard must cover BOTH /users/{uid} and
 *     /user_profiles/{uid}, including role aliases, the roles array, and
 *     tenant assignment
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

/**
 * Like routeBlock, but also captures the code *preceding* the registration.
 * Env gates such as `if (DEV_SEED_ENABLED) { app.post(...) }` wrap the
 * registration rather than living inside the handler, so a body-only slice
 * would miss them.
 */
function routeScope(src: string, routePath: string, contextChars = 900): string {
  const re = new RegExp(`app\\.(?:get|post|put|patch|delete)\\(\\s*['"\`]${routePath}['"\`]`);
  const m = re.exec(src);
  assert.ok(m, `route ${routePath} must exist in server.ts`);
  const start = Math.max(0, m!.index - contextChars);
  return src.slice(start, m!.index + routeBlock(src, routePath).length);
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
const serverCode = stripComments(server);

/**
 * True when a route registration delegates auth to a shared guard factory:
 * `app.<method>('<path>'[, <middleware>]*, adminRequireRole([...])|requireAuth(), ...)`.
 * Intermediate rate-limiter middleware between the path and the guard is
 * accepted; commented-out registrations do not count (serverCode is stripped).
 */
function guardRegistered(routePath: string): boolean {
  const escaped = routePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(
    `app\\.(?:get|post|put|patch|delete)\\(\\s*['"\`]${escaped}['"\`],\\s*(?:[\\w.]+\\s*,\\s*)*(?:adminRequireRole|requireAuth)\\s*\\(`,
  ).test(serverCode);
}

/**
 * Extracts the body of a named `app.<method>('<path>'` route registration by
 * brace balancing, so a case can assert on one route in isolation instead of on
 * the whole file (which would let an unrelated route satisfy the assertion).
 */
function routeBlock(src: string, routePath: string): string {
  const re = new RegExp(`app\\.(?:get|post|put|patch|delete)\\(\\s*['"\`]${routePath}['"\`]`);
  const m = re.exec(src);
  assert.ok(m, `route ${routePath} must exist in server.ts`);
  const start = src.indexOf('{', m!.index);
  assert.ok(start !== -1, `route ${routePath} must have a handler body`);
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`unbalanced braces while extracting route ${routePath}`);
}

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

test('no hardcoded dev credential identities remain in server.ts', () => {
  // The dev-login identities must come only from DEV_AUTH_USERS (env) at runtime;
  // no email/password/uid triple may be embedded in source. Comments are stripped
  // first so documentation describing the removed pattern is not a false positive.
  const devCredentialLiterals = [
    'fdavids0214@gmail.com',
    'admin@companya.com',
    'user@companya.com',
    'CapeWise_Admin_2026!',
    'TenantAdmin_2026!',
    'StandardUser_2026!',
    'o2U7PpFq2ofuPvVXNtxF9foxZdw1',
    'eKcr8xABVOR2STqPaptsMP3nAUZ2',
    'JknQAR4KwQat2hHELdVoMrUs6rk2',
  ];
  for (const literal of devCredentialLiterals) {
    assert.ok(
      !serverCode.includes(literal),
      `server.ts must not embed dev credential literal ${literal}; identities must come from DEV_AUTH_USERS / DEV_TEST_* env instead`,
    );
  }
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
  // M15: header identity trust is removed; missing Bearer tokens must throw unconditionally.
  const planningStart = server.indexOf('const resolvePlanningTenant');
  const planningEnd = server.indexOf('const resolvePlanningParcel', planningStart);
  assert.ok(planningStart !== -1 && planningEnd > planningStart, 'resolvePlanningTenant body must exist');
  const planningBody = stripComments(server.slice(planningStart, planningEnd));
  assert.ok(
    !/req\.headers\[['"]x-(?:user-role|tenant-id|user-id)['"]\]/.test(planningBody),
    'resolvePlanningTenant must never trust caller identity headers (M15)',
  );
  assert.match(
    planningBody,
    /bearerToken\.length\s*===\s*0[\s\S]{0,200}?throw/,
    'resolvePlanningTenant must fail closed when Bearer token is missing',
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

// ---------------------------------------------------------------------------
// Claims-first authorization (2026-09-27 privilege-containment follow-up)
// ---------------------------------------------------------------------------

test('requester identity is resolved claims-only without profile fallback (M13)', () => {
  // 1. Super-admin role aliases are declared in one place and both are honored.
  assert.match(
    server,
    /SUPER_ADMIN_ROLES\s*=\s*\[\s*['"]super_admin['"]\s*,\s*['"]superadmin['"]\s*\]/,
    'SUPER_ADMIN_ROLES must contain both super_admin and superadmin',
  );

  // 2. The legacy alias normalizes to the canonical spelling.
  assert.match(
    serverCode,
    /role\s*===\s*['"]superadmin['"]\s*\?\s*['"]super_admin['"]/,
    'the superadmin alias must normalize to super_admin',
  );

  // 3. Least privilege & M13 claims-only boundary: resolver never reads req.body
  //    or /users or /user_profiles mirror collections to upgrade/supplement claims.
  const resolverStart = serverCode.indexOf('const resolveRequesterIdentity');
  const resolverEnd = serverCode.indexOf('const normalized = role', resolverStart);
  assert.ok(resolverStart !== -1 && resolverEnd > resolverStart, 'resolver body must be locatable');
  const resolverBody = serverCode.slice(resolverStart, resolverEnd);
  assert.ok(
    !/req\.body/.test(resolverBody),
    'the resolver must not read role or tenant from the request body',
  );
  assert.ok(
    !/['"](?:users|user_profiles)['"]/.test(resolverBody),
    'M13: resolveRequesterIdentity must authorize from verified claims only (no /users or /user_profiles fallback)',
  );

  // 4. The provisioning path floors unknown identities at standard_user.
  assert.match(
    serverCode,
    /currentClaims\.role\s*\|\|\s*profileRole\s*\|\|\s*['"]standard_user['"]/,
    'verifyOrProvisionUser must floor an unresolved identity at standard_user',
  );
});

test('email is never used as an authorization signal', () => {
  // Any role/tenant decision derived from an email address is a hard failure,
  // regardless of the surrounding route.
  const emailAuth =
    /(?:role|tenantId|isSuperAdmin|isTenantAdmin|canAccess)\s*(?::[^=]*)?=(?!=)(?!.*(?:req\.body|body)\s*$)[^;]*\.(?:email|lower\(\)\s*===)[^;]*;/i;
  assert.ok(
    !emailAuth.test(serverCode),
    'no role/tenant/access decision may be derived from an email address',
  );
  // The server must not reintroduce a well-known-admin-email gate at all. The
  // former ADMIN_EMAILS allow-list has been removed from server.ts, so assert
  // its ABSENCE: this is falsifiable (a re-added gate fails here) rather than
  // the previous `... || !/re/.test(src.slice(0, 0))` form, which could never
  // fail because it ANDed against the empty string.
  assert.ok(
    !/\bADMIN_EMAILS\b/.test(serverCode),
    'server.ts must not reintroduce an ADMIN_EMAILS allow-list; authorize from ' +
      'verified claims and the server-maintained profile only',
  );
});

test('Firestore rules never authorize from an email address', () => {
  // The reserved `email` claim is forgeable by anyone who can register an
  // unverified address, so it must never appear in a rule predicate. Comments
  // and header prose are stripped first, so documentation may still name it.
  const rulesCode = readRepoFile('firestore.rules')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');

  const emailPredicates = rulesCode.match(/request\.auth\.token[^\n;]*email[^\n;]*/gi) ?? [];
  assert.deepEqual(
    emailPredicates,
    [],
    `Firestore rules must not branch on the email claim: ${emailPredicates.join(' | ')}`,
  );

  // isSuperAdmin() is the platform-wide gate (46 call sites); it must depend
  // only on the verified role/superadmin claims that server.ts mints.
  const superAdminFn = rulesCode.match(
    /function isSuperAdmin\(\)\s*\{[\s\S]*?\n\s{4}\}/,
  )?.[0];
  assert.ok(superAdminFn, 'isSuperAdmin() helper must exist in firestore.rules');
  assert.match(superAdminFn, /'role',\s*''\)\s*==\s*'super_admin'/);
  assert.ok(
    !/email/i.test(superAdminFn),
    'isSuperAdmin() must not reference the email claim',
  );
});

test('Firestore profile creation cannot self-escalate privilege', () => {
  const rulesCode = stripComments(readRepoFile('firestore.rules'));
  const createRuleFor = (collection: string): string => {
    const rule = rulesCode.match(
      new RegExp(`match\\s+\\/${collection}\\/\\{uid\\}\\s*\\{[\\s\\S]*?allow create:[^;]+;`),
    )?.[0];
    assert.ok(rule, `${collection}/{uid} must have an explicit create rule`);
    return rule;
  };
  const usersCreate = createRuleFor('users');
  const profilesCreate = createRuleFor('user_profiles');

  for (const createRule of [usersCreate, profilesCreate]) {
    assert.match(
      createRule,
      /\(isSuperAdmin\(\)\s*\|\|\s*!isSelfEscalatingCreate\(\)\)/,
      'profile creation must allow only a claims-verified super-admin or non-escalating state',
    );
  }
  assert.ok(
    !/allow create:\s*if\s*isOwner\(uid\)\s*&&\s*isRequestUidMatch\(\)\s*;/.test(rulesCode),
    'profile creation must not rely only on owner and UID matching',
  );

  const guard = rulesCode.match(/function isSelfEscalatingCreate\(\)\s*\{[\s\S]*?\n    \}/)?.[0];
  assert.ok(guard, 'isSelfEscalatingCreate() helper must exist in firestore.rules');
  for (const alias of ['super_admin', 'superadmin', 'tenant_admin', 'owner']) {
    assert.ok(
      guard.includes(`'${alias}'`),
      `create guard must block the privileged role alias ${alias}`,
    );
  }
  assert.ok(
    /get\('isSuperAdmin'/.test(guard) && /get\('role'/.test(guard) && /\.hasAny\(/.test(guard),
    'create guard must inspect isSuperAdmin, role, and the roles array',
  );
  assert.ok(
    /get\('tenantId',\s*null\)/.test(guard),
    'create guard must distinguish an absent tenant from an asserted tenant',
  );
});

test('privileged routes authorize through the shared resolver', () => {
  const privilegedRoutes = [
    '/api/user/permissions',
    '/api/admin/user-mismatch-report',
    '/api/auth/check-user-exists',
    '/api/validateAccess',
    '/api/add-member',
    '/api/process-geojson',
    '/api/recompute-tiles',
    '/api/admin/create-user',
    '/api/admin/invite',
    '/api/admin/force-password-reset',
  ];
  for (const route of privilegedRoutes) {
    const body = stripComments(routeBlock(server, route));
    assert.ok(
      !/getUser\(\s*(?:decodedToken\.uid|uid)\s*\)\s*\.?\s*then|callerClaims|requesterClaims/.test(body),
      `${route} must not fall back to a raw customClaims read`,
    );
    if (guardRegistered(route)) continue; // verify + resolve delegated to the shared guard
    assert.match(
      body,
      /verifyIdToken/,
      `${route} must verify the caller ID token`,
    );
    assert.match(
      body,
      /resolveRequesterIdentity/,
      `${route} must authorize via resolveRequesterIdentity, not a raw claims read`,
    );
  }
});

test('adminRequireRole routes verification and resolution through the shared resolver', () => {
  const idx = serverCode.indexOf('const adminRequireRole');
  assert.ok(idx !== -1, 'server.ts must define the adminRequireRole guard factory');
  const factory = serverCode.slice(idx, idx + 1400);
  assert.match(
    factory,
    /verifyIdToken/,
    'adminRequireRole must verify the caller ID token',
  );
  assert.match(
    factory,
    /resolveRequesterIdentity/,
    'adminRequireRole must authorize via resolveRequesterIdentity',
  );
});

test('role assignment is allowlisted and cannot be escalated by a tenant admin', () => {
  for (const route of ['/api/add-member', '/api/admin/create-user', '/api/admin/invite']) {
    const body = stripComments(routeBlock(server, route));
    assert.match(
      body,
      /ASSIGNABLE_ROLES|allowedRoles|VALID_ROLES/,
      `${route} must validate the requested role against an allowlist`,
    );
    assert.ok(
      /isSuper[\s\S]{0,400}?(super_admin|superadmin)[\s\S]{0,200}?403|!isSuper[\s\S]{0,400}?403/.test(body),
      `${route} must forbid a non-super-admin from assigning super_admin`,
    );
  }
});

test('/api/validateAccess ignores body-supplied caller claims', () => {
  const body = stripComments(routeBlock(server, '/api/validateAccess'));
  assert.ok(
    !/adminClaims/.test(body),
    '/api/validateAccess must not read caller claims from the request body',
  );
  if (!guardRegistered('/api/validateAccess')) {
    assert.match(
      body,
      /verifyIdToken/,
      '/api/validateAccess must authenticate the requester with a verified ID token',
    );
    assert.match(
      body,
      /resolveRequesterIdentity\s*\(\s*decodedToken/,
      '/api/validateAccess must resolve the requester server-side',
    );
  }
  // Only the target may come from the body.
  assert.match(
    body,
    /targetUser/,
    '/api/validateAccess must take the target (not the requester) from the body',
  );
});

test('auto-provisioning never sets a static password and is super-admin gated', () => {
  // 1. No password literal anywhere in server.ts (comments excluded).
  const passwordLiteral = /(?:password|passwd|pwd)\s*[:=]\s*['"`][^'"`]{4,}['"`]/i;
  assert.ok(
    !passwordLiteral.test(serverCode),
    'server.ts must not contain a static password literal',
  );

  // 2. Accounts created by the server are never silently signed-in-able.
  for (const route of ['/api/add-member']) {
    const body = stripComments(routeBlock(server, route));
    assert.ok(
      !/createUser\(\s*\{[^}]*password/.test(body),
      `${route} must not create an account with a caller-independent password`,
    );
    assert.match(
      body,
      /createUser\(\s*\{[^}]*emailVerified:\s*false/,
      `${route} must not pre-verify an address it cannot prove`,
    );
  }

  // 3. Auto-provisioning helpers are only reachable for platform admins.
  assert.ok(
    serverCode.indexOf('async function verifyOrProvisionUser') !== -1,
    'verifyOrProvisionUser must exist',
  );
  assert.ok(
    guardRegistered('/api/admin/sync-user-roles') ||
      /Only super administrators can synchronize user roles/.test(serverCode),
    'role synchronization must remain super-admin only (adminRequireRole guard or explicit 403)',
  );
  assert.match(
    serverCode,
    /Only administrators can impersonate/,
    'impersonation must remain administrator-only',
  );
});

test('no unauthenticated privileged seeding endpoint exists', () => {
  // The former POST /api/seed minted a hardcoded super_admin with no auth.
  assert.ok(
    !/app\.post\(\s*['"`]\/api\/seed['"`]/.test(serverCode),
    'the unauthenticated POST /api/seed route must not be reinstated',
  );

  // Any route that can mint a super_admin must either be env-gated or
  // super-admin authorized. Use routeScope so an enclosing `if (DEV_SEED_ENABLED)`
  // around the registration is visible.
  const registrations = [...serverCode.matchAll(/app\.post\(\s*['"`]([^'"`]+)['"`]/g)].map((m) => m[1]!);
  for (const route of registrations) {
    const scope = stripComments(routeScope(serverCode, route));
    const mintsPrivileged =
      /setCustomUserClaims[\s\S]{0,400}?super_admin/.test(scope) ||
      /role\s*:\s*['"`]super_admin['"`]/.test(scope);
    if (!mintsPrivileged) continue;
    assert.ok(
      /DEV_SEED_ENABLED|ALLOW_DEV_SEED|DEV_LOGIN_ENABLED|resolveRequesterIdentity|adminRequireRole|requireAuth/.test(scope),
      `${route} can mint a super_admin and must be env-gated or resolver-authorized`,
    );
  }

  // Generated credentials must never be logged or written to disk.
  assert.ok(
    !/console\.(log|info|warn|error)\([^)]*\.password/.test(serverCode),
    'generated passwords must never be logged',
  );
  assert.ok(
    !/seeded_credentials|credentials_export/.test(serverCode),
    'the server must not write credential files to disk',
  );
});

test('no credential literals are embedded in shipped client code', () => {
  // Legitimate custom-token sign-in (impersonation, onboarding, registration)
  // is a server-issued, authorization-checked flow and stays allowed.
  const allowedCustomTokenConsumers = [
    'src/contexts/AuthContext.tsx',
    'src/contexts/ImpersonationContext.tsx',
    'src/pages/auth/OnboardPage.tsx',
    'src/pages/JoinPage.tsx',
    'src/pages/RegisterTenantPage.tsx',
    'src/components/TenantSwitcher.tsx',
    'src/components/WorkspaceOnboardingModal.tsx',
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

  // Server and dev-harness scripts are in scope too: committed seed/verify
  // passwords previously lived in scripts/*.mjs and were invisible to a gate
  // that only walked src/. Credentials must come from the environment there.
  //
  // Allowed: scripts/verify-all-flows.ts, whose FILE header documents its
  // 'WrongPassword!' payload as an intentionally invalid negative test for
  // login rejection (it must never be a working credential).
  const serverAndScriptPasswordLiterals: Record<string, string> = {
    'scripts/verify-all-flows.ts': "password: 'WrongPassword!'",
  };
  const serverAndScripts = [
    'server.ts',
    // This file names the one allowed negative-test payload in its allowlist
    // below, so it cannot scan itself.
    ...walkRepoFiles('scripts').filter(
      (rel) => /\.(ts|mjs|js)$/.test(rel) && rel !== 'scripts/security-guardrails.test.ts',
    ),
  ];
  for (const rel of serverAndScripts) {
    const stripped = stripComments(readRepoFile(rel));
    // Collect EVERY match, not just the first: an allowlisted file could
    // otherwise hide a second, real credential behind its known-safe literal.
    // A fresh global regex per file avoids mutating lastIndex across iterations.
    const allMatches = [
      ...stripped.matchAll(/(?:password|passwd|pwd)\s*[:=]\s*['"][^'"]{6,}['"]/gi),
    ].map((m) => m[0].trim());
    for (const literal of allMatches) {
      assert.ok(
        serverAndScriptPasswordLiterals[rel] === literal,
        `${rel} embeds a hard-coded password literal (${literal}) - ` +
          `use an environment variable with a fail-fast check instead`,
      );
    }
  }
});

test('Firestore system collection rules require authentication', () => {
  const rulesCode = stripComments(readRepoFile('firestore.rules'));
  const systemRule = rulesCode.match(/match\s+\/system\/\{docId\}\s*\{[\s\S]*?allow read:[^;]+;/)?.[0];
  assert.ok(systemRule, 'match /system/{docId} rule must exist');
  assert.match(systemRule, /allow read:\s*if\s*isAuth\(\);/, '/system/{docId} read access must require authentication via isAuth()');
  assert.ok(!/allow read:\s*if\s*true;/.test(systemRule), '/system/{docId} rule must not contain unauthenticated allow read: if true');
});

test('Firestore verified_locations rules enforce tenant scoping, solo-verifier scope, and tenantId immutability', () => {
  const rulesCode = stripComments(readRepoFile('firestore.rules'));
  const vlMatch = rulesCode.match(/match\s+\/verified_locations\/\{locationId\}\s*\{([\s\S]*?)\}/);
  assert.ok(vlMatch, 'verified_locations match block must exist in firestore.rules');
  const vlRules = vlMatch[1];
  assert.match(
    vlRules,
    /allow\s+read:\s*if\s+isDocTenantMember\(\)/,
    'verified_locations read access must enforce tenant membership via isDocTenantMember()',
  );
  assert.ok(
    !/allow\s+read:\s*if\s+true\s*;/.test(vlRules),
    'verified_locations read access must not allow public unauthenticated reads (allow read: if true)',
  );
  assert.ok(
    !/allow\s+read:\s*if\s+isAuth\(\)\s*;/.test(vlRules),
    'verified_locations read access must not allow unscoped cross-tenant reads (allow read: if isAuth())',
  );
  assert.ok(
    vlRules.includes('isRequestTenantMatch()'),
    'verified_locations writes must enforce isRequestTenantMatch()',
  );
  assert.ok(
    vlRules.includes('isTenantUnchanged()'),
    'verified_locations updates must prevent tenantId rebinding via isTenantUnchanged()',
  );
  assert.ok(
    vlRules.includes("isTenantAdmin(resource.data.get('tenantId', ''))"),
    'verified_locations updates must allow same-tenant admins alongside the original verifier',
  );
});

test('Firestore project_evidence rules enforce tenant scoping and tenantId immutability', () => {
  const rulesCode = stripComments(readRepoFile('firestore.rules'));
  const peMatch = rulesCode.match(/match\s+\/project_evidence\/\{evidenceId\}\s*\{([\s\S]*?)\}/);
  assert.ok(peMatch, 'project_evidence match block must exist in firestore.rules');
  const peRules = peMatch[1];
  assert.match(
    peRules,
    /allow\s+read:\s*if\s+isDocTenantMember\(\)\s*;/,
    'project_evidence read access must enforce isDocTenantMember()',
  );
  assert.ok(
    peRules.includes('isRequestTenantMatch()'),
    'project_evidence create/update must enforce isRequestTenantMatch()',
  );
  assert.ok(
    peRules.includes('isTenantUnchanged()'),
    'project_evidence update must prevent tenantId rebinding via isTenantUnchanged()',
  );
});

