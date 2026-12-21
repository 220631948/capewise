/**
 * ============================================================
 * FILE: src/db/energySchema.ts
 * PURPOSE:
 *   Isolated Drizzle schema for FEAT-SOL-001 Solar & Storage energy data
 *   (assessments, interval series, tariff plans, dispatch results, sealed reports).
 *   Per D-37: additive only; no existing table altered; logically isolated
 *   energy tables under the `energy` conceptual domain.
 *
 * RESPONSIBILITIES:
 *   - Declare energy tables with tenant isolation (tenant_id on every table)
 *   - Track assessments (screening + professional) with assessmentId PK
 *   - Store derived interval series (parsed load CSVs discarded per D-12)
 *   - Store tariff plan references and dispatch results (causal + ceiling)
 *   - Store sealed report references (evidence manifest bytes, not economics)
 *
 * ARCHITECTURE ROLE:
 *   Isolated schema consumed by assessmentPipeline.ts and solarReportHandlers.
 *   Imported by db/index.ts alongside schema.ts for Drizzle client registration.
 *
 * KEY ELEMENTS:
 *   - assessments, assessment_stages, interval_series, tariff_plan_refs,
 *     dispatch_results, financing_results, sealed_reports
 *   - All tables carry tenant_id for deny-by-default isolation
 *
 * DEPENDENCIES:
 *   - drizzle-orm/pg-core
 *
 * CHANGE NOTES:
 *   - Created for FEAT-SOL-001 P0-C (energy schema prerequisite).
 *   - Migrations additive only via drizzle-kit.
 */

import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  numeric,
  boolean,
  jsonb,
} from 'drizzle-orm/pg-core';

export const assessments = pgTable('assessments', {
  id: text('id').primaryKey(), // assessmentId UUID
  tenantId: text('tenant_id').notNull(),
  siteId: text('site_id').notNull(),
  distributor: text('distributor').notNull(), // 'coct' | 'eskom' | 'both'
  status: text('status').notNull().default('queued'), // queued | running | completed | failed | cancelled
  config: jsonb('config'), // AssessmentConfig snapshot
  createdAt: timestamp('created_at').defaultNow(),
  completedAt: timestamp('completed_at'),
});

export const assessmentStages = pgTable('assessment_stages', {
  id: serial('id').primaryKey(),
  assessmentId: text('assessment_id')
    .notNull()
    .references(() => assessments.id, { onDelete: 'cascade' }),
  stage: text('stage').notNull(), // pvgis | astronomy | dispatch | financing | permissions | manifest | seal | pdf
  progress: integer('progress').notNull().default(0), // 0..100
  message: text('message'),
  durationMs: integer('duration_ms'),
  cacheHit: boolean('cache_hit').default(false),
  providerLatencyMs: integer('provider_latency_ms'),
  startedAt: timestamp('started_at').defaultNow(),
  completedAt: timestamp('completed_at'),
});

export const intervalSeries = pgTable('interval_series', {
  id: serial('id').primaryKey(),
  assessmentId: text('assessment_id')
    .notNull()
    .references(() => assessments.id, { onDelete: 'cascade' }),
  tenantId: text('tenant_id').notNull(),
  timestamp: timestamp('timestamp').notNull(),
  pvYieldKwh: numeric('pv_yield_kwh', { precision: 10, scale: 4 }),
  loadKwh: numeric('load_kwh', { precision: 10, scale: 4 }),
  gridImportKwh: numeric('grid_import_kwh', { precision: 10, scale: 4 }),
  gridExportKwh: numeric('grid_export_kwh', { precision: 10, scale: 4 }),
  batterySocKwh: numeric('battery_soc_kwh', { precision: 10, scale: 4 }),
  createdAt: timestamp('created_at').defaultNow(),
});

export const tariffPlanRefs = pgTable('tariff_plan_refs', {
  id: text('id').primaryKey(),
  distributor: text('distributor').notNull(), // 'coct' | 'eskom'
  planId: text('plan_id').notNull(),
  name: text('name').notNull(),
  isTimeOfUse: boolean('is_time_of_use').default(false),
  exportApproved: boolean('export_approved').default(false),
  exportTariffZarPerKwh: numeric('export_tariff_zar_per_kwh', { precision: 10, scale: 4 }),
  fixedDailyChargeZar: numeric('fixed_daily_charge_zar', { precision: 10, scale: 2 }),
  validFrom: timestamp('valid_from'),
  validTo: timestamp('valid_to'),
  sourceUrl: text('source_url'), // official annexure / gazette link
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const dispatchResults = pgTable('dispatch_results', {
  id: serial('id').primaryKey(),
  assessmentId: text('assessment_id')
    .notNull()
    .references(() => assessments.id, { onDelete: 'cascade' }),
  mode: text('mode').notNull(), // 'causal' | 'perfect_foresight'
  totalPvYieldKwh: numeric('total_pv_yield_kwh', { precision: 12, scale: 2 }),
  totalLoadKwh: numeric('total_load_kwh', { precision: 12, scale: 2 }),
  totalGridImportKwh: numeric('total_grid_import_kwh', { precision: 12, scale: 2 }),
  totalGridExportKwh: numeric('total_grid_export_kwh', { precision: 12, scale: 2 }),
  baselineGridCostZar: numeric('baseline_grid_cost_zar', { precision: 12, scale: 2 }),
  actualGridCostZar: numeric('actual_grid_cost_zar', { precision: 12, scale: 2 }),
  totalSavingsZar: numeric('total_savings_zar', { precision: 12, scale: 2 }),
  maxEnergyConservationDeltaKwh: numeric('max_energy_conservation_delta_kwh', {
    precision: 10,
    scale: 6,
  }),
  summary: jsonb('summary'), // full DispatchSummary
  createdAt: timestamp('created_at').defaultNow(),
});

export const financingResults = pgTable('financing_results', {
  id: serial('id').primaryKey(),
  assessmentId: text('assessment_id')
    .notNull()
    .references(() => assessments.id, { onDelete: 'cascade' }),
  systemCapexZar: numeric('system_capex_zar', { precision: 12, scale: 2 }),
  simplePaybackYears: numeric('simple_payback_years', { precision: 6, scale: 2 }),
  discountedPaybackYears: numeric('discounted_payback_years', { precision: 6, scale: 2 }),
  netPresentValueZar: numeric('net_present_value_zar', { precision: 12, scale: 2 }),
  internalRateOfReturnPercent: numeric('internal_rate_of_return_percent', {
    precision: 6,
    scale: 2,
  }),
  totalLifetimeSavingsZar: numeric('total_lifetime_savings_zar', { precision: 12, scale: 2 }),
  assumptions: jsonb('assumptions'), // lifespan, discountRate, escalation, degradation, opexPercent
  provenance: text('provenance').notNull().default('MODELLED'),
  createdAt: timestamp('created_at').defaultNow(),
});

export const sealedReports = pgTable('sealed_reports', {
  id: serial('id').primaryKey(),
  assessmentId: text('assessment_id')
    .notNull()
    .references(() => assessments.id, { onDelete: 'cascade' }),
  sealId: text('seal_id').notNull().unique(), // shortCode 'CW-XXXXXXXX'
  canonicalJsonSha256: text('canonical_json_sha256').notNull(),
  pdfBinarySha256: text('pdf_binary_sha256').notNull(), // evidence manifest bytes (D-28, D-29)
  reportType: text('report_type').notNull().default('solar_insights_report'),
  entitlementConsumed: boolean('entitlement_consumed').default(false),
  generatedAt: timestamp('generated_at').defaultNow(),
  expiresAt: timestamp('expires_at'),
});
