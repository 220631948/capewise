/**
 * ============================================================
 * FILE: src/agent-core/tools/inputSchemas.ts
 * PURPOSE:
 *   Single source of truth for Zod input validation schemas across all
 *   registered CapeWise agent-core tools. Provides shared EPSG:4326
 *   coordinate/bbox guardrails, top-level $step reference schemas for
 *   static DAG validation, and JSON Schema derivation for MCP/planner
 *   consumers.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] pairs and 4-element [minLng, minLat, maxLng, maxLat] bboxes.
 *   - Define Zod input schemas for every tool in REGISTERED_TOOL_NAMES.
 *   - Derive static-plan Zod schemas that allow valid top-level $step placeholders.
 *   - Derive JSON Schema objects (CapeWiseTool.inputSchema) via z.toJSONSchema.
 *
 * ARCHITECTURE ROLE:
 *   Pure TypeScript validation layer imported by all tool modules,
 *   dagValidator.ts (static plan checks), registry.ts (drift guards),
 *   and loop.ts (runtime pre-handler validation).
 *
 * KEY ELEMENTS:
 *   - validateCoordinates, validateBbox
 *   - lngLatSchema, bboxSchema, stepReferenceSchema
 *   - TOOL_INPUT_SCHEMAS, STATIC_TOOL_INPUT_SCHEMAS
 *   - toToolJsonSchema, formatZodError
 *
 * DEPENDENCIES:
 *   - zod (schema validation & JSON Schema export)
 *
 * DATA FLOW:
 *   Input: Raw step.input (static) or resolvedInput (runtime).
 *   Output: Parsed tool input or structured validation diagnostics.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to back all 19 registered tools with Zod schemas
 *     and enforce 4-element bbox + top-level $step validation contracts.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of Express, Firebase, and heavy GIS runtime imports.
 *   - Every registered tool MUST have an entry in TOOL_INPUT_SCHEMAS.
 * ============================================================
 */

import { z } from 'zod';

const NULL_ISLAND_EPSILON = 1e-7;

export function isNullIslandPair(lng: number, lat: number): boolean {
  return Math.abs(lng) < NULL_ISLAND_EPSILON && Math.abs(lat) < NULL_ISLAND_EPSILON;
}

export function validateCoordinates(lng: number, lat: number): string | null {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    return 'Coordinates must be finite numbers';
  }
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    return `Coordinates [${lng}, ${lat}] exceed EPSG:4326 range [-180..180, -90..90]`;
  }
  if (isNullIslandPair(lng, lat)) {
    return 'Null-Island coordinates [0,0] are rejected by spatial guardrail';
  }
  return null;
}

export function validateBbox(bbox: readonly [number, number, number, number]): string | null {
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
  if (minLng >= maxLng || minLat >= maxLat) {
    if (isNullIslandPair(minLng, minLat) && isNullIslandPair(maxLng, maxLat)) {
      return 'Null-Island bounding box [0,0,0,0] is rejected by spatial guardrail';
    }
    return `Bounding box [${minLng}, ${minLat}, ${maxLng}, ${maxLat}] has invalid min-to-max bounds`;
  }
  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;
  if (
    isNullIslandPair(minLng, minLat) ||
    isNullIslandPair(maxLng, maxLat) ||
    isNullIslandPair(centerLng, centerLat)
  ) {
    return 'Null-Island bounding box is rejected by spatial guardrail';
  }
  return null;
}

export const lngLatSchema = z
  .tuple([z.number().finite(), z.number().finite()])
  .superRefine(([lng, lat], ctx) => {
    const err = validateCoordinates(lng, lat);
    if (err) {
      ctx.addIssue({ code: 'custom', message: err });
    }
  });

export const bboxSchema = z
  .tuple([
    z.number().finite(),
    z.number().finite(),
    z.number().finite(),
    z.number().finite(),
  ])
  .superRefine((bbox, ctx) => {
    const [minLng, minLat, maxLng, maxLat] = bbox;
    const err = validateBbox([
      minLng as number,
      minLat as number,
      maxLng as number,
      maxLat as number,
    ]);
    if (err) {
      ctx.addIssue({ code: 'custom', message: err });
    }
  });

export const stepReferenceSchema = z
  .object({
    $step: z.string().min(1),
    field: z.string().min(1).optional(),
  })
  .strict();

export const spatialBufferInputSchema = z.object({
  center: lngLatSchema.describe('[lng, lat] EPSG:4326 center point'),
  radiusMeters: z.number().finite().min(1).describe('Buffer radius in meters'),
});

export const spatialIntersectionInputSchema = z.object({
  parcels: z.record(z.string(), z.unknown()).describe('GeoJSON FeatureCollection of parcels'),
  buffer: z.record(z.string(), z.unknown()).describe('GeoJSON Polygon/MultiPolygon Feature'),
});

export const cctParcelsInputSchema = z.object({
  lngLat: lngLatSchema.optional().describe('[lng, lat] EPSG:4326 query point'),
  polygonJson: z.record(z.string(), z.unknown()).optional().describe('GeoJSON polygon geometry'),
  maxFeatures: z.number().finite().min(1).max(200).optional(),
});

export const cctZoningInputSchema = z.object({
  lngLat: lngLatSchema.describe('[lng, lat] EPSG:4326 query point'),
});

export const cctValuationsInputSchema = z.object({
  lngLat: lngLatSchema.optional().describe('[lng, lat] EPSG:4326 query point'),
  maxFeatures: z.number().finite().min(1).max(50).optional(),
});

export const parcelLookupInputSchema = z.object({
  erfNo: z.string().min(1).optional().describe('Parcel erf number'),
  lngLat: lngLatSchema.optional().describe('[lng, lat] EPSG:4326 query point'),
});

export const osmQueryInputSchema = z.object({
  query: z.string().trim().min(1).describe('Overpass QL query string'),
  timeoutSeconds: z.number().finite().min(1).max(180).optional(),
  maxElements: z.number().finite().min(1).max(500).optional(),
});

export const osmGeocoderInputSchema = z
  .object({
    query: z.string().optional().describe('Free-text address or place query'),
    lat: z.number().finite().min(-90).max(90).optional(),
    lon: z.number().finite().min(-180).max(180).optional(),
    limit: z.number().finite().min(1).max(5).optional(),
  })
  .superRefine((val, ctx) => {
    if (typeof val.lat === 'number' && typeof val.lon === 'number') {
      const err = validateCoordinates(val.lon, val.lat);
      if (err) {
        ctx.addIssue({ code: 'custom', message: err });
      }
    }
  });

export const stacSentinelNdviInputSchema = z.object({
  bbox: bboxSchema.describe('[minLng, minLat, maxLng, maxLat] in EPSG:4326'),
  daysLookback: z
    .number()
    .finite()
    .min(1)
    .optional()
    .describe('Days to look back for cloud-free scene (default 30)'),
});

export const envSolarInputSchema = z.object({
  center: lngLatSchema.describe('[lon, lat] EPSG:4326'),
  radiusMeters: z.number().finite().min(0).optional(),
});

export const envAirQualityInputSchema = z.object({
  center: lngLatSchema.describe('[lon, lat] EPSG:4326'),
});

export const geminiAreaSummaryInputSchema = z.object({
  center: lngLatSchema.describe('[lon, lat] EPSG:4326 parcel centroid'),
  erfNumber: z.string().optional().describe('Optional CoCT erf identifier'),
  parcelRef: z.string().optional().describe('Alternative parcel identifier'),
  include: z
    .array(z.string())
    .optional()
    .describe('Optional evidence sections to include (parcel, zoning, osm, environmental, valuation, demographics)'),
});

export const neighborhoodProfileInputSchema = z.object({
  center: lngLatSchema.describe('[longitude, latitude] in EPSG:4326'),
  radiusMeters: z
    .union([z.literal(800), z.literal(1500), z.literal(3000)])
    .optional()
    .describe('Search radius in meters. Must be 800, 1500, or 3000.'),
  parcelId: z
    .string()
    .optional()
    .describe('Optional parcel identifier or ERF number for audit and tenant cache keying.'),
  categories: z
    .array(
      z.enum([
        'education',
        'healthcare',
        'public_transport',
        'parks',
        'shopping',
        'food',
        'government',
        'recreation',
        'emergency_services',
      ])
    )
    .optional()
    .describe('Optional subset of amenity categories to evaluate.'),
});

export const taxUdzSimulatorInputSchema = z.object({
  capexZar: z
    .number()
    .finite()
    .positive()
    .describe('Qualifying capital expenditure in South African Rand (ZAR).'),
  projectType: z
    .enum(['refurbishment', 'new_erection', 'low_cost_residential'])
    .describe('Development project classification under Section 13quad.'),
  acquisitionMode: z
    .enum(['direct_cost', 'developer_new', 'developer_refurb'])
    .optional()
    .describe('Optional Section 13quad(3) acquisition mode.'),
  coord: lngLatSchema
    .optional()
    .describe('Coordinates as [longitude, latitude] in EPSG:4326.'),
  marginalTaxRatePercent: z
    .number()
    .finite()
    .min(0)
    .max(100)
    .optional()
    .describe('Investor marginal tax rate percent (default 27% corporate).'),
  discountRatePercent: z
    .number()
    .finite()
    .min(0)
    .max(100)
    .optional()
    .describe('Discount rate percent for NPV calculation (default 10%).'),
  parcelId: z.string().optional().describe('Optional CapeWise parcel identifier.'),
  erfNumber: z.string().optional().describe('Optional Erf number.'),
});

export const evidenceCompileInputSchema = z.object({
  items: z.array(z.unknown()).describe('Evidence items collected from prior steps'),
  notes: z.string().optional().describe('Optional summary notes'),
});

export const cctComparablesInputSchema = z.object({
  center: lngLatSchema.describe('[lon, lat] EPSG:4326 WGS84 center point'),
  radiusMeters: z
    .number()
    .finite()
    .min(100)
    .max(10_000)
    .optional()
    .describe('Search radius in metres around the center point'),
  maxFeatures: z
    .number()
    .finite()
    .min(1)
    .max(50)
    .optional()
    .describe('Maximum number of comparable candidates to return'),
});

export const floodRiskInputSchema = z.object({
  center: lngLatSchema.describe('[lon, lat] EPSG:4326 WGS84 center point'),
  includeCoastalSetback: z
    .boolean()
    .optional()
    .describe('Include coastal setback (within 2 km of coast) in the assessment'),
});

export const developmentPrecedentInputSchema = z.object({
  erfNo: z.string().optional().describe('Parcel erf number (e.g. "20488-RE" or "1737")'),
  erfNumber: z.string().optional().describe('Alias for erfNo'),
  suburb: z
    .string()
    .optional()
    .describe('Official suburb name (e.g. "HUNTERS CREEK", "WOODSTOCK")'),
  parcelSg26: z.string().optional().describe('Optional 26-char SG code for provenance'),
});

export const heritageLookupInputSchema = z.object({
  center: lngLatSchema.describe('[lng, lat] EPSG:4326 center point'),
  yearBuilt: z
    .number()
    .finite()
    .optional()
    .describe('Optional user-supplied construction year for NHRA Section 34 review'),
  structureAgeYears: z
    .number()
    .finite()
    .min(0)
    .optional()
    .describe('Optional structure age in years'),
});

export const TOOL_INPUT_SCHEMAS: Readonly<Record<string, z.ZodObject<z.ZodRawShape>>> = {
  spatial_buffer: spatialBufferInputSchema,
  spatial_intersection: spatialIntersectionInputSchema,
  cct_parcels: cctParcelsInputSchema,
  cct_zoning: cctZoningInputSchema,
  cct_valuations: cctValuationsInputSchema,
  parcel_lookup: parcelLookupInputSchema,
  osm_query: osmQueryInputSchema,
  osm_geocoder: osmGeocoderInputSchema,
  stac_sentinel_ndvi: stacSentinelNdviInputSchema,
  env_solar: envSolarInputSchema,
  env_airquality: envAirQualityInputSchema,
  gemini_area_summary: geminiAreaSummaryInputSchema,
  neighborhood_profile: neighborhoodProfileInputSchema,
  tax_udz_simulator: taxUdzSimulatorInputSchema,
  evidence_compile: evidenceCompileInputSchema,
  cct_comparables: cctComparablesInputSchema,
  flood_risk: floodRiskInputSchema,
  development_precedent: developmentPrecedentInputSchema,
  heritage_lookup: heritageLookupInputSchema,
};

export function makeStaticPlanInputSchema(
  schema: z.ZodObject<z.ZodRawShape>
): z.ZodObject<z.ZodRawShape> {
  const staticShape: Record<string, z.ZodType> = {};
  for (const [key, fieldSchema] of Object.entries(schema.shape)) {
    staticShape[key] = z.union([fieldSchema as z.ZodType, stepReferenceSchema]);
  }
  return z.object(staticShape);
}

export const STATIC_TOOL_INPUT_SCHEMAS: Readonly<Record<string, z.ZodObject<z.ZodRawShape>>> =
  Object.fromEntries(
    Object.entries(TOOL_INPUT_SCHEMAS).map(([toolName, schema]) => [
      toolName,
      makeStaticPlanInputSchema(schema),
    ])
  );

export function toToolJsonSchema(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema, { unrepresentable: 'any' }) as Record<string, unknown>;
}

export function formatZodError(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
      return `${path}${issue.message}`;
    })
    .join('; ');
}
