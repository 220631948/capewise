/**
 * ============================================================
 * FILE: src/services/tenancy/InviteEmailService.ts
 * PURPOSE:
 *   Automated onboarding email dispatcher for tenant member invitations.
 *   Sends single-use claim links to invited emails via configured outbound
 *   email webhook/Resend API and persists an auditable outbox record in
 *   Firestore (/mail/{inviteCode}) compatible with Firebase Trigger Email.
 *
 * RESPONSIBILITIES:
 *   - Build clean onboarding email subject, text, and HTML payload with claim link
 *   - Validate configured INVITE_EMAIL_WEBHOOK_URL against HTTPS and host allowlist
 *   - Dispatch via INVITE_EMAIL_WEBHOOK_URL or RESEND_API_KEY when configured
 *   - Persist outbound email document in Firestore /mail collection for auditability
 *
 * ARCHITECTURE ROLE:
 *   Server-side notification service invoked by POST /api/tenants/invites.
 *
 * KEY ELEMENTS:
 *   - InviteEmailPayload, InviteEmailDispatchResult, InviteEmailService
 *
 * DEPENDENCIES:
 *   - Global fetch (Node 22+)
 *
 * DATA FLOW:
 *   Input: Invited email, tenant name, inviter email, role, single-use claim URL
 *   Output: Dispatch status and delivery channel metadata
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Added outbound email webhook validation (HTTPS, host allowlist,
 *     private-network blocking, operator toggle) with sanitized warning logs.
 *   - 2026-12-21: Created to replace silent placeholder user document creation.
 * ============================================================
 */

import {
  isValidWebhookResult,
  validateOutboundEmailWebhook,
} from '../../server/emailWebhookValidator.ts';

export interface InviteEmailPayload {
  inviteCode: string;
  toEmail: string;
  tenantId: string;
  tenantName: string;
  role: string;
  claimUrl: string;
  invitedByEmail?: string | null;
  expiresAt: string;
}

export interface InviteEmailDispatchResult {
  dispatched: boolean;
  channel: 'resend' | 'webhook' | 'firestore_mail_queue';
  outboxId: string;
}

export interface InviteEmailServiceDeps {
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

export class InviteEmailService {
  private readonly db: InviteEmailServiceDeps['db'];
  private readonly env: Record<string, string | undefined>;
  private readonly fetchImpl: typeof fetch;
  private readonly logger: Pick<Console, 'warn' | 'error'>;

  constructor(deps: InviteEmailServiceDeps = {}) {
    this.db = deps.db ?? null;
    this.env = deps.env ?? process.env;
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.logger = deps.logger ?? console;
  }

  public buildEmailMessage(payload: InviteEmailPayload): {
    subject: string;
    text: string;
    html: string;
  } {
    const safeTenant = payload.tenantName || payload.tenantId;
    const inviter = payload.invitedByEmail ? ` by ${payload.invitedByEmail}` : '';
    const subject = `You're invited to join ${safeTenant} on CapeWise`;
    const text = [
      `Hello,`,
      ``,
      `You have been invited${inviter} to join the "${safeTenant}" workspace on CapeWise as a ${payload.role}.`,
      ``,
      `Accept your single-use invitation link below:`,
      payload.claimUrl,
      ``,
      `Invite code: ${payload.inviteCode}`,
      `This link expires on ${payload.expiresAt}.`,
    ].join('\n');

    const html = [
      `<p>Hello,</p>`,
      `<p>You have been invited${inviter} to join the <strong>${safeTenant}</strong> workspace on CapeWise as a <strong>${payload.role}</strong>.</p>`,
      `<p><a href="${payload.claimUrl}">Accept your single-use invitation</a></p>`,
      `<p>Invite code: <code>${payload.inviteCode}</code><br/>Expires: ${payload.expiresAt}</p>`,
    ].join('');

    return { subject, text, html };
  }

  public async sendInviteEmail(payload: InviteEmailPayload): Promise<InviteEmailDispatchResult> {
    const message = this.buildEmailMessage(payload);
    const fromEmail = this.env.INVITE_EMAIL_FROM || 'no-reply@capewise.co.za';
    const outboxId = `invite_${payload.inviteCode}`;
    let channel: InviteEmailDispatchResult['channel'] = 'firestore_mail_queue';

    const resendApiKey = this.env.RESEND_API_KEY;
    const webhookUrl = this.env.INVITE_EMAIL_WEBHOOK_URL?.trim();

    if (resendApiKey) {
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
      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        throw new Error(`Resend invite email failed (${response.status}): ${errText}`);
      }
      channel = 'resend';
    } else if (webhookUrl) {
      const validation = validateOutboundEmailWebhook(webhookUrl, this.env);
      if (!isValidWebhookResult(validation)) {
        this.logger.warn(
          `[Invite Email] Blocked outbound webhook dispatch (reason=${validation.reason}, target=${validation.sanitizedTarget}): ${validation.message}`
        );
      } else {
        const response = await this.fetchImpl(validation.url.toString(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: fromEmail,
            to: payload.toEmail,
            subject: message.subject,
            text: message.text,
            html: message.html,
            inviteCode: payload.inviteCode,
            claimUrl: payload.claimUrl,
            tenantId: payload.tenantId,
          }),
        });
        if (!response.ok) {
          const errText = await response.text().catch(() => '');
          throw new Error(`Invite email webhook failed (${response.status}): ${errText}`);
        }
        channel = 'webhook';
      }
    }

    // Always write an auditable outbox record to Firestore /mail when db is available
    // (also triggers Firebase Trigger Email extension if installed in the project).
    if (this.db) {
      await this.db.collection('mail').doc(outboxId).set(
        {
          to: [payload.toEmail],
          from: fromEmail,
          message,
          metadata: {
            type: 'tenant_invite',
            inviteCode: payload.inviteCode,
            tenantId: payload.tenantId,
            role: payload.role,
            claimUrl: payload.claimUrl,
            channel,
          },
          createdAt: new Date().toISOString(),
        },
        { merge: true }
      );
    }

    return {
      dispatched: true,
      channel,
      outboxId,
    };
  }
}
