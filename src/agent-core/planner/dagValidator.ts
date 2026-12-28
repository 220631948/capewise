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
 *   - 2026-12-28: Unified $step reference walking and inputSchema validation
 *     via ../stepContract, added 4-element bbox spatial validation, rejected
 *     non-plain-object step inputs, and enforced terminal evidence_compile.
 *
 * AI AGENT NOTES:
 *   - Never execute a plan if valid === false.
 *   - $step references MUST strictly point to an earlier step in the array.
 *   - Null-Island coordinates [0,0] must throw structured rejection.
 * ============================================================
 */

import type { AgentPlan, AgentPlanStep } from '../types';
import { REGISTERED_TOOL_NAMES, getToolInputSchema } from '../tools/registry';
import {
  extractStepReferences,
  isPlainObject,
  validateInputAgainstSchema,
} from '../stepContract';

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

export function validateCoordinates(lng: number, lat: number): string | null {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    return 'Coordinates must be finite numbers';
  }
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    return `Coordinates [${lng}, ${lat}] exceed EPSG:4326 range [-180..180, -90..90]`;
  }
  if (Math.abs(lng) < 1e-7 && Math.abs(lat) < 1e-7) {
    return 'Null-Island coordinates [0,0] are rejected by spatial guardrail';
  }
  return null;
}

export function validateBbox(
  bbox: readonly [number, number, number, number]
): string | null {
  const [minLng, minLat, maxLng, maxLat] = bbox;
  if (
    !Number.isFinite(minLng) ||
    !Number.isFinite(minLat) ||
    !Number.isFinite(maxLng) ||
    !Number.isFinite(maxLat)
  ) {
    return 'Bounding box coordinates must be finite numbers';
  }
  if (
    minLng < -180 ||
    minLng > 180 ||
    maxLng < -180 ||
    maxLng > 180 ||
    minLat < -90 ||
    minLat > 90 ||
    maxLat < -90 ||
    maxLat > 90
  ) {
    return `Bounding box [${minLng}, ${minLat}, ${maxLng}, ${maxLat}] exceeds EPSG:4326 range [-180..180, -90..90]`;
  }
  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;
  if (
    (Math.abs(minLng) < 1e-7 &&
      Math.abs(minLat) < 1e-7 &&
      Math.abs(maxLng) < 1e-7 &&
      Math.abs(maxLat) < 1e-7) ||
    (Math.abs(centerLng) < 0.01 && Math.abs(centerLat) < 0.01)
  ) {
    return `Null-Island bounding box [${minLng}, ${minLat}, ${maxLng}, ${maxLat}] is rejected by spatial guardrail`;
  }
  if (minLng >= maxLng || minLat >= maxLat) {
    return `Bounding box [${minLng}, ${minLat}, ${maxLng}, ${maxLat}] has inverted or degenerate min/max bounds`;
  }
  return null;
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
      ('lng' in record || 'longitude' in record) &&
      ('lat' in record || 'latitude' in record)
    ) {
      const lng = Number(record.lng ?? record.longitude);
      const lat = Number(record.lat ?? record.latitude);
      const err = validateCoordinates(lng, lat);
      if (err) return err;
    }
    for (const val of Object.values(record)) {
      const err = scanObjectForCoordinates(val);
      if (err) return err;
    }
  }
  return null;
}

export function validateDagPlan(raw: unknown): DagValidationResult {
  if (!isPlainObject(raw)) {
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

    let refs;
    try {
      refs = extractStepReferences(step.input);
    } catch (refErr) {
      const message = refErr instanceof Error ? refErr.message : String(refErr);
      return { valid: false, error: `Step '${step.stepId}' has invalid $step reference: ${message}` };
    }
    for (const ref of refs) {
      const targetIndex = seenStepIds.get(ref.$step);
      if (targetIndex === undefined) {
        return {
          valid: false,
          error: `Step '${step.stepId}' references future or non-existent step '$step: "${ref.$step}"'`,
        };
      }
      if (targetIndex >= i) {
        return {
          valid: false,
          error: `Step '${step.stepId}' creates a cyclical or self dependency on '$step: "${ref.$step}"'`,
        };
      }
    }

    const inputSchema = getToolInputSchema(step.toolName);
    if (inputSchema) {
      const schemaError = validateInputAgainstSchema(step.input, inputSchema, {
        allowStepRefs: true,
      });
      if (schemaError) {
        return {
          valid: false,
          error: `Step '${step.stepId}' (${step.toolName}) failed input schema validation: ${schemaError}`,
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
