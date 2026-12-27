/**
 * ============================================================
 * FILE: src/server/ai/geminiGateway.ts
 * PURPOSE:
 *   Shared server-side Gemini gateway helper wrapping all
 *   `ai.models.generateContent` invocations across Express routes.
 *   Centralizes strict model allowlisting, input bounds validation,
 *   output token ceilings, and fail-closed daily tenant quota enforcement
 *   so per-route security controls cannot drift.
 *
 * RESPONSIBILITIES:
 *   - Enforce explicit client-selectable and server-approved model allowlists
 *   - Validate bounded `systemInstruction` and `activeLayerIds` inputs
 *   - Guarantee a positive `maxOutputTokens` ceiling on every Gemini call
 *     (including when thinking is enabled)
 *   - Run fail-closed `checkTenantQuota` before billed calls and
 *     `recordTenantQuotaCall` afterward
 *   - Wrap `@google/genai` `ai.models.generateContent` behind one audited call site
 *
 * ARCHITECTURE ROLE:
 *   Shared server-side AI control plane consumed by `src/server/routes/geminiRoutes.ts`
 *   (`POST /api/gemini`, `POST /api/spatial-analyze`) and `server.ts` (`POST /api/gisAgent`).
 *
 * KEY ELEMENTS:
 *   - CLIENT_ALLOWED_GEMINI_MODELS, SERVER_ALLOWED_GEMINI_MODELS
 *   - MAX_SYSTEM_INSTRUCTION_LENGTH, MAX_ACTIVE_LAYER_IDS, MAX_ACTIVE_LAYER_ID_LENGTH
 *   - DEFAULT_MAX_OUTPUT_TOKENS, THINKING_MAX_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS_CEILING
 *   - validateClientModel, validateSystemInstruction, validateActiveLayerIds
 *   - enforceOutputTokenCeiling, enforceTenantQuotaGate, recordTenantQuotaUsage
 *   - generateContentViaGateway
 *
 * DEPENDENCIES:
 *   - firebase-admin/firestore (FieldValue, Firestore)
 *   - @google/genai (dynamic import)
 *   - ../quota/tenantQuotaGuard.ts
 *
 * DATA FLOW:
 *   Input: Route-validated request parameters, tenantId, Firestore handle, API key.
 *   Output: Structured validation/quota decisions or Gemini GenerateContent response.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created shared gateway helper to eliminate per-route Gemini
 *     allowlist, input-bound, token-cap, and tenant-quota drift.
 *
 * AI AGENT NOTES:
 *   - Never widen CLIENT_ALLOWED_GEMINI_MODELS without security review.
 *   - Never delete `maxOutputTokens` when `thinkingConfig` is set.
 *   - Never log raw user prompts or PII in error paths.
 * ============================================================
 */

import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import {
  checkTenantQuota,
  recordTenantQuotaCall,
  QUOTA_RESPONSES,
} from '../quota/tenantQuotaGuard.ts';

/** Default model when client omits `payload.model`. */
export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

/** Models a client is allowed to explicitly request via `payload.model`. */
export const CLIENT_ALLOWED_GEMINI_MODELS: ReadonlySet<string> = new Set([
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3-flash-preview',
]);

/** Full set of server-approved models that the gateway will ever forward to Gemini. */
export const SERVER_ALLOWED_GEMINI_MODELS: ReadonlySet<string> = new Set([
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3-flash-preview',
  'gemini-3.5-flash',
  'gemini-3.1-pro-preview',
]);

export const MAX_SYSTEM_INSTRUCTION_LENGTH = 2000;
export const MAX_ACTIVE_LAYER_IDS = 32;
export const MAX_ACTIVE_LAYER_ID_LENGTH = 64;

export const DEFAULT_MAX_OUTPUT_TOKENS = 2048;
export const THINKING_MAX_OUTPUT_TOKENS = 4096;
export const MAX_OUTPUT_TOKENS_CEILING = 4096;

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  error?: string;
}

/**
 * Validate client-supplied `payload.model` against the explicit allowlist.
 * Undefined or empty string defaults to `DEFAULT_GEMINI_MODEL`.
 */
export function validateClientModel(model: unknown): ValidationResult<string> {
  if (model === undefined || model === null || model === '') {
    return { ok: true, value: DEFAULT_GEMINI_MODEL };
  }
  if (typeof model !== 'string') {
    return { ok: false, error: 'Invalid model: must be a string from the allowed model list.' };
  }
  const trimmed = model.trim();
  if (!CLIENT_ALLOWED_GEMINI_MODELS.has(trimmed)) {
    return { ok: false, error: 'Invalid model: requested model is not permitted.' };
  }
  return { ok: true, value: trimmed };
}

/**
 * Validate client-supplied `payload.systemInstruction` length and type.
 */
export function validateSystemInstruction(
  systemInstruction: unknown,
): ValidationResult<string | null> {
  if (systemInstruction === undefined || systemInstruction === null) {
    return { ok: true, value: null };
  }
  if (typeof systemInstruction !== 'string') {
    return {
      ok: false,
      error: `Invalid systemInstruction: must be a string <= ${MAX_SYSTEM_INSTRUCTION_LENGTH} chars.`,
    };
  }
  if (systemInstruction.length > MAX_SYSTEM_INSTRUCTION_LENGTH) {
    return {
      ok: false,
      error: `System instruction must be a string <= ${MAX_SYSTEM_INSTRUCTION_LENGTH} chars.`,
    };
  }
  return { ok: true, value: systemInstruction };
}

/**
 * Validate `activeLayerIds` array type, count, and per-item length.
 */
export function validateActiveLayerIds(activeLayerIds: unknown): ValidationResult<string[]> {
  if (activeLayerIds === undefined || activeLayerIds === null) {
    return { ok: true, value: [] };
  }
  if (!Array.isArray(activeLayerIds) || activeLayerIds.some((s) => typeof s !== 'string')) {
    return { ok: false, error: 'Invalid payload: activeLayerIds must be an array of strings' };
  }
  if (activeLayerIds.length > MAX_ACTIVE_LAYER_IDS) {
    return {
      ok: false,
      error: `Invalid payload: activeLayerIds must contain at most ${MAX_ACTIVE_LAYER_IDS} items.`,
    };
  }
  if (activeLayerIds.some((s) => s.length > MAX_ACTIVE_LAYER_ID_LENGTH)) {
    return {
      ok: false,
      error: `Invalid payload: each activeLayerIds item must be <= ${MAX_ACTIVE_LAYER_ID_LENGTH} chars.`,
    };
  }
  return { ok: true, value: activeLayerIds };
}

/**
 * Ensure every Gemini config carries a positive, bounded `maxOutputTokens` ceiling,
 * even when thinking is enabled.
 */
export function enforceOutputTokenCeiling(
  config: Record<string, unknown> = {},
  options: { thinkingEnabled?: boolean; defaultMaxOutputTokens?: number } = {},
): Record<string, unknown> {
  const nextConfig: Record<string, unknown> = { ...config };
  const fallbackCap = options.thinkingEnabled
    ? THINKING_MAX_OUTPUT_TOKENS
    : (options.defaultMaxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS);

  const requested = nextConfig.maxOutputTokens;
  const resolvedCap =
    typeof requested === 'number' && Number.isFinite(requested) && requested > 0
      ? Math.min(Math.floor(requested), MAX_OUTPUT_TOKENS_CEILING)
      : Math.min(Math.max(1, Math.floor(fallbackCap)), MAX_OUTPUT_TOKENS_CEILING);

  nextConfig.maxOutputTokens = resolvedCap;
  return nextConfig;
}

/** Compose the canonical UTC-day quota document key for a tenant. */
export function buildDailyQuotaKey(tenantId: string): string {
  const today = new Date().toISOString().split('T')[0];
  return `${tenantId}_${today}`;
}

export interface TenantQuotaGateDecision {
  allowed: boolean;
  quotaKey?: string;
  status?: 429 | 503;
  body?: Record<string, unknown>;
}

/**
 * Fail-closed tenant quota check before any billed Gemini call.
 * Returns 503 if Firestore is missing, unreachable, or throws; 429 if at/past daily limit.
 */
export async function enforceTenantQuotaGate(
  db: Firestore | null,
  tenantId: string,
): Promise<TenantQuotaGateDecision> {
  const quotaKey = buildDailyQuotaKey(tenantId);
  if (!db) {
    console.error('[QUOTA] Firestore unavailable at quota gate (fail closed)');
    return {
      allowed: false,
      status: 503,
      body: { ...QUOTA_RESPONSES.lookupUnavailable },
    };
  }
  try {
    const quota = await checkTenantQuota(db, tenantId, quotaKey);
    if (quota.status === 'unavailable') {
      console.error('[QUOTA] tenant quota lookup failed (fail closed):', quota.reason);
      return {
        allowed: false,
        status: 503,
        body: { ...QUOTA_RESPONSES.lookupUnavailable },
      };
    }
    if (quota.status === 'exceeded') {
      return {
        allowed: false,
        status: 429,
        body: QUOTA_RESPONSES.exceeded(quota.used, quota.limit),
      };
    }
    return { allowed: true, quotaKey };
  } catch (err) {
    console.error('[QUOTA] unexpected quota-gate error (fail closed):', err);
    return {
      allowed: false,
      status: 503,
      body: { ...QUOTA_RESPONSES.lookupUnavailable },
    };
  }
}

/**
 * Durable post-call tenant quota increment. Returns false if the write fails.
 */
export async function recordTenantQuotaUsage(
  db: Firestore | null,
  tenantId: string,
  quotaKey: string,
): Promise<boolean> {
  if (!db) return false;
  return recordTenantQuotaCall(db, tenantId, quotaKey, (n) => FieldValue.increment(n));
}

export interface GatewayGenerateContentParams {
  apiKey: string;
  model: string;
  contents: unknown;
  config?: Record<string, unknown>;
  thinkingEnabled?: boolean;
  defaultMaxOutputTokens?: number;
  userAgent?: string;
}

export interface GatewayGenerateContentResult {
  text?: string;
}

/**
 * Shared server-side wrapper around `ai.models.generateContent`.
 * Enforces the server model allowlist and positive `maxOutputTokens` ceiling
 * before forwarding the request to `@google/genai`.
 */
export async function generateContentViaGateway(
  params: GatewayGenerateContentParams,
): Promise<GatewayGenerateContentResult> {
  if (!SERVER_ALLOWED_GEMINI_MODELS.has(params.model)) {
    throw new Error(`Disallowed Gemini model requested at gateway: ${params.model}`);
  }

  const boundedConfig = enforceOutputTokenCeiling(params.config ?? {}, {
    thinkingEnabled: params.thinkingEnabled,
    defaultMaxOutputTokens: params.defaultMaxOutputTokens,
  });

  const { GoogleGenAI } = await import('@google/genai');
  const ai = new GoogleGenAI({
    apiKey: params.apiKey,
    httpOptions: {
      headers: {
        'User-Agent': params.userAgent ?? 'aistudio-build',
      },
    },
  });

  return ai.models.generateContent({
    model: params.model,
    contents: params.contents as Parameters<typeof ai.models.generateContent>[0]['contents'],
    config: boundedConfig as Parameters<typeof ai.models.generateContent>[0]['config'],
  });
}
