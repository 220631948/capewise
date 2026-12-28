/**
 * ============================================================
 * FILE: src/agent-core/synthesis/piiScrubber.ts
 * PURPOSE:
 *   Pure-TypeScript recursive PII and financial field scrubber for all
 *   agent-core payloads prior to LLM reflection or synthesis calls.
 *   Mirrors SCRUB_KEYS from src/server/middleware/llmPayloadScrubber.ts
 *   and scrubParcelData() from src/services/geminiService.ts without
 *   importing Express or Firebase into agent-core.
 * ============================================================
 */

import type { AgentPayloadScrubber } from '../types';

export const AGENT_SCRUB_KEYS: ReadonlySet<string> = new Set([
  'owner',
  'ownerName',
  'ownerType',
  'ownershipCategory',
  'idNumber',
  'owner_id',
  'owner_email',
  'titleDeedNumber',
  'bondAmount',
  'marketValue',
  'purchasePrice',
]);

function scrubCloneInternal(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }

  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => scrubCloneInternal(item, seen));
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    if (AGENT_SCRUB_KEYS.has(key)) {
      continue;
    }
    out[key] = scrubCloneInternal(entry, seen);
  }
  return out;
}

/**
 * Returns a deep-cloned copy of `payload` with all PII and sensitive
 * financial fields stripped at every depth. Optionally runs an injected
 * server-side scrubber (e.g. `scrubObject` / `scrubParcelData`) as an
 * additional defense-in-depth pass.
 */
export function scrubPayloadForLlm<T>(
  payload: T,
  customScrubber?: AgentPayloadScrubber
): T {
  const scrubbed = scrubCloneInternal(payload, new WeakSet<object>()) as T;
  if (customScrubber) {
    return customScrubber(scrubbed);
  }
  return scrubbed;
}
