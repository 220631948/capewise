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
import {
  STATIC_TOOL_INPUT_SCHEMAS,
  formatZodError,
  stepReferenceSchema,
  validateBbox,
  validateCoordinates,
} from '../tools/inputSchemas';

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

export { validateBbox, validateCoordinates };

export interface DagValidationResult {
  valid: boolean;
  error?: string;
  plan?: AgentPlan;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function scanObjectForCoordinates(obj: unknown): string | null {
  if (!obj || typeof obj !== 'object') return null;

  if (Array.isArray(obj)) {
    if (obj.length === 2 && typeof obj[0] === 'number' && typeof obj[1] === 'number') {
      const err = validateCoordinates(obj[0], obj[1]);
      if (err) return err;
    } else if (
      obj.length === 4 &&
      typeof obj[0] === 'number' &&
      typeof obj[1] === 'number' &&
      typeof obj[2] === 'number' &&
      typeof obj[3] === 'number'
    ) {
      const err = validateBbox([obj[0], obj[1], obj[2], obj[3]]);
      if (err) return err;
    }
    for (const item of obj) {
      const err = scanObjectForCoordinates(item);
      if (err) return err;
    }
  } else {
    const record = obj as Record<string, unknown>;
    if (
      ('lng' in record || 'lon' in record || 'longitude' in record) &&
      ('lat' in record || 'latitude' in record)
    ) {
      const rawLng = record.lng ?? record.lon ?? record.longitude;
      const rawLat = record.lat ?? record.latitude;
      if (typeof rawLng === 'number' && typeof rawLat === 'number') {
        const err = validateCoordinates(rawLng, rawLat);
        if (err) return err;
      }
    }
    for (const val of Object.values(record)) {
      const err = scanObjectForCoordinates(val);
      if (err) return err;
    }
  }
  return null;
}

function findNestedStepReferencePath(value: unknown, path: string): string | null {
  if (!value || typeof value !== 'object') return null;

  if (Array.isArray(value)) {
    for (let idx = 0; idx < value.length; idx++) {
      const nested = findNestedStepReferencePath(value[idx], `${path}[${idx}]`);
      if (nested) return nested;
    }
    return null;
  }

  const record = value as Record<string, unknown>;
  if ('$step' in record) {
    return path;
  }

  for (const [key, child] of Object.entries(record)) {
    const nested = findNestedStepReferencePath(child, `${path}.${key}`);
    if (nested) return nested;
  }
  return null;
}

function inspectTopLevelStepReferences(
  stepId: string,
  input: Record<string, unknown>
): { refs: string[]; error?: string } {
  const refs: string[] = [];

  for (const [key, value] of Object.entries(input)) {
    if (isPlainObject(value) && '$step' in value) {
      const parsedRef = stepReferenceSchema.safeParse(value);
      if (!parsedRef.success) {
        return {
          refs,
          error: `Step '${stepId}' has invalid top-level $step reference at '${key}': ${formatZodError(parsedRef.error)}`,
        };
      }
      refs.push(parsedRef.data.$step);
      continue;
    }

    const nestedPath = findNestedStepReferencePath(value, key);
    if (nestedPath) {
      return {
        refs,
        error: `Step '${stepId}' contains nested $step reference at '${nestedPath}'; $step references are only allowed as top-level input values`,
      };
    }
  }

  return { refs };
}

export function validateDagPlan(raw: unknown): DagValidationResult {
  if (!isPlainObject(raw)) {
    return { valid: false, error: 'Plan must be a non-null plain object' };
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

    if (!isPlainObject(step)) {
      return { valid: false, error: `Step at index ${i} is not a valid object` };
    }

    if (!step.stepId || typeof step.stepId !== 'string') {
      return { valid: false, error: `Step at index ${i} missing stepId` };
    }

    if (seenStepIds.has(step.stepId)) {
      return { valid: false, error: `Duplicate stepId '${step.stepId}' at index ${i}` };
    }
    seenStepIds.set(step.stepId, i);

    if (!step.toolName || !ALLOWED_TOOL_NAMES.has(step.toolName)) {
      return { valid: false, error: `Step '${step.stepId}' references unregistered tool: '${step.toolName}'` };
    }

    if (!isPlainObject(step.input)) {
      return { valid: false, error: `Step '${step.stepId}' input must be a plain object` };
    }

    const coordError = scanObjectForCoordinates(step.input);
    if (coordError) {
      return { valid: false, error: `Step '${step.stepId}' failed coordinate validation: ${coordError}` };
    }

    const refInspection = inspectTopLevelStepReferences(step.stepId, step.input);
    if (refInspection.error) {
      return { valid: false, error: refInspection.error };
    }

    for (const ref of refInspection.refs) {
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

    const staticSchema = STATIC_TOOL_INPUT_SCHEMAS[step.toolName];
    if (staticSchema) {
      const parsedInput = staticSchema.safeParse(step.input);
      if (!parsedInput.success) {
        return {
          valid: false,
          error: `Step '${step.stepId}' (${step.toolName}) failed input schema validation: ${formatZodError(parsedInput.error)}`,
        };
      }
    }
  }

  const lastStep = p.steps[p.steps.length - 1] as AgentPlanStep;
  if (lastStep.toolName !== 'evidence_compile') {
    return {
      valid: false,
      error: `Plan must end with terminal 'evidence_compile' step (got '${lastStep.toolName}')`,
    };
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
