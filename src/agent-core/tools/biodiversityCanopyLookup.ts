/**
 * ============================================================
 * FILE: src/agent-core/tools/biodiversityCanopyLookup.ts
 * PURPOSE:
 *   Framework-free agent tool that evaluates Western Cape Biodiversity Network
 *   (WCG Conservation MapServer/8) and City of Cape Town LiDAR Tree Canopies
 *   (Tree_Canopies FeatureServer/1) for a parcel coordinate or boundary.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] and reject Null Island [0, 0] via extractValidLngLat().
 *   - Delegate to pure evaluateForestryBiodiversityLive() using injected deps.fetch.
 *   - Emit Tier-1 evidence citing the live WCG BioNet and CoCT Tree Canopies endpoints.
 *   - Fail closed with UNKNOWN_COVERAGE when upstream services fail; never claim
 *     a parcel is "biodiversity-clear".
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'biodiversity_canopy_lookup' in src/agent-core/tools/registry.ts.
 *   Must remain free of Express, Firebase, and browser DOM imports.
 *
 * KEY ELEMENTS:
 *   - BiodiversityCanopyLookupInput
 *   - BIODIVERSITY_CANOPY_INPUT_SCHEMA
 *   - createBiodiversityCanopyLookupTool(deps): CapeWiseTool
 *
 * DEPENDENCIES:
 *   - ../types
 *   - ../../utils/coordinateGuards
 *   - ../../services/planning/forestryBiodiversityAdapter
 *
 * DATA FLOW:
 *   Input:  { center: [lng, lat], parcelGeometry?, parcelAreaSqm?, proposedClearedCanopySqm? }
 *   Output: ToolResult (summary text + ForestryBiodiversityResult JSON + Tier-1 EvidenceItem[])
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created for live BioNet and LiDAR tree canopy GeoAI screening.
 *
 * AI AGENT NOTES:
 *   - Both egress hosts (gis.westerncape.gov.za, services6.arcgis.com) are already
 *     in server.ts /api/proxy allowedDomains.
 * ============================================================
 */

import type { MultiPolygon, Polygon } from 'geojson';
import type {
  AgentEngineDeps,
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';
import {
  COCT_TREE_CANOPIES_QUERY_URL,
  WCG_BIONET_QUERY_URL,
  evaluateForestryBiodiversityLive,
} from '../../services/planning/forestryBiodiversityAdapter';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';

export interface BiodiversityCanopyLookupInput {
  center: LngLat;
  parcelGeometry?: Polygon | MultiPolygon;
  parcelAreaSqm?: number;
  proposedClearedCanopySqm?: number;
}

export const BIODIVERSITY_CANOPY_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    center: {
      type: 'array',
      items: { type: 'number' },
      minItems: 2,
      maxItems: 2,
      description: 'Parcel center coordinate as EPSG:4326 [lng, lat]',
    },
    parcelGeometry: {
      type: 'object',
      description: 'Optional GeoJSON Polygon or MultiPolygon parcel boundary in EPSG:4326',
    },
    parcelAreaSqm: {
      type: 'number',
      minimum: 1,
      description: 'Optional parcel extent in square meters',
    },
    proposedClearedCanopySqm: {
      type: 'number',
      minimum: 0,
      description: 'Optional proposed cleared canopy area in square meters for replacement estimation',
    },
  },
  required: ['center'],
};

export function createBiodiversityCanopyLookupTool(
  deps: AgentEngineDeps
): CapeWiseTool<BiodiversityCanopyLookupInput> {
  return {
    name: 'biodiversity_canopy_lookup',
    description:
      'Screen Western Cape Biodiversity Network (BioNet CBA/ESA/ONA) offset ratios and City of Cape Town LiDAR tree canopy coverage at EPSG:4326 [lng, lat].',
    inputSchema: BIODIVERSITY_CANOPY_INPUT_SCHEMA,
    tier: 'planning',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ['gis.westerncape.gov.za', 'services6.arcgis.com'],
    handler: async (
      input: BiodiversityCanopyLookupInput,
      ctx: AgentToolContext
    ): Promise<ToolResult> => {
      if (!Array.isArray(input.center) || input.center.length !== 2) {
        throw new Error('center [lng, lat] is required for biodiversity_canopy_lookup');
      }
      const validCenter = extractValidLngLat(input.center, NULL_ISLAND_EPSILON_1E4);
      if (!validCenter) {
        throw new Error(
          `Invalid or Null-Island coordinates [${input.center[0]}, ${input.center[1]}] rejected`
        );
      }

      const result = await evaluateForestryBiodiversityLive(
        {
          center: validCenter,
          parcelGeometry: input.parcelGeometry ?? null,
          parcelAreaSqm: input.parcelAreaSqm ?? null,
          proposedClearedCanopySqm: input.proposedClearedCanopySqm ?? null,
        },
        {
          fetchImpl: deps.fetch,
          now: deps.now,
        }
      );

      const bioNetPart =
        result.verdict === 'UNKNOWN_COVERAGE'
          ? `UNKNOWN_COVERAGE (${result.provenanceNote})`
          : result.bioNetCategory && result.bioNetCategory !== 'NONE_MAPPED'
            ? `${result.bioNetCategory}${result.bioNetSiteName ? ` (${result.bioNetSiteName})` : ''}, offset ratio ${result.offsetGuidance?.offsetRatio ?? 'N/A'}`
            : 'No mapped CBA/ESA BioNet overlay (statutory caveat applies; not biodiversity-clear)';

      const canopyPart = result.canopy
        ? `Canopy ${result.canopy.canopyAreaSqm}m² (${result.canopy.canopyCoveragePct}% of ${result.canopy.parcelAreaSqm}m² parcel)${
            result.canopy.indicativeReplacementTrees !== null
              ? `; indicative replacement ${result.canopy.indicativeReplacementTrees} trees (${result.canopy.replacementRatioUsed}:1)`
              : ''
          }`
        : 'Canopy unverified';

      const summary = `BioNet & Canopy screening [${result.verdict}]: ${bioNetPart}. ${canopyPart}. ${result.statutoryNotice}`;

      const evidence: EvidenceItem[] = [
        {
          id: `${ctx.traceId}:biodiversity_canopy_lookup:bionet`,
          source: 'wcg-open-data',
          sourceUrl: WCG_BIONET_QUERY_URL,
          toolName: 'biodiversity_canopy_lookup',
          capturedAt: result.retrievedAt,
          geometryType: 'polygon',
          confidence: result.sourceStatus.bioNet === 'live' ? 'high' : 'low',
          tier: 1,
          assertions: [
            result.sourceStatus.bioNet === 'live'
              ? `WCG BioNet class: ${result.bioNetCategory ?? 'NONE_MAPPED'}${result.offsetGuidance?.offsetRatio ? ` (offset ${result.offsetGuidance.offsetRatio})` : ''}`
              : `WCG BioNet unavailable: ${result.sourceErrors.bioNet ?? 'UNKNOWN_COVERAGE'}`,
          ],
        },
        {
          id: `${ctx.traceId}:biodiversity_canopy_lookup:canopy`,
          source: 'cct-open-data',
          sourceUrl: COCT_TREE_CANOPIES_QUERY_URL,
          toolName: 'biodiversity_canopy_lookup',
          capturedAt: result.retrievedAt,
          geometryType: 'polygon',
          confidence: result.sourceStatus.treeCanopies === 'live' ? 'high' : 'low',
          tier: 1,
          assertions: [
            result.sourceStatus.treeCanopies === 'live' && result.canopy
              ? `CoCT LiDAR Tree Canopies: ${result.canopy.canopyAreaSqm}m² (${result.canopy.canopyCoveragePct}% of parcel, ${result.canopy.canopyPolygonCount} polygons)`
              : `CoCT Tree Canopies unavailable: ${result.sourceErrors.treeCanopies ?? 'UNKNOWN_COVERAGE'}`,
          ],
        },
      ];

      return {
        content: [
          { type: 'text', text: summary },
          { type: 'json', data: result },
        ],
        evidence,
      };
    },
  };
}
