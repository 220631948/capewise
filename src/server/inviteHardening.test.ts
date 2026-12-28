/**
 * ============================================================
 * FILE: src/server/inviteHardening.test.ts
 * PURPOSE:
 *   Unit and contract verification suite for hardened invite endpoints:
 *   origin allowlisting, HTML escaping in InviteEmailService, per-account
 *   exponential backoff lockout on POST /api/invite/validate, transactional
 *   seat-cap enforcement on legacy admin invite routes, and deferred Google
 *   SSO personal workspace provisioning in AuthContext.
 *
 * RESPONSIBILITIES:
 *   - Verify spoofed Origin headers fall back to APP_BASE_URL / default
 *   - Verify HTML payloads in tenant, inviter, role, claimUrl, inviteCode,
 *     and expiresAt are entity-escaped in InviteEmailService
 *   - Verify InviteValidateLockoutTracker enforces exponential backoff
 *     and clears state on success or expiry
 *   - Verify checkAndReserveTenantSeatCapacity enforces currentUsers < maxUsers,
 *     caps maxUses to remainingSeats, atomically increments on reserveSeat,
 *     and rolls back via releaseReservedTenantSeat
 *   - Verify route wiring and AuthContext deferred provisioning contracts
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test suite auto-discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - Origin allowlist tests
 *   - InviteEmailService HTML escaping tests
 *   - InviteValidateLockoutTracker backoff tests
 *   - Transactional seat-cap tests
 *   - Route and AuthContext wiring contract tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ./inviteHardening.ts
 *   - ../services/tenancy/InviteEmailService.ts
 *   - ../services/tenancy/TenantInviteService.ts
 *
 * DATA FLOW:
 *   Input:  Synthetic origins, XSS payloads, failure sequences, mock Firestore
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created alongside invite endpoint hardening.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_APP_BASE_URL,
  InviteValidateLockoutTracker,
  TenantSeatCapError,
  checkAndReserveTenantSeatCapacity,
  isPenalizedInviteValidateErrorCode,
  isValidEmailAddress,
  releaseReservedTenantSeat,
  resolveAllowedInviteClaimBaseUrl,
  type SeatCapFirestoreLike,
} from './inviteHardening.ts';
import { InviteEmailService, escapeHtml } from '../services/tenancy/InviteEmailService.ts';
import { InMemoryTenantInviteStore, TenantInviteService } from '../services/tenancy/TenantInviteService.ts';

function createMockTransactionalFirestore(initial: {
  tenants?: Record<string, Record<string, unknown>>;
  subscriptions?: Record<string, Record<string, unknown>>;
}): {
  db: SeatCapFirestoreLike;
  tenants: Map<string, Record<string, unknown>>;
} {
  const tenants = new Map<string, Record<string, unknown>>(Object.entries(initial.tenants ?? {}));
  const subscriptions = new Map<string, Record<string, unknown>>(Object.entries(initial.subscriptions ?? {}));

  const getStore = (name: string): Map<string, Record<string, unknown>> => {
    if (name === 'tenants') return tenants;
    if (name === 'subscriptions') return subscriptions;
    return new Map<string, Record<string, unknown>>();
  };

  let txChain: Promise<unknown> = Promise.resolve();

  const db: SeatCapFirestoreLike = {
    collection: (name: string) => ({
      doc: (id: string) => ({ collectionName: name, id }),
    }),
    runTransaction: async <T>(
      fn: (tx: {
        get: (docRef: unknown) => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
        update: (docRef: unknown, data: Record<string, unknown>) => unknown;
      }) => Promise<T>,
    ): Promise<T> => {
      const run = txChain.then(async () => {
        const stagedUpdates: Array<{ collectionName: string; id: string; patch: Record<string, unknown> }> = [];
        const tx = {
          get: async (docRef: unknown) => {
            const ref = docRef as { collectionName: string; id: string };
            const store = getStore(ref.collectionName);
            const data = store.get(ref.id);
            return {
              exists: data !== undefined,
              data: () => (data ? { ...data } : undefined),
            };
          },
          update: (docRef: unknown, patch: Record<string, unknown>) => {
            const ref = docRef as { collectionName: string; id: string };
            stagedUpdates.push({ collectionName: ref.collectionName, id: ref.id, patch });
          },
        };
        const result = await fn(tx);
        for (const u of stagedUpdates) {
          const store = getStore(u.collectionName);
          const existing = store.get(u.id) || {};
          store.set(u.id, { ...existing, ...u.patch });
        }
        return result;
      });
      txChain = run.catch(() => undefined);
      return run;
    },
  };

  return { db, tenants };
}

describe('resolveAllowedInviteClaimBaseUrl', () => {
  test('falls back to APP_BASE_URL for spoofed or malformed Origin headers', () => {
    const config = {
      nodeEnv: 'production',
      port: 3000,
      appBaseUrl: 'https://app.capewise.co.za/',
    };

    assert.equal(resolveAllowedInviteClaimBaseUrl('https://evil.example', config), 'https://app.capewise.co.za');
    assert.equal(resolveAllowedInviteClaimBaseUrl('https://capewise.co.za.evil.com', config), 'https://app.capewise.co.za');
    assert.equal(resolveAllowedInviteClaimBaseUrl('https://capewise.co.za@evil.com', config), 'https://app.capewise.co.za');
    assert.equal(resolveAllowedInviteClaimBaseUrl('https://capewise.co.za/phish', config), 'https://app.capewise.co.za');
    assert.equal(resolveAllowedInviteClaimBaseUrl('javascript:alert(1)', config), 'https://app.capewise.co.za');
    assert.equal(resolveAllowedInviteClaimBaseUrl(undefined, config), 'https://app.capewise.co.za');
    assert.equal(resolveAllowedInviteClaimBaseUrl('http://localhost:5173', config), 'https://app.capewise.co.za');
  });

  test('permits explicitly allowlisted production, CORS_ORIGINS, and dev loopback origins', () => {
    assert.equal(
      resolveAllowedInviteClaimBaseUrl('https://capewise-fd-dev.web.app', {
        nodeEnv: 'production',
        port: 3000,
      }),
      'https://capewise-fd-dev.web.app',
    );
    assert.equal(
      resolveAllowedInviteClaimBaseUrl('https://partner.capewise.co.za', {
        nodeEnv: 'production',
        port: 3000,
        corsOriginsEnv: 'https://partner.capewise.co.za, *',
      }),
      'https://partner.capewise.co.za',
    );
    assert.equal(
      resolveAllowedInviteClaimBaseUrl('http://localhost:5173', {
        nodeEnv: 'development',
        port: 3000,
      }),
      'http://localhost:5173',
    );
    assert.equal(
      resolveAllowedInviteClaimBaseUrl('https://evil.example', {
        nodeEnv: 'production',
        port: 3000,
      }),
      DEFAULT_APP_BASE_URL,
    );
  });
});

describe('InviteEmailService HTML escaping', () => {
  test('escapes HTML entities in all interpolated fields of buildEmailMessage', () => {
    const service = new InviteEmailService({ env: {} });
    const msg = service.buildEmailMessage({
      inviteCode: 'INV-<script>1</script>',
      toEmail: 'target@example.com',
      tenantId: 'tenant-1',
      tenantName: '<img src=x onerror=alert(1)> & "Acme"\nBcc: evil@attacker.test',
      role: 'tenant_admin<b>',
      claimUrl: 'https://capewise.co.za/join?invite=INV-1&x="><script>alert(2)</script>',
      invitedByEmail: 'admin+"><svg/onload=alert(3)>@example.com',
      expiresAt: '2026-12-31\'"><script>',
    });

    assert.ok(!msg.subject.includes('\n') && !msg.subject.includes('\r'), 'subject must strip CR/LF');
    assert.ok(!msg.html.includes('<script>'), 'HTML must not contain raw <script> tags');
    assert.ok(!msg.html.includes('<img '), 'HTML must not contain raw <img> tags');
    assert.ok(!msg.html.includes('<svg'), 'HTML must not contain raw <svg> tags');
    assert.ok(msg.html.includes('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Acme&quot;'));
    assert.ok(msg.html.includes('admin+&quot;&gt;&lt;svg/onload=alert(3)&gt;@example.com'));
    assert.ok(msg.html.includes('tenant_admin&lt;b&gt;'));
    assert.ok(msg.html.includes('href="https://capewise.co.za/join?invite=INV-1&amp;x=&quot;&gt;&lt;script&gt;alert(2)&lt;/script&gt;"'));
    assert.ok(msg.html.includes('INV-&lt;script&gt;1&lt;/script&gt;'));
    assert.ok(msg.html.includes('2026-12-31&#39;&quot;&gt;&lt;script&gt;'));
    assert.equal(escapeHtml(`<&>"'`), '&lt;&amp;&gt;&quot;&#39;');
  });
});

describe('InviteValidateLockoutTracker', () => {
  test('triggers exponential backoff lockout after threshold failures and resets on success', () => {
    let nowMs = 1_000_000;
    const tracker = new InviteValidateLockoutTracker({
      failureThreshold: 3,
      baseLockoutMs: 30_000,
      maxLockoutMs: 120_000,
      windowMs: 600_000,
      now: () => nowMs,
    });

    assert.equal(tracker.check('uid-1').locked, false);
    assert.equal(tracker.recordFailure('uid-1').locked, false); // 1
    assert.equal(tracker.recordFailure('uid-1').locked, false); // 2

    const third = tracker.recordFailure('uid-1'); // 3 -> 30s lockout
    assert.equal(third.locked, true);
    assert.equal(third.retryAfterSeconds, 30);
    assert.equal(tracker.check('uid-1').locked, true);

    // Advance past 30s lockout, fail again -> 60s lockout
    nowMs += 31_000;
    assert.equal(tracker.check('uid-1').locked, false);
    const fourth = tracker.recordFailure('uid-1');
    assert.equal(fourth.locked, true);
    assert.equal(fourth.retryAfterSeconds, 60);

    // Advance past 60s lockout, fail again -> 120s lockout (capped)
    nowMs += 61_000;
    const fifth = tracker.recordFailure('uid-1');
    assert.equal(fifth.locked, true);
    assert.equal(fifth.retryAfterSeconds, 120);

    // Success clears lockout state
    tracker.recordSuccess('uid-1');
    assert.equal(tracker.check('uid-1').locked, false);
    assert.equal(tracker.check('uid-1').failures, 0);
  });

  test('penalizes invalid-attempt codes and excludes confirmation/verification prompts', () => {
    assert.equal(isPenalizedInviteValidateErrorCode('INVITE_NOT_FOUND'), true);
    assert.equal(isPenalizedInviteValidateErrorCode('INVITE_EXPIRED_OR_REVOKED'), true);
    assert.equal(isPenalizedInviteValidateErrorCode('INVITE_EXHAUSTED'), true);
    assert.equal(isPenalizedInviteValidateErrorCode('INVITE_EMAIL_MISMATCH'), true);
    assert.equal(isPenalizedInviteValidateErrorCode('PERSONAL_WORKSPACE_UPGRADE_CONFIRMATION_REQUIRED'), false);
    assert.equal(isPenalizedInviteValidateErrorCode('INVITE_EMAIL_UNVERIFIED'), false);
  });
});

describe('Transactional tenant seat-cap checks', () => {
  test('enforces currentUsers < maxUsers and caps maxUses to remaining seats', async () => {
    const { db } = createMockTransactionalFirestore({
      tenants: {
        'tenant-a': { name: 'Alpha Org', currentUsers: 3, maxUsers: 5 },
      },
    });

    // 2 seats remaining -> maxUses 2 succeeds
    const ok = await checkAndReserveTenantSeatCapacity(db, 'tenant-a', 2, { reserveSeat: false });
    assert.equal(ok.currentUsers, 3);
    assert.equal(ok.maxUsers, 5);
    assert.equal(ok.remainingSeats, 2);

    // maxUses 3 exceeds 2 remaining seats -> 409 SEAT_LIMIT_REACHED
    await assert.rejects(
      () => checkAndReserveTenantSeatCapacity(db, 'tenant-a', 3, { reserveSeat: false }),
      (err: unknown) => {
        assert.ok(err instanceof TenantSeatCapError);
        assert.equal(err.statusCode, 409);
        assert.equal(err.code, 'SEAT_LIMIT_REACHED');
        assert.equal(err.details.remainingSeats, 2);
        return true;
      },
    );
  });

  test('atomically reserves seat under concurrency and supports rollback', async () => {
    const { db, tenants } = createMockTransactionalFirestore({
      tenants: {
        'tenant-b': { name: 'Beta Org', currentUsers: 4, maxUsers: 5 },
      },
    });

    const results = await Promise.allSettled([
      checkAndReserveTenantSeatCapacity(db, 'tenant-b', 1, { reserveSeat: true }),
      checkAndReserveTenantSeatCapacity(db, 'tenant-b', 1, { reserveSeat: true }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.equal(tenants.get('tenant-b')?.currentUsers, 5);

    const reason = (rejected[0] as PromiseRejectedResult).reason;
    assert.ok(reason instanceof TenantSeatCapError);
    assert.equal(reason.statusCode, 409);
    assert.equal(reason.code, 'SEAT_LIMIT_REACHED');

    // Compensating rollback frees the seat
    await releaseReservedTenantSeat(db, 'tenant-b', 1);
    assert.equal(tenants.get('tenant-b')?.currentUsers, 4);
  });

  test('rejects missing tenant with 404 TENANT_NOT_FOUND', async () => {
    const { db } = createMockTransactionalFirestore({});
    await assert.rejects(
      () => checkAndReserveTenantSeatCapacity(db, 'missing-tenant', 1),
      (err: unknown) => {
        assert.ok(err instanceof TenantSeatCapError);
        assert.equal(err.statusCode, 404);
        assert.equal(err.code, 'TENANT_NOT_FOUND');
        return true;
      },
    );
  });
});

describe('Server and AuthContext hardening contracts', () => {
  test('server.ts wires origin allowlist, validate limiter/lockout, seat caps, and removes raw inviteLink from POST /api/admin/invite JSON', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

    // POST /api/tenants/invites uses resolveAllowedInviteClaimBaseUrl
    assert.ok(
      serverSrc.includes('resolveAllowedInviteClaimBaseUrl(req.headers.origin'),
      'POST /api/tenants/invites must validate req.headers.origin via resolveAllowedInviteClaimBaseUrl',
    );
    assert.ok(
      !serverSrc.includes("req.headers.origin.startsWith('http')"),
      'server.ts must not trust arbitrary Origin headers starting with http',
    );

    // POST /api/invite/validate mounts inviteValidateLimiter and inviteValidateLockout
    assert.ok(
      serverSrc.includes("app.post('/api/invite/validate', inviteValidateLimiter, requireAuth()"),
      'POST /api/invite/validate must apply inviteValidateLimiter',
    );
    assert.ok(
      serverSrc.includes('inviteValidateLockout.check(uid)') &&
        serverSrc.includes('inviteValidateLockout.recordFailure(uid)') &&
        serverSrc.includes('inviteValidateLockout.recordSuccess(uid)'),
      'POST /api/invite/validate must enforce per-account lockout tracking',
    );

    // POST /api/admin/invite mounts adminWriteLimiter before adminRequireRole, uses linear-time email check, enforces seat caps, sends via InviteEmailService, omits inviteLink from JSON
    const adminInviteBlock = serverSrc.match(
      /app\.post\('\/api\/admin\/invite'[\s\S]*?(?=const forcePasswordResetHandler)/,
    );
    assert.ok(adminInviteBlock, 'POST /api/admin/invite block must exist');
    assert.ok(
      adminInviteBlock[0].includes("app.post('/api/admin/invite', adminWriteLimiter, adminRequireRole("),
      'POST /api/admin/invite must mount adminWriteLimiter before adminRequireRole',
    );
    assert.ok(
      adminInviteBlock[0].includes('isValidEmailAddress(email)'),
      'POST /api/admin/invite must validate email with linear-time isValidEmailAddress',
    );
    assert.ok(
      !adminInviteBlock[0].includes('/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/'),
      'POST /api/admin/invite must not use polynomial email regex',
    );
    assert.ok(
      adminInviteBlock[0].includes('checkAndReserveTenantSeatCapacity'),
      'POST /api/admin/invite must enforce transactional seat caps',
    );
    assert.ok(
      adminInviteBlock[0].includes('new InviteEmailService'),
      'POST /api/admin/invite must deliver onboarding link via InviteEmailService',
    );
    assert.ok(
      !adminInviteBlock[0].includes('inviteLink'),
      'POST /api/admin/invite must not expose inviteLink in its HTTP JSON response',
    );

    // POST /api/admin/invites enforces transactional seat caps
    const adminInvitesBlock = serverSrc.match(
      /app\.post\('\/api\/admin\/invites'[\s\S]*?(?=app\.get\('\/api\/admin\/invites')/,
    );
    assert.ok(adminInvitesBlock, 'POST /api/admin/invites block must exist');
    assert.ok(
      adminInvitesBlock[0].includes('adminWriteLimiter'),
      'POST /api/admin/invites must enforce adminWriteLimiter',
    );
    assert.ok(
      adminInvitesBlock[0].includes('checkAndReserveTenantSeatCapacity'),
      'POST /api/admin/invites must enforce transactional seat caps against maxUses',
    );
  });

  test('AuthContext.signInWithGoogle accepts AuthSignInOptions and honors deferPersonalWorkspaceProvisioning', () => {
    const authContextSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/contexts/AuthContext.tsx'),
      'utf8',
    );
    assert.ok(
      authContextSrc.includes('const signInWithGoogle = useCallback(async (options?: AuthSignInOptions) => {'),
      'signInWithGoogle must accept options?: AuthSignInOptions',
    );
    assert.ok(
      !authContextSrc.includes('const shouldAutoProvision = true;'),
      'AuthContext must not hardcode shouldAutoProvision = true for signInWithGoogle',
    );
  });

  test('TenantInviteService preserves INV-XXXXXXXXXXXX 12-hex format', async () => {
    const service = new TenantInviteService(new InMemoryTenantInviteStore());
    const invite = await service.createInvite(
      { uid: 'adm-1', role: 'tenant_admin', tenantId: 'tenant-1' },
      { role: 'standard_user' },
    );
    assert.match(invite.code, /^INV-[0-9A-F]{12}$/);
  });
});

describe('Linear-time email validation (ReDoS protection)', () => {
  test('accepts standard email addresses and rejects malformed inputs', () => {
    assert.equal(isValidEmailAddress('alice@capewise.co.za'), true);
    assert.equal(isValidEmailAddress('bob+tag@sub.example.com'), true);

    assert.equal(isValidEmailAddress(''), false);
    assert.equal(isValidEmailAddress('not-an-email'), false);
    assert.equal(isValidEmailAddress('@example.com'), false);
    assert.equal(isValidEmailAddress('alice@'), false);
    assert.equal(isValidEmailAddress('alice@localhost'), false);
    assert.equal(isValidEmailAddress('alice@.example.com'), false);
    assert.equal(isValidEmailAddress('alice@example.com.'), false);
    assert.equal(isValidEmailAddress('alice@a..b.com'), false);
    assert.equal(isValidEmailAddress('alice@a@b.com'), false);
    assert.equal(isValidEmailAddress('alice smith@example.com'), false);
    assert.equal(isValidEmailAddress('alice\n@example.com'), false);
    assert.equal(isValidEmailAddress(`${'a'.repeat(65)}@example.com`), false);
    assert.equal(isValidEmailAddress(`a@${'b'.repeat(250)}.com`), false);
  });

  test('rejects adversarial polynomial-regex payloads in linear time', () => {
    const adversarial = `!@!.${'!.'.repeat(30_000)} `;
    const started = performance.now();
    const result = isValidEmailAddress(adversarial);
    const elapsedMs = performance.now() - started;

    assert.equal(result, false);
    assert.ok(elapsedMs < 50, `Expected linear-time rejection (<50ms), took ${elapsedMs.toFixed(2)}ms`);
  });
});

