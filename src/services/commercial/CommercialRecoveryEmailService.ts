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
 *   - Validate configured email webhook URLs against HTTPS and host allowlist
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
 *   - 2026-12-29: Added HTTPS and OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS validation
 *     before outbound webhook dispatch, falling back to support recovery queue on rejection.
 *   - 2026-12-28: Enforced AbortSignal.timeout(10000) on outbound Resend and webhook
 *     calls and persisted retryable scheduling metadata on commercial_recovery_requests.
 *   - 2026-12-24: Created to deliver commercial recovery links strictly out of band.
 * ============================================================
 */

import crypto from 'node:crypto';

export const UNIFORM_RECOVERY_RESPONSE_MESSAGE =
  'If a completed purchase matches that email address and seal code, we will send a fresh download link to that email address.';

export const RECOVERY_OUTBOUND_TIMEOUT_MS = 10_000;
export const RECOVERY_RETRY_MAX_ATTEMPTS = 5;
export const RECOVERY_RETRY_BASE_DELAY_MS = 60_000;

export interface RecoveryEmailPayload {
  toEmail: string;
  sealId: string;
  shortCode: string;
  downloadUrl: string;
  expiresInMinutes: number;
  sg26?: string;
  profile?: string;
  uid?: string;
}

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
  now?: () => Date;
  maxAttempts?: number;
  baseDelayMs?: number;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeErrorDetail(value: string): string {
  return value
    .replace(/token=[^&\s"']+/gi, 'token=[REDACTED]')
    .slice(0, 500);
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

export class CommercialRecoveryEmailService {
  private readonly db: CommercialRecoveryEmailServiceDeps['db'];
  private readonly env: Record<string, string | undefined>;
  private readonly fetchImpl: typeof fetch;
  private readonly logger: Pick<Console, 'warn' | 'error'>;
  private readonly now: () => Date;
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;

  constructor(deps: CommercialRecoveryEmailServiceDeps = {}) {
    this.db = deps.db ?? null;
    this.env = deps.env ?? process.env;
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.logger = deps.logger ?? console;
    this.now = deps.now ?? (() => new Date());
    this.maxAttempts = deps.maxAttempts ?? RECOVERY_RETRY_MAX_ATTEMPTS;
    this.baseDelayMs = deps.baseDelayMs ?? RECOVERY_RETRY_BASE_DELAY_MS;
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
    errorDetail?: string
  ): Promise<boolean> {
    if (!this.db) {
      return false;
    }

    const nowDate = this.now();
    const nowIso = nowDate.toISOString();
    const nextRetryAt = new Date(nowDate.getTime() + this.baseDelayMs).toISOString();
    const requestId = `rec_${nowDate.getTime()}_${crypto.randomBytes(6).toString('hex')}`;
    try {
      await this.db.collection('commercial_recovery_requests').doc(requestId).set(
        {
          requestId,
          sealId: payload.sealId,
          shortCode: payload.shortCode,
          buyerEmail: payload.toEmail,
          sg26: payload.sg26 ?? null,
          profile: payload.profile ?? null,
          uid: payload.uid ?? null,
          expiresInMinutes: payload.expiresInMinutes,
          status: 'queued_for_support',
          reason,
          attempts: 0,
          maxAttempts: this.maxAttempts,
          nextRetryAt,
          leaseOwner: null,
          leaseExpiresAt: null,
          lastError: errorDetail ? sanitizeErrorDetail(errorDetail) : reason,
          lastAttemptAt: nowIso,
          deliveredAt: null,
          deadLetteredAt: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        { merge: true }
      );
      return true;
    } catch (queueErr: unknown) {
      const msg = queueErr instanceof Error ? queueErr.message : String(queueErr);
      this.logger.error(
        `[Commercial Recovery] Failed to enqueue support recovery record for seal=${payload.sealId}: ${sanitizeErrorDetail(msg)}`
      );
      return false;
    }
  }

  public async deliverRecoveryLink(
    payload: RecoveryEmailPayload
  ): Promise<RecoveryEmailDispatchResult> {
    const message = this.buildEmailMessage(payload);
    const fromEmail =
      this.env.RECOVERY_EMAIL_FROM ||
      this.env.INVITE_EMAIL_FROM ||
      'no-reply@capewise.co.za';
    const resendApiKey = this.env.RESEND_API_KEY;
    const webhookUrl = (
      this.env.RECOVERY_EMAIL_WEBHOOK_URL || this.env.INVITE_EMAIL_WEBHOOK_URL
    )?.trim();

    if (resendApiKey) {
      let lastError = 'RESEND_DELIVERY_FAILED';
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
          signal: AbortSignal.timeout(RECOVERY_OUTBOUND_TIMEOUT_MS),
        });
        if (response.ok) {
          return { dispatched: true, channel: 'resend', fallbackQueued: false };
        }
        lastError = `RESEND_HTTP_${response.status}`;
        this.logger.error(
          `[Commercial Recovery] Resend delivery failed for seal=${payload.sealId} status=${response.status}`
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        lastError = sanitizeErrorDetail(msg);
        this.logger.error(
          `[Commercial Recovery] Resend delivery threw for seal=${payload.sealId}: ${lastError}`
        );
      }

      const fallbackQueued = await this.enqueueSupportRecovery(
        payload,
        'email_delivery_failed',
        lastError
      );
      return { dispatched: false, channel: 'support_queue', fallbackQueued };
    }

    if (webhookUrl) {
      const validation = validateOutboundEmailWebhookUrl(webhookUrl, this.env);
      if (!validation.valid) {
        this.logger.error(
          `[Commercial Recovery] Rejected unsafe webhook URL for seal=${payload.sealId}: ${validation.reason}`
        );
        const fallbackQueued = await this.enqueueSupportRecovery(
          payload,
          'email_delivery_failed',
          validation.reason ? `WEBHOOK_URL_REJECTED: ${validation.reason}` : 'WEBHOOK_URL_REJECTED'
        );
        return { dispatched: false, channel: 'support_queue', fallbackQueued };
      }

      let lastError = 'WEBHOOK_DELIVERY_FAILED';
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
          signal: AbortSignal.timeout(RECOVERY_OUTBOUND_TIMEOUT_MS),
        });
        if (response.ok) {
          return { dispatched: true, channel: 'webhook', fallbackQueued: false };
        }
        lastError = `WEBHOOK_HTTP_${response.status}`;
        this.logger.error(
          `[Commercial Recovery] Webhook delivery failed for seal=${payload.sealId} status=${response.status}`
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        lastError = sanitizeErrorDetail(msg);
        this.logger.error(
          `[Commercial Recovery] Webhook delivery threw for seal=${payload.sealId}: ${lastError}`
        );
      }

      const fallbackQueued = await this.enqueueSupportRecovery(
        payload,
        'email_delivery_failed',
        lastError
      );
      return { dispatched: false, channel: 'support_queue', fallbackQueued };
    }

    this.logger.warn(
      `[Commercial Recovery] Outbound email not configured; queueing support recovery for seal=${payload.sealId}`
    );
    const fallbackQueued = await this.enqueueSupportRecovery(
      payload,
      'outbound_mail_unconfigured',
      'outbound_mail_unconfigured'
    );
    return { dispatched: false, channel: 'support_queue', fallbackQueued };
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
