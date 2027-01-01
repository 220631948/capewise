/**
 * ============================================================
 * FILE: src/services/email/outboundEmailTransport.ts
 * PURPOSE:
 *   Shared outbound email webhook URL validation and HTTP POST transport
 *   for backend email services (Resend API and validated webhook endpoints).
 *   Centralizes SSRF allowlist enforcement, optional AbortController timeouts,
 *   and structured outcome classification.
 *
 * RESPONSIBILITIES:
 *   - Validate outbound email webhook URLs (syntax, no embedded credentials,
 *     HTTPS enforcement with explicit test-only 127.0.0.1 loopback flag, and
 *     OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS allowlist matching)
 *   - Dispatch outbound emails via Resend (https://api.resend.com/emails) or
 *     validated webhook JSON POST with caller-supplied extra body fields
 *   - Support injectable fetchImpl and optional timeoutMs via AbortController
 *   - Return a typed discriminated union classifying sent, invalid_webhook_url,
 *     http_error, network_error, and unconfigured outcomes
 *
 * ARCHITECTURE ROLE:
 *   Shared server-side email transport used by CommercialRecoveryEmailService
 *   and InviteEmailService.
 *
 * KEY ELEMENTS:
 *   - RESEND_EMAILS_ENDPOINT
 *   - WebhookValidationResult
 *   - validateOutboundEmailWebhookUrl
 *   - OutboundEmailDispatchParams, OutboundEmailDispatchResult
 *   - dispatchOutboundEmail
 *
 * DEPENDENCIES:
 *   - Global fetch, AbortController, URL (Node 22+)
 *
 * DATA FLOW:
 *   Input: Sender/recipient, email subject/text/html, env, optional webhook extra
 *     fields, optional fetchImpl, optional timeoutMs
 *   Output: Discriminated OutboundEmailDispatchResult for caller-specific
 *     logging, error throwing, or Firestore fallback handling
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Extracted from CommercialRecoveryEmailService and
 *     InviteEmailService to eliminate duplicated SSRF validation and HTTP
 *     dispatch logic.
 * ============================================================
 */

export const RESEND_EMAILS_ENDPOINT = 'https://api.resend.com/emails';

export type OutboundEmailChannel = 'resend' | 'webhook';

export interface WebhookValidationResult {
  valid: boolean;
  reason?: string;
}

export interface OutboundEmailMessage {
  subject: string;
  text: string;
  html: string;
}

export interface OutboundEmailDispatchParams {
  fromEmail: string;
  toEmail: string;
  message: OutboundEmailMessage;
  env: Record<string, string | undefined>;
  resendApiKey?: string;
  webhookUrl?: string;
  webhookBody?: Record<string, unknown>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export type OutboundEmailDispatchResult =
  | { status: 'sent'; channel: OutboundEmailChannel }
  | { status: 'invalid_webhook_url'; channel: 'webhook'; reason: string }
  | {
      status: 'http_error';
      channel: OutboundEmailChannel;
      httpStatus: number;
      bodyText?: string;
    }
  | {
      status: 'network_error';
      channel: OutboundEmailChannel;
      message: string;
      error: unknown;
    }
  | { status: 'unconfigured' };

export function validateOutboundEmailWebhookUrl(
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

async function executeFetch(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs?: number
): Promise<Response> {
  if (timeoutMs === undefined) {
    return fetchImpl(url, init);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function readResponseTextSafely(response: Response): Promise<string> {
  if (typeof response.text !== 'function') {
    return '';
  }
  return response.text().catch(() => '');
}

async function sendJsonPost(params: {
  channel: OutboundEmailChannel;
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  fetchImpl: typeof fetch;
  timeoutMs?: number;
}): Promise<OutboundEmailDispatchResult> {
  try {
    const response = await executeFetch(
      params.fetchImpl,
      params.url,
      {
        method: 'POST',
        headers: params.headers,
        body: JSON.stringify(params.body),
      },
      params.timeoutMs
    );
    if (response.ok) {
      return { status: 'sent', channel: params.channel };
    }
    const bodyText = await readResponseTextSafely(response);
    return {
      status: 'http_error',
      channel: params.channel,
      httpStatus: response.status,
      bodyText,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      status: 'network_error',
      channel: params.channel,
      message,
      error: err,
    };
  }
}

export async function dispatchOutboundEmail(
  params: OutboundEmailDispatchParams
): Promise<OutboundEmailDispatchResult> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const resendApiKey =
    params.resendApiKey !== undefined ? params.resendApiKey : params.env.RESEND_API_KEY;
  const webhookUrl = params.webhookUrl?.trim();

  if (resendApiKey) {
    return sendJsonPost({
      channel: 'resend',
      url: RESEND_EMAILS_ENDPOINT,
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: {
        from: params.fromEmail,
        to: [params.toEmail],
        subject: params.message.subject,
        text: params.message.text,
        html: params.message.html,
      },
      fetchImpl,
      timeoutMs: params.timeoutMs,
    });
  }

  if (webhookUrl) {
    const validation = validateOutboundEmailWebhookUrl(webhookUrl, params.env);
    if (!validation.valid) {
      return {
        status: 'invalid_webhook_url',
        channel: 'webhook',
        reason: validation.reason ?? 'invalid webhook URL',
      };
    }

    return sendJsonPost({
      channel: 'webhook',
      url: webhookUrl,
      headers: { 'Content-Type': 'application/json' },
      body: {
        from: params.fromEmail,
        to: params.toEmail,
        subject: params.message.subject,
        text: params.message.text,
        html: params.message.html,
        ...params.webhookBody,
      },
      fetchImpl,
      timeoutMs: params.timeoutMs,
    });
  }

  return { status: 'unconfigured' };
}
