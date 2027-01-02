/**
 * ============================================================
 * FILE: src/agent-core/tools/permitwisePrescreen.ts
 * PURPOSE:
 *   Zero-egress Tier-0 agent-core adapter combining PermitWise statutory
 *   hard-blocker orchestration (PermitWiseScreeningOrchestrator +
 *   StatutoryHardBlockerService) with deterministic 27-zone CoCT DMS 2015
 *   proposal pre-screening (PlanningScreeningService.evaluateProposal).
 *
 * RESPONSIBILITIES:
 *   - Validate optional EPSG:4326 [lng, lat] coordinates against Null Island [0,0].
 *   - Orchestrate attested spatial evidence via PermitWiseScreeningOrchestrator
 *     using deterministic local heritage and environmental sub-screeners (zero egress).
 *   - Evaluate statutory hard blockers via StatutoryHardBlockerService.evaluate.
 *   - Evaluate proposal envelope rules (FAR, height, parking, heritage) via
 *     PlanningScreeningService.evaluateProposal.
 *   - Preserve all statutory advisory disclaimers so no output implies
 *     municipal approval.
 *
 * ARCHITECTURE ROLE:
 *   Registered in src/agent-core/tools/registry.ts as 'permitwise_prescreen'.
 *   Consumed by deterministicPlanner and hybrid/LLM planners.
 *
 * KEY ELEMENTS:
 *   - PermitwisePrescreenInput
 *   - PermitwisePrescreenPayload
 *   - permitwisePrescreenTool
 *
 * DEPENDENCIES:
 *   - ../types (AgentToolContext, CapeWiseTool, EvidenceItem, LngLat, ToolResult)
 *   - ../../services/permitwise/PermitWiseScreeningOrchestrator
 *   - ../../services/permitwise/StatutoryHardBlockerService
 *   - ../../services/planning/PlanningScreeningService
 *   - ../../services/planning/HeritageService
 *   - ../../utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input:
 *     sg26?, erfNumber?, suburb?, zoningCode?, areaSqm?, center?,
 *     proposedLandUse?, proposedUnits?, estimatedFloorAreaM2?,
 *     proposedHeightM?, proposedParkingBays?, yearBuilt?,
 *     isDemolitionOrAlteration?, userSpatialContext?
 *   Output:
 *     ToolResult with PermitwisePrescreenPayload JSON, advisory prose,
 *     and Tier-0 EvidenceItem[].
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created Tier-0 zero-egress adapter for PermitWise + DMS pre-screening.
 *
 * AI AGENT NOTES:
 *   - Pure deterministic Tier-0 tool (costEstimateCent: 0, egress: []).
 *   - Never imply municipal approval; preserve disclaimers from both services.
 * ============================================================
 */

import type { Feature, MultiPolygon, Polygon } from 'geojson';
import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';
import {
  PermitWiseScreeningOrchestrator,
  type AttestedSpatialEvidence,
} from '../../services/permitwise/PermitWiseScreeningOrchestrator';
import {
  StatutoryHardBlockerService,
  type ProposalContext,
  type SpatialBlockerContext,
  type StatutoryBlockerAssessment,
} from '../../services/permitwise/StatutoryHardBlockerService';
import { PlanningScreeningService } from '../../services/planning/PlanningScreeningService';
import { HeritageService } from '../../services/planning/HeritageService';
import { EnvironmentalHazardService } from '../../services/spatial/EnvironmentalHazardService';
import type { DevelopmentProposalInput, ScreeningAssessment } from '../../types/planning';
import type { ErfRecord } from '../../types/spatial';
import {
  NULL_ISLAND_EPSILON_1E4,
  assertValidLngLat,
} from '../../utils/coordinateGuards';

export interface ChainedParcelMetadata {
  id?: string;
  erfNumber?: string;
  sg26Code?: string | null;
  suburb?: string;
  areaSqm?: number;
  currentZoning?: string;
  geometry?: Feature<Polygon | MultiPolygon> | null;
}

export interface PermitwisePrescreenInput {
  sg26?: string;
  erfNumber?: string;
  suburb?: string;
  zoningCode?: string | { zoneCode?: unknown; CODE?: unknown; ZONING_CODE?: unknown } | null;
  areaSqm?: number;
  center?: LngLat;
  parcelGeometry?: Feature<Polygon | MultiPolygon>;
  parcels?: ChainedParcelMetadata[];
  proposedLandUse?: string;
  proposedUnits?: number;
  estimatedFloorAreaM2?: number;
  proposedHeightM?: number;
  proposedParkingBays?: number;
  yearBuilt?: number;
  isDemolitionOrAlteration?: boolean;
  userSpatialContext?: Partial<SpatialBlockerContext>;
}

export interface PermitwisePrescreenPayload {
  kind: 'permitwise_prescreen';
  sg26: string;
  attestedEvidence: AttestedSpatialEvidence;
  hardBlockerAssessment: StatutoryBlockerAssessment;
  dmsScreeningAssessment: ScreeningAssessment;
  defaultAssumptions: string[];
  disclaimers: string[];
}

const PERMITWISE_SOURCE_URL =
  'https://www.capetown.gov.za/Work%20and%20business/Planning-and-building/Development-management';

function normalizeZoningCode(
  raw: PermitwisePrescreenInput['zoningCode']
): string | undefined {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed && trimmed.toLowerCase() !== 'unknown' ? trimmed : undefined;
  }
  if (raw && typeof raw === 'object') {
    const candidate = raw.zoneCode ?? raw.CODE ?? raw.ZONING_CODE;
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      return trimmed && trimmed.toLowerCase() !== 'unknown' ? trimmed : undefined;
    }
  }
  return undefined;
}

function isPolygonFeature(
  value: unknown
): value is Feature<Polygon | MultiPolygon> {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { type?: unknown; geometry?: { type?: unknown; coordinates?: unknown } };
  if (candidate.type !== 'Feature' || !candidate.geometry || typeof candidate.geometry !== 'object') {
    return false;
  }
  return (
    (candidate.geometry.type === 'Polygon' || candidate.geometry.type === 'MultiPolygon') &&
    Array.isArray(candidate.geometry.coordinates) &&
    candidate.geometry.coordinates.length > 0
  );
}

export const permitwisePrescreenTool: CapeWiseTool<PermitwisePrescreenInput> = {
  name: 'permitwise_prescreen',
  description:
    'Run deterministic PermitWise statutory hard-blocker screening (PermitWiseScreeningOrchestrator + StatutoryHardBlockerService) and 27-zone CoCT DMS 2015 proposal pre-screening (PlanningScreeningService).',
  tier: 'planning',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  inputSchema: {
    type: 'object',
    properties: {
      sg26: {
        type: 'string',
        description: 'Optional 21/26-character Surveyor-General parcel code.',
      },
      erfNumber: {
        type: 'string',
        description: 'Optional Cape Town Erf number (e.g. 1029).',
      },
      suburb: {
        type: 'string',
        description: 'Optional Cape Town suburb or allotment area.',
      },
      zoningCode: {
        type: 'string',
        description: 'Optional CoCT DMS 2015 zoning code (e.g. SR1, GR2, GB1, MU2).',
      },
      areaSqm: {
        type: 'number',
        minimum: 1,
        description: 'Optional parcel extent in square metres.',
      },
      center: {
        type: 'array',
        items: { type: 'number' },
        minItems: 2,
        maxItems: 2,
        description: 'Optional parcel centroid [lng, lat] in EPSG:4326 (Null Island [0,0] rejected).',
      },
      parcelGeometry: {
        type: 'object',
        description: 'Optional GeoJSON Polygon/MultiPolygon Feature for local statutory hazard screening.',
      },
      parcels: {
        type: 'array',
        description:
          'Optional normalized parcel records chained from cct_parcels ($step reference) providing SG26, erfNumber, suburb, areaSqm, zoning, and GeoJSON geometry.',
      },
      proposedLandUse: {
        type: 'string',
        description: 'Proposed land use description (defaults to Residential Development).',
      },
      proposedUnits: {
        type: 'number',
        minimum: 0,
        description: 'Proposed number of dwelling units.',
      },
      estimatedFloorAreaM2: {
        type: 'number',
        minimum: 0,
        description: 'Proposed gross floor area in square metres.',
      },
      proposedHeightM: {
        type: 'number',
        minimum: 0,
        description: 'Proposed building height in metres.',
      },
      proposedParkingBays: {
        type: 'number',
        minimum: 0,
        description: 'Proposed on-site parking bays.',
      },
      yearBuilt: {
        type: 'number',
        description: 'Optional construction year for NHRA Section 34 60-year structure age check.',
      },
      isDemolitionOrAlteration: {
        type: 'boolean',
        description: 'Whether proposal includes demolition or structural alteration.',
      },
    },
  },
  handler: async (
    rawInput: PermitwisePrescreenInput,
    ctx: AgentToolContext
  ): Promise<ToolResult> => {
    const input = rawInput ?? {};

    let validatedCenter: LngLat | null = null;
    if (input.center !== undefined) {
      assertValidLngLat(input.center, {
        tolerance: NULL_ISLAND_EPSILON_1E4,
        requireTuple: true,
      });
      validatedCenter = [input.center[0], input.center[1]];
    }

    const primaryParcel = Array.isArray(input.parcels) ? input.parcels[0] : undefined;
    const primaryParcelGeometry = isPolygonFeature(primaryParcel?.geometry)
      ? primaryParcel.geometry
      : undefined;
    const resolvedGeometry = isPolygonFeature(input.parcelGeometry)
      ? input.parcelGeometry
      : primaryParcelGeometry;

    const erfNumber =
      input.erfNumber?.trim() ||
      primaryParcel?.erfNumber?.trim() ||
      input.sg26?.trim() ||
      primaryParcel?.sg26Code?.trim() ||
      'UNSPECIFIED';
    const sg26 =
      input.sg26?.trim() ||
      primaryParcel?.sg26Code?.trim() ||
      `ERF-${erfNumber}`;
    const explicitZoning =
      normalizeZoningCode(input.zoningCode) ??
      normalizeZoningCode(primaryParcel?.currentZoning);

    // Use deterministic local HeritageService and EnvironmentalHazardService
    // (zero external egress) inside PermitWiseScreeningOrchestrator so this
    // Tier-0 tool never opens outbound sockets.
    const envService = new EnvironmentalHazardService();
    const orchestrator = PermitWiseScreeningOrchestrator.fromParcelStore(undefined, {
      screenHeritage: (coords, opts) =>
        Promise.resolve(HeritageService.checkHeritageStatus(coords, opts)),
      screenEnvironmental: ({ coordinates, geometry }) =>
        Promise.resolve(
          geometry
            ? envService.evaluateParcelGeometry(geometry)
            : envService.evaluateCoordinate(coordinates ?? null)
        ),
    });

    const userSpatialContext: Partial<SpatialBlockerContext> = {
      ...(input.userSpatialContext ?? {}),
    };

    const attestedEvidence = await orchestrator.screenParcel(sg26, {
      userSpatialContext,
      coordinates: validatedCenter ?? undefined,
      geometry: resolvedGeometry,
      heritageOptions:
        typeof input.yearBuilt === 'number' && Number.isFinite(input.yearBuilt)
          ? { yearBuilt: input.yearBuilt }
          : undefined,
    });

    const proposalContext: ProposalContext = {
      additionalUnits:
        typeof input.proposedUnits === 'number' && Number.isFinite(input.proposedUnits)
          ? input.proposedUnits
          : undefined,
      isDemolitionOrAlteration: Boolean(input.isDemolitionOrAlteration),
    };

    const hardBlockerAssessment = StatutoryHardBlockerService.evaluate(
      sg26,
      attestedEvidence.spatialContext,
      proposalContext
    );

    const resolvedZoning = explicitZoning ?? attestedEvidence.zoningCode;
    const primaryParcelAreaSqm =
      typeof primaryParcel?.areaSqm === 'number' &&
      Number.isFinite(primaryParcel.areaSqm) &&
      primaryParcel.areaSqm > 0
        ? primaryParcel.areaSqm
        : undefined;
    const resolvedAreaSqm =
      typeof input.areaSqm === 'number' && Number.isFinite(input.areaSqm) && input.areaSqm > 0
        ? input.areaSqm
        : (primaryParcelAreaSqm ?? attestedEvidence.areaSqm);

    const parcelRecord: ErfRecord = {
      id: sg26,
      erfNumber,
      suburb: input.suburb?.trim() || primaryParcel?.suburb?.trim() || undefined,
      zoning: resolvedZoning,
      areaSqm: resolvedAreaSqm,
      center: validatedCenter ? { lng: validatedCenter[0], lat: validatedCenter[1] } : undefined,
      properties:
        typeof input.yearBuilt === 'number' && Number.isFinite(input.yearBuilt)
          ? { yearBuilt: input.yearBuilt }
          : {},
    } as ErfRecord;

    const defaultAssumptions: string[] = [];
    const hasProposedLandUse = Boolean(input.proposedLandUse?.trim());
    const hasProposedUnits =
      typeof input.proposedUnits === 'number' && Number.isFinite(input.proposedUnits);
    const hasEstimatedFloorAreaM2 =
      typeof input.estimatedFloorAreaM2 === 'number' && Number.isFinite(input.estimatedFloorAreaM2);
    const hasProposedHeightM =
      typeof input.proposedHeightM === 'number' && Number.isFinite(input.proposedHeightM);
    const hasProposedParkingBays =
      typeof input.proposedParkingBays === 'number' && Number.isFinite(input.proposedParkingBays);

    if (!hasProposedLandUse) {
      defaultAssumptions.push(
        'Assumed default proposedLandUse: "Residential Development" (omitted from input).'
      );
    }
    if (!hasProposedUnits) {
      defaultAssumptions.push(
        'Assumed default proposedUnits: 1 dwelling unit (omitted from input).'
      );
    }
    if (!hasEstimatedFloorAreaM2) {
      defaultAssumptions.push(
        'Assumed default estimatedFloorAreaM2: 250 m² (omitted from input).'
      );
    }
    if (!hasProposedHeightM) {
      defaultAssumptions.push(
        'Assumed default proposedHeightM: 8 m (omitted from input).'
      );
    }
    if (!hasProposedParkingBays) {
      defaultAssumptions.push(
        'Assumed default proposedParkingBays: 2 bays (omitted from input).'
      );
    }
    if (resolvedAreaSqm === undefined) {
      defaultAssumptions.push(
        'Parcel areaSqm was omitted and unavailable from cadastral lookup.'
      );
    }

    const proposalInput: DevelopmentProposalInput = {
      proposedLandUse: hasProposedLandUse
        ? input.proposedLandUse!.trim()
        : 'Residential Development',
      estimatedUnits: hasProposedUnits ? Math.max(0, Math.round(input.proposedUnits!)) : 1,
      estimatedFloorAreaM2: hasEstimatedFloorAreaM2
        ? Math.max(0, Math.round(input.estimatedFloorAreaM2!))
        : 250,
      proposedHeightM: hasProposedHeightM ? Math.max(0, input.proposedHeightM!) : 8,
      parkingBaysProvided: hasProposedParkingBays
        ? Math.max(0, Math.round(input.proposedParkingBays!))
        : 2,
    };

    const dmsScreeningAssessment = PlanningScreeningService.evaluateProposal(
      parcelRecord,
      proposalInput,
      ctx.tenantId || 'capewise-default'
    );

    const disclaimers = [
      hardBlockerAssessment.advisoryDisclaimer,
      dmsScreeningAssessment.advisoryDisclaimer,
    ].filter((d, idx, arr) => Boolean(d) && arr.indexOf(d) === idx);

    const payload: PermitwisePrescreenPayload = {
      kind: 'permitwise_prescreen',
      sg26,
      attestedEvidence,
      hardBlockerAssessment,
      dmsScreeningAssessment,
      defaultAssumptions,
      disclaimers,
    };

    const assertions: string[] = [
      `PermitWise Hard-Blocker Verdict: ${hardBlockerAssessment.verdict} (fatal: ${hardBlockerAssessment.fatalBlockersCount}, conditional gates: ${hardBlockerAssessment.conditionalGatesCount})`,
      `Approval Pathway: ${hardBlockerAssessment.approvalPathway}`,
      `DMS 2015 Proposal Screening Verdict: ${dmsScreeningAssessment.overallStatus} (${dmsScreeningAssessment.ruleEvaluations.length} rules evaluated, schedule ${dmsScreeningAssessment.datasetVersions.dms_schedule ?? 'DMS 2015'})`,
      `Evidence Provenance: ${attestedEvidence.evidenceProvenance}`,
      ...(defaultAssumptions.length > 0
        ? [`Default assumptions applied: ${defaultAssumptions.join(' ')}`]
        : []),
      ...disclaimers,
    ];

    const evidence: EvidenceItem[] = [
      {
        id: `ev-permitwise-prescreen-${ctx.traceId || 'run'}-${sg26}`,
        tier: 0,
        source: 'computed-permitwise-prescreen',
        sourceUrl: PERMITWISE_SOURCE_URL,
        toolName: 'permitwise_prescreen',
        capturedAt: new Date().toISOString(),
        geometryType: resolvedGeometry ? 'polygon' : validatedCenter ? 'point' : 'none',
        confidence:
          attestedEvidence.evidenceProvenance === 'SERVER_VERIFIED_SPATIAL' ? 'high' : 'medium',
        assertions,
      },
    ];

    const summaryLines = [
      `PermitWise & DMS 2015 Statutory Pre-Screen (${sg26}):`,
      `• Hard-Blocker Verdict: ${hardBlockerAssessment.verdict} (Fatal blockers: ${hardBlockerAssessment.fatalBlockersCount}, Conditional gates: ${hardBlockerAssessment.conditionalGatesCount})`,
      `• Approval Pathway: ${hardBlockerAssessment.approvalPathway}`,
      `• DMS 2015 Proposal Verdict: ${dmsScreeningAssessment.overallStatus.toUpperCase()} — ${dmsScreeningAssessment.summaryNarrative}`,
      ...(defaultAssumptions.length > 0
        ? [`• Default Assumptions: ${defaultAssumptions.join(' ')}`]
        : []),
      ...disclaimers.map((d) => `• ${d}`),
    ];

    return {
      content: [
        { type: 'json', data: payload },
        { type: 'text', text: summaryLines.join('\n') },
      ],
      evidence,
    };
  },
};
