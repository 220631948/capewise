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
 *   - Build clean, HTML-escaped onboarding email subject, text, and HTML payload with claim link
 *   - Strip CR/LF control characters from email subjects to prevent header injection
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
 *   - src/services/email/outboundEmailTransport.ts
 *
 * DATA FLOW:
 *   Input: Invited email, tenant name, inviter email, role, single-use claim URL
 *   Output: Dispatch status and delivery channel metadata
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added sendPasswordResetEmail() for out-of-band password reset
 *     and admin invite setup link delivery with raw link omitted from Firestore
 *     /mail outbox metadata.
 *   - 2026-12-30: Escaped all interpolated HTML fields in buildEmailMessage and
 *     stripped CR/LF characters from email subjects.
 *   - 2026-12-30: Delegated webhook URL validation and Resend/webhook HTTP POST
 *     dispatch to shared src/services/email/outboundEmailTransport.ts.
 *   - 2026-12-29: Added HTTPS and OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS validation
 *     for INVITE_EMAIL_WEBHOOK_URL before outbound dispatch.
 *   - 2026-12-21: Created to replace silent placeholder user document creation.
 * ============================================================
 */

import { randomUUID } from 'node:crypto';
import { dispatchOutboundEmail } from '../email/outboundEmailTransport.ts';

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

export interface PasswordResetEmailPayload {
  toEmail: string;
  resetLink: string;
  targetUid: string;
  tenantId?: string | null;
  requestedByEmail?: string | null;
  kind?: 'password_reset' | 'admin_invite';
  role?: string;
  displayName?: string;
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
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, '');
}

export class InviteEmailService {
  private readonly db: InviteEmailServiceDeps['db'];
  private readonly env: Record<string, string | undefined>;
  private readonly fetchImpl: typeof fetch;

  constructor(deps: InviteEmailServiceDeps = {}) {
    this.db = deps.db ?? null;
    this.env = deps.env ?? process.env;
    this.fetchImpl = deps.fetchImpl ?? fetch;
  }

  public buildEmailMessage(payload: InviteEmailPayload): {
    subject: string;
    text: string;
    html: string;
  } {
    const safeTenant = payload.tenantName || payload.tenantId;
    const inviterText = payload.invitedByEmail ? ` by ${payload.invitedByEmail}` : '';
    const subject = sanitizeHeaderValue(`You're invited to join ${safeTenant} on CapeWise`);
    const text = [
      `Hello,`,
      ``,
      `You have been invited${inviterText} to join the "${safeTenant}" workspace on CapeWise as a ${payload.role}.`,
      ``,
      `Accept your single-use invitation link below:`,
      payload.claimUrl,
      ``,
      `Invite code: ${payload.inviteCode}`,
      `This link expires on ${payload.expiresAt}.`,
    ].join('\n');

    const escapedTenant = escapeHtml(safeTenant);
    const escapedInviter = payload.invitedByEmail
      ? ` by ${escapeHtml(payload.invitedByEmail)}`
      : '';
    const escapedRole = escapeHtml(payload.role);
    const escapedClaimUrl = escapeHtml(payload.claimUrl);
    const escapedInviteCode = escapeHtml(payload.inviteCode);
    const escapedExpiresAt = escapeHtml(payload.expiresAt);

    const html = [
      `<p>Hello,</p>`,
      `<p>You have been invited${escapedInviter} to join the <strong>${escapedTenant}</strong> workspace on CapeWise as a <strong>${escapedRole}</strong>.</p>`,
      `<p><a href="${escapedClaimUrl}">Accept your single-use invitation</a></p>`,
      `<p>Invite code: <code>${escapedInviteCode}</code><br/>Expires: ${escapedExpiresAt}</p>`,
    ].join('');

    return { subject, text, html };
  }

  public async sendInviteEmail(payload: InviteEmailPayload): Promise<InviteEmailDispatchResult> {
    const message = this.buildEmailMessage(payload);
    const fromEmail = this.env.INVITE_EMAIL_FROM || 'no-reply@capewise.co.za';
    const outboxId = `invite_${payload.inviteCode}`;
    let channel: InviteEmailDispatchResult['channel'] = 'firestore_mail_queue';

    const transportResult = await dispatchOutboundEmail({
      fromEmail,
      toEmail: payload.toEmail,
      message,
      env: this.env,
      resendApiKey: this.env.RESEND_API_KEY,
      webhookUrl: this.env.INVITE_EMAIL_WEBHOOK_URL,
      webhookBody: {
        inviteCode: payload.inviteCode,
        claimUrl: payload.claimUrl,
        tenantId: payload.tenantId,
      },
      fetchImpl: this.fetchImpl,
    });

    if (transportResult.status === 'sent') {
      channel = transportResult.channel;
    } else if (transportResult.status === 'invalid_webhook_url') {
      throw new Error(`Invalid INVITE_EMAIL_WEBHOOK_URL configuration: ${transportResult.reason}`);
    } else if (transportResult.status === 'http_error') {
      const errText = transportResult.bodyText ?? '';
      if (transportResult.channel === 'resend') {
        throw new Error(`Resend invite email failed (${transportResult.httpStatus}): ${errText}`);
      }
      throw new Error(`Invite email webhook failed (${transportResult.httpStatus}): ${errText}`);
    } else if (transportResult.status === 'network_error') {
      throw transportResult.error instanceof Error
        ? transportResult.error
        : new Error(transportResult.message);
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

  public buildPasswordResetEmailMessage(payload: PasswordResetEmailPayload): {
    subject: string;
    text: string;
    html: string;
  } {
    const isAdminInvite = payload.kind === 'admin_invite';
    const greetingName = payload.displayName?.trim()
      ? ` ${payload.displayName.trim()}`
      : '';
    const safeGreetingName = escapeHtml(greetingName);
    const safeHref = escapeHtml(payload.resetLink);

    if (isAdminInvite) {
      const roleNote = payload.role ? ` as ${payload.role}` : '';
      const safeRoleNote = payload.role ? ` as <strong>${escapeHtml(payload.role)}</strong>` : '';
      const subject = 'Set up your CapeWise account password';
      const text = [
        `Hello${greetingName},`,
        ``,
        `An administrator has created a CapeWise account for you${roleNote}.`,
        ``,
        `Use the link below to set your password and activate your account:`,
        payload.resetLink,
        ``,
        `If you were not expecting this invitation, please contact your workspace administrator.`,
      ].join('\n');

      const html = [
        `<p>Hello${safeGreetingName},</p>`,
        `<p>An administrator has created a CapeWise account for you${safeRoleNote}.</p>`,
        `<p><a href="${safeHref}">Set your CapeWise password</a></p>`,
        `<p>If you were not expecting this invitation, please contact your workspace administrator.</p>`,
      ].join('');

      return { subject, text, html };
    }

    const subject = 'Your CapeWise password has been reset by an administrator';
    const text = [
      `Hello${greetingName},`,
      ``,
      `A workspace administrator initiated a password reset for your CapeWise account and revoked existing active sessions.`,
      ``,
      `Use the link below to choose a new password:`,
      payload.resetLink,
      ``,
      `If you did not expect this password reset, please contact your workspace administrator or security team immediately.`,
    ].join('\n');

    const html = [
      `<p>Hello${safeGreetingName},</p>`,
      `<p>A workspace administrator initiated a password reset for your CapeWise account and revoked existing active sessions.</p>`,
      `<p><a href="${safeHref}">Reset your CapeWise password</a></p>`,
      `<p>If you did not expect this password reset, please contact your workspace administrator or security team immediately.</p>`,
    ].join('');

    return { subject, text, html };
  }

  public async sendPasswordResetEmail(
    payload: PasswordResetEmailPayload
  ): Promise<InviteEmailDispatchResult> {
    const message = this.buildPasswordResetEmailMessage(payload);
    const fromEmail = this.env.INVITE_EMAIL_FROM || 'no-reply@capewise.co.za';
    const isAdminInvite = payload.kind === 'admin_invite';
    const outboxId = `${isAdminInvite ? 'admin_invite' : 'password_reset'}_${randomUUID()}`;
    let channel: InviteEmailDispatchResult['channel'] = 'firestore_mail_queue';

    const transportResult = await dispatchOutboundEmail({
      fromEmail,
      toEmail: payload.toEmail,
      message,
      env: this.env,
      resendApiKey: this.env.RESEND_API_KEY,
      webhookUrl: this.env.INVITE_EMAIL_WEBHOOK_URL,
      webhookBody: {
        type: isAdminInvite ? 'admin_invite_setup' : 'password_reset',
        targetUid: payload.targetUid,
        tenantId: payload.tenantId ?? null,
      },
      fetchImpl: this.fetchImpl,
    });

    if (transportResult.status === 'sent') {
      channel = transportResult.channel;
    } else if (transportResult.status === 'invalid_webhook_url') {
      throw new Error(`Invalid INVITE_EMAIL_WEBHOOK_URL configuration: ${transportResult.reason}`);
    } else if (transportResult.status === 'http_error') {
      if (transportResult.channel === 'resend') {
        throw new Error(`Resend password reset email failed (HTTP ${transportResult.httpStatus})`);
      }
      throw new Error(`Password reset email webhook failed (HTTP ${transportResult.httpStatus})`);
    } else if (transportResult.status === 'network_error') {
      if (transportResult.channel === 'resend') {
        throw new Error('Resend password reset email network failure');
      }
      throw new Error('Password reset email webhook network failure');
    } else if (!this.db) {
      throw new Error('No out-of-band email delivery channel is configured');
    }

    // Write an outbox record to Firestore /mail when db is available.
    // Omit raw reset/invite links from metadata; only include the rendered
    // message body when queued for Firebase Trigger Email delivery.
    if (this.db) {
      const outboxDoc: Record<string, unknown> = {
        to: [payload.toEmail],
        from: fromEmail,
        metadata: {
          type: isAdminInvite ? 'admin_invite_setup' : 'password_reset',
          targetUid: payload.targetUid,
          tenantId: payload.tenantId ?? null,
          ...(payload.role ? { role: payload.role } : {}),
          channel,
        },
        createdAt: new Date().toISOString(),
      };
      if (channel === 'firestore_mail_queue') {
        outboxDoc.message = message;
      }
      await this.db.collection('mail').doc(outboxId).set(outboxDoc, { merge: true });
    }

    return {
      dispatched: true,
      channel,
      outboxId,
    };
  }
}
