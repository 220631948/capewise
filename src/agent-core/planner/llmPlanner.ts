/**
 * ============================================================
 * FILE: src/agent-core/planner/llmPlanner.ts
 * PURPOSE:
 *   LLM-based plan synthesizer for complex, multi-criteria natural-language
 *   spatial requests. Employs gemini-3-flash-preview with structured JSON
 *   output to construct an AgentPlan DAG, validated by dagValidator.
 *
 * RESPONSIBILITIES:
 *   - Construct system instructions and tool definitions for Gemini.
 *   - Request structured JSON matching the AgentPlan schema.
 *   - Parse and pass candidate plan to validateDagPlan.
 *   - Fallback safely (return null) on quota exceeded, invalid JSON, or
 *     DAG validation failure so the engine can drop through gracefully.
 *
 * ARCHITECTURE ROLE:
 *   Secondary planner in the Dual-Mode Hybrid Planner (Decision D17).
 *   Called when the deterministic keyword classifier returns 'unknown'.
 *
 * KEY ELEMENTS:
 *   - planWithLlm(request: RunRequest, apiKey?: string): Promise<AgentPlan | null>
 *
 * DEPENDENCIES:
 *   - @google/genai (dynamic import to preserve bundle portability)
 *   - ./dagValidator (validateDagPlan)
 *   - ../types (AgentPlan, RunRequest)
 *
 * DATA FLOW:
 *   Input: RunRequest { query, center?, radiusMeters?, erfNo? }, optional apiKey.
 *   Output: Validated AgentPlan or null on failure.
 *
 * CHANGE NOTES:
 *   - 2026-09-07: Initial implementation using gemini-3-flash-preview per
 *     GEMINI.md §2 and Decision D17.
 *   - 2026-11-07: `stac_sentinel_ndvi` prompt line no longer claims NDVI
 *     computation; the tool returns scene metadata and band asset URLs only.
 *   - 2026-12-06: Synced SYSTEM_PROMPT with all 19 tools in REGISTERED_TOOL_NAMES
 *     and fixed schema parameter names (polygonJson, query, items, etc.).
 *   - 2026-12-25: Added optional AbortSignal parameter to cancel planning early.
 *
 * AI AGENT NOTES:
 *   - Always validate output with validateDagPlan before returning.
 *   - Never fail loudly; return null on error so caller falls back.
 *   - Keep coordinate convention EPSG:4326 [lng, lat].
 * ============================================================
 */

import { validateDagPlan } from './dagValidator';
import type { AgentPlan, AgentReflectionInput, RunRequest } from '../types';

export const LLM_PLANNER_SYSTEM_PROMPT = `
You are the CapeWise Geospatial AI Planning Engine, an expert urban GIS planner for the City of Cape Town, South Africa.
Your task is to convert a user's natural language spatial query into an executable Directed Acyclic Graph (DAG) plan of tool steps.

Available tools in the registry (all 19 registered tools):
1. spatial_buffer: Creates a circular buffer polygon around center [lng, lat] with radiusMeters. Output contains geojson geometry.
   Input: { center: [lng, lat], radiusMeters: number }
2. spatial_intersection: Computes spatial geometric intersection between a buffer polygon and parcels FeatureCollection.
   Input: { parcels: { $step: string }, buffer: { $step: string } }
3. cct_parcels: Queries Cape Town cadastral land parcels inside a lngLat point or polygonJson geometry.
   Input: { lngLat?: [lng, lat], polygonJson?: { $step: string, field: "geometry" }, maxFeatures?: number }
4. cct_zoning: Queries official Cape Town zoning scheme designations at [lng, lat].
   Input: { lngLat: [lng, lat] }
5. cct_valuations: Resolves registered parcel municipal metadata (PRTY_NMBR, erf, zoning, suburb, ward — no valuation amount).
   Input: { lngLat?: [lng, lat], maxFeatures?: number }
6. parcel_lookup: Resolves a single parcel from the 3-tier cadastre store by erfNo or [lng, lat].
   Input: { erfNo?: string, lngLat?: [lng, lat] }
7. osm_query: Runs Overpass QL against OpenStreetMap in Cape Town.
   Input: { query: string, timeoutSeconds?: number, maxElements?: number }
8. osm_geocoder: Geocodes an address or landmark in Cape Town (forward query or reverse lat/lon).
   Input: { query?: string, lat?: number, lon?: number, limit?: number }
9. stac_sentinel_ndvi: Retrieves Sentinel-2 L2A scene metadata and NDVI band asset URLs over a bbox (the index is not computed).
   Input: { bbox: [minLng, minLat, maxLng, maxLat], daysLookback?: number, maxCloudCover?: number }
10. env_solar: Queries solar irradiance/elevation/daylight profile at [lng, lat] via Open-Meteo (or Google Solar proxy).
   Input: { center: [lng, lat], radiusMeters?: number }
11. env_airquality: Queries air quality / particulate / UV context at [lng, lat].
   Input: { center: [lng, lat] }
12. gemini_area_summary: Synthesizes advisory narrative context around [lng, lat] and optional erfNumber (Tier-2 AI insight).
   Input: { center: [lng, lat], erfNumber?: string }
13. neighborhood_profile: Summarizes nearby POIs and neighborhood walkability around [lng, lat].
   Input: { center: [lng, lat], radiusMeters?: number }
14. tax_udz_simulator: Computes statutory SARS Section 13quad accelerated tax depreciation and CoCT UDZ eligibility.
   Input: { capexZar: number, projectType: "refurbishment" | "new_erection" | "low_cost_residential", coord?: [lng, lat] }
15. cct_comparables: Finds nearby comparable parcels from CoCT Property FeatureServer within radiusMeters.
   Input: { center: [lng, lat], radiusMeters?: number, maxFeatures?: number }
16. flood_risk: Runs Tier-0 flood and coastal setback pre-screen at [lng, lat].
   Input: { center: [lng, lat], includeCoastalSetback?: boolean }
17. development_precedent: Queries official CoCT Building Plan Approvals 2014-2026 register (requires both erfNo and suburb).
   Input: { erfNo: string, suburb: string, parcelSg26?: string }
18. heritage_lookup: Evaluates live CoCT ODP_SPLIT_3 HPOZ overlay (DATA-022) and NHRA Section 34 structure age at [lng, lat].
   Input: { center: [lng, lat], yearBuilt?: number, structureAgeYears?: number }
19. evidence_compile: Terminal step that aggregates and cross-references all collected evidence items.
   Input: { items: unknown[], notes?: string }

PLANNING RULES:
- Coordinates are standard WGS84 EPSG:4326: [longitude, latitude]. Cape Town is around lng: 18.42, lat: -33.92. Never emit [0, 0].
- Cap total steps at 1 to 7 steps plus 1 terminal evidence_compile step (maximum 8 steps).
- Steps can reference outputs of strictly earlier steps via JSON reference: { "$step": "1", "field": "geometry" }.
- Terminal step MUST always be evidence_compile with { items: [], notes: "..." }.
- Output MUST be valid JSON conforming to the requested schema.
`;

export async function planWithLlm(
  request: RunRequest,
  apiKey?: string,
  signal?: AbortSignal
): Promise<AgentPlan | null> {
  if (signal?.aborted) {
    const abortErr = new Error('Agent planning aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  const resolvedKey =
    apiKey ||
    (typeof process !== 'undefined' && process.env ? process.env.GEMINI_API_KEY : undefined);

  if (!resolvedKey) {
    return null;
  }

  try {
    const { GoogleGenAI, Type } = await import('@google/genai');
    if (signal?.aborted) {
      const abortErr = new Error('Agent planning aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    const ai = new GoogleGenAI({
      apiKey: resolvedKey,
      httpOptions: {
        headers: {
          'User-Agent': 'capewise-agent-planner',
        },
      },
    });

    const historyPrompt =
      request.conversationHistory && request.conversationHistory.length > 0
        ? `Conversation history:\n${request.conversationHistory
            .slice(-6)
            .map((t) => `${t.role}: ${t.content.slice(0, 300)}`)
            .join('\n')}\n`
        : '';

    const workingParcelsPrompt =
      request.workingParcelIds && request.workingParcelIds.length > 0
        ? `Active working parcel IDs (target only these parcels when filtering): ${request.workingParcelIds.slice(0, 50).join(', ')}\n`
        : '';

    const prompt = `User Query: "${request.query}"\n` +
      (request.center ? `Center hint: [${request.center[0]}, ${request.center[1]}]\n` : '') +
      (request.radiusMeters ? `Radius hint: ${request.radiusMeters}m\n` : '') +
      (request.erfNo ? `ERF No hint: ${request.erfNo}\n` : '') +
      (request.suburb ? `Suburb hint: ${request.suburb}\n` : '') +
      workingParcelsPrompt +
      historyPrompt +
      `Generate the optimal tool execution DAG plan.`;

    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview',
      contents: prompt,
      config: {
        abortSignal: signal,
        systemInstruction: LLM_PLANNER_SYSTEM_PROMPT,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            intent: {
              type: Type.STRING,
              description: "High level intent category (e.g. 'parcels_in_buffer', 'zoning_at_point', 'valuation_lookup', 'osm_amenity_search', 'ndvi_vegetation_analysis', 'multi_criteria_spatial')",
            },
            query: {
              type: Type.STRING,
              description: 'The original user query',
            },
            steps: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  stepId: {
                    type: Type.STRING,
                    description: "Step index (e.g. '1', '2', '3')",
                  },
                  toolName: {
                    type: Type.STRING,
                    description: 'Exact tool name from the registry',
                  },
                  rationale: {
                    type: Type.STRING,
                    description: 'Why this step is necessary',
                  },
                  input: {
                    type: Type.OBJECT,
                    description: 'Input parameters or step references for the tool',
                  },
                },
                required: ['stepId', 'toolName', 'rationale', 'input'],
              },
            },
          },
          required: ['intent', 'query', 'steps'],
        },
      },
    });

    const rawText = response.text;
    if (!rawText) return null;

    const parsed = JSON.parse(rawText);
    const validation = validateDagPlan(parsed);
    if (!validation.valid || !validation.plan) {
      return null;
    }

    return validation.plan;
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw err;
    }
    return null;
  }
}

export async function reflectWithLlm(
  input: AgentReflectionInput,
  apiKey?: string
): Promise<AgentPlan | null> {
  if (input.signal?.aborted) {
    const abortErr = new Error('Agent reflection aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  if (input.remainingSteps <= 0 || input.remainingBudgetCent <= 0) {
    return null;
  }

  const resolvedKey =
    apiKey ||
    (typeof process !== 'undefined' && process.env ? process.env.GEMINI_API_KEY : undefined);

  if (!resolvedKey) {
    return null;
  }

  try {
    const { GoogleGenAI, Type } = await import('@google/genai');
    if (input.signal?.aborted) {
      const abortErr = new Error('Agent reflection aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    const ai = new GoogleGenAI({
      apiKey: resolvedKey,
      httpOptions: {
        headers: {
          'User-Agent': 'capewise-agent-reflector',
        },
      },
    });

    const priorStepIds = new Set(input.stepResults.map((s) => s.stepId));
    const compactResults = input.stepResults.map((s) => ({
      stepId: s.stepId,
      toolName: s.toolName,
      ok: s.ok,
      error: s.error,
      content: s.result?.content ?? [],
    }));

    const prompt =
      `Reflection Iteration ${input.iteration} for User Query: "${input.request.query}"\n` +
      `Issues Observed: ${input.reasons.join('; ')}\n` +
      `Remaining Step Budget: ${input.remainingSteps} (new stepIds must NOT reuse: ${[...priorStepIds].join(', ')})\n` +
      `Remaining Cost Budget (ZAR cents): ${input.remainingBudgetCent}\n` +
      (input.request.center ? `Center hint: [${input.request.center[0]}, ${input.request.center[1]}]\n` : '') +
      (input.request.workingParcelIds?.length
        ? `Working Parcel IDs: ${input.request.workingParcelIds.slice(0, 50).join(', ')}\n`
        : '') +
      `Prior Step Results (PII-scrubbed):\n${JSON.stringify(compactResults).slice(0, 10000)}\n\n` +
      `Propose at most ${input.remainingSteps} recovery/follow-up DAG steps (or empty steps if no recovery is possible). Use unique stepIds like "r${input.iteration}_1".`;

    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview',
      contents: prompt,
      config: {
        abortSignal: input.signal,
        systemInstruction: LLM_PLANNER_SYSTEM_PROMPT,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            intent: { type: Type.STRING },
            query: { type: Type.STRING },
            steps: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  stepId: { type: Type.STRING },
                  toolName: { type: Type.STRING },
                  rationale: { type: Type.STRING },
                  input: { type: Type.OBJECT },
                },
                required: ['stepId', 'toolName', 'rationale', 'input'],
              },
            },
          },
          required: ['intent', 'query', 'steps'],
        },
      },
    });

    const rawText = response.text;
    if (!rawText) return null;

    const parsed = JSON.parse(rawText);
    const validation = validateDagPlan(parsed, priorStepIds);
    if (!validation.valid || !validation.plan) {
      return null;
    }

    return {
      ...validation.plan,
      steps: validation.plan.steps.slice(0, input.remainingSteps),
    };
  } catch (err) {
    if (input.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw err;
    }
    return null;
  }
}
