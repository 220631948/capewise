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
 *   - 2026-10-01: Added planning intelligence tools (planning_prescreen, parcel_potential,
 *     accessibility_isochrones, climate_resilience) and environmental tools to SYSTEM_PROMPT.
 *
 * AI AGENT NOTES:
 *   - Always validate output with validateDagPlan before returning.
 *   - Never fail loudly; return null on error so caller falls back.
 *   - Keep coordinate convention EPSG:4326 [lng, lat].
 * ============================================================
 */

import { validateDagPlan } from './dagValidator';
import type { AgentPlan, RunRequest } from '../types';

const SYSTEM_PROMPT = `
You are the CapeWise Geospatial AI Planning Engine, an expert urban GIS planner for the City of Cape Town, South Africa.
Your task is to convert a user's natural language spatial query into an executable Directed Acyclic Graph (DAG) plan of tool steps.

Available tools in the registry:
1. spatial_buffer: Creates a circular buffer polygon around center [lng, lat] with radiusMeters. Output contains geojson geometry.
   Input: { center: [lng, lat], radiusMeters: number }
2. cct_parcels: Queries Cape Town cadastral land parcels inside a bounding box or polygon ring.
   Input: { geometry: { rings: number[][][] } | { $step: string, field?: string }, where?: string, limit?: number }
3. cct_zoning: Queries official Cape Town zoning scheme designations at point or geometry.
   Input: { lngLat?: [lng, lat], parcelKey?: string }
4. cct_valuations: Resolves registered parcel municipal metadata (PRTY_NMBR, erf, zoning, suburb).
   Input: { erfNo?: string, lngLat?: [lng, lat] }
5. spatial_intersection: Computes spatial geometric intersection between a buffer polygon and parcels FeatureCollection.
   Input: { buffer: { $step: string }, parcels: { $step: string } }
6. osm_query: Runs raw Overpass QL against OpenStreetMap in Cape Town.
   Input: { overpassQl: string }
7. osm_geocoder: Geocodes an address or landmark in Cape Town to coordinates [lng, lat].
   Input: { mode: 'search' | 'reverse', query?: string, lat?: number, lon?: number }
8. stac_sentinel_ndvi: Computes 10m Sentinel-2 NDVI vegetative health over a bbox or point.
   Input: { bbox?: [minLng, minLat, maxLng, maxLat], center?: [lng, lat], maxCloudCoverPercent?: number }
9. env_solar: Evaluates solar irradiance flux and rooftop solar potential via Google Solar API.
   Input: { center: [lng, lat] }
10. env_airquality: Retrieves real-time and modelled air quality indicators (PM2.5, PM10, AQI).
   Input: { center: [lng, lat] }
11. neighborhood_profile: Analyzes neighborhood amenity catchments (800m, 1500m, 3000m) across 12 civic categories.
   Input: { center: [lng, lat], radiusMeters?: number }
12. planning_prescreen: Evaluates proposed development (units, floor area, height, parking) against CoCT statutory zoning bylaws.
   Input: { erfNumber?: string, parcelId?: string, proposedLandUse?: string, floorArea?: number, units?: number, height?: number }
13. parcel_potential: Calculates composite 0-100 urban development potential score with statutory breakdown.
   Input: { erfNumber?: string, parcelId?: string, coordinates?: [lng, lat] }
14. accessibility_isochrones: Computes 5, 10, 15-minute topological pedestrian walksheds and civic service coverage.
   Input: { origin: [lng, lat], intervalsMinutes?: number[] }
15. climate_resilience: Assesses parcel multi-hazard exposure to floodlines (Keysers River), WUI wildfire, and heat stress.
   Input: { erfNumber?: string, parcelId?: string, coordinates?: [lng, lat] }
16. evidence_compile: Terminal step that synthesizes and cross-references all evidence items.
   Input: { query: string }

PLANNING RULES:
- Coordinates are standard WGS84 EPSG:4326: [longitude, latitude]. Cape Town is around lng: 18.42, lat: -33.92.
- Cap total steps at 1 to 7 steps plus 1 terminal evidence_compile step (maximum 8 steps).
- Steps can reference outputs of strictly earlier steps via JSON reference: { "$step": "1", "field": "geometry" }.
- Terminal step MUST always be evidence_compile.
- Output MUST be valid JSON conforming to the requested schema.
`;

export async function planWithLlm(
  request: RunRequest,
  apiKey?: string
): Promise<AgentPlan | null> {
  const resolvedKey =
    apiKey ||
    (typeof process !== 'undefined' && process.env ? process.env.GEMINI_API_KEY : undefined);

  if (!resolvedKey) {
    return null;
  }

  try {
    const { GoogleGenAI, Type } = await import('@google/genai');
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
      `Generate the optimal tool execution DAG plan.`;

    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview',
      contents: prompt,
      config: {
        systemInstruction: SYSTEM_PROMPT,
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
  } catch {
    return null;
  }
}
