/**
 * ============================================================
 * FILE: src/types/geminiProxy.ts
 * PURPOSE:
 *   Shared typed request, response, and SSE streaming contracts for
 *   POST /api/gemini across server routes and client AI surfaces
 *   (Market Chat, Site Assembly, Parcel Insights, and Firebase AI fallback).
 *
 * RESPONSIBILITIES:
 *   - Define canonical action discriminator ('parseQuery' | 'chat' | 'insights' | 'areaSummary')
 *   - Define typed payload shapes including optional stream, responseMimeType, and responseSchema
 *   - Define JSON response and SSE stream frame shapes
 *   - Export shared character-limit constants enforced by server and client
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth imported by src/server/routes/geminiRoutes.ts,
 *   src/services/geminiService.ts, src/services/siteAssemblyService.ts,
 *   and src/lib/firebaseAi.ts to prevent proxy contract drift.
 *
 * KEY ELEMENTS:
 *   - GeminiProxyAction, GeminiProxyRequest
 *   - GeminiParseQueryPayload, GeminiChatPayload, GeminiInsightsPayload, GeminiAreaSummaryPayload
 *   - GeminiProxyTextResponse, GeminiProxyStreamFrame
 *   - GEMINI_MAX_QUERY_CHARS, GEMINI_MAX_MESSAGE_CHARS, GEMINI_MAX_PROMPT_CHARS
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript types and constants)
 *
 * DATA FLOW:
 *   Input:  Client services construct GeminiProxyRequest payloads
 *   Output: POST /api/gemini returns GeminiProxyTextResponse or SSE GeminiProxyStreamFrame events
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to unify /api/gemini contract with typed actions,
 *     SSE streaming, and structured JSON schema output.
 * ============================================================
 */

export const GEMINI_MAX_QUERY_CHARS = 2000;
export const GEMINI_MAX_MESSAGE_CHARS = 4000;
export const GEMINI_MAX_PROMPT_CHARS = 8000;

export type GeminiProxyAction = 'parseQuery' | 'chat' | 'insights' | 'areaSummary';

export type GeminiResponseSchema = Record<string, unknown>;

export interface GeminiParseQueryPayload {
  query: string;
}

export interface GeminiGenerationOptions {
  systemInstruction?: string;
  model?: string;
  stream?: boolean;
  enableSearch?: boolean;
  enableThinking?: boolean;
  responseMimeType?: string;
  responseSchema?: GeminiResponseSchema;
}

export interface GeminiChatPayload extends GeminiGenerationOptions {
  message: string;
  prompt?: string;
}

export interface GeminiInsightsPayload extends GeminiGenerationOptions {
  prompt: string;
  message?: string;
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
