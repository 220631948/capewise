/**
 * ============================================================
 * FILE: src/services/tenancy/__tests__/InviteEmailService.unit.test.ts
 * PURPOSE:
 *   Unit tests for InviteEmailService outbound webhook URL validation,
 *   verifying HTTPS enforcement, OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS
 *   matching, and explicit loopback test-flag gating before fetchImpl.
 *
 * RESPONSIBILITIES:
 *   - Verify http: webhook URLs are rejected before calling fetchImpl
 *   - Verify unallowlisted hosts and missing allowlists are rejected
 *   - Verify valid HTTPS allowlisted URLs dispatch via fetchImpl
 *   - Verify http://127.0.0.1 is permitted only with the explicit test flag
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
