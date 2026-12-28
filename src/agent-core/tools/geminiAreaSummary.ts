/**
 * ============================================================
 * FILE: src/agent-core/tools/geminiAreaSummary.ts
 * PURPOSE:
 *   Agent tool for Gemini Area Summary synthesis. This is a thin
 *   resolver under the "server-derive references" model: the client
 *   sends a parcel centroid and optional identifiers (erfNumber,
 *   parcelRef, include), and the server assembles the canonical
 *   evidence packet and evidenceHash. The tool never calls Gemini
 *   and never fabricates tariffs, coords, boundaries, or amenities.
 *
 * RESPONSIBILITIES:
 *   - Validate center [lon,lat] EPSG:4326 + range guards + Null-Island rejection
 *   - Direct callers to POST /api/gemini action=areaSummary
 *   - Emit an empty evidence list rather than fabricating Tier-2 evidence without a Gemini call
 *
 * ARCHITECTURE ROLE:
 *   Registered as gemini_area_summary. Final synthesis step in
 *   Phase 3 chains; respects budget + partial badges. Analytics tier,
 *   zero-cent, auth-gated, no egress.
 *
 * KEY ELEMENTS:
 *   - GeminiAreaSummaryInput, geminiAreaSummaryTool
 *
 * DEPENDENCIES:
 *   - ../types only
 *
 * DATA FLOW:
 *   Input:
 *     center [lon,lat], erfNumber?, parcelRef?, include?
 *   Output:
 *     ToolResult with explicit not-executed status, endpoint hint, and evidence: []
 *
 * CHANGE NOTES:
 *   - 2026-09-13: migrated from evidenceHash/evidencePacketId to
 *     references (center + erfNumber/parcelRef/include); evidenceHash
 *     is server-derived, clients never craft it (areaSummary.ts Q3)
 *   - 2026-12-28: Removed zero-fetch Tier-2 evidence emission; now returns
 *     status 'not-executed' and evidence: [] matching env_solar.
 *   - Zero-cent estimate preserves 8-step budget headroom per review
 *
 * AI AGENT NOTES:
 *   - EPSG:4326 [lon,lat]; reject Null Island [0,0] before resolving
 *   - OSM strings untrusted; prompt sanitisation happens server-side
 *   - Emit evidence only from a provider response actually received.
 * ============================================================
 */
import type { AgentToolContext, CapeWiseTool, ToolResult } from '../types';

export interface GeminiAreaSummaryInput {
  center: [number, number];
  erfNumber?: string;
  parcelRef?: string;
  include?: string[];
}

export const geminiAreaSummaryTool: CapeWiseTool<GeminiAreaSummaryInput> = {
  name: 'gemini_area_summary',
  description: 'Synthesise parcel area summary via server-derived evidence references.',
  inputSchema: {
    type: 'object',
    properties: {
      center: {
        type: 'array',
        items: { type: 'number' },
        minItems: 2,
        maxItems: 2,
        description: '[lon,lat] EPSG:4326 parcel centroid',
      },
      erfNumber: { type: 'string', description: 'Optional CoCT erf identifier' },
      parcelRef: { type: 'string', description: 'Alternative parcel identifier' },
      include: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional evidence sections to include (parcel, zoning, osm, environmental, valuation, demographics)',
      },
    },
    required: ['center'],
  },
  tier: 'analytics',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  handler: async (input, _ctx: AgentToolContext): Promise<ToolResult> => {
    const [lon, lat] = input.center;
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
      throw new Error('SpatialBoundaryFailure: gemini_area_summary center out of EPSG:4326 range.');
    }
    if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
      throw new Error('SpatialThresholdFailure: Null-Island [0,0] rejected.');
    }
    return {
      content: [{
        type: 'json',
        data: {
          center: [lon, lat],
          ...(input.erfNumber !== undefined ? { erfNumber: input.erfNumber } : {}),
          ...(input.parcelRef !== undefined ? { parcelRef: input.parcelRef } : {}),
          ...(input.include !== undefined ? { include: input.include } : {}),
          status: 'not-executed',
          endpoint: '/api/gemini',
          action: 'areaSummary',
          note: 'No Gemini area summary is performed in agent-core; resolve via POST /api/gemini action=areaSummary. No evidence is emitted until a provider response is obtained.',
        },
      }],
      evidence: [],
    };
  },
};