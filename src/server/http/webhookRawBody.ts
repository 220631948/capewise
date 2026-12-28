/**
 * ============================================================
 * FILE: src/server/http/webhookRawBody.ts
 * PURPOSE:
 *   Preserve exact raw request bytes (`Buffer`) for payment webhook
 *   routes during Express JSON parsing without buffering non-webhook
 *   payloads (such as GIS or GeoJSON imports).
 *
 * RESPONSIBILITIES:
 *   - Identify payment webhook paths requiring raw-byte HMAC verification
 *   - Attach exact raw `Buffer` bytes to `req.rawBody` inside `express.json({ verify })`
 *
 * ARCHITECTURE ROLE:
 *   Shared Express middleware helper imported by `server.ts` before
 *   mounting `/api/billing/webhook` and `/api/commercial/webhook/payment`.
 *
 * KEY ELEMENTS:
 *   - RAW_BODY_WEBHOOK_PATHS, RawBodyRequest
 *   - isRawBodyWebhookPath, captureWebhookRawBody
 *
 * DEPENDENCIES:
 *   - node:http (IncomingMessage, ServerResponse)
 *   - express (Request)
 *
 * DATA FLOW:
 *   Input: Incoming HTTP request and raw `Buffer` chunk from body-parser `verify` hook.
 *   Output: Exact `Buffer` attached to `req.rawBody` for webhook routes only.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial scoped raw-body capture for Stripe & PayFast webhook verification.
 * ============================================================
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Request } from 'express';

export const RAW_BODY_WEBHOOK_PATHS: ReadonlySet<string> = new Set([
  '/api/billing/webhook',
  '/api/commercial/webhook/payment',
]);

export type RawBodyRequest = Request & {
  rawBody?: Buffer;
};

/**
 * Return true when the request URL path matches one of the payment webhook
 * endpoints that require exact raw request bytes for HMAC verification.
 */
export function isRawBodyWebhookPath(url: string | undefined): boolean {
  if (!url) return false;
  const queryIdx = url.indexOf('?');
  const pathname = queryIdx === -1 ? url : url.slice(0, queryIdx);
  return RAW_BODY_WEBHOOK_PATHS.has(pathname);
}

/**
 * Express `express.json({ verify })` hook that preserves exact raw bytes on
 * `req.rawBody` for payment webhook routes only, avoiding extra buffering on
 * non-webhook JSON payloads.
 */
export function captureWebhookRawBody(
  req: IncomingMessage,
  _res: ServerResponse,
  buf: Buffer
): void {
  const originalUrl = (req as { originalUrl?: string }).originalUrl ?? req.url;
  if (!isRawBodyWebhookPath(originalUrl)) {
    return;
  }
  if (Buffer.isBuffer(buf) && buf.length > 0) {
    (req as IncomingMessage & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
  }
}
