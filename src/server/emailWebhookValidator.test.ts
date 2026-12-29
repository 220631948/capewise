/**
 * ============================================================
 * FILE: src/server/emailWebhookValidator.test.ts
 * PURPOSE:
 *   Unit tests for src/server/emailWebhookValidator.ts and its integration
 *   with InviteEmailService and CommercialRecoveryEmailService.
 *
 * RESPONSIBILITIES:
 *   - Verify rejection of disabled webhook toggle, http: URLs, malformed URLs,
 *     embedded credentials, unallowlisted hosts, empty allowlists, loopback,
 *     RFC1918 private, link-local, and IPv4-mapped IPv6 targets
 *   - Verify acceptance of valid HTTPS allowlisted hosts and explicit
 *     test-only loopback HTTP opt-in
 *   - Verify InviteEmailService and CommercialRecoveryEmailService block
 *     invalid webhooks without calling fetch, log sanitized warnings without
 *     leaking tokens, and preserve fallback queuing
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite for outbound email webhook security controls.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./emailWebhookValidator.ts
 *   - ../services/tenancy/InviteEmailService.ts
 *   - ../services/commercial/CommercialRecoveryEmailService.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to lock down outbound email webhook guardrails.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeWebhookTarget,
  validateOutboundEmailWebhook,
} from './emailWebhookValidator.ts';
import { InviteEmailService } from '../services/tenancy/InviteEmailService.ts';
import { CommercialRecoveryEmailService } from '../services/commercial/CommercialRecoveryEmailService.ts';

describe('validateOutboundEmailWebhook', () => {
  it('rejects when OUTBOUND_EMAIL_WEBHOOK_ENABLED is unset or false', () => {
    const unset = validateOutboundEmailWebhook('https://hooks.mail.example.com/send', {
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.mail.example.com',
    });
    assert.equal(unset.valid, false);
    if (!unset.valid) {
      assert.equal(unset.reason, 'webhook_disabled');
    }

    const disabled = validateOutboundEmailWebhook('https://hooks.mail.example.com/send', {
      OUTBOUND_EMAIL_WEBHOOK_ENABLED: 'false',
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.mail.example.com',
    });
    assert.equal(disabled.valid, false);
    if (!disabled.valid) {
      assert.equal(disabled.reason, 'webhook_disabled');
    }
  });

  it('rejects non-HTTPS URLs even when host is allowlisted', () => {
    const res = validateOutboundEmailWebhook('http://hooks.mail.example.com/send', {
      OUTBOUND_EMAIL_WEBHOOK_ENABLED: 'true',
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.mail.example.com',
    });
    assert.equal(res.valid, false);
    if (!res.valid) {
      assert.equal(res.reason, 'https_required');
    }
  });

  it('rejects unallowlisted hosts and empty allowlists', () => {
    const emptyAllowlist = validateOutboundEmailWebhook('https://hooks.mail.example.com/send', {
      OUTBOUND_EMAIL_WEBHOOK_ENABLED: 'true',
    });
    assert.equal(emptyAllowlist.valid, false);
    if (!emptyAllowlist.valid) {
      assert.equal(emptyAllowlist.reason, 'allowlist_unconfigured');
    }

    const unallowlisted = validateOutboundEmailWebhook('https://evil.example.net/collect', {
      OUTBOUND_EMAIL_WEBHOOK_ENABLED: 'true',
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.mail.example.com',
    });
    assert.equal(unallowlisted.valid, false);
    if (!unallowlisted.valid) {
      assert.equal(unallowlisted.reason, 'host_not_allowlisted');
    }
  });

  it('rejects loopback, private RFC1918, link-local, metadata, and IPv4-mapped IPv6 targets', () => {
    const blockedUrls = [
      'https://127.0.0.1/hook',
      'https://localhost/hook',
      'https://[::1]/hook',
      'https://10.0.0.5/hook',
      'https://172.16.0.10/hook',
      'https://192.168.1.50/hook',
      'https://169.254.169.254/latest/meta-data',
      'https://[fe80::1]/hook',
      'https://[fc00::1]/hook',
      'https://[::ffff:127.0.0.1]/hook',
    ];

    for (const url of blockedUrls) {
      const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
      const res = validateOutboundEmailWebhook(url, {
        OUTBOUND_EMAIL_WEBHOOK_ENABLED: 'true',
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: host,
      });
      assert.equal(res.valid, false, `Expected ${url} to be rejected`);
      if (!res.valid) {
        assert.equal(res.reason, 'private_network_blocked', `Expected private_network_blocked for ${url}`);
      }
    }
  });

  it('rejects embedded credentials and strips query tokens in sanitizedTarget', () => {
    const creds = validateOutboundEmailWebhook('https://user:pass@hooks.mail.example.com/send?token=topsecret', {
      OUTBOUND_EMAIL_WEBHOOK_ENABLED: 'true',
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.mail.example.com',
    });
    assert.equal(creds.valid, false);
    if (!creds.valid) {
      assert.equal(creds.reason, 'credentials_forbidden');
      assert.equal(creds.sanitizedTarget.includes('pass'), false);
      assert.equal(creds.sanitizedTarget.includes('topsecret'), false);
    }

    assert.equal(
      sanitizeWebhookTarget('https://hooks.mail.example.com/send?secret=abc123#frag'),
      'https://hooks.mail.example.com/send'
    );
  });

  it('allows valid HTTPS allowlisted hosts', () => {
    const res = validateOutboundEmailWebhook('https://hooks.mail.example.com/v1/email', {
      OUTBOUND_EMAIL_WEBHOOK_ENABLED: 'true',
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'other.example.com, HOOKS.MAIL.EXAMPLE.COM ',
    });
    assert.equal(res.valid, true);
    if (res.valid) {
      assert.equal(res.url.hostname, 'hooks.mail.example.com');
    }
  });

  it('allows loopback HTTP only with explicit test opt-in, while still blocking non-loopback HTTP and private IPs', () => {
    const loopbackOk = validateOutboundEmailWebhook('http://127.0.0.1:4567/webhook', {
      OUTBOUND_EMAIL_WEBHOOK_ENABLED: 'true',
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: '127.0.0.1',
      OUTBOUND_EMAIL_WEBHOOK_ALLOW_LOOPBACK_HTTP: 'true',
    });
    assert.equal(loopbackOk.valid, true);

    const nonLoopbackHttp = validateOutboundEmailWebhook('http://hooks.mail.example.com/webhook', {
      OUTBOUND_EMAIL_WEBHOOK_ENABLED: 'true',
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.mail.example.com',
      OUTBOUND_EMAIL_WEBHOOK_ALLOW_LOOPBACK_HTTP: 'true',
    });
    assert.equal(nonLoopbackHttp.valid, false);
    if (!nonLoopbackHttp.valid) {
      assert.equal(nonLoopbackHttp.reason, 'https_required');
    }

    const privateIp = validateOutboundEmailWebhook('https://10.0.0.1/webhook', {
      OUTBOUND_EMAIL_WEBHOOK_ENABLED: 'true',
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: '10.0.0.1',
      OUTBOUND_EMAIL_WEBHOOK_ALLOW_LOOPBACK_HTTP: 'true',
    });
    assert.equal(privateIp.valid, false);
    if (!privateIp.valid) {
      assert.equal(privateIp.reason, 'private_network_blocked');
    }
  });
});

describe('InviteEmailService webhook guardrails', () => {
  it('blocks unvalidated/disabled webhooks without calling fetch, logs sanitized warning, and falls back to firestore_mail_queue', async () => {
    let fetchCalled = false;
    const warnings: string[] = [];
    const mailWrites: Array<Record<string, unknown>> = [];

    const service = new InviteEmailService({
      db: {
        collection: (name: string) => ({
          doc: (id: string) => ({
            set: async (data: Record<string, unknown>) => {
              mailWrites.push({ collection: name, id, ...data });
            },
          }),
        }),
      },
      env: {
        INVITE_EMAIL_WEBHOOK_URL: 'http://evil.example.net/hook?apiKey=secret_webhook_token',
        OUTBOUND_EMAIL_WEBHOOK_ENABLED: 'true',
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.mail.example.com',
      },
      fetchImpl: (async () => {
        fetchCalled = true;
        return new Response('ok', { status: 200 });
      }) as typeof fetch,
      logger: {
        warn: (...args: unknown[]) => warnings.push(args.join(' ')),
        error: () => {},
      },
    });

    const result = await service.sendInviteEmail({
      inviteCode: 'INV-TEST-001',
      toEmail: 'invitee@example.invalid',
      tenantId: 'tenant-1',
      tenantName: 'Cape Workspace',
      role: 'standard_user',
      claimUrl: 'https://capewise.co.za/invite/claim?token=secret_claim_token',
      expiresAt: '2026-12-31T00:00:00Z',
    });

    assert.equal(fetchCalled, false, 'fetchImpl must not be called for blocked webhook');
    assert.equal(result.channel, 'firestore_mail_queue');
    assert.equal(mailWrites.length, 1);
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].includes('secret_webhook_token'), false, 'warning must not leak webhook query token');
    assert.equal(warnings[0].includes('secret_claim_token'), false, 'warning must not leak invite claim token');
  });

  it('dispatches to a valid allowlisted HTTPS webhook when enabled', async () => {
    const calls: string[] = [];
    const service = new InviteEmailService({
      env: {
        INVITE_EMAIL_WEBHOOK_URL: 'https://hooks.mail.example.com/invite',
        OUTBOUND_EMAIL_WEBHOOK_ENABLED: 'true',
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.mail.example.com',
      },
      fetchImpl: (async (url: string | URL | Request) => {
        calls.push(String(url));
        return new Response('ok', { status: 200 });
      }) as typeof fetch,
    });

    const result = await service.sendInviteEmail({
      inviteCode: 'INV-TEST-002',
      toEmail: 'invitee@example.invalid',
      tenantId: 'tenant-1',
      tenantName: 'Cape Workspace',
      role: 'standard_user',
      claimUrl: 'https://capewise.co.za/invite/claim?token=valid_claim_token',
      expiresAt: '2026-12-31T00:00:00Z',
    });

    assert.equal(result.channel, 'webhook');
    assert.deepEqual(calls, ['https://hooks.mail.example.com/invite']);
  });
});

describe('CommercialRecoveryEmailService webhook guardrails', () => {
  it('blocks unallowlisted/non-HTTPS webhooks, logs sanitized warning, and preserves support_queue fallback', async () => {
    let fetchCalled = false;
    const warnings: string[] = [];
    const queued: Array<Record<string, unknown>> = [];

    const service = new CommercialRecoveryEmailService({
      db: {
        collection: (name: string) => ({
          doc: (id: string) => ({
            set: async (data: Record<string, unknown>) => {
              queued.push({ collection: name, id, ...data });
            },
          }),
        }),
      },
      env: {
        RECOVERY_EMAIL_WEBHOOK_URL: 'https://169.254.169.254/latest/meta-data?key=leak_me',
        OUTBOUND_EMAIL_WEBHOOK_ENABLED: 'true',
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: '169.254.169.254',
      },
      fetchImpl: (async () => {
        fetchCalled = true;
        return new Response('ok', { status: 200 });
      }) as typeof fetch,
      logger: {
        warn: (...args: unknown[]) => warnings.push(args.join(' ')),
        error: () => {},
      },
    });

    const result = await service.deliverRecoveryLink({
      toEmail: 'buyer@example.invalid',
      sealId: 'b'.repeat(64),
      shortCode: 'CW-GUARD1',
      downloadUrl: 'https://capewise.co.za/api/commercial/artifacts/seal/download?token=secret_download_token',
      expiresInMinutes: 60,
    });

    assert.equal(fetchCalled, false, 'fetchImpl must not be called for blocked private/metadata webhook');
    assert.deepEqual(result, { dispatched: false, channel: 'support_queue', fallbackQueued: true });
    assert.equal(queued.length, 1);
    assert.equal(queued[0].collection, 'commercial_recovery_requests');
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].includes('leak_me'), false, 'warning must not leak webhook query params');
    assert.equal(warnings[0].includes('secret_download_token'), false, 'warning must not leak signed download token');
  });

  it('queues support recovery as outbound_mail_unconfigured when webhook toggle is disabled', async () => {
    let fetchCalled = false;
    const queued: Array<Record<string, unknown>> = [];

    const service = new CommercialRecoveryEmailService({
      db: {
        collection: (name: string) => ({
          doc: (id: string) => ({
            set: async (data: Record<string, unknown>) => {
              queued.push({ collection: name, id, ...data });
            },
          }),
        }),
      },
      env: {
        RECOVERY_EMAIL_WEBHOOK_URL: 'https://hooks.mail.example.com/recovery',
        OUTBOUND_EMAIL_WEBHOOK_ENABLED: 'false',
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.mail.example.com',
      },
      fetchImpl: (async () => {
        fetchCalled = true;
        return new Response('ok', { status: 200 });
      }) as typeof fetch,
      logger: { warn: () => {}, error: () => {} },
    });

    const result = await service.deliverRecoveryLink({
      toEmail: 'buyer@example.invalid',
      sealId: 'c'.repeat(64),
      shortCode: 'CW-GUARD2',
      downloadUrl: 'https://capewise.co.za/api/commercial/artifacts/seal/download?token=secret_disabled',
      expiresInMinutes: 60,
    });

    assert.equal(fetchCalled, false);
    assert.deepEqual(result, { dispatched: false, channel: 'support_queue', fallbackQueued: true });
    assert.equal(queued.length, 1);
    assert.equal(queued[0].reason, 'outbound_mail_unconfigured');
  });
});
