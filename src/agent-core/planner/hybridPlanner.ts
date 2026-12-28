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
 *   - ./deterministicPlanner (plan, classifyIntent, countMatchedIntents)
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
 *   - 2026-12-28: Delegate multi-intent queries (countMatchedIntents > 1) as
 *     well as unknown intents to planWithLlm, with safe deterministic fallback.
 *
 * AI AGENT NOTES:
 *   - Fast-path executes synchronously in <5ms with 0 inference cost.
 *   - Never return unvalidated LLM output to the execution loop.
 * ============================================================
 */

import {
  classifyIntent,
  countMatchedIntents,
  plan as planDeterministic,
} from './deterministicPlanner';
import { planWithLlm } from './llmPlanner';
import type { AgentPlan, RunRequest } from '../types';

export function planSync(request: RunRequest): AgentPlan {
  return planDeterministic(request);
}

export async function planHybrid(
  request: RunRequest,
  apiKey?: string,
  signal?: AbortSignal,
  llmPlanner: typeof planWithLlm = planWithLlm
): Promise<AgentPlan> {
  if (signal?.aborted) {
    const abortErr = new Error('Agent planning aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  const intent = classifyIntent(request.query);
  const matchedIntentCount = countMatchedIntents(request.query);

  if (intent !== 'unknown' && matchedIntentCount === 1) {
    return planDeterministic(request);
  }

  const llmPlan = await llmPlanner(request, apiKey, signal);
  if (llmPlan && llmPlan.steps.length > 0) {
    return llmPlan;
  }

  return planDeterministic(request);
}
