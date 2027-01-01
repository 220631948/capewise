/**
 * ============================================================
 * FILE: src/agent-core/planner/hybridPlanner.ts
 * PURPOSE:
 *   Dual-Mode Hybrid Planner implementation (Decision D17). Combines a
 *   sub-5ms deterministic slot/regex fast-path for common spatial queries
 *   with an asynchronous gemini-3-flash-preview JSON DAG fallback for
 *   complex, multi-criteria analytical workflows.
 *
 * RESPONSIBILITIES:
 *   - Fast-path routing: execute deterministic plan for high-frequency
 *     known intents (buffer, zoning, valuation).
 *   - Fallback routing: invoke LLM planner for unknown/composite queries.
 *   - Topological verification: pass all LLM-generated DAG plans through
 *     dagValidator before acceptance.
 *   - Safe degradation: if LLM fails, return standard deterministic fallback.
 *
 * ARCHITECTURE ROLE:
 *   The primary planning coordinator consumed by AgentEngine. Replaces
 *   isolated deterministic planning with the dual-mode hybrid architecture.
 *
 * KEY ELEMENTS:
 *   - plan(request): synchronous fast-path planner.
 *   - planHybrid(request, apiKey?): async dual-mode planner.
 *
 * DEPENDENCIES:
 *   - ./deterministicPlanner (plan, classifyIntent)
 *   - ./llmPlanner (planWithLlm)
 *   - ../types (AgentPlan, RunRequest)
 *
 * DATA FLOW:
 *   Input: RunRequest { query, center?, radiusMeters?, erfNo? }
 *   Output: AgentPlan { intent, query, steps }
 *
 * CHANGE NOTES:
 *   - 2026-09-07: Dual-Mode Hybrid Planner implementation per Decision D17
 *     and approved architectural interview specification.
 *   - 2026-12-25: Forward optional AbortSignal to planWithLlm and check before planning.
 *   - 2026-12-31: Surface typed PlannerFallbackInfo on the returned fallback
 *     AgentPlan when planWithLlm declines or fails.
 *
 * AI AGENT NOTES:
 *   - Fast-path executes synchronously in <5ms with 0 inference cost.
 *   - Never return unvalidated LLM output to the execution loop.
 * ============================================================
 */

import { classifyIntent, plan as planDeterministic } from './deterministicPlanner';
import { planWithLlm, type PlanWithLlmOptions } from './llmPlanner';
import type { AgentPlan, PlannerFallbackInfo, RunRequest } from '../types';

export function planSync(request: RunRequest): AgentPlan {
  return planDeterministic(request);
}

export interface PlanHybridOptions {
  llmOptions?: PlanWithLlmOptions;
}

export async function planHybrid(
  request: RunRequest,
  apiKey?: string,
  signal?: AbortSignal,
  options?: PlanHybridOptions
): Promise<AgentPlan> {
  if (signal?.aborted) {
    const abortErr = new Error('Agent planning aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  const intent = classifyIntent(request.query);

  if (intent !== 'unknown') {
    return planDeterministic(request);
  }

  let fallbackInfo: PlannerFallbackInfo | undefined;
  const llmPlan = await planWithLlm(request, apiKey, signal, {
    ...options?.llmOptions,
    onFallback: (info) => {
      fallbackInfo = info;
      options?.llmOptions?.onFallback?.(info);
    },
  });
  if (llmPlan && llmPlan.steps.length > 0) {
    return llmPlan;
  }

  const fallbackPlan = planDeterministic(request);
  return {
    ...fallbackPlan,
    plannerFallback: fallbackInfo ?? {
      code: 'EMPTY_RESPONSE',
      reason: 'LLM planner returned no executable steps',
    },
  };
}
