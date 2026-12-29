/**
 * ============================================================
 * FILE: src/types/geminiProxy.ts
 * PURPOSE:
 *   Shared typed request and response contract for POST /api/gemini across
 *   the Express route handler (src/server/routes/geminiRoutes.ts) and all
 *   browser AI clients (geminiService, siteAssemblyService, firebaseAi).
 *
 * RESPONSIBILITIES:
 *   - Define discriminated request unions for parseQuery, chat, insights,
 *     and areaSummary actions.
 *   - Type optional streaming (stream) and structured JSON output fields
 *     (responseMimeType, responseSchema).
 *   - Define non-streaming JSON response, SSE stream frame, and error shapes.
 *   - Export canonical server/client payload length limits.
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth for the /api/gemini HTTP/SSE protocol contract so
 *   client callers and server validation stay aligned.
 *
 * KEY ELEMENTS:
 *   - GeminiProxyAction, GeminiProxyRequest
 *   - GeminiParseQueryPayload, GeminiChatPayload, GeminiInsightsPayload,
 *     GeminiAreaSummaryPayload
 *   - GeminiProxyTextResponse, GeminiProxyStreamFrame, GeminiProxyErrorResponse
 *   - GEMINI_MAX_QUERY_LENGTH, GEMINI_MAX_MESSAGE_LENGTH, GEMINI_MAX_PROMPT_LENGTH
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript types and constants).
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to unify /api/gemini contract with typed actions,
 *     structured JSON options, and SSE streaming frames.
 * ============================================================
 */

export type GeminiProxyAction = 'parseQuery' | 'chat' | 'insights' | 'areaSummary';

export const GEMINI_MAX_QUERY_LENGTH = 2000;
export const GEMINI_MAX_MESSAGE_LENGTH = 4000;
export const GEMINI_MAX_PROMPT_LENGTH = 8000;

export type GeminiResponseSchema = Record<string, unknown>;

export interface GeminiParseQueryPayload {
  query: string;
}

export interface GeminiChatPayload {
  /** Primary user question / message (required on server, <= 4000 chars). */
  message: string;
  /** Optional enriched prompt including scrubbed context (<= 8000 chars). */
  prompt?: string;
  systemInstruction?: string;
  model?: string;
  stream?: boolean;
  enableSearch?: boolean;
  enableThinking?: boolean;
  responseMimeType?: string;
  responseSchema?: GeminiResponseSchema;
}

export interface GeminiInsightsPayload {
  /** Analysis prompt (<= 8000 chars). */
  prompt: string;
  systemInstruction?: string;
  model?: string;
  stream?: boolean;
  enableSearch?: boolean;
  enableThinking?: boolean;
  responseMimeType?: string;
  responseSchema?: GeminiResponseSchema;
}

export interface GeminiAreaSummaryPayload {
  references?: {
    center?: [number, number];
    erfNumber?: string;
    parcelRef?: string;
    include?: string[];
  };
  evidencePacket?: Record<string, unknown>;
}

export type GeminiProxyRequest =
  | { action: 'parseQuery'; payload: GeminiParseQueryPayload }
  | { action: 'chat'; payload: GeminiChatPayload }
  | { action: 'insights'; payload: GeminiInsightsPayload }
  | { action: 'areaSummary'; payload: GeminiAreaSummaryPayload };

export interface GeminiProxyTextResponse {
  text: string | null;
  fallback?: boolean;
  warning?: string;
  error?: string;
  isQuotaExceeded?: boolean;
  isUnavailable?: boolean;
}

export interface GeminiProxyStreamFrame {
  text?: string;
  chunk?: string;
  fallback?: boolean;
  warning?: string;
  error?: string;
  isQuotaExceeded?: boolean;
  isUnavailable?: boolean;
}

export interface GeminiProxyErrorResponse {
  error: string;
  text?: null;
  fallback?: boolean;
  isQuotaExceeded?: boolean;
  isUnavailable?: boolean;
  code?: string;
}
