#!/usr/bin/env tsx
/**
 * ============================================================
 * FILE: scripts/qa/check-coct-schema-drift.ts
 * PURPOSE:
 *   Optional live schema-drift probe for scheduled CI runs. Fetches the
 *   City of Cape Town `Property/FeatureServer/0?f=json` metadata endpoint,
 *   compares its live field list against `COCT_PROPERTY_BASELINE_FIELDS`,
 *   emits a structured JSON report, and exits non-zero when baseline fields
 *   are removed or metadata is unreachable.
 *
 * RESPONSIBILITIES:
 *   - Query live CoCT Property/FeatureServer/0?f=json with a bounded timeout
 *   - Report missing baseline fields and newly added upstream fields
 *   - Exit 0 when all baseline fields are present (even if new fields appear),
 *     exit 1 when baseline fields are missing or live metadata fails
 *
 * ARCHITECTURE ROLE:
 *   Standalone scheduled-CI drift monitor. Not invoked by offline unit tests.
 *
 * KEY ELEMENTS:
 *   - checkLiveCoctSchemaDrift(): reusable probe runner
 *
 * DEPENDENCIES:
 *   - src/server/gis/coctLayerSchemaRegistry.ts
 *
 * DATA FLOW:
 *   Input:  Live HTTPS GET to Property/FeatureServer/0?f=json
 *   Output: Structured JSON drift report on stdout + process exit code
 * ============================================================
 */

import {
  COCT_PROPERTY_BASELINE_FIELDS,
  COCT_PROPERTY_LAYER_URL,
  createCoctLayerSchemaRegistry,
} from '../../src/server/gis/coctLayerSchemaRegistry';

export async function checkLiveCoctSchemaDrift(options: { timeoutMs?: number } = {}): Promise<number> {
  const registry = createCoctLayerSchemaRegistry({
    layerUrl: COCT_PROPERTY_LAYER_URL,
    timeoutMs: options.timeoutMs ?? 8000,
    onTelemetry: () => {
      // Structured summary is printed below as a single JSON payload.
    },
  });

  const schema = await registry.getActiveSchema({ forceRefresh: true });
  const report = {
    checkedAt: new Date().toISOString(),
    layerUrl: schema.layerUrl,
    source: schema.source,
    baselineFieldCount: COCT_PROPERTY_BASELINE_FIELDS.length,
    liveFieldCount: schema.fields.size,
    missingBaselineFields: schema.missingBaselineFields,
    addedLiveFields: schema.addedLiveFields,
    status:
      schema.source !== 'live'
        ? 'unreachable'
        : schema.missingBaselineFields.length > 0
          ? 'breaking_drift'
          : schema.addedLiveFields.length > 0
            ? 'additive_drift'
            : 'clean',
  };

  console.log(JSON.stringify(report, null, 2));

  if (schema.source !== 'live' || schema.missingBaselineFields.length > 0) {
    return 1;
  }
  return 0;
}

const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] !== undefined &&
  process.argv[1].endsWith('check-coct-schema-drift.ts');

if (isDirectRun) {
  checkLiveCoctSchemaDrift()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error('[COCT_SCHEMA_DRIFT_CHECK] Unhandled error:', err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    });
}
