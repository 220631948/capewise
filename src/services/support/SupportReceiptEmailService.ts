/**
 * ============================================================
 * FILE: src/services/support/SupportReceiptEmailService.ts
 * PURPOSE:
 *   Transactional email receipt dispatcher for CapeWise support ticket
 *   submissions. Sends plain-text and HTML-escaped confirmation emails with
 *   the ticket reference ID, canonical category label, and optional parcel
 *   context via Resend or a configured email webhook, and persists an
 *   auditable Firestore /mail outbox record.
 *
 * RESPONSIBILITIES:
 *   - Build plain-text and HTML-escaped receipt emails using canonical
 *     category labels from src/lib/supportTickets.ts
 *   - Dispatch via RESEND_API_KEY or SUPPORT_EMAIL_WEBHOOK_URL / INVITE_EMAIL_WEBHOOK_URL
 *   - Always record an auditable Firestore /mail outbox document when db is available
 *   - Catch delivery and outbox errors gracefully without throwing or logging PII
 *
 * ARCHITECTURE ROLE:
 *   Server-side notification service invoked by POST /api/support/tickets in server.ts.
 *
 * KEY ELEMENTS:
 *   - SupportReceiptEmailPayload
 *   - SupportReceiptDispatchResult
 *   - SupportReceiptEmailService
 *
 * DEPENDENCIES:
 *   - Global fetch (Node 22+)
 *   - ../../lib/supportTickets (getSupportCategoryLabel, SupportTicketCategory)
 *
 * DATA FLOW:
 *   Input: Ticket referenceId, recipient email, category, optional erfNumber/suburb/source
 *   Output: Dispatch status (dispatched, channel, outboxId, fallbackQueued)
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to send transactional support ticket receipts with
 *     Resend, webhook, and Firestore /mail outbox fallbacks.
 *
 * AI AGENT NOTES:
 *   - Never log recipient email addresses or ticket message bodies.
 *   - Never invent SLA guarantees, response times, or phone numbers in email copy.
 *   - Never include undefined values in Firestore /mail payloads.
 * ============================================================
 */

import {
  getSupportCategoryLabel,
  type SupportTicketCategory,
} from '../../lib/supportTickets';

export interface SupportReceiptEmailPayload {
  referenceId: string;
  toEmail: string;
  category: SupportTicketCategory;
  erfNumber: string | null;
  suburb: string | null;
  source?: string;
}

export interface SupportReceiptDispatchResult {
  dispatched: boolean;
  channel: 'resend' | 'webhook' | 'firestore_mail_queue';
  outboxId: string;
  fallbackQueued: boolean;
}

export interface SupportReceiptEmailServiceDeps {
  db?: {
    collection: (name: string) => {
      doc: (id: string) => {
        set: (data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<unknown>;
      };
    };
  } | null;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  logger?: Pick<Console, 'warn' | 'error'>;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export class SupportReceiptEmailService {
  private readonly db: SupportReceiptEmailServiceDeps['db'];
  private readonly env: Record<string, string | undefined>;
  private readonly fetchImpl: typeof fetch;
  private readonly logger: Pick<Console, 'warn' | 'error'>;

  constructor(deps: SupportReceiptEmailServiceDeps = {}) {
    this.db = deps.db ?? null;
    this.env = deps.env ?? process.env;
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.logger = deps.logger ?? console;
  }

  public buildEmailMessage(payload: SupportReceiptEmailPayload): {
    subject: string;
    text: string;
    html: string;
  } {
    const categoryLabel = getSupportCategoryLabel(payload.category);
    const subject = `CapeWise support request received (${payload.referenceId})`;

    const parcelTextLines: string[] = [];
    if (payload.erfNumber) {
      parcelTextLines.push(`Erf number: ${payload.erfNumber}`);
    }
    if (payload.suburb) {
      parcelTextLines.push(`Suburb: ${payload.suburb}`);
    }

    const text = [
      'Hello,',
      '',
      `We have recorded your CapeWise ${categoryLabel} request.`,
      '',
      `Reference ID: ${payload.referenceId}`,
      `Category: ${categoryLabel}`,
      ...parcelTextLines,
      '',
      'Please keep this reference ID for your records. If you are signed in to CapeWise, you can also view your recent requests on the Support page or in your Profile settings.',
    ].join('\n');

    const escapedRef = escapeHtml(payload.referenceId);
    const escapedCategory = escapeHtml(categoryLabel);
    const parcelHtmlItems: string[] = [];
    if (payload.erfNumber) {
      parcelHtmlItems.push(`<li><strong>Erf number:</strong> ${escapeHtml(payload.erfNumber)}</li>`);
    }
    if (payload.suburb) {
      parcelHtmlItems.push(`<li><strong>Suburb:</strong> ${escapeHtml(payload.suburb)}</li>`);
    }

    const html = [
      '<p>Hello,</p>',
      `<p>We have recorded your CapeWise <strong>${escapedCategory}</strong> request.</p>`,
      '<ul>',
      `<li><strong>Reference ID:</strong> <code>${escapedRef}</code></li>`,
      `<li><strong>Category:</strong> ${escapedCategory}</li>`,
      ...parcelHtmlItems,
      '</ul>',
      '<p>Please keep this reference ID for your records. If you are signed in to CapeWise, you can also view your recent requests on the Support page or in your Profile settings.</p>',
    ].join('');

    return { subject, text, html };
  }

  private async writeMailOutbox(
    outboxId: string,
    fromEmail: string,
    payload: SupportReceiptEmailPayload,
    message: { subject: string; text: string; html: string },
    channel: SupportReceiptDispatchResult['channel'],
    dispatched: boolean,
    fallbackReason: 'outbound_mail_unconfigured' | 'email_delivery_failed' | null,
  ): Promise<boolean> {
    if (!this.db) {
      return false;
    }

    const metadata: Record<string, unknown> = {
      type: 'support_ticket_receipt',
      referenceId: payload.referenceId,
      category: payload.category,
      erfNumber: payload.erfNumber ?? null,
      suburb: payload.suburb ?? null,
      source: payload.source || 'support_page',
      channel,
      dispatched,
    };
    if (fallbackReason !== null) {
      metadata.fallbackReason = fallbackReason;
    }

    try {
      await this.db.collection('mail').doc(outboxId).set(
        {
          to: [payload.toEmail],
          from: fromEmail,
          message,
          metadata,
          createdAt: new Date().toISOString(),
        },
        { merge: true },
      );
      return true;
    } catch (queueErr: unknown) {
      const msg = queueErr instanceof Error ? queueErr.message : String(queueErr);
      this.logger.error(
        `[Support Receipt] Failed to write mail outbox for ref=${payload.referenceId} category=${payload.category}: ${msg}`,
      );
      return false;
    }
  }

  public async sendReceiptEmail(
    payload: SupportReceiptEmailPayload,
  ): Promise<SupportReceiptDispatchResult> {
    const message = this.buildEmailMessage(payload);
    const fromEmail =
      this.env.SUPPORT_EMAIL_FROM ||
      this.env.INVITE_EMAIL_FROM ||
      'no-reply@capewise.co.za';
    const outboxId = `support_receipt_${payload.referenceId}`;
    const resendApiKey = this.env.RESEND_API_KEY;
    const webhookUrl =
      this.env.SUPPORT_EMAIL_WEBHOOK_URL || this.env.INVITE_EMAIL_WEBHOOK_URL;

    let dispatched = false;
    let channel: SupportReceiptDispatchResult['channel'] = 'firestore_mail_queue';
    let fallbackReason: 'outbound_mail_unconfigured' | 'email_delivery_failed' | null = null;

    if (resendApiKey) {
      try {
        const response = await this.fetchImpl('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: fromEmail,
            to: [payload.toEmail],
            subject: message.subject,
            text: message.text,
            html: message.html,
          }),
        });
        if (response.ok) {
          dispatched = true;
          channel = 'resend';
        } else {
          fallbackReason = 'email_delivery_failed';
          this.logger.error(
            `[Support Receipt] Resend delivery failed for ref=${payload.referenceId} category=${payload.category} status=${response.status}`,
          );
        }
      } catch (err: unknown) {
        fallbackReason = 'email_delivery_failed';
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.error(
          `[Support Receipt] Resend delivery threw for ref=${payload.referenceId} category=${payload.category}: ${msg}`,
        );
      }
    } else if (webhookUrl) {
      try {
        const response = await this.fetchImpl(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: fromEmail,
            to: payload.toEmail,
            subject: message.subject,
            text: message.text,
            html: message.html,
            referenceId: payload.referenceId,
            category: payload.category,
            erfNumber: payload.erfNumber ?? null,
            suburb: payload.suburb ?? null,
          }),
        });
        if (response.ok) {
          dispatched = true;
          channel = 'webhook';
        } else {
          fallbackReason = 'email_delivery_failed';
          this.logger.error(
            `[Support Receipt] Webhook delivery failed for ref=${payload.referenceId} category=${payload.category} status=${response.status}`,
          );
        }
      } catch (err: unknown) {
        fallbackReason = 'email_delivery_failed';
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.error(
          `[Support Receipt] Webhook delivery threw for ref=${payload.referenceId} category=${payload.category}: ${msg}`,
        );
      }
    } else {
      fallbackReason = 'outbound_mail_unconfigured';
      this.logger.warn(
        `[Support Receipt] Outbound email not configured; queueing mail outbox for ref=${payload.referenceId} category=${payload.category}`,
      );
    }

    const outboxWritten = await this.writeMailOutbox(
      outboxId,
      fromEmail,
      payload,
      message,
      channel,
      dispatched,
      fallbackReason,
    );

    return {
      dispatched,
      channel,
      outboxId,
      fallbackQueued: !dispatched && outboxWritten,
    };
  }
}
