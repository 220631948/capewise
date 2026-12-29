/**
 * ============================================================
 * FILE: src/mcp/jsonSchemaToZod.ts
 * PURPOSE:
 *   Translates CapeWiseTool JSON Schema inputSchema definitions into strict
 *   Zod raw shapes for McpServer.registerTool(), and validates spatial
 *   coordinate fields across bridged agent-core tool payloads.
 *
 * RESPONSIBILITIES:
 *   - Convert JSON Schema object property specs (string, number, boolean,
 *     array, object, enum, minimum, maximum, minItems, maxItems, default,
 *     description, required) into strict Zod schemas.
 *   - Validate spatial coordinate fields (center, lngLat, coord, coordinates,
 *     bbox, lon/lat) against EPSG:4326 bounds and Null-Island [0,0] rejection.
 *
 * ARCHITECTURE ROLE:
 *   Internal helper consumed by src/mcp/capewiseMcpServer.ts when bridging
 *   src/agent-core/tools/registry.ts tools to @modelcontextprotocol/sdk.
 * ============================================================
 */

import { z } from 'zod';

interface JsonSchemaProperty {
  type?: string;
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
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function buildZodFromProperty(prop: JsonSchemaProperty): z.ZodTypeAny {
  let schema: z.ZodTypeAny;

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
        literals as [z.ZodLiteral<string | number | boolean>, z.ZodLiteral<string | number | boolean>, ...z.ZodLiteral<string | number | boolean>[]]
      );
    }
  } else {
    switch (prop.type) {
      case 'string': {
        schema = z.string();
        break;
      }
      case 'number':
      case 'integer': {
        let numSchema = z.number().finite();
        if (prop.type === 'integer') {
          numSchema = numSchema.int();
        }
        if (typeof prop.minimum === 'number') {
          numSchema = numSchema.min(prop.minimum);
        }
        if (typeof prop.maximum === 'number') {
          numSchema = numSchema.max(prop.maximum);
        }
        schema = numSchema;
        break;
      }
      case 'boolean': {
        schema = z.boolean();
        break;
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
        schema = arrSchema;
        break;
      }
      case 'object': {
        if (prop.properties && isRecord(prop.properties)) {
          const nestedShape = jsonSchemaToZodShape(prop as Record<string, unknown>);
          schema = z.object(nestedShape).passthrough();
        } else {
          schema = z.record(z.string(), z.unknown());
        }
        break;
      }
      default: {
        schema = z.unknown();
        break;
      }
    }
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
): Record<string, z.ZodTypeAny> {
  const shape: Record<string, z.ZodTypeAny> = {};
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

/**
 * Validates any spatial coordinate fields present on a bridged tool input
 * against WGS84 EPSG:4326 bounds, finite number checks, and Null-Island [0,0] rejection.
 */
export function assertSpatialInputsValid(
  input: Record<string, unknown>,
  assertCoords: (lon: unknown, lat: unknown) => [number, number]
): void {
  const pairKeys = ['center', 'lngLat', 'coord', 'coordinates'] as const;
  for (const key of pairKeys) {
    const val = input[key];
    if (val !== undefined) {
      if (!Array.isArray(val) || val.length !== 2) {
        assertCoords(NaN, NaN);
      } else {
        assertCoords(val[0], val[1]);
      }
    }
  }

  if (input.bbox !== undefined) {
    const bbox = input.bbox;
    if (!Array.isArray(bbox) || bbox.length !== 4) {
      assertCoords(NaN, NaN);
    } else {
      const [minLng, minLat, maxLng, maxLat] = bbox;
      assertCoords(minLng, minLat);
      assertCoords(maxLng, maxLat);
      // Also guard against a bbox straddling Null-Island [0, 0]
      assertCoords(
        (Number(minLng) + Number(maxLng)) / 2,
        (Number(minLat) + Number(maxLat)) / 2
      );
    }
  }

  if (input.lon !== undefined || input.lat !== undefined) {
    assertCoords(input.lon, input.lat);
  }
}
