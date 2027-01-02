/**
 * ============================================================
 * FILE: functions/src/matchLogTriageAndWebhook.ts
 * PURPOSE:
 *   Asynchronous Firestore creation trigger on `match_logs/{logId}`
 *   that classifies newly detected watchlist alerts with Gemini AI
 *   (risk tier, plain-language impact summary, suggested due-diligence
 *   prompt) and dispatches a single bounded-timeout HTTPS webhook
 *   notification (Slack or generic JSON) when the alert meets the
 *   watchlist's configured risk threshold.
 *
 * RESPONSIBILITIES:
 *   - Export `onMatchLogCreated` (`onDocumentCreated('match_logs/{logId}')`)
 *   - Invoke `@google/genai` with `GEMINI_API_KEY` and a bounded timeout
 *     to classify alerts as HIGH, MEDIUM, LOW, or INFO
 *   - Fall back gracefully on Gemini errors, timeouts, or missing API key,
 *     preserving `changeSummary` and recording `triageStatus: 'fallback'`
 *   - Enforce SSRF protections on webhook URLs (HTTPS-only, public hosts,
 *     private/loopback/link-local IPv4 & IPv6 blocking, DNS resolution check,
 *     and manual redirect rejection)
 *   - Verify watchlist ownership (`ownerUid`) before dispatching webhooks
 *   - Record triage fields and webhook delivery status on `match_logs/{logId}`
 *
 * ARCHITECTURE ROLE:
 *   Async post-creation pipeline decoupled from `spatialMonitoringCore.ts`
 *   and `scheduledSpatialMonitoringAgent` so register polling remains fast.
 *   Re-exported from `functions/src/index.ts` for deployment.
 *
 * KEY ELEMENTS:
 *   - onMatchLogCreated — Firestore onDocumentCreated trigger
 *   - processMatchLogCreated — testable orchestrator with injectable deps
 *   - validateWebhookUrl, isPrivateOrReservedIp — SSRF guardrails
 *   - parseGeminiTriageResponse, buildFallbackTriage, meetsRiskThreshold
 *   - buildWebhookPayload — Slack Block Kit & generic JSON formatters
 *
 * DEPENDENCIES:
 *   - firebase-functions/v2/firestore (`onDocumentCreated`)
 *   - @google/genai (`GoogleGenAI`)
 *   - node:dns/promises (`lookup`)
 *   - node:net (`isIP`)
 *   - ./admin (`getAdminDb`)
 *
 * DATA FLOW:
 *   Input:
 *     Newly created `match_logs/{logId}` document + owner's `watchlists/{watchlistId}`
 *   Output:
 *     Firestore update on `match_logs/{logId}` with riskTier, aiImpactSummary,
 *     suggestedPrompt, triageStatus, and webhookDeliveryStatus; optional single
 *     HTTPS POST to the configured Slack or JSON webhook endpoint.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial implementation of async AI alert triage, SSRF-safe
 *     webhook delivery, and fallback handling.
 *
 * AI AGENT NOTES:
 *   - Never call this synchronously from `spatialMonitoringCore.ts` or
 *     `scheduledSpatialMonitoringAgent`.
 *   - Always scrub potential PII before sending alert text to Gemini.
 *   - Never log raw webhook URLs with tokens or GEMINI_API_KEY.
 * ============================================================
 */
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { GoogleGenAI } from '@google/genai';
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { getAdminDb } from './admin';

export type AlertRiskTier = 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';
export type AlertTriageStatus = 'completed' | 'fallback';
export type WebhookChannelFormat = 'slack' | 'json';
export type WebhookDeliveryStatus = 'sent' | 'skipped' | 'failed';

export interface WatchlistWebhookConfig {
  enabled: boolean;
  url: string;
  format: WebhookChannelFormat;
  minRiskTier: AlertRiskTier;
}

export interface TriageResult {
  riskTier: AlertRiskTier;
  aiImpactSummary: string;
  suggestedPrompt: string;
  triageStatus: AlertTriageStatus;
  triageError?: string;
}

export interface MatchLogTriageUpdate {
  riskTier: AlertRiskTier;
  aiImpactSummary: string;
  suggestedPrompt: string;
  triageStatus: AlertTriageStatus;
  triagedAt: string;
  triageError?: string;
  webhookDeliveryStatus?: WebhookDeliveryStatus;
  webhookDeliveredAt?: string;
  webhookDeliveryError?: string;
  webhookHttpStatus?: number;
}

export interface MatchLogTriageDeps {
  generateTriageContent: (prompt: string, timeoutMs: number) => Promise<string | undefined>;
  getWatchlistDoc: (watchlistId: string) => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
  updateMatchLog: (logId: string, update: Record<string, unknown>) => Promise<void>;
  resolveHostAddresses: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
  fetchFn: typeof fetch;
  nowIso: () => string;
  geminiTimeoutMs?: number;
  webhookTimeoutMs?: number;
}

export const GEMINI_TRIAGE_TIMEOUT_MS = 12_000;
export const WEBHOOK_DELIVERY_TIMEOUT_MS = 8_000;
const MAX_SUMMARY_LENGTH = 400;
const MAX_PROMPT_LENGTH = 500;
const MAX_ERROR_LENGTH = 240;

const RISK_TIER_RANK: Record<AlertRiskTier, number> = {
  HIGH: 4,
  MEDIUM: 3,
  LOW: 2,
  INFO: 1,
};

const VALID_RISK_TIERS = new Set<string>(['HIGH', 'MEDIUM', 'LOW', 'INFO']);

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

export function normalizeRiskTier(value: unknown): AlertRiskTier | null {
  if (typeof value !== 'string') return null;
  const upper = value.trim().toUpperCase();
  if (VALID_RISK_TIERS.has(upper)) {
    return upper as AlertRiskTier;
  }
  return null;
}

export function meetsRiskThreshold(alertTier: AlertRiskTier, minTier: AlertRiskTier): boolean {
  return RISK_TIER_RANK[alertTier] >= RISK_TIER_RANK[minTier];
}

function stripControlChars(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (
      (code >= 0x00 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0x7f
    ) {
      continue;
    }
    out += value[i];
  }
  return out;
}

/**
 * Scrubs potential PII (email addresses, phone numbers, South African ID numbers)
 * and control characters before sending alert context to Gemini.
 */
export function scrubTriageText(input: string, maxLength = 600): string {
  const cleaned = stripControlChars(input)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/\b(?:\+?27|0)[1-9][0-9\s-]{7,11}\b/g, '[REDACTED_PHONE]')
    .replace(/\b\d{13}\b/g, '[REDACTED_ID]')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, maxLength - 3)}...`;
}

function formatRegisterForPrompt(sourceRegister?: string): string {
  switch (sourceRegister) {
    case 'building_plans':
      return 'Building Plan Approvals';
    case 'hpoz_gazette':
      return 'HPOZ Heritage Gazettes';
    case 'coct_property_zoning':
    case 'zoning':
      return 'Property & Zoning';
    case 'erf_valuations':
      return 'ERF Valuations';
    default:
      return sourceRegister ? scrubTriageText(sourceRegister, 80) : 'Property Watchlist';
  }
}

export function buildTriagePrompt(matchLog: Record<string, unknown>): string {
  const erfNumber = scrubTriageText(String(matchLog.erfNumber || 'Unknown'), 60);
  const allotmentArea = scrubTriageText(String(matchLog.allotmentArea || 'Cape Town'), 120);
  const registerLabel = formatRegisterForPrompt(
    typeof matchLog.sourceRegister === 'string' ? matchLog.sourceRegister : undefined
  );
  const changeSummary =
    typeof matchLog.changeSummary === 'string' && matchLog.changeSummary.trim()
      ? scrubTriageText(matchLog.changeSummary, 600)
      : 'New matching property record detected.';

  return [
    'You are a Cape Town urban planning and property due-diligence analyst.',
    'Classify the following municipal property alert and respond ONLY with a valid JSON object matching this exact schema:',
    '{"riskTier":"HIGH|MEDIUM|LOW|INFO","impactSummary":"concise 1-2 sentence plain-language impact summary","suggestedPrompt":"concise due-diligence question for the GIS analyst agent"}',
    '',
    'Risk tier rubric:',
    '- HIGH: Zoning/land-use change, heritage (HPOZ) gazette restriction, major departure/building plan approval affecting development rights, or large valuation shift.',
    '- MEDIUM: Moderate regulatory, building plan, or valuation update warranting analyst review.',
    '- LOW: Minor administrative or attribute change with limited planning impact.',
    '- INFO: Informational baseline match or routine record update.',
    '',
    `ERF Number: ${erfNumber}`,
    `Allotment Area: ${allotmentArea}`,
    `Register: ${registerLabel}`,
    `Detected Change: ${changeSummary}`,
  ].join('\n');
}

export function parseGeminiTriageResponse(rawText: string | undefined): TriageResult | null {
  if (!rawText || typeof rawText !== 'string') return null;
  let candidate = rawText.trim();
  if (candidate.startsWith('```')) {
    candidate = candidate.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  const riskTier = normalizeRiskTier(obj.riskTier);
  const rawSummary = typeof obj.impactSummary === 'string' ? stripControlChars(obj.impactSummary).trim() : '';
  const rawPrompt = typeof obj.suggestedPrompt === 'string' ? stripControlChars(obj.suggestedPrompt).trim() : '';

  if (!riskTier || !rawSummary || !rawPrompt) {
    return null;
  }

  return {
    riskTier,
    aiImpactSummary: rawSummary.slice(0, MAX_SUMMARY_LENGTH),
    suggestedPrompt: rawPrompt.slice(0, MAX_PROMPT_LENGTH),
    triageStatus: 'completed',
  };
}

export function buildFallbackTriage(
  matchLog: Record<string, unknown>,
  errorReason: string
): TriageResult {
  const erfNumber = scrubTriageText(String(matchLog.erfNumber || 'Unknown'), 60);
  const allotmentArea = scrubTriageText(String(matchLog.allotmentArea || 'Cape Town'), 120);
  const sourceRegister = typeof matchLog.sourceRegister === 'string' ? matchLog.sourceRegister : '';
  const registerLabel = formatRegisterForPrompt(sourceRegister || undefined);
  const rawChange =
    typeof matchLog.changeSummary === 'string' && matchLog.changeSummary.trim()
      ? scrubTriageText(matchLog.changeSummary, 220)
      : '';

  const fallbackTier: AlertRiskTier =
    sourceRegister === 'coct_property_zoning' ||
    sourceRegister === 'zoning' ||
    sourceRegister === 'hpoz_gazette' ||
    sourceRegister === 'building_plans'
      ? 'MEDIUM'
      : 'INFO';

  const aiImpactSummary = rawChange
    ? `${registerLabel} update detected on ERF ${erfNumber} (${allotmentArea}): ${rawChange}`.slice(
        0,
        MAX_SUMMARY_LENGTH
      )
    : `${registerLabel} match detected on ERF ${erfNumber} in ${allotmentArea}. Review the parcel record for planning impact.`.slice(
        0,
        MAX_SUMMARY_LENGTH
      );

  const suggestedPrompt = (
    rawChange
      ? `Run a planning and regulatory due-diligence check on ERF ${erfNumber} in ${allotmentArea} regarding this ${registerLabel} change: ${rawChange}`
      : `Run a planning, zoning, and valuation due-diligence check on ERF ${erfNumber} in ${allotmentArea}.`
  ).slice(0, MAX_PROMPT_LENGTH);

  return {
    riskTier: fallbackTier,
    aiImpactSummary,
    suggestedPrompt,
    triageStatus: 'fallback',
    triageError: stripControlChars(errorReason).trim().slice(0, MAX_ERROR_LENGTH) || 'AI triage unavailable',
  };
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return true;
  const octets = parts.map((p) => Number(p));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = octets;

  if (a === 0) return true; // 0.0.0.0/8 (this network)
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && octets[2] === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && octets[2] === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmark)
  if (a === 198 && b === 51 && octets[2] === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && octets[2] === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return false;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const normalized = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const version = isIP(normalized);
  if (version === 4) {
    return isPrivateOrReservedIpv4(normalized);
  }
  if (version === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    // IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice('::ffff:'.length);
      if (isIP(mapped) === 4) {
        return isPrivateOrReservedIpv4(mapped);
      }
      const hexParts = mapped.split(':');
      if (hexParts.length === 2) {
        const hi = Number.parseInt(hexParts[0], 16);
        const lo = Number.parseInt(hexParts[1], 16);
        if (Number.isFinite(hi) && Number.isFinite(lo)) {
          const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isPrivateOrReservedIpv4(ipv4);
        }
      }
      return true;
    }
    // Unique local (fc00::/7 -> fc.. or fd..)
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    // Link-local (fe80::/10 -> fe80..febf)
    if (/^fe[89ab]/i.test(normalized)) return true;
    // Multicast (ff00::/8)
    if (normalized.startsWith('ff')) return true;
    return false;
  }
  return true;
}

export function validateWebhookUrl(rawUrl: string): { valid: boolean; url?: URL; error?: string } {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) {
    return { valid: false, error: 'Webhook URL is required.' };
  }
  if (trimmed.length > 2048) {
    return { valid: false, error: 'Webhook URL is too long.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Enter a valid HTTPS webhook URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, error: 'Webhook URL must use HTTPS.' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Webhook URL must not include embedded credentials.' };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  const bareHost = hostname.replace(/^\[|\]$/g, '');
  if (!bareHost) {
    return { valid: false, error: 'Webhook URL must include a valid public host.' };
  }

  if (
    BLOCKED_HOSTNAMES.has(bareHost) ||
    bareHost.endsWith('.localhost') ||
    bareHost.endsWith('.local') ||
    bareHost.endsWith('.internal')
  ) {
    return { valid: false, error: 'Webhook URL must target a public host.' };
  }

  const ipVersion = isIP(bareHost);
  if (ipVersion !== 0) {
    if (isPrivateOrReservedIp(bareHost)) {
      return { valid: false, error: 'Webhook URL cannot target private or link-local IP addresses.' };
    }
    return { valid: true, url: parsed };
  }

  if (!bareHost.includes('.')) {
    return { valid: false, error: 'Webhook URL must use a public domain name.' };
  }

  return { valid: true, url: parsed };
}

export interface WebhookPayloadContext {
  matchLogId: string;
  watchlistId: string;
  watchlistName: string;
  erfNumber: string;
  allotmentArea: string;
  sourceRegister?: string;
  changeSummary?: string;
  matchedAt: string;
  retrievedAt?: string;
  triage: TriageResult;
}

export function buildWebhookPayload(
  format: WebhookChannelFormat,
  ctx: WebhookPayloadContext
): Record<string, unknown> {
  const registerLabel = formatRegisterForPrompt(ctx.sourceRegister);

  if (format === 'slack') {
    const headline = `[${ctx.triage.riskTier}] ERF ${ctx.erfNumber} (${ctx.allotmentArea}) — ${ctx.watchlistName}`;
    return {
      text: `${headline}: ${ctx.triage.aiImpactSummary}`,
      blocks: [
        {
          type: 'header',
          text: {
            type: 'plain_text',
            text: headline.slice(0, 150),
            emoji: false,
          },
        },
        {
          type: 'section',
          fields: [
            { type: 'mrkdwn', text: `*Risk Tier:*\n${ctx.triage.riskTier}` },
            { type: 'mrkdwn', text: `*Register:*\n${registerLabel}` },
            { type: 'mrkdwn', text: `*Parcel:*\nERF ${ctx.erfNumber} (${ctx.allotmentArea})` },
            { type: 'mrkdwn', text: `*Watchlist:*\n${ctx.watchlistName}` },
          ],
        },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*AI Impact Summary*\n${ctx.triage.aiImpactSummary}`,
          },
        },
        ...(ctx.changeSummary
          ? [
              {
                type: 'context',
                elements: [
                  {
                    type: 'mrkdwn',
                    text: `Raw diff: ${scrubTriageText(ctx.changeSummary, 240)}`,
                  },
                ],
              },
            ]
          : []),
      ],
    };
  }

  return {
    event: 'capewise.watchlist.alert',
    matchLogId: ctx.matchLogId,
    watchlistId: ctx.watchlistId,
    watchlistName: ctx.watchlistName,
    erfNumber: ctx.erfNumber,
    allotmentArea: ctx.allotmentArea,
    sourceRegister: ctx.sourceRegister ?? null,
    registerLabel,
    matchedAt: ctx.matchedAt,
    retrievedAt: ctx.retrievedAt ?? null,
    riskTier: ctx.triage.riskTier,
    triageStatus: ctx.triage.triageStatus,
    aiImpactSummary: ctx.triage.aiImpactSummary,
    suggestedPrompt: ctx.triage.suggestedPrompt,
    changeSummary: ctx.changeSummary ?? null,
  };
}

function parseWatchlistWebhookConfig(raw: unknown): WatchlistWebhookConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.enabled !== true) return null;
  const url = typeof obj.url === 'string' ? obj.url.trim() : '';
  const format: WebhookChannelFormat = obj.format === 'slack' ? 'slack' : 'json';
  const minRiskTier = normalizeRiskTier(obj.minRiskTier) ?? 'MEDIUM';
  return { enabled: true, url, format, minRiskTier };
}

async function runWithTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function getDefaultDeps(): MatchLogTriageDeps {
  const db = getAdminDb();
  return {
    generateTriageContent: async (prompt: string, timeoutMs: number) => {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        throw new Error('GEMINI_API_KEY environment variable is not set');
      }
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
      const result = await runWithTimeout(
        ai.models.generateContent({
          model: 'gemini-3-flash-preview',
          contents: prompt,
        }),
        timeoutMs,
        'Gemini alert triage'
      );
      return result.text;
    },
    getWatchlistDoc: async (watchlistId: string) => {
      const snap = await db.collection('watchlists').doc(watchlistId).get();
      return {
        exists: snap.exists,
        data: () => snap.data() as Record<string, unknown> | undefined,
      };
    },
    updateMatchLog: async (logId: string, update: Record<string, unknown>) => {
      await db.collection('match_logs').doc(logId).update(update);
    },
    resolveHostAddresses: async (hostname: string) => {
      const results = await dnsLookup(hostname, { all: true });
      return results.map((entry) => ({ address: entry.address, family: entry.family }));
    },
    fetchFn: fetch,
    nowIso: () => new Date().toISOString(),
  };
}

export async function processMatchLogCreated(
  logId: string,
  matchLogData: Record<string, unknown> | undefined,
  deps: MatchLogTriageDeps = getDefaultDeps()
): Promise<MatchLogTriageUpdate | null> {
  if (!matchLogData || typeof matchLogData !== 'object') {
    return null;
  }

  // Idempotency guard: avoid re-triaging or double-sending webhooks on retried deliveries
  if (matchLogData.triageStatus === 'completed' || matchLogData.triageStatus === 'fallback') {
    return null;
  }

  const geminiTimeoutMs = deps.geminiTimeoutMs ?? GEMINI_TRIAGE_TIMEOUT_MS;
  const webhookTimeoutMs = deps.webhookTimeoutMs ?? WEBHOOK_DELIVERY_TIMEOUT_MS;
  const prompt = buildTriagePrompt(matchLogData);

  let triage: TriageResult;
  try {
    const rawResponse = await runWithTimeout(
      deps.generateTriageContent(prompt, geminiTimeoutMs),
      geminiTimeoutMs,
      'Gemini alert triage'
    );
    const parsed = parseGeminiTriageResponse(rawResponse);
    if (parsed) {
      triage = parsed;
    } else {
      triage = buildFallbackTriage(matchLogData, 'AI triage returned an unrecognized response format');
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'AI triage request failed';
    triage = buildFallbackTriage(matchLogData, msg);
  }

  const update: MatchLogTriageUpdate = {
    riskTier: triage.riskTier,
    aiImpactSummary: triage.aiImpactSummary,
    suggestedPrompt: triage.suggestedPrompt,
    triageStatus: triage.triageStatus,
    triagedAt: deps.nowIso(),
    ...(triage.triageError ? { triageError: triage.triageError } : {}),
  };

  // Evaluate watchlist webhook configuration
  const watchlistId = typeof matchLogData.watchlistId === 'string' ? matchLogData.watchlistId.trim() : '';
  const matchOwnerUid = typeof matchLogData.ownerUid === 'string' ? matchLogData.ownerUid.trim() : '';

  if (watchlistId && matchOwnerUid) {
    try {
      const watchlistSnap = await deps.getWatchlistDoc(watchlistId);
      const watchlistData = watchlistSnap.exists ? watchlistSnap.data() : undefined;
      const watchlistOwnerUid =
        typeof watchlistData?.ownerUid === 'string' ? watchlistData.ownerUid.trim() : '';

      // Fail closed on owner mismatch
      if (watchlistData && watchlistOwnerUid === matchOwnerUid && watchlistData.alertsEnabled !== false) {
        const webhookConfig = parseWatchlistWebhookConfig(watchlistData.webhookConfig);
        if (webhookConfig) {
          if (!meetsRiskThreshold(triage.riskTier, webhookConfig.minRiskTier)) {
            update.webhookDeliveryStatus = 'skipped';
          } else {
            const urlCheck = validateWebhookUrl(webhookConfig.url);
            if (!urlCheck.valid || !urlCheck.url) {
              update.webhookDeliveryStatus = 'failed';
              update.webhookDeliveryError = urlCheck.error || 'Invalid webhook URL.';
            } else {
              const hostname = urlCheck.url.hostname.replace(/^\[|\]$/g, '');
              let ssrfBlockedReason: string | null = null;

              if (isIP(hostname) === 0) {
                try {
                  const addresses = await deps.resolveHostAddresses(hostname);
                  if (!addresses || addresses.length === 0) {
                    ssrfBlockedReason = 'Webhook host did not resolve to any IP address.';
                  } else if (addresses.some((addr) => isPrivateOrReservedIp(addr.address))) {
                    ssrfBlockedReason = 'Webhook host resolved to a private or link-local IP address.';
                  }
                } catch {
                  ssrfBlockedReason = 'Webhook host DNS resolution failed.';
                }
              }

              if (ssrfBlockedReason) {
                update.webhookDeliveryStatus = 'failed';
                update.webhookDeliveryError = ssrfBlockedReason;
              } else {
                const payload = buildWebhookPayload(webhookConfig.format, {
                  matchLogId: logId,
                  watchlistId,
                  watchlistName:
                    typeof watchlistData.name === 'string' && watchlistData.name.trim()
                      ? watchlistData.name.trim()
                      : 'Watchlist',
                  erfNumber: String(matchLogData.erfNumber || 'Unknown'),
                  allotmentArea: String(matchLogData.allotmentArea || 'Cape Town'),
                  sourceRegister:
                    typeof matchLogData.sourceRegister === 'string'
                      ? matchLogData.sourceRegister
                      : undefined,
                  changeSummary:
                    typeof matchLogData.changeSummary === 'string'
                      ? matchLogData.changeSummary
                      : undefined,
                  matchedAt:
                    typeof matchLogData.matchedAt === 'string'
                      ? matchLogData.matchedAt
                      : deps.nowIso(),
                  retrievedAt:
                    typeof matchLogData.retrievedAt === 'string'
                      ? matchLogData.retrievedAt
                      : undefined,
                  triage,
                });

                const controller = new AbortController();
                const timer = setTimeout(() => controller.abort(), webhookTimeoutMs);
                try {
                  const response = await deps.fetchFn(urlCheck.url.toString(), {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      'User-Agent': 'CapeWise-Alert-Dispatcher/1.0',
                    },
                    body: JSON.stringify(payload),
                    redirect: 'manual',
                    signal: controller.signal,
                  });

                  update.webhookHttpStatus = response.status;
                  if (response.status >= 200 && response.status < 300) {
                    update.webhookDeliveryStatus = 'sent';
                    update.webhookDeliveredAt = deps.nowIso();
                  } else if (response.status >= 300 && response.status < 400) {
                    update.webhookDeliveryStatus = 'failed';
                    update.webhookDeliveryError = `Webhook endpoint attempted redirect (HTTP ${response.status}).`;
                  } else {
                    update.webhookDeliveryStatus = 'failed';
                    update.webhookDeliveryError = `Webhook endpoint returned HTTP ${response.status}.`;
                  }
                } catch (err: unknown) {
                  update.webhookDeliveryStatus = 'failed';
                  const isAbort = err instanceof Error && err.name === 'AbortError';
                  update.webhookDeliveryError = isAbort
                    ? `Webhook request timed out after ${webhookTimeoutMs}ms.`
                    : stripControlChars(
                        err instanceof Error ? err.message : 'Webhook request failed.'
                      ).slice(0, MAX_ERROR_LENGTH);
                } finally {
                  clearTimeout(timer);
                }
              }
            }
          }
        }
      }
    } catch (err: unknown) {
      update.webhookDeliveryStatus = 'failed';
      update.webhookDeliveryError = stripControlChars(
        err instanceof Error ? err.message : 'Failed to load watchlist webhook settings.'
      ).slice(0, MAX_ERROR_LENGTH);
    }
  }

  // Persist triage and delivery status without overwriting changeSummary
  await deps.updateMatchLog(logId, update as unknown as Record<string, unknown>);
  return update;
}

export const onMatchLogCreated = onDocumentCreated('match_logs/{logId}', async (event) => {
  const snap = event.data;
  if (!snap) return;
  const logId = event.params.logId;
  await processMatchLogCreated(logId, snap.data() as Record<string, unknown> | undefined);
});
