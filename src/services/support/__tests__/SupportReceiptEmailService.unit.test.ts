/**
 * ============================================================
 * FILE: src/services/support/__tests__/SupportReceiptEmailService.unit.test.ts
 * PURPOSE:
 *   Unit tests for SupportReceiptEmailService covering Resend dispatch,
 *   webhook fallback, Firestore /mail outbox persistence, error resilience,
 *   HTML escaping, category label formatting, and PII-free error logging.
 *
 * RESPONSIBILITIES:
 *   - Verify Resend API dispatch and Firestore /mail outbox recording
 *   - Verify webhook fallback when RESEND_API_KEY is unset
 *   - Verify Firestore /mail outbox fallback when outbound mail is unconfigured
 *   - Verify failed/throwing Resend and webhook requests fall back gracefully
 *   - Verify HTML escaping of referenceId, erfNumber, and suburb
 *   - Verify warning/error logs never leak recipient email addresses
 *
 * ARCHITECTURE ROLE:
 *   Node test runner unit suite for src/services/support/SupportReceiptEmailService.ts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SupportReceiptEmailService,
  type SupportReceiptEmailPayload,
} from '@/services/support/SupportReceiptEmailService';

function createMockDb() {
  const writes: Array<{ collection: string; id: string; data: Record<string, unknown> }> = [];
  const db = {
    collection: (name: string) => ({
      doc: (id: string) => ({
        set: async (data: Record<string, unknown>) => {
          writes.push({ collection: name, id, data });
        },
      }),
    }),
  };
  return { db, writes };
}

function createSilentLogger() {
  const warnings: string[] = [];
  const errors: string[] = [];
  return {
    logger: {
      warn: (...args: unknown[]) => warnings.push(args.map(String).join(' ')),
      error: (...args: unknown[]) => errors.push(args.map(String).join(' ')),
    },
    warnings,
    errors,
  };
}

const samplePayload: SupportReceiptEmailPayload = {
  referenceId: 'TKT-2026-XYZ99',
  toEmail: 'analyst@capewise.co.za',
  category: 'parcel_data_issue',
  erfNumber: '12345',
  suburb: 'Sea Point',
  source: 'support_page',
};

describe('SupportReceiptEmailService', () => {
  it('escapes HTML characters and includes canonical category label and optional parcel details', () => {
    const service = new SupportReceiptEmailService();
    const message = service.buildEmailMessage({
      referenceId: 'REF-<1>&"2"',
      toEmail: 'visitor@example.com',
      category: 'parcel_data_issue',
      erfNumber: '<script>alert(1)</script>',
      suburb: 'Sea & "Point" \'West\'',
    });

    assert.ok(message.subject.includes('REF-<1>&"2"'));
    assert.ok(message.text.includes('Parcel data issue'));
    assert.ok(message.text.includes('Erf number: <script>alert(1)</script>'));
    assert.ok(message.text.includes('Suburb: Sea & "Point" \'West\''));

    assert.ok(message.html.includes('Parcel data issue'));
    assert.ok(!message.html.includes('<script>'));
    assert.ok(message.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(message.html.includes('Sea &amp; &quot;Point&quot; &#39;West&#39;'));
    assert.ok(message.html.includes('REF-&lt;1&gt;&amp;&quot;2&quot;'));
  });

  it('dispatches via Resend when RESEND_API_KEY is configured and records mail outbox', async () => {
    const { db, writes } = createMockDb();
    const { logger } = createSilentLogger();
    const calls: Array<{ url: string; init?: RequestInit }> = [];

    const service = new SupportReceiptEmailService({
      db,
      env: {
        RESEND_API_KEY: 'test-resend-key',
        SUPPORT_EMAIL_FROM: 'support@capewise.co.za',
      },
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response(JSON.stringify({ id: 'email_1' }), { status: 200 });
      }) as typeof fetch,
      logger,
    });

    const result = await service.sendReceiptEmail(samplePayload);

    assert.strictEqual(result.dispatched, true);
    assert.strictEqual(result.channel, 'resend');
    assert.strictEqual(result.outboxId, 'support_receipt_TKT-2026-XYZ99');
    assert.strictEqual(result.fallbackQueued, false);

    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].url, 'https://api.resend.com/emails');
    const body = JSON.parse(String(calls[0].init?.body || '{}'));
    assert.strictEqual(body.from, 'support@capewise.co.za');
    assert.deepStrictEqual(body.to, ['analyst@capewise.co.za']);
    assert.ok(body.subject.includes('TKT-2026-XYZ99'));
    assert.ok(body.html.includes('Parcel data issue'));

    assert.strictEqual(writes.length, 1);
    assert.strictEqual(writes[0].collection, 'mail');
    assert.strictEqual(writes[0].id, 'support_receipt_TKT-2026-XYZ99');
    const meta = writes[0].data.metadata as Record<string, unknown>;
    assert.strictEqual(meta.channel, 'resend');
    assert.strictEqual(meta.dispatched, true);
  });

  it('dispatches via webhook fallback when RESEND_API_KEY is absent', async () => {
    const { db, writes } = createMockDb();
    const { logger } = createSilentLogger();
    const calls: Array<{ url: string; init?: RequestInit }> = [];

    const service = new SupportReceiptEmailService({
      db,
      env: {
        SUPPORT_EMAIL_WEBHOOK_URL: 'https://mail-hook.example.test/support',
      },
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response('ok', { status: 202 });
      }) as typeof fetch,
      logger,
    });

    const result = await service.sendReceiptEmail(samplePayload);

    assert.strictEqual(result.dispatched, true);
    assert.strictEqual(result.channel, 'webhook');
    assert.strictEqual(result.fallbackQueued, false);
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].url, 'https://mail-hook.example.test/support');
    const body = JSON.parse(String(calls[0].init?.body || '{}'));
    assert.strictEqual(body.referenceId, 'TKT-2026-XYZ99');
    assert.strictEqual(body.category, 'parcel_data_issue');

    assert.strictEqual(writes.length, 1);
    assert.strictEqual((writes[0].data.metadata as Record<string, unknown>).channel, 'webhook');
  });

  it('queues Firestore mail outbox and returns dispatched=false when outbound mail is unconfigured', async () => {
    const { db, writes } = createMockDb();
    const { logger, warnings } = createSilentLogger();

    const service = new SupportReceiptEmailService({
      db,
      env: {},
      logger,
    });

    const result = await service.sendReceiptEmail(samplePayload);

    assert.strictEqual(result.dispatched, false);
    assert.strictEqual(result.channel, 'firestore_mail_queue');
    assert.strictEqual(result.fallbackQueued, true);
    assert.strictEqual(writes.length, 1);
    assert.strictEqual(writes[0].collection, 'mail');
    assert.strictEqual((writes[0].data.metadata as Record<string, unknown>).fallbackReason, 'outbound_mail_unconfigured');

    assert.strictEqual(warnings.length, 1);
    assert.ok(warnings[0].includes('TKT-2026-XYZ99'));
    assert.ok(!warnings[0].includes('analyst@capewise.co.za'), 'warning log must not contain email PII');
  });

  it('catches Resend errors, queues Firestore mail outbox, and logs without email PII', async () => {
    const { db, writes } = createMockDb();
    const { logger, errors } = createSilentLogger();

    const service = new SupportReceiptEmailService({
      db,
      env: {
        RESEND_API_KEY: 'test-resend-key',
      },
      fetchImpl: (async () => {
        return new Response('Upstream error', { status: 502 });
      }) as typeof fetch,
      logger,
    });

    const result = await service.sendReceiptEmail(samplePayload);

    assert.strictEqual(result.dispatched, false);
    assert.strictEqual(result.channel, 'firestore_mail_queue');
    assert.strictEqual(result.fallbackQueued, true);
    assert.strictEqual(writes.length, 1);
    assert.strictEqual((writes[0].data.metadata as Record<string, unknown>).fallbackReason, 'email_delivery_failed');

    assert.strictEqual(errors.length, 1);
    assert.ok(errors[0].includes('TKT-2026-XYZ99'));
    assert.ok(errors[0].includes('status=502'));
    assert.ok(!errors[0].includes('analyst@capewise.co.za'), 'error log must not contain email PII');
  });

  it('catches network exceptions from webhook delivery without throwing', async () => {
    const { db, writes } = createMockDb();
    const { logger, errors } = createSilentLogger();

    const service = new SupportReceiptEmailService({
      db,
      env: {
        INVITE_EMAIL_WEBHOOK_URL: 'https://mail-hook.example.test/fallback',
      },
      fetchImpl: (async () => {
        throw new Error('ECONNREFUSED');
      }) as typeof fetch,
      logger,
    });

    const result = await service.sendReceiptEmail({
      ...samplePayload,
      erfNumber: null,
      suburb: null,
    });

    assert.strictEqual(result.dispatched, false);
    assert.strictEqual(result.channel, 'firestore_mail_queue');
    assert.strictEqual(result.fallbackQueued, true);
    assert.strictEqual(writes.length, 1);
    assert.strictEqual(errors.length, 1);
    assert.ok(!errors[0].includes('analyst@capewise.co.za'), 'error log must not contain email PII');
  });
});
