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
 *   - Global fetch (Node 22+)
 *
 * DATA FLOW:
 *   Input: Invited email, tenant name, inviter email, role, single-use claim URL
 *   Output: Dispatch status and delivery channel metadata
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Escaped all interpolated HTML fields in buildEmailMessage and
 *     stripped CR/LF characters from email subjects.
 *   - 2026-12-29: Added HTTPS and OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS validation
 *     for INVITE_EMAIL_WEBHOOK_URL before outbound dispatch.
 *   - 2026-12-21: Created to replace silent placeholder user document creation.
 * ============================================================
 */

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
}

interface WebhookValidationResult {
  valid: boolean;
  reason?: string;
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
}
