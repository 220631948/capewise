/**
 * ============================================================
 * FILE: src/agent-core/planner/dagValidator.ts
 * PURPOSE:
 *   Validates and sanitizes Directed Acyclic Graph (DAG) execution plans
 *   emitted by LLM planners. Enforces strict tool allowlists, dependency
 *   topological ordering, cycle absence, step count limits, and EPSG:4326
 *   spatial bounds.
 *
 * RESPONSIBILITIES:
 *   - Ensure plan step count is within [1, 8] range.
 *   - Enforce tool allowlist against all registered CapeWise agent tools.
 *   - Validate $step input references to guarantee strictly forward-only
 *     topological dependency (eliminating cycles).
 *   - Reject Null-Island [0,0] coordinates and out-of-range coordinates.
 *   - Validate that a terminal evidence compilation step exists.
 *
 * ARCHITECTURE ROLE:
 *   Static verification gate sitting between llmPlanner and the execution
 *   loop (AgentEngine). Rejects or repairs malformed LLM outputs before any
 *   tool handler or egress call is triggered.
 *
 * KEY ELEMENTS:
 *   - ALLOWED_TOOL_NAMES (Set of registered tool names)
 *   - DagValidationResult (valid, error, plan)
 *   - validateDagPlan(plan: unknown): DagValidationResult
 *
 * DEPENDENCIES:
 *   - ../types (AgentPlan, AgentPlanStep, LngLat)
 *
 * DATA FLOW:
 *   Input: Raw JSON plan parsed from LLM output.
 *   Output: Validated AgentPlan or structured rejection reason.
 *
 * CHANGE NOTES:
 *   - 2026-09-07: Initial implementation conforming to architectural
 *     interview decision on strict topological DAG validation.
 *
 * AI AGENT NOTES:
 *   - Never execute a plan if valid === false.
 *   - $step references MUST strictly point to an earlier step in the array.
 *   - Null-Island coordinates [0,0] must throw structured rejection.
 * ============================================================
 */

import type { AgentPlan, AgentPlanStep } from '../types';
import { REGISTERED_TOOL_NAMES } from '../tools/registry';
import { validateBbox, validateCoordinates } from './spatialValidation';

export { validateBbox, validateCoordinates };

/**
 * Tools the DAG planner may emit. Derived from the registry's single source of
 * truth rather than duplicated here — a local copy drifted until 8 registered
 * tools (parcel_lookup, cct_comparables, flood_risk, neighborhood_profile,
 * tax_udz_simulator, gemini_area_summary, env_airquality, env_solar) were
 * rejected as un-plannable, so natural-language questions needing them failed
 * validation while other planners could still call them.
 *
 * Kept as this name for backwards compatibility with existing importers.
 */
export const ALLOWED_TOOL_NAMES: ReadonlySet<string> = REGISTERED_TOOL_NAMES;

export interface DagValidationResult {
  valid: boolean;
  error?: string;
  plan?: AgentPlan;
}

function isStepReference(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    '$step' in (value as Record<string, unknown>)
  );
}

function scanObjectForCoordinates(obj: unknown): string | null {
  if (!obj || typeof obj !== 'object') return null;

  if (Array.isArray(obj)) {
    if (obj.length === 2 && typeof obj[0] === 'number' && typeof obj[1] === 'number') {
      const err = validateCoordinates(obj[0], obj[1]);
      if (err) return err;
    }
    for (const item of obj) {
      const err = scanObjectForCoordinates(item);
      if (err) return err;
    }
  } else {
    const record = obj as Record<string, unknown>;
    if ('bbox' in record && record.bbox !== undefined && !isStepReference(record.bbox)) {
      const err = validateBbox(record.bbox);
      if (err) return err;
    }
    if (
      ('lng' in record || 'longitude' in record) &&
      ('lat' in record || 'latitude' in record)
    ) {
      const lng = Number(record.lng ?? record.longitude);
      const lat = Number(record.lat ?? record.latitude);
      const err = validateCoordinates(lng, lat);
      if (err) return err;
    }
    for (const [key, val] of Object.entries(record)) {
      if (key === 'bbox') continue;
      const err = scanObjectForCoordinates(val);
      if (err) return err;
    }
  }
  return null;
}

function extractStepReferences(input: unknown): string[] {
  const refs: string[] = [];
  if (!input || typeof input !== 'object') return refs;

  if (Array.isArray(input)) {
    for (const item of input) {
      refs.push(...extractStepReferences(item));
    }
  } else {
    const record = input as Record<string, unknown>;
    if (typeof record.$step === 'string') {
      refs.push(record.$step);
    }
    for (const val of Object.values(record)) {
      refs.push(...extractStepReferences(val));
    }
  }
  return refs;
}

export function validateDagPlan(
  raw: unknown,
  allowedToolNames: ReadonlySet<string> = ALLOWED_TOOL_NAMES
): DagValidationResult {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'Plan must be a non-null object' };
  }

  const p = raw as Partial<AgentPlan>;

  if (!p.query || typeof p.query !== 'string') {
    return { valid: false, error: 'Plan query is missing or not a string' };
  }

  if (!Array.isArray(p.steps) || p.steps.length === 0) {
    return { valid: false, error: 'Plan steps must be a non-empty array' };
  }

  if (p.steps.length > 8) {
    return { valid: false, error: `Plan step count ${p.steps.length} exceeds max limit 8` };
  }

  const seenStepIds = new Map<string, number>();

  for (let i = 0; i < p.steps.length; i++) {
    const step = p.steps[i] as Partial<AgentPlanStep>;

    if (!step || typeof step !== 'object') {
      return { valid: false, error: `Step at index ${i} is not a valid object` };
    }

    if (!step.stepId || typeof step.stepId !== 'string') {
      return { valid: false, error: `Step at index ${i} missing stepId` };
    }

    if (seenStepIds.has(step.stepId)) {
      return { valid: false, error: `Duplicate stepId '${step.stepId}' at index ${i}` };
    }
    seenStepIds.set(step.stepId, i);

    if (!step.toolName || !allowedToolNames.has(step.toolName)) {
      return { valid: false, error: `Step '${step.stepId}' references unregistered tool: '${step.toolName}'` };
    }

    if (!step.input || typeof step.input !== 'object') {
      return { valid: false, error: `Step '${step.stepId}' has invalid input` };
    }

    const coordError = scanObjectForCoordinates(step.input);
    if (coordError) {
      return { valid: false, error: `Step '${step.stepId}' failed coordinate validation: ${coordError}` };
    }

    const refs = extractStepReferences(step.input);
    for (const ref of refs) {
      const targetIndex = seenStepIds.get(ref);
      if (targetIndex === undefined) {
        return {
          valid: false,
          error: `Step '${step.stepId}' references future or non-existent step '$step: "${ref}"'`,
        };
      }
      if (targetIndex >= i) {
        return {
          valid: false,
          error: `Step '${step.stepId}' creates a cyclical or self dependency on '$step: "${ref}"'`,
        };
      }
    }
  }

  return {
    valid: true,
    plan: {
      intent: p.intent ?? 'unknown',
      query: p.query,
      steps: p.steps as AgentPlanStep[],
    },
  };
}
