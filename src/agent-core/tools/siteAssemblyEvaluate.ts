/**
 * ============================================================
 * FILE: src/agent-core/tools/siteAssemblyEvaluate.ts
 * PURPOSE:
 *   Tier-0, egress-free CapeWiseTool wrapping deterministic multi-parcel
 *   geometry merging, bulk envelope calculation, and rezoning lift comparison
 *   from src/services/siteAssemblyService.ts.
 *
 * RESPONSIBILITIES:
 *   - Validate all parcel polygon coordinates against EPSG:4326 and reject
 *     Null-Island [0, 0].
 *   - Merge parcel geometries via mergeParcelGeometries.
 *   - Compute As-Is baseline and Proposed zoning bulk via calculateBlendedAsIsBulk
 *     and calculateScenarioBulk, plus computeScenarioComparison.
 *   - Emit structured JSON, concise text summary, and a Tier-0 EvidenceItem.
 * ============================================================
 */
import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  Feature,
  MultiPolygon,
  Polygon,
  ToolResult,
} from '../types';
import {
  calculateBlendedAsIsBulk,
  calculateScenarioBulk,
  computeScenarioComparison,
  mergeParcelGeometries,
} from '../../services/siteAssemblyService';
import type {
  AssembledParcel,
  BulkScenario,
  ScenarioComparison,
} from '../../types/siteAssembly';
import {
  NULL_ISLAND_EPSILON_EXACT,
  assertValidLngLat,
} from '../../utils/coordinateGuards';

export interface SiteAssemblyEvaluateInput {
  parcels: AssembledParcel[];
  proposedZoningCode: string;
  overrides?: Partial<BulkScenario>;
}

export interface SiteAssemblyEvaluateOutput {
  mergedGeometry: Feature<Polygon | MultiPolygon> | null;
  combinedAreaSqm: number;
  combinedPerimeterMeters: number;
  asIs: BulkScenario;
  proposed: BulkScenario;
  comparison: ScenarioComparison;
  advisory: string;
}

const SITE_ASSEMBLY_ADVISORY =
  'Indicative statutory bulk and rezoning lift estimate under CoCT DMS 2015. Formal consolidation and rezoning require City of Cape Town MPBL Section 42 approval.';

function validateGeometryCoords(coords: unknown, parcelLabel: string): void {
  if (!Array.isArray(coords)) return;
  if (coords.length >= 2 && typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    assertValidLngLat([coords[0], coords[1]], {
      tolerance: NULL_ISLAND_EPSILON_EXACT,
      order: 'null-first',
      messages: {
        nullIsland: () =>
          `Null-Island guardrail: refusing site assembly coordinate [0,0] in ${parcelLabel}`,
        nonFinite: () => `parcel geometry in ${parcelLabel} must contain finite numbers`,
        outOfBounds: (lng, lat) =>
          `parcel geometry in ${parcelLabel} out of EPSG:4326 range: [${lng}, ${lat}]`,
      },
    });
    return;
  }
  for (const child of coords) {
    validateGeometryCoords(child, parcelLabel);
  }
}

export const siteAssemblyEvaluateTool: CapeWiseTool<SiteAssemblyEvaluateInput> = {
  name: 'site_assembly_evaluate',
  description:
    'Merge adjacent Cape Town parcels, compute As-Is vs Proposed rezoning statutory bulk (GLA, units, parking, GDV, rates), and quantify rezoning lift (Tier-0, egress-free).',
  inputSchema: {
    type: 'object',
    properties: {
      parcels: { type: 'array', items: { type: 'object' }, minItems: 1 },
      proposedZoningCode: { type: 'string' },
      overrides: { type: 'object' },
    },
    required: ['parcels', 'proposedZoningCode'],
  },
  tier: 'planning',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  handler: (input, ctx: AgentToolContext): ToolResult => {
    if (!Array.isArray(input.parcels) || input.parcels.length === 0) {
      throw new Error('site_assembly_evaluate requires at least 1 parcel');
    }
    if (!input.proposedZoningCode || typeof input.proposedZoningCode !== 'string') {
      throw new Error('proposedZoningCode is required');
    }

    for (const parcel of input.parcels) {
      if (parcel?.geometry?.geometry?.coordinates) {
        validateGeometryCoords(
          parcel.geometry.geometry.coordinates,
          parcel.erfNumber || parcel.id || 'parcel'
        );
      }
    }

    const { mergedGeometry, combinedAreaSqm, combinedPerimeterMeters } =
      mergeParcelGeometries(input.parcels);

    const asIs =
      input.parcels.length > 1
        ? calculateBlendedAsIsBulk(input.parcels)
        : calculateScenarioBulk(combinedAreaSqm, input.parcels[0].currentZoning);

    const proposed = calculateScenarioBulk(
      combinedAreaSqm,
      input.proposedZoningCode,
      input.overrides
    );
    const comparison = computeScenarioComparison(asIs, proposed);

    const output: SiteAssemblyEvaluateOutput = {
      mergedGeometry,
      combinedAreaSqm,
      combinedPerimeterMeters,
      asIs,
      proposed,
      comparison,
      advisory: SITE_ASSEMBLY_ADVISORY,
    };

    const geomType =
      mergedGeometry?.geometry.type === 'MultiPolygon'
        ? 'multipolygon'
        : mergedGeometry?.geometry.type === 'Polygon'
          ? 'polygon'
          : 'none';

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:site_assembly_evaluate`,
      source: 'computed',
      sourceUrl: '',
      toolName: 'site_assembly_evaluate',
      capturedAt: new Date().toISOString(),
      geometryType: geomType,
      confidence: 'high',
      tier: 0,
      assertions: [
        `Assembled ${input.parcels.length} parcel(s) totaling ${combinedAreaSqm}m² (perimeter ${combinedPerimeterMeters}m)`,
        `Proposed ${proposed.zoningCode} lifts permissible GLA by ${comparison.glaDeltaSqm}m² (${comparison.glaPercentageLift}%) and ${comparison.unitsDelta} units`,
      ],
    };

    return {
      content: [
        { type: 'json', data: output },
        {
          type: 'text',
          text: `Site assembly (${input.parcels.length} parcels, ${combinedAreaSqm}m²): ${asIs.zoningCode} -> ${proposed.zoningCode} yields ${proposed.permissibleGlaSqm}m² GLA (+${comparison.glaPercentageLift}%) and ${proposed.estimatedResidentialUnits} units. ${SITE_ASSEMBLY_ADVISORY}`,
        },
      ],
      evidence: [evidence],
    };
  },
};
