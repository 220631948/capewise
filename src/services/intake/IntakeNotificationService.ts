/**
 * ============================================================
 * FILE: src/services/intake/IntakeNotificationService.ts
 * PURPOSE:
 *   Shared outbound notification dispatcher for public and signed-in intake
 *   submissions (pilot_interest leads and support_tickets). Sends HTML-escaped
 *   buyer confirmation emails and internal team alerts via Resend or a
 *   configured webhook URL, with an auditable Firestore /mail outbox fallback.
 *
 * RESPONSIBILITIES:
 *   - Escape all user-supplied fields before rendering HTML email bodies
 *   - Dispatch buyer confirmation receipts and internal team alerts via
 *     RESEND_API_KEY or configured webhook URLs
 *   - Write auditable outbox records to Firestore /mail when db is available
 *   - Degrade gracefully without throwing if outbound delivery fails
 *   - Preserve strict PII logging discipline (never log email, message, or note)
 *
 * ARCHITECTURE ROLE:
 *   Server-side notification service invoked by POST /api/leads/interest and
 *   POST /api/support/tickets in server.ts after Firestore persistence.
 *
 * KEY ELEMENTS:
 *   - escapeIntakeHtml
 *   - IntakeNotificationService
 *   - PilotLeadNotificationPayload, SupportTicketNotificationPayload
 *   - IntakeNotificationResult
 *
 * DEPENDENCIES:
 *   - Global fetch (Node 22+)
 *   - ../../lib/intake (IntakeNotificationStatus, isPrioritySupportCategory)
 *
 * DATA FLOW:
 *   Input: Persisted pilot lead or support ticket payload
 *   Output: Delivery metadata ({ notificationStatus, notifiedAt, buyerReceipt, teamAlert })
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created modeled on InviteEmailService and
 *     CommercialRecoveryEmailService to eliminate silent intake writes.
 *
 * AI AGENT NOTES:
 *   - Never log buyer email addresses, support message bodies, or lead notes.
 *   - Never invent response-time SLAs, turnaround guarantees, or phone numbers
 *     in email subjects or bodies.
 * ============================================================
 */

import {
  isPrioritySupportCategory,
  type IntakeNotificationStatus,
} from '../../lib/intake';

export type IntakeDeliveryChannel =
  | 'resend'
  | 'webhook'
  | 'firestore_mail_queue'
  | 'none';

export interface IntakeMailMessage {
  subject: string;
  text: string;
  html: string;
}

export interface IntakeChannelDispatchResult {
  dispatched: boolean;
  channel: IntakeDeliveryChannel;
  outboxId: string | null;
}

export interface IntakeNotificationResult {
  notificationStatus: IntakeNotificationStatus;
  notifiedAt: string;
  buyerReceipt: IntakeChannelDispatchResult;
  teamAlert: IntakeChannelDispatchResult;
}

export interface PilotLeadNotificationPayload {
  leadId: string;
  email: string;
  intent: string;
  source: string;
  erfNumber: string | null;
  suburb: string | null;
  note: string | null;
}

export interface SupportTicketNotificationPayload {
  ticketId: string;
  referenceId: string;
  email: string;
  category: string;
  message: string;
  erfNumber: string | null;
  suburb: string | null;
  source: string;
  uid: string | null;
}

export interface IntakeNotificationServiceDeps {
  db?: {
    collection: (name: string) => {
      doc: (id: string) => {
        set: (
          data: Record<string, unknown>,
          options?: { merge?: boolean },
        ) => Promise<unknown>;
      };
    };
  } | null;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  logger?: Pick<Console, 'warn' | 'error'>;
  now?: () => Date;
}

const LEAD_INTENT_LABELS: Record<string, string> = {
  single_dossier: 'Single-parcel feasibility dossier',
  team_workspace: 'Dedicated tenant workspace',
  general: 'General enquiry',
};

const SUPPORT_CATEGORY_LABELS: Record<string, string> = {
  general_question: 'General question',
  parcel_data_issue: 'Parcel data issue',
  account_deletion: 'Account deletion',
  popia_paia_request: 'POPIA or PAIA request',
};

export function escapeIntakeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getLeadIntentLabel(intent: string): string {
  return Object.prototype.hasOwnProperty.call(LEAD_INTENT_LABELS, intent)
    ? LEAD_INTENT_LABELS[intent]
    : 'General enquiry';
}

function getSupportCategoryLabel(category: string): string {
  return Object.prototype.hasOwnProperty.call(SUPPORT_CATEGORY_LABELS, category)
    ? SUPPORT_CATEGORY_LABELS[category]
    : 'Support request';
}

export class IntakeNotificationService {
  private readonly db: IntakeNotificationServiceDeps['db'];
  private readonly env: Record<string, string | undefined>;
  private readonly fetchImpl: typeof fetch;
  private readonly logger: Pick<Console, 'warn' | 'error'>;
  private readonly now: () => Date;

  constructor(deps: IntakeNotificationServiceDeps = {}) {
    this.db = deps.db ?? null;
    this.env = deps.env ?? process.env;
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.logger = deps.logger ?? console;
    this.now = deps.now ?? (() => new Date());
  }

  public buildLeadBuyerMessage(
    payload: PilotLeadNotificationPayload,
  ): IntakeMailMessage {
    const intentLabel = getLeadIntentLabel(payload.intent);
    const parcelParts: string[] = [];
    if (payload.erfNumber) parcelParts.push(`Erf ${payload.erfNumber}`);
    if (payload.suburb) parcelParts.push(payload.suburb);
    const parcelLine = parcelParts.length > 0 ? parcelParts.join(', ') : null;

    const subject = `CapeWise — Request received (${payload.leadId})`;
    const textLines = [
      'Hello,',
      '',
      'Your CapeWise request has been recorded for our team.',
      `Reference ID: ${payload.leadId}`,
      `Request type: ${intentLabel}`,
    ];
    if (parcelLine) {
      textLines.push(`Parcel reference: ${parcelLine}`);
    }
    if (payload.note) {
      textLines.push(`Your note: ${payload.note}`);
    }
    textLines.push(
      '',
      'No payment has been taken and no dossier has been issued yet. Our team will follow up at this email address.',
    );

    const htmlParts = [
      '<p>Hello,</p>',
      '<p>Your CapeWise request has been recorded for our team.</p>',
      `<p><strong>Reference ID:</strong> <code>${escapeIntakeHtml(payload.leadId)}</code><br/>`,
      `<strong>Request type:</strong> ${escapeIntakeHtml(intentLabel)}`,
    ];
    if (parcelLine) {
      htmlParts.push(`<br/><strong>Parcel reference:</strong> ${escapeIntakeHtml(parcelLine)}`);
    }
    htmlParts.push('</p>');
    if (payload.note) {
      htmlParts.push(
        `<p><strong>Your note:</strong><br/>${escapeIntakeHtml(payload.note)}</p>`,
      );
    }
    htmlParts.push(
      '<p>No payment has been taken and no dossier has been issued yet. Our team will follow up at this email address.</p>',
    );

    return {
      subject,
      text: textLines.join('\n'),
      html: htmlParts.join(''),
    };
  }

  public buildLeadTeamAlertMessage(
    payload: PilotLeadNotificationPayload,
  ): IntakeMailMessage {
    const intentLabel = getLeadIntentLabel(payload.intent);
    const subject = `[CapeWise Intake] New pilot lead (${payload.intent}) — ${payload.leadId}`;
    const textLines = [
      'A new pilot interest lead was submitted.',
      '',
      `Lead ID: ${payload.leadId}`,
      `Intent: ${intentLabel} (${payload.intent})`,
      `Source: ${payload.source}`,
      `Email: ${payload.email}`,
      `Erf number: ${payload.erfNumber || 'Not provided'}`,
      `Suburb: ${payload.suburb || 'Not provided'}`,
      `Note: ${payload.note || 'Not provided'}`,
      '',
      'Review and update status in the Super Admin dashboard (/app/admin-dashboard).',
    ];

    const html = [
      '<p><strong>New pilot interest lead submitted</strong></p>',
      '<ul>',
      `<li><strong>Lead ID:</strong> <code>${escapeIntakeHtml(payload.leadId)}</code></li>`,
      `<li><strong>Intent:</strong> ${escapeIntakeHtml(intentLabel)} (${escapeIntakeHtml(payload.intent)})</li>`,
      `<li><strong>Source:</strong> ${escapeIntakeHtml(payload.source)}</li>`,
      `<li><strong>Email:</strong> ${escapeIntakeHtml(payload.email)}</li>`,
      `<li><strong>Erf number:</strong> ${escapeIntakeHtml(payload.erfNumber || 'Not provided')}</li>`,
      `<li><strong>Suburb:</strong> ${escapeIntakeHtml(payload.suburb || 'Not provided')}</li>`,
      '</ul>',
      payload.note
        ? `<p><strong>Note:</strong><br/>${escapeIntakeHtml(payload.note)}</p>`
        : '',
      '<p>Review and update status in the Super Admin dashboard (<code>/app/admin-dashboard</code>).</p>',
    ].join('');

    return {
      subject,
      text: textLines.join('\n'),
      html,
    };
  }

  public buildSupportBuyerMessage(
    payload: SupportTicketNotificationPayload,
  ): IntakeMailMessage {
    const categoryLabel = getSupportCategoryLabel(payload.category);
    const parcelParts: string[] = [];
    if (payload.erfNumber) parcelParts.push(`Erf ${payload.erfNumber}`);
    if (payload.suburb) parcelParts.push(payload.suburb);
    const parcelLine = parcelParts.length > 0 ? parcelParts.join(', ') : null;

    const subject = `CapeWise Support — Request logged (${payload.referenceId})`;
    const textLines = [
      'Hello,',
      '',
      'Your support request has been logged with CapeWise.',
      `Ticket reference ID: ${payload.referenceId}`,
      `Category: ${categoryLabel}`,
    ];
    if (parcelLine) {
      textLines.push(`Parcel reference: ${parcelLine}`);
    }
    textLines.push(
      '',
      'Keep this reference ID for your records. Our team will track your request and reply to this email address.',
    );

    const htmlParts = [
      '<p>Hello,</p>',
      '<p>Your support request has been logged with CapeWise.</p>',
      `<p><strong>Ticket reference ID:</strong> <code>${escapeIntakeHtml(payload.referenceId)}</code><br/>`,
      `<strong>Category:</strong> ${escapeIntakeHtml(categoryLabel)}`,
    ];
    if (parcelLine) {
      htmlParts.push(`<br/><strong>Parcel reference:</strong> ${escapeIntakeHtml(parcelLine)}`);
    }
    htmlParts.push('</p>');
    htmlParts.push(
      '<p>Keep this reference ID for your records. Our team will track your request and reply to this email address.</p>',
    );

    return {
      subject,
      text: textLines.join('\n'),
      html: htmlParts.join(''),
    };
  }

  public buildSupportTeamAlertMessage(
    payload: SupportTicketNotificationPayload,
  ): IntakeMailMessage {
    const categoryLabel = getSupportCategoryLabel(payload.category);
    const priorityPrefix = isPrioritySupportCategory(payload.category)
      ? '[PRIORITY] '
      : '';
    const subject = `[CapeWise Support] ${priorityPrefix}${categoryLabel} — ${payload.referenceId}`;
    const textLines = [
      'A new support ticket was submitted.',
      '',
      `Reference ID: ${payload.referenceId}`,
      `Category: ${categoryLabel} (${payload.category})`,
      `Source: ${payload.source}`,
      `Email: ${payload.email}`,
      `Signed-in UID: ${payload.uid || 'Guest'}`,
      `Erf number: ${payload.erfNumber || 'Not provided'}`,
      `Suburb: ${payload.suburb || 'Not provided'}`,
      '',
      'Message:',
      payload.message,
      '',
      'Triage and update status in the Super Admin dashboard (/app/admin-dashboard).',
    ];

    const html = [
      `<p><strong>${priorityPrefix ? 'Priority support ticket submitted' : 'New support ticket submitted'}</strong></p>`,
      '<ul>',
      `<li><strong>Reference ID:</strong> <code>${escapeIntakeHtml(payload.referenceId)}</code></li>`,
      `<li><strong>Category:</strong> ${escapeIntakeHtml(categoryLabel)} (${escapeIntakeHtml(payload.category)})</li>`,
      `<li><strong>Source:</strong> ${escapeIntakeHtml(payload.source)}</li>`,
      `<li><strong>Email:</strong> ${escapeIntakeHtml(payload.email)}</li>`,
      `<li><strong>Signed-in UID:</strong> ${escapeIntakeHtml(payload.uid || 'Guest')}</li>`,
      `<li><strong>Erf number:</strong> ${escapeIntakeHtml(payload.erfNumber || 'Not provided')}</li>`,
      `<li><strong>Suburb:</strong> ${escapeIntakeHtml(payload.suburb || 'Not provided')}</li>`,
      '</ul>',
      `<p><strong>Message:</strong><br/>${escapeIntakeHtml(payload.message)}</p>`,
      '<p>Triage and update status in the Super Admin dashboard (<code>/app/admin-dashboard</code>).</p>',
    ].join('');

    return {
      subject,
      text: textLines.join('\n'),
      html,
    };
  }

  private async dispatchMessage(params: {
    kind: string;
    recordId: string;
    outboxId: string;
    toEmail: string | null;
    fromEmail: string;
    webhookUrl: string | null;
    message: IntakeMailMessage;
    metadata: Record<string, unknown>;
  }): Promise<IntakeChannelDispatchResult> {
    const resendApiKey = this.env.RESEND_API_KEY;
    let channel: IntakeDeliveryChannel = 'none';
    let dispatched = false;

    if (resendApiKey && params.toEmail) {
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
          channel = 'resend';
          dispatched = true;
        } else {
          this.logger.error(
            `[INTAKE] Resend delivery failed kind=${params.kind} id=${params.recordId} status=${response.status}`,
          );
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.error(
          `[INTAKE] Resend delivery threw kind=${params.kind} id=${params.recordId}: ${msg}`,
        );
      }
    } else if (params.webhookUrl) {
      try {
        const response = await this.fetchImpl(params.webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: params.fromEmail,
            to: params.toEmail,
            subject: params.message.subject,
            text: params.message.text,
            html: params.message.html,
            kind: params.kind,
            recordId: params.recordId,
            metadata: params.metadata,
          }),
        });
        if (response.ok) {
          channel = 'webhook';
          dispatched = true;
        } else {
          this.logger.error(
            `[INTAKE] Webhook delivery failed kind=${params.kind} id=${params.recordId} status=${response.status}`,
          );
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.error(
          `[INTAKE] Webhook delivery threw kind=${params.kind} id=${params.recordId}: ${msg}`,
        );
      }
    }

    // Write auditable outbox record to Firestore /mail when db is available.
    let outboxWritten = false;
    if (this.db) {
      const effectiveChannel: IntakeDeliveryChannel = dispatched
        ? channel
        : 'firestore_mail_queue';
      try {
        await this.db
          .collection('mail')
          .doc(params.outboxId)
          .set(
            {
              to: params.toEmail ? [params.toEmail] : [],
              from: params.fromEmail,
              message: params.message,
              metadata: {
                ...params.metadata,
                kind: params.kind,
                recordId: params.recordId,
                channel: effectiveChannel,
                dispatched,
              },
              createdAt: this.now().toISOString(),
            },
            { merge: true },
          );
        outboxWritten = true;
        if (!dispatched) {
          channel = 'firestore_mail_queue';
        }
      } catch (outboxErr: unknown) {
        const msg = outboxErr instanceof Error ? outboxErr.message : String(outboxErr);
        this.logger.error(
          `[INTAKE] Firestore /mail outbox write failed kind=${params.kind} id=${params.recordId}: ${msg}`,
        );
      }
    }

    return {
      dispatched,
      channel,
      outboxId: outboxWritten ? params.outboxId : null,
    };
  }

  private resolveNotificationStatus(
    buyerReceipt: IntakeChannelDispatchResult,
  ): IntakeNotificationStatus {
    if (buyerReceipt.dispatched) {
      return 'sent';
    }
    if (buyerReceipt.channel === 'firestore_mail_queue') {
      return 'queued';
    }
    return 'degraded';
  }

  public async notifyPilotLead(
    payload: PilotLeadNotificationPayload,
  ): Promise<IntakeNotificationResult> {
    const fromEmail =
      this.env.INTAKE_EMAIL_FROM ||
      this.env.INVITE_EMAIL_FROM ||
      'no-reply@capewise.co.za';
    const buyerWebhookUrl =
      this.env.INTAKE_EMAIL_WEBHOOK_URL ||
      this.env.INVITE_EMAIL_WEBHOOK_URL ||
      null;
    const teamAlertEmail =
      this.env.INTAKE_ALERT_EMAIL ||
      this.env.SUPPORT_ALERT_EMAIL ||
      this.env.OPERATIONS_ALERT_EMAIL ||
      null;
    const teamWebhookUrl =
      this.env.INTAKE_ALERT_WEBHOOK_URL ||
      this.env.INTAKE_EMAIL_WEBHOOK_URL ||
      this.env.INVITE_EMAIL_WEBHOOK_URL ||
      null;

    const buyerMessage = this.buildLeadBuyerMessage(payload);
    const teamMessage = this.buildLeadTeamAlertMessage(payload);

    const [buyerReceipt, teamAlert] = await Promise.all([
      this.dispatchMessage({
        kind: 'pilot_lead_buyer_receipt',
        recordId: payload.leadId,
        outboxId: `intake_lead_buyer_${payload.leadId}`,
        toEmail: payload.email,
        fromEmail,
        webhookUrl: buyerWebhookUrl,
        message: buyerMessage,
        metadata: {
          type: 'pilot_lead_buyer_receipt',
          leadId: payload.leadId,
          intent: payload.intent,
          source: payload.source,
        },
      }),
      this.dispatchMessage({
        kind: 'pilot_lead_team_alert',
        recordId: payload.leadId,
        outboxId: `intake_lead_team_${payload.leadId}`,
        toEmail: teamAlertEmail,
        fromEmail,
        webhookUrl: teamWebhookUrl,
        message: teamMessage,
        metadata: {
          type: 'pilot_lead_team_alert',
          leadId: payload.leadId,
          intent: payload.intent,
          source: payload.source,
        },
      }),
    ]);

    return {
      notificationStatus: this.resolveNotificationStatus(buyerReceipt),
      notifiedAt: this.now().toISOString(),
      buyerReceipt,
      teamAlert,
    };
  }

  public async notifySupportTicket(
    payload: SupportTicketNotificationPayload,
  ): Promise<IntakeNotificationResult> {
    const fromEmail =
      this.env.INTAKE_EMAIL_FROM ||
      this.env.INVITE_EMAIL_FROM ||
      'no-reply@capewise.co.za';
    const buyerWebhookUrl =
      this.env.INTAKE_EMAIL_WEBHOOK_URL ||
      this.env.INVITE_EMAIL_WEBHOOK_URL ||
      null;
    const teamAlertEmail =
      this.env.INTAKE_ALERT_EMAIL ||
      this.env.SUPPORT_ALERT_EMAIL ||
      this.env.OPERATIONS_ALERT_EMAIL ||
      null;
    const teamWebhookUrl =
      this.env.INTAKE_ALERT_WEBHOOK_URL ||
      this.env.INTAKE_EMAIL_WEBHOOK_URL ||
      this.env.INVITE_EMAIL_WEBHOOK_URL ||
      null;

    const buyerMessage = this.buildSupportBuyerMessage(payload);
    const teamMessage = this.buildSupportTeamAlertMessage(payload);

    const [buyerReceipt, teamAlert] = await Promise.all([
      this.dispatchMessage({
        kind: 'support_ticket_buyer_receipt',
        recordId: payload.ticketId,
        outboxId: `intake_support_buyer_${payload.ticketId}`,
        toEmail: payload.email,
        fromEmail,
        webhookUrl: buyerWebhookUrl,
        message: buyerMessage,
        metadata: {
          type: 'support_ticket_buyer_receipt',
          ticketId: payload.ticketId,
          referenceId: payload.referenceId,
          category: payload.category,
          source: payload.source,
        },
      }),
      this.dispatchMessage({
        kind: 'support_ticket_team_alert',
        recordId: payload.ticketId,
        outboxId: `intake_support_team_${payload.ticketId}`,
        toEmail: teamAlertEmail,
        fromEmail,
        webhookUrl: teamWebhookUrl,
        message: teamMessage,
        metadata: {
          type: 'support_ticket_team_alert',
          ticketId: payload.ticketId,
          referenceId: payload.referenceId,
          category: payload.category,
          source: payload.source,
          priority: isPrioritySupportCategory(payload.category),
        },
      }),
    ]);

    return {
      notificationStatus: this.resolveNotificationStatus(buyerReceipt),
      notifiedAt: this.now().toISOString(),
      buyerReceipt,
      teamAlert,
    };
  }
}
