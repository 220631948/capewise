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
 *   - 2026-12-29: Aligned scrubParcelData with server POPIA denylist, bounded
 *     chat prompts to 8000 chars client-side, and grounded streamLocalMarketChat
 *     in computed viewport aggregates and scrubbed features.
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
import { auth } from '@/lib/firebase';
import { firebaseAi } from '@/lib/firebaseAi';
import type { AiProvider } from '@/lib/firebaseAi';
import {
  computeViewportAggregates,
  formatZar,
  scrubParcelProperties,
  scrubPayloadValue,
  type CountEntry,
  type ValuationSummary,
  type ViewportAggregates,
} from '@/utils/marketViewportStats';

const MAX_CHAT_PROMPT_CHARS = 8000;

function isValidCountEntry(item: unknown): item is CountEntry {
  return (
    Boolean(item) &&
    typeof item === 'object' &&
    typeof (item as CountEntry).label === 'string' &&
    typeof (item as CountEntry).count === 'number' &&
    Number.isFinite((item as CountEntry).count)
  );
}

function isValidValuationSummary(val: unknown): val is ValuationSummary {
  if (!val || typeof val !== 'object') return false;
  const v = val as ValuationSummary;
  return (
    typeof v.count === 'number' &&
    typeof v.min === 'number' &&
    typeof v.median === 'number' &&
    typeof v.max === 'number' &&
    Number.isFinite(v.count) &&
    Number.isFinite(v.min) &&
    Number.isFinite(v.median) &&
    Number.isFinite(v.max) &&
    v.count > 0
  );
}

function resolveAggregatesFromViewportStats(
  viewportStats: Record<string, unknown> | null | undefined
): ViewportAggregates {
  const stats = viewportStats && typeof viewportStats === 'object' ? viewportStats : {};
  const rawFeatures = Array.isArray(stats.features)
    ? stats.features
        .filter((f): f is Record<string, unknown> => Boolean(f) && typeof f === 'object' && !Array.isArray(f))
        .map((f) => scrubParcelProperties(f))
    : [];

  const hasPrecomputed =
    typeof stats.visibleParcelCount === 'number' &&
    Number.isFinite(stats.visibleParcelCount) &&
    Array.isArray(stats.topZoning) &&
    Array.isArray(stats.topSuburbs);

  if (hasPrecomputed) {
    const visibleParcelCount = Math.max(0, Math.floor(stats.visibleParcelCount as number));
    const valuation = isValidValuationSummary(stats.valuation) ? stats.valuation : null;
    const topZoning = (stats.topZoning as unknown[]).filter(isValidCountEntry);
    const topSuburbs = (stats.topSuburbs as unknown[]).filter(isValidCountEntry);

    // If precomputed reports 0 parcels but features were passed directly, compute from features.
    if (visibleParcelCount === 0 && rawFeatures.length > 0) {
      return computeViewportAggregates(rawFeatures);
    }

    return {
      visibleParcelCount,
      valuation,
      topZoning,
      topSuburbs,
      hasRenderedParcels: visibleParcelCount > 0,
      summary:
        typeof stats.summary === 'string' && stats.summary.trim().length > 0
          ? stats.summary
          : computeViewportAggregates(rawFeatures).summary,
    };
  }

  return computeViewportAggregates(rawFeatures);
}

function formatCountEntries(entries: ReadonlyArray<CountEntry>, limit = 5): string {
  return entries
    .slice(0, limit)
    .map((entry) => `${entry.label} (${entry.count})`)
    .join(', ');
}

function buildChatPromptString(contextObj: Record<string, unknown>, query: string): string {
  return `User Context & Viewport Stats: ${JSON.stringify(contextObj)}\n\nUser Question: ${query}`;
}

/**
 * Scrubs POPIA-protected keys client-side before serialization and ensures the
 * final prompt stays strictly within the server's 8000-character limit.
 */
export function buildBoundedChatPrompt(
  query: string,
  viewportStats: Record<string, unknown>,
  maxChars: number = MAX_CHAT_PROMPT_CHARS
): string {
  const safeQuery = String(query ?? '');
  const scrubbed = scrubPayloadValue(
    viewportStats && typeof viewportStats === 'object' ? { ...viewportStats } : {}
  ) as Record<string, unknown>;

  let prompt = buildChatPromptString(scrubbed, safeQuery);
  if (prompt.length <= maxChars) {
    return prompt;
  }

  // Step 1: Progressively trim `features` array (binary search for largest fitting slice)
  if (Array.isArray(scrubbed.features) && scrubbed.features.length > 0) {
    const allFeatures = scrubbed.features;
    let low = 0;
    let high = allFeatures.length;
    let best = 0;

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const candidate = { ...scrubbed, features: allFeatures.slice(0, mid) };
      if (buildChatPromptString(candidate, safeQuery).length <= maxChars) {
        best = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    scrubbed.features = allFeatures.slice(0, best);
    prompt = buildChatPromptString(scrubbed, safeQuery);
    if (prompt.length <= maxChars) {
      return prompt;
    }
  }

  // Step 2: Drop features altogether and trim chatHistory to fit
  if ('features' in scrubbed) {
    delete scrubbed.features;
    prompt = buildChatPromptString(scrubbed, safeQuery);
    if (prompt.length <= maxChars) {
      return prompt;
    }
  }

  if (typeof scrubbed.chatHistory === 'string' && scrubbed.chatHistory.length > 0) {
    const withoutHistory = { ...scrubbed, chatHistory: '' };
    const overhead = buildChatPromptString(withoutHistory, safeQuery).length;
    const budget = Math.max(0, maxChars - overhead - 16);
    if (budget > 0) {
      scrubbed.chatHistory = scrubbed.chatHistory.slice(-budget);
    } else {
      delete scrubbed.chatHistory;
    }
    prompt = buildChatPromptString(scrubbed, safeQuery);
    if (prompt.length <= maxChars) {
      return prompt;
    }
  }

  // Step 3: Final hard-cap guard on context JSON
  const suffix = `\n\nUser Question: ${safeQuery}`;
  const prefix = 'User Context & Viewport Stats: ';
  const availableForJson = Math.max(0, maxChars - prefix.length - suffix.length);
  if (availableForJson === 0) {
    return safeQuery.slice(0, maxChars);
  }
  const serialized = JSON.stringify(scrubbed).slice(0, availableForJson);
  return `${prefix}${serialized}${suffix}`.slice(0, maxChars);
}

const SYSTEM_INSTRUCTION = "You are a factual property analyst. Base all answers strictly on the provided JSON context. If the data is missing, state 'Insufficient data'. Do not guess property values. AI estimates must be clearly labeled: 'AI-generated insight based on available data.'";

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
  scrubParcelData(parcel: Partial<ParcelRecord>): Partial<ParcelRecord> {
    return scrubParcelProperties(parcel as Record<string, unknown>) as Partial<ParcelRecord>;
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
   * Generates a conversational response about market trends via local deterministic heuristic.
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
      }, 400);
      if (signal) {
        if (signal.aborted) {
          onAbort();
        } else {
          signal.addEventListener('abort', onAbort, { once: true });
        }
      }
    });

    if (signal?.aborted) return;

    const tokenQuery = query.toLowerCase();
    const aggregates = resolveAggregatesFromViewportStats(viewportStats);
    const zoom =
      typeof viewportStats?.zoom === 'number' && Number.isFinite(viewportStats.zoom)
        ? viewportStats.zoom.toFixed(1)
        : null;
    const activeLayers = Array.isArray(viewportStats?.activeLayers)
      ? viewportStats.activeLayers.filter((layer): layer is string => typeof layer === 'string' && layer.trim().length > 0)
      : [];

    const noParcelsExplanation =
      `No parcel or zoning features are currently rendered in the viewport` +
      `${zoom ? ` (current zoom: ${zoom})` : ''}. ` +
      `The map may be zoomed out past parcel tile visibility or parcel/zoning layers may be disabled. ` +
      `Zoom in closer or enable a parcel/zoning layer to compute local statistics.`;

    if (
      tokenQuery.includes('price') ||
      tokenQuery.includes('value') ||
      tokenQuery.includes('valuation') ||
      tokenQuery.includes('median') ||
      tokenQuery.includes('expensive') ||
      tokenQuery.includes('market')
    ) {
      if (!aggregates.hasRenderedParcels) {
        yield `**Local Market Analysis:** ${noParcelsExplanation}\n\n*(Local deterministic viewport summary)*`;
        return;
      }

      const lines: string[] = [
        `**Local Market Analysis:** Based on **${aggregates.visibleParcelCount}** visible parcel${aggregates.visibleParcelCount === 1 ? '' : 's'} in the current viewport:`,
      ];
      if (aggregates.valuation) {
        lines.push(
          `- **Municipal Valuation (${aggregates.valuation.count} valued):** Min ${formatZar(aggregates.valuation.min)} | Median ${formatZar(aggregates.valuation.median)} | Max ${formatZar(aggregates.valuation.max)}`
        );
      } else {
        lines.push(`- **Municipal Valuation:** No positive valuation values are present on the rendered parcel features.`);
      }
      if (aggregates.topSuburbs.length > 0) {
        lines.push(`- **Top Suburbs:** ${formatCountEntries(aggregates.topSuburbs)}`);
      }
      if (aggregates.topZoning.length > 0) {
        lines.push(`- **Top Zoning Codes:** ${formatCountEntries(aggregates.topZoning)}`);
      }
      lines.push(`\n*(Local deterministic viewport summary)*`);
      yield lines.join('\n');
      return;
    }

    if (tokenQuery.includes('zone') || tokenQuery.includes('zoning') || tokenQuery.includes('land use')) {
      if (!aggregates.hasRenderedParcels) {
        yield `**Zoning Overview:** ${noParcelsExplanation}\n\n*(Local deterministic viewport summary)*`;
        return;
      }

      const lines: string[] = [
        `**Zoning Overview:** Analyzed **${aggregates.visibleParcelCount}** visible parcel${aggregates.visibleParcelCount === 1 ? '' : 's'} in the current viewport:`,
      ];
      if (aggregates.topZoning.length > 0) {
        lines.push(`- **Zoning Breakdown:** ${formatCountEntries(aggregates.topZoning)}`);
      } else {
        lines.push(`- **Zoning Breakdown:** No zoning code attributes were found on the currently rendered features.`);
      }
      if (aggregates.topSuburbs.length > 0) {
        lines.push(`- **Suburbs Represented:** ${formatCountEntries(aggregates.topSuburbs)}`);
      }
      lines.push(`\n*(Local deterministic viewport summary)*`);
      yield lines.join('\n');
      return;
    }

    if (
      tokenQuery.includes('risk') ||
      tokenQuery.includes('hazard') ||
      tokenQuery.includes('flood') ||
      tokenQuery.includes('heritage')
    ) {
      const riskLayers = activeLayers.filter((layer) =>
        /flood|hazard|risk|heritage|coastal|fire|wetland|environmental|buffer|slope/i.test(layer)
      );
      if (!aggregates.hasRenderedParcels) {
        const layerNote =
          riskLayers.length > 0
            ? ` Active risk/overlay layers: ${riskLayers.join(', ')}.`
            : ' No dedicated flood, heritage, or environmental risk layers are currently enabled.';
        yield `**Risk Assessment:** ${noParcelsExplanation}${layerNote}\n\n*(Local deterministic viewport summary)*`;
        return;
      }

      const lines: string[] = [
        `**Risk Assessment:** Current viewport covers **${aggregates.visibleParcelCount}** visible parcel${aggregates.visibleParcelCount === 1 ? '' : 's'}:`,
        riskLayers.length > 0
          ? `- **Active Risk & Overlay Layers:** ${riskLayers.join(', ')}`
          : `- **Active Risk & Overlay Layers:** None enabled (enable flood, heritage, or coastal layers to inspect site hazards).`,
      ];
      if (aggregates.topSuburbs.length > 0) {
        lines.push(`- **Suburbs in View:** ${formatCountEntries(aggregates.topSuburbs)}`);
      }
      if (aggregates.topZoning.length > 0) {
        lines.push(`- **Zoning Mix:** ${formatCountEntries(aggregates.topZoning)}`);
      }
      lines.push(`\n*(Local deterministic viewport summary)*`);
      yield lines.join('\n');
      return;
    }

    if (!aggregates.hasRenderedParcels) {
      const layerNote = activeLayers.length > 0 ? `\n- **Active Layers:** ${activeLayers.join(', ')}` : '';
      yield `**Spatial Overview:** ${noParcelsExplanation}${layerNote}\n\n*(Local deterministic viewport summary)*`;
      return;
    }

    const overviewLines: string[] = [
      `**Spatial Overview:** Current viewport contains **${aggregates.visibleParcelCount}** visible parcel${aggregates.visibleParcelCount === 1 ? '' : 's'}${zoom ? ` at zoom ${zoom}` : ''}:`,
    ];
    if (aggregates.valuation) {
      overviewLines.push(
        `- **Valuation Range (${aggregates.valuation.count} valued):** Min ${formatZar(aggregates.valuation.min)} | Median ${formatZar(aggregates.valuation.median)} | Max ${formatZar(aggregates.valuation.max)}`
      );
    } else {
      overviewLines.push(`- **Valuation Range:** No positive valuations present on visible parcels.`);
    }
    if (aggregates.topZoning.length > 0) {
      overviewLines.push(`- **Top Zoning Codes:** ${formatCountEntries(aggregates.topZoning)}`);
    }
    if (aggregates.topSuburbs.length > 0) {
      overviewLines.push(`- **Top Suburbs:** ${formatCountEntries(aggregates.topSuburbs)}`);
    }
    overviewLines.push(`\n*(Local deterministic viewport summary)*`);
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
    try {
      const boundedPrompt = buildBoundedChatPrompt(query, viewportStats, MAX_CHAT_PROMPT_CHARS);
      const response = await fetch('/api/gemini', {
        method: 'POST',
        headers: authHeaders(idToken),
        signal,
        body: JSON.stringify({
          action: 'chat',
          payload: {
            prompt: boundedPrompt,
            systemInstruction: SYSTEM_INSTRUCTION + " Provide a short, highly analytical response regarding current market trends based ONLY on the viewport stats provided."
          }
        }),
      });

      if (signal?.aborted) return;

      // HTTP 401 (missing/invalid token) degrades to local fallback, never a crash.
      if (response.status === 401) {
        yield* this.streamLocalMarketChat(query, viewportStats as Record<string, any>, signal);
        return;
      }
      const data = await response.json();
      if (signal?.aborted) return;
      if (response.status === 429 || data.isQuotaExceeded) {
        yield "⚠️ **AI Quota Exceeded**: The free tier of the Gemini API has a limit of 20 requests per minute. Please wait 60 seconds and try again.";
        return;
      }
      if (data.text) {
        yield data.text;
      }
    } catch (e: any) {
      if (signal?.aborted || (e instanceof Error && e.name === 'AbortError')) {
        return;
      }
      console.error("Failed to stream market chat:", e);
      yield "Error analyzing market trends: " + e.message;
    }
  },

  /**
   * Generic text generation utility via server proxy.
   */
  async generateText(
    prompt: string,
    systemInstruction: string = SYSTEM_INSTRUCTION,
    signal?: AbortSignal,
    options?: {
      onHttpStatus?: (
        status: number,
        data?: { isQuotaExceeded?: boolean; error?: string } | null
      ) => void;
    }
  ): Promise<string | null> {
    if (signal?.aborted) return null;
    // Guests (no ID token) see unavailable (null); callers already null-handle.
    const idToken = await resolveIdToken();
    if (!idToken || signal?.aborted) {
      if (!signal?.aborted) {
        options?.onHttpStatus?.(401, { error: 'Authentication required' });
      }
      return null;
    }
    try {
      const response = await fetch('/api/gemini', {
        method: 'POST',
        headers: authHeaders(idToken),
        signal,
        body: JSON.stringify({
          action: 'insights',
          payload: { prompt, systemInstruction }
        })
      });

      if (signal?.aborted) return null;
      if (response.status === 401) {
        options?.onHttpStatus?.(401, null);
        return null;
      }
      const data = await response.json().catch(() => null);
      if (signal?.aborted) return null;
      if (response.status === 429 || data?.isQuotaExceeded) {
        options?.onHttpStatus?.(429, data);
        return data?.error ?? null;
      }
      if (!response.ok) {
        options?.onHttpStatus?.(response.status, data);
        return null;
      }
      return data?.text || null;
    } catch (e: any) {
      if (signal?.aborted || (e instanceof Error && e.name === 'AbortError')) {
        return null;
      }
      console.error("Failed to generate text:", e);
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
