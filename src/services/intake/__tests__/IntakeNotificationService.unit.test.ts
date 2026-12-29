/**
 * ============================================================
 * FILE: src/services/intake/__tests__/IntakeNotificationService.unit.test.ts
 * PURPOSE:
 *   Unit tests for IntakeNotificationService and the server.ts intake
 *   notification contract covering buyer receipt formatting, HTML escaping,
 *   Resend/webhook/email team alerts, Firestore /mail outbox fallback,
 *   graceful non-blocking failure handling, and PII-free logging.
 *
 * RESPONSIBILITIES:
 *   - Verify pilot interest and support ticket buyer receipts include ref IDs
 *     and contain no invented SLA hours or phone numbers
 *   - Verify all user-supplied fields are HTML-escaped in HTML email bodies
 *   - Verify dispatch via RESEND_API_KEY, INTAKE_ALERT_WEBHOOK_URL, and INTAKE_ALERT_EMAIL
 *   - Verify unconfigured outbound environments queue to /mail with status 'queued'
 *   - Verify provider HTTP/network failures fail gracefully with PII-free logs
 *   - Verify server.ts intake endpoints persist notificationStatus/notifiedAt and
 *     return confirmationEmailSent without logging PII
 *
 * ARCHITECTURE ROLE:
 *   Node test runner unit suite for src/services/intake/IntakeNotificationService.ts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  IntakeNotificationService,
  escapeHtml,
} from '../IntakeNotificationService.ts';

function createFakeMailDb() {
  const docs = new Map<string, Record<string, unknown>>();
  return {
    docs,
    db: {
      collection(name: string) {
        return {
          doc(id: string) {
            return {
              async set(data: Record<string, unknown>) {
                docs.set(`${name}/${id}`, data);
              },
            };
          },
        };
      },
    },
  };
}

describe('IntakeNotificationService', () => {
  it('escapes HTML entities in all user-supplied fields for buyer and team emails', () => {
    assert.strictEqual(
      escapeHtml(`<script>alert("xss")</script> & 'quote'`),
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;quote&#39;'
    );

    const svc = new IntakeNotificationService({ env: {} });
    const supportPayload = {
      id: 'TKT-100',
      email: 'buyer@example.com',
      category: 'parcel_data_issue',
      message: `<img src=x onerror="alert(1)"> & 'details'`,
      erfNumber: `<b>123</b>`,
      suburb: `Sea "Point" & Bay`,
      source: 'support_page',
      uid: null,
    };

    const buyerEmail = svc.buildSupportBuyerEmail(supportPayload);
    assert.ok(buyerEmail.subject.includes('TKT-100'));
    assert.ok(buyerEmail.text.includes('TKT-100'));
    assert.ok(buyerEmail.text.includes('Parcel data issue'));
    assert.ok(!buyerEmail.html.includes('<img '), 'raw HTML tags must be escaped');
    assert.ok(!buyerEmail.html.includes('<b>123</b>'), 'erfNumber must be escaped');
    assert.ok(buyerEmail.html.includes('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'));
    assert.ok(buyerEmail.html.includes('Sea &quot;Point&quot; &amp; Bay'));

    const pilotPayload = {
      id: 'LEAD-200',
      email: 'lead@example.com',
      intent: 'team_workspace',
      source: 'pricing',
      erfNumber: `<script>erf</script>`,
      suburb: `Gardens & Oranjezicht`,
      note: `Need <a href="http://evil">help</a>`,
    };

    const pilotEmail = svc.buildPilotBuyerEmail(pilotPayload);
    assert.ok(pilotEmail.subject.includes('LEAD-200'));
    assert.ok(!pilotEmail.html.includes('<script>'));
    assert.ok(!pilotEmail.html.includes('<a href='));
    assert.ok(pilotEmail.html.includes('&lt;script&gt;erf&lt;/script&gt;'));

    // Guardrail: never invent response-time SLAs, turnaround hours, or phone numbers.
    const combinedCopy = `${buyerEmail.text}\n${pilotEmail.text}`.toLowerCase();
    assert.ok(!/\b24\s*hours?\b|\b48\s*hours?\b|\bbusiness\s*days?\b|\bsla\b|\+27/.test(combinedCopy));
  });

  it('dispatches buyer receipt via Resend and team alert via INTAKE_ALERT_WEBHOOK_URL', async () => {
    const { db, docs } = createFakeMailDb();
    const fetchCalls: Array<{ url: string; body: Record<string, unknown>; auth: string | null }> = [];

    const svc = new IntakeNotificationService({
      db,
      env: {
        RESEND_API_KEY: 'resend-unit-test-placeholder',
        INTAKE_ALERT_WEBHOOK_URL: 'https://hooks.example.test/intake',
        INTAKE_EMAIL_FROM: 'intake@capewise.co.za',
      },
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        fetchCalls.push({
          url: String(url),
          body: JSON.parse(String(init?.body || '{}')),
          auth: headers.Authorization ?? null,
        });
        return new Response(JSON.stringify({ id: 'msg-ok' }), { status: 200 });
      }) as typeof fetch,
    });

    const result = await svc.notifySupportTicket({
      id: 'TKT-9001',
      email: 'buyer@example.com',
      category: 'account_deletion',
      message: 'Please delete my account.',
      erfNumber: null,
      suburb: null,
      source: 'profile_settings',
      uid: 'uid-abc',
    });

    assert.strictEqual(result.confirmationEmailSent, true);
    assert.strictEqual(result.teamAlertSent, true);
    assert.strictEqual(result.notificationStatus, 'sent');
    assert.ok(typeof result.notifiedAt === 'string' && result.notifiedAt.length > 0);
    assert.strictEqual(result.buyerChannel, 'resend');
    assert.strictEqual(result.teamChannel, 'webhook');

    assert.strictEqual(fetchCalls.length, 2);
    assert.strictEqual(fetchCalls[0].url, 'https://api.resend.com/emails');
    assert.strictEqual(fetchCalls[0].auth, 'Bearer resend-unit-test-placeholder');
    assert.deepStrictEqual(fetchCalls[0].body.to, ['buyer@example.com']);
    assert.strictEqual(fetchCalls[1].url, 'https://hooks.example.test/intake');
    assert.strictEqual(fetchCalls[1].body.event, 'support_ticket.created');
    assert.strictEqual(fetchCalls[1].body.referenceId, 'TKT-9001');
    assert.strictEqual(fetchCalls[1].body.category, 'account_deletion');
    assert.strictEqual(fetchCalls[1].body.source, 'profile_settings');

    assert.ok(docs.has('mail/support_TKT-9001'), 'must persist auditable /mail outbox record');
  });

  it('dispatches team alert email to INTAKE_ALERT_EMAIL when configured', async () => {
    const { db, docs } = createFakeMailDb();
    const recipients: string[][] = [];

    const svc = new IntakeNotificationService({
      db,
      env: {
        RESEND_API_KEY: 'resend-unit-test-placeholder',
        INTAKE_ALERT_EMAIL: 'team@capewise.co.za',
      },
      fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body || '{}'));
        recipients.push(parsed.to);
        return new Response(JSON.stringify({ id: 'ok' }), { status: 200 });
      }) as typeof fetch,
    });

    const result = await svc.notifyPilotInterest({
      id: 'LEAD-42',
      email: 'prospective@firm.co.za',
      intent: 'single_dossier',
      source: 'pilot_page',
      erfNumber: '1042',
      suburb: 'Gardens',
      note: 'Interested in zoning overlay details.',
    });

    assert.strictEqual(result.confirmationEmailSent, true);
    assert.strictEqual(result.teamAlertSent, true);
    assert.strictEqual(result.notificationStatus, 'sent');
    assert.strictEqual(result.teamChannel, 'resend');
    assert.deepStrictEqual(recipients, [['prospective@firm.co.za'], ['team@capewise.co.za']]);
    assert.ok(docs.has('mail/pilot_LEAD-42'));
    assert.ok(docs.has('mail/team_pilot_interest_alert_LEAD-42'));
  });

  it('queues to Firestore /mail with notificationStatus=queued when outbound mail and webhook are unconfigured', async () => {
    const { db, docs } = createFakeMailDb();
    let fetchCalled = false;

    const svc = new IntakeNotificationService({
      db,
      env: {},
      fetchImpl: (async () => {
        fetchCalled = true;
        return new Response('', { status: 200 });
      }) as typeof fetch,
    });

    const result = await svc.notifyPilotInterest({
      id: 'LEAD-QUEUED-1',
      email: 'visitor@example.com',
      intent: 'general',
      source: 'pilot_page',
      erfNumber: null,
      suburb: null,
      note: null,
    });

    assert.strictEqual(fetchCalled, false, 'must not call fetch when unconfigured');
    assert.strictEqual(result.confirmationEmailSent, false);
    assert.strictEqual(result.teamAlertSent, false);
    assert.strictEqual(result.notificationStatus, 'queued');
    assert.strictEqual(result.notifiedAt, null);
    assert.strictEqual(result.buyerChannel, 'firestore_mail_queue');
    assert.strictEqual(result.teamChannel, 'none');
    assert.ok(docs.has('mail/pilot_LEAD-QUEUED-1'), 'must still write /mail outbox record');
  });

  it('fails gracefully without throwing or logging PII when Resend or webhook fails', async () => {
    const { db, docs } = createFakeMailDb();
    const errorLogs: string[] = [];
    const warnLogs: string[] = [];

    const svc = new IntakeNotificationService({
      db,
      env: {
        RESEND_API_KEY: 'resend-unit-test-placeholder',
        INTAKE_ALERT_WEBHOOK_URL: 'https://hooks.example.test/down',
      },
      fetchImpl: (async (url: string | URL | Request) => {
        if (String(url).includes('resend')) {
          return new Response('upstream unavailable', { status: 503 });
        }
        throw new Error('ECONNREFUSED');
      }) as typeof fetch,
      logger: {
        error: (...args: unknown[]) => errorLogs.push(args.map(String).join(' ')),
        warn: (...args: unknown[]) => warnLogs.push(args.map(String).join(' ')),
      },
    });

    const secretEmail = 'private.person@example.com';
    const secretMessage = 'Sensitive POPIA deletion request body 99999';

    const result = await svc.notifySupportTicket({
      id: 'TKT-FAIL-7',
      email: secretEmail,
      category: 'popia_paia_request',
      message: secretMessage,
      erfNumber: null,
      suburb: null,
      source: 'support_page',
      uid: null,
    });

    assert.strictEqual(result.confirmationEmailSent, false);
    assert.strictEqual(result.teamAlertSent, false);
    assert.strictEqual(result.notificationStatus, 'failed');
    assert.strictEqual(result.notifiedAt, null);
    assert.strictEqual(result.buyerChannel, 'failed');
    assert.strictEqual(result.teamChannel, 'failed');
    assert.ok(docs.has('mail/support_TKT-FAIL-7'), 'must still queue /mail fallback record');

    assert.ok(errorLogs.length >= 2, 'must log non-PII delivery errors');
    const allLogs = [...errorLogs, ...warnLogs].join('\n');
    assert.ok(allLogs.includes('TKT-FAIL-7'), 'logs should include reference ID');
    assert.ok(!allLogs.includes(secretEmail), 'logs must never include buyer email PII');
    assert.ok(!allLogs.includes(secretMessage), 'logs must never include message body PII');
  });

  it('server.ts intake routes persist notificationStatus/notifiedAt and return confirmationEmailSent without PII logs', () => {
    const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

    const leadsMatch = serverSource.match(
      /app\.post\(\s*['"]\/api\/leads\/interest['"][\s\S]*?(?=app\.(?:get|post|put|delete|use)|$)/
    );
    assert.ok(leadsMatch, 'POST /api/leads/interest handler must exist');
    const leadsBlock = leadsMatch[0];
    assert.ok(leadsBlock.includes('notifyPilotInterest'), 'leads route must invoke notifyPilotInterest');
    assert.ok(leadsBlock.includes('notificationStatus'), 'leads route must persist notificationStatus');
    assert.ok(leadsBlock.includes('notifiedAt'), 'leads route must persist notifiedAt');
    assert.ok(leadsBlock.includes('confirmationEmailSent'), 'leads route must return confirmationEmailSent');
    for (const line of leadsBlock.split('\n').filter((l) => l.includes('console.log'))) {
      assert.ok(!line.includes('email'), 'leads console.log must not log email PII');
      assert.ok(!line.includes('note'), 'leads console.log must not log note PII');
    }

    const supportMatch = serverSource.match(
      /app\.post\(\s*['"]\/api\/support\/tickets['"][\s\S]*?(?=app\.(?:get|post|put|delete|use)|$)/
    );
    assert.ok(supportMatch, 'POST /api/support/tickets handler must exist');
    const supportBlock = supportMatch[0];
    assert.ok(supportBlock.includes('notifySupportTicket'), 'support route must invoke notifySupportTicket');
    assert.ok(supportBlock.includes('notificationStatus'), 'support route must persist notificationStatus');
    assert.ok(supportBlock.includes('notifiedAt'), 'support route must persist notifiedAt');
    assert.ok(supportBlock.includes('confirmationEmailSent'), 'support route must return confirmationEmailSent');
  });
});
