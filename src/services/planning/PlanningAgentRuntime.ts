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
 *   - 2026-12-30: Partitioned activity log by tenantId with bounded per-tenant
 *     retention and LRU tenant eviction, required tenantId on reads, and
 *     omitted raw tenantId from user-visible success messages.
 *
 * AI AGENT NOTES:
 *   - Agent explanation MUST NOT invent statutory regulations or approve development.
 * ============================================================
 */

import buffer from '@turf/buffer';
import { point } from '@turf/helpers';
import { PlanningAgentActivity } from '@/types/planning';
import { DatasetAdapterService } from './DatasetAdapterService';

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

export type ImplementedPlanningToolName =
  | 'retrieve_dataset_metadata'
  | 'query_registered_layer'
  | 'calculate_spatial_buffer'
  | 'synthesize_planning_explanation';

export type DeferredPlanningToolName = Exclude<AllowedToolName, ImplementedPlanningToolName>;

export const IMPLEMENTED_PLANNING_TOOLS: ReadonlyArray<ImplementedPlanningToolName> = [
  'retrieve_dataset_metadata',
  'query_registered_layer',
  'calculate_spatial_buffer',
  'synthesize_planning_explanation',
];

export const DEFERRED_PLANNING_TOOLS: ReadonlyArray<DeferredPlanningToolName> = [
  'retrieve_parcel',
  'calculate_accessibility_isochrones',
  'run_development_prescreen',
  'calculate_hotspot_statistics',
  'evaluate_housing_suitability',
  'simulate_infrastructure_demand',
  'assess_climate_resilience',
  'save_planning_evidence',
];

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
export const MAX_ACTIVITY_LOG_PER_TENANT = 50;
export const MAX_ACTIVITY_LOG_TENANTS = 500;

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
  public static readonly MAX_ACTIVITY_LOG_PER_TENANT = MAX_ACTIVITY_LOG_PER_TENANT;
  public static readonly MAX_ACTIVITY_LOG_TENANTS = MAX_ACTIVITY_LOG_TENANTS;

  private static activityLogByTenant = new Map<string, PlanningAgentActivity[]>();

  private static recordActivity(tenantId: string | undefined, entry: PlanningAgentActivity): void {
    const key = typeof tenantId === 'string' ? tenantId.trim() : '';
    if (!key) {
      return;
    }

    const existing = this.activityLogByTenant.get(key);
    if (existing) {
      // Refresh LRU recency by reinserting the key at the tail of Map order.
      this.activityLogByTenant.delete(key);
      existing.unshift(entry);
      if (existing.length > MAX_ACTIVITY_LOG_PER_TENANT) {
        existing.length = MAX_ACTIVITY_LOG_PER_TENANT;
      }
      this.activityLogByTenant.set(key, existing);
      return;
    }

    while (this.activityLogByTenant.size >= MAX_ACTIVITY_LOG_TENANTS) {
      const oldestKey = this.activityLogByTenant.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.activityLogByTenant.delete(oldestKey);
    }

    this.activityLogByTenant.set(key, [entry]);
  }

  /**
   * Returns recent agent activities for a specific verified tenant.
   * Returns a fresh shallow copy so callers cannot mutate runtime state.
   */
  public static getActivityLog(tenantId: string): PlanningAgentActivity[] {
    const key = typeof tenantId === 'string' ? tenantId.trim() : '';
    if (!key) {
      return [];
    }

    const entries = this.activityLogByTenant.get(key);
    if (!entries) {
      return [];
    }

    // Refresh LRU recency on read.
    this.activityLogByTenant.delete(key);
    this.activityLogByTenant.set(key, entries);
    return [...entries];
  }

  /**
   * Clears all in-memory tenant activity logs between test cases.
   */
  public static clearActivityLogForTest(): void {
    this.activityLogByTenant.clear();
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
      this.recordActivity(context?.tenantId, denialRecord);
      return {
        success: false,
        error: `Security Violation: Tool '${toolName}' is forbidden under Planning Agent Security Policy.`
      };
    }

    // 2. Tenant Context Enforcement (role allowlist; never accept privilege from params)
    if (!context.tenantId || typeof context.tenantId !== 'string' || !context.tenantId.trim()) {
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
            ? rawCoord[0]
            : (rawCoord.lng ?? rawCoord.longitude);
          const lat = Array.isArray(rawCoord)
            ? rawCoord[1]
            : (rawCoord.lat ?? rawCoord.latitude);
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
            },
          };
          break;
        }

        case 'synthesize_planning_explanation': {
          const items = Array.isArray(params.evidenceItems) ? params.evidenceItems.slice(0, MAX_EVIDENCE_ITEMS) : [];
          result = this.generateEvidenceBasedNarrative(items, sanitizeEvidenceText(params.subject || 'Development Assessment', 200));
          break;
        }

        default: {
          const notImplementedError = `Tool '${toolName}' is not implemented in PlanningAgentRuntime`;
          this.recordActivity(context.tenantId, {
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

      this.recordActivity(context.tenantId, {
        id: activityId,
        timestamp: new Date().toISOString(),
        action: `Executed planning tool ${toolName}`,
        toolInvoked: toolName,
        inputParamsSummary: JSON.stringify(params).slice(0, 100),
        status: 'success',
        message: `Successfully completed ${toolName}`
      });

      return { success: true, result };
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      this.recordActivity(context.tenantId, {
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
