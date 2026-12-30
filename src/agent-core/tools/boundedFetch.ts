/**
 * ============================================================
 * FILE: src/agent-core/tools/boundedFetch.ts
 * PURPOSE:
 *   Shared egress guard helpers for CapeWise agent-core tools.
 *   Provides strict response byte-size caps prior to JSON.parse and
 *   AbortSignal composition combining caller cancellation with per-request
 *   timeouts.
 *
 * RESPONSIBILITIES:
 *   - Enforce a default 2 MB response byte limit (aligned with
 *     src/services/planning/developmentPrecedentService.ts) before JSON.parse.
 *   - Reject oversized responses early via Content-Length inspection and
 *     incremental stream reading without buffering unbounded payloads.
 *   - Compose parent AbortSignal with AbortSignal.timeout via AbortSignal.any.
 *
 * ARCHITECTURE ROLE:
 *   Shared leaf utility inside src/agent-core/tools/ consumed by egress tools
 *   (osm_query, stac_sentinel_ndvi, osm_geocoder). Pure TypeScript with zero
 *   Express/Firebase or global-fetch dependencies.
 *
 * KEY ELEMENTS:
 *   - MAX_RESPONSE_BYTES (2_000_000)
 *   - buildCombinedSignal(timeoutMs, parentSignal?)
 *   - readBoundedJson<T>(response, options?)
 *
 * DEPENDENCIES:
 *   - None (standard Web Fetch / Streams / AbortSignal APIs)
 *
 * DATA FLOW:
 *   Input: Response object + optional byte limit / label, or timeoutMs + parentSignal.
 *   Output: Parsed JSON payload within byte cap, or combined AbortSignal.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial shared bounded fetch helper for agent-core egress tools.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of Express, Firebase, and global fetch calls.
 *   - Always enforce byte limits before invoking JSON.parse.
 * ============================================================
 */

export const MAX_RESPONSE_BYTES = 2_000_000;

export interface ReadBoundedJsonOptions {
  maxBytes?: number;
  label?: string;
}

/**
 * Combines a per-request timeout signal with an optional caller AbortSignal
 * using AbortSignal.any so cancellation propagates immediately.
 */
export function buildCombinedSignal(
  timeoutMs: number,
  parentSignal?: AbortSignal
): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!parentSignal) {
    return timeoutSignal;
  }
  return AbortSignal.any([parentSignal, timeoutSignal]);
}

async function readBoundedText(
  response: Response,
  maxBytes: number,
  label: string
): Promise<string> {
  const rawContentLength = response.headers?.get?.('content-length');
  if (
    rawContentLength !== null &&
    rawContentLength !== undefined &&
    rawContentLength.trim() !== ''
  ) {
    const contentLength = Number(rawContentLength);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new Error(
        `${label} exceeded maximum response size of ${maxBytes} bytes`
      );
    }
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const chunks: string[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw new Error(
              `${label} exceeded maximum response size of ${maxBytes} bytes`
            );
          }
          chunks.push(decoder.decode(value, { stream: true }));
        }
      }
      chunks.push(decoder.decode());
      return chunks.join('');
    } finally {
      reader.releaseLock();
    }
  }

  if (typeof response.text === 'function') {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw new Error(
        `${label} exceeded maximum response size of ${maxBytes} bytes`
      );
    }
    return text;
  }

  if (typeof response.json === 'function') {
    const parsed = await response.json();
    const serialized = JSON.stringify(parsed);
    if (
      typeof serialized !== 'string' ||
      new TextEncoder().encode(serialized).byteLength > maxBytes
    ) {
      throw new Error(
        `${label} exceeded maximum response size of ${maxBytes} bytes`
      );
    }
    return serialized;
  }

  throw new Error(`${label} returned an unreadable response body`);
}

/**
 * Reads an HTTP Response body enforcing a strict byte ceiling before calling
 * JSON.parse, mirroring the bounded JSON pattern used by planning services.
 */
export async function readBoundedJson<T = unknown>(
  response: Response,
  options: ReadBoundedJsonOptions = {}
): Promise<T> {
  const maxBytes = options.maxBytes ?? MAX_RESPONSE_BYTES;
  const label = options.label ?? 'Upstream response';

  const text = await readBoundedText(response, maxBytes, label);

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`${label} returned invalid JSON`);
  }
}
