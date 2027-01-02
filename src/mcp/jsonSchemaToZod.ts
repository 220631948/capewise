/**
 * ============================================================
 * FILE: src/mcp/jsonSchemaToZod.ts
 * PURPOSE:
 *   Translates CapeWiseTool JSON Schema inputSchema definitions into strict
 *   Zod raw shapes for McpServer.registerTool(), and validates spatial
 *   coordinate fields across bridged agent-core tool payloads.
 *
 * RESPONSIBILITIES:
 *   - Convert JSON Schema object property specs (string, number, integer,
 *     boolean, array, object, null, union type arrays, enum, minimum, maximum,
 *     minItems, maxItems, additionalProperties, default, description, required)
 *     into strict Zod schemas.
 *   - Validate spatial coordinate fields (center, lngLat, coord, coordinates,
 *     centerline, rings, bbox, polygonJson, geometry, features, lon/lng/longitude,
 *     lat/latitude) recursively against EPSG:4326 bounds, bbox ordering, closed
 *     GeoJSON linear rings, non-null feature geometries, vertex budgets, and
 *     Null-Island [0,0] rejection.
 *
 * ARCHITECTURE ROLE:
 *   Internal helper consumed by src/mcp/capewiseMcpServer.ts when bridging
 *   src/agent-core/tools/registry.ts tools to @modelcontextprotocol/sdk.
 * ============================================================
 */

import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  CANONICAL_LAT_KEYS,
  CANONICAL_LON_KEYS,
  MAX_GEOMETRY_VERTICES,
  MAX_INTERSECTION_VERTEX_WORK,
  MAX_TOTAL_SPATIAL_VERTICES,
  checkIntersectionVertexWorkBudget,
  isSupportedGeoJsonGeometryType,
  validateBbox,
  validateGeoJsonFeature,
  validateGeoJsonGeometry,
} from '../agent-core/planner/spatialValidation.ts';

interface JsonSchemaProperty {
  type?: string | string[];
  description?: string;
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  default?: unknown;
  items?: JsonSchemaProperty;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean | JsonSchemaProperty;
}

const MAX_SPATIAL_SCAN_DEPTH = 16;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function buildZodForSingleType(
  typeName: string,
  prop: JsonSchemaProperty
): z.ZodType | null {
  switch (typeName) {
    case 'string': {
      return z.string();
    }
    case 'number':
    case 'integer': {
      let numSchema = z.number();
      if (typeName === 'integer') {
        numSchema = numSchema.int();
      }
      if (typeof prop.minimum === 'number') {
        numSchema = numSchema.min(prop.minimum);
      }
      if (typeof prop.maximum === 'number') {
        numSchema = numSchema.max(prop.maximum);
      }
      return numSchema;
    }
    case 'boolean': {
      return z.boolean();
    }
    case 'null': {
      return z.null();
    }
    case 'array': {
      const itemSchema = prop.items ? buildZodFromProperty(prop.items) : z.unknown();
      let arrSchema = z.array(itemSchema);
      if (typeof prop.minItems === 'number') {
        arrSchema = arrSchema.min(prop.minItems);
      }
      if (typeof prop.maxItems === 'number') {
        arrSchema = arrSchema.max(prop.maxItems);
      }
      return arrSchema;
    }
    case 'object': {
      if (prop.properties && isRecord(prop.properties)) {
        const nestedShape = jsonSchemaToZodShape(prop as Record<string, unknown>);
        return prop.additionalProperties === true
          ? z.looseObject(nestedShape)
          : z.strictObject(nestedShape);
      }
      return z.record(z.string(), z.unknown());
    }
    default: {
      return null;
    }
  }
}

function buildZodFromProperty(prop: JsonSchemaProperty): z.ZodType {
  let schema: z.ZodType;

  if (Array.isArray(prop.enum) && prop.enum.length > 0) {
    const allStrings = prop.enum.every((v): v is string => typeof v === 'string');
    if (allStrings) {
      schema = z.enum(prop.enum as [string, ...string[]]);
    } else if (prop.enum.length === 1) {
      schema = z.literal(prop.enum[0] as string | number | boolean);
    } else {
      const literals = prop.enum.map((v) =>
        z.literal(v as string | number | boolean)
      );
      schema = z.union(
        literals as [
          z.ZodLiteral<string | number | boolean>,
          z.ZodLiteral<string | number | boolean>,
          ...z.ZodLiteral<string | number | boolean>[],
        ]
      );
    }
  } else if (Array.isArray(prop.type)) {
    if (prop.type.length === 0) {
      throw new Error('Unsupported empty JSON Schema "type" array');
    }
    const uniqueTypes = Array.from(new Set(prop.type));
    const branches: z.ZodType[] = [];
    for (const typeEntry of uniqueTypes) {
      if (typeof typeEntry !== 'string') {
        throw new Error(`Unsupported non-string JSON Schema type entry: ${String(typeEntry)}`);
      }
      const branch = buildZodForSingleType(typeEntry, prop);
      if (!branch) {
        throw new Error(`Unsupported JSON Schema type in union array: '${typeEntry}'`);
      }
      branches.push(branch);
    }
    schema =
      branches.length === 1
        ? branches[0]
        : z.union(branches as [z.ZodType, z.ZodType, ...z.ZodType[]]);
  } else if (typeof prop.type === 'string') {
    schema = buildZodForSingleType(prop.type, prop) ?? z.unknown();
  } else {
    schema = z.unknown();
  }

  if (typeof prop.description === 'string' && prop.description.trim().length > 0) {
    schema = schema.describe(prop.description);
  }

  return schema;
}

/**
 * Translates a CapeWiseTool JSON Schema object (`{ type: 'object', properties, required }`)
 * into a Zod raw shape suitable for `McpServer.registerTool()`.
 */
export function jsonSchemaToZodShape(
  inputSchema: Record<string, unknown>
): Record<string, z.ZodType> {
  const shape: Record<string, z.ZodType> = {};
  const properties = isRecord(inputSchema.properties)
    ? (inputSchema.properties as Record<string, JsonSchemaProperty>)
    : {};
  const requiredSet = new Set<string>(
    Array.isArray(inputSchema.required)
      ? inputSchema.required.filter((k): k is string => typeof k === 'string')
      : []
  );

  for (const [key, propDef] of Object.entries(properties)) {
    if (!isRecord(propDef)) continue;
    let fieldSchema = buildZodFromProperty(propDef as JsonSchemaProperty);
    if (!requiredSet.has(key)) {
      fieldSchema = fieldSchema.optional();
    }
    shape[key] = fieldSchema;
  }

  return shape;
}

interface SpatialBudgetState {
  totalVertices: number;
  validatedGeometries: WeakSet<object>;
  geometryVertexCounts: WeakMap<object, number>;
}

function validateCoordinateObject(
  obj: Record<string, unknown>,
  assertCoords: (lon: unknown, lat: unknown) => [number, number]
): boolean {
  const definedLons = CANONICAL_LON_KEYS.filter((k) => obj[k] !== undefined).map((k) => obj[k]);
  const definedLats = CANONICAL_LAT_KEYS.filter((k) => obj[k] !== undefined).map((k) => obj[k]);
  if (definedLons.length === 0 && definedLats.length === 0) {
    return false;
  }
  if (definedLons.length === 0 || definedLats.length === 0) {
    assertCoords(definedLons[0], definedLats[0]);
    return true;
  }
  for (const lon of definedLons) {
    for (const lat of definedLats) {
      assertCoords(lon, lat);
    }
  }
  return true;
}

function validateCoordinatePairOrObject(
  val: unknown,
  assertCoords: (lon: unknown, lat: unknown) => [number, number]
): void {
  if (Array.isArray(val)) {
    if (val.length !== 2) {
      assertCoords(NaN, NaN);
    } else {
      assertCoords(val[0], val[1]);
    }
    return;
  }
  if (isRecord(val) && validateCoordinateObject(val, assertCoords)) {
    return;
  }
  assertCoords(NaN, NaN);
}

function validateCoordinateTree(
  val: unknown,
  assertCoords: (lon: unknown, lat: unknown) => [number, number],
  depth: number,
  visited: Set<object>,
  budget: SpatialBudgetState,
  treeCounter: { count: number }
): void {
  if (depth > MAX_SPATIAL_SCAN_DEPTH) {
    throw new McpError(
      ErrorCode.InvalidParams,
      'SpatialBoundaryFailure: Coordinate nesting depth exceeds maximum allowed.'
    );
  }
  if (!Array.isArray(val) || val.length === 0) {
    assertCoords(NaN, NaN);
    return;
  }
  if (visited.has(val)) {
    return;
  }
  visited.add(val);
  try {
    if (Array.isArray(val[0])) {
      for (const child of val) {
        validateCoordinateTree(child, assertCoords, depth + 1, visited, budget, treeCounter);
      }
      return;
    }
    if (val.length < 2 || val.length > 3) {
      assertCoords(NaN, NaN);
      return;
    }
    assertCoords(val[0], val[1]);
    if (val.length === 3 && (typeof val[2] !== 'number' || !Number.isFinite(val[2]))) {
      assertCoords(NaN, NaN);
    }
    treeCounter.count += 1;
    if (treeCounter.count > MAX_GEOMETRY_VERTICES) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `SpatialBoundaryFailure: Coordinate array exceeds maximum of ${MAX_GEOMETRY_VERTICES} vertices per geometry.`
      );
    }
    budget.totalVertices += 1;
    if (budget.totalVertices > MAX_TOTAL_SPATIAL_VERTICES) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `SpatialBoundaryFailure: Input exceeds total spatial vertex cap of ${MAX_TOTAL_SPATIAL_VERTICES} vertices.`
      );
    }
  } finally {
    visited.delete(val);
  }
}

function validateBboxValue(
  val: unknown,
  assertCoords: (lon: unknown, lat: unknown) => [number, number]
): void {
  if (!Array.isArray(val) || val.length !== 4) {
    assertCoords(NaN, NaN);
    throw new McpError(
      ErrorCode.InvalidParams,
      'SpatialBoundaryFailure: Bounding box must be a 4-element array [minLng, minLat, maxLng, maxLat]'
    );
  }
  const [minLng, minLat, maxLng, maxLat] = val;
  assertCoords(minLng, minLat);
  assertCoords(maxLng, maxLat);
  // Also guard against a bbox straddling Null-Island [0, 0] via caller's coordinate assertion
  assertCoords(
    (Number(minLng) + Number(maxLng)) / 2,
    (Number(minLat) + Number(maxLat)) / 2
  );
  const bboxError = validateBbox(val);
  if (bboxError !== null) {
    throw new McpError(ErrorCode.InvalidParams, `SpatialBoundaryFailure: ${bboxError}`);
  }
}

function validateGeoJsonObjectInMcp(
  obj: Record<string, unknown>,
  assertCoords: (lon: unknown, lat: unknown) => [number, number],
  budget: SpatialBudgetState
): void {
  if (obj.type === 'Feature') {
    if (
      obj.geometry !== null &&
      typeof obj.geometry === 'object' &&
      budget.validatedGeometries.has(obj.geometry)
    ) {
      return;
    }
    const res = validateGeoJsonFeature(obj, {
      maxVertices: MAX_GEOMETRY_VERTICES,
      remainingVertexBudget: MAX_TOTAL_SPATIAL_VERTICES - budget.totalVertices,
      totalVertexCap: MAX_TOTAL_SPATIAL_VERTICES,
      onVertex: (lng, lat) => {
        assertCoords(lng, lat);
      },
    });
    if (!res.valid) {
      throw new McpError(ErrorCode.InvalidParams, `SpatialBoundaryFailure: ${res.error}`);
    }
    budget.totalVertices += res.vertexCount;
    if (obj.geometry && typeof obj.geometry === 'object') {
      budget.validatedGeometries.add(obj.geometry);
      budget.geometryVertexCounts.set(obj.geometry, res.vertexCount);
    }
    return;
  }

  if (
    typeof obj.type === 'string' &&
    (isSupportedGeoJsonGeometryType(obj.type) ||
      Object.prototype.hasOwnProperty.call(obj, 'coordinates'))
  ) {
    if (budget.validatedGeometries.has(obj)) {
      return;
    }
    const res = validateGeoJsonGeometry(obj, {
      maxVertices: MAX_GEOMETRY_VERTICES,
      remainingVertexBudget: MAX_TOTAL_SPATIAL_VERTICES - budget.totalVertices,
      totalVertexCap: MAX_TOTAL_SPATIAL_VERTICES,
      onVertex: (lng, lat) => {
        assertCoords(lng, lat);
      },
    });
    if (!res.valid) {
      throw new McpError(ErrorCode.InvalidParams, `SpatialBoundaryFailure: ${res.error}`);
    }
    budget.totalVertices += res.vertexCount;
    budget.validatedGeometries.add(obj);
    budget.geometryVertexCounts.set(obj, res.vertexCount);
  }
}

function scanSpatialValue(
  value: unknown,
  assertCoords: (lon: unknown, lat: unknown) => [number, number],
  depth: number,
  visited: Set<object>,
  budget: SpatialBudgetState
): void {
  if (depth > MAX_SPATIAL_SCAN_DEPTH || value === null || typeof value !== 'object') {
    return;
  }
  if (visited.has(value)) {
    return;
  }
  visited.add(value);
  try {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== null && typeof item === 'object') {
          scanSpatialValue(item, assertCoords, depth + 1, visited, budget);
        }
      }
      return;
    }

    const obj = value as Record<string, unknown>;
    validateCoordinateObject(obj, assertCoords);
    validateGeoJsonObjectInMcp(obj, assertCoords, budget);

    for (const [key, val] of Object.entries(obj)) {
      if (val === undefined) continue;
      if (key === 'coordinates' && budget.validatedGeometries.has(obj)) {
        continue;
      }

      if (key === 'bbox') {
        validateBboxValue(val, assertCoords);
      } else if (key === 'center' || key === 'lngLat' || key === 'coord') {
        validateCoordinatePairOrObject(val, assertCoords);
      } else if (key === 'coordinates' || key === 'rings') {
        validateCoordinateTree(val, assertCoords, depth + 1, visited, budget, { count: 0 });
      } else if (key === 'centerline') {
        if (Array.isArray(val)) {
          validateCoordinateTree(val, assertCoords, depth + 1, visited, budget, { count: 0 });
        } else if (isRecord(val)) {
          scanSpatialValue(val, assertCoords, depth + 1, visited, budget);
        }
      } else if (key === 'polygonJson') {
        if (Array.isArray(val)) {
          validateCoordinateTree(val, assertCoords, depth + 1, visited, budget, { count: 0 });
        } else if (isRecord(val)) {
          scanSpatialValue(val, assertCoords, depth + 1, visited, budget);
        }
      } else if (val !== null && typeof val === 'object') {
        scanSpatialValue(val, assertCoords, depth + 1, visited, budget);
      }
    }
  } finally {
    visited.delete(value);
  }
}

/**
 * Validates any spatial coordinate fields present on a bridged tool input
 * (including nested GeoJSON geometries, Esri rings, polygonJson, bboxes, and
 * coordinate objects) against WGS84 EPSG:4326 bounds, bbox ordering, closed
 * GeoJSON rings, non-null feature geometries, vertex caps, finite number
 * checks, and Null-Island [0,0] rejection.
 */
export function assertSpatialInputsValid(
  input: Record<string, unknown>,
  assertCoords: (lon: unknown, lat: unknown) => [number, number]
): void {
  const budget: SpatialBudgetState = {
    totalVertices: 0,
    validatedGeometries: new WeakSet<object>(),
    geometryVertexCounts: new WeakMap<object, number>(),
  };
  scanSpatialValue(input, assertCoords, 0, new Set<object>(), budget);

  if (
    isRecord(input.buffer) &&
    isRecord(input.parcels) &&
    Array.isArray(input.parcels.features)
  ) {
    const bufGeom = input.buffer.geometry;
    const bufVerts =
      bufGeom && typeof bufGeom === 'object'
        ? (budget.geometryVertexCounts.get(bufGeom) ?? 0)
        : 0;
    if (bufVerts > 0) {
      let parcelVerts = 0;
      for (const feat of input.parcels.features) {
        if (isRecord(feat) && feat.geometry && typeof feat.geometry === 'object') {
          parcelVerts += budget.geometryVertexCounts.get(feat.geometry) ?? 0;
        }
      }
      const workErr = checkIntersectionVertexWorkBudget(
        bufVerts,
        parcelVerts,
        MAX_INTERSECTION_VERTEX_WORK
      );
      if (workErr) {
        throw new McpError(ErrorCode.InvalidParams, `SpatialBoundaryFailure: ${workErr}`);
      }
    }
  }
}
