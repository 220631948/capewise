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
 *   - 2026-12-30: Added buildBoundedParcelInsightsPrompt (<= 7,800 chars with
 *     PII scrubbing), moved HTTP 429 quota check outside response.ok with safe
 *     JSON parsing, and plumbed optional AbortSignal into streamParcelInsights.
 *   - 2027-01-01: Wired scrubbed ragContext and sanitizeGroundingCitations
 *     callbacks into streamMarketChat and streamParcelInsights, added safe
 *     local fallback on non-2xx responses in streamMarketChat, and exposed
 *     onFallback callback on streamParcelInsights.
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
import { formatZarCompact } from '@/utils/formatters';
import { isAbortError } from '@/utils/apiConfig';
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

export interface GroundingCitation {
  type: 'bylaw' | 'workspace';
  id: string;
  source: string;
  title: string;
}

export interface GenerateTextWithCitationsResult {
  text: string;
  groundingCitations: GroundingCitation[];
}

export interface GenerateTextOptions {
  onErrorStatus?: (reason: GenerateTextFailureReason, httpStatus?: number) => void;
  onHttpStatus?: (
    status: number,
    data?: { isQuotaExceeded?: boolean; error?: string } | null
  ) => void;
  ragContext?: GenerateTextRagContext;
  onGroundingCitations?: (citations: GroundingCitation[]) => void;
}

export interface StreamMarketChatOptions {
  ragContext?: GenerateTextRagContext;
  onGroundingCitations?: (citations: GroundingCitation[]) => void;
}

export interface StreamParcelInsightsOptions {
  provider?: AiProvider;
  signal?: AbortSignal;
  ragContext?: GenerateTextRagContext;
  onGroundingCitations?: (citations: GroundingCitation[]) => void;
  onFallback?: () => void;
}

/**
 * Validates and defensively scrubs `groundingCitations` returned by `POST /api/gemini`
 * so only typed statutory and workspace citation metadata reaches UI panels.
 */
export function sanitizeGroundingCitations(raw: unknown): GroundingCitation[] {
  if (!Array.isArray(raw)) return [];
  const out: GroundingCitation[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const scrubbed = geminiService.scrubParcelData(item as Record<string, unknown>) as Record<string, unknown>;
    const type = scrubbed.type === 'bylaw' || scrubbed.type === 'workspace' ? scrubbed.type : null;
    const id = typeof scrubbed.id === 'string' ? scrubbed.id.trim() : '';
    const source = typeof scrubbed.source === 'string' ? scrubbed.source.trim() : '';
    const title = typeof scrubbed.title === 'string' ? scrubbed.title.trim() : '';
    if (!type || !id || !source) continue;
    out.push({
      type,
      id,
      source,
      title: title || source,
    });
  }
  return out;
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

const GEMINI_COMPACT_ZAR_OPTIONS = {
  fallback: 'N/A',
  millionDecimals: 2,
  trimTrailingZeros: false,
  compactThousands: false,
  spaceAfterSymbol: true,
} as const;

export interface ParcelInsightsContext {
  valuationResult?: unknown;
  riskAssessment?: unknown;
  solarPotential?: unknown;
  nearbyPlaces?: unknown;
  elevation?: number | null;
}

const PARCEL_INSIGHTS_DEFAULT_MAX_CHARS = 7800;

function truncatePromptText(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > maxLen ? `${trimmed.slice(0, Math.max(maxLen - 1, 1))}…` : trimmed;
}

function toFiniteNumberOrUndefined(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return undefined;
}

function summarizeParcelForInsightsPrompt(
  safeParcel: Record<string, unknown>,
  minimal = false
): Record<string, unknown> {
  const summary: Record<string, unknown> = {};

  const setText = (key: string, value: unknown, maxLen = 160) => {
    const cleaned = truncatePromptText(value, maxLen);
    if (cleaned) summary[key] = cleaned;
  };
  const setNum = (key: string, value: unknown) => {
    const num = toFiniteNumberOrUndefined(value);
    if (num !== undefined) summary[key] = num;
  };

  const id = truncatePromptText(safeParcel.id, 80) ?? truncatePromptText(extractParcelId(safeParcel), 80);
  const erfNumber = extractErfNumber(safeParcel, id ?? '');
  const suburb = extractSuburbName(safeParcel);
  const valuationZar = extractValuationZar(safeParcel);

  if (id) summary.id = id;
  if (erfNumber) summary.erfNumber = truncatePromptText(erfNumber, 80);
  if (suburb) summary.suburb = truncatePromptText(suburb, 100);
  setText('municipality', safeParcel.municipality, 100);
  setText('zoning', safeParcel.zoning ?? safeParcel.zoningCode, 100);
  setNum('areaSqm', safeParcel.areaSqm ?? safeParcel.extentSqm ?? safeParcel.area);
  if (valuationZar !== null) summary.valuationZar = valuationZar;

  if (minimal) {
    return summary;
  }

  setText('sg26Code', safeParcel.sg26Code, 40);
  setText('allotmentArea', safeParcel.allotmentArea, 100);
  setText('address', safeParcel.address ?? safeParcel.streetAddress, 180);
  setText('zoningDescription', safeParcel.zoningDescription, 200);
  setText('landUse', safeParcel.landUse, 120);
  setText('ward', safeParcel.ward, 60);
  setText('province', safeParcel.province, 80);
  setNum('municipalValuation', safeParcel.municipalValuation);
  setNum('marketValue', safeParcel.marketValue);

  if (typeof safeParcel.floodHazardArea === 'boolean') {
    summary.floodHazardArea = safeParcel.floodHazardArea;
  }
  if (typeof safeParcel.heritageZone === 'boolean') {
    summary.heritageZone = safeParcel.heritageZone;
  }
  if (Array.isArray(safeParcel.overlayZones) && safeParcel.overlayZones.length > 0) {
    summary.overlayZones = safeParcel.overlayZones
      .slice(0, 5)
      .map((z) => truncatePromptText(String(z), 80))
      .filter(Boolean);
  }
  if (Array.isArray(safeParcel.planningRestrictions) && safeParcel.planningRestrictions.length > 0) {
    summary.planningRestrictions = safeParcel.planningRestrictions
      .slice(0, 5)
      .map((r) => truncatePromptText(String(r), 100))
      .filter(Boolean);
  }

  const center = safeParcel.center;
  if (Array.isArray(center) && center.length >= 2) {
    const lng = toFiniteNumberOrUndefined(center[0]);
    const lat = toFiniteNumberOrUndefined(center[1]);
    if (lng !== undefined && lat !== undefined) {
      summary.center = [Number(lng.toFixed(5)), Number(lat.toFixed(5))];
    }
  } else if (center && typeof center === 'object') {
    const c = center as { lat?: unknown; lng?: unknown };
    const lat = toFiniteNumberOrUndefined(c.lat);
    const lng = toFiniteNumberOrUndefined(c.lng);
    if (lat !== undefined && lng !== undefined) {
      summary.center = { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) };
    }
  }

  return summary;
}

function summarizeValuationForPrompt(valuation: unknown): Record<string, unknown> | null {
  if (!valuation || typeof valuation !== 'object') return null;
  const v = scrubParcelProperties(valuation as Record<string, unknown>);
  const summary: Record<string, unknown> = {};

  const numKeys = [
    'estimatedValue',
    'market_value_zar',
    'confidenceScore',
    'confidence_score',
    'rentalEstimate',
    'estimated_yield',
    'price_per_sqm',
    'medianPricePerSqm',
    'municipalValuationZar',
    'valuationVariancePercent',
  ];
  for (const key of numKeys) {
    const num = toFiniteNumberOrUndefined(v[key]);
    if (num !== undefined) summary[key] = num;
  }

  const textKeys = [
    'valuationMethod',
    'valuation_method',
    'confidenceCategory',
    'confidenceGrade',
    'marketSegment',
    'valuationTimestamp',
  ];
  for (const key of textKeys) {
    const txt = truncatePromptText(v[key], 100);
    if (txt) summary[key] = txt;
  }

  if (Array.isArray(v.keyDrivers) && v.keyDrivers.length > 0) {
    summary.keyDrivers = v.keyDrivers
      .slice(0, 5)
      .map((d) => truncatePromptText(String(d), 100))
      .filter(Boolean);
  }

  if (Object.keys(summary).length === 0) {
    for (const [k, val] of Object.entries(v)) {
      if (Object.keys(summary).length >= 6) break;
      if (typeof val === 'number' && Number.isFinite(val)) {
        summary[k] = val;
      } else if (typeof val === 'boolean') {
        summary[k] = val;
      } else if (typeof val === 'string') {
        const txt = truncatePromptText(val, 100);
        if (txt) summary[k] = txt;
      }
    }
  }

  return Object.keys(summary).length > 0 ? summary : null;
}

function summarizeRiskForPrompt(risk: unknown): Record<string, unknown> | null {
  if (!risk || typeof risk !== 'object') return null;
  const r = scrubParcelProperties(risk as Record<string, unknown>);
  const summary: Record<string, unknown> = {};

  const numKeys = ['overall_risk_score', 'overallRiskScore', 'score', 'floodScore', 'wildfireScore'];
  for (const key of numKeys) {
    const num = toFiniteNumberOrUndefined(r[key]);
    if (num !== undefined) summary[key] = num;
  }

  const textKeys = [
    'risk_level',
    'riskLevel',
    'level',
    'flood_risk',
    'floodRisk',
    'wildfire_risk',
    'wildfireRisk',
    'heritage_risk',
    'heritageRisk',
    'summary',
  ];
  for (const key of textKeys) {
    const txt = truncatePromptText(r[key], 160);
    if (txt) summary[key] = txt;
  }

  const rawFactors = Array.isArray(r.risk_factors)
    ? r.risk_factors
    : Array.isArray(r.riskFactors)
      ? r.riskFactors
      : Array.isArray(r.factors)
        ? r.factors
        : null;

  if (rawFactors && rawFactors.length > 0) {
    summary.riskFactors = rawFactors
      .slice(0, 6)
      .map((item) => {
        if (typeof item === 'string') return truncatePromptText(item, 100);
        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          const compactFactor: Record<string, unknown> = {};
          const factorName = truncatePromptText(obj.factor ?? obj.name ?? obj.category ?? obj.title, 80);
          const severity = truncatePromptText(obj.severity ?? obj.level, 40);
          const score = toFiniteNumberOrUndefined(obj.score);
          if (factorName) compactFactor.factor = factorName;
          if (severity) compactFactor.severity = severity;
          if (score !== undefined) compactFactor.score = score;
          return Object.keys(compactFactor).length > 0 ? compactFactor : null;
        }
        return null;
      })
      .filter(Boolean);
  }

  if (Object.keys(summary).length === 0) {
    for (const [k, val] of Object.entries(r)) {
      if (Object.keys(summary).length >= 6) break;
      if (typeof val === 'number' && Number.isFinite(val)) {
        summary[k] = val;
      } else if (typeof val === 'boolean') {
        summary[k] = val;
      } else if (typeof val === 'string') {
        const txt = truncatePromptText(val, 120);
        if (txt) summary[k] = txt;
      }
    }
  }

  return Object.keys(summary).length > 0 ? summary : null;
}

function summarizeSolarForPrompt(solar: unknown): Record<string, unknown> | null {
  if (!solar || typeof solar !== 'object') return null;
  const s = solar as Record<string, unknown>;
  const summary: Record<string, unknown> = {};
  const numKeys = [
    'maxArrayPanelsCount',
    'maxArrayAreaMeters2',
    'maxSunshineHoursPerYear',
    'carbonOffsetFactorKgPerMwh',
    'yearlyEnergyDcKwh',
    'annualEnergyKwh',
  ];
  for (const key of numKeys) {
    const num = toFiniteNumberOrUndefined(s[key]);
    if (num !== undefined) summary[key] = num;
  }
  return Object.keys(summary).length > 0 ? summary : null;
}

function summarizeNearbyPlacesForPrompt(places: unknown): Array<Record<string, string>> | null {
  if (!Array.isArray(places) || places.length === 0) return null;
  const compact = places
    .slice(0, 5)
    .map((place) => {
      if (typeof place === 'string') {
        const name = truncatePromptText(place, 80);
        return name ? { displayName: name } : null;
      }
      if (!place || typeof place !== 'object') return null;
      const p = place as {
        displayName?: string | { text?: string };
        name?: string;
        type?: string;
        primaryType?: string;
      };
      const rawName = typeof p.displayName === 'string'
        ? p.displayName
        : p.displayName?.text ?? p.name;
      const displayName = truncatePromptText(rawName, 80);
      const type = truncatePromptText(p.type ?? p.primaryType, 50);
      const entry: Record<string, string> = {};
      if (displayName) entry.displayName = displayName;
      if (type) entry.type = type;
      return Object.keys(entry).length > 0 ? entry : null;
    })
    .filter((entry): entry is Record<string, string> => entry !== null);

  return compact.length > 0 ? compact : null;
}

/**
 * Deterministically serializes scrubbed parcel data and summarized context
 * into a prompt guaranteed to stay within the server's 8000-character limit
 * (defaulting to a 7,800-character budget).
 */
export function buildBoundedParcelInsightsPrompt(
  parcel: Partial<ParcelRecord>,
  context?: ParcelInsightsContext,
  maxChars = PARCEL_INSIGHTS_DEFAULT_MAX_CHARS
): string {
  const hardLimit = Math.min(Math.max(maxChars, 500), 8000);
  const safeData = scrubParcelProperties(
    (parcel && typeof parcel === 'object' ? parcel : {}) as Record<string, unknown>
  );

  const fullParcelSummary = summarizeParcelForInsightsPrompt(safeData, false);
  const minimalParcelSummary = summarizeParcelForInsightsPrompt(safeData, true);

  const valuationSummary = context ? summarizeValuationForPrompt(context.valuationResult) : null;
  const riskSummary = context ? summarizeRiskForPrompt(context.riskAssessment) : null;
  const solarSummary = context ? summarizeSolarForPrompt(context.solarPotential) : null;
  const nearbySummary = context ? summarizeNearbyPlacesForPrompt(context.nearbyPlaces) : null;
  const elevationMeters =
    context && typeof context.elevation === 'number' && Number.isFinite(context.elevation)
      ? Math.round(context.elevation)
      : null;

  const renderPrompt = (options: {
    parcelObj: Record<string, unknown>;
    includeValuation: boolean;
    includeRisk: boolean;
    includeSolar: boolean;
    includeNearby: boolean;
    includeElevation: boolean;
  }): string => {
    const contextLines: string[] = [];
    if (options.includeValuation && valuationSummary) {
      contextLines.push(`Calculated Valuation Context: ${JSON.stringify(valuationSummary)}`);
    }
    if (options.includeRisk && riskSummary) {
      contextLines.push(`Risk & Compliance Assessment: ${JSON.stringify(riskSummary)}`);
    }
    if (options.includeSolar && solarSummary) {
      contextLines.push(`Solar Potential: ${JSON.stringify(solarSummary)}`);
    }
    if (options.includeNearby && nearbySummary) {
      contextLines.push(`Nearby Places (500m): ${JSON.stringify(nearbySummary)}`);
    }
    if (options.includeElevation && context) {
      contextLines.push(
        `Elevation: ${elevationMeters !== null ? `${elevationMeters} meters` : 'Unknown'}`
      );
    }

    const contextBlock = contextLines.length > 0 ? `\n${contextLines.join('\n')}\n` : '\n';
    const elevationFocus =
      options.includeElevation && elevationMeters !== null ? ` at ${elevationMeters}m` : '';

    return [
      'Analyze this property for investment potential and market context.',
      `Property Data: ${JSON.stringify(options.parcelObj)}${contextBlock}`,
      'Focus on:',
      '1. Investment Yield Potential.',
      '2. Local Area Trends & Amenities (highlight the nearby places).',
      `3. Environmental, Topography & Energy (highlight solar potential and elevation${elevationFocus}).`,
      '4. Development Constraints or Risks.',
      '',
      'Use Markdown formatting with bold headers.',
    ].join('\n');
  };

  const candidates = [
    {
      parcelObj: fullParcelSummary,
      includeValuation: true,
      includeRisk: true,
      includeSolar: true,
      includeNearby: true,
      includeElevation: true,
    },
    {
      parcelObj: fullParcelSummary,
      includeValuation: true,
      includeRisk: true,
      includeSolar: true,
      includeNearby: false,
      includeElevation: true,
    },
    {
      parcelObj: fullParcelSummary,
      includeValuation: true,
      includeRisk: true,
      includeSolar: false,
      includeNearby: false,
      includeElevation: false,
    },
    {
      parcelObj: fullParcelSummary,
      includeValuation: true,
      includeRisk: false,
      includeSolar: false,
      includeNearby: false,
      includeElevation: false,
    },
    {
      parcelObj: fullParcelSummary,
      includeValuation: false,
      includeRisk: false,
      includeSolar: false,
      includeNearby: false,
      includeElevation: false,
    },
    {
      parcelObj: minimalParcelSummary,
      includeValuation: false,
      includeRisk: false,
      includeSolar: false,
      includeNearby: false,
      includeElevation: false,
    },
  ];

  let prompt = '';
  for (const candidate of candidates) {
    prompt = renderPrompt(candidate);
    if (prompt.length <= hardLimit) {
      return prompt;
    }
  }

  return prompt.slice(0, hardLimit);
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
          `- **Range:** ${formatZarCompact(valuationSummary.minZar, GEMINI_COMPACT_ZAR_OPTIONS)} – ${formatZarCompact(valuationSummary.maxZar, GEMINI_COMPACT_ZAR_OPTIONS)}`,
          `- **Median valuation:** ${formatZarCompact(valuationSummary.medianZar, GEMINI_COMPACT_ZAR_OPTIONS)}`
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
          `- **Viewport median valuation:** ${formatZarCompact(valuationSummary.medianZar, GEMINI_COMPACT_ZAR_OPTIONS)}`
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
        `- **Valuations (${valuationSummary.count} valued):** Min ${formatZarCompact(valuationSummary.minZar, GEMINI_COMPACT_ZAR_OPTIONS)} | Median ${formatZarCompact(valuationSummary.medianZar, GEMINI_COMPACT_ZAR_OPTIONS)} | Max ${formatZarCompact(valuationSummary.maxZar, GEMINI_COMPACT_ZAR_OPTIONS)}`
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
    signal?: AbortSignal,
    options?: StreamMarketChatOptions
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
      const boundedPrompt = buildBoundedMarketChatPrompt(
        query,
        viewportStats,
        (parcel) => this.scrubParcelData(parcel),
        7800
      );
      const sanitizedRagContext = options?.ragContext
        ? this.scrubParcelData(options.ragContext as Record<string, unknown>)
        : undefined;
      const response = await fetch('/api/gemini', {
        method: 'POST',
        headers: authHeaders(idToken),
        signal,
        body: JSON.stringify({
          action: 'chat',
          payload: {
            message: query.trim().slice(0, 4000) || 'Viewport market query',
            prompt: boundedPrompt,
            systemInstruction: `${SYSTEM_INSTRUCTION} Provide a concise, analytical response regarding current market trends based ONLY on the viewport aggregates and scrubbed parcels provided. ${MARKET_CHAT_CITATION_INSTRUCTION}`,
            ...(sanitizedRagContext ? { ragContext: sanitizedRagContext } : {}),
          }
        }),
      });

      if (signal?.aborted) return;

      // HTTP 401 (missing/invalid token) degrades to local fallback, never a crash.
      if (response.status === 401) {
        yield* this.streamLocalMarketChat(query, viewportStats as Record<string, any>, signal);
        return;
      }
      const data = await response.json().catch(() => null);
      if (signal?.aborted) return;
      if (response.status === 429 || Boolean(data?.isQuotaExceeded)) {
        yield "⚠️ **AI Quota Exceeded**: The free tier of the Gemini API has a limit of 20 requests per minute. Please wait 60 seconds and try again.";
        return;
      }
      if (response.ok && data?.text) {
        if (options?.onGroundingCitations) {
          options.onGroundingCitations(sanitizeGroundingCitations(data.groundingCitations));
        }
        yield data.text;
        return;
      }
      // Non-2xx responses (e.g. 500/502 without fallback flag), explicit fallback,
      // or empty text degrade cleanly to local viewport analysis instead of an empty bubble.
      yield* this.streamLocalMarketChat(query, viewportStats as Record<string, any>, signal);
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
        return null;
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
      if (options?.onGroundingCitations) {
        options.onGroundingCitations(sanitizeGroundingCitations(data.groundingCitations));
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

  /**
   * Generates text via `POST /api/gemini` and returns both the drafted text
   * and any verified statutory/workspace `groundingCitations`.
   * Delegates to `generateText` so existing callers and test mocks stay compatible.
   */
  async generateTextWithCitations(
    prompt: string,
    systemInstruction: string = SYSTEM_INSTRUCTION,
    signal?: AbortSignal,
    options?: GenerateTextOptions
  ): Promise<GenerateTextWithCitationsResult | null> {
    let groundingCitations: GroundingCitation[] = [];
    const text = await this.generateText(prompt, systemInstruction, signal, {
      ...options,
      onGroundingCitations: (citations) => {
        groundingCitations = citations;
        options?.onGroundingCitations?.(citations);
      },
    });
    if (!text) return null;
    return { text, groundingCitations };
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
    context?: ParcelInsightsContext,
    opts?: StreamParcelInsightsOptions,
  ) {
    const signal = opts?.signal;
    if (signal?.aborted) return;

    const prompt = buildBoundedParcelInsightsPrompt(parcel, context);

    // PATH A — Firebase AI Logic SDK (on-device preferred)
    if (opts?.provider === 'firebase-ai') {
      try {
        if (signal?.aborted) return;
        console.log('[GeminiService] Routing parcel insights via Firebase AI Logic SDK...');
        for await (const chunk of firebaseAi.streamContent(prompt, {
          provider: 'firebase-ai',
          systemInstruction: SYSTEM_INSTRUCTION,
        })) {
          if (signal?.aborted) return;
          yield chunk;
        }
        return;
      } catch (sdkErr: unknown) {
        if (signal?.aborted || isAbortError(sdkErr)) {
          return;
        }
        const message = sdkErr instanceof Error ? sdkErr.message : String(sdkErr);
        console.warn(`[GeminiService] Firebase AI SDK stream failed (${message}). Falling back to proxy...`);
        // falls through to proxy
      }
    }

    // PATH B — /api/gemini server proxy (with graceful local heuristic fallback)
    try {
      const idToken = await resolveIdToken();
      if (signal?.aborted) return;

      const sanitizedRagContext = opts?.ragContext
        ? this.scrubParcelData(opts.ragContext as Record<string, unknown>)
        : undefined;

      const response = await fetch('/api/gemini', {
        method: 'POST',
        headers: authHeaders(idToken),
        signal,
        body: JSON.stringify({
          action: 'insights',
          payload: {
            prompt,
            systemInstruction: SYSTEM_INSTRUCTION,
            ...(sanitizedRagContext ? { ragContext: sanitizedRagContext } : {}),
          },
        }),
      });

      if (signal?.aborted) return;

      // HTTP 401 (guest/expired token) routes to the local fallback below,
      // never an error yield — guests keep working parcel insights.
      if (response.status === 401) {
        console.info("[GeminiService] Unauthenticated insights request, falling back to local deterministic spatial intelligence engine.");
        if (signal?.aborted) return;
        opts?.onFallback?.();
        yield* this.streamLocalParcelInsights(parcel, context);
        return;
      }

      const data = await response.json().catch(() => null);
      if (signal?.aborted) return;

      if (response.status === 429 || Boolean(data?.isQuotaExceeded)) {
        yield "### ⚠️ Quota Limit Reached\nThe urban intelligence engine has exceeded its current request limit (20 RPM for the free tier). Regular analysis will resume in approximately 60 seconds.";
        return;
      }

      if (response.ok && data?.text) {
        if (opts?.onGroundingCitations) {
          opts.onGroundingCitations(sanitizeGroundingCitations(data.groundingCitations));
        }
        yield data.text;
        return;
      }

      // If proxy response was not ok or returned empty text, trigger deterministic local engine
      console.info("[GeminiService] Upstream proxy unavailable, falling back to local deterministic spatial intelligence engine.");
      if (signal?.aborted) return;
      opts?.onFallback?.();
      yield* this.streamLocalParcelInsights(parcel, context);
    } catch (e: unknown) {
      if (signal?.aborted || isAbortError(e)) {
        return;
      }
      console.warn("[GeminiService] Network failure reaching AI proxy, using local engine fallback:", e instanceof Error ? e.message : String(e));
      opts?.onFallback?.();
      yield* this.streamLocalParcelInsights(parcel, context);
    }
  }
};
