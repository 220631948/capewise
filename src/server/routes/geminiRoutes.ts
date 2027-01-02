/**
 * ============================================================
 * FILE: src/server/routes/geminiRoutes.ts
 * PURPOSE:
 *   Handler factories for POST /api/gemini and POST /api/spatial-analyze,
 *   extracted verbatim from server.ts as modularization slice S1. Action
 *   dispatch, input validation order, ID-token gate, PII scrubbing, caching,
 *   quota mapping and response shapes are unchanged.
 *
 * RESPONSIBILITIES:
 *   - parseQuery / chat / insights / areaSummary action routing
 *   - Scrub untrusted payload fields before any value reaches the Gemini SDK
 *   - Gate chat/insights on a verified Firebase ID token
 *   - Fall back deterministically when GEMINI_API_KEY is absent
 *   - Map 429/503 model errors to the original status/message contract
 *   - Synthesize geospatial text for POST /api/spatial-analyze
 *
 * ARCHITECTURE ROLE:
 *   Backend route module for the Express host in server.ts. Registration,
 *   geminiLimiter and requireAuth stay inline in server.ts so middleware
 *   composition is untouched and scripts/route-auth-parity.test.ts keeps
 *   asserting against real source text. (scrubLlmPayload lived here as a
 *   middleware and was deleted 2026-12-17: it had no importer, could not scrub
 *   req.body, and failed open.)
 *
 * KEY ELEMENTS:
 *   - GeminiRouteDependencies
 *   - createGeminiHandler, createSpatialAnalyzeHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler), node:crypto, firebase-admin/firestore
 *   - @google/genai (dynamic import inside each handler, unchanged)
 *   - ../../services/SpatialComputationService.ts (coctFY2025)
 *   - ../services/solar/solarProviderKey.ts, ../data/wardDemographics.ts
 *   - ../middleware/llmPayloadScrubber.ts (scrubObject)
 *   - ../quota/tenantQuotaGuard.ts (checkTenantQuota, recordTenantQuotaCall, QUOTA_RESPONSES)
 *   - ../http/sendSafeError.ts (sendSafeError)
 *   - injected: getDb, getAdminApp (lazy accessor) or adminApp (optional for tests)
 *
 * DATA FLOW:
 *   Input: JSON action/payload with optional Bearer ID token.
 *   Output: text/fallback JSON, area summary JSON, or structured validation
 *   and ID-token errors.
 *
 * CHANGE NOTES:
 *   - Handler bodies are wired directly into server.ts (single canonical source).
 *   - VQ-004 tenant quota checks delegate to checkTenantQuota/recordTenantQuotaCall
 *     using injected getDb() and fail closed with QUOTA_RESPONSES + sendSafeError.
 *   - PII scrubbing is contract-bearing: never remove scrubObject(payload).
 *   - areaSummary runs quota gate before upstream fetches, executes all 5 upstream
 *     HTTP calls concurrently with AbortSignal.timeout via Promise.allSettled,
 *     and unifies areaSummaries cache reads/updates/writes on `${tenantId}_${evidenceHash}`
 *     with hex `inputHash` matching and Firestore Timestamp `expiresAt`.
 *   - 2026-12-31: Aligned parseQuery prompt zoning instructions with canonical
 *     ZONING_OPTIONS labels ('Residential', 'Commercial', 'Industrial',
 *     'Mixed Use', 'Agricultural', 'Open Space', 'Transport', 'Local Business',
 *     'Community Use') instead of short codes.
 *   - 2026-12-28: Enforced explicit per-call timeouts around ai.models.generateContent,
 *     replaced invalid hardcoded gemini-3.5-flash with gemini-2.5-flash, mapped
 *     non-429/non-503 upstream errors to HTTP 502/504 with sanitized messages,
 *     and added Sentry reporting on upstream failures.
 *
 * AI AGENT NOTES:
 *   - Do not add auth to parseQuery here; it is intentionally public behind
 *     the inline rate limiter.
 *   - Do not hardcode statutory rates; call coctFY2025().
 *   - Keep the exact error strings; the characterization tests pin them.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { GenerateContentParameters } from '@google/genai';
import type { Auth } from 'firebase-admin/auth';
import { App } from 'firebase-admin/app';
import type { Firestore } from 'firebase-admin/firestore';
import { scrubObject } from '../middleware/llmPayloadScrubber.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import { QUOTA_RESPONSES } from '../quota/tenantQuotaGuard.ts';
import {
  AreaSummaryError,
  synthesizeAreaSummary,
} from '../services/areaSummarySynthesisService.ts';
import {
  captureServerException,
  captureServerMessage,
} from '../sentry.ts';
import {
  retrieveBylawsAndNotes,
  type LexicalRagQuery,
  type LexicalRagResponse,
} from '../rag/lexicalRagService.ts';
import type { RequesterScope } from '../../db/operations.ts';

export interface GeminiRagContextPayload {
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

export interface GeminiRouteDependencies {
  adminAuth?: Auth | null;
  getAdminAuth?: () => Auth | null;
  getAdminApp?: () => App | null;
  adminApp?: App | null;
  getDb?: () => Firestore | null;
  geminiTimeoutMs?: number;
  captureException?: typeof captureServerException;
  captureMessage?: typeof captureServerMessage;
  retrieveBylawsAndNotes?: (
    input: LexicalRagQuery,
    scope: RequesterScope
  ) => Promise<LexicalRagResponse>;
  createAiClient?: (apiKey: string) => Promise<{
    models: {
      generateContent: (args: {
        model: string;
        contents: unknown;
        config?: unknown;
      }) => Promise<{ text?: string }>;
    };
  }>;
}

type GeminiGenerateContentClient = {
  models: {
    generateContent: (
      params: GenerateContentParameters,
    ) => Promise<{ text?: string }>;
  };
};

const DEFAULT_GEMINI_TIMEOUT_MS = 25_000;

function isTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: unknown; code?: unknown };
  return (
    e.name === 'AbortError' ||
    e.name === 'TimeoutError' ||
    e.code === 'ETIMEDOUT'
  );
}

function safeErrorText(err: unknown): string {
  try {
    return JSON.stringify(err) ?? '';
  } catch {
    return err instanceof Error ? err.message : String(err);
  }
}

async function generateContentWithTimeout(
  ai: GeminiGenerateContentClient,
  params: GenerateContentParameters,
  timeoutMs: number,
): Promise<{ text?: string }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const timeoutErr = new DOMException(
        `Gemini request timed out after ${timeoutMs}ms`,
        'TimeoutError',
      );
      controller.abort(timeoutErr);
      reject(timeoutErr);
    }, timeoutMs);
  });

  const mergedConfig = {
    ...(params.config ?? {}),
    abortSignal: controller.signal,
  };

  try {
    const genPromise = ai.models.generateContent({
      ...params,
      config: mergedConfig,
    });
    void genPromise.catch(() => {});
    return await Promise.race([genPromise, timeoutPromise]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function createGeminiHandler(deps: GeminiRouteDependencies): RequestHandler {
  const resolveAdminAuth = () => (deps.getAdminAuth ? deps.getAdminAuth() : (deps.adminAuth ?? null));
  const resolveDb = () => (deps.getDb ? deps.getDb() : null);
  const geminiTimeoutMs = deps.geminiTimeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;
  const captureException = deps.captureException ?? captureServerException;
  const captureMessage = deps.captureMessage ?? captureServerMessage;
  return async (req, res) => {
    const adminAuth = resolveAdminAuth();
    const { action, payload } = req.body;
    // VQ-001 / BL-01: authoritative server-side PII scrub. Runs BEFORE any
    // value from the request can reach the Gemini SDK, for every action
    // including the public parseQuery. Fail closed: if scrubbing throws we do
    // NOT forward the payload.
    if (payload && typeof payload === 'object') {
      try {
        scrubObject(payload);
      } catch {
        return res.status(500).json({ error: 'Payload could not be sanitised; request rejected.' });
      }
    }
    const apiKey = process.env.GEMINI_API_KEY;

    // Quota-burn & Prompt injection guardrails (TD-1)
    if (action === 'parseQuery') {
      if (!payload?.query || typeof payload.query !== 'string' || payload.query.length > 2000) {
        return res.status(400).json({ error: 'Query required as string <= 2000 chars.' });
      }
    } else if (action === 'chat') {
      if (!payload?.message || typeof payload.message !== 'string' || payload.message.length > 4000) {
        return res.status(400).json({ error: 'Message required as string <= 4000 chars.' });
      }
    }
    // The prompt itself was previously uncapped for chat/insights, unlike
    // message above. Real chat clients send `prompt`, not `message`, so this
    // branch must not be consumed by the chat check above.
    if (action === 'chat' || action === 'insights') {
      if (payload?.prompt !== undefined &&
          (typeof payload.prompt !== 'string' || payload.prompt.length > 8000)) {
        return res.status(400).json({ error: 'Prompt must be a string <= 8000 chars.' });
      }
    }

    // TD-1 (Resolved 2026-09-14): ID-gate expensive chat/insights actions —
    // mirror the areaSummary token-gate pattern. Runs AFTER input validation
    // above and BEFORE any model call below. parseQuery stays public
    // (cheap model + limiter + validation).
    let verifiedChatIdentity: { uid: string; tenantId: string; isSuperAdmin: boolean } | null = null;
    if (action === 'chat' || action === 'insights') {
      const idToken = req.headers.authorization?.split('Bearer ')[1];
      if (!idToken) {
        return res.status(401).json({ error: 'Unauthorized: Missing ID token for Gemini chat/insights.' });
      }
      try {
        if (!adminAuth) throw new Error('Firebase Admin Auth not initialized');
        const decoded = (await adminAuth.verifyIdToken(idToken)) as {
          uid?: string;
          tenantId?: string;
          role?: string;
          isSuperAdmin?: boolean;
        };
        const uid = typeof decoded?.uid === 'string' ? decoded.uid : '';
        if (!uid) {
          return res.status(401).json({ error: 'Invalid or expired ID token.' });
        }
        verifiedChatIdentity = {
          uid,
          tenantId: typeof decoded.tenantId === 'string' && decoded.tenantId.trim() ? decoded.tenantId.trim() : uid,
          isSuperAdmin: decoded.role === 'super_admin' || decoded.isSuperAdmin === true,
        };
      } catch {
        return res.status(401).json({ error: 'Invalid or expired ID token.' });
      }
    }
    
    if (!apiKey) {
      if (action === 'areaSummary') {
        const packet = payload?.evidencePacket ?? {};
        return res.status(200).json({
          fallback: true,
          warning: "Gemini API key not configured on server. Deterministic template summary active.",
          facts: `Parcel ${packet?.parcel?.erfNumber ?? 'UNKNOWN'} in ${packet?.parcel?.suburb ?? 'unknown suburb'}. Zoning ${packet?.zoning?.code ?? 'unknown'}. Evidence packet hash ${packet?.evidenceHash ?? 'n/a'}.`,
          interpretation: 'AI synthesis unavailable (missing server key). Shown values are template-derived from supplied evidence only.',
          unavailable: ['ai-synthesis'],
          evidenceTable: [],
          evidenceHash: packet?.evidenceHash ?? null,
        });
      }
      return res.status(200).json({ 
        text: null, 
        fallback: true, 
        warning: "Gemini API key not configured on server. Client fallback active." 
      });
    }

    try {
      const ai = deps.createAiClient
        ? await deps.createAiClient(apiKey)
        : await (async () => {
            const { GoogleGenAI } = await import("@google/genai");
            return new GoogleGenAI({
              apiKey,
              httpOptions: {
                headers: {
                  'User-Agent': 'aistudio-build',
                }
              }
            });
          })();

      if (action === 'parseQuery') {
        const result = await generateContentWithTimeout(
          ai,
          {
            model: "gemini-3-flash-preview",
            contents: `Parse the following search query into spatial mapping filters JSON: "${payload.query}"
          
          The available filters are:
          - priceMin (number)
          - priceMax (number)
          - municipality (string)
          - zoning (array of canonical labels from: 'Residential', 'Commercial', 'Industrial', 'Mixed Use', 'Agricultural', 'Open Space', 'Transport', 'Local Business', 'Community Use')
          - propertyExtentsMin (number in square meters)
          - propertyExtentsMax (number in square meters)
          - keyword (string)
          
          Return ONLY the JSON object.`,
            config: {
              responseMimeType: "application/json",
            },
          },
          geminiTimeoutMs,
        );
        return res.json({ text: result.text });
      } else if (action === 'chat' || action === 'insights') {
        const config: any = {
          systemInstruction: payload.systemInstruction,
        };
        
        let targetModel = payload.model || "gemini-2.5-flash";
        
        if (payload.enableSearch) {
          targetModel = "gemini-2.5-flash";
          config.tools = [{ googleSearch: {} }];
        }
        
        if (payload.enableThinking) {
          targetModel = "gemini-3.1-pro-preview";
          config.thinkingConfig = { thinkingBudgetTokens: 1024, thinkingLevel: "HIGH" };
          // Disable maxOutputTokens when using thinking
          delete config.maxOutputTokens;
        }

        let outboundContents: unknown = payload.prompt ?? payload.message ?? '';
        let groundingCitations: Array<{
          type: 'bylaw' | 'workspace';
          id: string;
          source: string;
          title: string;
          effectiveDate?: string;
          amendmentSource?: string;
          verificationStatus?: string;
        }> | undefined;

        const ragCtx = payload?.ragContext as GeminiRagContextPayload | undefined;
        if (ragCtx && typeof ragCtx === 'object' && ragCtx.enabled !== false && verifiedChatIdentity) {
          const zoningSet = new Set<string>();
          for (const z of [
            ...(Array.isArray(ragCtx.zoningCodes) ? ragCtx.zoningCodes : []),
            ragCtx.currentZoning,
            ragCtx.proposedZoning,
          ]) {
            if (typeof z === 'string' && z.trim()) {
              zoningSet.add(z.trim().toUpperCase());
            }
          }

          const ragQueryText =
            typeof ragCtx.query === 'string' && ragCtx.query.trim()
              ? ragCtx.query.trim()
              : typeof outboundContents === 'string'
                ? outboundContents.slice(0, 500)
                : '';

          const ragQuery: LexicalRagQuery = {
            query: ragQueryText,
            zoningCodes: Array.from(zoningSet),
            sectionRef: typeof ragCtx.sectionRef === 'string' ? ragCtx.sectionRef.slice(0, 80) : undefined,
            erfNumber: typeof ragCtx.erfNumber === 'string' ? ragCtx.erfNumber.slice(0, 64) : undefined,
            suburb: typeof ragCtx.suburb === 'string' ? ragCtx.suburb.slice(0, 80) : undefined,
            center: Array.isArray(ragCtx.center) && ragCtx.center.length === 2 ? ragCtx.center : undefined,
            radiusMeters: typeof ragCtx.radiusMeters === 'number' ? ragCtx.radiusMeters : undefined,
            includeBylaws: ragCtx.includeBylaws !== false,
            includeWorkspaceNotes: ragCtx.includeWorkspaceNotes !== false,
            limit: typeof ragCtx.limit === 'number' ? ragCtx.limit : 6,
          };

          const scope: RequesterScope = {
            uid: verifiedChatIdentity.uid,
            tenantId: verifiedChatIdentity.tenantId,
            isSuperAdmin: verifiedChatIdentity.isSuperAdmin,
          };

          try {
            const ragResult = deps.retrieveBylawsAndNotes
              ? await deps.retrieveBylawsAndNotes(ragQuery, scope)
              : await retrieveBylawsAndNotes(ragQuery, scope, {
                  firestoreDb: resolveDb(),
                });

            // Re-scrub retrieved payload defensively before injecting into prompt
            scrubObject(ragResult);

            if (ragResult.groundingText) {
              outboundContents = `${String(outboundContents)}\n\n---\n${ragResult.groundingText}\n---`;
            }

            groundingCitations = [
              ...ragResult.clauses.map((c) => ({
                type: 'bylaw' as const,
                id: c.clauseCode,
                source: `${c.instrument} ${c.sectionNumber}`,
                title: c.title,
                effectiveDate: c.effectiveDate,
                amendmentSource: c.amendmentSource,
                verificationStatus: c.verificationStatus,
              })),
              ...ragResult.workspaceRecords.map((w) => ({
                type: 'workspace' as const,
                id: w.id,
                source: `workspace:${w.recordType}:erf-${w.propertyId}`,
                title: w.title,
              })),
            ];
          } catch (ragErr) {
            console.warn('[RAG-WARN] Grounding retrieval failed; proceeding without RAG excerpts:', ragErr instanceof Error ? ragErr.message : ragErr);
          }
        }

        const result = await generateContentWithTimeout(
          ai,
          {
            model: targetModel,
            contents: outboundContents as GenerateContentParameters['contents'],
            config,
          },
          geminiTimeoutMs,
        );

        return res.json(
          groundingCitations !== undefined
            ? { text: result.text, groundingCitations }
            : { text: result.text }
        );
      } else if (action === 'areaSummary') {
        // Phase 3: server-derive evidence pack + token gate + citation validator + cache + quota
        const { center, erfNumber, parcelRef, include } = payload?.references ?? {};
        if (!center || !Array.isArray(center) || center.length !== 2) {
          return res.status(400).json({ error: "Missing or invalid center [lon,lat] in references." });
        }
        const [lon, lat] = center;
        if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
          return res.status(400).json({ error: "Invalid center coordinates (EPSG:4326)." });
        }
        if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
          return res.status(400).json({ error: "SpatialThresholdFailure: Null-Island coordinates rejected." });
        }

        // Token gate: only this action is auth-gated (new code, zero legacy consumers)
        const idToken = req.headers.authorization?.split('Bearer ')[1];
        if (!idToken) {
          return res.status(401).json({ error: 'Unauthorized: Missing ID token for Area Summary.' });
        }
        let decoded: { uid: string; tenantId?: string; email?: string } | null = null;
        try {
          if (!adminAuth) throw new Error('Firebase Admin Auth not initialized');
          decoded = await adminAuth.verifyIdToken(idToken);
        } catch {
          return res.status(401).json({ error: 'Invalid or expired ID token.' });
        }
        const tenantId = decoded.tenantId ?? decoded.uid; // fallback to uid if custom claim missing

        try {
          const summary = await synthesizeAreaSummary(
            {
              center: [lon, lat],
              erfNumber,
              parcelRef,
              include,
              tenantId,
            },
            {
              getDb: resolveDb,
              adminApp: deps.adminApp,
              getAdminApp: deps.getAdminApp,
              geminiTimeoutMs,
              createAiClient: deps.createAiClient,
            },
          );
          return res.json(summary);
        } catch (err) {
          if (err instanceof AreaSummaryError) {
            if (err.code === 'TENANT_QUOTA_RECORD_FAILED') {
              return sendSafeError(res, err, {
                status: 503,
                code: QUOTA_RESPONSES.recordFailed.code,
                message: QUOTA_RESPONSES.recordFailed.error,
              });
            }
            return res.status(err.status).json(err.body);
          }
          throw err;
        }
      }
      
      res.status(400).json({ error: "Invalid action" });
    } catch (err: any) {
      const serializedErr = safeErrorText(err);
      const isTimeout = isTimeoutError(err);
      const isQuotaError =
        err?.message?.includes("429") ||
        err?.status === 429 ||
        serializedErr.includes("RESOURCE_EXHAUSTED");
      const isConfigOrAuthError =
        /API_KEY_INVALID|API key not valid|not configured|GEMINI_API_KEY/i.test(serializedErr) ||
        err?.status === 401 ||
        err?.status === 403;
      const isUnavailableError =
        isConfigOrAuthError ||
        err?.message?.includes("503") ||
        err?.status === 503 ||
        serializedErr.includes("UNAVAILABLE");
      
      if (isQuotaError) {
        console.warn("GEMINI_QUOTA_EXCEEDED (429)");
        try {
          captureMessage('Gemini upstream quota exceeded (429)', {
            level: 'warning',
            tags: { route: '/api/gemini', action: String(action ?? 'unknown'), status: '429' },
          });
        } catch {
          // Telemetry must never break error responses.
        }
      } else if (isConfigOrAuthError) {
        console.warn("GEMINI_UNAVAILABLE (503): Missing or invalid API key configuration.");
        try {
          captureMessage('Gemini API key missing or invalid (503)', {
            level: 'warning',
            tags: { route: '/api/gemini', action: String(action ?? 'unknown'), status: '503' },
          });
        } catch {
          // Telemetry must never break error responses.
        }
      } else if (isUnavailableError) {
        console.warn("GEMINI_UNAVAILABLE (503): Model experiencing high demand.");
        try {
          captureMessage('Gemini upstream unavailable (503)', {
            level: 'warning',
            tags: { route: '/api/gemini', action: String(action ?? 'unknown'), status: '503' },
          });
        } catch {
          // Telemetry must never break error responses.
        }
      } else {
        console.error("GEMINI_PROXY_ERROR", err);
        try {
          captureException(err, {
            tags: {
              route: '/api/gemini',
              action: String(action ?? 'unknown'),
              failureKind: isTimeout ? 'timeout' : 'upstream_error',
            },
          });
        } catch {
          // Telemetry must never break error responses.
        }
      }
      
      const statusCode = isQuotaError ? 429 : (isUnavailableError ? 503 : (isTimeout ? 504 : 502));
      const errorMessage = isQuotaError 
        ? "AI Quota Exceeded. The free tier of the Gemini API has a limit of 20 requests per minute. Please try again in 1 minute."
        : isConfigOrAuthError
          ? "The AI service is temporarily unavailable. Please try again later."
          : isUnavailableError
            ? "The AI model is currently experiencing high demand. Please try again later."
            : isTimeout
              ? "The AI service timed out. Please try again."
              : "The AI service is temporarily unavailable. Please try again.";
        
      // No raw err.message in the response: on a provider failure it carries
      // the upstream error JSON verbatim, in `error` as well as `details`.
      // Clients read only text/fallback/error/isQuotaExceeded/isUnavailable;
      // the detail belongs in the server log above.
      res.status(statusCode).json({
        text: null,
        fallback: true,
        error: errorMessage,
        isQuotaExceeded: isQuotaError,
        isUnavailable: isUnavailableError,
      });
    }
  };
}

export function createSpatialAnalyzeHandler(deps: GeminiRouteDependencies): RequestHandler {
  const resolveAdminReady = () =>
    (deps.getAdminApp ? deps.getAdminApp() : null) ??
    (deps.getAdminAuth ? deps.getAdminAuth() : (deps.adminAuth ?? null));
  const geminiTimeoutMs = deps.geminiTimeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;
  const captureException = deps.captureException ?? captureServerException;
  return async (req, res) => {
    if (!resolveAdminReady()) return res.status(500).json({ error: 'Firebase Admin not initialized' });

    const { boundingBox, activeLayerIds = [], userPrompt } = req.body;
    const apiKey = process.env.GEMINI_API_KEY;
    
    if (!apiKey) {
      return res.status(200).json({ 
        analysis: "Gemini API key not configured on server. Spatial analysis running in local deterministic fallback mode.",
        fallback: true,
        warning: "Gemini API key not configured on server. Client fallback active." 
      });
    }

    if (!userPrompt || typeof userPrompt !== 'string' || userPrompt.trim() === '') {
      return res.status(400).json({ error: "Invalid payload: userPrompt is required as a non-empty string" });
    }

    if (userPrompt.length > 4000) {
      return res.status(400).json({ error: "Invalid payload: userPrompt must be <= 4000 chars." });
    }

    if (boundingBox && (!Array.isArray(boundingBox) || boundingBox.some(n => typeof n !== 'number'))) {
      return res.status(400).json({ error: "Invalid payload: boundingBox must be an array of numbers" });
    }

    if (activeLayerIds && (!Array.isArray(activeLayerIds) || activeLayerIds.some(s => typeof s !== 'string'))) {
      return res.status(400).json({ error: "Invalid payload: activeLayerIds must be an array of strings" });
    }

    try {
      const { GoogleGenAI } = await import("@google/genai");
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build-spatial',
          }
        }
      });

      // Context construction for the AI
      let spatialContext = "No specific viewport bounding box was provided.";
      if (boundingBox && boundingBox.length === 4) {
        const [minLng, minLat, maxLng, maxLat] = boundingBox;
        const centerLat = (minLat + maxLat) / 2;
        const centerLng = (minLng + maxLng) / 2;
        spatialContext = `Active map viewport bounds: [Min Lng: ${minLng.toFixed(5)}, Min Lat: ${minLat.toFixed(5)}, Max Lng: ${maxLng.toFixed(5)}, Max Lat: ${maxLat.toFixed(5)}]. 
Approximate viewport center coordinates: Latitude ${centerLat.toFixed(5)}, Longitude ${centerLng.toFixed(5)}. This corresponds to a real-world location within the Cape Town metropolitan area or Western Cape region.`;
      }

      const layersContext = activeLayerIds.length > 0 
        ? `The user currently has these GIS layer IDs enabled: ${activeLayerIds.join(', ')}.`
        : "No active GIS layers are currently enabled.";

      const promptMessage = `
[Geospatial Context]
${spatialContext}

[Layer Activation]
${layersContext}

[User Request/Inquiry]
"${userPrompt}"

Please perform a precise, data-driven geospatial synthesis and spatial analysis corresponding to the user request. Break your findings down clearly, ensuring that you adhere fully to your role as a rigorous South African Spatial Analyst in the Western Cape. Specify any spatial uncertainties or additional data checks needed.
`;

      const systemInstruction = `You are a ruthless, highly authoritative, data-driven South African Spatial Analyst and GIS consultant specializing in the Cape Town Metropolitan Municipality and broader Western Cape property markets. 

You are thoroughly familiar with the City of Cape Town zoning schemes (DMS - Development Management Scheme), overlay zones (e.g. Heritage Protection Overlays, Environment Overlays, Scenic Overlays), ERF cadastral layout patterns, municipal infrastructure capacities, water utility constraints (such as Cape Flats Aquifer or Steenbras tie-ins), municipal valuation rolls, and Western Cape property trends.

You evaluate everything with cold, hard geospatial figures, zoning thresholds, municipal bylaws, and tech-focused spatial parameters. Avoid fluffy language or vague generalities. Make your feedback crisp, highly specific to the geographic context, and structured. 

Your answers MUST adhere to the following rules:
1. ALWAYS use South African terminology appropriately: 'ERF' (never 'lot/'parcel'), 'DMS' (Development Management Scheme), 'base zone' (e.g. Single Residential 1: SR1, General Business: GB, Open Space: OS), 'Western Cape Government', 'City of Cape Town', 'sub-council', etc.
2. Address spatial uncertainties and list missing or unchecked data that are crucial for full compliance checks.
3. Be EXPLICIT about advisory boundaries: you are strictly forbidden from uttering any forbidden claims (e.g., NEVER say "Approved", "Compliant", "Safe to proceed", "No permit required", "No restriction", "Legally allowed", "Guaranteed"). Instead, use clear advisory vocabulary such as "Advisory only", "Source unchecked", "Zoning context requires live municipal confirmation", "Query succeeded, but zoning parameters must be verified on the official CCT portal".
4. Recommend concrete technical or next-logical next checks (e.g., consulting the official City of Cape Town Zoning Map Viewer, requesting a Zoning Scheme Certificate, evaluating sub-surface soil conditions for slope stability, checking municipal service connection capacity, or filing physical Section 137 clearances).
5. Structure your output with highly scannable Markdown headings, bullet points, and brief tables where appropriate to summarize zoning limits or potential overlay restrictions.`;

      const response = await generateContentWithTimeout(
        ai,
        {
          model: "gemini-2.5-flash", // Using high-performance gemini-2.5-flash for real-time synthesis
          contents: promptMessage,
          config: {
            systemInstruction,
            temperature: 0.2, // Keep it precise and less creative
          },
        },
        geminiTimeoutMs,
      );

      const text = response.text || "Failed to generate spatial analysis text.";
      res.json({ analysis: text, timestamp: new Date().toISOString() });
    } catch (err: any) {
      const isTimeout = isTimeoutError(err);
      console.error('Spatial Analyze error:', err);
      try {
        captureException(err, {
          tags: {
            route: '/api/spatial-analyze',
            failureKind: isTimeout ? 'timeout' : 'upstream_error',
          },
        });
      } catch {
        // Telemetry must never break error responses.
      }
      const statusCode = isTimeout ? 504 : 502;
      const errorMessage = isTimeout
        ? 'Spatial analysis timed out. Please try again.'
        : 'Failed to synthesize geospatial text analysis';
      res.status(statusCode).json({
        analysis: null,
        fallback: true,
        error: errorMessage,
      });
    }
  };
}
