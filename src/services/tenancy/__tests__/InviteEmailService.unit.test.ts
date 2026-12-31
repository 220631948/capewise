/**
 * ============================================================
 * FILE: src/services/tenancy/__tests__/InviteEmailService.unit.test.ts
 * PURPOSE:
 *   Unit tests for InviteEmailService outbound webhook URL validation,
 *   HTML escaping of dynamic invitation fields, and CR/LF subject sanitization.
 *
 * RESPONSIBILITIES:
 *   - Verify http: webhook URLs are rejected before calling fetchImpl
 *   - Verify unallowlisted hosts and missing allowlists are rejected
 *   - Verify valid HTTPS allowlisted URLs dispatch via fetchImpl
 *   - Verify http://127.0.0.1 is permitted only with the explicit test flag
 *   - Verify HTML escaping across buildEmailMessage and sendInviteEmail
 *   - Verify CR/LF characters are stripped from email subjects
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite discovered by `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InviteEmailService, type InviteEmailPayload } from '../InviteEmailService.ts';

const SAMPLE_PAYLOAD: InviteEmailPayload = {
  inviteCode: 'INV-112233445566',
  toEmail: 'analyst@example.invalid',
  tenantId: 'tenant-alpha',
  tenantName: 'Alpha Valuations',
  role: 'standard_user',
  claimUrl: 'https://capewise.co.za/join?invite=INV-112233445566',
  invitedByEmail: 'admin@example.invalid',
  expiresAt: '2026-12-31T00:00:00.000Z',
};

describe('InviteEmailService webhook URL validation', () => {
  it('blocks http: webhook URLs without calling fetchImpl', async () => {
    let fetchCalled = false;
    const svc = new InviteEmailService({
      env: {
        INVITE_EMAIL_WEBHOOK_URL: 'http://hooks.example.com/invite',
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.example.com',
      },
      fetchImpl: (async () => {
        fetchCalled = true;
        return new Response('ok', { status: 200 });
      }) as typeof fetch,
    });

    await assert.rejects(
      () => svc.sendInviteEmail(SAMPLE_PAYLOAD),
      /Invalid INVITE_EMAIL_WEBHOOK_URL configuration: webhook URL must use https:/
    );
    assert.equal(fetchCalled, false, 'fetchImpl must not be called for plaintext http: URLs');
  });

  it('blocks unallowlisted HTTPS hosts without calling fetchImpl', async () => {
    let fetchCalled = false;
    const svc = new InviteEmailService({
      env: {
        INVITE_EMAIL_WEBHOOK_URL: 'https://evil.example.net/invite',
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.example.com, mail.capewise.co.za',
      },
      fetchImpl: (async () => {
        fetchCalled = true;
        return new Response('ok', { status: 200 });
      }) as typeof fetch,
    });

    await assert.rejects(
      () => svc.sendInviteEmail(SAMPLE_PAYLOAD),
      /Invalid INVITE_EMAIL_WEBHOOK_URL configuration: host "evil\.example\.net" is not in OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS/
    );
    assert.equal(fetchCalled, false, 'fetchImpl must not be called for unallowlisted hosts');
  });

  it('blocks webhook dispatch when OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS is unset', async () => {
    let fetchCalled = false;
    const svc = new InviteEmailService({
      env: {
        INVITE_EMAIL_WEBHOOK_URL: 'https://hooks.example.com/invite',
      },
      fetchImpl: (async () => {
        fetchCalled = true;
        return new Response('ok', { status: 200 });
      }) as typeof fetch,
    });

    await assert.rejects(
      () => svc.sendInviteEmail(SAMPLE_PAYLOAD),
      /OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS must be configured/
    );
    assert.equal(fetchCalled, false);
  });

  it('blocks malformed URLs and embedded credentials before calling fetchImpl', async () => {
    let fetchCalled = false;
    const fetchStub = (async () => {
      fetchCalled = true;
      return new Response('ok', { status: 200 });
    }) as typeof fetch;

    const malformedSvc = new InviteEmailService({
      env: {
        INVITE_EMAIL_WEBHOOK_URL: 'not-a-valid-url',
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.example.com',
      },
      fetchImpl: fetchStub,
    });
    await assert.rejects(() => malformedSvc.sendInviteEmail(SAMPLE_PAYLOAD), /malformed URL/);

    const credsSvc = new InviteEmailService({
      env: {
        INVITE_EMAIL_WEBHOOK_URL: 'https://user:pass@hooks.example.com/invite',
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.example.com',
      },
      fetchImpl: fetchStub,
    });
    await assert.rejects(() => credsSvc.sendInviteEmail(SAMPLE_PAYLOAD), /embedded credentials/);
    assert.equal(fetchCalled, false);
  });

  it('permits valid HTTPS URLs matching OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const svc = new InviteEmailService({
      env: {
        INVITE_EMAIL_WEBHOOK_URL: 'https://hooks.example.com/invite',
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'mail.capewise.co.za, Hooks.Example.COM',
      },
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as typeof fetch,
    });

    const result = await svc.sendInviteEmail(SAMPLE_PAYLOAD);
    assert.equal(result.dispatched, true);
    assert.equal(result.channel, 'webhook');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://hooks.example.com/invite');
  });

  it('permits http://127.0.0.1 only when ALLOW_LOOPBACK_EMAIL_WEBHOOK_IN_TESTS is true and 127.0.0.1 is allowlisted', async () => {
    let blockedCalled = false;
    const blockedSvc = new InviteEmailService({
      env: {
        INVITE_EMAIL_WEBHOOK_URL: 'http://127.0.0.1:4555/webhook',
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: '127.0.0.1',
      },
      fetchImpl: (async () => {
        blockedCalled = true;
        return new Response('ok', { status: 200 });
      }) as typeof fetch,
    });
    await assert.rejects(() => blockedSvc.sendInviteEmail(SAMPLE_PAYLOAD), /must use https:/);
    assert.equal(blockedCalled, false);

    const calls: string[] = [];
    const allowedSvc = new InviteEmailService({
      env: {
        INVITE_EMAIL_WEBHOOK_URL: 'http://127.0.0.1:4555/webhook',
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: '127.0.0.1',
        ALLOW_LOOPBACK_EMAIL_WEBHOOK_IN_TESTS: 'true',
      },
      fetchImpl: (async (url: string | URL | Request) => {
        calls.push(String(url));
        return new Response('ok', { status: 200 });
      }) as typeof fetch,
    });
    const result = await allowedSvc.sendInviteEmail(SAMPLE_PAYLOAD);
    assert.equal(result.dispatched, true);
    assert.equal(result.channel, 'webhook');
    assert.deepEqual(calls, ['http://127.0.0.1:4555/webhook']);
  });
});

describe('InviteEmailService.sendPasswordResetEmail', () => {
  const RESET_PAYLOAD = {
    toEmail: 'analyst@example.invalid',
    resetLink: 'https://capewise.firebaseapp.com/__/auth/action?mode=resetPassword&oobCode=SECRET_OOB',
    targetUid: 'uid-analyst-1',
    tenantId: 'tenant-alpha',
    requestedByEmail: 'admin@example.invalid',
    kind: 'password_reset' as const,
  };

  it('dispatches via Resend and omits raw resetLink from Firestore /mail outbox metadata', async () => {
    const fetchCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const outboxWrites: Array<{ id: string; data: Record<string, unknown> }> = [];
    const fakeDb = {
      collection: () => ({
        doc: (id: string) => ({
          set: async (data: Record<string, unknown>) => {
            outboxWrites.push({ id, data });
          },
        }),
      }),
    };

    const svc = new InviteEmailService({
      db: fakeDb,
      env: { RESEND_API_KEY: 're_test_key' },
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        fetchCalls.push({
          url: String(url),
          body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
        });
        return new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 });
      }) as typeof fetch,
    });

    const result = await svc.sendPasswordResetEmail(RESET_PAYLOAD);
    assert.equal(result.dispatched, true);
    assert.equal(result.channel, 'resend');
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].url, 'https://api.resend.com/emails');
    assert.deepEqual(fetchCalls[0].body.to, ['analyst@example.invalid']);

    assert.equal(outboxWrites.length, 1);
    const metadata = outboxWrites[0].data.metadata as Record<string, unknown>;
    assert.equal(metadata.type, 'password_reset');
    assert.equal(metadata.channel, 'resend');
    assert.equal(metadata.resetLink, undefined);
    assert.equal(metadata.inviteLink, undefined);
    assert.equal(outboxWrites[0].data.message, undefined);
    assert.ok(!JSON.stringify(outboxWrites[0].data).includes('SECRET_OOB'));
  });

  it('queues message in Firestore /mail when no external provider is configured and omits raw link from metadata', async () => {
    const outboxWrites: Array<{ id: string; data: Record<string, unknown> }> = [];
    const fakeDb = {
      collection: () => ({
        doc: (id: string) => ({
          set: async (data: Record<string, unknown>) => {
            outboxWrites.push({ id, data });
          },
        }),
      }),
    };

    const svc = new InviteEmailService({
      db: fakeDb,
      env: {},
    });

    const result = await svc.sendPasswordResetEmail({
      ...RESET_PAYLOAD,
      kind: 'admin_invite',
      role: 'standard_user',
      displayName: 'New Analyst',
    });
    assert.equal(result.dispatched, true);
    assert.equal(result.channel, 'firestore_mail_queue');
    assert.equal(outboxWrites.length, 1);
    const metadata = outboxWrites[0].data.metadata as Record<string, unknown>;
    assert.equal(metadata.type, 'admin_invite_setup');
    assert.equal(metadata.resetLink, undefined);
    assert.equal(metadata.inviteLink, undefined);
    assert.ok(!JSON.stringify(metadata).includes('SECRET_OOB'));
    assert.ok(outboxWrites[0].data.message, 'Firestore mail queue must include message for Trigger Email');
  });

  it('fails closed when no delivery channel is configured and never leaks resetLink in upstream errors', async () => {
    const noChannelSvc = new InviteEmailService({ db: null, env: {} });
    await assert.rejects(
      () => noChannelSvc.sendPasswordResetEmail(RESET_PAYLOAD),
      /No out-of-band email delivery channel is configured/
    );

    const failingResendSvc = new InviteEmailService({
      db: null,
      env: { RESEND_API_KEY: 're_test_key' },
      fetchImpl: (async () =>
        new Response(`upstream echo ${RESET_PAYLOAD.resetLink}`, { status: 502 })) as typeof fetch,
    });
    await assert.rejects(
      () => failingResendSvc.sendPasswordResetEmail(RESET_PAYLOAD),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.ok(!err.message.includes('SECRET_OOB'), 'thrown error must never include raw resetLink');
        return true;
      }
    );
  });
});

describe('InviteEmailService HTML escaping and subject sanitization', () => {
  it('escapes HTML tags in tenantName across buildEmailMessage and sendInviteEmail', async () => {
    const canaryTenantName = 'Acme <b>CANARY_HTML_MARKER</b>';
    const rawExpectedTag = '<strong>Acme <b>CANARY_HTML_MARKER</b></strong>';
    const escapedExpectedTag = '<strong>Acme &lt;b&gt;CANARY_HTML_MARKER&lt;/b&gt;</strong>';
    const payload: InviteEmailPayload = {
      ...SAMPLE_PAYLOAD,
      tenantName: canaryTenantName,
    };

    const capturedWebhookBodies: Array<Record<string, unknown>> = [];
    const capturedOutboxWrites: Array<Record<string, unknown>> = [];
    const svc = new InviteEmailService({
      db: {
        collection: () => ({
          doc: () => ({
            set: async (data) => {
              capturedOutboxWrites.push(data);
            },
          }),
        }),
      },
      env: {
        INVITE_EMAIL_WEBHOOK_URL: 'https://hooks.example.com/invite',
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.example.com',
      },
      fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
        capturedWebhookBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as typeof fetch,
    });

    const built = svc.buildEmailMessage(payload);
    assert.ok(built.html.includes(escapedExpectedTag), 'buildEmailMessage must escape tenantName HTML');
    assert.equal(built.html.includes(rawExpectedTag), false, 'buildEmailMessage must not emit raw HTML tags');

    const dispatch = await svc.sendInviteEmail(payload);
    assert.equal(dispatch.dispatched, true);
    assert.equal(capturedWebhookBodies.length, 1);

    const webhookHtml = String(capturedWebhookBodies[0].html ?? '');
    assert.ok(webhookHtml.includes(escapedExpectedTag), 'sendInviteEmail webhook HTML must contain escaped marker');
    assert.equal(webhookHtml.includes(rawExpectedTag), false, 'sendInviteEmail webhook HTML must not contain raw tags');

    assert.equal(capturedOutboxWrites.length, 1);
    const outboxMessage = capturedOutboxWrites[0].message as { html: string };
    assert.ok(outboxMessage.html.includes(escapedExpectedTag));
    assert.equal(outboxMessage.html.includes(rawExpectedTag), false);
  });

  it('escapes quotes, ampersands, and angle brackets in claimUrl, invitedByEmail, role, inviteCode, and expiresAt', () => {
    const svc = new InviteEmailService();
    const built = svc.buildEmailMessage({
      inviteCode: 'INV-<"CODE\'>&1',
      toEmail: 'analyst@example.invalid',
      tenantId: 'tenant-alpha',
      tenantName: 'Smith & Co',
      role: 'tenant_admin<script>',
      claimUrl: 'https://capewise.co.za/join?invite=INV-1&next="/app\'s"',
      invitedByEmail: 'o\'connor+"lead"@example.invalid',
      expiresAt: '2026-12-31<T00:00:00Z>',
    });

    assert.ok(built.html.includes('<strong>Smith &amp; Co</strong>'));
    assert.ok(built.text.includes('"Smith & Co"'), 'plain-text body should remain readable');
    assert.ok(built.html.includes('by o&#39;connor+&quot;lead&quot;@example.invalid'));
    assert.ok(built.html.includes('<strong>tenant_admin&lt;script&gt;</strong>'));
    assert.ok(
      built.html.includes(
        'href="https://capewise.co.za/join?invite=INV-1&amp;next=&quot;/app&#39;s&quot;"'
      )
    );
    assert.ok(built.html.includes('<code>INV-&lt;&quot;CODE&#39;&gt;&amp;1</code>'));
    assert.ok(built.html.includes('Expires: 2026-12-31&lt;T00:00:00Z&gt;'));
  });

  it('strips CR and LF sequences from subject and falls back to tenantId when tenantName is empty', () => {
    const svc = new InviteEmailService();

    const withCrLf = svc.buildEmailMessage({
      ...SAMPLE_PAYLOAD,
      tenantName: 'Acme\r\nBcc: attacker@example.invalid\nCorp\rLtd',
    });
    assert.equal(withCrLf.subject.includes('\r'), false, 'subject must not contain CR');
    assert.equal(withCrLf.subject.includes('\n'), false, 'subject must not contain LF');
    assert.equal(
      withCrLf.subject,
      "You're invited to join AcmeBcc: attacker@example.invalidCorpLtd on CapeWise"
    );

    const emptyTenantName = svc.buildEmailMessage({
      ...SAMPLE_PAYLOAD,
      tenantName: '',
      tenantId: 'tenant_<b>fallback</b>\r\nid',
    });
    assert.equal(emptyTenantName.subject.includes('\r'), false);
    assert.equal(emptyTenantName.subject.includes('\n'), false);
    assert.ok(
      emptyTenantName.html.includes('<strong>tenant_&lt;b&gt;fallback&lt;/b&gt;\r\nid</strong>'),
      'fallback tenantId must be HTML-escaped before interpolation'
    );
  });
});
