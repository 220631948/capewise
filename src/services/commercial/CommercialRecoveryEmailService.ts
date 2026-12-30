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
 *   - 2026-12-28: Added purchase receipt email formatting/delivery, deterministic
 *     support-queue fallback records, and idempotent commercial_transactions
 *     receipt status tracking.
 *   - 2026-12-24: Created to deliver commercial recovery links strictly out of band.
 * ============================================================
 */

import crypto from 'node:crypto';

export const UNIFORM_RECOVERY_RESPONSE_MESSAGE =
  'If a completed purchase matches that email address and seal code, we will send a fresh download link to that email address.';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SYNTHETIC_DEV_EMAILS = new Set(['dev-tester@capewise.co.za']);

export function isValidCommercialEmail(email: string | null | undefined): boolean {
  if (typeof email !== 'string') return false;
  return EMAIL_PATTERN.test(email.trim());
}

export function isSyntheticDevEmail(email: string | null | undefined): boolean {
  if (typeof email !== 'string') return false;
  return SYNTHETIC_DEV_EMAILS.has(email.trim().toLowerCase());
}

export interface RecoveryEmailPayload {
  toEmail: string;
  sealId: string;
  shortCode: string;
  downloadUrl: string;
  expiresInMinutes: number;
}

export const DEFAULT_RECOVERY_EMAIL_TIMEOUT_MS = 10_000;

export interface PurchaseReceiptEmailPayload {
  toEmail: string;
  sealId: string;
  shortCode: string;
  downloadUrl: string;
  verificationUrl: string;
  erfNumber?: string;
  suburb?: string;
  orderId?: string;
  amountZar?: number;
  expiresInHours?: number;
}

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

export type ReceiptEmailStatus = 'sent' | 'queued_for_support' | 'failed';

export interface IdempotentPurchaseReceiptParams extends PurchaseReceiptEmailPayload {
  transactionId: string;
  alreadyProcessed?: boolean;
}

export interface IdempotentPurchaseReceiptResult {
  skipped: boolean;
  skipReason?: 'already_processed' | 'already_sent' | 'invalid_email' | 'synthetic_dev_email';
  status?: ReceiptEmailStatus;
  channel?: RecoveryEmailDispatchResult['channel'];
  fallbackQueued?: boolean;
}

export interface CommercialRecoveryEmailServiceDeps {
  db?: {
    collection: (name: string) => {
      doc: (id: string) => {
        get?: () => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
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

function sanitizeDocIdSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96) || 'unknown';
}

function sanitizeLogValue(value: string): string {
  return value.replace(/\n|\r/g, '').replace(/\t/g, ' ').slice(0, 160);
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

  public buildReceiptEmailMessage(payload: PurchaseReceiptEmailPayload): {
    subject: string;
    text: string;
    html: string;
  } {
    const safeCode = payload.shortCode || payload.sealId;
    const expiresInHours = payload.expiresInHours ?? 24;
    const parcelSummary = [
      payload.erfNumber ? `Erf ${payload.erfNumber}` : '',
      payload.suburb || '',
    ]
      .filter(Boolean)
      .join(', ');

    const subject = `Your CapeWise dossier receipt and download link (${safeCode})`;

    const textLines = [
      'Hello,',
      '',
      'Thank you for your CapeWise purchase. Your cryptographically sealed PDF dossier is ready.',
      '',
      `Seal Short Code: ${safeCode}`,
      `Seal ID (SHA-256): ${payload.sealId}`,
    ];
    if (parcelSummary) {
      textLines.push(`Property: ${parcelSummary}`);
    }
    if (payload.orderId) {
      textLines.push(`Order Reference: ${payload.orderId}`);
    }
    if (typeof payload.amountZar === 'number' && Number.isFinite(payload.amountZar) && payload.amountZar > 0) {
      textLines.push(`Amount Paid: R${payload.amountZar.toFixed(2)} ZAR`);
    }
    textLines.push(
      '',
      'Download your sealed PDF dossier:',
      payload.downloadUrl,
      '',
      'Verify your report seal publicly:',
      payload.verificationUrl,
      '',
      `Your download link remains active for ${expiresInHours} hours. If it expires, visit /support/report-recovery with your purchase email and seal code, Erf number, or payment reference to request a fresh link.`
    );

    const htmlParts = [
      '<p>Hello,</p>',
      '<p>Thank you for your CapeWise purchase. Your cryptographically sealed PDF dossier is ready.</p>',
      '<ul>',
      `<li><strong>Seal Short Code:</strong> ${escapeHtml(safeCode)}</li>`,
      `<li><strong>Seal ID (SHA-256):</strong> <code>${escapeHtml(payload.sealId)}</code></li>`,
    ];
    if (parcelSummary) {
      htmlParts.push(`<li><strong>Property:</strong> ${escapeHtml(parcelSummary)}</li>`);
    }
    if (payload.orderId) {
      htmlParts.push(`<li><strong>Order Reference:</strong> <code>${escapeHtml(payload.orderId)}</code></li>`);
    }
    if (typeof payload.amountZar === 'number' && Number.isFinite(payload.amountZar) && payload.amountZar > 0) {
      htmlParts.push(`<li><strong>Amount Paid:</strong> R${escapeHtml(payload.amountZar.toFixed(2))} ZAR</li>`);
    }
    htmlParts.push(
      '</ul>',
      `<p><a href="${escapeHtml(payload.downloadUrl)}">Download your sealed PDF dossier</a></p>`,
      `<p>Verify your seal publicly: <a href="${escapeHtml(payload.verificationUrl)}">${escapeHtml(payload.verificationUrl)}</a></p>`,
      `<p>Your download link remains active for ${expiresInHours} hours. If it expires, visit /support/report-recovery with your purchase email and seal code, Erf number, or payment reference to request a fresh link.</p>`
    );

    return {
      subject,
      text: textLines.join('\n'),
      html: htmlParts.join(''),
    };
  }

  private async enqueueSupportRecovery(
    record: {
      requestId: string;
      type: 'recovery_link' | 'purchase_receipt';
      sealId: string;
      shortCode: string;
      buyerEmail: string;
      orderId?: string;
      erfNumber?: string;
      suburb?: string;
    },
    reason: 'outbound_mail_unconfigured' | 'email_delivery_failed',
    lastError: string
  ): Promise<{ queued: boolean; requestId: string | null }> {
    if (!this.db) {
      return { queued: false, requestId: null };
    }

    const nowIso = new Date().toISOString();
    const docPayload: Record<string, unknown> = {
      requestId: record.requestId,
      type: record.type,
      sealId: record.sealId,
      shortCode: record.shortCode,
      buyerEmail: record.buyerEmail,
      status: 'queued_for_support',
      reason,
      attemptCount: 1,
      lastError: sanitizeRecoveryError(lastError),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    if (record.orderId) {
      docPayload.orderId = record.orderId;
    }
    if (record.erfNumber) {
      docPayload.erfNumber = record.erfNumber;
    }
    if (record.suburb) {
      docPayload.suburb = record.suburb;
    }

    try {
      await this.db.collection('commercial_recovery_requests').doc(record.requestId).set(
        docPayload,
        { merge: true }
      );
      return { queued: true, requestId: record.requestId };
    } catch (queueErr: unknown) {
      const msg = sanitizeRecoveryError(queueErr);
      this.logger.error(
        `[Commercial Recovery] Failed to enqueue support recovery record for seal=${record.sealId}: ${msg}`
      );
      return { queued: false, requestId: null };
    }
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  private async dispatchEmail(params: {
    logPrefix: string;
    toEmail: string;
    sealId: string;
    message: { subject: string; text: string; html: string };
    webhookBody: Record<string, unknown>;
    fallbackRecord: {
      requestId: string;
      type: 'recovery_link' | 'purchase_receipt';
      sealId: string;
      shortCode: string;
      buyerEmail: string;
      orderId?: string;
      erfNumber?: string;
      suburb?: string;
    };
    skipEnqueue?: boolean;
  }): Promise<RecoveryEmailDetailedDispatchResult> {
    const fromEmail =
      this.env.RECOVERY_EMAIL_FROM ||
      this.env.INVITE_EMAIL_FROM ||
      'no-reply@capewise.co.za';
    const resendApiKey = this.env.RESEND_API_KEY;
    const webhookUrl = (
      this.env.RECOVERY_EMAIL_WEBHOOK_URL || this.env.INVITE_EMAIL_WEBHOOK_URL
    )?.trim();

    if (resendApiKey) {
      let lastError: string;
      try {
        const response = await this.fetchWithTimeout('https://api.resend.com/emails', {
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
          `${params.logPrefix} Resend delivery failed for seal=${params.sealId} status=${response.status}`
        );
      } catch (err: unknown) {
        const msg = sanitizeRecoveryError(err);
        lastError = `Resend delivery error: ${msg}`;
        this.logger.error(
          `${params.logPrefix} Resend delivery threw for seal=${params.sealId}: ${msg}`
        );
      }

      if (params.skipEnqueue) {
        return {
          dispatched: false,
          channel: 'support_queue',
          fallbackQueued: false,
          requestId: null,
          reason: 'email_delivery_failed',
          error: lastError,
        };
      }

      const queued = await this.enqueueSupportRecovery(
        params.fallbackRecord,
        'email_delivery_failed',
        lastError
      );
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
      const validation = validateOutboundEmailWebhookUrl(webhookUrl, this.env);
      if (!validation.valid) {
        const validationError = `Rejected unsafe webhook URL: ${validation.reason || 'invalid'}`;
        this.logger.error(
          `${params.logPrefix} Rejected unsafe webhook URL for seal=${params.sealId}: ${validation.reason}`
        );
        if (params.skipEnqueue) {
          return {
            dispatched: false,
            channel: 'support_queue',
            fallbackQueued: false,
            requestId: null,
            reason: 'email_delivery_failed',
            error: validationError,
          };
        }
        const queued = await this.enqueueSupportRecovery(
          params.fallbackRecord,
          'email_delivery_failed',
          validationError
        );
        return {
          dispatched: false,
          channel: 'support_queue',
          fallbackQueued: queued.queued,
          requestId: queued.requestId,
          reason: 'email_delivery_failed',
          error: validationError,
        };
      }

      let lastError: string;
      try {
        const response = await this.fetchWithTimeout(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: fromEmail,
            to: params.toEmail,
            subject: params.message.subject,
            text: params.message.text,
            html: params.message.html,
            ...params.webhookBody,
          }),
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
          `${params.logPrefix} Webhook delivery failed for seal=${params.sealId} status=${response.status}`
        );
      } catch (err: unknown) {
        const msg = sanitizeRecoveryError(err);
        lastError = `Webhook delivery error: ${msg}`;
        this.logger.error(
          `${params.logPrefix} Webhook delivery threw for seal=${params.sealId}: ${msg}`
        );
      }

      if (params.skipEnqueue) {
        return {
          dispatched: false,
          channel: 'support_queue',
          fallbackQueued: false,
          requestId: null,
          reason: 'email_delivery_failed',
          error: lastError,
        };
      }

      const queued = await this.enqueueSupportRecovery(
        params.fallbackRecord,
        'email_delivery_failed',
        lastError
      );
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
      `${params.logPrefix} Outbound email not configured; queueing support recovery for seal=${params.sealId}`
    );
    if (params.skipEnqueue) {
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
      params.fallbackRecord,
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

  public async deliverRecoveryLinkDetailed(
    payload: RecoveryEmailPayload,
    options: { skipEnqueue?: boolean } = {}
  ): Promise<RecoveryEmailDetailedDispatchResult> {
    const message = this.buildEmailMessage(payload);
    const requestId = `rec_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    return this.dispatchEmail({
      logPrefix: '[Commercial Recovery]',
      toEmail: payload.toEmail,
      sealId: payload.sealId,
      message,
      webhookBody: {
        type: 'recovery_link',
        sealId: payload.sealId,
        shortCode: payload.shortCode,
        downloadUrl: payload.downloadUrl,
        expiresInMinutes: payload.expiresInMinutes,
      },
      fallbackRecord: {
        requestId,
        type: 'recovery_link',
        sealId: payload.sealId,
        shortCode: payload.shortCode,
        buyerEmail: payload.toEmail,
      },
      skipEnqueue: options.skipEnqueue,
    });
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

  public async deliverPurchaseReceipt(
    payload: PurchaseReceiptEmailPayload
  ): Promise<RecoveryEmailDispatchResult> {
    const message = this.buildReceiptEmailMessage(payload);
    const deterministicKey = sanitizeDocIdSegment(payload.orderId || payload.sealId);
    const requestId = `receipt_${deterministicKey}`;
    const expiresInHours = payload.expiresInHours ?? 24;

    const detailed = await this.dispatchEmail({
      logPrefix: '[Commercial Receipt]',
      toEmail: payload.toEmail,
      sealId: payload.sealId,
      message,
      webhookBody: {
        type: 'purchase_receipt',
        sealId: payload.sealId,
        shortCode: payload.shortCode,
        downloadUrl: payload.downloadUrl,
        verificationUrl: payload.verificationUrl,
        erfNumber: payload.erfNumber,
        suburb: payload.suburb,
        orderId: payload.orderId,
        amountZar: payload.amountZar,
        expiresInHours,
      },
      fallbackRecord: {
        requestId,
        type: 'purchase_receipt',
        sealId: payload.sealId,
        shortCode: payload.shortCode,
        buyerEmail: payload.toEmail,
        orderId: payload.orderId,
        erfNumber: payload.erfNumber,
        suburb: payload.suburb,
      },
    });
    return {
      dispatched: detailed.dispatched,
      channel: detailed.channel,
      fallbackQueued: detailed.fallbackQueued,
    };
  }

  public async dispatchIdempotentPurchaseReceipt(
    params: IdempotentPurchaseReceiptParams
  ): Promise<IdempotentPurchaseReceiptResult> {
    if (params.alreadyProcessed) {
      return { skipped: true, skipReason: 'already_processed' };
    }

    const normalizedEmail = String(params.toEmail || '').trim().toLowerCase();
    if (!isValidCommercialEmail(normalizedEmail)) {
      return { skipped: true, skipReason: 'invalid_email' };
    }

    if (
      isSyntheticDevEmail(normalizedEmail) &&
      this.env.ALLOW_SYNTHETIC_DEV_EMAILS !== 'true'
    ) {
      return { skipped: true, skipReason: 'synthetic_dev_email' };
    }

    const txId = String(params.transactionId || '').trim();
    if (this.db && txId) {
      try {
        const txDocRef = this.db.collection('commercial_transactions').doc(txId);
        if (typeof txDocRef.get === 'function') {
          const existing = await txDocRef.get();
          const existingData = existing.exists ? existing.data() : null;
          if (existingData?.receiptEmailStatus === 'sent') {
            return {
              skipped: true,
              skipReason: 'already_sent',
              status: 'sent',
              channel: existingData.receiptEmailChannel as RecoveryEmailDispatchResult['channel'] | undefined,
            };
          }
        }
      } catch (readErr: unknown) {
        const msg = sanitizeLogValue(readErr instanceof Error ? readErr.message : String(readErr));
        const safeTxId = sanitizeLogValue(txId);
        this.logger.warn(
          `[Commercial Receipt] Could not read idempotency state for tx=${safeTxId}: ${msg}`
        );
      }
    }

    const dispatchResult = await this.deliverPurchaseReceipt({
      ...params,
      toEmail: normalizedEmail,
    });

    const receiptEmailStatus: ReceiptEmailStatus = dispatchResult.dispatched
      ? 'sent'
      : dispatchResult.fallbackQueued
        ? 'queued_for_support'
        : 'failed';
    const receiptEmailSentAt = dispatchResult.dispatched ? new Date().toISOString() : null;

    if (this.db && txId) {
      try {
        await this.db.collection('commercial_transactions').doc(txId).set(
          {
            receiptEmailStatus,
            receiptEmailChannel: dispatchResult.channel,
            receiptEmailSentAt,
          },
          { merge: true }
        );
      } catch (writeErr: unknown) {
        const msg = sanitizeLogValue(writeErr instanceof Error ? writeErr.message : String(writeErr));
        const safeTxId = sanitizeLogValue(txId);
        this.logger.error(
          `[Commercial Receipt] Failed to persist receiptEmailStatus for tx=${safeTxId}: ${msg}`
        );
      }
    }

    return {
      skipped: false,
      status: receiptEmailStatus,
      channel: dispatchResult.channel,
      fallbackQueued: dispatchResult.fallbackQueued,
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
