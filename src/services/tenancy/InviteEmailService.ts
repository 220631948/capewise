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
 *   - 2026-12-30: Added sendPasswordResetEmail() for out-of-band password reset
 *     and admin invite setup link delivery with raw link omitted from Firestore
 *     /mail outbox metadata.
 *   - 2026-12-29: Added HTTPS and OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS validation
 *     for INVITE_EMAIL_WEBHOOK_URL before outbound dispatch.
 *   - 2026-12-21: Created to replace silent placeholder user document creation.
 * ============================================================
 */

import { randomUUID } from 'node:crypto';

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

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

interface WebhookValidationResult {
  valid: boolean;
  reason?: string;
}

function validateOutboundEmailWebhookUrl(
  rawUrl: string,
  env: Record<string, string | undefined>
): WebhookValidationResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: 'malformed URL' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'embedded credentials are not permitted' };
  }

  const hostname = parsed.hostname.toLowerCase();
  const allowLoopbackTest =
    env.ALLOW_LOOPBACK_EMAIL_WEBHOOK_IN_TESTS === 'true' && hostname === '127.0.0.1';

  if (parsed.protocol !== 'https:' && !(allowLoopbackTest && parsed.protocol === 'http:')) {
    return { valid: false, reason: 'webhook URL must use https:' };
  }

  const allowedHosts = new Set(
    (env.OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS ?? '')
      .split(',')
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean)
  );

  if (allowedHosts.size === 0) {
    return {
      valid: false,
      reason: 'OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS must be configured',
    };
  }

  if (!allowedHosts.has(hostname)) {
    return {
      valid: false,
      reason: `host "${hostname}" is not in OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS`,
    };
  }

  return { valid: true };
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
      const validation = validateOutboundEmailWebhookUrl(webhookUrl, this.env);
      if (!validation.valid) {
        throw new Error(`Invalid INVITE_EMAIL_WEBHOOK_URL configuration: ${validation.reason}`);
      }
      const response = await this.fetchImpl(webhookUrl, {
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
        throw new Error(`Resend password reset email failed (HTTP ${response.status})`);
      }
      channel = 'resend';
    } else if (webhookUrl) {
      const validation = validateOutboundEmailWebhookUrl(webhookUrl, this.env);
      if (!validation.valid) {
        throw new Error(`Invalid INVITE_EMAIL_WEBHOOK_URL configuration: ${validation.reason}`);
      }
      const response = await this.fetchImpl(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: fromEmail,
          to: payload.toEmail,
          subject: message.subject,
          text: message.text,
          html: message.html,
          type: isAdminInvite ? 'admin_invite_setup' : 'password_reset',
          targetUid: payload.targetUid,
          tenantId: payload.tenantId ?? null,
        }),
      });
      if (!response.ok) {
        throw new Error(`Password reset email webhook failed (HTTP ${response.status})`);
      }
      channel = 'webhook';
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
