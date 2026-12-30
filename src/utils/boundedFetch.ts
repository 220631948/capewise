/**
 * ============================================================
 * FILE: src/utils/boundedFetch.ts
 * PURPOSE:
 *   Cross-layer egress guard helpers shared by CapeWise agent-core tools
 *   and planning domain services. Provides strict streaming response
 *   byte-size caps prior to JSON.parse and AbortSignal composition
 *   combining caller cancellation with per-request timeouts.
 *
 * RESPONSIBILITIES:
 *   - Enforce a default 2 MB response byte limit (configurable per caller,
 *     e.g. 3 MB for full-city HPOZ polygons) before JSON.parse.
 *   - Reject oversized responses early via Content-Length inspection and
 *     incremental stream reading without buffering unbounded payloads.
 *   - Compose parent AbortSignal with AbortSignal.timeout via AbortSignal.any.
 *   - Provide a consistent AbortError helper for pre-aborted caller signals.
 *
 * ARCHITECTURE ROLE:
 *   Pure-TypeScript leaf utility in src/utils/ consumed by
 *   src/agent-core/tools/boundedFetch.ts (re-export) and
 *   src/services/planning/* adapters. Strictly free of Express, Firebase,
 *   Node-only runtime imports, and global fetch calls.
 *
 * KEY ELEMENTS:
 *   - MAX_RESPONSE_BYTES (2_000_000)
 *   - BoundedResponseTooLargeError / BoundedJsonParseError
 *   - buildCombinedSignal(timeoutMs, parentSignal?)
 *   - createAbortError(reason?, fallbackMessage?)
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
 *   - 2026-12-29: Promoted shared bounded fetch helpers from
 *     src/agent-core/tools/boundedFetch.ts to src/utils/boundedFetch.ts so
 *     planning services and agent-core tools share one streaming implementation.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of Express, Firebase, Node-only, and
 *     global fetch dependencies.
 *   - Always enforce byte limits incrementally before invoking JSON.parse.
 * ============================================================
 */

export const MAX_RESPONSE_BYTES = 2_000_000;

export interface ReadBoundedJsonOptions {
  maxBytes?: number;
  label?: string;
}

export class BoundedResponseTooLargeError extends Error {
  public readonly maxBytes: number;

  public constructor(label: string, maxBytes: number) {
    super(`${label} exceeded maximum response size of ${maxBytes} bytes`);
    this.name = 'BoundedResponseTooLargeError';
    this.maxBytes = maxBytes;
  }
}

export class BoundedJsonParseError extends Error {
  public constructor(label: string) {
    super(`${label} returned invalid JSON`);
    this.name = 'BoundedJsonParseError';
  }
}

/**
 * Converts an AbortSignal reason into a standard Error (preserving existing
 * Error/DOMException instances and falling back to an AbortError).
 */
export function createAbortError(
  reason?: unknown,
  fallbackMessage = 'Request aborted'
): Error {
  if (reason instanceof Error) {
    return reason;
  }
  const abortErr = new Error(
    typeof reason === 'string' && reason.trim().length > 0
      ? reason
      : fallbackMessage
  );
  abortErr.name = 'AbortError';
  return abortErr;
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

async function assertContentLengthWithinCap(
  response: Response,
  maxBytes: number,
  label: string
): Promise<void> {
  const rawContentLength = response.headers?.get?.('content-length');
  if (
    rawContentLength !== null &&
    rawContentLength !== undefined &&
    rawContentLength.trim() !== ''
  ) {
    const contentLength = Number(rawContentLength);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      if (response.body && typeof response.body.cancel === 'function') {
        await response.body.cancel().catch(() => undefined);
      }
      throw new BoundedResponseTooLargeError(label, maxBytes);
    }
  }
}

async function readBoundedText(
  response: Response,
  maxBytes: number,
  label: string
): Promise<string> {
  await assertContentLengthWithinCap(response, maxBytes, label);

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
            throw new BoundedResponseTooLargeError(label, maxBytes);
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

  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new BoundedResponseTooLargeError(label, maxBytes);
  }
  return text;
}

/**
 * Reads an HTTP Response body enforcing a strict streaming byte ceiling
 * before calling JSON.parse.
 */
export async function readBoundedJson<T = unknown>(
  response: Response,
  options: ReadBoundedJsonOptions = {}
): Promise<T> {
  const maxBytes = options.maxBytes ?? MAX_RESPONSE_BYTES;
  const label = options.label ?? 'Upstream response';

  const hasReadableBody =
    Boolean(response.body) && typeof response.body?.getReader === 'function';
  const hasTextReader = typeof response.text === 'function';

  if (!hasReadableBody && !hasTextReader && typeof response.json === 'function') {
    await assertContentLengthWithinCap(response, maxBytes, label);
    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch (err) {
      if (
        err instanceof Error &&
        (err.name === 'AbortError' || err.name === 'TimeoutError')
      ) {
        throw err;
      }
      throw new BoundedJsonParseError(label);
    }
    const serialized = JSON.stringify(parsed);
    if (
      typeof serialized === 'string' &&
      new TextEncoder().encode(serialized).byteLength > maxBytes
    ) {
      throw new BoundedResponseTooLargeError(label, maxBytes);
    }
    return parsed as T;
  }

  const text = await readBoundedText(response, maxBytes, label);

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new BoundedJsonParseError(label);
  }
}
