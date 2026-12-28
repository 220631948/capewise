/**
 * ============================================================
 * FILE: scripts/qa/verify-gis-upstream-schema.mjs
 * PURPOSE:
 *   Scheduled and CLI ArcGIS `?f=json` schema drift detector for wired
 *   City of Cape Town (CoCT) ODP and Western Cape Government (WCG) GIS layers.
 *   Inspects upstream `fields[]` metadata against expected `outFields` /
 *   `keyFields` and exits non-zero when required attributes disappear or
 *   upstream services return ArcGIS `{ error }` payloads.
 *
 * RESPONSIBILITIES:
 *   - Maintain an explicit manifest of ONLY wired runtime GIS layers (HEL-42:
 *     never include unverified map layers)
 *   - Validate `?f=json` metadata against expected fields (`validateLayerMetadata`)
 *   - Support offline fixture validation (`--fixtures <file>`) for deterministic CI
 *   - Support live upstream checks (`--live`, default) with CoCT primary/fallback
 *     host failover (`citymaps.capetown.gov.za` -> `esapqa.capetown.gov.za`)
 *   - Emit concise human or `--json` diagnostics and exit non-zero on drift
 *
 * ARCHITECTURE ROLE:
 *   QA governance script invoked via `npm run qa:gis-schema`, offline fixture
 *   tests (`scripts/qa/verify-gis-upstream-schema.test.mjs`), and the scheduled
 *   `.github/workflows/gis-schema-drift.yml` workflow. Satisfies
 *   `docs/GIS_DATA_GOVERNANCE.md` schema drift fixture coverage.
 *
 * KEY ELEMENTS:
 *   - WIRED_GIS_SCHEMA_MANIFEST
 *   - validateLayerMetadata(layer, payload)
 *   - fetchLayerMetadataWithFailover(layer, options)
 *   - verifySchemaManifest(manifest, loader)
 *
 * DEPENDENCIES:
 *   - Node.js built-ins only (`node:fs/promises`, `node:path`, `node:url`)
 *
 * DATA FLOW:
 *   Input:  WIRED_GIS_SCHEMA_MANIFEST + live `?f=json` endpoints or offline fixtures JSON
 *   Output: Per-layer pass/drift report; exit 0 on full match, exit 1 on any drift/error
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation covering wired CoCT ArcGIS Online, CoCT ODP
 *     Theme_Based FeatureServers, and WCG Surveyor General MapServer layers.
 * ============================================================
 */

import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
export const DEFAULT_FIXTURES_PATH = resolve(
  __dirname,
  '../../fixtures/gis-upstream-schema/wired-layers.json'
);

export const COCT_PRIMARY_HOST = 'citymaps.capetown.gov.za';
export const COCT_FALLBACK_HOST = 'esapqa.capetown.gov.za';

/**
 * Manifest of wired runtime ArcGIS layers only (strictly excludes HEL-42
 * unverified layers). Expected fields mirror the explicit `outFields` and
 * `keyFields` projections used in runtime connectors and services.
 */
export const WIRED_GIS_SCHEMA_MANIFEST = Object.freeze([
  {
    id: 'coct-property-parcels',
    provider: 'CoCT ArcGIS Online',
    url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0',
    expectedFields: [
      'OBJECTID',
      'SG26_CODE',
      'SL_LAND_PRCL_KEY',
      'ADR_NO',
      'ADR_NO_SFX',
      'STR_NAME',
      'LU_STR_NAME_TYPE',
      'OFC_SBRB_NAME',
      'ALT_NAME',
      'WARD_NAME',
      'PRTY_NMBR',
      'ZONING',
      'Shape__Area',
    ],
  },
  {
    id: 'coct-zoning-dms',
    provider: 'CoCT ArcGIS Online',
    url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer/0',
    expectedFields: [
      'OBJECTID',
      'SL_LAND_PRCL_KEY',
      'LU_IZNG_CD_KEY',
      'INT_ZONE_CODE',
      'INT_ZONE_DESC',
      'INT_ZONE_VALUE',
    ],
  },
  {
    id: 'coct-valuations-suburbs',
    provider: 'CoCT ArcGIS Online',
    url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Valuations_Suburbs_for_2022_and_2025/FeatureServer/0',
    expectedFields: [
      'OFFICIAL_SUBURB',
      'GV2025_VAL',
      'GV2022_VAL',
      'MED_LAND_EXTENT_m2',
      'NUM_RES_PROP',
    ],
  },
  {
    id: 'coct-odp-suburb-wards',
    provider: 'CoCT ODP (CityMaps)',
    url: `https://${COCT_PRIMARY_HOST}/agsext/rest/services/Theme_Based/ODP_SPLIT_5/FeatureServer/6`,
    fallbackUrl: `https://${COCT_FALLBACK_HOST}/agsext/rest/services/Theme_Based/ODP_SPLIT_5/FeatureServer/6`,
    expectedFields: ['OBJECTID', 'WARD_NAME', 'WARD_CODE', 'SUB_COUNCIL'],
  },
  {
    id: 'coct-odp-street-addresses',
    provider: 'CoCT ODP (CityMaps)',
    url: `https://${COCT_PRIMARY_HOST}/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/1`,
    fallbackUrl: `https://${COCT_FALLBACK_HOST}/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/1`,
    expectedFields: [
      'OBJECTID',
      'ADR_NO',
      'ADR_NO_PRF',
      'ADR_NO_SFX',
      'STR_NAME',
      'FULL_ADR',
      'OFC_SBRB_NAME',
      'LU_ADR_STS_KEY',
      'LU_ADR_TYPE_KEY',
    ],
  },
  {
    id: 'coct-odp-hpoz',
    provider: 'CoCT ODP (CityMaps)',
    url: `https://${COCT_PRIMARY_HOST}/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/3`,
    fallbackUrl: `https://${COCT_FALLBACK_HOST}/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/3`,
    expectedFields: ['OBJECTID'],
  },
  {
    id: 'coct-odp-split-zoning',
    provider: 'CoCT ODP (CityMaps)',
    url: `https://${COCT_PRIMARY_HOST}/agsext/rest/services/Theme_Based/ODP_SPLIT_4/FeatureServer/1`,
    fallbackUrl: `https://${COCT_FALLBACK_HOST}/agsext/rest/services/Theme_Based/ODP_SPLIT_4/FeatureServer/1`,
    expectedFields: ['OBJECTID', 'INT_ZONE_CODE', 'INT_ZONE_DESC', 'SL_ZNG_SPLT_KEY'],
  },
  {
    id: 'coct-odp-myciti-stops',
    provider: 'CoCT ODP (CityMaps)',
    url: `https://${COCT_PRIMARY_HOST}/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/10`,
    fallbackUrl: `https://${COCT_FALLBACK_HOST}/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/10`,
    expectedFields: ['OBJECTID', 'STOP_NAME'],
  },
  {
    id: 'coct-odp-health-facilities',
    provider: 'CoCT ODP (CityMaps)',
    url: `https://${COCT_PRIMARY_HOST}/agsext/rest/services/Theme_Based/ODP_SPLIT_2/FeatureServer/13`,
    fallbackUrl: `https://${COCT_FALLBACK_HOST}/agsext/rest/services/Theme_Based/ODP_SPLIT_2/FeatureServer/13`,
    expectedFields: ['OBJECTID', 'NAME'],
  },
  {
    id: 'coct-odp-libraries',
    provider: 'CoCT ODP (CityMaps)',
    url: `https://${COCT_PRIMARY_HOST}/agsext/rest/services/Theme_Based/ODP_SPLIT_1/FeatureServer/15`,
    fallbackUrl: `https://${COCT_FALLBACK_HOST}/agsext/rest/services/Theme_Based/ODP_SPLIT_1/FeatureServer/15`,
    expectedFields: ['OBJECTID', 'NAME'],
  },
  {
    id: 'coct-odp-parks',
    provider: 'CoCT ODP (CityMaps)',
    url: `https://${COCT_PRIMARY_HOST}/agsext/rest/services/Theme_Based/ODP_SPLIT_2/FeatureServer/3`,
    fallbackUrl: `https://${COCT_FALLBACK_HOST}/agsext/rest/services/Theme_Based/ODP_SPLIT_2/FeatureServer/3`,
    expectedFields: ['OBJECTID', 'PARK_NAME'],
  },
  {
    id: 'wcg-provincial-cadastre',
    provider: 'Western Cape Government',
    url: 'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer/2',
    expectedFields: [
      'OBJECTID',
      'PRCL_KEY',
      'TAG_VALUE',
      'MUNICNAME',
      'DISTRICT_N',
      'GEOM_AREA',
      'CSG_link',
      'RD_name',
    ],
  },
]);

/**
 * Validate a single ArcGIS `?f=json` layer metadata payload against expected fields.
 */
export function validateLayerMetadata(layer, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      id: layer.id,
      ok: false,
      reason: 'Metadata payload is not a JSON object',
      missingFields: [...layer.expectedFields],
      presentFieldCount: 0,
    };
  }

  if (payload.error && typeof payload.error === 'object') {
    const code = payload.error.code ?? 'unknown';
    const message = payload.error.message ?? 'ArcGIS service error';
    return {
      id: layer.id,
      ok: false,
      reason: `Upstream ArcGIS error (${code}): ${message}`,
      missingFields: [...layer.expectedFields],
      presentFieldCount: 0,
    };
  }

  if (!Array.isArray(payload.fields)) {
    return {
      id: layer.id,
      ok: false,
      reason: 'Metadata payload missing fields[] array',
      missingFields: [...layer.expectedFields],
      presentFieldCount: 0,
    };
  }

  const availableFields = new Set(
    payload.fields
      .map((f) => (f && typeof f.name === 'string' ? f.name.toUpperCase() : ''))
      .filter(Boolean)
  );

  const missingFields = layer.expectedFields.filter(
    (expected) => !availableFields.has(expected.toUpperCase())
  );

  if (missingFields.length > 0) {
    return {
      id: layer.id,
      ok: false,
      reason: `Schema drift detected: missing fields [${missingFields.join(', ')}]`,
      missingFields,
      presentFieldCount: availableFields.size,
    };
  }

  return {
    id: layer.id,
    ok: true,
    layerName: typeof payload.name === 'string' ? payload.name : layer.id,
    missingFields: [],
    presentFieldCount: availableFields.size,
  };
}

/**
 * Fetch `?f=json` metadata for a layer with optional CoCT fallback host retry.
 */
export async function fetchLayerMetadataWithFailover(
  layer,
  { fetchImpl = fetch, timeoutMs = 15_000 } = {}
) {
  const candidates = [layer.url, ...(layer.fallbackUrl ? [layer.fallbackUrl] : [])];
  let lastError = null;

  for (let i = 0; i < candidates.length; i++) {
    const targetUrl = `${candidates[i]}?f=json`;
    const hasNext = i < candidates.length - 1;
    try {
      const res = await fetchImpl(targetUrl, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        lastError = `HTTP ${res.status} from ${candidates[i]}`;
        if (hasNext && res.status >= 500) continue;
        return { payload: { error: { code: res.status, message: lastError } }, resolvedUrl: candidates[i] };
      }
      const json = await res.json();
      if (json && typeof json === 'object' && json.error && hasNext) {
        lastError = `ArcGIS error from ${candidates[i]}: ${json.error.message ?? json.error.code ?? 'unknown'}`;
        continue;
      }
      return { payload: json, resolvedUrl: candidates[i] };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (hasNext) continue;
      return { payload: { error: { code: 'NETWORK', message: lastError } }, resolvedUrl: candidates[i] };
    }
  }

  return {
    payload: { error: { code: 'UNAVAILABLE', message: lastError ?? 'All candidates failed' } },
    resolvedUrl: layer.url,
  };
}

/**
 * Verify all layers in a manifest sequentially using the provided metadata loader.
 */
export async function verifySchemaManifest(manifest, loader) {
  const results = [];
  for (const layer of manifest) {
    const loaded = await loader(layer);
    const validation = validateLayerMetadata(layer, loaded?.payload);
    results.push({
      ...validation,
      provider: layer.provider,
      resolvedUrl: loaded?.resolvedUrl ?? layer.url,
    });
  }

  const failures = results.filter((r) => !r.ok);
  return {
    ok: failures.length === 0,
    checkedCount: results.length,
    passedCount: results.length - failures.length,
    failedCount: failures.length,
    results,
  };
}

function parseCliArgs(argv) {
  let fixturesPath = null;
  let jsonOutput = false;
  let timeoutMs = 15_000;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--offline') {
      fixturesPath = DEFAULT_FIXTURES_PATH;
    } else if (arg === '--fixtures' && argv[i + 1]) {
      fixturesPath = resolve(process.cwd(), argv[i + 1]);
      i += 1;
    } else if (arg === '--json') {
      jsonOutput = true;
    } else if (arg === '--timeout-ms' && argv[i + 1]) {
      const parsed = Number(argv[i + 1]);
      if (Number.isFinite(parsed) && parsed > 0) timeoutMs = parsed;
      i += 1;
    }
  }

  return { fixturesPath, jsonOutput, timeoutMs };
}

async function main() {
  const { fixturesPath, jsonOutput, timeoutMs } = parseCliArgs(process.argv.slice(2));

  let loader;
  if (fixturesPath) {
    const raw = await readFile(fixturesPath, 'utf8');
    const fixtures = JSON.parse(raw);
    loader = async (layer) => ({
      payload: fixtures[layer.id],
      resolvedUrl: `fixture://${layer.id}`,
    });
  } else {
    loader = (layer) => fetchLayerMetadataWithFailover(layer, { timeoutMs });
  }

  const report = await verifySchemaManifest(WIRED_GIS_SCHEMA_MANIFEST, loader);

  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const mode = fixturesPath ? `offline fixtures (${fixturesPath})` : 'live ?f=json endpoints';
    console.log(
      `[GIS Schema Guard] Checked ${report.checkedCount} wired layers via ${mode}: ${report.passedCount} passed, ${report.failedCount} failed.`
    );
    for (const item of report.results) {
      if (item.ok) {
        console.log(`  PASS  ${item.id} (${item.presentFieldCount} fields) [${item.resolvedUrl}]`);
      } else {
        console.error(`  FAIL  ${item.id}: ${item.reason} [${item.resolvedUrl}]`);
      }
    }
  }

  if (!report.ok) {
    process.exitCode = 1;
  }
}

const isDirectExecution =
  process.argv[1] && resolve(process.argv[1]) === resolve(__filename);

if (isDirectExecution) {
  main().catch((err) => {
    console.error('[GIS Schema Guard] Fatal error:', err);
    process.exitCode = 1;
  });
}
