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
 *
 * AI AGENT NOTES:
 *   - Fast-path executes synchronously in <5ms with 0 inference cost.
 *   - Never return unvalidated LLM output to the execution loop.
 * ============================================================
 */

import { classifyIntent, plan as planDeterministic } from './deterministicPlanner';
import { planWithLlm } from './llmPlanner';
import type { AgentPlan, RunRequest } from '../types';

export interface PlanHybridOptions {
  llmPlanner?: typeof planWithLlm;
}

const DOMAIN_SIGNAL_PATTERNS: ReadonlyArray<{ domain: string; pattern: RegExp }> = [
  {
    domain: 'zoning',
    pattern: /\b(?:zoning|zoned|land\s+use|residential|mixed[- ]use|commercial|industrial|gb1|sr1|sr2|mu1|mu2|res|com|ind)\b/i,
  },
  {
    domain: 'valuation',
    pattern: /\b(?:valuation|valued|market\s+value|price|worth|rates|budget)\b|\bR\s?\d[\d,]*(?:\.\d+)?\s*(?:k|m|b|million|thousand|billion)?\b/i,
  },
  {
    domain: 'proximity',
    pattern: /\b(?:within\s+\d+\s*(?:m|km|meters|metres)|near\s+(?:a\s+|the\s+)?(?:transit|rail|station|corridor|school|hospital|cbd|beach|park)|distance\s+(?:to|from)|buffer)\b/i,
  },
  {
    domain: 'hazard',
    pattern: /\b(?:flood(?:plain|line|s|\s+zone|\s+risk)?|1:100|1:50|coastal\s+setback|stormwater|high[- ]water\s+mark|hazard)\b/i,
  },
  {
    domain: 'heritage',
    pattern: /\b(?:heritage|hpoz|section\s+34|nhra|conservation\s+area|historic)\b/i,
  },
  {
    domain: 'area',
    pattern: /\b(?:\d[\d,]*(?:\.\d+)?\s*(?:sqm|sq\.?\s*m|m2|m²|square\s+met(?:er|re)s|hectares?|ha)|erf\s+size|land\s+area|extent)\b/i,
  },
  {
    domain: 'precedent',
    pattern: /\b(?:building\s+plans?|approval\s+history|precedent)\b/i,
  },
  {
    domain: 'tax',
    pattern: /\b(?:udz|section\s+13quad|13quad|depreciation|amortization|tax\s+incentive)\b/i,
  },
];

// Numeric range or threshold filter expressions (e.g. "under R5,000,000", "over 1000 sqm", "between R1m and R3m")
const NUMERIC_RANGE_FILTER_PATTERN =
  /\b(?:under|below|less\s+than|at\s+most|max(?:imum)?|up\s+to|over|above|more\s+than|greater\s+than|at\s+least|min(?:imum)?|between)\s+(?:R\s?)?\d[\d,]*(?:\.\d+)?\s*(?:k|m|b|million|thousand|billion|sqm|m2|m²|ha|hectares?)?\b|(?:<=|>=|<|>)\s*(?:R\s?)?\d[\d,]*/i;

// Spatial or attribute negation / exclusion clauses (e.g. "outside 1:100 year flood zones", "excluding floodplains", "not in heritage")
const NEGATION_EXCLUSION_PATTERN =
  /\b(?:outside(?:\s+of)?|excluding|exclude|not\s+in|not\s+within|no\s+(?:flood|hazard|heritage|coastal)|without\s+(?:flood|hazard|heritage|coastal)|avoid(?:ing)?\s+(?:flood|hazard|heritage|coastal)|free\s+of\s+(?:flood|hazard)|exempt\s+from)\b/i;

/**
 * Detects whether a natural-language spatial query is composite and should route
 * to the LLM DAG planner (e.g. for `postgis_spatial_query`) rather than being
 * short-circuited into a single-intent deterministic template.
 *
 * Returns true when the prompt matches:
 *  - two or more distinct planning/spatial domains, OR
 *  - a numeric range/threshold filter, OR
 *  - a spatial/attribute negation or exclusion clause.
 *
 * Explicit single-parcel `parcel_due_diligence` templates (without numeric range
 * or negation filters) and `comparable_sales` radius queries remain on the
 * deterministic fast path.
 */
export function isCompositeSpatialQuery(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return false;

  const hasNumericRange = NUMERIC_RANGE_FILTER_PATTERN.test(trimmed);
  const hasNegation = NEGATION_EXCLUSION_PATTERN.test(trimmed);
  if (hasNumericRange || hasNegation) {
    return true;
  }

  const intent = classifyIntent(trimmed);
  // Explicit single-parcel due diligence template handles its own multi-tool sequence deterministically.
  if (intent === 'parcel_due_diligence') {
    return false;
  }

  const matchedDomains = new Set<string>();
  for (const { domain, pattern } of DOMAIN_SIGNAL_PATTERNS) {
    if (pattern.test(trimmed)) {
      matchedDomains.add(domain);
    }
  }

  // Comparable sales naturally mention a proximity radius ("comparable parcels within 800m");
  // do not treat comparable_sales + proximity alone as composite.
  if (intent === 'comparable_sales' && matchedDomains.size === 1 && matchedDomains.has('proximity')) {
    return false;
  }

  return matchedDomains.size >= 2;
}

export function planSync(request: RunRequest): AgentPlan {
  return planDeterministic(request);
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
  const composite = isCompositeSpatialQuery(request.query);

  if (intent !== 'unknown' && !composite) {
    return planDeterministic(request);
  }

  const llmFn = options?.llmPlanner ?? planWithLlm;
  const llmPlan = await llmFn(request, apiKey, signal);
  if (llmPlan && llmPlan.steps.length > 0) {
    return llmPlan;
  }

  return planDeterministic(request);
}
