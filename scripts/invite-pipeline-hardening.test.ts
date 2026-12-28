/**
 * ============================================================
 * FILE: scripts/invite-pipeline-hardening.test.ts
 * PURPOSE:
 *   Verification suite for the unified hardened tenant invitation pipeline
 *   and Google SSO invite handoff:
 *     1. Canonical APP_BASE_URL claimUrl (ignoring untrusted Origin headers)
 *     2. HTML entity escaping in InviteEmailService.buildEmailMessage
 *     3. 128-bit invite token entropy with legacy 48-bit backward compatibility
 *     4. Dedicated UID+IP rate limiting returning HTTP 429 on POST /api/invite/validate
 *     5. AuthContext.signInWithGoogle honoring deferPersonalWorkspaceProvisioning
 *     6. Legacy POST /api/admin/invite redirected onto TenantInviteService + InviteEmailService
 *     7. Tenant seat-cap checks (currentUsers + pendingSeats <= maxUsers) and open multi-use restrictions
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import {
  buildInviteClaimUrl,
  calculatePendingInviteSeats,
  evaluateTenantSeatCapacity,
  buildInviteValidateRateLimitKey,
  createInviteValidateRateLimiters,
  isValidInviteEmail,
} from '../src/server/http/invitePipeline.ts';
import { InviteEmailService, escapeHtml } from '../src/services/tenancy/InviteEmailService.ts';
import {
  TenantInviteService,
  InMemoryTenantInviteStore,
  type TenantInviteRecord,
} from '../src/services/tenancy/TenantInviteService.ts';

test('Requirement 1: buildInviteClaimUrl derives claimUrl exclusively from server APP_BASE_URL and ignores forged Origin headers', () => {
  const configured = buildInviteClaimUrl('INV-0123456789ABCDEF0123456789ABCDEF', {
    nodeEnv: 'production',
    appBaseUrl: 'https://app.capewise.co.za/',
  });
  assert.strictEqual(configured.inviteUrl, '/join?invite=INV-0123456789ABCDEF0123456789ABCDEF');
  assert.strictEqual(
    configured.claimUrl,
    'https://app.capewise.co.za/join?invite=INV-0123456789ABCDEF0123456789ABCDEF',
  );

  // Invalid or non-HTTPS APP_BASE_URL in production safely falls back to https://capewise.co.za
  const fallback = buildInviteClaimUrl('INV-TEST1234', {
    nodeEnv: 'production',
    appBaseUrl: 'http://evil.example',
  });
  assert.strictEqual(fallback.claimUrl, 'https://capewise.co.za/join?invite=INV-TEST1234');

  // Static contract: POST /api/tenants/invites in server.ts never reads req.headers.origin
  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  const startIdx = serverSource.indexOf("'/api/tenants/invites'");
  assert.ok(startIdx !== -1, 'server.ts must define /api/tenants/invites');
  const routeSlice = serverSource.slice(startIdx, startIdx + 4500);
  assert.ok(
    !routeSlice.includes('req.headers.origin'),
    'POST /api/tenants/invites must not read req.headers.origin to build claimUrl',
  );
  assert.ok(
    routeSlice.includes('buildInviteClaimUrl'),
    'POST /api/tenants/invites must use buildInviteClaimUrl',
  );
});

test('Requirement 2: InviteEmailService.buildEmailMessage escapes HTML special characters across all interpolated fields', () => {
  assert.strictEqual(
    escapeHtml(`<script>alert("xss" & '1')</script>`),
    '&lt;script&gt;alert(&quot;xss&quot; &amp; &#39;1&#39;)&lt;/script&gt;',
  );

  const service = new InviteEmailService({ db: null, env: {} });
  const message = service.buildEmailMessage({
    inviteCode: `INV-<img src=x onerror="1">`,
    toEmail: 'target@example.test',
    tenantId: 'tenant-1',
    tenantName: `Cape <b>Town</b> & "Co's"`,
    role: `standard_user<script>alert(1)</script>`,
    claimUrl: `https://capewise.co.za/join?invite=abc&x="onclick="evil()`,
    invitedByEmail: `admin"<svg/onload=1>@example.test`,
    expiresAt: `2026-12-31T00:00:00Z<img src=x>`,
  });

  // No unescaped raw HTML tags or attribute breakout quotes from user-controlled fields
  assert.ok(!message.html.includes('<b>Town</b>'), 'tenantName HTML tags must be escaped');
  assert.ok(!message.html.includes('<script>'), 'role script tag must be escaped');
  assert.ok(!message.html.includes('<svg/onload=1>'), 'inviter email HTML must be escaped');
  assert.ok(!message.html.includes('<img src=x'), 'inviteCode and expiresAt HTML must be escaped');
  assert.ok(!message.html.includes('"onclick="evil()'), 'claimUrl quotes must be escaped');

  assert.ok(message.html.includes('Cape &lt;b&gt;Town&lt;/b&gt; &amp; &quot;Co&#39;s&quot;'));
  assert.ok(message.html.includes('admin&quot;&lt;svg/onload=1&gt;@example.test'));
  assert.ok(message.html.includes('standard_user&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(message.html.includes('href="https://capewise.co.za/join?invite=abc&amp;x=&quot;onclick=&quot;evil()"'));
  assert.ok(message.html.includes('INV-&lt;img src=x onerror=&quot;1&quot;&gt;'));
  assert.ok(message.html.includes('2026-12-31T00:00:00Z&lt;img src=x&gt;'));
});

test('Requirement 3: TenantInviteService generates 128-bit invite codes while preserving legacy 48-bit code lookup and redemption', async () => {
  const store = new InMemoryTenantInviteStore();
  const service = new TenantInviteService(store);
  const admin = { uid: 'adm-1', role: 'tenant_admin', tenantId: 'tenant-alpha' };

  const created = await service.createInvite(admin, {
    tenantName: 'Alpha',
    role: 'standard_user',
    maxUses: 1,
  });
  assert.match(created.code, /^INV-[0-9A-F]{32}$/, 'New invite codes must contain 128 bits (32 hex chars) of randomness');

  // Legacy active 48-bit code in store remains valid until expiration
  const legacyCode = 'INV-1234567890AB';
  await store.createInvite({
    code: legacyCode,
    tenantId: 'tenant-alpha',
    tenantName: 'Alpha',
    role: 'standard_user',
    email: null,
    targetEmail: null,
    active: true,
    usedCount: 0,
    maxUses: 1,
    claimedBy: [],
    createdByUid: 'adm-1',
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });

  const fetched = await service.getInvite(legacyCode);
  assert.ok(fetched);
  assert.strictEqual(fetched.code, legacyCode);

  const redeemed = await service.redeemInvite(legacyCode, { uid: 'u-legacy' });
  assert.strictEqual(redeemed.alreadyClaimed, false);
  assert.strictEqual(redeemed.invite.usedCount, 1);
});

test('Requirement 4: POST /api/invite/validate rate limiters key by UID + IP and return HTTP 429 on repeated probes', async () => {
  const app = express();
  app.use(express.json());

  const { preAuthLimiter, perUserLimiter } = createInviteValidateRateLimiters({
    windowMs: 60_000,
    preAuthMax: 10,
    perUserMax: 2,
  });

  // Minimal stub auth middleware injecting verified uid from header for isolated rate-limit testing
  const stubAuth: express.RequestHandler = (req, _res, next) => {
    const uid = String(req.headers['x-test-uid'] || 'user-a');
    (req as express.Request & { auth?: { decodedToken: { uid: string } } }).auth = {
      decodedToken: { uid },
    };
    next();
  };

  app.post('/api/invite/validate', preAuthLimiter, stubAuth, perUserLimiter, (req, res) => {
    res.json({ ok: true, key: buildInviteValidateRateLimitKey(req) });
  });

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const url = `http://127.0.0.1:${addr.port}/api/invite/validate`;

    const postAs = (uid: string) =>
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-uid': uid },
        body: JSON.stringify({ inviteCode: 'INV-PROBE' }),
      });

    // User A: first 2 attempts succeed, 3rd returns 429 RATE_LIMITED
    const r1 = await postAs('user-a');
    assert.strictEqual(r1.status, 200);
    const body1 = (await r1.json()) as { key: string };
    assert.ok(body1.key.startsWith('user-a:'), 'Key must include verified UID and IP');

    const r2 = await postAs('user-a');
    assert.strictEqual(r2.status, 200);

    const r3 = await postAs('user-a');
    assert.strictEqual(r3.status, 429);
    const body3 = (await r3.json()) as { code: string };
    assert.strictEqual(body3.code, 'RATE_LIMITED');

    // User B from same IP still gets its own UID+IP bucket until preAuthMax is reached
    const rb1 = await postAs('user-b');
    assert.strictEqual(rb1.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // Static wiring check in server.ts
  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.ok(
    serverSource.includes("app.post('/api/invite/validate', inviteValidatePreAuthLimiter, requireAuth(), inviteValidateLimiter"),
    'server.ts must mount pre-auth IP and post-auth UID+IP rate limiters on POST /api/invite/validate',
  );
  assert.ok(
    serverSource.includes("action: 'tenant.invite.redeem_failed'"),
    'server.ts must audit log failed invite redemptions',
  );
});

test('Requirement 5: AuthContext.signInWithGoogle accepts AuthSignInOptions and skips personal workspace provisioning when deferred', () => {
  const authContextSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/contexts/AuthContext.tsx'),
    'utf8',
  );
  const signInIdx = authContextSource.indexOf('const signInWithGoogle = useCallback(');
  assert.ok(signInIdx !== -1, 'AuthContext.tsx must define signInWithGoogle');
  const signInBlock = authContextSource.slice(signInIdx, signInIdx + 900);

  assert.ok(
    signInBlock.includes('async (options?: AuthSignInOptions)'),
    'signInWithGoogle must accept options?: AuthSignInOptions',
  );
  assert.ok(
    signInBlock.includes('const shouldAutoProvision = !options?.deferPersonalWorkspaceProvisioning;'),
    'signInWithGoogle must compute shouldAutoProvision from deferPersonalWorkspaceProvisioning',
  );
  assert.ok(
    !authContextSource.includes('const shouldAutoProvision = true;'),
    'AuthContext.tsx must not hardcode shouldAutoProvision = true',
  );
  assert.ok(
    signInBlock.includes('if (resultUser && shouldAutoProvision)'),
    'signInWithGoogle must guard provisionPersonalWorkspace on shouldAutoProvision',
  );
});

test('Requirement 6: legacy POST /api/admin/invite is redirected onto canonical invite service with no createUser or generatePasswordResetLink', () => {
  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  const routeStart = serverSource.indexOf("app.post('/api/admin/invite'");
  assert.ok(routeStart !== -1, 'POST /api/admin/invite route must exist');
  const routeEnd = serverSource.indexOf('const forcePasswordResetHandler', routeStart);
  assert.ok(routeEnd > routeStart, 'Could not locate end of /api/admin/invite route');
  const routeBlock = serverSource.slice(routeStart, routeEnd);

  assert.ok(!routeBlock.includes('createUser('), 'POST /api/admin/invite must not create unverified Firebase Auth users');
  assert.ok(
    !routeBlock.includes('generatePasswordResetLink('),
    'POST /api/admin/invite must not generate or return raw password reset links',
  );
  assert.ok(
    !routeBlock.includes('inviteLink'),
    'POST /api/admin/invite must not return raw inviteLink password reset output',
  );
  assert.ok(
    routeBlock.includes('adminWriteLimiter'),
    'POST /api/admin/invite must apply adminWriteLimiter',
  );
  assert.ok(
    routeBlock.includes('evaluateInviteSeatCap'),
    'POST /api/admin/invite must enforce tenant seat caps',
  );
  assert.ok(
    routeBlock.includes('getTenantInviteService()') && routeBlock.includes('new InviteEmailService'),
    'POST /api/admin/invite must delegate to TenantInviteService and InviteEmailService',
  );
  assert.ok(
    routeBlock.includes('buildInviteClaimUrl'),
    'POST /api/admin/invite must build claimUrl from canonical APP_BASE_URL',
  );
  assert.ok(
    routeBlock.includes("action: 'tenant.invite.legacy_rejected'"),
    'POST /api/admin/invite must audit log legacy endpoint rejections',
  );
});

test('Requirement 7: calculatePendingInviteSeats and evaluateTenantSeatCapacity enforce seat caps and open multi-use restrictions', () => {
  const now = Date.parse('2026-12-28T12:00:00.000Z');
  const invites: TenantInviteRecord[] = [
    // Active single-use invite -> 1 pending seat
    {
      code: 'INV-1',
      tenantId: 't-1',
      tenantName: 'T1',
      role: 'standard_user',
      active: true,
      usedCount: 0,
      maxUses: 1,
      claimedBy: [],
      createdByUid: 'adm',
      createdAt: '2026-12-27T00:00:00.000Z',
      expiresAt: '2026-12-30T00:00:00.000Z',
    },
    // Active multi-use invite with 1 of 3 used -> 2 pending seats
    {
      code: 'INV-2',
      tenantId: 't-1',
      tenantName: 'T1',
      role: 'standard_user',
      active: true,
      usedCount: 1,
      maxUses: 3,
      claimedBy: ['u-1'],
      createdByUid: 'adm',
      createdAt: '2026-12-27T00:00:00.000Z',
      expiresAt: '2026-12-30T00:00:00.000Z',
    },
    // Revoked invite -> 0 pending seats
    {
      code: 'INV-3',
      tenantId: 't-1',
      tenantName: 'T1',
      role: 'standard_user',
      active: false,
      usedCount: 0,
      maxUses: 5,
      claimedBy: [],
      createdByUid: 'adm',
      createdAt: '2026-12-27T00:00:00.000Z',
      expiresAt: '2026-12-30T00:00:00.000Z',
      revokedAt: '2026-12-28T00:00:00.000Z',
    },
    // Expired invite -> 0 pending seats
    {
      code: 'INV-4',
      tenantId: 't-1',
      tenantName: 'T1',
      role: 'standard_user',
      active: true,
      usedCount: 0,
      maxUses: 4,
      claimedBy: [],
      createdByUid: 'adm',
      createdAt: '2026-12-20T00:00:00.000Z',
      expiresAt: '2026-12-25T00:00:00.000Z',
    },
  ];

  const pendingSeats = calculatePendingInviteSeats(invites, now);
  assert.strictEqual(pendingSeats, 3);

  // currentUsers(2) + pendingSeats(3) = 5 == maxUsers(5) -> single new invite rejected
  const fullCheck = evaluateTenantSeatCapacity({
    currentUsers: 2,
    pendingSeats: 3,
    maxUsers: 5,
    requestedUses: 1,
    isSuperAdmin: false,
    isOpenMultiUse: false,
  });
  assert.strictEqual(fullCheck.allowed, false);
  if (!fullCheck.allowed) {
    assert.strictEqual(fullCheck.statusCode, 409);
    assert.strictEqual(fullCheck.code, 'SEAT_LIMIT_REACHED');
    assert.strictEqual(fullCheck.availableSeats, 0);
  }

  // Open multi-use invite requesting 4 seats when only 2 are available -> rejected
  const multiUseExceeded = evaluateTenantSeatCapacity({
    currentUsers: 2,
    pendingSeats: 1,
    maxUsers: 5,
    requestedUses: 4,
    isSuperAdmin: false,
    isOpenMultiUse: true,
  });
  assert.strictEqual(multiUseExceeded.allowed, false);
  if (!multiUseExceeded.allowed) {
    assert.strictEqual(multiUseExceeded.statusCode, 409);
    assert.strictEqual(multiUseExceeded.availableSeats, 2);
  }

  // Open multi-use invite within available capacity -> allowed
  const multiUseOk = evaluateTenantSeatCapacity({
    currentUsers: 2,
    pendingSeats: 1,
    maxUsers: 5,
    requestedUses: 2,
    isSuperAdmin: false,
    isOpenMultiUse: true,
  });
  assert.strictEqual(multiUseOk.allowed, true);
  assert.strictEqual(multiUseOk.availableSeats, 2);

  // Static contract: POST /api/admin/invites enforces evaluateInviteSeatCap
  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  const adminInvitesStart = serverSource.indexOf("app.post('/api/admin/invites'");
  assert.ok(adminInvitesStart !== -1);
  const adminInvitesBlock = serverSource.slice(adminInvitesStart, adminInvitesStart + 4500);
  assert.ok(
    adminInvitesBlock.includes('evaluateInviteSeatCap'),
    'POST /api/admin/invites must enforce tenant seat caps via evaluateInviteSeatCap',
  );
  assert.ok(
    adminInvitesBlock.includes('isOpenMultiUse'),
    'POST /api/admin/invites must restrict open multi-use invites to available seat capacity',
  );
});

test('CodeQL ReDoS guard: isValidInviteEmail validates emails in linear time without polynomial backtracking', () => {
  assert.strictEqual(isValidInviteEmail('alice@example.com'), true);
  assert.strictEqual(isValidInviteEmail('alice.smith+tag@sub.example.co.za'), true);
  assert.strictEqual(isValidInviteEmail(''), false);
  assert.strictEqual(isValidInviteEmail('no-at-sign.example.com'), false);
  assert.strictEqual(isValidInviteEmail('@example.com'), false);
  assert.strictEqual(isValidInviteEmail('alice@'), false);
  assert.strictEqual(isValidInviteEmail('alice@localhost'), false);
  assert.strictEqual(isValidInviteEmail('alice@.example.com'), false);
  assert.strictEqual(isValidInviteEmail('alice@example.com.'), false);
  assert.strictEqual(isValidInviteEmail('alice@@example.com'), false);
  assert.strictEqual(isValidInviteEmail('alice smith@example.com'), false);
  assert.strictEqual(isValidInviteEmail('alice\t@example.com'), false);

  // Exact CodeQL polynomial-ReDoS witness input must complete almost instantaneously
  const adversarial = '!@!.' + '!.'.repeat(20_000) + ' ';
  const startMs = performance.now();
  assert.strictEqual(isValidInviteEmail(adversarial), false);
  const elapsedMs = performance.now() - startMs;
  assert.ok(
    elapsedMs < 20,
    `Expected linear-time validation (<20ms) on 40KB adversarial input, took ${elapsedMs.toFixed(2)}ms`,
  );

  // Static contract: invite handlers in server.ts use isValidInviteEmail rather than the vulnerable regex
  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  const legacyStart = serverSource.indexOf("app.post('/api/admin/invite'");
  assert.ok(legacyStart !== -1);
  const legacyBlock = serverSource.slice(legacyStart, legacyStart + 2500);
  assert.ok(legacyBlock.includes('isValidInviteEmail'), 'POST /api/admin/invite must use isValidInviteEmail');
  assert.ok(
    !legacyBlock.includes('/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/'),
    'POST /api/admin/invite must not use polynomial email regex',
  );
});
