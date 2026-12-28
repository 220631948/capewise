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
import type { AgentPlan, RunRequest } from '../types';

export const LLM_PLANNER_SYSTEM_PROMPT = `
You are the CapeWise Geospatial AI Planning Engine, an expert urban GIS planner for the City of Cape Town, South Africa.
Your task is to convert a user's natural language spatial query into an executable Directed Acyclic Graph (DAG) plan of tool steps.

Available tools in the registry (all 20 registered tools):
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
19. postgis_spatial_query: Executes a typed, read-only PostGIS Spatial Query AST for multi-criteria parcel discovery combining zoning, valuation, ST_DWithin proximity, ST_Intersects inclusion, and NOT EXISTS hazard layer exclusion in one step. NEVER emit raw SQL; emit only the structured AST JSON below.
   Input AST schema:
   {
     target_layer: "properties" | "planning_environmental_hazard_zones" | "flood_zones" | "property_observations",
     filters?: Array<{
       column: string, // properties: id, erf_number, zoning ("RES"|"COM"|"MU"|"IND"|"GB1"|"SR2-Commercial"|"LI"), current_valuation_zar, created_at
       op: "=" | "!=" | "<" | "<=" | ">" | ">=" | "in" | "not_in" | "ilike" | "is_null" | "is_not_null",
       value?: string | number | Array<string | number>
     }>,
     spatial_predicates?: Array<
       | { type: "dwithin", center: [lng, lat], distance_meters: number, srid?: 4326 | 32734 }
       | { type: "intersects", bbox?: [minLng, minLat, maxLng, maxLat], geometry?: { type: "Polygon" | "MultiPolygon", coordinates: number[][][] }, layer?: string, srid?: 4326 | 32734 }
       | { type: "exclude_layer", layer: "planning_environmental_hazard_zones" | "flood_zones", buffer_meters?: number, srid?: 4326 | 32734, layer_filters?: Array<{ column: string, op: string, value?: unknown }> }
     >,
     sort?: { column: string, direction: "asc" | "desc" },
     limit?: number // integer 1..200
   }
   Example for "residential or mixed-use parcels under R5,000,000 within 800m of [18.4241, -33.9249] outside 1:100 flood zones":
   {
     "target_layer": "properties",
     "filters": [
       { "column": "zoning", "op": "in", "value": ["RES", "MU"] },
       { "column": "current_valuation_zar", "op": "<=", "value": 5000000 }
     ],
     "spatial_predicates": [
       { "type": "dwithin", "center": [18.4241, -33.9249], "distance_meters": 800, "srid": 4326 },
       { "type": "exclude_layer", "layer": "planning_environmental_hazard_zones", "srid": 32734, "layer_filters": [{ "column": "hazard_type", "op": "=", "value": "flood_1_100" }] }
     ],
     "sort": { "column": "current_valuation_zar", "direction": "asc" },
     "limit": 50
   }
20. evidence_compile: Terminal step that aggregates and cross-references all collected evidence items.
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

    const prompt = `User Query: "${request.query}"\n` +
      (request.center ? `Center hint: [${request.center[0]}, ${request.center[1]}]\n` : '') +
      (request.radiusMeters ? `Radius hint: ${request.radiusMeters}m\n` : '') +
      (request.erfNo ? `ERF No hint: ${request.erfNo}\n` : '') +
      (request.suburb ? `Suburb hint: ${request.suburb}\n` : '') +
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
