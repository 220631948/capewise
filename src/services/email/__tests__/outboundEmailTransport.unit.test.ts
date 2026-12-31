/**
 * ============================================================
 * FILE: src/services/email/__tests__/outboundEmailTransport.unit.test.ts
 * PURPOSE:
 *   Unit tests for the shared outbound email transport and webhook URL
 *   validation module.
 *
 * RESPONSIBILITIES:
 *   - Verify validateOutboundEmailWebhookUrl enforces URL syntax, credential
 *     rejection, HTTPS, loopback test-flag gating, and host allowlist matching
 *   - Verify dispatchOutboundEmail handles Resend API and validated webhook
 *     JSON POST payloads, precedence, and caller-supplied extra body fields
 *   - Verify AbortController timeout handling and omission when timeoutMs is unset
 *   - Verify discriminated error classification (sent, invalid_webhook_url,
 *     http_error, network_error, unconfigured)
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite discovered by `npm run test:discover`.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created alongside shared outboundEmailTransport module.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  RESEND_EMAILS_ENDPOINT,
  dispatchOutboundEmail,
  validateOutboundEmailWebhookUrl,
  type OutboundEmailMessage,
} from '../outboundEmailTransport.ts';

const SAMPLE_MESSAGE: OutboundEmailMessage = {
  subject: 'CapeWise Test Subject',
  text: 'Plain text body',
  html: '<p>HTML body</p>',
};

describe('validateOutboundEmailWebhookUrl', () => {
  it('rejects malformed URLs', () => {
    const result = validateOutboundEmailWebhookUrl('not-a-valid-url', {
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.example.com',
    });
    assert.deepEqual(result, { valid: false, reason: 'malformed URL' });
  });

  it('rejects URLs with embedded credentials', () => {
    const withBoth = validateOutboundEmailWebhookUrl(
      'https://user:pass@hooks.example.com/hook',
      { OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.example.com' }
    );
    assert.deepEqual(withBoth, {
      valid: false,
      reason: 'embedded credentials are not permitted',
    });

    const withUserOnly = validateOutboundEmailWebhookUrl('https://user@hooks.example.com/hook', {
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.example.com',
    });
    assert.deepEqual(withUserOnly, {
      valid: false,
      reason: 'embedded credentials are not permitted',
    });
  });

  it('rejects non-HTTPS protocols unless loopback test flag permits http://127.0.0.1', () => {
    const plaintext = validateOutboundEmailWebhookUrl('http://hooks.example.com/hook', {
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.example.com',
    });
    assert.deepEqual(plaintext, {
      valid: false,
      reason: 'webhook URL must use https:',
    });

    const loopbackWithoutFlag = validateOutboundEmailWebhookUrl('http://127.0.0.1:4555/hook', {
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: '127.0.0.1',
    });
    assert.deepEqual(loopbackWithoutFlag, {
      valid: false,
      reason: 'webhook URL must use https:',
    });

    const loopbackWithFlag = validateOutboundEmailWebhookUrl('http://127.0.0.1:4555/hook', {
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: '127.0.0.1',
      ALLOW_LOOPBACK_EMAIL_WEBHOOK_IN_TESTS: 'true',
    });
    assert.deepEqual(loopbackWithFlag, { valid: true });

    const nonLoopbackWithFlag = validateOutboundEmailWebhookUrl('http://localhost:4555/hook', {
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'localhost',
      ALLOW_LOOPBACK_EMAIL_WEBHOOK_IN_TESTS: 'true',
    });
    assert.deepEqual(nonLoopbackWithFlag, {
      valid: false,
      reason: 'webhook URL must use https:',
    });
  });

  it('requires OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS to be configured and match case-insensitively', () => {
    const unset = validateOutboundEmailWebhookUrl('https://hooks.example.com/hook', {});
    assert.deepEqual(unset, {
      valid: false,
      reason: 'OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS must be configured',
    });

    const unallowlisted = validateOutboundEmailWebhookUrl('https://evil.example.net/hook', {
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.example.com, mail.capewise.co.za',
    });
    assert.deepEqual(unallowlisted, {
      valid: false,
      reason: 'host "evil.example.net" is not in OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS',
    });

    const matched = validateOutboundEmailWebhookUrl('https://HOOKS.EXAMPLE.COM/hook', {
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: ' mail.capewise.co.za , Hooks.Example.Com ',
    });
    assert.deepEqual(matched, { valid: true });
  });
});

describe('dispatchOutboundEmail', () => {
  it('dispatches via Resend API with Bearer token and takes precedence over webhookUrl', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const result = await dispatchOutboundEmail({
      fromEmail: 'no-reply@capewise.co.za',
      toEmail: 'buyer@example.invalid',
      message: SAMPLE_MESSAGE,
      env: {
        RESEND_API_KEY: 're_live_test',
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.example.com',
      },
      webhookUrl: 'https://hooks.example.com/email',
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response(JSON.stringify({ id: 'msg_123' }), { status: 200 });
      }) as typeof fetch,
    });

    assert.deepEqual(result, { status: 'sent', channel: 'resend' });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, RESEND_EMAILS_ENDPOINT);
    assert.equal(calls[0].init?.method, 'POST');
    assert.equal(calls[0].init?.signal, undefined, 'signal must not be set when timeoutMs is omitted');
    assert.deepEqual(calls[0].init?.headers, {
      Authorization: 'Bearer re_live_test',
      'Content-Type': 'application/json',
    });
    assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
      from: 'no-reply@capewise.co.za',
      to: ['buyer@example.invalid'],
      subject: SAMPLE_MESSAGE.subject,
      text: SAMPLE_MESSAGE.text,
      html: SAMPLE_MESSAGE.html,
    });
  });

  it('dispatches via validated webhook JSON POST with extra webhookBody fields', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const result = await dispatchOutboundEmail({
      fromEmail: 'no-reply@capewise.co.za',
      toEmail: 'invitee@example.invalid',
      message: SAMPLE_MESSAGE,
      env: {
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.example.com',
      },
      webhookUrl: '  https://hooks.example.com/invite  ',
      webhookBody: {
        inviteCode: 'INV-123',
        tenantId: 'tenant-1',
      },
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response('ok', { status: 202 });
      }) as typeof fetch,
    });

    assert.deepEqual(result, { status: 'sent', channel: 'webhook' });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://hooks.example.com/invite');
    assert.deepEqual(calls[0].init?.headers, {
      'Content-Type': 'application/json',
    });
    assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
      from: 'no-reply@capewise.co.za',
      to: 'invitee@example.invalid',
      subject: SAMPLE_MESSAGE.subject,
      text: SAMPLE_MESSAGE.text,
      html: SAMPLE_MESSAGE.html,
      inviteCode: 'INV-123',
      tenantId: 'tenant-1',
    });
  });

  it('returns invalid_webhook_url without calling fetchImpl', async () => {
    let fetchCalled = false;
    const result = await dispatchOutboundEmail({
      fromEmail: 'no-reply@capewise.co.za',
      toEmail: 'buyer@example.invalid',
      message: SAMPLE_MESSAGE,
      env: {
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.example.com',
      },
      webhookUrl: 'http://hooks.example.com/insecure',
      fetchImpl: (async () => {
        fetchCalled = true;
        return new Response('ok', { status: 200 });
      }) as typeof fetch,
    });

    assert.equal(fetchCalled, false);
    assert.deepEqual(result, {
      status: 'invalid_webhook_url',
      channel: 'webhook',
      reason: 'webhook URL must use https:',
    });
  });

  it('classifies non-OK HTTP responses as http_error with status and body text', async () => {
    const resendError = await dispatchOutboundEmail({
      fromEmail: 'no-reply@capewise.co.za',
      toEmail: 'buyer@example.invalid',
      message: SAMPLE_MESSAGE,
      env: { RESEND_API_KEY: 're_test' },
      fetchImpl: (async () => new Response('rate limit exceeded', { status: 429 })) as typeof fetch,
    });
    assert.deepEqual(resendError, {
      status: 'http_error',
      channel: 'resend',
      httpStatus: 429,
      bodyText: 'rate limit exceeded',
    });

    const webhookError = await dispatchOutboundEmail({
      fromEmail: 'no-reply@capewise.co.za',
      toEmail: 'buyer@example.invalid',
      message: SAMPLE_MESSAGE,
      env: { OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.example.com' },
      webhookUrl: 'https://hooks.example.com/email',
      fetchImpl: (async () => new Response('bad gateway', { status: 502 })) as typeof fetch,
    });
    assert.deepEqual(webhookError, {
      status: 'http_error',
      channel: 'webhook',
      httpStatus: 502,
      bodyText: 'bad gateway',
    });
  });

  it('classifies thrown fetch errors as network_error', async () => {
    const boom = new Error('ECONNREFUSED');
    const result = await dispatchOutboundEmail({
      fromEmail: 'no-reply@capewise.co.za',
      toEmail: 'buyer@example.invalid',
      message: SAMPLE_MESSAGE,
      env: { RESEND_API_KEY: 're_test' },
      fetchImpl: (async () => {
        throw boom;
      }) as typeof fetch,
    });

    assert.equal(result.status, 'network_error');
    if (result.status === 'network_error') {
      assert.equal(result.channel, 'resend');
      assert.equal(result.message, 'ECONNREFUSED');
      assert.equal(result.error, boom);
    }
  });

  it('aborts in-flight fetch when timeoutMs expires and returns network_error', async () => {
    let observedSignal: AbortSignal | undefined;
    const result = await dispatchOutboundEmail({
      fromEmail: 'no-reply@capewise.co.za',
      toEmail: 'buyer@example.invalid',
      message: SAMPLE_MESSAGE,
      env: { OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.example.com' },
      webhookUrl: 'https://hooks.example.com/slow',
      timeoutMs: 15,
      fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
        observedSignal = init?.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('The operation was aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        });
      }) as typeof fetch,
    });

    assert.ok(observedSignal, 'AbortSignal must be passed to fetchImpl when timeoutMs is set');
    assert.equal(observedSignal?.aborted, true);
    assert.equal(result.status, 'network_error');
    if (result.status === 'network_error') {
      assert.equal(result.channel, 'webhook');
      assert.match(result.message, /aborted/i);
    }
  });

  it('returns unconfigured when neither Resend nor webhook URL is configured', async () => {
    let fetchCalled = false;
    const result = await dispatchOutboundEmail({
      fromEmail: 'no-reply@capewise.co.za',
      toEmail: 'buyer@example.invalid',
      message: SAMPLE_MESSAGE,
      env: {},
      webhookUrl: '   ',
      fetchImpl: (async () => {
        fetchCalled = true;
        return new Response('ok', { status: 200 });
      }) as typeof fetch,
    });

    assert.equal(fetchCalled, false);
    assert.deepEqual(result, { status: 'unconfigured' });
  });
});
