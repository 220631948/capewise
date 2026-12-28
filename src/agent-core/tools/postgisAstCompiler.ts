/**
 * ============================================================
 * FILE: src/agent-core/tools/postgisAstCompiler.ts
 * PURPOSE:
 *   Typed Spatial Query AST validator and parameterized PostgreSQL/PostGIS
 *   compiler for read-only multi-criteria spatial queries. Translates a
 *   structured JSON AST into strictly allowlisted, parameterized SQL ($1, $2)
 *   so raw SQL from an LLM or caller never reaches PostgreSQL.
 *
 * RESPONSIBILITIES:
 *   - Enforce strict allowlists for target layers, projected columns,
 *     filterable columns, sortable columns, and comparison operators.
 *   - Validate all WGS84 EPSG:4326 coordinates against range bounds and
 *     Null-Island [0, 0] rejection using dagValidator.validateCoordinates.
 *   - Compile attribute filters, ST_DWithin geodesic/UTM proximity,
 *     ST_Intersects inclusion, and NOT EXISTS hazard layer exclusion
 *     into parameterized SELECT queries with bounded LIMIT (<= 200).
 *   - Enforce tenant isolation predicates on tenant-scoped tables as
 *     defense-in-depth alongside PostgreSQL RLS (app.tenant_id).
 *
 * ARCHITECTURE ROLE:
 *   Pure TypeScript compiler inside src/agent-core/tools/. Zero database,
 *   Express, or Firebase imports. Consumed by postgisSpatialQuery.ts and
 *   unit tests.
 *
 * KEY ELEMENTS:
 *   - ALLOWLISTED_SPATIAL_LAYERS, HAZARD_EXCLUSION_LAYERS
 *   - MAX_SPATIAL_QUERY_LIMIT (200), DEFAULT_SPATIAL_QUERY_LIMIT (50)
 *   - SpatialQueryAst, CompiledSpatialQuery, SpatialQueryCompileError
 *   - compileSpatialQueryAst(rawAst, tenantId)
 *
 * DEPENDENCIES:
 *   - ../planner/dagValidator (validateCoordinates)
 *
 * DATA FLOW:
 *   Input: Untrusted SpatialQueryAst JSON + verified tenantId
 *   Output: Parameterized SELECT SQL + bound parameter array + metadata
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial typed Spatial Query AST compiler for read-only PostGIS.
 *
 * AI AGENT NOTES:
 *   - Never interpolate untrusted identifiers or values into SQL strings.
 *   - Every identifier emitted in SQL must come from a static allowlist lookup
 *     guarded with Object.prototype.hasOwnProperty.call().
 *   - Never emit SELECT *; always project explicit allowlisted columns plus
 *     EPSG:4326 lng, lat, and GeoJSON geometry.
 * ============================================================
 */

import { validateCoordinates } from '../planner/dagValidator';

export type AllowlistedSpatialLayer =
  | 'properties'
  | 'planning_environmental_hazard_zones'
  | 'flood_zones'
  | 'property_observations';

export type AllowlistedHazardLayer =
  | 'planning_environmental_hazard_zones'
  | 'flood_zones';

export type SpatialFilterOperator =
  | '='
  | '!='
  | '<'
  | '<='
  | '>'
  | '>='
  | 'in'
  | 'not_in'
  | 'ilike'
  | 'is_null'
  | 'is_not_null';

export type SupportedSrid = 4326 | 32734;

export interface SpatialAttributeFilter {
  column: string;
  op: SpatialFilterOperator;
  value?: string | number | boolean | Array<string | number>;
}

export interface SpatialDWithinPredicate {
  type: 'dwithin';
  center: [number, number];
  distance_meters: number;
  srid?: SupportedSrid;
}

export interface SpatialIntersectsPredicate {
  type: 'intersects';
  geometry?: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: unknown;
  };
  bbox?: [number, number, number, number];
  layer?: AllowlistedSpatialLayer;
  layer_filters?: SpatialAttributeFilter[];
  srid?: SupportedSrid;
}

export interface SpatialExcludeLayerPredicate {
  type: 'exclude_layer';
  layer: AllowlistedHazardLayer;
  buffer_meters?: number;
  srid?: SupportedSrid;
  layer_filters?: SpatialAttributeFilter[];
}

export type SpatialPredicate =
  | SpatialDWithinPredicate
  | SpatialIntersectsPredicate
  | SpatialExcludeLayerPredicate;

export interface SpatialSortSpec {
  column: string;
  direction: 'asc' | 'desc';
}

export interface SpatialQueryAst {
  target_layer: AllowlistedSpatialLayer;
  filters?: SpatialAttributeFilter[];
  spatial_predicates?: SpatialPredicate[];
  sort?: SpatialSortSpec;
  limit?: number;
}

export interface CompiledSpatialQuery {
  sql: string;
  params: unknown[];
  targetLayer: AllowlistedSpatialLayer;
  limit: number;
  tenantScoped: boolean;
  referencedLayers: AllowlistedSpatialLayer[];
  excludedLayers: AllowlistedHazardLayer[];
}

export class SpatialQueryCompileError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'SpatialQueryCompileError';
    this.code = code;
  }
}

export const DEFAULT_SPATIAL_QUERY_LIMIT = 50;
export const MAX_SPATIAL_QUERY_LIMIT = 200;
export const MAX_SPATIAL_DISTANCE_METERS = 50_000;
export const MAX_FILTER_COUNT = 20;
export const MAX_PREDICATE_COUNT = 10;
export const MAX_IN_LIST_ITEMS = 25;

type ColumnKind = 'string' | 'number' | 'enum' | 'date';

interface ColumnSpec {
  sqlName: string;
  kind: ColumnKind;
  enumValues?: readonly string[];
  cast?: string;
}

interface LayerSpec {
  tableName: string;
  tenantColumn: string | null;
  geomColumn: string;
  columns: Record<string, ColumnSpec>;
  projectedColumns: readonly string[];
  defaultSortColumn: string;
}

const ZONING_ENUM_VALUES = [
  'RES',
  'COM',
  'MU',
  'IND',
  'GB1',
  'SR2-Commercial',
  'LI',
] as const;

const RISK_RATING_ENUM_VALUES = ['low', 'medium', 'high'] as const;

const LAYER_REGISTRY: Record<AllowlistedSpatialLayer, LayerSpec> = {
  properties: {
    tableName: 'public.properties',
    tenantColumn: 'user_id',
    geomColumn: 'geom',
    columns: {
      id: { sqlName: 'id', kind: 'number' },
      uuid: { sqlName: 'uuid', kind: 'string', cast: 'text' },
      erf_number: { sqlName: 'erf_number', kind: 'string' },
      zoning: {
        sqlName: 'zoning',
        kind: 'enum',
        enumValues: ZONING_ENUM_VALUES,
        cast: 'text',
      },
      current_valuation_zar: { sqlName: 'current_valuation_zar', kind: 'number' },
      created_at: { sqlName: 'created_at', kind: 'date' },
      updated_at: { sqlName: 'updated_at', kind: 'date' },
    },
    projectedColumns: [
      'id',
      'uuid',
      'erf_number',
      'zoning',
      'current_valuation_zar',
      'created_at',
      'updated_at',
    ],
    defaultSortColumn: 'id',
  },
  planning_environmental_hazard_zones: {
    tableName: 'public.planning_environmental_hazard_zones',
    tenantColumn: null,
    geomColumn: 'geom',
    columns: {
      id: { sqlName: 'id', kind: 'string' },
      hazard_type: { sqlName: 'hazard_type', kind: 'string' },
      recurrence_interval: { sqlName: 'recurrence_interval', kind: 'number' },
      watercourse_or_reach: { sqlName: 'watercourse_or_reach', kind: 'string' },
      source_authority: { sqlName: 'source_authority', kind: 'string' },
      gazette_ref: { sqlName: 'gazette_ref', kind: 'string' },
      regulatory_notice: { sqlName: 'regulatory_notice', kind: 'string' },
      effective_date: { sqlName: 'effective_date', kind: 'date' },
      source_url: { sqlName: 'source_url', kind: 'string' },
      retrieved_at: { sqlName: 'retrieved_at', kind: 'date' },
    },
    projectedColumns: [
      'id',
      'hazard_type',
      'recurrence_interval',
      'watercourse_or_reach',
      'source_authority',
      'gazette_ref',
      'regulatory_notice',
      'effective_date',
      'retrieved_at',
    ],
    defaultSortColumn: 'id',
  },
  flood_zones: {
    tableName: 'public.flood_zones',
    tenantColumn: null,
    geomColumn: 'geom',
    columns: {
      id: { sqlName: 'id', kind: 'number' },
      zone_name: { sqlName: 'zone_name', kind: 'string' },
      hazard_type: { sqlName: 'hazard_type', kind: 'string' },
      recurrence_interval: { sqlName: 'recurrence_interval', kind: 'number' },
      source_authority: { sqlName: 'source_authority', kind: 'string' },
      created_at: { sqlName: 'created_at', kind: 'date' },
    },
    projectedColumns: [
      'id',
      'zone_name',
      'hazard_type',
      'recurrence_interval',
      'source_authority',
      'created_at',
    ],
    defaultSortColumn: 'id',
  },
  property_observations: {
    tableName: 'public.property_observations',
    tenantColumn: 'user_id',
    geomColumn: 'geom',
    columns: {
      id: { sqlName: 'id', kind: 'number' },
      property_id: { sqlName: 'property_id', kind: 'number' },
      observation_text: { sqlName: 'observation_text', kind: 'string' },
      risk_rating: {
        sqlName: 'risk_rating',
        kind: 'enum',
        enumValues: RISK_RATING_ENUM_VALUES,
        cast: 'text',
      },
      created_at: { sqlName: 'created_at', kind: 'date' },
    },
    projectedColumns: [
      'id',
      'property_id',
      'observation_text',
      'risk_rating',
      'created_at',
    ],
    defaultSortColumn: 'id',
  },
};

export const ALLOWLISTED_SPATIAL_LAYERS: readonly AllowlistedSpatialLayer[] = [
  'properties',
  'planning_environmental_hazard_zones',
  'flood_zones',
  'property_observations',
];

export const ALLOWLISTED_HAZARD_LAYERS: readonly AllowlistedHazardLayer[] = [
  'planning_environmental_hazard_zones',
  'flood_zones',
];

const HAZARD_LAYER_SET: ReadonlySet<string> = new Set(ALLOWLISTED_HAZARD_LAYERS);

const COMPARISON_OPERATORS: Readonly<Record<string, string>> = {
  '=': '=',
  '!=': '!=',
  '<': '<',
  '<=': '<=',
  '>': '>',
  '>=': '>=',
};

const VALID_OPERATORS: ReadonlySet<string> = new Set<SpatialFilterOperator>([
  '=',
  '!=',
  '<',
  '<=',
  '>',
  '>=',
  'in',
  'not_in',
  'ilike',
  'is_null',
  'is_not_null',
]);

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function resolveLayerSpec(layerName: unknown): {
  name: AllowlistedSpatialLayer;
  spec: LayerSpec;
} {
  if (typeof layerName !== 'string' || !hasOwn(LAYER_REGISTRY, layerName)) {
    throw new SpatialQueryCompileError(
      'INVALID_TARGET_LAYER',
      `Target layer "${String(layerName)}" is not in the allowlisted PostGIS spatial layers.`
    );
  }
  const name = layerName as AllowlistedSpatialLayer;
  return { name, spec: LAYER_REGISTRY[name] };
}

function resolveColumnSpec(layer: LayerSpec, columnName: unknown): ColumnSpec {
  if (typeof columnName !== 'string' || !hasOwn(layer.columns, columnName)) {
    throw new SpatialQueryCompileError(
      'INVALID_COLUMN',
      `Column "${String(columnName)}" is not allowlisted for table ${layer.tableName}.`
    );
  }
  return layer.columns[columnName];
}

function resolveSrid(rawSrid: unknown): SupportedSrid {
  if (rawSrid === undefined || rawSrid === null) return 4326;
  if (rawSrid === 4326 || rawSrid === 32734) return rawSrid;
  throw new SpatialQueryCompileError(
    'INVALID_SRID',
    `Unsupported SRID "${String(rawSrid)}". Supported SRIDs are 4326 (WGS84) and 32734 (UTM Zone 34S).`
  );
}

function assertValidCoordPair(coord: unknown, label: string): [number, number] {
  if (!Array.isArray(coord) || coord.length !== 2) {
    throw new SpatialQueryCompileError(
      'INVALID_COORDINATES',
      `${label} must be an [lng, lat] numeric coordinate pair.`
    );
  }
  const [lng, lat] = coord;
  if (typeof lng !== 'number' || typeof lat !== 'number') {
    throw new SpatialQueryCompileError(
      'INVALID_COORDINATES',
      `${label} coordinates must be numbers.`
    );
  }
  const err = validateCoordinates(lng, lat);
  if (err) {
    throw new SpatialQueryCompileError('INVALID_COORDINATES', `${label}: ${err}`);
  }
  return [lng, lat];
}

function validatePolygonCoordinates(rawGeom: unknown): {
  type: 'Polygon' | 'MultiPolygon';
  coordinates: unknown;
} {
  if (!rawGeom || typeof rawGeom !== 'object' || Array.isArray(rawGeom)) {
    throw new SpatialQueryCompileError(
      'INVALID_GEOMETRY',
      'intersects.geometry must be a GeoJSON Polygon or MultiPolygon object.'
    );
  }
  const geom = rawGeom as Record<string, unknown>;
  if (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon') {
    throw new SpatialQueryCompileError(
      'INVALID_GEOMETRY',
      `Unsupported geometry type "${String(geom.type)}". Only Polygon and MultiPolygon are allowed.`
    );
  }
  if (!Array.isArray(geom.coordinates) || geom.coordinates.length === 0) {
    throw new SpatialQueryCompileError(
      'INVALID_GEOMETRY',
      'intersects.geometry.coordinates must be a non-empty array.'
    );
  }

  let vertexCount = 0;
  const validateRing = (ring: unknown) => {
    if (!Array.isArray(ring) || ring.length < 4) {
      throw new SpatialQueryCompileError(
        'INVALID_GEOMETRY',
        'Polygon linear rings must contain at least 4 positions.'
      );
    }
    for (const pos of ring) {
      vertexCount += 1;
      if (vertexCount > 1000) {
        throw new SpatialQueryCompileError(
          'INVALID_GEOMETRY',
          'Polygon geometry exceeds maximum allowed vertex count (1000).'
        );
      }
      assertValidCoordPair(pos, 'intersects.geometry vertex');
    }
  };

  if (geom.type === 'Polygon') {
    for (const ring of geom.coordinates) {
      validateRing(ring);
    }
  } else {
    for (const poly of geom.coordinates) {
      if (!Array.isArray(poly) || poly.length === 0) {
        throw new SpatialQueryCompileError(
          'INVALID_GEOMETRY',
          'MultiPolygon entries must be non-empty polygon ring arrays.'
        );
      }
      for (const ring of poly) {
        validateRing(ring);
      }
    }
  }

  return {
    type: geom.type,
    coordinates: geom.coordinates,
  };
}

function validateFilterScalar(col: ColumnSpec, raw: unknown): string | number {
  if (col.kind === 'number') {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      throw new SpatialQueryCompileError(
        'INVALID_FILTER_VALUE',
        `Column "${col.sqlName}" requires a finite numeric filter value.`
      );
    }
    return raw;
  }

  if (col.kind === 'enum') {
    if (typeof raw !== 'string') {
      throw new SpatialQueryCompileError(
        'INVALID_FILTER_VALUE',
        `Column "${col.sqlName}" requires a string enum value.`
      );
    }
    if (col.enumValues && !col.enumValues.includes(raw)) {
      throw new SpatialQueryCompileError(
        'INVALID_FILTER_VALUE',
        `Value "${raw}" is not valid for column "${col.sqlName}". Allowed: ${col.enumValues.join(', ')}.`
      );
    }
    return raw;
  }

  if (col.kind === 'date') {
    if (typeof raw !== 'string' || Number.isNaN(Date.parse(raw))) {
      throw new SpatialQueryCompileError(
        'INVALID_FILTER_VALUE',
        `Column "${col.sqlName}" requires a valid ISO-8601 date string.`
      );
    }
    return raw;
  }

  if (typeof raw !== 'string' || raw.length > 256) {
    throw new SpatialQueryCompileError(
      'INVALID_FILTER_VALUE',
      `Column "${col.sqlName}" requires a string value (<= 256 chars).`
    );
  }
  return raw;
}

function compileAttributeFilter(
  filter: unknown,
  layer: LayerSpec,
  alias: string,
  addParam: (value: unknown) => string
): string {
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) {
    throw new SpatialQueryCompileError(
      'INVALID_FILTER',
      'Each attribute filter must be an object with column and op.'
    );
  }
  const f = filter as Record<string, unknown>;
  const col = resolveColumnSpec(layer, f.column);

  if (typeof f.op !== 'string' || !VALID_OPERATORS.has(f.op)) {
    throw new SpatialQueryCompileError(
      'INVALID_OPERATOR',
      `Operator "${String(f.op)}" is not allowed.`
    );
  }
  const op = f.op as SpatialFilterOperator;
  const lhs = col.cast ? `${alias}.${col.sqlName}::${col.cast}` : `${alias}.${col.sqlName}`;

  if (op === 'is_null') {
    return `${alias}.${col.sqlName} IS NULL`;
  }
  if (op === 'is_not_null') {
    return `${alias}.${col.sqlName} IS NOT NULL`;
  }

  if (op === 'in' || op === 'not_in') {
    if (!Array.isArray(f.value) || f.value.length === 0) {
      throw new SpatialQueryCompileError(
        'INVALID_FILTER_VALUE',
        `Operator "${op}" on column "${col.sqlName}" requires a non-empty array.`
      );
    }
    if (f.value.length > MAX_IN_LIST_ITEMS) {
      throw new SpatialQueryCompileError(
        'INVALID_FILTER_VALUE',
        `Operator "${op}" exceeds max list size (${MAX_IN_LIST_ITEMS}).`
      );
    }
    const placeholders = f.value.map((item) => addParam(validateFilterScalar(col, item)));
    const keyword = op === 'in' ? 'IN' : 'NOT IN';
    return `${lhs} ${keyword} (${placeholders.join(', ')})`;
  }

  if (op === 'ilike') {
    if (col.kind !== 'string' && col.kind !== 'enum') {
      throw new SpatialQueryCompileError(
        'INVALID_OPERATOR',
        `Operator "ilike" is only allowed on string or enum columns, not "${col.sqlName}".`
      );
    }
    if (typeof f.value !== 'string' || f.value.length === 0 || f.value.length > 256) {
      throw new SpatialQueryCompileError(
        'INVALID_FILTER_VALUE',
        `Operator "ilike" on "${col.sqlName}" requires a non-empty string (<= 256 chars).`
      );
    }
    const placeholder = addParam(f.value);
    return `${lhs} ILIKE ${placeholder}`;
  }

  const sqlOp = COMPARISON_OPERATORS[op];
  if (!sqlOp) {
    throw new SpatialQueryCompileError(
      'INVALID_OPERATOR',
      `Operator "${op}" is not supported.`
    );
  }
  if ((op === '<' || op === '<=' || op === '>' || op === '>=') && col.kind !== 'number' && col.kind !== 'date') {
    throw new SpatialQueryCompileError(
      'INVALID_OPERATOR',
      `Range operator "${op}" is only allowed on numeric or date columns, not "${col.sqlName}".`
    );
  }

  const scalar = validateFilterScalar(col, f.value);
  const placeholder = addParam(scalar);
  return `${lhs} ${sqlOp} ${placeholder}`;
}

export function compileSpatialQueryAst(
  rawAst: unknown,
  tenantId: string
): CompiledSpatialQuery {
  if (!tenantId || typeof tenantId !== 'string' || tenantId.trim().length === 0) {
    throw new SpatialQueryCompileError(
      'MISSING_TENANT_ID',
      'A non-empty tenantId is required to compile a tenant-scoped spatial query.'
    );
  }

  if (!rawAst || typeof rawAst !== 'object' || Array.isArray(rawAst)) {
    throw new SpatialQueryCompileError(
      'INVALID_AST',
      'Spatial query AST must be a non-null JSON object.'
    );
  }

  const ast = rawAst as Record<string, unknown>;
  const { name: targetLayer, spec: targetSpec } = resolveLayerSpec(ast.target_layer);

  // Validate bounded limit
  let limit = DEFAULT_SPATIAL_QUERY_LIMIT;
  if (ast.limit !== undefined && ast.limit !== null) {
    if (typeof ast.limit !== 'number' || !Number.isFinite(ast.limit) || !Number.isInteger(ast.limit)) {
      throw new SpatialQueryCompileError(
        'INVALID_LIMIT',
        'limit must be a finite integer.'
      );
    }
    if (ast.limit < 1) {
      throw new SpatialQueryCompileError(
        'INVALID_LIMIT',
        'limit must be at least 1.'
      );
    }
    limit = Math.min(ast.limit, MAX_SPATIAL_QUERY_LIMIT);
  }

  const params: unknown[] = [];
  const addParam = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };

  const whereClauses: string[] = [];
  const referencedLayers = new Set<AllowlistedSpatialLayer>([targetLayer]);
  const excludedLayers = new Set<AllowlistedHazardLayer>();

  // Defense-in-depth tenant filter (in addition to PostgreSQL RLS via app.tenant_id)
  if (targetSpec.tenantColumn) {
    const tenantPlaceholder = addParam(tenantId.trim());
    whereClauses.push(`t.${targetSpec.tenantColumn} = ${tenantPlaceholder}`);
  }

  // Compile attribute filters
  if (ast.filters !== undefined && ast.filters !== null) {
    if (!Array.isArray(ast.filters)) {
      throw new SpatialQueryCompileError(
        'INVALID_FILTERS',
        'filters must be an array of attribute filter objects.'
      );
    }
    if (ast.filters.length > MAX_FILTER_COUNT) {
      throw new SpatialQueryCompileError(
        'TOO_MANY_FILTERS',
        `filters exceeds maximum allowed count (${MAX_FILTER_COUNT}).`
      );
    }
    for (const filter of ast.filters) {
      whereClauses.push(compileAttributeFilter(filter, targetSpec, 't', addParam));
    }
  }

  // Compile spatial predicates
  if (ast.spatial_predicates !== undefined && ast.spatial_predicates !== null) {
    if (!Array.isArray(ast.spatial_predicates)) {
      throw new SpatialQueryCompileError(
        'INVALID_SPATIAL_PREDICATES',
        'spatial_predicates must be an array of spatial predicate objects.'
      );
    }
    if (ast.spatial_predicates.length > MAX_PREDICATE_COUNT) {
      throw new SpatialQueryCompileError(
        'TOO_MANY_PREDICATES',
        `spatial_predicates exceeds maximum allowed count (${MAX_PREDICATE_COUNT}).`
      );
    }

    let subAliasIndex = 0;
    for (const rawPred of ast.spatial_predicates) {
      if (!rawPred || typeof rawPred !== 'object' || Array.isArray(rawPred)) {
        throw new SpatialQueryCompileError(
          'INVALID_SPATIAL_PREDICATE',
          'Each spatial predicate must be an object with a valid type.'
        );
      }
      const pred = rawPred as Record<string, unknown>;
      const predType = pred.type;

      if (predType === 'dwithin') {
        const [lng, lat] = assertValidCoordPair(pred.center, 'dwithin.center');
        const dist = pred.distance_meters;
        if (
          typeof dist !== 'number' ||
          !Number.isFinite(dist) ||
          dist <= 0 ||
          dist > MAX_SPATIAL_DISTANCE_METERS
        ) {
          throw new SpatialQueryCompileError(
            'INVALID_DISTANCE',
            `dwithin.distance_meters must be > 0 and <= ${MAX_SPATIAL_DISTANCE_METERS}.`
          );
        }
        const srid = resolveSrid(pred.srid);
        const lngParam = addParam(lng);
        const latParam = addParam(lat);
        const distParam = addParam(dist);

        if (srid === 32734) {
          whereClauses.push(
            `ST_DWithin(ST_Transform(t.${targetSpec.geomColumn}, 32734), ST_Transform(ST_SetSRID(ST_MakePoint(${lngParam}, ${latParam}), 4326), 32734), ${distParam})`
          );
        } else {
          whereClauses.push(
            `ST_DWithin(t.${targetSpec.geomColumn}::geography, ST_SetSRID(ST_MakePoint(${lngParam}, ${latParam}), 4326)::geography, ${distParam})`
          );
        }
      } else if (predType === 'intersects') {
        const srid = resolveSrid(pred.srid);
        const hasGeom = pred.geometry !== undefined && pred.geometry !== null;
        const hasBbox = pred.bbox !== undefined && pred.bbox !== null;
        const hasLayer = pred.layer !== undefined && pred.layer !== null;
        const modeCount = Number(hasGeom) + Number(hasBbox) + Number(hasLayer);

        if (modeCount !== 1) {
          throw new SpatialQueryCompileError(
            'INVALID_INTERSECTS',
            'intersects predicate must specify exactly one of: geometry, bbox, or layer.'
          );
        }

        if (hasGeom) {
          const validGeom = validatePolygonCoordinates(pred.geometry);
          const geoJsonParam = addParam(JSON.stringify(validGeom));
          if (srid === 32734) {
            whereClauses.push(
              `ST_Intersects(ST_Transform(t.${targetSpec.geomColumn}, 32734), ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(${geoJsonParam}), 4326), 32734))`
            );
          } else {
            whereClauses.push(
              `ST_Intersects(t.${targetSpec.geomColumn}, ST_SetSRID(ST_GeomFromGeoJSON(${geoJsonParam}), 4326))`
            );
          }
        } else if (hasBbox) {
          if (!Array.isArray(pred.bbox) || pred.bbox.length !== 4) {
            throw new SpatialQueryCompileError(
              'INVALID_BBOX',
              'intersects.bbox must be [minLng, minLat, maxLng, maxLat].'
            );
          }
          const [minLng, minLat, maxLng, maxLat] = pred.bbox;
          assertValidCoordPair([minLng, minLat], 'intersects.bbox min corner');
          assertValidCoordPair([maxLng, maxLat], 'intersects.bbox max corner');
          if (minLng >= maxLng || minLat >= maxLat) {
            throw new SpatialQueryCompileError(
              'INVALID_BBOX',
              'intersects.bbox requires minLng < maxLng and minLat < maxLat.'
            );
          }
          const p1 = addParam(minLng);
          const p2 = addParam(minLat);
          const p3 = addParam(maxLng);
          const p4 = addParam(maxLat);
          if (srid === 32734) {
            whereClauses.push(
              `ST_Intersects(ST_Transform(t.${targetSpec.geomColumn}, 32734), ST_Transform(ST_MakeEnvelope(${p1}, ${p2}, ${p3}, ${p4}, 4326), 32734))`
            );
          } else {
            whereClauses.push(
              `ST_Intersects(t.${targetSpec.geomColumn}, ST_MakeEnvelope(${p1}, ${p2}, ${p3}, ${p4}, 4326))`
            );
          }
        } else {
          const { name: refName, spec: refSpec } = resolveLayerSpec(pred.layer);
          referencedLayers.add(refName);
          subAliasIndex += 1;
          const subAlias = `s${subAliasIndex}`;
          const subWhere: string[] = [];

          if (srid === 32734) {
            subWhere.push(
              `ST_Intersects(ST_Transform(t.${targetSpec.geomColumn}, 32734), ST_Transform(${subAlias}.${refSpec.geomColumn}, 32734))`
            );
          } else {
            subWhere.push(`ST_Intersects(t.${targetSpec.geomColumn}, ${subAlias}.${refSpec.geomColumn})`);
          }

          if (refSpec.tenantColumn) {
            const tenantParam = addParam(tenantId.trim());
            subWhere.push(`${subAlias}.${refSpec.tenantColumn} = ${tenantParam}`);
          }

          if (pred.layer_filters !== undefined && pred.layer_filters !== null) {
            if (!Array.isArray(pred.layer_filters)) {
              throw new SpatialQueryCompileError(
                'INVALID_FILTERS',
                'intersects.layer_filters must be an array.'
              );
            }
            for (const lf of pred.layer_filters) {
              subWhere.push(compileAttributeFilter(lf, refSpec, subAlias, addParam));
            }
          }

          whereClauses.push(
            `EXISTS (SELECT 1 FROM ${refSpec.tableName} ${subAlias} WHERE ${subWhere.join(' AND ')})`
          );
        }
      } else if (predType === 'exclude_layer') {
        if (typeof pred.layer !== 'string' || !HAZARD_LAYER_SET.has(pred.layer)) {
          throw new SpatialQueryCompileError(
            'INVALID_HAZARD_LAYER',
            `Hazard exclusion layer "${String(pred.layer)}" is not allowlisted. Allowed: ${ALLOWLISTED_HAZARD_LAYERS.join(', ')}.`
          );
        }
        const hazardLayer = pred.layer as AllowlistedHazardLayer;
        const hazardSpec = LAYER_REGISTRY[hazardLayer];
        referencedLayers.add(hazardLayer);
        excludedLayers.add(hazardLayer);

        const srid = resolveSrid(pred.srid);
        let bufferMeters = 0;
        if (pred.buffer_meters !== undefined && pred.buffer_meters !== null) {
          if (
            typeof pred.buffer_meters !== 'number' ||
            !Number.isFinite(pred.buffer_meters) ||
            pred.buffer_meters < 0 ||
            pred.buffer_meters > MAX_SPATIAL_DISTANCE_METERS
          ) {
            throw new SpatialQueryCompileError(
              'INVALID_DISTANCE',
              `exclude_layer.buffer_meters must be >= 0 and <= ${MAX_SPATIAL_DISTANCE_METERS}.`
            );
          }
          bufferMeters = pred.buffer_meters;
        }

        subAliasIndex += 1;
        const hAlias = `h${subAliasIndex}`;
        const subWhere: string[] = [];

        if (bufferMeters > 0) {
          const bufParam = addParam(bufferMeters);
          if (srid === 32734) {
            subWhere.push(
              `ST_DWithin(ST_Transform(t.${targetSpec.geomColumn}, 32734), ST_Transform(${hAlias}.${hazardSpec.geomColumn}, 32734), ${bufParam})`
            );
          } else {
            subWhere.push(
              `ST_DWithin(t.${targetSpec.geomColumn}::geography, ${hAlias}.${hazardSpec.geomColumn}::geography, ${bufParam})`
            );
          }
        } else if (srid === 32734) {
          subWhere.push(
            `ST_Intersects(ST_Transform(t.${targetSpec.geomColumn}, 32734), ST_Transform(${hAlias}.${hazardSpec.geomColumn}, 32734))`
          );
        } else {
          subWhere.push(`ST_Intersects(t.${targetSpec.geomColumn}, ${hAlias}.${hazardSpec.geomColumn})`);
        }

        if (pred.layer_filters !== undefined && pred.layer_filters !== null) {
          if (!Array.isArray(pred.layer_filters)) {
            throw new SpatialQueryCompileError(
              'INVALID_FILTERS',
              'exclude_layer.layer_filters must be an array.'
            );
          }
          if (pred.layer_filters.length > MAX_FILTER_COUNT) {
            throw new SpatialQueryCompileError(
              'TOO_MANY_FILTERS',
              `exclude_layer.layer_filters exceeds maximum allowed count (${MAX_FILTER_COUNT}).`
            );
          }
          for (const lf of pred.layer_filters) {
            subWhere.push(compileAttributeFilter(lf, hazardSpec, hAlias, addParam));
          }
        }

        whereClauses.push(
          `NOT EXISTS (SELECT 1 FROM ${hazardSpec.tableName} ${hAlias} WHERE ${subWhere.join(' AND ')})`
        );
      } else {
        throw new SpatialQueryCompileError(
          'INVALID_SPATIAL_PREDICATE',
          `Unsupported spatial predicate type "${String(predType)}". Allowed: dwithin, intersects, exclude_layer.`
        );
      }
    }
  }

  // Compile ORDER BY
  let orderColumn = targetSpec.defaultSortColumn;
  let orderDir: 'ASC' | 'DESC' = 'ASC';
  if (ast.sort !== undefined && ast.sort !== null) {
    if (typeof ast.sort !== 'object' || Array.isArray(ast.sort)) {
      throw new SpatialQueryCompileError(
        'INVALID_SORT',
        'sort must be an object with column and direction ("asc" | "desc").'
      );
    }
    const sortObj = ast.sort as Record<string, unknown>;
    const sortCol = resolveColumnSpec(targetSpec, sortObj.column);
    orderColumn = sortCol.sqlName;
    if (sortObj.direction !== 'asc' && sortObj.direction !== 'desc') {
      throw new SpatialQueryCompileError(
        'INVALID_SORT',
        `sort.direction must be "asc" or "desc", got "${String(sortObj.direction)}".`
      );
    }
    orderDir = sortObj.direction === 'desc' ? 'DESC' : 'ASC';
  }

  // Explicit column projection + EPSG:4326 centroid [lng, lat] & GeoJSON geometry (never SELECT *)
  const selectParts = [
    ...targetSpec.projectedColumns.map((colKey) => {
      const col = targetSpec.columns[colKey];
      return col.cast ? `t.${col.sqlName}::${col.cast} AS ${col.sqlName}` : `t.${col.sqlName}`;
    }),
    `ST_X(ST_Centroid(ST_Transform(t.${targetSpec.geomColumn}, 4326))) AS lng`,
    `ST_Y(ST_Centroid(ST_Transform(t.${targetSpec.geomColumn}, 4326))) AS lat`,
    `ST_AsGeoJSON(ST_Transform(t.${targetSpec.geomColumn}, 4326))::jsonb AS geometry`,
  ];

  const limitParam = addParam(limit);
  const whereSql = whereClauses.length > 0 ? ` WHERE ${whereClauses.join(' AND ')}` : '';
  const sql = `SELECT ${selectParts.join(', ')} FROM ${targetSpec.tableName} t${whereSql} ORDER BY t.${orderColumn} ${orderDir} LIMIT ${limitParam}`;

  return {
    sql,
    params,
    targetLayer,
    limit,
    tenantScoped: targetSpec.tenantColumn !== null,
    referencedLayers: Array.from(referencedLayers),
    excludedLayers: Array.from(excludedLayers),
  };
}
