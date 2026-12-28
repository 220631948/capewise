/**
 * ============================================================
 * FILE: src/server/ai/geminiGateway.ts
 * PURPOSE:
 *   Single unified, fail-closed server-side gateway for all outbound
 *   Google Gemini (@google/genai) inference calls across Express routes,
 *   the agent planner, and Firebase Cloud Functions.
 *
 * RESPONSIBILITIES:
 *   - Enforce mandatory POPIA scrubbing on prompt text, system instructions,
 *     and optional structured payloads before any Gemini SDK invocation
 *   - Fail closed with PopiaScrubError (HTTP 500) if scrubbing throws,
 *     guaranteeing zero unscrubbed data reaches @google/genai
 *   - Never log raw unscrubbed prompts or redacted PII values
 *   - Expose loadGenAiSchemaTypes() so callers building responseSchema do
 *     not import @google/genai directly
 *
 * ARCHITECTURE ROLE:
 *   The sole module permitted to import @google/genai and invoke
 *   ai.models.generateContent across src/, server.ts, and functions/src/.
 *   Pure TypeScript with zero Express or Firebase imports so src/agent-core/,
 *   Express routes, and Cloud Functions can all share it.
 *
 * KEY ELEMENTS:
 *   - PopiaScrubError
 *   - GeminiGatewayRequest, GeminiGatewayResponse, GeminiClientExecutor
 *   - invokeGeminiGateway, geminiGateway.generateContent
 *   - loadGenAiSchemaTypes
 *
 * DEPENDENCIES:
 *   - @google/genai (dynamic import)
 *   - ../../utils/popiaScrubber (SERVER_POPIA_PROFILE, scrubPopiaValue)
 *
 * DATA FLOW:
 *   Input: GeminiGatewayRequest { apiKey, model, prompt, systemInstruction?, payload?, config?, httpHeaders? }
 *   Output: GeminiGatewayResponse { text, scrubbedPrompt, scrubbedSystemInstruction?, scrubbedPayload? }
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created unified fail-closed POPIA Gemini gateway to close
 *     all six previously bypassed server/agent/function Gemini call sites.
 *
 * AI AGENT NOTES:
 *   - Every server route, agent planner call, and Cloud Function must call
 *     geminiGateway.generateContent() / invokeGeminiGateway() rather than
 *     importing @google/genai directly.
 *   - Never log req.prompt, req.systemInstruction, req.payload, or raw scrub errors.
 * ============================================================
 */

import {
  SERVER_POPIA_PROFILE,
  scrubPopiaValue,
  type PopiaPayloadScrubOptions,
} from '../../utils/popiaScrubber';

export const POPIA_SCRUB_ERROR_MESSAGE =
  'Payload could not be sanitised; request rejected.';

export class PopiaScrubError extends Error {
  readonly statusCode = 500;
  readonly code = 'POPIA_SCRUB_FAILED';

  constructor(message: string = POPIA_SCRUB_ERROR_MESSAGE) {
    super(message);
    this.name = 'PopiaScrubError';
  }
}

export interface GeminiSdkCallParams {
  apiKey: string;
  httpHeaders?: Record<string, string>;
  model: string;
  contents: string;
  config?: Record<string, unknown>;
}

export type GeminiClientExecutor = (
  params: GeminiSdkCallParams
) => Promise<{ text?: string }>;

export interface GeminiGatewayRequest {
  apiKey: string;
  model: string;
  prompt: string;
  systemInstruction?: string;
  payload?: unknown;
  config?: Record<string, unknown>;
  httpHeaders?: Record<string, string>;
  extraScrubKeys?: Iterable<string>;
  /** Optional test seam to capture scrubbed SDK inputs without network calls. */
  generateClient?: GeminiClientExecutor;
  /** Optional test seam to simulate scrubbing failure (fail-closed verification). */
  scrub?: <T>(value: T, options?: PopiaPayloadScrubOptions) => T;
}

export interface GeminiGatewayResponse {
  text: string | undefined;
  scrubbedPrompt: string;
  scrubbedSystemInstruction?: string;
  scrubbedPayload?: unknown;
}

async function defaultGenerateClient(
  params: GeminiSdkCallParams
): Promise<{ text?: string }> {
  const { GoogleGenAI } = await import('@google/genai');
  const ai = new GoogleGenAI({
    apiKey: params.apiKey,
    ...(params.httpHeaders
      ? { httpOptions: { headers: params.httpHeaders } }
      : {}),
  });
  const response = await ai.models.generateContent({
    model: params.model,
    contents: params.contents,
    ...(params.config ? { config: params.config } : {}),
  });
  return { text: response.text };
}

/**
 * Load the @google/genai Type schema enum without requiring callers to import
 * @google/genai directly.
 */
export async function loadGenAiSchemaTypes() {
  const { Type } = await import('@google/genai');
  return Type;
}

/**
 * Fail-closed POPIA Gemini gateway.
 * Scrubs prompt, systemInstruction, config.systemInstruction, and optional
 * structured payload before invoking Gemini. If scrubbing throws any error,
 * rejects immediately with PopiaScrubError (HTTP 500) without calling Gemini.
 */
export async function invokeGeminiGateway(
  request: GeminiGatewayRequest
): Promise<GeminiGatewayResponse> {
  const scrubFn = request.scrub ?? scrubPopiaValue;
  const scrubOptions: PopiaPayloadScrubOptions = {
    popia: SERVER_POPIA_PROFILE,
    ...(request.extraScrubKeys ? { extraScrubKeys: request.extraScrubKeys } : {}),
  };

  let scrubbedPrompt: string;
  let scrubbedSystemInstruction: string | undefined;
  let scrubbedPayload: unknown;
  let sanitizedConfig: Record<string, unknown> | undefined;

  try {
    if (typeof request.prompt !== 'string') {
      throw new Error('Prompt must be a string');
    }
    scrubbedPrompt = scrubFn(request.prompt, scrubOptions);

    if (request.systemInstruction !== undefined) {
      scrubbedSystemInstruction = scrubFn(request.systemInstruction, scrubOptions);
    }

    if (request.payload !== undefined) {
      scrubbedPayload = scrubFn(request.payload, scrubOptions);
    }

    if (request.config !== undefined) {
      const nextConfig: Record<string, unknown> = { ...request.config };
      if (nextConfig.systemInstruction !== undefined) {
        nextConfig.systemInstruction = scrubFn(nextConfig.systemInstruction, scrubOptions);
      }
      if (scrubbedSystemInstruction !== undefined) {
        nextConfig.systemInstruction = scrubbedSystemInstruction;
      }
      sanitizedConfig = nextConfig;
    } else if (scrubbedSystemInstruction !== undefined) {
      sanitizedConfig = { systemInstruction: scrubbedSystemInstruction };
    }
  } catch {
    // Fail closed without logging raw prompt or PII values.
    throw new PopiaScrubError();
  }

  const executor = request.generateClient ?? defaultGenerateClient;
  const result = await executor({
    apiKey: request.apiKey,
    httpHeaders: request.httpHeaders,
    model: request.model,
    contents: scrubbedPrompt,
    config: sanitizedConfig,
  });

  return {
    text: result.text,
    scrubbedPrompt,
    scrubbedSystemInstruction,
    scrubbedPayload,
  };
}

export const geminiGateway = {
  generateContent: invokeGeminiGateway,
  loadSchemaTypes: loadGenAiSchemaTypes,
};
