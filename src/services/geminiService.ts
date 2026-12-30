/**
 * ============================================================
 * FILE: src/services/geminiService.ts
 * PURPOSE:
 *   Client-side wrapper around the Gemini urban-intelligence engine. It
 *   provides natural-language -> spatial-filter parsing, market-chat
 *   streaming, parcel insight generation, and report generation, routing
 *   requests through the /api/gemini server proxy (server.ts) with a
 *   local deterministic engine and Firebase AI Logic SDK as alternates.
 *
 * RESPONSIBILITIES:
 *   - Scrub PII (owner name/type/category/id) from parcels before any
 *     payload reaches an LLM.
 *   - Parse natural-language spatial queries into strict SpatialQueryFilters.
 *   - Stream conversational market-analysis responses (proxy and local
 *     deterministic fallback variants).
 *   - Generate generic text insights and advanced executive reports.
 *   - Stream parcel investment-insight summaries, optionally via the
 *     on-device Firebase AI Logic SDK with proxy fallback.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by the analyst UI (search bars, chat panels, parcel
 *   inspectors) as the single gateway to AI capabilities. It never talks
 *   to Gemini directly; all provider calls go through the /api/gemini
 *   Express endpoint served by server.ts, except the optional
 *   firebase-ai path which uses the Firebase AI Logic SDK from
 *   src/lib/firebaseAi.ts.
 *
 * KEY ELEMENTS:
 *   - SpatialQueryFilters: typed output contract for parseSpatialQuery.
 *   - geminiService.scrubParcelData: PII stripping guard.
 *   - geminiService.parseSpatialQuery: NL -> JSON filter parsing.
 *   - geminiService.streamMarketChat / streamLocalMarketChat: market
 *     chatter with proxy vs local-engine backends.
 *   - geminiService.generateText / generateAdvancedReport: one-shot text.
 *   - geminiService.streamParcelInsights / streamLocalParcelInsights:
 *     parcel insight streaming (firebase-ai or proxy path).
 *
 * DEPENDENCIES:
 *   - @/types/domain (ParcelRecord type)
 *   - @/lib/firebase (auth.currentUser.getIdToken for chat/insights Bearer)
 *   - @/lib/firebaseAi (firebaseAi, AiProvider)
 *   - /api/gemini server proxy endpoint (server.ts) via fetch
 *
 * DATA FLOW:
 *   Input:
 *     User queries, viewportStats, scrubbed ParcelRecord parcels, valuation/
 *     risk/solar/elevation context objects, provider option flags.
 *   Output:
 *     Promise<string | null> texts, async-generator token streams, or
 *     SpatialQueryFilters | null; quota exhaustion surfaces as null or a
 *     quota-warning message.
 *
 * CHANGE NOTES:
 *   - HTTP 429 or isQuotaExceeded is treated as a silent/null failure for
 *     the parser but a user-facing quota warning for chat/insights.
 *   - streamParcelInsights tries firebase-ai first only when
 *     opts.provider === 'firebase-ai', then falls through to the proxy.
 *   - All fetch payloads are keyed by `action` ('parseQuery' | 'chat' |
 *     'insights') — the server routes on this field.
 *   - Typography audit: corrected local deterministic engine string.
 *   - 2026-09-14 (TD-1): chat/insights proxy paths forward the Firebase ID
 *     token (Authorization Bearer); guests/401 degrade to local fallbacks
 *     (chat/parcel) or null (text/report); parseQuery stays public.
 *   - 2026-12-25: Added optional AbortSignal parameter to streamMarketChat
 *     and streamLocalMarketChat for safe client-side cancellation.
 *   - 2026-12-29: Added optional onErrorStatus callback to generateText so
 *     callers can distinguish 401/auth, 429/quota, and proxy unavailability
 *     while preserving null-return semantics.
 *
 * AI AGENT NOTES:
 *   - Never send raw owner fields to the proxy: always run scrubParcelData
 *     first.
 *   - Add new actions in lockstep with server.ts; the two sides share the
 *     `action` protocol contract.
 *   - streamLocal* generators are deterministic offline fallbacks — keep
 *     them dependency-free (no external calls).
 *   - Do not log full prompt payloads; they may contain derived context
 *     that is still sensitive.
 * ============================================================
 */

import type { ParcelRecord } from '@/types/domain';
import type {
  GeminiProxyRequest,
  GeminiProxyStreamFrame,
  GeminiProxyTextResponse,
} from '@/types/geminiProxy';
import {
  GEMINI_MAX_MESSAGE_LENGTH,
  GEMINI_MAX_PROMPT_LENGTH,
} from '@/types/geminiProxy';
import { auth } from '@/lib/firebase';
import { firebaseAi } from '@/lib/firebaseAi';
import type { AiProvider } from '@/lib/firebaseAi';
import {
  formatParcelCitation,
  formatSuburbCitation,
  MARKET_CHAT_CITATION_INSTRUCTION,
} from '@/utils/marketChatCitations';
import {
  buildBoundedMarketChatPrompt,
  computeViewportAggregates,
  extractErfNumber,
  extractParcelId,
  extractSuburbName,
  extractValuationZar,
  scrubParcelProperties,
  type CategoryCount,
  type ValuationSummary,
} from '@/utils/marketChatViewport';

const SYSTEM_INSTRUCTION = "You are a factual property analyst. Base all answers strictly on the provided JSON context. If the data is missing, state 'Insufficient data'. Do not guess property values. AI estimates must be clearly labeled: 'AI-generated insight based on available data.'";
const QUOTA_EXCEEDED_CHAT_MESSAGE = "⚠️ **AI Quota Exceeded**: The free tier of the Gemini API has a limit of 20 requests per minute. Please wait 60 seconds and try again.";

export type GeminiProxyCallResult =
  | { ok: true; text: string; raw: GeminiProxyTextResponse }
  | { ok: false; kind: 'unauthenticated'; status: 401; error?: string }
  | { ok: false; kind: 'quota'; status: 429; error: string }
  | { ok: false; kind: 'unavailable'; status: 503; error: string }
  | { ok: false; kind: 'validation'; status: 400; error: string }
  | { ok: false; kind: 'fallback'; status: number; warning?: string; error?: string }
  | { ok: false; kind: 'aborted'; status: 0 }
  | { ok: false; kind: 'error'; status: number; error: string };

export type GeminiProxyStreamEvent =
  | { type: 'chunk'; text: string }
  | { type: 'unauthenticated'; status: 401; error?: string }
  | { type: 'quota'; status: 429; error: string }
  | { type: 'unavailable'; status: 503; error: string }
  | { type: 'validation'; status: 400; error: string }
  | { type: 'fallback'; status: number; warning?: string; error?: string }
  | { type: 'error'; status: number; error: string };

/**
 * Resolve the current Firebase ID token for authenticated /api/gemini
 * chat/insights calls. Returns null for guests (no signed-in user).
 */
async function resolveIdToken(): Promise<string | null> {
  try {
    return (await auth.currentUser?.getIdToken()) ?? null;
  } catch {
    return null;
  }
}

/**
 * Build fetch headers for an authenticated proxy path. Guests get no
 * Bearer token; callers degrade to local fallbacks on missing token/401.
 */
function authHeaders(idToken: string | null): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (idToken) headers['Authorization'] = `Bearer ${idToken}`;
  return headers;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

function parseSseLine(
  line: string,
): { done: true } | GeminiProxyStreamEvent | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith(':') || trimmed.startsWith('event:')) {
    return null;
  }
  const payloadStr = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed;
  if (!payloadStr) return null;
  if (payloadStr === '[DONE]') return { done: true };

  try {
    const parsed = JSON.parse(payloadStr) as GeminiProxyStreamFrame;
    if (parsed.isQuotaExceeded) {
      return {
        type: 'quota',
        status: 429,
        error: parsed.error || QUOTA_EXCEEDED_CHAT_MESSAGE,
      };
    }
    if (parsed.isUnavailable) {
      return {
        type: 'unavailable',
        status: 503,
        error: parsed.error || 'The AI model is currently experiencing high demand. Please try again later.',
      };
    }
    if (typeof parsed.text === 'string' && parsed.text.length > 0) {
      return { type: 'chunk', text: parsed.text };
    }
    if (typeof parsed.chunk === 'string' && parsed.chunk.length > 0) {
      return { type: 'chunk', text: parsed.chunk };
    }
    if (parsed.fallback) {
      return {
        type: 'fallback',
        status: 200,
        warning: parsed.warning,
        error: parsed.error,
      };
    }
    if (parsed.error) {
      return { type: 'error', status: 500, error: parsed.error };
    }
    return null;
  } catch {
    return { type: 'chunk', text: payloadStr };
  }
}

/**
 * Shared authenticated non-streaming POST /api/gemini client helper.
 * Resolves the Firebase ID token, attaches Authorization Bearer headers,
 * honors AbortSignal, and maps HTTP 400/401/429/503 and fallback responses.
 */
export async function callGeminiProxy(
  request: GeminiProxyRequest,
  options?: { signal?: AbortSignal; requireAuth?: boolean },
): Promise<GeminiProxyCallResult> {
  const signal = options?.signal;
  if (signal?.aborted) {
    return { ok: false, kind: 'aborted', status: 0 };
  }

  const requireAuth = options?.requireAuth ?? request.action !== 'parseQuery';
  const idToken = requireAuth ? await resolveIdToken() : null;
  if (signal?.aborted) {
    return { ok: false, kind: 'aborted', status: 0 };
  }
  if (requireAuth && !idToken) {
    return {
      ok: false,
      kind: 'unauthenticated',
      status: 401,
      error: 'Authentication required to call Gemini proxy.',
    };
  }

  try {
    const response = await fetch('/api/gemini', {
      method: 'POST',
      headers: requireAuth ? authHeaders(idToken) : { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify(request),
    });

    if (signal?.aborted) {
      return { ok: false, kind: 'aborted', status: 0 };
    }

    const data = (await response.json().catch(() => ({}))) as GeminiProxyTextResponse;
    if (signal?.aborted) {
      return { ok: false, kind: 'aborted', status: 0 };
    }

    if (response.status === 401) {
      return { ok: false, kind: 'unauthenticated', status: 401, error: data.error };
    }
    if (response.status === 429 || data.isQuotaExceeded) {
      return {
        ok: false,
        kind: 'quota',
        status: 429,
        error: data.error || QUOTA_EXCEEDED_CHAT_MESSAGE,
      };
    }
    if (response.status === 503 || data.isUnavailable) {
      return {
        ok: false,
        kind: 'unavailable',
        status: 503,
        error: data.error || 'The AI model is currently experiencing high demand. Please try again later.',
      };
    }
    if (response.status === 400) {
      return {
        ok: false,
        kind: 'validation',
        status: 400,
        error: data.error || 'Invalid request payload.',
      };
    }
    if (!response.ok) {
      return {
        ok: false,
        kind: 'error',
        status: response.status,
        error: data.error || `Upstream cloud model failed with status ${response.status}`,
      };
    }
    if (typeof data.text === 'string' && data.text.length > 0) {
      return { ok: true, text: data.text, raw: data };
    }
    return {
      ok: false,
      kind: 'fallback',
      status: response.status,
      warning: data.warning,
      error: data.error,
    };
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) {
      return { ok: false, kind: 'aborted', status: 0 };
    }
    return {
      ok: false,
      kind: 'error',
      status: 0,
      error: err instanceof Error ? err.message : 'Network error reaching Gemini proxy.',
    };
  }
}

/**
 * Shared authenticated streaming POST /api/gemini client helper.
 * Consumes SSE (text/event-stream) or JSON responses, flushes trailing
 * TextDecoder and line buffers on stream end, and maps status/fallback events.
 */
export async function* streamGeminiProxy(
  request: GeminiProxyRequest,
  options?: { signal?: AbortSignal; requireAuth?: boolean },
): AsyncGenerator<GeminiProxyStreamEvent> {
  const signal = options?.signal;
  if (signal?.aborted) return;

  const requireAuth = options?.requireAuth ?? request.action !== 'parseQuery';
  const idToken = requireAuth ? await resolveIdToken() : null;
  if (signal?.aborted) return;
  if (requireAuth && !idToken) {
    yield {
      type: 'unauthenticated',
      status: 401,
      error: 'Authentication required to stream from Gemini proxy.',
    };
    return;
  }

  let response: Response;
  try {
    response = await fetch('/api/gemini', {
      method: 'POST',
      headers: requireAuth ? authHeaders(idToken) : { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify(request),
    });
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) return;
    yield {
      type: 'error',
      status: 0,
      error: err instanceof Error ? err.message : 'Network error reaching Gemini proxy.',
    };
    return;
  }

  if (signal?.aborted) return;

  const contentType = response.headers.get('content-type') || '';

  if (response.status === 401) {
    const data = (await response.json().catch(() => ({}))) as GeminiProxyTextResponse;
    yield { type: 'unauthenticated', status: 401, error: data.error };
    return;
  }
  if (response.status === 429) {
    const data = (await response.json().catch(() => ({}))) as GeminiProxyTextResponse;
    yield {
      type: 'quota',
      status: 429,
      error: data.error || QUOTA_EXCEEDED_CHAT_MESSAGE,
    };
    return;
  }
  if (response.status === 503) {
    const data = (await response.json().catch(() => ({}))) as GeminiProxyTextResponse;
    yield {
      type: 'unavailable',
      status: 503,
      error: data.error || 'The AI model is currently experiencing high demand. Please try again later.',
    };
    return;
  }
  if (response.status === 400) {
    const data = (await response.json().catch(() => ({}))) as GeminiProxyTextResponse;
    yield {
      type: 'validation',
      status: 400,
      error: data.error || 'Invalid request payload.',
    };
    return;
  }
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as GeminiProxyTextResponse;
    yield {
      type: 'error',
      status: response.status,
      error: data.error || `Proxy stream failed with status ${response.status}`,
    };
    return;
  }

  // Handle single-object JSON responses (e.g. missing-key fallback or non-SSE response)
  if (contentType.includes('application/json') || !response.body) {
    const data = (await response.json().catch(() => ({}))) as GeminiProxyTextResponse;
    if (signal?.aborted) return;
    if (data.isQuotaExceeded) {
      yield {
        type: 'quota',
        status: 429,
        error: data.error || QUOTA_EXCEEDED_CHAT_MESSAGE,
      };
      return;
    }
    if (data.isUnavailable) {
      yield {
        type: 'unavailable',
        status: 503,
        error: data.error || 'The AI model is currently experiencing high demand. Please try again later.',
      };
      return;
    }
    if (typeof data.text === 'string' && data.text.length > 0) {
      yield { type: 'chunk', text: data.text };
      return;
    }
    yield {
      type: 'fallback',
      status: response.status,
      warning: data.warning,
      error: data.error,
    };
    return;
  }

  // Parse SSE stream (text/event-stream or line-delimited JSON) and flush trailing bytes
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const onAbort = () => {
    void reader.cancel().catch(() => {});
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    while (true) {
      if (signal?.aborted) break;
      const { done, value } = await reader.read();
      if (signal?.aborted) break;

      if (done) {
        buffer += decoder.decode();
        if (buffer.trim()) {
          for (const trailingLine of buffer.split(/\r?\n/)) {
            const event = parseSseLine(trailingLine);
            if (!event) continue;
            if ('done' in event) return;
            yield event;
          }
        }
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (signal?.aborted) return;
        const event = parseSseLine(line);
        if (!event) continue;
        if ('done' in event) return;
        yield event;
      }
    }
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) return;
    yield {
      type: 'error',
      status: 0,
      error: err instanceof Error ? err.message : 'Stream interrupted while reading Gemini proxy response.',
    };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    try {
      reader.releaseLock();
    } catch {
      // Reader already released or cancelled
    }
  }
}

export type GenerateTextFailureReason = 'unauthorized' | 'quota' | 'unavailable' | 'aborted';

export interface GenerateTextRagContext {
  enabled?: boolean;
  query?: string;
  erfNumber?: string;
  suburb?: string;
  currentZoning?: string;
  proposedZoning?: string;
  zoningCodes?: string[];
  sectionRef?: string;
  center?: [number, number];
  radiusMeters?: number;
  includeBylaws?: boolean;
  includeWorkspaceNotes?: boolean;
  limit?: number;
}

export interface GenerateTextOptions {
  onErrorStatus?: (reason: GenerateTextFailureReason, httpStatus?: number) => void;
  onHttpStatus?: (
    status: number,
    data?: { isQuotaExceeded?: boolean; error?: string } | null
  ) => void;
  ragContext?: GenerateTextRagContext;
}

export interface SpatialQueryFilters {
  priceMin?: number;
  priceMax?: number;
  municipality?: string;
  zoning?: string[];
  propertyExtentsMin?: number;
  propertyExtentsMax?: number;
  keyword?: string;
  withinProject?: boolean;
}

function formatZarCompact(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return 'N/A';
  if (value >= 1_000_000) {
    return `R ${(value / 1_000_000).toFixed(2)}M`;
  }
  return `R ${Math.round(value).toLocaleString('en-ZA')}`;
}

function buildCitedParcelChips(features: Record<string, unknown>[], limit = 3): string[] {
  const chips: string[] = [];
  const seen = new Set<string>();
  for (const feat of features) {
    const id = extractParcelId(feat);
    const erf = extractErfNumber(feat, id);
    const refId = erf || id;
    if (!refId) continue;
    const key = refId.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const suburb = extractSuburbName(feat);
    const label = /^erf\b/i.test(refId)
      ? (suburb ? `${refId} (${suburb})` : refId)
      : (suburb ? `Erf ${refId} (${suburb})` : `Erf ${refId}`);
    chips.push(formatParcelCitation(refId, label));
    if (chips.length >= limit) break;
  }
  return chips;
}

function buildCitedSuburbChips(topSuburbs: CategoryCount[], limit = 3): string[] {
  return topSuburbs
    .slice(0, limit)
    .map((s) => `${formatSuburbCitation(s.name)} (${s.count})`);
}

export const geminiService = {
  /**
   * PII Scrubber: Strips protected owner data before passing to LLM.
   *
   * `owner` is the field that actually exists on ErfRecord; the other names are
   * defensive for parcel-shaped payloads from other sources. This matters
   * because the insights prompt is built by JSON.stringify()ing the scrubbed
   * object into a free-text string, which the server-side key scrubber cannot
   * reach - so the field must be removed here, before serialisation.
   */
  scrubParcelData<T extends Record<string, unknown>>(parcel: T): T {
    return scrubParcelProperties(parcel);
  },

  /**
   * Deterministic local heuristic spatial query parser for offline / fallback mode.
   */
  parseLocalSpatialQuery(query: string): SpatialQueryFilters {
    const q = (query || '').trim();
    const qUpper = q.toUpperCase();
    const zoningMatches = new Set<string>();
    const knownZoning = [
      'MU1', 'MU2', 'MU3', 'GB1', 'GB2', 'GB3', 'GB4', 'GB5', 'GB6', 'GB7',
      'SR1', 'SR2', 'GR1', 'GR2', 'GR3', 'GR4', 'GR5', 'GR6', 'CO1', 'CO2',
      'GI1', 'GI2', 'TR1', 'TR2', 'OS1', 'OS2', 'AG'
    ];
    for (const z of knownZoning) {
      if (new RegExp(`\\b${z}\\b`, 'i').test(qUpper)) {
        zoningMatches.add(z);
      }
    }
    const categoryKeywords: Array<[RegExp, string]> = [
      [/\bcommercial\b|\bbusiness\b|\boffice\b|\bretail\b/i, 'Commercial'],
      [/\bindustrial\b|\bwarehouse\b|\bfactory\b|\blogistics\b/i, 'Industrial'],
      [/\bresidential\b|\bhouses?\b|\bhomes?\b|\bapartments?\b/i, 'Residential'],
      [/\bagricultur\w*\b|\bfarms?\b/i, 'Agricultural'],
      [/\bopen\s+space\b|\bparks?\b/i, 'Open Space'],
      [/\btransport\b/i, 'Transport'],
      [/\blocal\s+business\b/i, 'Local Business'],
      [/\bcommunity\b|\binstitutional\b/i, 'Community Use'],
    ];
    for (const [pattern, category] of categoryKeywords) {
      if (pattern.test(q)) {
        zoningMatches.add(category);
      }
    }

    const municipalities: Array<[RegExp, string]> = [
      [/\bcity\s+of\s+cape\s+town\b|\bcape\s+town\b|\bcoct\b/i, 'City of Cape Town'],
      [/\bstellenbosch\b/i, 'Stellenbosch'],
      [/\bdrakenstein\b|\bpaarl\b|\bwellington\b/i, 'Drakenstein'],
      [/\bgeorge\b/i, 'George'],
      [/\bsaldanha(?:\s+bay)?\b/i, 'Saldanha Bay'],
      [/\bmossel\s+bay\b/i, 'Mossel Bay'],
      [/\boverstrand\b|\bhermanus\b/i, 'Overstrand'],
      [/\bknysna\b/i, 'Knysna'],
      [/\bbreede\s+valley\b|\bworcester\b/i, 'Breede Valley'],
      [/\bswartland\b|\bmalmesbury\b/i, 'Swartland'],
    ];
    const suburbs = [
      'CBD', 'Cape Town CBD', 'Claremont', 'Green Point', 'Woodstock',
      'Rondebosch', 'Retreat', 'Constantia', 'Camps Bay', 'Sea Point', 'Bellville'
    ];
    let matchedLocation: string | undefined;
    for (const [pattern, muni] of municipalities) {
      if (pattern.test(q)) {
        matchedLocation = muni;
        break;
      }
    }
    if (!matchedLocation) {
      for (const s of suburbs) {
        if (new RegExp(`\\b${s}\\b`, 'i').test(q)) {
          matchedLocation = s;
          break;
        }
      }
    }

    const filters: SpatialQueryFilters = {};
    if (zoningMatches.size > 0) {
      filters.zoning = Array.from(zoningMatches);
    }
    if (matchedLocation) {
      filters.municipality = matchedLocation;
    }

    // Parse site area bounds (e.g. "under 10,000 m2", "over 500 sqm")
    const maxAreaMatch = q.match(/(?:under|below|less\s+than|max(?:imum)?|<=?)\s*([\d,]+(?:\.\d+)?)\s*(?:m2|m²|sqm|sq\.?\s*m)/i);
    if (maxAreaMatch) {
      const val = Number(maxAreaMatch[1].replace(/,/g, ''));
      if (Number.isFinite(val) && val > 0) filters.propertyExtentsMax = val;
    }
    const minAreaMatch = q.match(/(?:over|above|more\s+than|at\s+least|min(?:imum)?|>=?)\s*([\d,]+(?:\.\d+)?)\s*(?:m2|m²|sqm|sq\.?\s*m)/i);
    if (minAreaMatch) {
      const val = Number(minAreaMatch[1].replace(/,/g, ''));
      if (Number.isFinite(val) && val >= 0) filters.propertyExtentsMin = val;
    }

    // Parse ZAR valuation bounds (e.g. "under R5M", "below R 2,000,000")
    const maxPriceMatch = q.match(/(?:under|below|less\s+than|max(?:imum)?|<=?)\s*r\s*([\d,]+(?:\.\d+)?)\s*(m|k)?/i);
    if (maxPriceMatch) {
      const base = Number(maxPriceMatch[1].replace(/,/g, ''));
      const mult = maxPriceMatch[2]?.toLowerCase() === 'm' ? 1_000_000 : maxPriceMatch[2]?.toLowerCase() === 'k' ? 1_000 : 1;
      if (Number.isFinite(base) && base > 0) filters.priceMax = Math.round(base * mult);
    }

    const cleanKw = q
      .replace(/\b(MU\d|GB\d|SR\d|GR\d|CO\d|GI\d|TR\d|OS\d|AG)\b/gi, '')
      .replace(new RegExp(`\\b(${suburbs.join('|')})\\b`, 'gi'), '')
      .trim();
    if (cleanKw) {
      filters.keyword = cleanKw;
    }
    return filters;
  },

  /**
   * Parses natural language into strict JSON filters via server proxy.
   */
  async parseSpatialQuery(query: string): Promise<SpatialQueryFilters | null> {
    try {
      const response = await fetch('/api/gemini', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'parseQuery',
          payload: { query }
        })
      });
      
      const data = await response.json();
      if (response.status === 429 || data.isQuotaExceeded) {
        return this.parseLocalSpatialQuery(query);
      }
      if (data.text) {
        return JSON.parse(data.text) as SpatialQueryFilters;
      }
      return this.parseLocalSpatialQuery(query);
    } catch (e) {
      console.warn("Server spatial query parse unavailable, falling back to local NLP heuristics:", e);
      return this.parseLocalSpatialQuery(query);
    }
  },

  /**
   * Generates a conversational response about market trends via local deterministic
   * analytics grounded in scrubbed viewport parcel aggregates.
   */
  async *streamLocalMarketChat(
    query: string,
    viewportStats: Record<string, any>,
    signal?: AbortSignal
  ) {
    if (signal?.aborted) return;

    await new Promise<void>((resolve) => {
      const onAbort = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, 150);
      if (signal) {
        if (signal.aborted) {
          onAbort();
        } else {
          signal.addEventListener('abort', onAbort, { once: true });
        }
      }
    });

    if (signal?.aborted) return;

    const rawFeatures = Array.isArray(viewportStats?.features)
      ? (viewportStats.features as Record<string, unknown>[])
          .filter((f) => f && typeof f === 'object')
          .map((f) => this.scrubParcelData(f))
      : [];

    const computedFallback = computeViewportAggregates(rawFeatures, {
      center: Array.isArray(viewportStats?.center)
        ? (viewportStats.center as [number | undefined, number | undefined])
        : [undefined, undefined],
      zoom: typeof viewportStats?.zoom === 'number' ? viewportStats.zoom : undefined,
      visibleBounds: Array.isArray(viewportStats?.visibleBounds)
        ? (viewportStats.visibleBounds as number[][])
        : undefined,
      activeLayers: Array.isArray(viewportStats?.activeLayers)
        ? (viewportStats.activeLayers as string[])
        : [],
    });

    const parcelCount =
      typeof viewportStats?.parcelCount === 'number' && viewportStats.parcelCount > 0
        ? viewportStats.parcelCount
        : computedFallback.parcelCount;

    const valuationSummary: ValuationSummary =
      viewportStats?.valuationSummary &&
      typeof viewportStats.valuationSummary === 'object' &&
      typeof viewportStats.valuationSummary.count === 'number'
        ? (viewportStats.valuationSummary as ValuationSummary)
        : computedFallback.valuationSummary;

    const topZoningCategories: CategoryCount[] =
      Array.isArray(viewportStats?.topZoningCategories) &&
      viewportStats.topZoningCategories.length > 0
        ? (viewportStats.topZoningCategories as CategoryCount[])
        : computedFallback.topZoningCategories;

    const topSuburbs: CategoryCount[] =
      Array.isArray(viewportStats?.topSuburbs) && viewportStats.topSuburbs.length > 0
        ? (viewportStats.topSuburbs as CategoryCount[])
        : computedFallback.topSuburbs;

    const activeLayers = Array.isArray(viewportStats?.activeLayers)
      ? (viewportStats.activeLayers as string[])
      : [];

    if (parcelCount === 0 && rawFeatures.length === 0) {
      const zoomLabel =
        typeof viewportStats?.zoom === 'number'
          ? ` (current zoom: ${viewportStats.zoom.toFixed(1)})`
          : '';
      yield `**Local Market Analysis:** No parcel features are currently rendered in this viewport${zoomLabel}. Zoom in closer to a Cape Town suburb (zoom 14+) or enable the cadastre/zoning layer so visible parcels can be analyzed.`;
      return;
    }

    const tokenQuery = (query || '').toLowerCase();
    const sortedByValuation = [...rawFeatures].sort(
      (a, b) => (extractValuationZar(b) ?? 0) - (extractValuationZar(a) ?? 0)
    );
    const parcelChips = buildCitedParcelChips(sortedByValuation, 3);
    const suburbChips = buildCitedSuburbChips(topSuburbs, 3);

    if (
      tokenQuery.includes('price') ||
      tokenQuery.includes('value') ||
      tokenQuery.includes('valuation') ||
      tokenQuery.includes('median') ||
      tokenQuery.includes('expensive') ||
      tokenQuery.includes('cheap') ||
      tokenQuery.includes('zar')
    ) {
      const lines: string[] = [
        `**Local Market Analysis — Valuations (${parcelCount} visible ${parcelCount === 1 ? 'parcel' : 'parcels'}):**`,
      ];
      if (valuationSummary.count > 0) {
        lines.push(
          `- **Valued parcels:** ${valuationSummary.count} of ${parcelCount}`,
          `- **Range:** ${formatZarCompact(valuationSummary.minZar)} – ${formatZarCompact(valuationSummary.maxZar)}`,
          `- **Median valuation:** ${formatZarCompact(valuationSummary.medianZar)}`
        );
      } else {
        lines.push(
          '- **Valuation data:** Municipal valuation figures are not populated on the currently rendered parcel tiles.'
        );
      }
      if (suburbChips.length > 0) {
        lines.push(`- **Top suburbs:** ${suburbChips.join(', ')}`);
      }
      if (parcelChips.length > 0) {
        lines.push(`- **Notable parcels:** ${parcelChips.join(' ')}`);
      }
      yield lines.join('\n');
      return;
    }

    if (
      tokenQuery.includes('zone') ||
      tokenQuery.includes('zoning') ||
      tokenQuery.includes('land use') ||
      tokenQuery.includes('density')
    ) {
      const lines: string[] = [
        `**Zoning Breakdown (${parcelCount} visible ${parcelCount === 1 ? 'parcel' : 'parcels'}):**`,
      ];
      if (topZoningCategories.length > 0) {
        for (const cat of topZoningCategories.slice(0, 5)) {
          const pct = Math.round((cat.count / Math.max(parcelCount, 1)) * 100);
          lines.push(`- **${cat.name}:** ${cat.count} (${pct}%)`);
        }
      } else {
        lines.push('- No zoning classification tags are populated on the visible parcel features.');
      }
      if (suburbChips.length > 0) {
        lines.push(`- **Suburbs in view:** ${suburbChips.join(', ')}`);
      }
      if (parcelChips.length > 0) {
        lines.push(`- **Sample parcels:** ${parcelChips.join(' ')}`);
      }
      yield lines.join('\n');
      return;
    }

    if (
      tokenQuery.includes('risk') ||
      tokenQuery.includes('hazard') ||
      tokenQuery.includes('flood') ||
      tokenQuery.includes('coast') ||
      tokenQuery.includes('heritage') ||
      tokenQuery.includes('restriction')
    ) {
      const floodFeatures = rawFeatures.filter(
        (f) => f.floodHazardArea === true || f.FLOOD_RISK === true || f.flood_risk === true
      );
      const restrictedFeatures = rawFeatures.filter(
        (f) => Array.isArray(f.planningRestrictions) && f.planningRestrictions.length > 0
      );
      const riskLayers = activeLayers.filter((l) =>
        /flood|hazard|heritage|risk|coast|env/i.test(l)
      );
      const lines: string[] = [
        `**Risk & Overlay Summary (${parcelCount} visible ${parcelCount === 1 ? 'parcel' : 'parcels'}):**`,
        `- **Flood-flagged parcels:** ${floodFeatures.length}`,
        `- **Parcels with planning restrictions:** ${restrictedFeatures.length}`,
        `- **Active risk/overlay layers:** ${riskLayers.length > 0 ? riskLayers.join(', ') : 'None enabled'}`,
      ];
      if (floodFeatures.length === 0 && restrictedFeatures.length === 0) {
        lines.push(
          '- *Note: Detailed hazard flags are only reported when present on visible parcel attributes or active overlay layers.*'
        );
      }
      const riskChips = buildCitedParcelChips(
        floodFeatures.length > 0 ? floodFeatures : sortedByValuation,
        3
      );
      if (riskChips.length > 0) {
        lines.push(`- **Inspect parcels:** ${riskChips.join(' ')}`);
      }
      yield lines.join('\n');
      return;
    }

    if (
      tokenQuery.includes('suburb') ||
      tokenQuery.includes('area') ||
      tokenQuery.includes('neighbourhood') ||
      tokenQuery.includes('neighborhood') ||
      tokenQuery.includes('ward') ||
      tokenQuery.includes('where')
    ) {
      const lines: string[] = [
        `**Suburb Summary (${parcelCount} visible ${parcelCount === 1 ? 'parcel' : 'parcels'}):**`,
      ];
      if (topSuburbs.length > 0) {
        for (const s of topSuburbs.slice(0, 5)) {
          const pct = Math.round((s.count / Math.max(parcelCount, 1)) * 100);
          lines.push(`- ${formatSuburbCitation(s.name)}: **${s.count}** parcels (${pct}%)`);
        }
      } else {
        lines.push('- Suburb labels are not populated on the currently rendered parcel features.');
      }
      if (valuationSummary.count > 0) {
        lines.push(
          `- **Viewport median valuation:** ${formatZarCompact(valuationSummary.medianZar)}`
        );
      }
      if (parcelChips.length > 0) {
        lines.push(`- **Highlighted parcels:** ${parcelChips.join(' ')}`);
      }
      yield lines.join('\n');
      return;
    }

    // Default overview query
    const overviewLines: string[] = [
      `**Local Market Analysis — Viewport Overview (${parcelCount} visible ${parcelCount === 1 ? 'parcel' : 'parcels'}):**`,
    ];
    if (valuationSummary.count > 0) {
      overviewLines.push(
        `- **Valuations (${valuationSummary.count} valued):** Min ${formatZarCompact(valuationSummary.minZar)} | Median ${formatZarCompact(valuationSummary.medianZar)} | Max ${formatZarCompact(valuationSummary.maxZar)}`
      );
    }
    if (topZoningCategories.length > 0) {
      overviewLines.push(
        `- **Top zoning:** ${topZoningCategories
          .slice(0, 3)
          .map((z) => `${z.name} (${z.count})`)
          .join(', ')}`
      );
    }
    if (suburbChips.length > 0) {
      overviewLines.push(`- **Top suburbs:** ${suburbChips.join(', ')}`);
    }
    if (parcelChips.length > 0) {
      overviewLines.push(`- **Key parcels:** ${parcelChips.join(' ')}`);
    }
    yield overviewLines.join('\n');
  },

  /**
   * Generates a conversational response about market trends via server proxy.
   */
  async *streamMarketChat(
    query: string,
    viewportStats: Record<string, unknown>,
    signal?: AbortSignal
  ) {
    if (signal?.aborted) return;
    // Guests (no ID token) degrade to the local deterministic engine.
    const idToken = await resolveIdToken();
    if (signal?.aborted) return;
    if (!idToken) {
      yield* this.streamLocalMarketChat(query, viewportStats as Record<string, any>, signal);
      return;
    }
    const message = query.trim().slice(0, GEMINI_MAX_MESSAGE_LENGTH) || 'Viewport market query';
    const prompt = buildBoundedMarketChatPrompt(
      query,
      viewportStats,
      (parcel) => this.scrubParcelData(parcel as Partial<ParcelRecord>) as Record<string, unknown>,
      GEMINI_MAX_PROMPT_LENGTH,
    );
    const systemInstruction = `${SYSTEM_INSTRUCTION} Provide a concise, analytical response regarding current market trends based ONLY on the viewport aggregates and scrubbed parcels provided. ${MARKET_CHAT_CITATION_INSTRUCTION}`;

    let yieldedAny = false;

    for await (const event of streamGeminiProxy(
      {
        action: 'chat',
        payload: {
          message,
          prompt,
          systemInstruction,
          stream: true,
        },
      },
      { signal, requireAuth: true },
    )) {
      if (signal?.aborted) return;

      if (event.type === 'chunk') {
        yieldedAny = true;
        yield event.text;
        continue;
      }

      if (event.type === 'quota') {
        yield QUOTA_EXCEEDED_CHAT_MESSAGE;
        return;
      }

      if (event.type === 'unavailable') {
        yield '⚠️ **AI Service Temporarily Busy**: The Gemini model is currently experiencing high demand. Showing local market analysis instead.\n\n';
        yield* this.streamLocalMarketChat(query, viewportStats as Record<string, any>, signal);
        return;
      }

      if (event.type === 'unauthenticated' || event.type === 'validation' || event.type === 'fallback') {
        yield* this.streamLocalMarketChat(query, viewportStats as Record<string, any>, signal);
        return;
      }
      // Network or unexpected proxy error: fall back cleanly if no tokens were streamed yet
      if (!yieldedAny) {
        yield* this.streamLocalMarketChat(query, viewportStats as Record<string, any>, signal);
      } else {
        yield `\n\n*Stream interrupted: ${event.error}*`;
      }
      return;
    }

    if (!signal?.aborted && !yieldedAny) {
      yield* this.streamLocalMarketChat(query, viewportStats as Record<string, any>, signal);
    }
  },

  /**
   * Generic text generation utility via server proxy.
   */
  async generateText(
    prompt: string,
    systemInstruction: string = SYSTEM_INSTRUCTION,
    signal?: AbortSignal,
    options?: GenerateTextOptions
  ): Promise<string | null> {
    if (signal?.aborted) {
      options?.onErrorStatus?.('aborted');
      return null;
    }
    // Guests (no ID token) see unavailable (null); callers already null-handle.
    const idToken = await resolveIdToken();
    if (signal?.aborted) {
      options?.onErrorStatus?.('aborted');
      return null;
    }
    if (!idToken) {
      options?.onErrorStatus?.('unauthorized', 401);
      options?.onHttpStatus?.(401, { error: 'Authentication required' });
      return null;
    }
    try {
      const sanitizedRagContext = options?.ragContext
        ? geminiService.scrubParcelData(options.ragContext as Record<string, unknown>)
        : undefined;
      const response = await fetch('/api/gemini', {
        method: 'POST',
        headers: authHeaders(idToken),
        signal,
        body: JSON.stringify({
          action: 'insights',
          payload: {
            prompt,
            systemInstruction,
            ...(sanitizedRagContext ? { ragContext: sanitizedRagContext } : {}),
          }
        })
      });

      if (signal?.aborted) {
        options?.onErrorStatus?.('aborted');
        return null;
      }
      if (response.status === 401) {
        options?.onErrorStatus?.('unauthorized', 401);
        options?.onHttpStatus?.(401, null);
        return null;
      }
      const data = await response.json().catch(() => null);
      if (signal?.aborted) {
        options?.onErrorStatus?.('aborted');
        return null;
      }
      if (response.status === 429 || data?.isQuotaExceeded) {
        options?.onErrorStatus?.('quota', response.status);
        options?.onHttpStatus?.(429, data);
        return data?.error ?? null;
      }
      if (!response.ok) {
        options?.onErrorStatus?.('unavailable', response.status);
        options?.onHttpStatus?.(response.status, data);
        return null;
      }
      if (!data?.text) {
        options?.onErrorStatus?.('unavailable', response.status);
        return null;
      }
      return data.text;
    } catch (e: any) {
      if (signal?.aborted || (e instanceof Error && e.name === 'AbortError')) {
        options?.onErrorStatus?.('aborted');
        return null;
      }
      console.error("Failed to generate text:", e);
      options?.onErrorStatus?.('unavailable');
      return null;
    }
  },

  async generateAdvancedReport(prompt: string, enableThinking: boolean = true, enableSearch: boolean = true): Promise<string | null> {
    // Guests (no ID token) see unavailable (null); callers already null-handle.
    const idToken = await resolveIdToken();
    if (!idToken) return null;
    try {
      const response = await fetch('/api/gemini', {
        method: 'POST',
        headers: authHeaders(idToken),
        body: JSON.stringify({
          action: 'insights',
          payload: { 
             prompt, 
             systemInstruction: "You are a senior real estate investment strategist and urban planner. Provide highly detailed, well-structured, and data-backed reports suitable for executive review. Use clear headings, bullet points, and actionable conclusions.",
             enableThinking,
             enableSearch 
          }
        })
      });

      if (response.status === 401) return null;
      const data = await response.json();
      if (response.status === 429 || data.isQuotaExceeded) {
        return data.error;
      }
      return data.text || null;
    } catch (e: any) {
      console.error("Failed to generate advanced report:", e);
      return null;
    }
  },

  /**
   * Streams a parcel insights summary via local deterministic engine (Offline/Heuristic).
   */
  async *streamLocalParcelInsights(parcel: Partial<ParcelRecord>, context?: any) {
    yield "### 🏠 Initial Technical Analysis\n";
    await new Promise(r => setTimeout(r, 200));
    
    yield `**Property:** ERF ${parcel.erfNumber || parcel.id} located in ${parcel.municipality || 'Unknown Region'}.\n`;
    yield `**Zoning:** ${parcel.zoning || 'Unspecified'} - General Use.\n\n`;
    await new Promise(r => setTimeout(r, 200));

    yield `### 💰 Valuation & Market Context\n`;
    if (context?.valuationResult) {
      yield `The estimated market value is **ZAR ${context.valuationResult.market_value_zar?.toLocaleString() || 'N/A'}**, with a statistical confidence of **${Math.round((context.valuationResult.confidence_score || 0) * 100)}%**. Based on regional indexing, the yield trajectory aligns with local benchmarks.\n\n`;
    } else {
      yield `Insufficient valuation data to determine precise market yield.\n\n`;
    }
    await new Promise(r => setTimeout(r, 200));

    yield `### 🌍 Topography & Environment\n`;
    if (context?.solarPotential) {
       yield `Solar isolation scores indicate solid generation potential. Maximum panels: **${context.solarPotential.maxArrayPanelsCount || 0}**. `;
    }
    if (context?.elevation) {
       yield `Elevation is mapped at **${Math.round(context.elevation)}m** above sea level. `;
    }
    yield `\n\n`;
    await new Promise(r => setTimeout(r, 200));

    yield `### ⚠️ Risk & Constraints\n`;
    if (context?.riskAssessment) {
      yield `Overall Risk Score is quantified at **${context.riskAssessment.overall_risk_score || 0}/100**. `;
      if (context.riskAssessment.risk_factors?.length > 0) {
        yield `Primary constrained factors: ${context.riskAssessment.risk_factors.map((f:any)=>f.factor).join(', ')}. `;
      }
    } else {
      yield `No severe regulatory or environmental constraints logged locally.\n\n`;
    }
    await new Promise(r => setTimeout(r, 200));

    yield `\n\n*Note: This insight was generated using the local deterministic spatial engine.*`;
  },

  /**
   * Streams a parcel insights summary.
   * When opts.provider === 'firebase-ai', routes through the Firebase AI Logic SDK
   * (on-device preferred). Otherwise uses the existing /api/gemini server proxy.
   */
  async *streamParcelInsights(
    parcel: Partial<ParcelRecord>,
    context?: {
      valuationResult?: any;
      riskAssessment?: any;
      solarPotential?: any;
      nearbyPlaces?: any;
      elevation?: number | null;
    },
    opts?: { provider?: AiProvider },
  ) {
    const safeData = this.scrubParcelData(parcel);
    const contextPrompt = context ? `
Calculated Valuation Context: ${JSON.stringify(context.valuationResult)}
Risk & Compliance Assessment: ${JSON.stringify(context.riskAssessment)}
Solar Potential: ${JSON.stringify(context.solarPotential)}
Nearby Places (500m): ${JSON.stringify(context.nearbyPlaces)}
Elevation: ${context.elevation ? `${context.elevation} meters` : 'Unknown'}
` : '';

    const prompt = `
            Analyze this property for investment potential and market context.
            Property Data: ${JSON.stringify(safeData)}
            ${contextPrompt}

            Focus on:
            1. Investment Yield Potential.
            2. Local Area Trends & Amenities (highlight the nearby places).
            3. Environmental, Topography & Energy (highlight solar potential and elevation ${context?.elevation ? `at ${context.elevation}m` : ''}).
            4. Development Constraints or Risks.

            Use Markdown formatting with bold headers.
            `;

    // PATH A — Firebase AI Logic SDK (on-device preferred)
    if (opts?.provider === 'firebase-ai') {
      try {
        console.log('[GeminiService] Routing parcel insights via Firebase AI Logic SDK...');
        yield* firebaseAi.streamContent(prompt, {
          provider: 'firebase-ai',
          systemInstruction: SYSTEM_INSTRUCTION,
        });
        return;
      } catch (sdkErr: any) {
        console.warn(`[GeminiService] Firebase AI SDK stream failed (${sdkErr?.message}). Falling back to proxy...`);
        // falls through to proxy
      }
    }

    // PATH B — /api/gemini server proxy (with graceful local heuristic fallback)
    try {
      const idToken = await resolveIdToken();
      const response = await fetch('/api/gemini', {
        method: 'POST',
        headers: authHeaders(idToken),
        body: JSON.stringify({
          action: 'insights',
          payload: { prompt, systemInstruction: SYSTEM_INSTRUCTION },
        }),
      });

      // HTTP 401 (guest/expired token) routes to the local fallback below,
      // never an error yield — guests keep working parcel insights.
      if (response.status === 401) {
        console.info("[GeminiService] Unauthenticated insights request, falling back to local deterministic spatial intelligence engine.");
        yield* this.streamLocalParcelInsights(parcel, context);
        return;
      }

      if (response.ok) {
        const data = await response.json();
        if (data.isQuotaExceeded || response.status === 429) {
          yield "### ⚠️ Quota Limit Reached\nThe urban intelligence engine has exceeded its current request limit (20 RPM for the free tier). Regular analysis will resume in approximately 60 seconds.";
          return;
        }
        if (data.text) {
          yield data.text;
          return;
        }
      }
      
      // If proxy response was not ok or returned empty text, trigger deterministic local engine
      console.info("[GeminiService] Upstream proxy unavailable, falling back to local deterministic spatial intelligence engine.");
      yield* this.streamLocalParcelInsights(parcel, context);
    } catch (e: any) {
      console.warn("[GeminiService] Network failure reaching AI proxy, using local engine fallback:", e?.message);
      yield* this.streamLocalParcelInsights(parcel, context);
    }
  }
};
