/**
 * ============================================================
 * FILE: src/services/commercial/CommercialRecoveryEmailService.ts
 * PURPOSE:
 *   Out-of-band email delivery and per-email rate limiting for commercial
 *   dossier fulfillment receipts and recovery links. Ensures entitlement links
 *   are sent only to the verified buyer email address (via Resend or configured
 *   email webhook) and fall back to a Firestore support recovery queue when
 *   outbound email is unconfigured or delivery fails.
 *
 * RESPONSIBILITIES:
 *   - Build clean, HTML-escaped recovery and fulfillment receipt email payloads
 *   - Dispatch via RESEND_API_KEY or RECOVERY_EMAIL_WEBHOOK_URL / INVITE_EMAIL_WEBHOOK_URL
 *   - Fall back to Firestore commercial_recovery_requests queue on failure or unconfigured mail
 *   - Enforce bounded per-email sliding-window rate limiting to prevent email flooding
 *
 * ARCHITECTURE ROLE:
 *   Server-side delivery service invoked by POST /api/commercial/webhook/payment
 *   and POST /api/commercial/recovery/request in server.ts.
 *
 * KEY ELEMENTS:
 *   - UNIFORM_RECOVERY_RESPONSE_MESSAGE
 *   - CommercialRecoveryEmailService
 *   - RecoveryEmailRateLimiter
 *
 * DEPENDENCIES:
 *   - node:crypto, global fetch (Node 22+)
 *
 * DATA FLOW:
 *   Input: Verified buyer email, sealId, shortCode, server-constructed downloadUrl
 *   Output: Out-of-band email dispatch or support recovery queue record (never returned to HTTP caller)
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created to deliver commercial recovery links strictly out of band.
 *   - 2026-12-26: Added fulfillment receipt email delivery sharing Resend/webhook/queue transport.
 * ============================================================
 */

import crypto from 'node:crypto';

export const UNIFORM_RECOVERY_RESPONSE_MESSAGE =
  'If a completed purchase matches that email address and seal code, we will send a fresh download link to that email address.';

export interface RecoveryEmailPayload {
  toEmail: string;
  sealId: string;
  shortCode: string;
  downloadUrl: string;
  expiresInMinutes: number;
}

export interface FulfillmentReceiptEmailPayload {
  toEmail: string;
  sealId: string;
  shortCode: string;
  downloadUrl: string;
  expiresInHours?: number;
  erfNumber?: string;
  suburb?: string;
  recoveryUrl?: string;
}

export type CommercialEmailKind = 'recovery_link' | 'fulfillment_receipt';

export interface RecoveryEmailDispatchResult {
  dispatched: boolean;
  channel: 'resend' | 'webhook' | 'support_queue';
  fallbackQueued: boolean;
}

export interface CommercialRecoveryEmailServiceDeps {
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

export class CommercialRecoveryEmailService {
  private readonly db: CommercialRecoveryEmailServiceDeps['db'];
  private readonly env: Record<string, string | undefined>;
  private readonly fetchImpl: typeof fetch;
  private readonly logger: Pick<Console, 'warn' | 'error'>;

  constructor(deps: CommercialRecoveryEmailServiceDeps = {}) {
    this.db = deps.db ?? null;
    this.env = deps.env ?? process.env;
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.logger = deps.logger ?? console;
  }

  public buildEmailMessage(payload: RecoveryEmailPayload): {
    subject: string;
    text: string;
    html: string;
  } {
    const safeCode = payload.shortCode || payload.sealId;
    const subject = `Your CapeWise dossier download link (${safeCode})`;
    const text = [
      'Hello,',
      '',
      `A fresh download link was requested for your CapeWise sealed dossier (${safeCode}).`,
      '',
      'Download your sealed PDF using the link below:',
      payload.downloadUrl,
      '',
      `This link expires in ${payload.expiresInMinutes} minutes. If you did not request this link, you can safely ignore this email.`,
    ].join('\n');

    const escapedCode = escapeHtml(safeCode);
    const escapedUrl = escapeHtml(payload.downloadUrl);
    const html = [
      '<p>Hello,</p>',
      `<p>A fresh download link was requested for your CapeWise sealed dossier (<strong>${escapedCode}</strong>).</p>`,
      `<p><a href="${escapedUrl}">Download your sealed PDF</a></p>`,
      `<p>This link expires in ${payload.expiresInMinutes} minutes. If you did not request this link, you can safely ignore this email.</p>`,
    ].join('');

    return { subject, text, html };
  }

  public buildFulfillmentEmailMessage(payload: FulfillmentReceiptEmailPayload): {
    subject: string;
    text: string;
    html: string;
  } {
    const safeCode = payload.shortCode || payload.sealId;
    const expiresInHours = payload.expiresInHours ?? 24;
    const recoveryUrl = payload.recoveryUrl || 'https://capewise.co.za/support/report-recovery';
    const parcelSummary = payload.erfNumber
      ? payload.suburb
        ? `Erf ${payload.erfNumber}, ${payload.suburb}`
        : `Erf ${payload.erfNumber}`
      : '';
    const subject = `Your CapeWise dossier receipt & download link (${safeCode})`;

    const introLine = parcelSummary
      ? `Thank you for your CapeWise purchase. Your sealed dossier for ${parcelSummary} is ready.`
      : 'Thank you for your CapeWise purchase. Your sealed dossier is ready.';

    const text = [
      'Hello,',
      '',
      introLine,
      '',
      `Seal code: ${safeCode}`,
      `Seal ID: ${payload.sealId}`,
      '',
      `Download your sealed PDF (valid for ${expiresInHours} hours):`,
      payload.downloadUrl,
      '',
      `Keep your seal code (${safeCode}) for your records. If your ${expiresInHours}-hour download window expires, you can request a fresh download link at any time:`,
      recoveryUrl,
    ].join('\n');

    const escapedIntro = escapeHtml(introLine);
    const escapedCode = escapeHtml(safeCode);
    const escapedSealId = escapeHtml(payload.sealId);
    const escapedUrl = escapeHtml(payload.downloadUrl);
    const escapedRecoveryUrl = escapeHtml(recoveryUrl);
    const html = [
      '<p>Hello,</p>',
      `<p>${escapedIntro}</p>`,
      `<p><strong>Seal code:</strong> ${escapedCode}<br /><strong>Seal ID:</strong> <code>${escapedSealId}</code></p>`,
      `<p><a href="${escapedUrl}">Download your sealed PDF</a> (valid for ${expiresInHours} hours)</p>`,
      `<p>Keep your seal code (<strong>${escapedCode}</strong>) for your records. If your ${expiresInHours}-hour download window expires, you can <a href="${escapedRecoveryUrl}">request a fresh download link</a> at any time.</p>`,
    ].join('');

    return { subject, text, html };
  }

  private async enqueueSupportRecovery(
    params: {
      toEmail: string;
      sealId: string;
      shortCode: string;
      kind: CommercialEmailKind;
      logPrefix: string;
    },
    reason: 'outbound_mail_unconfigured' | 'email_delivery_failed'
  ): Promise<boolean> {
    if (!this.db) {
      return false;
    }

    const requestId = `rec_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    try {
      await this.db.collection('commercial_recovery_requests').doc(requestId).set(
        {
          requestId,
          sealId: params.sealId,
          shortCode: params.shortCode,
          buyerEmail: params.toEmail,
          kind: params.kind,
          status: 'queued_for_support',
          reason,
          createdAt: new Date().toISOString(),
        },
        { merge: true }
      );
      return true;
    } catch (queueErr: unknown) {
      const msg = queueErr instanceof Error ? queueErr.message : String(queueErr);
      this.logger.error(
        `${params.logPrefix} Failed to enqueue support recovery record for seal=${params.sealId}: ${msg}`
      );
      return false;
    }
  }

  private async dispatchEmail(params: {
    kind: CommercialEmailKind;
    logPrefix: string;
    toEmail: string;
    sealId: string;
    shortCode: string;
    downloadUrl: string;
    expiresInMinutes: number;
    message: {
      subject: string;
      text: string;
      html: string;
    };
  }): Promise<RecoveryEmailDispatchResult> {
    const fromEmail =
      this.env.RECOVERY_EMAIL_FROM ||
      this.env.INVITE_EMAIL_FROM ||
      'no-reply@capewise.co.za';
    const resendApiKey = this.env.RESEND_API_KEY;
    const webhookUrl =
      this.env.RECOVERY_EMAIL_WEBHOOK_URL || this.env.INVITE_EMAIL_WEBHOOK_URL;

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
            to: [params.toEmail],
            subject: params.message.subject,
            text: params.message.text,
            html: params.message.html,
          }),
        });
        if (response.ok) {
          return { dispatched: true, channel: 'resend', fallbackQueued: false };
        }
        this.logger.error(
          `${params.logPrefix} Resend delivery failed for seal=${params.sealId} status=${response.status}`
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.error(
          `${params.logPrefix} Resend delivery threw for seal=${params.sealId}: ${msg}`
        );
      }

      const fallbackQueued = await this.enqueueSupportRecovery(params, 'email_delivery_failed');
      return { dispatched: false, channel: 'support_queue', fallbackQueued };
    }

    if (webhookUrl) {
      try {
        const response = await this.fetchImpl(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: fromEmail,
            to: params.toEmail,
            subject: params.message.subject,
            text: params.message.text,
            html: params.message.html,
            sealId: params.sealId,
            shortCode: params.shortCode,
            downloadUrl: params.downloadUrl,
            expiresInMinutes: params.expiresInMinutes,
            kind: params.kind,
          }),
        });
        if (response.ok) {
          return { dispatched: true, channel: 'webhook', fallbackQueued: false };
        }
        this.logger.error(
          `${params.logPrefix} Webhook delivery failed for seal=${params.sealId} status=${response.status}`
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.error(
          `${params.logPrefix} Webhook delivery threw for seal=${params.sealId}: ${msg}`
        );
      }

      const fallbackQueued = await this.enqueueSupportRecovery(params, 'email_delivery_failed');
      return { dispatched: false, channel: 'support_queue', fallbackQueued };
    }

    this.logger.warn(
      `${params.logPrefix} Outbound email not configured; queueing support recovery for seal=${params.sealId}`
    );
    const fallbackQueued = await this.enqueueSupportRecovery(params, 'outbound_mail_unconfigured');
    return { dispatched: false, channel: 'support_queue', fallbackQueued };
  }

  public async deliverRecoveryLink(
    payload: RecoveryEmailPayload
  ): Promise<RecoveryEmailDispatchResult> {
    const message = this.buildEmailMessage(payload);
    return this.dispatchEmail({
      kind: 'recovery_link',
      logPrefix: '[Commercial Recovery]',
      toEmail: payload.toEmail,
      sealId: payload.sealId,
      shortCode: payload.shortCode,
      downloadUrl: payload.downloadUrl,
      expiresInMinutes: payload.expiresInMinutes,
      message,
    });
  }

  public async deliverFulfillmentReceipt(
    payload: FulfillmentReceiptEmailPayload
  ): Promise<RecoveryEmailDispatchResult> {
    const expiresInHours = payload.expiresInHours ?? 24;
    const message = this.buildFulfillmentEmailMessage({ ...payload, expiresInHours });
    return this.dispatchEmail({
      kind: 'fulfillment_receipt',
      logPrefix: '[Commercial Fulfillment]',
      toEmail: payload.toEmail,
      sealId: payload.sealId,
      shortCode: payload.shortCode,
      downloadUrl: payload.downloadUrl,
      expiresInMinutes: expiresInHours * 60,
      message,
    });
  }
}

export class RecoveryEmailRateLimiter {
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly maxTrackedKeys: number;
  private readonly hits = new Map<string, number[]>();

  constructor(options: {
    windowMs?: number;
    maxRequests?: number;
    maxTrackedKeys?: number;
  } = {}) {
    this.windowMs = options.windowMs ?? 15 * 60 * 1000;
    this.maxRequests = options.maxRequests ?? 3;
    this.maxTrackedKeys = options.maxTrackedKeys ?? 10_000;
  }

  public consume(rawEmail: string, now = Date.now()): boolean {
    const key = rawEmail.trim().toLowerCase();
    const cutoff = now - this.windowMs;
    const existing = this.hits.get(key)?.filter((ts) => ts > cutoff) ?? [];

    if (existing.length >= this.maxRequests) {
      this.hits.set(key, existing);
      return false;
    }

    if (!this.hits.has(key) && this.hits.size >= this.maxTrackedKeys) {
      this.prune(cutoff);
      if (this.hits.size >= this.maxTrackedKeys) {
        const oldestKey = this.hits.keys().next().value;
        if (oldestKey !== undefined) {
          this.hits.delete(oldestKey);
        }
      }
    }

    existing.push(now);
    this.hits.set(key, existing);
    return true;
  }

  private prune(cutoff: number): void {
    for (const [k, timestamps] of this.hits.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        this.hits.delete(k);
      } else {
        this.hits.set(k, fresh);
      }
    }
  }
}
