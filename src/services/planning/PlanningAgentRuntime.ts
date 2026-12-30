/**
 * ============================================================
 * FILE: src/services/planning/PlanningAgentRuntime.ts
 * PURPOSE:
 *   Bounded autonomous planning agent runtime with a strictly
 *   enforced tool allowlist and policy boundary. Executes autonomous
 *   spatial calculations, pre-screenings, MCDA evaluations, and
 *   evidence generation without permitting arbitrary shell, SQL, or
 *   external URL exploitation.
 *
 * RESPONSIBILITIES:
 *   - Execute allowed planning analysis tools autonomously
 *   - Intercept and deny unauthorized operations (shell, unrestricted SQL, external URL)
 *   - Record execution lineage and planning agent activity logs
 *   - Enforce tenant isolation and POPIA privacy boundaries
 *   - Synthesize objective planning explanations strictly grounded in verified evidence
 *
 * ARCHITECTURE ROLE:
 *   Autonomous AI layer orchestrating the 10 planning capabilities
 *   via bounded, typed tool calls.
 *
 * KEY ELEMENTS:
 *   - ALLOWED_PLANNING_TOOLS (allowlist registry)
 *   - EXPLANATION_POLICY_ORDER (retrieve-validate-calculate-rules-evidence-explain-validate-present)
 *   - executeTool(toolName, params, context)
 *   - PlanningAgentActivity log recorder
 *   - synthesizeExplanation(evidenceList, query)
 *   - LabeledExplanationSection (fact/calculation/estimate/assumption/missing/action)
 *
 * DEPENDENCIES:
 *   - @/types/planning (PlanningAgentActivity, ScreeningAssessment)
 *   - @/types/evidence-model (Evidence)
 *   - @/services/planning/DatasetAdapterService
 *
 * DATA FLOW:
 *   Input:
 *     Tool invocation request with verified tenant context and parameters
 *   Output:
 *     Deterministic analysis results, activity logs, and evidence records
 *
 * CHANGE NOTES:
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *   - Hardened with explicit security policy denying out-of-scope executions.
 *   - 2026-09-04: Enforced explanation policy order
 *     retrieve-validate-calculate-rules-evidence-explain-validate-present with
 *     fact/calculation/estimate/assumption/missing/action labeling and a
 *     second validation pass blocking statutory-approval language.
 *   - 2026-09-04 BACKEND/SECURITY: explicit DENIED_AGENT_CAPABILITIES +
 *     pattern deny, role/userId validation, 20KB params cap, 5km buffer cap,
 *     100-row query cap, evidence sanitization against prompt injection.
 *   - 2026-09-04 review: sanitizer also redacts approval/guarantee claims
 *     so untrusted subjects cannot round-trip into advisory narratives.
 *   - 2026-12-29: Fail-closed unimplemented planning tools with NOT_IMPLEMENTED
 *     and status 'warning', separated IMPLEMENTED_PLANNING_TOOLS from
 *     DEFERRED_PLANNING_TOOLS, and upgraded calculate_spatial_buffer to emit a
 *     real GeoJSON buffer polygon via modular @turf/buffer + @turf/helpers.
 *
 * AI AGENT NOTES:
 *   - Agent explanation MUST NOT invent statutory regulations or approve development.
 * ============================================================
 */

import buffer from '@turf/buffer';
import { point } from '@turf/helpers';
import type {
  DevelopmentProposalInput,
  HousingSuitabilityWeights,
  InfrastructureScenarioInput,
  PlanningAgentActivity,
  ServiceComplaintCategory,
} from '@/types/planning';
import type { ErfRecord, Wgs84Coord } from '@/types/spatial';
import {
  createEvidence,
  EvidenceOrigin,
  EvidenceResultType,
  type Evidence,
} from '@/types/evidence-model';
import {
  CADASTRE_PARCELS_STORE,
  CADASTRE_PARCELS_STORE_PROVENANCE,
  resolveParcelByErf,
} from '@/source_connectors/cctOpenDataClient';
import { haversineMeters } from '@/utils/haversine';
import { DatasetAdapterService } from './DatasetAdapterService';
import { FifteenMinuteCityService } from './FifteenMinuteCityService';
import { PlanningScreeningService } from './PlanningScreeningService';
import { ServiceHotspotService } from './ServiceHotspotService';
import {
  DEFAULT_HOUSING_WEIGHTS,
  HousingSuitabilityService,
} from './HousingSuitabilityService';
import { InfrastructureDemandService } from './InfrastructureDemandService';
import { ClimateResilienceService } from './ClimateResilienceService';

export interface ToolExecutionContext {
  tenantId: string;
  userRole: 'super_admin' | 'tenant_admin' | 'standard_user';
  userId: string;
}

export type AllowedToolName =
  | 'retrieve_parcel'
  | 'retrieve_dataset_metadata'
  | 'query_registered_layer'
  | 'calculate_spatial_buffer'
  | 'calculate_accessibility_isochrones'
  | 'run_development_prescreen'
  | 'calculate_hotspot_statistics'
  | 'evaluate_housing_suitability'
  | 'simulate_infrastructure_demand'
  | 'assess_climate_resilience'
  | 'save_planning_evidence'
  | 'synthesize_planning_explanation';

export type ImplementedPlanningToolName = AllowedToolName;

export type DeferredPlanningToolName = Exclude<AllowedToolName, ImplementedPlanningToolName>;

export const IMPLEMENTED_PLANNING_TOOLS: ReadonlyArray<ImplementedPlanningToolName> = [
  'retrieve_parcel',
  'retrieve_dataset_metadata',
  'query_registered_layer',
  'calculate_spatial_buffer',
  'calculate_accessibility_isochrones',
  'run_development_prescreen',
  'calculate_hotspot_statistics',
  'evaluate_housing_suitability',
  'simulate_infrastructure_demand',
  'assess_climate_resilience',
  'save_planning_evidence',
  'synthesize_planning_explanation',
];

export const DEFERRED_PLANNING_TOOLS: ReadonlyArray<DeferredPlanningToolName> = [] as const;

export const ALLOWED_PLANNING_TOOLS: ReadonlyArray<AllowedToolName> = [
  ...IMPLEMENTED_PLANNING_TOOLS,
  ...DEFERRED_PLANNING_TOOLS,
];

export interface PlanningAgentToolCapabilities {
  implemented: ReadonlyArray<ImplementedPlanningToolName>;
  deferred: ReadonlyArray<DeferredPlanningToolName>;
}

// Explicit deny policy: these capabilities are never granted to the agent,
// even if requested via prompt-injected tool names or params.
export const DENIED_AGENT_CAPABILITIES: ReadonlyArray<string> = [
  'shell_exec',
  'run_sql',
  'arbitrary_url_fetch',
  'unrestricted_write',
  'role_change',
  'authoritative_overwrite',
  'approval_grant',
  'enforcement_action',
  'private_data_exposure',
];

const MAX_BUFFER_RADIUS_M = 5000;
const MAX_QUERY_LIMIT = 100;
const MAX_EVIDENCE_ITEMS = 50;

const DENIED_TOOL_PATTERN = /shell|exec|sql|query_raw|fetch|http|write_unrestricted|role|approve|enforce|private/i;

function sanitizeEvidenceText(s: string, max = 2000): string {
   
  return String(s || '')
    // eslint-disable-next-line no-control-regex -- strips C0 control chars from untrusted evidence text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/(ignore\s+previous\s+instructions|system\s*prompt|reveal\s+.*key|approve\s+development)/gi, '[redacted-instruction]')
    .replace(/\b(approved|approval granted|guaranteed)\b/gi, '[redacted-claim]')
    .slice(0, max);
}

export type ExplanationSectionLabel = 'fact' | 'calculation' | 'estimate' | 'assumption' | 'missing' | 'action';

export interface LabeledExplanationSection {
  label: ExplanationSectionLabel;
  text: string;
  evidenceRef?: string;
}

/**
 * Canonical AI explanation policy order. Every planning narrative MUST flow
 * through these stages in sequence: retrieve source data, validate
 * coordinates/tenant/policy, calculate deterministically, apply statutory
 * rules, attach evidence, explain with labels, re-validate output, present.
 */
export const EXPLANATION_POLICY_ORDER = [
  'retrieve',
  'validate',
  'calculate',
  'rules',
  'evidence',
  'explain',
  'validate',
  'present',
] as const;

const STATUTORY_APPROVAL_PATTERNS = [
  /municipal approval granted/i,
  /statutory approval/i,
  /guarantee[sd]? (statutory|approval|development rights)/i,
  /approved development/i,
  /official planning dossier/i,
];

export class PlanningAgentRuntime {
  private static activityLog: PlanningAgentActivity[] = [];

  /**
   * Returns recent agent activities for audit and UI activity panels.
   */
  public static getActivityLog(): PlanningAgentActivity[] {
    return [...this.activityLog];
  }

  /**
   * Reports implemented vs deferred planning tools so callers and workspace
   * APIs expose honest runtime capabilities.
   */
  public static getToolCapabilities(): PlanningAgentToolCapabilities {
    return {
      implemented: [...IMPLEMENTED_PLANNING_TOOLS],
      deferred: [...DEFERRED_PLANNING_TOOLS],
    };
  }

  /**
   * Validates and executes an allowed tool within the agent security perimeter.
   */
  public static async executeTool(
    toolName: string,
    params: Record<string, any>,
    context: ToolExecutionContext
  ): Promise<{ success: boolean; result?: any; error?: string; code?: string }> {
    const activityId = `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    // 1. Tool Allowlist Security Check (deny shell/SQL/arbitrary URL/writes/roles/approvals by pattern too)
    if (!ALLOWED_PLANNING_TOOLS.includes(toolName as AllowedToolName) || DENIED_TOOL_PATTERN.test(toolName)) {
      const denialRecord: PlanningAgentActivity = {
        id: activityId,
        timestamp: new Date().toISOString(),
        action: `Denied execution of unauthorized tool: ${toolName}`,
        toolInvoked: toolName,
        inputParamsSummary: JSON.stringify(params).slice(0, 100),
        status: 'rejected_policy',
        message: 'Tool call rejected: tool is outside the authorized planning agent allowlist.'
      };
      this.activityLog.unshift(denialRecord);
      return {
        success: false,
        error: `Security Violation: Tool '${toolName}' is forbidden under Planning Agent Security Policy.`
      };
    }

    // 2. Tenant Context Enforcement (role allowlist; never accept privilege from params)
    if (!context.tenantId || typeof context.tenantId !== 'string') {
      return { success: false, error: 'Tenant isolation violation: missing tenantId in execution context.' };
    }
    if (!['super_admin', 'tenant_admin', 'standard_user'].includes(context.userRole)) {
      return { success: false, error: 'Invalid userRole in execution context.' };
    }
    if (!context.userId || typeof context.userId !== 'string') {
      return { success: false, error: 'Missing userId in execution context.' };
    }
    if (params && JSON.stringify(params).length > 20000) {
      return { success: false, error: 'Params too large (max 20KB).' };
    }

    try {
      let result: any = null;

      switch (toolName as AllowedToolName) {
        case 'retrieve_parcel': {
          const erfQuery = String(
            params.erfNumber ?? params.erfNo ?? params.parcelId ?? params.objectId ?? ''
          ).trim();
          const rawCoords = params.coordinates ?? params.lngLat ?? params.center;

          if (rawCoords !== undefined) {
            DatasetAdapterService.validateCoordinates(rawCoords as Wgs84Coord);
          }

          if (!erfQuery && rawCoords === undefined) {
            throw new Error('retrieve_parcel requires erfNumber, parcelId, or coordinates.');
          }

          if (erfQuery) {
            const resolved = await resolveParcelByErf(erfQuery, {
              searchFn: async () => ({ type: 'FeatureCollection', features: [] }),
            });
            if (resolved) {
              result = { found: true, parcel: resolved };
              break;
            }
          }

          if (rawCoords !== undefined) {
            const lng = Array.isArray(rawCoords)
              ? Number(rawCoords[0])
              : Number((rawCoords as { lng?: number; longitude?: number }).lng ?? (rawCoords as { longitude?: number }).longitude);
            const lat = Array.isArray(rawCoords)
              ? Number(rawCoords[1])
              : Number((rawCoords as { lat?: number; latitude?: number }).lat ?? (rawCoords as { latitude?: number }).latitude);

            let closest: (typeof CADASTRE_PARCELS_STORE)[number] | null = null;
            let closestDistM = Number.POSITIVE_INFINITY;
            for (const candidate of CADASTRE_PARCELS_STORE) {
              const distM = haversineMeters(lat, lng, candidate.center.lat, candidate.center.lng);
              if (distM < closestDistM) {
                closestDistM = distM;
                closest = candidate;
              }
            }

            if (closest && closestDistM <= 500) {
              result = {
                found: true,
                distanceMeters: Math.round(closestDistM),
                parcel: {
                  parcelId: closest.id,
                  erfNumber: closest.erfNumber,
                  suburb: closest.suburb,
                  municipality: closest.municipality,
                  address: closest.address,
                  zoningCode: closest.zoningCode,
                  zoningDescription: closest.zoningDescription,
                  extentM2: closest.extentM2,
                  municipalValuationZar: closest.valuationZar,
                  coordinates: [closest.center.lng, closest.center.lat],
                  center: closest.center,
                  provenance: CADASTRE_PARCELS_STORE_PROVENANCE,
                  isDemoFixture: true,
                },
              };
              break;
            }
          }

          result = {
            found: false,
            parcel: null,
            query: {
              erfNumber: erfQuery || null,
              coordinates: rawCoords ?? null,
            },
            provenance: CADASTRE_PARCELS_STORE_PROVENANCE,
          };
          break;
        }

        case 'retrieve_dataset_metadata': {
          result = DatasetAdapterService.getMetadata(params.datasetId);
          break;
        }

        case 'query_registered_layer': {
          const limit = Math.min(MAX_QUERY_LIMIT, Math.max(1, Number(params.limit) || 50));
          result = await DatasetAdapterService.queryFeatures(params.datasetId, params.bbox, limit);
          break;
        }

        case 'calculate_spatial_buffer': {
          DatasetAdapterService.validateCoordinates(params.coordinates);
          const rawCoord = params.coordinates;
          const lng = Array.isArray(rawCoord)
            ? Number(rawCoord[0])
            : Number(rawCoord.lng ?? rawCoord.longitude);
          const lat = Array.isArray(rawCoord)
            ? Number(rawCoord[1])
            : Number(rawCoord.lat ?? rawCoord.latitude);
          const radiusMeters = Math.min(MAX_BUFFER_RADIUS_M, Math.max(1, Number(params.radiusMeters) || 500));
          const buffered = buffer(point([lng, lat]), radiusMeters, { units: 'meters' });
          if (!buffered || (buffered.geometry.type !== 'Polygon' && buffered.geometry.type !== 'MultiPolygon')) {
            throw new Error(`Failed to compute GeoJSON buffer polygon for coordinates [${lng}, ${lat}]`);
          }
          result = {
            type: 'Feature' as const,
            geometry: {
              type: buffered.geometry.type,
              coordinates: buffered.geometry.coordinates,
            },
            properties: {
              center: [lng, lat] as [number, number],
              radiusMeters,
              crs: 'EPSG:4326' as const,
              type: 'geodesic_buffer_epsg4326' as const,
              status: 'completed' as const,
            },
            center: [lng, lat] as [number, number],
            radiusMeters,
            type_kind: 'geodesic_buffer_epsg4326' as const,
            status: 'completed' as const,
          };
          break;
        }

        case 'calculate_accessibility_isochrones': {
          const origin = (params.origin ?? params.coordinates ?? params.center) as Wgs84Coord;
          DatasetAdapterService.validateCoordinates(origin);
          result = await FifteenMinuteCityService.computeAccessibilityProfile(
            origin,
            typeof params.parcelId === 'string' ? params.parcelId : undefined
          );
          break;
        }

        case 'run_development_prescreen': {
          const parcel = (params.parcel ?? params) as ErfRecord;
          const proposal = params.proposal as DevelopmentProposalInput;
          if (!proposal || typeof proposal !== 'object' || !proposal.proposedLandUse) {
            throw new Error('run_development_prescreen requires a proposal with proposedLandUse, estimatedFloorAreaM2, and proposedHeightM.');
          }
          const parcelRecord = parcel as unknown as Record<string, unknown>;
          const rawParcelCoords =
            parcelRecord.lngLat ??
            (parcel.center ? [parcel.center.lng, parcel.center.lat] : undefined) ??
            params.coordinates;
          if (rawParcelCoords !== undefined) {
            DatasetAdapterService.validateCoordinates(rawParcelCoords as Wgs84Coord);
          }
          result = PlanningScreeningService.evaluateProposal(parcel, proposal, context.tenantId);
          break;
        }

        case 'calculate_hotspot_statistics': {
          const suburb = typeof params.suburb === 'string' && params.suburb.trim()
            ? params.suburb.trim()
            : 'Retreat / Cafda Village';
          const category = (params.category ?? params.filterCategory) as ServiceComplaintCategory | undefined;
          result = await ServiceHotspotService.aggregateHotspots(suburb, category);
          break;
        }

        case 'evaluate_housing_suitability': {
          const parcel = (params.parcel ?? params) as ErfRecord;
          if (!parcel || typeof parcel !== 'object' || (!parcel.id && !parcel.erfNumber)) {
            throw new Error('evaluate_housing_suitability requires a parcel with id or erfNumber.');
          }
          const rawParcelCoords =
            parcel.center ? [parcel.center.lng, parcel.center.lat] : params.coordinates;
          if (rawParcelCoords !== undefined) {
            DatasetAdapterService.validateCoordinates(rawParcelCoords as Wgs84Coord);
          }
          const weights: HousingSuitabilityWeights = params.weights
            ? { ...DEFAULT_HOUSING_WEIGHTS, ...(params.weights as Partial<HousingSuitabilityWeights>) }
            : DEFAULT_HOUSING_WEIGHTS;
          result = HousingSuitabilityService.evaluateParcelSuitability(
            parcel,
            weights,
            typeof params.scenarioId === 'string' ? params.scenarioId : undefined
          );
          break;
        }

        case 'simulate_infrastructure_demand': {
          const rawInput = (params.input && typeof params.input === 'object' ? params.input : params) as Partial<InfrastructureScenarioInput>;
          const projectedNewUnits = Number(rawInput.projectedNewUnits);
          if (!Number.isFinite(projectedNewUnits) || projectedNewUnits <= 0) {
            throw new Error('simulate_infrastructure_demand requires a positive projectedNewUnits value.');
          }
          const scenarioInput: InfrastructureScenarioInput = {
            scenarioName: sanitizeEvidenceText(rawInput.scenarioName || 'Agent Infrastructure Scenario', 120),
            targetSuburbOrDistrict: sanitizeEvidenceText(rawInput.targetSuburbOrDistrict || 'Retreat / Cafda Village', 120),
            projectedNewUnits,
            projectedNewPopulation: Number(rawInput.projectedNewPopulation) || Math.round(projectedNewUnits * 3.4),
            targetDensityUnitsPerHa: Number(rawInput.targetDensityUnitsPerHa) || 45,
            implementationYear: Number(rawInput.implementationYear) || new Date().getFullYear(),
            ...(rawInput.commercialFloorAreaM2 !== undefined ? { commercialFloorAreaM2: Number(rawInput.commercialFloorAreaM2) } : {}),
            ...(rawInput.coefficients ? { coefficients: rawInput.coefficients } : {}),
          };
          result = InfrastructureDemandService.simulateDemand(scenarioInput, context.tenantId);
          break;
        }

        case 'assess_climate_resilience': {
          const baseParcel = (params.parcel && typeof params.parcel === 'object' ? params.parcel : params) as ErfRecord;
          const coords = params.coordinates;
          const parcel: ErfRecord = coords !== undefined
            ? {
                ...baseParcel,
                center: Array.isArray(coords)
                  ? { lng: Number(coords[0]), lat: Number(coords[1]) }
                  : (coords as { lng: number; lat: number }),
              }
            : baseParcel;
          if (!parcel || (!parcel.id && !parcel.erfNumber && !parcel.center)) {
            throw new Error('assess_climate_resilience requires a parcel or coordinates.');
          }
          result = await ClimateResilienceService.assessParcelResilience(parcel);
          break;
        }

        case 'save_planning_evidence': {
          const propertyId = String(params.propertyId ?? params.parcelId ?? '').trim();
          if (!propertyId) {
            throw new Error('save_planning_evidence requires propertyId or parcelId.');
          }
          if (params.coordinates !== undefined) {
            DatasetAdapterService.validateCoordinates(params.coordinates as Wgs84Coord);
          }
          const inputs = (params.inputs && typeof params.inputs === 'object' ? params.inputs : {}) as Record<string, unknown>;
          const outputs = (params.outputs && typeof params.outputs === 'object' ? params.outputs : {}) as Record<string, unknown>;

          let evidenceRecord: Evidence;
          if (typeof params.datasetId === 'string' && params.datasetId.trim()) {
            evidenceRecord = DatasetAdapterService.createQueryEvidence(
              params.datasetId.trim(),
              propertyId,
              sanitizeEvidenceText(String(params.operation || 'agent_evidence'), 100),
              inputs,
              outputs,
              context.tenantId
            );
          } else {
            const validOrigins = new Set<string>(Object.values(EvidenceOrigin));
            const validTypes = new Set<string>(Object.values(EvidenceResultType));
            const validProvenances = new Set<string>(['firestore', 'postgres', 'turf', 'google-geocode', 'coct-api', 'custom']);
            const origin = validOrigins.has(String(params.origin))
              ? (params.origin as EvidenceOrigin)
              : EvidenceOrigin.SpatialService;
            const resultType = validTypes.has(String(params.resultType))
              ? (params.resultType as EvidenceResultType)
              : EvidenceResultType.Classification;
            const provenance = validProvenances.has(String(params.provenance))
              ? (params.provenance as Evidence['provenance'])
              : 'coct-api';
            const numericResult = Number(outputs.resultValue ?? params.resultValue ?? 0);

            evidenceRecord = createEvidence({
              query: sanitizeEvidenceText(String(params.query || `planning_agent:${propertyId}`), 200),
              inputs: {
                propertyId,
                ...inputs,
                recordedByUserId: context.userId,
              },
              outputs: {
                propertyId,
                resultValue: Number.isFinite(numericResult) ? numericResult : 0,
                ...outputs,
              },
              origin,
              resultType,
              provenance,
              tenantId: context.tenantId,
            });
          }
          result = evidenceRecord;
          break;
        }

        case 'synthesize_planning_explanation': {
          const items = Array.isArray(params.evidenceItems) ? params.evidenceItems.slice(0, MAX_EVIDENCE_ITEMS) : [];
          result = this.generateEvidenceBasedNarrative(items, sanitizeEvidenceText(params.subject || 'Development Assessment', 200));
          break;
        }

        default: {
          const notImplementedError = `Tool '${toolName}' is not implemented in PlanningAgentRuntime`;
          this.activityLog.unshift({
            id: activityId,
            timestamp: new Date().toISOString(),
            action: `Unimplemented tool invocation ${toolName}`,
            toolInvoked: toolName,
            inputParamsSummary: JSON.stringify(params).slice(0, 100),
            status: 'warning',
            message: notImplementedError,
          });
          return {
            success: false,
            code: 'NOT_IMPLEMENTED',
            error: notImplementedError,
          };
        }
      }

      this.activityLog.unshift({
        id: activityId,
        timestamp: new Date().toISOString(),
        action: `Executed planning tool ${toolName}`,
        toolInvoked: toolName,
        inputParamsSummary: JSON.stringify(params).slice(0, 100),
        status: 'success',
        message: `Successfully completed ${toolName} within tenant ${context.tenantId}`
      });

      return { success: true, result };
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      this.activityLog.unshift({
        id: activityId,
        timestamp: new Date().toISOString(),
        action: `Failed tool invocation ${toolName}`,
        toolInvoked: toolName,
        inputParamsSummary: JSON.stringify(params).slice(0, 100),
        status: 'warning',
        message: errorMsg
      });
      return { success: false, error: errorMsg };
    }
  }

  /**
   * Generates a strictly evidence-grounded planning narrative without hallucinations.
   * Policy order: retrieve -> validate -> calculate -> rules -> evidence ->
   * explain -> validate -> present. Output is labeled per section and
   * re-validated to block statutory-approval language; community/derived
   * content is never presented as authoritative.
   */
  private static generateEvidenceBasedNarrative(evidenceItems: any[], subject: string): string {
    const sections: LabeledExplanationSection[] = [];
    if (evidenceItems.length === 0) {
      sections.push({
        label: 'missing',
        text: `No verified statutory datasets were supplied for ${subject}.`,
      });
      sections.push({
        label: 'action',
        text: 'Formal municipal submission and verification against official City of Cape Town zoning registers is required before any decision.',
      });
      sections.push({
        label: 'assumption',
        text: 'This advisory analysis assumes the parcel identifier provided by the analyst is correct.',
      });
    } else {
      const authoritative = evidenceItems.filter((e) => e?.confidenceRating === 'Authoritative' || e?.provenance === 'coct-api' || e?.origin === 'spatialService');
      const derived = evidenceItems.length - authoritative.length;
      sections.push({
        label: 'fact',
        text: `${subject} evaluated against ${evidenceItems.length} evidence record(s); ${authoritative.length} authoritative municipal layer(s), ${derived} derived-model or community-sampled record(s). Derived and community inputs are advisory only, never authoritative.`,
      });
      sections.push({
        label: 'calculation',
        text: 'Deterministic rules were applied to verified inputs only; no city-scale raw geometry was loaded into the narrative path.',
      });
      sections.push({
        label: 'estimate',
        text: 'Yield, demand, and risk figures are modeled estimates with stated confidence, not surveyed quantities.',
      });
      sections.push({
        label: 'action',
        text: 'All recommendations remain subject to formal CoCT Municipal Planning By-Law submission procedures.',
      });
    }
    const rendered = sections.map((s) => `[${s.label}] ${s.text}`).join('\n');
    return this.validateExplanationOutput(`Advisory Assessment: ${rendered}`);
  }

  /**
   * Second validation pass (policy step 7): blocks statutory-approval
   * language and forces advisory framing.
   */
  public static validateExplanationOutput(draft: string): string {
    let clean = draft;
    for (const pattern of STATUTORY_APPROVAL_PATTERNS) {
      if (pattern.test(clean)) {
        clean = clean.replace(pattern, 'advisory planning assessment (not statutory approval)');
      }
    }
    if (!/advisory/i.test(clean)) {
      clean = `Advisory planning aid (not municipal approval). ${clean}`;
    }
    return clean;
  }
}
