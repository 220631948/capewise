/**
 * ============================================================
 * FILE: src/services/intake/__tests__/IntakeNotificationService.unit.test.ts
 * PURPOSE:
 *   Unit tests for IntakeNotificationService covering Resend dispatch,
 *   webhook fallback, Firestore /mail outbox fallback, HTML escaping of
 *   user-supplied fields, PII-free error logging, and SLA guardrail compliance.
 *
 * RESPONSIBILITIES:
 *   - Verify buyer receipt and team alert dispatch via Resend and webhook
 *   - Verify HTML escaping of email, message, note, suburb, and erfNumber
 *   - Verify degraded-mail fallback to Firestore /mail outbox without throwing
 *   - Verify logger output never contains buyer email, note, or message PII
 *
 * ARCHITECTURE ROLE:
 *   Node test runner unit suite for src/services/intake/IntakeNotificationService.ts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  IntakeNotificationService,
  escapeIntakeHtml,
} from '@/services/intake/IntakeNotificationService';

function createMockMailDb(options: { failWrite?: boolean } = {}) {
  const writes: Array<{ collection: string; id: string; data: Record<string, unknown> }> = [];
  const db = {
    collection: (name: string) => ({
      doc: (id: string) => ({
        set: async (data: Record<string, unknown>) => {
          if (options.failWrite) {
            throw new Error('firestore unavailable');
          }
          writes.push({ collection: name, id, data });
        },
      }),
    }),
  };
  return { db, writes };
}

describe('IntakeNotificationService', () => {
  it('escapes HTML special characters across all user-supplied lead and ticket fields', () => {
    const xss = '<script>alert("x")</script> & \'quoted\'';
    assert.strictEqual(
      escapeIntakeHtml(xss),
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;quoted&#39;',
    );

    const service = new IntakeNotificationService({ db: null, env: {} });

    const leadBuyer = service.buildLeadBuyerMessage({
      leadId: 'lead-1',
      email: 'buyer+test@example.com',
      intent: 'single_dossier',
      source: 'pilot_page',
      erfNumber: '<b>1042</b>',
      suburb: '<img src=x onerror=alert(1)>',
      note: '<script>steal()</script> & "quote"',
    });
    assert.ok(!leadBuyer.html.includes('<script>'), 'lead buyer HTML must escape script tags');
    assert.ok(!leadBuyer.html.includes('<b>1042</b>'), 'lead buyer HTML must escape erfNumber');
    assert.ok(!leadBuyer.html.includes('<img'), 'lead buyer HTML must escape suburb');
    assert.ok(leadBuyer.html.includes('&lt;script&gt;steal()&lt;/script&gt;'));

    const leadTeam = service.buildLeadTeamAlertMessage({
      leadId: 'lead-1',
      email: 'user"<b>@example.com',
      intent: 'team_workspace',
      source: 'pricing',
      erfNumber: '<i>99</i>',
      suburb: 'Sea & Point',
      note: '<svg onload=alert(1)>',
    });
    assert.ok(!leadTeam.html.includes('<b>'), 'team alert HTML must escape email');
    assert.ok(!leadTeam.html.includes('<svg'), 'team alert HTML must escape note');
    assert.ok(leadTeam.html.includes('Sea &amp; Point'));

    const supportTeam = service.buildSupportTeamAlertMessage({
      ticketId: 'tkt-99',
      referenceId: 'tkt-99',
      email: 'victim"<x>@example.com',
      category: 'account_deletion',
      message: '<script>alert("xss")</script> delete my account',
      erfNumber: '<em>42</em>',
      suburb: 'Gardens <script>',
      source: 'profile_page',
      uid: 'uid-123',
    });
    assert.ok(!supportTeam.html.includes('<script>'), 'support HTML must escape message & suburb');
    assert.ok(!supportTeam.html.includes('<em>42</em>'), 'support HTML must escape erfNumber');
    assert.ok(!supportTeam.html.includes('<x>'), 'support HTML must escape email');
    assert.ok(supportTeam.subject.includes('[PRIORITY]'), 'account_deletion alert must carry priority prefix');
  });

  it('dispatches buyer receipt and team alert via Resend and writes auditable /mail records', async () => {
    const { db, writes } = createMockMailDb();
    const fetchCalls: Array<{ url: string; body: Record<string, unknown>; auth: string | null }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      fetchCalls.push({
        url: String(input),
        body: JSON.parse(String(init?.body ?? '{}')),
        auth: headers.Authorization ?? null,
      });
      return new Response(JSON.stringify({ id: 'resend-msg-1' }), { status: 200 });
    };

    const service = new IntakeNotificationService({
      db,
      env: {
        RESEND_API_KEY: 're_unit_placeholder',
        INTAKE_EMAIL_FROM: 'intake@capewise.co.za',
        INTAKE_ALERT_EMAIL: 'ops@capewise.co.za',
      },
      fetchImpl,
      now: () => new Date('2026-12-29T10:00:00.000Z'),
    });

    const result = await service.notifySupportTicket({
      ticketId: 'TKT-100',
      referenceId: 'TKT-100',
      email: 'buyer@example.com',
      category: 'parcel_data_issue',
      message: 'Boundary looks shifted.',
      erfNumber: '1042',
      suburb: 'Sea Point',
      source: 'support_page',
      uid: null,
    });

    assert.strictEqual(result.notificationStatus, 'sent');
    assert.strictEqual(result.notifiedAt, '2026-12-29T10:00:00.000Z');
    assert.strictEqual(result.buyerReceipt.dispatched, true);
    assert.strictEqual(result.buyerReceipt.channel, 'resend');
    assert.strictEqual(result.teamAlert.dispatched, true);
    assert.strictEqual(result.teamAlert.channel, 'resend');
    assert.strictEqual(fetchCalls.length, 2);
    assert.strictEqual(fetchCalls[0].url, 'https://api.resend.com/emails');
    assert.deepStrictEqual(fetchCalls[0].body.to, ['buyer@example.com']);
    assert.ok(String(fetchCalls[0].body.subject).includes('TKT-100'));
    assert.deepStrictEqual(fetchCalls[1].body.to, ['ops@capewise.co.za']);
    assert.strictEqual(writes.length, 2);
    assert.strictEqual(writes[0].collection, 'mail');
    assert.strictEqual(writes[0].id, 'intake_support_buyer_TKT-100');
  });

  it('dispatches via configured webhook URL when RESEND_API_KEY is absent', async () => {
    const { db, writes } = createMockMailDb();
    const webhookCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      webhookCalls.push({
        url: String(input),
        body: JSON.parse(String(init?.body ?? '{}')),
      });
      return new Response(JSON.stringify({ ok: true }), { status: 202 });
    };

    const service = new IntakeNotificationService({
      db,
      env: {
        INTAKE_EMAIL_WEBHOOK_URL: 'https://hooks.example.test/intake',
      },
      fetchImpl,
    });

    const result = await service.notifyPilotLead({
      leadId: 'lead-77',
      email: 'team@example.com',
      intent: 'team_workspace',
      source: 'pricing',
      erfNumber: null,
      suburb: null,
      note: 'Need 5 seats',
    });

    assert.strictEqual(result.notificationStatus, 'sent');
    assert.strictEqual(result.buyerReceipt.channel, 'webhook');
    assert.strictEqual(result.teamAlert.channel, 'webhook');
    assert.strictEqual(webhookCalls.length, 2);
    assert.strictEqual(webhookCalls[0].url, 'https://hooks.example.test/intake');
    assert.strictEqual(writes.length, 2);
  });

  it('falls back to Firestore /mail outbox and logs no PII when provider fails', async () => {
    const { db, writes } = createMockMailDb();
    const logged: string[] = [];
    const logger = {
      warn: (...args: unknown[]) => logged.push(args.map(String).join(' ')),
      error: (...args: unknown[]) => logged.push(args.map(String).join(' ')),
    };

    const failingFetch: typeof fetch = async () =>
      new Response('upstream error', { status: 502 });

    const service = new IntakeNotificationService({
      db,
      env: {
        RESEND_API_KEY: 're_unit_placeholder',
        INTAKE_ALERT_EMAIL: 'ops@capewise.co.za',
      },
      fetchImpl: failingFetch,
      logger,
    });

    const secretEmail = 'private.buyer@secret-domain.co.za';
    const secretMessage = 'CONFIDENTIAL_BODY_DO_NOT_LOG';
    const result = await service.notifySupportTicket({
      ticketId: 'TKT-FAIL-1',
      referenceId: 'TKT-FAIL-1',
      email: secretEmail,
      category: 'popia_paia_request',
      message: secretMessage,
      erfNumber: null,
      suburb: null,
      source: 'support_page',
      uid: 'uid-abc',
    });

    assert.strictEqual(result.notificationStatus, 'queued');
    assert.strictEqual(result.buyerReceipt.dispatched, false);
    assert.strictEqual(result.buyerReceipt.channel, 'firestore_mail_queue');
    assert.strictEqual(writes.length, 2);

    const combinedLogs = logged.join('\n');
    assert.ok(combinedLogs.includes('TKT-FAIL-1'), 'logs must include record ID');
    assert.ok(!combinedLogs.includes(secretEmail), 'logs must NEVER contain buyer email');
    assert.ok(!combinedLogs.includes(secretMessage), 'logs must NEVER contain message body');
  });

  it('returns degraded status without throwing when both provider and /mail outbox fail', async () => {
    const { db } = createMockMailDb({ failWrite: true });
    const logger = { warn: () => {}, error: () => {} };

    const service = new IntakeNotificationService({
      db,
      env: {},
      logger,
    });

    const result = await service.notifyPilotLead({
      leadId: 'lead-degraded',
      email: 'buyer@example.com',
      intent: 'general',
      source: 'pilot_page',
      erfNumber: null,
      suburb: null,
      note: null,
    });

    assert.strictEqual(result.notificationStatus, 'degraded');
    assert.strictEqual(result.buyerReceipt.dispatched, false);
    assert.strictEqual(result.buyerReceipt.outboxId, null);
  });

  it('does not invent SLA turnaround times or phone numbers in generated emails', () => {
    const service = new IntakeNotificationService({ db: null, env: {} });
    const leadMsg = service.buildLeadBuyerMessage({
      leadId: 'lead-sla',
      email: 'buyer@example.com',
      intent: 'single_dossier',
      source: 'pilot_page',
      erfNumber: '123',
      suburb: 'Claremont',
      note: null,
    });
    const supportMsg = service.buildSupportBuyerMessage({
      ticketId: 'tkt-sla',
      referenceId: 'tkt-sla',
      email: 'buyer@example.com',
      category: 'general_question',
      message: 'Help',
      erfNumber: null,
      suburb: null,
      source: 'support_page',
      uid: null,
    });

    for (const text of [leadMsg.text, leadMsg.html, supportMsg.text, supportMsg.html]) {
      assert.ok(!/24\s*hours|48\s*hours|business\s*days|\+27\s*\d/i.test(text), 'must not invent SLAs or phone numbers');
    }
  });
});
