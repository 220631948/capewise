/**
 * ============================================================
 * FILE: src/services/commercial/CommercialRecoveryEmailService.ts
 * PURPOSE:
 *   Out-of-band email delivery and per-email rate limiting for commercial
 *   dossier recovery links. Ensures fresh short-lived entitlement links are
 *   sent only to the verified buyer email address (via Resend or configured
 *   email webhook) and fall back to a Firestore support recovery queue when
 *   outbound email is unconfigured or delivery fails.
 *
 * RESPONSIBILITIES:
 *   - Build clean, HTML-escaped recovery email subject, text, and HTML payloads
 *   - Dispatch via RESEND_API_KEY or RECOVERY_EMAIL_WEBHOOK_URL / INVITE_EMAIL_WEBHOOK_URL
 *   - Fall back to Firestore commercial_recovery_requests queue on failure or unconfigured mail
 *   - Enforce bounded per-email sliding-window rate limiting to prevent email flooding
 *
 * ARCHITECTURE ROLE:
 *   Server-side delivery service invoked by POST /api/commercial/recovery/request in server.ts.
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

export const DEFAULT_RECOVERY_EMAIL_TIMEOUT_MS = 10_000;

export interface RecoveryEmailDispatchResult {
  dispatched: boolean;
  channel: 'resend' | 'webhook' | 'support_queue';
  fallbackQueued: boolean;
}

export interface RecoveryEmailDetailedDispatchResult extends RecoveryEmailDispatchResult {
  requestId: string | null;
  reason: 'outbound_mail_unconfigured' | 'email_delivery_failed' | null;
  error: string | null;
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
  timeoutMs?: number;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeRecoveryError(raw: unknown): string {
  const message = raw instanceof Error ? raw.message : String(raw || 'Unknown delivery error');
  return message
    .replace(/([?&]token=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 500);
}

export class CommercialRecoveryEmailService {
  private readonly db: CommercialRecoveryEmailServiceDeps['db'];
  private readonly env: Record<string, string | undefined>;
  private readonly fetchImpl: typeof fetch;
  private readonly logger: Pick<Console, 'warn' | 'error'>;
  private readonly timeoutMs: number;

  constructor(deps: CommercialRecoveryEmailServiceDeps = {}) {
    this.db = deps.db ?? null;
    this.env = deps.env ?? process.env;
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.logger = deps.logger ?? console;
    this.timeoutMs =
      typeof deps.timeoutMs === 'number' && Number.isFinite(deps.timeoutMs) && deps.timeoutMs > 0
        ? deps.timeoutMs
        : DEFAULT_RECOVERY_EMAIL_TIMEOUT_MS;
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

  private async enqueueSupportRecovery(
    payload: RecoveryEmailPayload,
    reason: 'outbound_mail_unconfigured' | 'email_delivery_failed',
    lastError: string
  ): Promise<{ queued: boolean; requestId: string | null }> {
    if (!this.db) {
      return { queued: false, requestId: null };
    }

    const requestId = `rec_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    const nowIso = new Date().toISOString();
    try {
      await this.db.collection('commercial_recovery_requests').doc(requestId).set(
        {
          requestId,
          sealId: payload.sealId,
          shortCode: payload.shortCode,
          buyerEmail: payload.toEmail,
          status: 'queued_for_support',
          reason,
          attemptCount: 1,
          lastError: sanitizeRecoveryError(lastError),
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        { merge: true }
      );
      return { queued: true, requestId };
    } catch (queueErr: unknown) {
      const msg = sanitizeRecoveryError(queueErr);
      this.logger.error(
        `[Commercial Recovery] Failed to enqueue support recovery record for seal=${payload.sealId}: ${msg}`
      );
      return { queued: false, requestId: null };
    }
  }

  public async deliverRecoveryLinkDetailed(
    payload: RecoveryEmailPayload,
    options: { skipEnqueue?: boolean } = {}
  ): Promise<RecoveryEmailDetailedDispatchResult> {
    const message = this.buildEmailMessage(payload);
    const fromEmail =
      this.env.RECOVERY_EMAIL_FROM ||
      this.env.INVITE_EMAIL_FROM ||
      'no-reply@capewise.co.za';
    const resendApiKey = this.env.RESEND_API_KEY;
    const webhookUrl =
      this.env.RECOVERY_EMAIL_WEBHOOK_URL || this.env.INVITE_EMAIL_WEBHOOK_URL;

    if (resendApiKey) {
      let lastError = 'Resend delivery failed';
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
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (response.ok) {
          return {
            dispatched: true,
            channel: 'resend',
            fallbackQueued: false,
            requestId: null,
            reason: null,
            error: null,
          };
        }
        lastError = `Resend returned HTTP ${response.status}`;
        this.logger.error(
          `[Commercial Recovery] Resend delivery failed for seal=${payload.sealId} status=${response.status}`
        );
      } catch (err: unknown) {
        const msg = sanitizeRecoveryError(err);
        lastError = `Resend delivery error: ${msg}`;
        this.logger.error(
          `[Commercial Recovery] Resend delivery threw for seal=${payload.sealId}: ${msg}`
        );
      }

      if (options.skipEnqueue) {
        return {
          dispatched: false,
          channel: 'support_queue',
          fallbackQueued: false,
          requestId: null,
          reason: 'email_delivery_failed',
          error: lastError,
        };
      }

      const queued = await this.enqueueSupportRecovery(payload, 'email_delivery_failed', lastError);
      return {
        dispatched: false,
        channel: 'support_queue',
        fallbackQueued: queued.queued,
        requestId: queued.requestId,
        reason: 'email_delivery_failed',
        error: lastError,
      };
    }

    if (webhookUrl) {
      let lastError = 'Webhook delivery failed';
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
            sealId: payload.sealId,
            shortCode: payload.shortCode,
            downloadUrl: payload.downloadUrl,
            expiresInMinutes: payload.expiresInMinutes,
          }),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (response.ok) {
          return {
            dispatched: true,
            channel: 'webhook',
            fallbackQueued: false,
            requestId: null,
            reason: null,
            error: null,
          };
        }
        lastError = `Webhook returned HTTP ${response.status}`;
        this.logger.error(
          `[Commercial Recovery] Webhook delivery failed for seal=${payload.sealId} status=${response.status}`
        );
      } catch (err: unknown) {
        const msg = sanitizeRecoveryError(err);
        lastError = `Webhook delivery error: ${msg}`;
        this.logger.error(
          `[Commercial Recovery] Webhook delivery threw for seal=${payload.sealId}: ${msg}`
        );
      }

      if (options.skipEnqueue) {
        return {
          dispatched: false,
          channel: 'support_queue',
          fallbackQueued: false,
          requestId: null,
          reason: 'email_delivery_failed',
          error: lastError,
        };
      }

      const queued = await this.enqueueSupportRecovery(payload, 'email_delivery_failed', lastError);
      return {
        dispatched: false,
        channel: 'support_queue',
        fallbackQueued: queued.queued,
        requestId: queued.requestId,
        reason: 'email_delivery_failed',
        error: lastError,
      };
    }

    const unconfiguredError = 'Outbound email delivery is not configured';
    this.logger.warn(
      `[Commercial Recovery] Outbound email not configured; queueing support recovery for seal=${payload.sealId}`
    );
    if (options.skipEnqueue) {
      return {
        dispatched: false,
        channel: 'support_queue',
        fallbackQueued: false,
        requestId: null,
        reason: 'outbound_mail_unconfigured',
        error: unconfiguredError,
      };
    }

    const queued = await this.enqueueSupportRecovery(
      payload,
      'outbound_mail_unconfigured',
      unconfiguredError
    );
    return {
      dispatched: false,
      channel: 'support_queue',
      fallbackQueued: queued.queued,
      requestId: queued.requestId,
      reason: 'outbound_mail_unconfigured',
      error: unconfiguredError,
    };
  }

  public async deliverRecoveryLink(
    payload: RecoveryEmailPayload
  ): Promise<RecoveryEmailDispatchResult> {
    const detailed = await this.deliverRecoveryLinkDetailed(payload);
    return {
      dispatched: detailed.dispatched,
      channel: detailed.channel,
      fallbackQueued: detailed.fallbackQueued,
    };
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
