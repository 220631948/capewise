/**
 * ============================================================
 * FILE: src/services/intake/IntakeNotificationService.ts
 * PURPOSE:
 *   Lightweight server-side notification dispatcher for public intake
 *   submissions (/api/leads/interest and /api/support/tickets). Sends
 *   HTML-escaped buyer confirmation receipts and internal team alerts
 *   via Resend, webhook URL, and/or the Firestore /mail outbox collection.
 *
 * RESPONSIBILITIES:
 *   - Build plain-text and HTML-escaped buyer receipt emails for pilot
 *     interest leads and support tickets (without fabricated SLA claims)
 *   - Build structured internal team alerts for webhook or email delivery
 *   - Dispatch via RESEND_API_KEY, INTAKE_EMAIL_WEBHOOK_URL / INVITE_EMAIL_WEBHOOK_URL,
 *     INTAKE_ALERT_WEBHOOK_URL, and INTAKE_ALERT_EMAIL
 *   - Persist auditable outbox records in Firestore /mail when db is available
 *   - Fail non-fatally on delivery errors and never log email or message PII
 *
 * ARCHITECTURE ROLE:
 *   Server-side notification helper invoked by POST /api/leads/interest and
 *   POST /api/support/tickets in server.ts after Firestore writes succeed.
 *
 * KEY ELEMENTS:
 *   - escapeHtml
 *   - IntakeNotificationService
 *   - PilotInterestNotificationPayload, SupportTicketNotificationPayload
 *   - IntakeNotificationResult, IntakeNotificationStatus
 *
 * DEPENDENCIES:
 *   - Global fetch (Node 22+)
 *   - @/lib/supportTickets (SUPPORT_CATEGORY_OPTIONS)
 *
 * DATA FLOW:
 *   Input: Persisted pilot_interest or support_tickets record metadata
 *   Output: Non-throwing IntakeNotificationResult with notificationStatus,
 *     notifiedAt, and confirmationEmailSent flags
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to eliminate silent intake loss on /pilot and /support
 *     while reusing InviteEmailService and CommercialRecoveryEmailService patterns.
 *
 * AI AGENT NOTES:
 *   - Never log email addresses, notes, or message bodies via logger.
 *   - Never invent response-time SLAs, turnaround hours, or phone numbers.
 *   - Always escape all user-supplied text before embedding into HTML bodies.
 *   - Avoid undefined values in Firestore payloads (use null explicitly).
 * ============================================================
 */

import { SUPPORT_CATEGORY_OPTIONS } from '../../lib/supportTickets.ts';

export type IntakeNotificationStatus = 'sent' | 'queued' | 'failed';

export interface PilotInterestNotificationPayload {
  id: string;
  email: string;
  intent: string;
  source: string;
  erfNumber: string | null;
  suburb: string | null;
  note: string | null;
}

export interface SupportTicketNotificationPayload {
  id: string;
  email: string;
  category: string;
  message: string;
  erfNumber: string | null;
  suburb: string | null;
  source: string;
  uid: string | null;
}

export interface IntakeNotificationResult {
  confirmationEmailSent: boolean;
  teamAlertSent: boolean;
  notificationStatus: IntakeNotificationStatus;
  notifiedAt: string | null;
  buyerChannel: 'resend' | 'webhook' | 'firestore_mail_queue' | 'failed';
  teamChannel: 'webhook' | 'resend' | 'firestore_mail_queue' | 'none' | 'failed';
}

export interface IntakeNotificationServiceDeps {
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

interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

const PILOT_INTENT_LABELS: Record<string, string> = {
  single_dossier: 'Single-parcel feasibility dossier',
  team_workspace: 'Dedicated tenant workspace',
  general: 'General enquiry',
};

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getPilotIntentLabel(intent: string): string {
  return PILOT_INTENT_LABELS[intent] || 'General enquiry';
}

function getSupportCategoryLabel(category: string): string {
  return (
    SUPPORT_CATEGORY_OPTIONS.find((option) => option.value === category)?.label ||
    'Support request'
  );
}

export class IntakeNotificationService {
  private readonly db: IntakeNotificationServiceDeps['db'];
  private readonly env: Record<string, string | undefined>;
  private readonly fetchImpl: typeof fetch;
  private readonly logger: Pick<Console, 'warn' | 'error'>;

  constructor(deps: IntakeNotificationServiceDeps = {}) {
    this.db = deps.db ?? null;
    this.env = deps.env ?? process.env;
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.logger = deps.logger ?? console;
  }

  public buildPilotBuyerEmail(payload: PilotInterestNotificationPayload): EmailContent {
    const intentLabel = getPilotIntentLabel(payload.intent);
    const subject = `CapeWise request received (Ref: ${payload.id})`;

    const detailLines: string[] = [
      `Reference ID: ${payload.id}`,
      `Request type: ${intentLabel}`,
    ];
    if (payload.erfNumber) detailLines.push(`Erf number: ${payload.erfNumber}`);
    if (payload.suburb) detailLines.push(`Suburb: ${payload.suburb}`);
    if (payload.note) detailLines.push(`Notes: ${payload.note}`);

    const text = [
      'Hello,',
      '',
      'We have received your CapeWise request.',
      '',
      ...detailLines,
      '',
      'No payment has been taken and no dossier has been issued yet. Keep your reference ID above for your records.',
    ].join('\n');

    const htmlItems: string[] = [
      `<li><strong>Reference ID:</strong> <code>${escapeHtml(payload.id)}</code></li>`,
      `<li><strong>Request type:</strong> ${escapeHtml(intentLabel)}</li>`,
    ];
    if (payload.erfNumber) {
      htmlItems.push(`<li><strong>Erf number:</strong> ${escapeHtml(payload.erfNumber)}</li>`);
    }
    if (payload.suburb) {
      htmlItems.push(`<li><strong>Suburb:</strong> ${escapeHtml(payload.suburb)}</li>`);
    }
    if (payload.note) {
      htmlItems.push(`<li><strong>Notes:</strong> ${escapeHtml(payload.note)}</li>`);
    }

    const html = [
      '<p>Hello,</p>',
      '<p>We have received your CapeWise request.</p>',
      `<ul>${htmlItems.join('')}</ul>`,
      '<p>No payment has been taken and no dossier has been issued yet. Keep your reference ID above for your records.</p>',
    ].join('');

    return { subject, text, html };
  }

  public buildPilotTeamAlert(payload: PilotInterestNotificationPayload): {
    email: EmailContent;
    webhookBody: Record<string, unknown>;
  } {
    const intentLabel = getPilotIntentLabel(payload.intent);
    const subject = `[CapeWise Lead] ${intentLabel} (Ref: ${payload.id})`;

    const lines: string[] = [
      'New CapeWise pilot / dossier request received.',
      '',
      `Reference ID: ${payload.id}`,
      `Intent: ${intentLabel} (${payload.intent})`,
      `Source: ${payload.source}`,
      `Email: ${payload.email}`,
    ];
    if (payload.erfNumber) lines.push(`Erf number: ${payload.erfNumber}`);
    if (payload.suburb) lines.push(`Suburb: ${payload.suburb}`);
    if (payload.note) lines.push(`Notes: ${payload.note}`);

    const text = lines.join('\n');

    const htmlItems: string[] = [
      `<li><strong>Reference ID:</strong> <code>${escapeHtml(payload.id)}</code></li>`,
      `<li><strong>Intent:</strong> ${escapeHtml(intentLabel)} (${escapeHtml(payload.intent)})</li>`,
      `<li><strong>Source:</strong> ${escapeHtml(payload.source)}</li>`,
      `<li><strong>Email:</strong> ${escapeHtml(payload.email)}</li>`,
    ];
    if (payload.erfNumber) {
      htmlItems.push(`<li><strong>Erf number:</strong> ${escapeHtml(payload.erfNumber)}</li>`);
    }
    if (payload.suburb) {
      htmlItems.push(`<li><strong>Suburb:</strong> ${escapeHtml(payload.suburb)}</li>`);
    }
    if (payload.note) {
      htmlItems.push(`<li><strong>Notes:</strong> ${escapeHtml(payload.note)}</li>`);
    }

    const html = [
      '<p>New CapeWise pilot / dossier request received.</p>',
      `<ul>${htmlItems.join('')}</ul>`,
    ].join('');

    const webhookBody: Record<string, unknown> = {
      event: 'pilot_interest.created',
      id: payload.id,
      referenceId: payload.id,
      intent: payload.intent,
      intentLabel,
      source: payload.source,
      email: payload.email,
      erfNumber: payload.erfNumber,
      suburb: payload.suburb,
      note: payload.note,
      subject,
      text,
      createdAt: new Date().toISOString(),
    };

    return { email: { subject, text, html }, webhookBody };
  }

  public buildSupportBuyerEmail(payload: SupportTicketNotificationPayload): EmailContent {
    const categoryLabel = getSupportCategoryLabel(payload.category);
    const subject = `CapeWise support request received (Ref: ${payload.id})`;

    const detailLines: string[] = [
      `Ticket reference ID: ${payload.id}`,
      `Category: ${categoryLabel}`,
    ];
    if (payload.erfNumber) detailLines.push(`Erf number: ${payload.erfNumber}`);
    if (payload.suburb) detailLines.push(`Suburb: ${payload.suburb}`);
    detailLines.push(`Message: ${payload.message}`);

    const text = [
      'Hello,',
      '',
      'Your CapeWise support request has been logged.',
      '',
      ...detailLines,
      '',
      'Keep your ticket reference ID above for your records.',
    ].join('\n');

    const htmlItems: string[] = [
      `<li><strong>Ticket reference ID:</strong> <code>${escapeHtml(payload.id)}</code></li>`,
      `<li><strong>Category:</strong> ${escapeHtml(categoryLabel)}</li>`,
    ];
    if (payload.erfNumber) {
      htmlItems.push(`<li><strong>Erf number:</strong> ${escapeHtml(payload.erfNumber)}</li>`);
    }
    if (payload.suburb) {
      htmlItems.push(`<li><strong>Suburb:</strong> ${escapeHtml(payload.suburb)}</li>`);
    }
    htmlItems.push(`<li><strong>Message:</strong> ${escapeHtml(payload.message)}</li>`);

    const html = [
      '<p>Hello,</p>',
      '<p>Your CapeWise support request has been logged.</p>',
      `<ul>${htmlItems.join('')}</ul>`,
      '<p>Keep your ticket reference ID above for your records.</p>',
    ].join('');

    return { subject, text, html };
  }

  public buildSupportTeamAlert(payload: SupportTicketNotificationPayload): {
    email: EmailContent;
    webhookBody: Record<string, unknown>;
  } {
    const categoryLabel = getSupportCategoryLabel(payload.category);
    const subject = `[CapeWise Support] ${categoryLabel} (Ref: ${payload.id})`;

    const lines: string[] = [
      'New CapeWise support ticket received.',
      '',
      `Ticket reference ID: ${payload.id}`,
      `Category: ${categoryLabel} (${payload.category})`,
      `Source: ${payload.source}`,
      `Email: ${payload.email}`,
    ];
    if (payload.uid) lines.push(`User ID: ${payload.uid}`);
    if (payload.erfNumber) lines.push(`Erf number: ${payload.erfNumber}`);
    if (payload.suburb) lines.push(`Suburb: ${payload.suburb}`);
    lines.push(`Message: ${payload.message}`);

    const text = lines.join('\n');

    const htmlItems: string[] = [
      `<li><strong>Ticket reference ID:</strong> <code>${escapeHtml(payload.id)}</code></li>`,
      `<li><strong>Category:</strong> ${escapeHtml(categoryLabel)} (${escapeHtml(payload.category)})</li>`,
      `<li><strong>Source:</strong> ${escapeHtml(payload.source)}</li>`,
      `<li><strong>Email:</strong> ${escapeHtml(payload.email)}</li>`,
    ];
    if (payload.uid) {
      htmlItems.push(`<li><strong>User ID:</strong> <code>${escapeHtml(payload.uid)}</code></li>`);
    }
    if (payload.erfNumber) {
      htmlItems.push(`<li><strong>Erf number:</strong> ${escapeHtml(payload.erfNumber)}</li>`);
    }
    if (payload.suburb) {
      htmlItems.push(`<li><strong>Suburb:</strong> ${escapeHtml(payload.suburb)}</li>`);
    }
    htmlItems.push(`<li><strong>Message:</strong> ${escapeHtml(payload.message)}</li>`);

    const html = [
      '<p>New CapeWise support ticket received.</p>',
      `<ul>${htmlItems.join('')}</ul>`,
    ].join('');

    const webhookBody: Record<string, unknown> = {
      event: 'support_ticket.created',
      id: payload.id,
      referenceId: payload.id,
      category: payload.category,
      categoryLabel,
      source: payload.source,
      email: payload.email,
      uid: payload.uid,
      erfNumber: payload.erfNumber,
      suburb: payload.suburb,
      message: payload.message,
      subject,
      text,
      createdAt: new Date().toISOString(),
    };

    return { email: { subject, text, html }, webhookBody };
  }

  private getFromEmail(): string {
    return (
      this.env.INTAKE_EMAIL_FROM ||
      this.env.RECOVERY_EMAIL_FROM ||
      this.env.INVITE_EMAIL_FROM ||
      'no-reply@capewise.co.za'
    );
  }

  private async enqueueMailOutbox(
    outboxId: string,
    toEmail: string,
    fromEmail: string,
    message: EmailContent,
    metadata: Record<string, unknown>
  ): Promise<void> {
    if (!this.db) return;
    try {
      await this.db.collection('mail').doc(outboxId).set(
        {
          to: [toEmail],
          from: fromEmail,
          message,
          metadata,
          createdAt: new Date().toISOString(),
        },
        { merge: true }
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`[Intake] Failed to write /mail outbox id=${outboxId}: ${msg}`);
    }
  }

  private async dispatchEmail(params: {
    toEmail: string;
    fromEmail: string;
    message: EmailContent;
    outboxId: string;
    type: string;
    referenceId: string;
    extraMetadata: Record<string, unknown>;
  }): Promise<{ sent: boolean; failed: boolean; channel: 'resend' | 'webhook' | 'firestore_mail_queue' | 'failed' }> {
    const resendApiKey = this.env.RESEND_API_KEY?.trim() || '';
    const emailWebhookUrl =
      this.env.INTAKE_EMAIL_WEBHOOK_URL?.trim() ||
      this.env.INVITE_EMAIL_WEBHOOK_URL?.trim() ||
      '';

    let sent = false;
    let failed = false;
    let channel: 'resend' | 'webhook' | 'firestore_mail_queue' | 'failed' = 'firestore_mail_queue';

    if (resendApiKey) {
      try {
        const response = await this.fetchImpl('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: params.fromEmail,
            to: [params.toEmail],
            subject: params.message.subject,
            text: params.message.text,
            html: params.message.html,
          }),
        });
        if (response.ok) {
          sent = true;
          channel = 'resend';
        } else {
          failed = true;
          channel = 'failed';
          this.logger.error(
            `[Intake] Resend delivery failed type=${params.type} id=${params.referenceId} status=${response.status}`
          );
        }
      } catch (err: unknown) {
        failed = true;
        channel = 'failed';
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.error(
          `[Intake] Resend delivery threw type=${params.type} id=${params.referenceId}: ${msg}`
        );
      }
    } else if (emailWebhookUrl) {
      try {
        const response = await this.fetchImpl(emailWebhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: params.fromEmail,
            to: params.toEmail,
            subject: params.message.subject,
            text: params.message.text,
            html: params.message.html,
            type: params.type,
            referenceId: params.referenceId,
          }),
        });
        if (response.ok) {
          sent = true;
          channel = 'webhook';
        } else {
          failed = true;
          channel = 'failed';
          this.logger.error(
            `[Intake] Email webhook delivery failed type=${params.type} id=${params.referenceId} status=${response.status}`
          );
        }
      } catch (err: unknown) {
        failed = true;
        channel = 'failed';
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.error(
          `[Intake] Email webhook delivery threw type=${params.type} id=${params.referenceId}: ${msg}`
        );
      }
    }

    await this.enqueueMailOutbox(
      params.outboxId,
      params.toEmail,
      params.fromEmail,
      params.message,
      {
        type: params.type,
        referenceId: params.referenceId,
        channel,
        deliveryFailed: failed,
        ...params.extraMetadata,
      }
    );

    return { sent, failed, channel };
  }

  private async dispatchTeamAlert(params: {
    type: string;
    referenceId: string;
    fromEmail: string;
    email: EmailContent;
    webhookBody: Record<string, unknown>;
    extraMetadata: Record<string, unknown>;
  }): Promise<{
    sent: boolean;
    failed: boolean;
    channel: 'webhook' | 'resend' | 'firestore_mail_queue' | 'none' | 'failed';
  }> {
    const alertWebhookUrl = this.env.INTAKE_ALERT_WEBHOOK_URL?.trim() || '';
    const alertEmail = this.env.INTAKE_ALERT_EMAIL?.trim() || '';

    if (!alertWebhookUrl && !alertEmail) {
      return { sent: false, failed: false, channel: 'none' };
    }

    let sent = false;
    let failed = false;
    let channel: 'webhook' | 'resend' | 'firestore_mail_queue' | 'none' | 'failed' = 'none';

    if (alertWebhookUrl) {
      try {
        const response = await this.fetchImpl(alertWebhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params.webhookBody),
        });
        if (response.ok) {
          sent = true;
          channel = 'webhook';
        } else {
          failed = true;
          channel = 'failed';
          this.logger.error(
            `[Intake] Team webhook alert failed type=${params.type} id=${params.referenceId} status=${response.status}`
          );
        }
      } catch (err: unknown) {
        failed = true;
        channel = 'failed';
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.error(
          `[Intake] Team webhook alert threw type=${params.type} id=${params.referenceId}: ${msg}`
        );
      }
    }

    if (alertEmail) {
      const emailResult = await this.dispatchEmail({
        toEmail: alertEmail,
        fromEmail: params.fromEmail,
        message: params.email,
        outboxId: `team_${params.type}_${params.referenceId}`,
        type: `team_${params.type}`,
        referenceId: params.referenceId,
        extraMetadata: params.extraMetadata,
      });
      if (emailResult.sent) {
        sent = true;
        if (channel === 'none' || channel === 'failed') {
          channel = emailResult.channel === 'resend' ? 'resend' : 'webhook';
        }
      } else if (emailResult.failed) {
        failed = true;
        if (!sent) channel = 'failed';
      } else if (channel === 'none') {
        channel = 'firestore_mail_queue';
      }
    }

    return { sent, failed, channel };
  }

  private resolveStatus(
    buyer: { sent: boolean; failed: boolean },
    team: { sent: boolean; failed: boolean }
  ): { notificationStatus: IntakeNotificationStatus; notifiedAt: string | null } {
    if (buyer.sent && !team.failed) {
      return { notificationStatus: 'sent', notifiedAt: new Date().toISOString() };
    }
    if (team.sent && !buyer.failed) {
      return { notificationStatus: 'sent', notifiedAt: new Date().toISOString() };
    }
    if (buyer.failed || team.failed) {
      return {
        notificationStatus: 'failed',
        notifiedAt: buyer.sent || team.sent ? new Date().toISOString() : null,
      };
    }
    return { notificationStatus: 'queued', notifiedAt: null };
  }

  public async notifyPilotInterest(
    payload: PilotInterestNotificationPayload
  ): Promise<IntakeNotificationResult> {
    const fromEmail = this.getFromEmail();
    const buyerMessage = this.buildPilotBuyerEmail(payload);
    const teamAlert = this.buildPilotTeamAlert(payload);

    const buyer = await this.dispatchEmail({
      toEmail: payload.email,
      fromEmail,
      message: buyerMessage,
      outboxId: `pilot_${payload.id}`,
      type: 'pilot_interest_receipt',
      referenceId: payload.id,
      extraMetadata: {
        intent: payload.intent,
        source: payload.source,
      },
    });

    const team = await this.dispatchTeamAlert({
      type: 'pilot_interest_alert',
      referenceId: payload.id,
      fromEmail,
      email: teamAlert.email,
      webhookBody: teamAlert.webhookBody,
      extraMetadata: {
        intent: payload.intent,
        source: payload.source,
      },
    });

    const { notificationStatus, notifiedAt } = this.resolveStatus(buyer, team);

    return {
      confirmationEmailSent: buyer.sent,
      teamAlertSent: team.sent,
      notificationStatus,
      notifiedAt,
      buyerChannel: buyer.channel,
      teamChannel: team.channel,
    };
  }

  public async notifySupportTicket(
    payload: SupportTicketNotificationPayload
  ): Promise<IntakeNotificationResult> {
    const fromEmail = this.getFromEmail();
    const buyerMessage = this.buildSupportBuyerEmail(payload);
    const teamAlert = this.buildSupportTeamAlert(payload);

    const buyer = await this.dispatchEmail({
      toEmail: payload.email,
      fromEmail,
      message: buyerMessage,
      outboxId: `support_${payload.id}`,
      type: 'support_ticket_receipt',
      referenceId: payload.id,
      extraMetadata: {
        category: payload.category,
        source: payload.source,
      },
    });

    const team = await this.dispatchTeamAlert({
      type: 'support_ticket_alert',
      referenceId: payload.id,
      fromEmail,
      email: teamAlert.email,
      webhookBody: teamAlert.webhookBody,
      extraMetadata: {
        category: payload.category,
        source: payload.source,
      },
    });

    const { notificationStatus, notifiedAt } = this.resolveStatus(buyer, team);

    return {
      confirmationEmailSent: buyer.sent,
      teamAlertSent: team.sent,
      notificationStatus,
      notifiedAt,
      buyerChannel: buyer.channel,
      teamChannel: team.channel,
    };
  }
}
