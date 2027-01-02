/**
 * ============================================================
 * FILE: src/agent-core/planner/stepContract.ts
 * PURPOSE:
 *   Shared recursive step-input contract used by both static DAG validation
 *   (dagValidator.ts) and runtime execution (AgentEngine in loop.ts).
 *   Unifies plain-object checks, $step reference validation/resolution,
 *   recursive JSON Schema validation, and EPSG:4326 spatial guardrails.
 *
 * RESPONSIBILITIES:
 *   - Enforce bounded recursion depth (MAX_STEP_CONTRACT_DEPTH = 16) across
 *     $step extraction, $step resolution, and recursive schema validation.
 *   - Validate { $step, field?, optional? } placeholder shape and reject
 *     malformed $step objects in static mode or any unresolved $step object
 *     in runtime mode.
 *   - Recursively resolve nested $step references across objects and arrays,
 *     failing fast when payload.data is not a plain object, ref.field is
 *     absent, or payload.data[ref.field] is undefined.
 *   - Validate plain-object inputs recursively against tool inputSchema
 *     (required, type, minimum, maximum, maxLength, enum, minItems, maxItems,
 *     nested properties, array items) plus spatial bbox and coordinate checks.
 *
 * ARCHITECTURE ROLE:
 *   Leaf contract module under src/agent-core/planner/ intentionally free of
 *   registry, tool, or framework imports so dagValidator.ts and loop.ts share
 *   one validation and resolution implementation with zero circular ESM risk.
 *
 * KEY ELEMENTS:
 *   - MAX_STEP_CONTRACT_DEPTH
 *   - isPlainObject, isStepReferenceCandidate, validateStepReferenceObject
 *   - extractAndValidateStepReferences
 *   - resolveStepReference, resolveStepInput
 *   - validateStepInput
 *
 * DEPENDENCIES:
 *   - ./spatialValidation (canonical coordinate keys, bbox/coordinate/GeoJSON
 *     geometry guards, and deterministic vertex budgets)
 *   - ../types (type-only AgentStepResult)
 *
 * DATA FLOW:
 *   Input: Raw step.input (static) or resolved step input (runtime), tool
 *          inputSchema, and prior AgentStepResult[] for $step resolution.
 *   Output: Validation error string (or null when valid), extracted StepReference[],
 *           or recursively resolved step input object.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created shared recursive step contract to unify dagValidator
 *     and AgentEngine loop validation and $step resolution.
 *   - 2027-01-01: Unified lon/lng/longitude + lat/latitude spatial guards,
 *     GeoJSON feature/geometry ring validation, and vertex/work budgets via
 *     spatialValidation.ts.
 *
 * AI AGENT NOTES:
 *   - Keep this module pure TypeScript with zero registry/tool/framework imports.
 *   - Never relax MAX_STEP_CONTRACT_DEPTH or allow unresolved $step objects
 *     when allowStepRefs is false.
 * ============================================================
 */

import type { AgentStepResult } from '../types';
import {
  CANONICAL_LAT_KEYS,
  CANONICAL_LON_KEYS,
  MAX_GEOMETRY_VERTICES,
  MAX_INTERSECTION_VERTEX_WORK,
  MAX_TOTAL_SPATIAL_VERTICES,
  checkIntersectionVertexWorkBudget,
  isSupportedGeoJsonGeometryType,
  validateBbox,
  validateCoordinates,
  validateGeoJsonFeature,
  validateGeoJsonGeometry,
} from './spatialValidation';

export const MAX_STEP_CONTRACT_DEPTH = 16;

const ALLOWED_STEP_REF_KEYS = new Set(['$step', 'field', 'optional']);

export interface StepReference {
  $step: string;
  field?: string;
  optional?: boolean;
}

export interface JsonSchemaNode {
  type?: string | string[];
  required?: unknown;
  properties?: Record<string, JsonSchemaNode>;
  items?: JsonSchemaNode;
  minItems?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  enum?: readonly unknown[];
}

export interface StepInputValidationOptions {
  toolName: string;
  schema: Record<string, unknown>;
  allowStepRefs: boolean;
  maxDepth?: number;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isStepReferenceCandidate(
  value: unknown
): value is Record<string, unknown> {
  return isPlainObject(value) && Object.prototype.hasOwnProperty.call(value, '$step');
}

export function validateStepReferenceObject(
  value: unknown
): { valid: true; ref: StepReference } | { valid: false; error: string } {
  if (!isPlainObject(value)) {
    return { valid: false, error: '$step reference must be a plain object' };
  }

  for (const key of Object.keys(value)) {
    if (!ALLOWED_STEP_REF_KEYS.has(key)) {
      return {
        valid: false,
        error: `malformed $step reference: unexpected property "${key}"`,
      };
    }
  }

  const stepId = value.$step;
  if (typeof stepId !== 'string' || stepId.trim().length === 0) {
    return {
      valid: false,
      error: 'malformed $step reference: "$step" must be a non-empty string',
    };
  }

  let field: string | undefined;
  if (Object.prototype.hasOwnProperty.call(value, 'field') && value.field !== undefined) {
    if (typeof value.field !== 'string' || value.field.trim().length === 0) {
      return {
        valid: false,
        error: 'malformed $step reference: "field" must be a non-empty string when provided',
      };
    }
    field = value.field;
  }

  let optional: boolean | undefined;
  if (Object.prototype.hasOwnProperty.call(value, 'optional') && value.optional !== undefined) {
    if (typeof value.optional !== 'boolean') {
      return {
        valid: false,
        error: 'malformed $step reference: "optional" must be a boolean when provided',
      };
    }
    optional = value.optional;
  }

  const ref: StepReference = { $step: stepId };
  if (field !== undefined) {
    ref.field = field;
  }
  if (optional !== undefined) {
    ref.optional = optional;
  }

  return { valid: true, ref };
}

export function extractAndValidateStepReferences(
  value: unknown,
  maxDepth: number = MAX_STEP_CONTRACT_DEPTH
): { refs: StepReference[]; error: string | null } {
  const refs: StepReference[] = [];

  function walk(node: unknown, depth: number): string | null {
    if (depth > maxDepth) {
      return `Input nesting exceeds maximum depth of ${maxDepth}`;
    }

    if (node === null || typeof node !== 'object') {
      return null;
    }

    if (Array.isArray(node)) {
      for (const item of node) {
        const err = walk(item, depth + 1);
        if (err) return err;
      }
      return null;
    }

    if (isStepReferenceCandidate(node)) {
      const checked = validateStepReferenceObject(node);
      if (checked.valid === false) {
        return checked.error;
      }
      refs.push(checked.ref);
      return null;
    }

    if (!isPlainObject(node)) {
      return null;
    }

    for (const child of Object.values(node)) {
      const err = walk(child, depth + 1);
      if (err) return err;
    }
    return null;
  }

  const error = walk(value, 0);
  return { refs, error };
}

export function resolveStepReference(
  ref: StepReference,
  prior: AgentStepResult[]
): unknown {
  const priorStep = prior.find((s) => s.stepId === ref.$step);
  if (!priorStep || !priorStep.ok || !priorStep.result) {
    if (ref.optional) {
      return undefined;
    }
    throw new Error(`input references step ${ref.$step} which is unavailable`);
  }

  const payload = priorStep.result.content.find((c) => c.type === 'json');
  if (!payload || payload.type !== 'json') {
    if (ref.optional) {
      return undefined;
    }
    throw new Error(`step ${ref.$step} produced no json content to reference`);
  }

  if (ref.field !== undefined) {
    if (!isPlainObject(payload.data)) {
      if (ref.optional) {
        return undefined;
      }
      throw new Error(
        `step ${ref.$step} json content is not a plain object; cannot resolve field "${ref.field}"`
      );
    }

    if (!Object.prototype.hasOwnProperty.call(payload.data, ref.field)) {
      if (ref.optional) {
        return undefined;
      }
      throw new Error(
        `step ${ref.$step} json content is missing referenced field "${ref.field}"`
      );
    }

    const fieldValue = payload.data[ref.field];
    if (fieldValue === undefined) {
      if (ref.optional) {
        return undefined;
      }
      throw new Error(
        `step ${ref.$step} json content field "${ref.field}" is undefined`
      );
    }

    return fieldValue;
  }

  return payload.data;
}

export function resolveStepInput(
  input: unknown,
  prior: AgentStepResult[],
  maxDepth: number = MAX_STEP_CONTRACT_DEPTH
): unknown {
  if (!isPlainObject(input)) {
    return input;
  }

  function resolveNode(node: unknown, depth: number): unknown {
    if (depth > maxDepth) {
      throw new Error(`input nesting exceeds maximum depth of ${maxDepth}`);
    }

    if (isStepReferenceCandidate(node)) {
      const checked = validateStepReferenceObject(node);
      if (checked.valid === false) {
        throw new Error(checked.error);
      }
      return resolveStepReference(checked.ref, prior);
    }

    if (Array.isArray(node)) {
      return node.map((item) => resolveNode(item, depth + 1));
    }

    if (isPlainObject(node)) {
      const resolved: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(node)) {
        const resolvedChild = resolveNode(child, depth + 1);
        if (resolvedChild === undefined && isStepReferenceCandidate(child)) {
          continue;
        }
        resolved[key] = resolvedChild;
      }
      return resolved;
    }

    return node;
  }

  return resolveNode(input, 0);
}

function matchesSchemaType(value: unknown, expectedType: string): boolean {
  switch (expectedType) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'object':
      return isPlainObject(value);
    case 'array':
      return Array.isArray(value);
    case 'null':
      return value === null;
    default:
      return true;
  }
}

function describeExpectedType(expectedType: string | string[]): string {
  if (Array.isArray(expectedType)) {
    return expectedType.join(' | ');
  }
  if (expectedType === 'number') {
    return 'finite number';
  }
  return expectedType;
}

function checkRecordSpatialGuards(
  record: Record<string, unknown>,
  toolName: string,
  allowStepRefs: boolean
): string | null {
  if (
    Object.prototype.hasOwnProperty.call(record, 'bbox') &&
    record.bbox !== undefined &&
    !(allowStepRefs && isStepReferenceCandidate(record.bbox))
  ) {
    const bboxError = validateBbox(record.bbox);
    if (bboxError) {
      return `Invalid input for tool "${toolName}": ${bboxError}`;
    }
  }

  const definedLons = CANONICAL_LON_KEYS.filter(
    (k) => Object.prototype.hasOwnProperty.call(record, k) && record[k] !== undefined
  ).map((k) => record[k]);
  const definedLats = CANONICAL_LAT_KEYS.filter(
    (k) => Object.prototype.hasOwnProperty.call(record, k) && record[k] !== undefined
  ).map((k) => record[k]);

  if (definedLons.length > 0 && definedLats.length > 0) {
    for (const rawLng of definedLons) {
      for (const rawLat of definedLats) {
        const lngIsDeferred = allowStepRefs && isStepReferenceCandidate(rawLng);
        const latIsDeferred = allowStepRefs && isStepReferenceCandidate(rawLat);
        if (!lngIsDeferred && !latIsDeferred && rawLng !== undefined && rawLat !== undefined) {
          const coordErr = validateCoordinates(Number(rawLng), Number(rawLat));
          if (coordErr) {
            return `Invalid input for tool "${toolName}": ${coordErr}`;
          }
        }
      }
    }
  }

  return null;
}

export function validateStepInput(
  input: unknown,
  options: StepInputValidationOptions
): string | null {
  const { toolName, allowStepRefs } = options;
  const maxDepth = options.maxDepth ?? MAX_STEP_CONTRACT_DEPTH;
  const schema = options.schema as JsonSchemaNode | undefined;
  const spatialBudget = {
    totalVertices: 0,
    validatedGeometries: new WeakSet<object>(),
    geometryVertexCounts: new WeakMap<object, number>(),
  };

  function checkGeoJsonGuards(
    record: Record<string, unknown>,
    path: string
  ): string | null {
    if (record.type === 'Feature') {
      if (allowStepRefs && isStepReferenceCandidate(record.geometry)) {
        return null;
      }
      if (
        record.geometry !== null &&
        typeof record.geometry === 'object' &&
        spatialBudget.validatedGeometries.has(record.geometry)
      ) {
        return null;
      }
      const res = validateGeoJsonFeature(record, {
        label: path || 'feature',
        maxVertices: MAX_GEOMETRY_VERTICES,
        remainingVertexBudget: MAX_TOTAL_SPATIAL_VERTICES - spatialBudget.totalVertices,
        totalVertexCap: MAX_TOTAL_SPATIAL_VERTICES,
      });
      if (!res.valid) {
        return `Invalid input for tool "${toolName}": ${res.error}`;
      }
      spatialBudget.totalVertices += res.vertexCount;
      if (record.geometry && typeof record.geometry === 'object') {
        spatialBudget.validatedGeometries.add(record.geometry);
        spatialBudget.geometryVertexCounts.set(record.geometry, res.vertexCount);
      }
      return null;
    }

    if (
      typeof record.type === 'string' &&
      (isSupportedGeoJsonGeometryType(record.type) ||
        Object.prototype.hasOwnProperty.call(record, 'coordinates'))
    ) {
      if (spatialBudget.validatedGeometries.has(record)) {
        return null;
      }
      if (allowStepRefs && isStepReferenceCandidate(record.coordinates)) {
        return null;
      }
      const res = validateGeoJsonGeometry(record, {
        label: path || 'geometry',
        maxVertices: MAX_GEOMETRY_VERTICES,
        remainingVertexBudget: MAX_TOTAL_SPATIAL_VERTICES - spatialBudget.totalVertices,
        totalVertexCap: MAX_TOTAL_SPATIAL_VERTICES,
      });
      if (!res.valid) {
        return `Invalid input for tool "${toolName}": ${res.error}`;
      }
      spatialBudget.totalVertices += res.vertexCount;
      spatialBudget.validatedGeometries.add(record);
      spatialBudget.geometryVertexCounts.set(record, res.vertexCount);
    }

    return null;
  }

  function validateUntypedNode(
    val: unknown,
    path: string,
    depth: number
  ): string | null {
    if (depth > maxDepth) {
      return `Invalid input for tool "${toolName}": input nesting exceeds maximum depth of ${maxDepth}`;
    }

    if (isStepReferenceCandidate(val)) {
      if (allowStepRefs) {
        const checked = validateStepReferenceObject(val);
        if (checked.valid === false) {
          return `Invalid input for tool "${toolName}": field "${path}" ${checked.error}`;
        }
        return null;
      }
      return `Invalid input for tool "${toolName}": field "${path}" contains unresolved $step reference`;
    }

    if (Array.isArray(val)) {
      if (val.length === 2 && typeof val[0] === 'number' && typeof val[1] === 'number') {
        const coordErr = validateCoordinates(val[0], val[1]);
        if (coordErr) {
          return `Invalid input for tool "${toolName}": ${coordErr}`;
        }
      }
      for (let i = 0; i < val.length; i++) {
        const err = validateUntypedNode(val[i], `${path}[${i}]`, depth + 1);
        if (err) return err;
      }
      return null;
    }

    if (isPlainObject(val)) {
      const spatialErr = checkRecordSpatialGuards(val, toolName, allowStepRefs);
      if (spatialErr) return spatialErr;

      const geoErr = checkGeoJsonGuards(val, path);
      if (geoErr) return geoErr;

      for (const [key, child] of Object.entries(val)) {
        if (key === 'coordinates' && spatialBudget.validatedGeometries.has(val)) {
          continue;
        }
        if (key === 'bbox') {
          if (child !== undefined && isStepReferenceCandidate(child)) {
            const err = validateUntypedNode(child, path ? `${path}.${key}` : key, depth + 1);
            if (err) return err;
          }
          continue;
        }
        const childPath = path ? `${path}.${key}` : key;
        const err = validateUntypedNode(child, childPath, depth + 1);
        if (err) return err;
      }
      return null;
    }

    return null;
  }

  function validateNode(
    val: unknown,
    nodeSchema: JsonSchemaNode,
    path: string,
    depth: number
  ): string | null {
    if (depth > maxDepth) {
      return `Invalid input for tool "${toolName}": input nesting exceeds maximum depth of ${maxDepth}`;
    }

    if (depth > 0 && isStepReferenceCandidate(val)) {
      if (allowStepRefs) {
        const checked = validateStepReferenceObject(val);
        if (checked.valid === false) {
          return `Invalid input for tool "${toolName}": field "${path}" ${checked.error}`;
        }
        return null;
      }
      return `Invalid input for tool "${toolName}": field "${path}" contains unresolved $step reference`;
    }

    if (nodeSchema.type !== undefined) {
      const allowedTypes = Array.isArray(nodeSchema.type)
        ? nodeSchema.type
        : [nodeSchema.type];
      const matched = allowedTypes.some((t) => matchesSchemaType(val, t));
      if (!matched) {
        const expected = describeExpectedType(nodeSchema.type);
        if (!path) {
          return `Invalid input for tool "${toolName}": expected ${expected}`;
        }
        return `Invalid input for tool "${toolName}": field "${path}" expected ${expected}`;
      }
    }

    if (typeof val === 'number' && Number.isFinite(val)) {
      if (typeof nodeSchema.minimum === 'number' && val < nodeSchema.minimum) {
        return `Invalid input for tool "${toolName}": field "${path}" must be >= ${nodeSchema.minimum}`;
      }
      if (typeof nodeSchema.maximum === 'number' && val > nodeSchema.maximum) {
        return `Invalid input for tool "${toolName}": field "${path}" must be <= ${nodeSchema.maximum}`;
      }
    }

    if (typeof val === 'string') {
      if (typeof nodeSchema.maxLength === 'number' && val.length > nodeSchema.maxLength) {
        return `Invalid input for tool "${toolName}": field "${path}" exceeds maximum length of ${nodeSchema.maxLength}`;
      }
    }

    if (Array.isArray(nodeSchema.enum) && nodeSchema.enum.length > 0) {
      if (!nodeSchema.enum.includes(val)) {
        return `Invalid input for tool "${toolName}": field "${path}" must be one of [${nodeSchema.enum.join(', ')}]`;
      }
    }

    if (Array.isArray(val)) {
      if (typeof nodeSchema.minItems === 'number' && val.length < nodeSchema.minItems) {
        return `Invalid input for tool "${toolName}": field "${path}" requires at least ${nodeSchema.minItems} item(s)`;
      }
      if (typeof nodeSchema.maxItems === 'number' && val.length > nodeSchema.maxItems) {
        return `Invalid input for tool "${toolName}": field "${path}" exceeds maximum of ${nodeSchema.maxItems} item(s)`;
      }

      if (val.length === 2 && typeof val[0] === 'number' && typeof val[1] === 'number') {
        const coordErr = validateCoordinates(val[0], val[1]);
        if (coordErr) {
          return `Invalid input for tool "${toolName}": ${coordErr}`;
        }
      }

      const itemSchema = isPlainObject(nodeSchema.items)
        ? (nodeSchema.items as JsonSchemaNode)
        : null;

      for (let i = 0; i < val.length; i++) {
        const itemPath = `${path}[${i}]`;
        const err = itemSchema
          ? validateNode(val[i], itemSchema, itemPath, depth + 1)
          : validateUntypedNode(val[i], itemPath, depth + 1);
        if (err) return err;
      }
      return null;
    }

    if (isPlainObject(val)) {
      const spatialErr = checkRecordSpatialGuards(val, toolName, allowStepRefs);
      if (spatialErr) return spatialErr;

      if (Array.isArray(nodeSchema.required)) {
        for (const reqKey of nodeSchema.required) {
          if (typeof reqKey !== 'string') continue;
          if (
            !Object.prototype.hasOwnProperty.call(val, reqKey) ||
            val[reqKey] === undefined ||
            val[reqKey] === null
          ) {
            const reqPath = path ? `${path}.${reqKey}` : reqKey;
            return `Invalid input for tool "${toolName}": missing required field "${reqPath}"`;
          }
        }
      }

      const props = isPlainObject(nodeSchema.properties)
        ? (nodeSchema.properties as Record<string, JsonSchemaNode>)
        : null;

      if (props) {
        for (const [propKey, propSchema] of Object.entries(props)) {
          if (
            !Object.prototype.hasOwnProperty.call(val, propKey) ||
            val[propKey] === undefined
          ) {
            continue;
          }
          const childPath = path ? `${path}.${propKey}` : propKey;
          const err = validateNode(val[propKey], propSchema, childPath, depth + 1);
          if (err) return err;
        }
      }

      const geoErr = checkGeoJsonGuards(val, path);
      if (geoErr) return geoErr;

      for (const [key, child] of Object.entries(val)) {
        if (props && Object.prototype.hasOwnProperty.call(props, key)) {
          continue;
        }
        if (key === 'coordinates' && spatialBudget.validatedGeometries.has(val)) {
          continue;
        }
        if (child === undefined) continue;
        const childPath = path ? `${path}.${key}` : key;
        const err = validateUntypedNode(child, childPath, depth + 1);
        if (err) return err;
      }
      return null;
    }

    return null;
  }

  function checkRootIntersectionWorkBudget(root: Record<string, unknown>): string | null {
    if (
      isPlainObject(root.buffer) &&
      isPlainObject(root.parcels) &&
      Array.isArray(root.parcels.features)
    ) {
      const bufGeom = root.buffer.geometry;
      const bufVerts =
        bufGeom && typeof bufGeom === 'object'
          ? (spatialBudget.geometryVertexCounts.get(bufGeom) ?? 0)
          : 0;
      if (bufVerts > 0) {
        let parcelVerts = 0;
        for (const feat of root.parcels.features) {
          if (isPlainObject(feat) && feat.geometry && typeof feat.geometry === 'object') {
            parcelVerts += spatialBudget.geometryVertexCounts.get(feat.geometry) ?? 0;
          }
        }
        const workErr = checkIntersectionVertexWorkBudget(
          bufVerts,
          parcelVerts,
          MAX_INTERSECTION_VERTEX_WORK
        );
        if (workErr) {
          return `Invalid input for tool "${toolName}": ${workErr}`;
        }
      }
    }
    return null;
  }

  if (!schema || schema.type !== 'object') {
    if (!allowStepRefs) {
      const untypedErr = validateUntypedNode(input, '', 0);
      if (untypedErr) return untypedErr;
      return isPlainObject(input) ? checkRootIntersectionWorkBudget(input) : null;
    }
    return null;
  }

  if (!isPlainObject(input)) {
    return `Invalid input for tool "${toolName}": expected object`;
  }

  if (isStepReferenceCandidate(input)) {
    return `Invalid input for tool "${toolName}": root step input cannot be a $step reference`;
  }

  const rootErr = validateNode(input, schema, '', 0);
  if (rootErr) return rootErr;
  return checkRootIntersectionWorkBudget(input);
}
