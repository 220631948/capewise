/**
 * ============================================================
 * FILE: src/agent-core/governor/governancePolicy.ts
 * PURPOSE:
 *   Centralized governance policy catalog for all 19 registered CapeWise
 *   agent tools and all 6 outbound MCP tools. Defines integer ZAR cent cost
 *   weights, per-step timeouts, per-run deadlines, LLM planner output token
 *   bounds, dossier fan-out limits, token-to-cent metering, and an in-memory
 *   local GovernanceAdapter fallback for unbound CLI / stdio MCP sessions.
 *
 * RESPONSIBILITIES:
 *   - Maintain single-source-of-truth costEstimateCent and timeoutMs for all
 *     19 registered agent tools.
 *   - Maintain single-source-of-truth costEstimateCent, timeoutMs, and
 *     maxFanOut for all 6 MCP tools.
 *   - Provide deterministic integer-cent LLM usage metering via sanitizeCent.
 *   - Provide createLocalGovernanceAdapter() for unbound CLI / stdio workflows
 *     without requiring Firestore or Express.
 *
 * ARCHITECTURE ROLE:
 *   Pure TypeScript module inside src/agent-core/governor/. Consumed by
 *   agent-core tools, llmPlanner, loop.ts, server HTTP routes, and the MCP
 *   server. Intentionally free of Firebase and Express imports.
 *
 * KEY ELEMENTS:
 *   - GOVERNANCE_DEFAULTS
 *   - AGENT_TOOL_POLICIES (19 tools)
 *   - MCP_TOOL_POLICIES (6 tools)
 *   - getAgentToolPolicy, getMcpToolPolicy
 *   - meterLlmUsageCent
 *   - createLocalGovernanceAdapter
 *
 * DEPENDENCIES:
 *   - ./BudgetGovernor (sanitizeCent, formatZarCents)
 *   - ../types (GovernanceAdapter, GovernanceCheckRequest, GovernanceCheckResult,
 *     GovernanceUsageRecord, GovernanceRecordResult, LlmUsageMetadata)
 *
 * DATA FLOW:
 *   Input: Tool names, LLM usageMetadata, local governance quota requests.
 *   Output: Deterministic policy records, integer ZAR cent charges, and
 *     in-memory fail-closed quota decisions.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created unified governance policy catalog and local
 *     in-memory GovernanceAdapter fallback.
 *
 * AI AGENT NOTES:
 *   - All currency values MUST stay integer ZAR cents sanitized via sanitizeCent.
 *   - Keep this module free of Firebase and Express imports.
 * ============================================================
 */

import { formatZarCents, sanitizeCent } from './BudgetGovernor';
import type {
  GovernanceAdapter,
  GovernanceCheckRequest,
  GovernanceCheckResult,
  GovernanceRecordResult,
  GovernanceUsageRecord,
  LlmUsageMetadata,
} from '../types';

export interface AgentToolGovernancePolicy {
  toolName: string;
  costEstimateCent: number;
  timeoutMs: number;
  external: boolean;
  llmBacked?: boolean;
}

export type McpToolName =
  | 'search_parcels'
  | 'get_property_dossier'
  | 'compute_zoning_envelope'
  | 'calculate_municipal_rates'
  | 'query_overpass_transit'
  | 'get_satellite_ndvi';

export interface McpToolGovernancePolicy {
  toolName: McpToolName;
  costEstimateCent: number;
  timeoutMs: number;
  maxFanOut: number;
}

export const GOVERNANCE_DEFAULTS = {
  defaultRunBudgetCent: 200,
  defaultLocalDailyBudgetCent: 1000,
  defaultLocalDailyTokenLimit: 100_000,
  agentRunDeadlineMs: 45_000,
  agentStreamDeadlineMs: 90_000,
  defaultStepTimeoutMs: 12_000,
  mcpDefaultTimeoutMs: 15_000,
  mcpDossierTimeoutMs: 25_000,
  mcpDossierProviderTimeoutMs: 8_000,
  mcpDossierMaxFanOut: 5,
  llmPlannerCostEstimateCent: 15,
  llmPlannerMaxOutputTokens: 2048,
  llmPlannerTimeoutMs: 15_000,
  llmPlannerCentsPer1kTokens: 2,
} as const;

export const AGENT_TOOL_POLICIES: Readonly<Record<string, AgentToolGovernancePolicy>> = Object.freeze({
  // Pure local Tier-0 computational tools (no external egress, no LLM)
  spatial_buffer: {
    toolName: 'spatial_buffer',
    costEstimateCent: 0,
    timeoutMs: 3_000,
    external: false,
  },
  spatial_intersection: {
    toolName: 'spatial_intersection',
    costEstimateCent: 0,
    timeoutMs: 5_000,
    external: false,
  },
  evidence_compile: {
    toolName: 'evidence_compile',
    costEstimateCent: 0,
    timeoutMs: 3_000,
    external: false,
  },
  tax_udz_simulator: {
    toolName: 'tax_udz_simulator',
    costEstimateCent: 0,
    timeoutMs: 3_000,
    external: false,
  },
  flood_risk: {
    toolName: 'flood_risk',
    costEstimateCent: 0,
    timeoutMs: 3_000,
    external: false,
  },

  // External / egress-backed and LLM-backed agent tools (all non-zero cost + active timeout)
  cct_parcels: {
    toolName: 'cct_parcels',
    costEstimateCent: 5,
    timeoutMs: 12_000,
    external: true,
  },
  cct_zoning: {
    toolName: 'cct_zoning',
    costEstimateCent: 5,
    timeoutMs: 12_000,
    external: true,
  },
  cct_valuations: {
    toolName: 'cct_valuations',
    costEstimateCent: 5,
    timeoutMs: 12_000,
    external: true,
  },
  parcel_lookup: {
    toolName: 'parcel_lookup',
    costEstimateCent: 5,
    timeoutMs: 10_000,
    external: true,
  },
  osm_query: {
    toolName: 'osm_query',
    costEstimateCent: 8,
    timeoutMs: 15_000,
    external: true,
  },
  osm_geocoder: {
    toolName: 'osm_geocoder',
    costEstimateCent: 5,
    timeoutMs: 10_000,
    external: true,
  },
  stac_sentinel_ndvi: {
    toolName: 'stac_sentinel_ndvi',
    costEstimateCent: 12,
    timeoutMs: 15_000,
    external: true,
  },
  env_solar: {
    toolName: 'env_solar',
    costEstimateCent: 15,
    timeoutMs: 12_000,
    external: true,
  },
  env_airquality: {
    toolName: 'env_airquality',
    costEstimateCent: 8,
    timeoutMs: 12_000,
    external: true,
  },
  gemini_area_summary: {
    toolName: 'gemini_area_summary',
    costEstimateCent: 25,
    timeoutMs: 20_000,
    external: true,
    llmBacked: true,
  },
  neighborhood_profile: {
    toolName: 'neighborhood_profile',
    costEstimateCent: 15,
    timeoutMs: 12_000,
    external: true,
  },
  cct_comparables: {
    toolName: 'cct_comparables',
    costEstimateCent: 8,
    timeoutMs: 12_000,
    external: true,
  },
  development_precedent: {
    toolName: 'development_precedent',
    costEstimateCent: 8,
    timeoutMs: 12_000,
    external: true,
  },
  heritage_lookup: {
    toolName: 'heritage_lookup',
    costEstimateCent: 8,
    timeoutMs: 12_000,
    external: true,
  },
});

export const MCP_TOOL_POLICIES: Readonly<Record<McpToolName, McpToolGovernancePolicy>> = Object.freeze({
  search_parcels: {
    toolName: 'search_parcels',
    costEstimateCent: 5,
    timeoutMs: 10_000,
    maxFanOut: 1,
  },
  get_property_dossier: {
    toolName: 'get_property_dossier',
    costEstimateCent: 35,
    timeoutMs: GOVERNANCE_DEFAULTS.mcpDossierTimeoutMs,
    maxFanOut: GOVERNANCE_DEFAULTS.mcpDossierMaxFanOut,
  },
  compute_zoning_envelope: {
    toolName: 'compute_zoning_envelope',
    costEstimateCent: 2,
    timeoutMs: 5_000,
    maxFanOut: 1,
  },
  calculate_municipal_rates: {
    toolName: 'calculate_municipal_rates',
    costEstimateCent: 2,
    timeoutMs: 5_000,
    maxFanOut: 1,
  },
  query_overpass_transit: {
    toolName: 'query_overpass_transit',
    costEstimateCent: 10,
    timeoutMs: 8_000,
    maxFanOut: 1,
  },
  get_satellite_ndvi: {
    toolName: 'get_satellite_ndvi',
    costEstimateCent: 15,
    timeoutMs: 15_000,
    maxFanOut: 1,
  },
});

export function getAgentToolPolicy(toolName: string): AgentToolGovernancePolicy {
  return (
    AGENT_TOOL_POLICIES[toolName] ?? {
      toolName,
      costEstimateCent: 5,
      timeoutMs: GOVERNANCE_DEFAULTS.defaultStepTimeoutMs,
      external: true,
    }
  );
}

export function getMcpToolPolicy(toolName: McpToolName): McpToolGovernancePolicy {
  return MCP_TOOL_POLICIES[toolName];
}

/**
 * Converts Gemini usageMetadata token counts into integer ZAR cents.
 * Always returns a non-negative integer via sanitizeCent. When usageMetadata
 * reports positive token usage, charges at least 1 cent.
 */
export function meterLlmUsageCent(
  usage?: LlmUsageMetadata | null,
  fallbackCent: number = GOVERNANCE_DEFAULTS.llmPlannerCostEstimateCent
): { costCent: number; promptTokens: number; completionTokens: number; totalTokens: number } {
  const promptTokens = sanitizeCent(usage?.promptTokenCount ?? 0);
  const completionTokens = sanitizeCent(usage?.candidatesTokenCount ?? 0);
  const rawTotal = sanitizeCent(usage?.totalTokenCount ?? 0);
  const totalTokens = rawTotal > 0 ? rawTotal : promptTokens + completionTokens;

  if (totalTokens <= 0) {
    return {
      costCent: sanitizeCent(fallbackCent),
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    };
  }

  const computed = Math.ceil(
    (totalTokens / 1000) * GOVERNANCE_DEFAULTS.llmPlannerCentsPer1kTokens
  );
  return {
    costCent: Math.max(1, sanitizeCent(computed)),
    promptTokens,
    completionTokens,
    totalTokens,
  };
}

export interface LocalGovernanceOptions {
  dailySpendLimitCent?: number;
  dailyTokenLimit?: number;
  maxFanOut?: number;
}

/**
 * In-memory fail-closed GovernanceAdapter for unbound CLI / stdio MCP sessions
 * where no tenant Firestore binding is available.
 */
export function createLocalGovernanceAdapter(
  options: LocalGovernanceOptions = {}
): GovernanceAdapter {
  const limitCent = sanitizeCent(
    options.dailySpendLimitCent ?? GOVERNANCE_DEFAULTS.defaultLocalDailyBudgetCent
  );
  const limitTokens = sanitizeCent(
    options.dailyTokenLimit ?? GOVERNANCE_DEFAULTS.defaultLocalDailyTokenLimit
  );
  const maxFanOut = sanitizeCent(
    options.maxFanOut ?? GOVERNANCE_DEFAULTS.mcpDossierMaxFanOut
  );

  const ledger = new Map<string, { spentCent: number; tokens: number }>();

  const getEntry = (tenantId: string) => {
    const key = tenantId || 'local-unbound';
    let entry = ledger.get(key);
    if (!entry) {
      entry = { spentCent: 0, tokens: 0 };
      ledger.set(key, entry);
    }
    return entry;
  };

  return {
    async checkQuota(request: GovernanceCheckRequest): Promise<GovernanceCheckResult> {
      const entry = getEntry(request.tenantId);
      const cost = sanitizeCent(request.estimatedCostCent);
      const tokens = sanitizeCent(request.estimatedTokens ?? 0);
      const fanOut = sanitizeCent(request.fanOutCount ?? 0);
      const remainingCent = Math.max(0, limitCent - entry.spentCent);

      if (maxFanOut > 0 && fanOut > maxFanOut) {
        return {
          allowed: false,
          status: 'exceeded',
          remainingCent,
          limitCent,
          usedCent: entry.spentCent,
          code: 'FAN_OUT_LIMIT_EXCEEDED',
          reason: `Requested fan-out (${fanOut}) exceeds local cap (${maxFanOut}).`,
        };
      }

      if (entry.spentCent + cost > limitCent) {
        return {
          allowed: false,
          status: 'exceeded',
          remainingCent,
          limitCent,
          usedCent: entry.spentCent,
          code: 'LOCAL_QUOTA_EXCEEDED',
          reason: `Local session spend ceiling exceeded: requires ${formatZarCents(cost)}, remaining ${formatZarCents(remainingCent)} of ${formatZarCents(limitCent)}.`,
        };
      }

      if (tokens > 0 && entry.tokens + tokens > limitTokens) {
        return {
          allowed: false,
          status: 'exceeded',
          remainingCent,
          limitCent,
          usedCent: entry.spentCent,
          code: 'LOCAL_TOKEN_QUOTA_EXCEEDED',
          reason: `Local session token ceiling exceeded (${entry.tokens}/${limitTokens}).`,
        };
      }

      return {
        allowed: true,
        status: 'ok',
        remainingCent,
        limitCent,
        usedCent: entry.spentCent,
      };
    },

    async recordUsage(record: GovernanceUsageRecord): Promise<GovernanceRecordResult> {
      const entry = getEntry(record.tenantId);
      const cost = sanitizeCent(record.actualCostCent);
      const tokens = sanitizeCent(
        record.totalTokens ??
          (record.promptTokens ?? 0) + (record.completionTokens ?? 0)
      );
      entry.spentCent += cost;
      entry.tokens += tokens;
      return {
        recorded: true,
        remainingCent: Math.max(0, limitCent - entry.spentCent),
      };
    },

    async getRemainingBudgetCent(tenantId: string): Promise<number | null> {
      const entry = getEntry(tenantId);
      return Math.max(0, limitCent - entry.spentCent);
    },
  };
}
