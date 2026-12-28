/**
 * ============================================================
 * FILE: src/db/postgisSchema.ts
 * PURPOSE:
 *   Drizzle ORM definitions for CapeWise's PostGIS spatial planning
 *   tables (properties, valuation_bands, property_observations,
 *   evidence) and custom enums, unifying them with the Drizzle
 *   migration stream alongside src/db/postgres-planning-schema.sql.
 *
 * RESPONSIBILITIES:
 *   - Declare PostGIS custom enums (zoning_code, risk_rating, valuation_tier)
 *   - Define properties, valuation_bands, property_observations, and evidence
 *     tables with SRID 4326 Point geometry columns and GIST spatial indexes
 *   - Mirror the DDL in src/db/postgres-planning-schema.sql so Drizzle Kit
 *     tracks both relational and PostGIS tables without schema drift
 *
 * ARCHITECTURE ROLE:
 *   Re-exported by src/db/schema.ts (and therefore src/db/allSchemas.ts)
 *   so drizzle-kit manages both relational and PostGIS tables while
 *   stored functions (compute_buffer, determine_zoning, risk_score) and
 *   extensions remain in versioned SQL migrations.
 *
 * KEY ELEMENTS:
 *   - zoningCodeEnum, riskRatingEnum, valuationTierEnum
 *   - properties, valuationBands, propertyObservations, evidence
 *   - GIST indexes: idx_properties_geom_gist, idx_property_observations_geom_gist
 *
 * DEPENDENCIES:
 *   - drizzle-orm/pg-core (pgTable, pgEnum, geometry, index, ...)
 *
 * DATA FLOW:
 *   Input: none (schema declarations only)
 *   Output: Drizzle table/enum definitions consumed by db/schema, db/index,
 *     drizzle-kit, and PostgisSpatialRepository
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to unify PostGIS planning tables with Drizzle ORM.
 *
 * AI AGENT NOTES:
 *   - All geometry columns use EPSG:4326 [lng, lat] tuple framing with GIST indexes.
 *   - Stored functions (compute_buffer, determine_zoning, risk_score) and RLS
 *     policies remain in src/db/postgres-planning-schema.sql.
 * ============================================================
 */
import {
  bigint,
  customType,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

function parseEwkbPointHex(hex: string): [number, number] | null {
  if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length < 42 || hex.length % 2 !== 0) {
    return null;
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  const view = new DataView(bytes.buffer);
  const littleEndian = bytes[0] === 1;
  const geomType = view.getUint32(1, littleEndian);
  const hasSrid = (geomType & 0x20000000) !== 0;
  const offset = hasSrid ? 9 : 5;
  if (bytes.length < offset + 16) return null;
  const lng = view.getFloat64(offset, littleEndian);
  const lat = view.getFloat64(offset + 8, littleEndian);
  return [lng, lat];
}

/**
 * Custom Drizzle column type for PostGIS `geometry(Point, 4326)`.
 * Preserves explicit SRID 4326 in DDL and serializes `[lng, lat]` tuples
 * as PostGIS EWKT `SRID=4326;POINT(lng lat)`.
 */
export const geometryPoint4326 = customType<{
  data: [number, number];
  driverData: string;
}>({
  dataType() {
    return 'geometry(Point, 4326)';
  },
  toDriver(value: [number, number]): string {
    return `SRID=4326;POINT(${value[0]} ${value[1]})`;
  },
  fromDriver(value: string): [number, number] {
    const wktMatch = /POINT\s*\(\s*([-+]?\d+(?:\.\d+)?)\s+([-+]?\d+(?:\.\d+)?)\s*\)/i.exec(value);
    if (wktMatch) {
      return [Number(wktMatch[1]), Number(wktMatch[2])];
    }
    const ewkbPoint = parseEwkbPointHex(value);
    if (ewkbPoint) {
      return ewkbPoint;
    }
    throw new Error(`Unsupported PostGIS Point value: ${value}`);
  },
});

export const zoningCodeEnum = pgEnum('zoning_code', [
  'RES',
  'COM',
  'MU',
  'IND',
  'GB1',
  'SR2-Commercial',
  'LI',
]);

export const riskRatingEnum = pgEnum('risk_rating', ['low', 'medium', 'high']);

export const valuationTierEnum = pgEnum('valuation_tier', ['A', 'B', 'C', 'D', 'E']);

export const properties = pgTable(
  'properties',
  {
    id: serial('id').primaryKey(),
    uuid: uuid('uuid').notNull().unique(),
    userId: text('user_id').notNull(),
    erfNumber: text('erf_number').notNull(),
    geom: geometryPoint4326('geom').notNull(),
    zoning: zoningCodeEnum('zoning').notNull(),
    currentValuationZar: bigint('current_valuation_zar', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_properties_geom_gist').using('gist', table.geom),
    index('idx_properties_user_id').on(table.userId),
    index('idx_properties_erf_number').on(table.erfNumber),
  ],
);

export const valuationBands = pgTable('valuation_bands', {
  id: serial('id').primaryKey(),
  minValZar: bigint('min_val_zar', { mode: 'number' }).notNull(),
  maxValZar: bigint('max_val_zar', { mode: 'number' }).notNull(),
  tier: valuationTierEnum('tier').notNull(),
  residentialRateFactor: numeric('residential_rate_factor', { precision: 6, scale: 4 }).notNull(),
  commercialRateFactor: numeric('commercial_rate_factor', { precision: 6, scale: 4 }).notNull(),
  rebatePercent: numeric('rebate_percent', { precision: 5, scale: 2 }).notNull(),
  fixedWaterZar: numeric('fixed_water_zar', { precision: 10, scale: 2 }).notNull(),
  fixedElectricityZar: numeric('fixed_electricity_zar', { precision: 10, scale: 2 }).notNull(),
  fixedRefuseZar: numeric('fixed_refuse_zar', { precision: 10, scale: 2 }).notNull(),
  description: text('description'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const propertyObservations = pgTable(
  'property_observations',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id').notNull(),
    propertyId: integer('property_id')
      .references(() => properties.id, { onDelete: 'cascade' })
      .notNull(),
    observationText: text('observation_text').notNull(),
    riskRating: riskRatingEnum('risk_rating').notNull(),
    geom: geometryPoint4326('geom'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_property_observations_geom_gist').using('gist', table.geom)],
);

export const evidence = pgTable(
  'evidence',
  {
    id: serial('id').primaryKey(),
    propertyId: integer('property_id').references(() => properties.id, { onDelete: 'set null' }),
    query: text('query').notNull(),
    inputsJson: jsonb('inputs_json').notNull(),
    outputsJson: jsonb('outputs_json').notNull(),
    origin: text('origin').notNull(),
    resultType: text('result_type').notNull(),
    provenance: text('provenance').notNull(),
    version: text('version').notNull().default('1.0.0'),
    tenantId: text('tenant_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_evidence_property_id').on(table.propertyId),
    index('idx_evidence_tenant_id').on(table.tenantId),
    index('idx_evidence_version').on(table.version),
    index('idx_evidence_tenant_result').on(table.tenantId, table.resultType),
  ],
);
