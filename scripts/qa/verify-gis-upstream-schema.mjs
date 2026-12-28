#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/verify-gis-upstream-schema.mjs
 * PURPOSE:
 *   CLI and scheduled CI schema drift guard for wired City of Cape Town
 *   (CoCT) Open Data Portal and Western Cape Government (WCG) ArcGIS REST
 *   layers. Fetches `?f=json` layer metadata with bounded timeouts and CoCT
 *   host failover, compares upstream `fields[]` against expected `outFields`
 *   and `keyFields`, and reports missing fields or HTTP-200 `{ error }` bodies.
 *
 * RESPONSIBILITIES:
 *   - Maintain manifest of ONLY already-wired runtime CoCT ODP and WCG GIS layers
 *     (strictly respects HEL-42: zero unverified map layers)
 *   - Fetch `?f=json` metadata with bounded AbortSignal.timeout and primary-to-
 *     fallback CoCT host failover (citymaps.capetown.gov.za -> esapqa.capetown.gov.za)
 *   - Detect ArcGIS HTTP-200 `{ error }` payloads and invalid metadata responses
 *   - Validate every expected field name against upstream `fields[]`
 *   - Format a clear human-readable or JSON diff report and exit non-zero on drift
 *
 * ARCHITECTURE ROLE:
 *   On-demand CLI tool and scheduled GitHub Actions drift guard
 *   (`.github/workflows/gis-schema-drift.yml`). Offline fixture tests live in
 *   `scripts/qa/verify-gis-upstream-schema.test.mjs` so PR CI stays deterministic.
 *
 * KEY ELEMENTS:
 *   - WIRED_GIS_SCHEMA_MANIFEST
 *   - extractArcGisErrorPayload(payload)
 *   - buildCandidateMetadataUrls(layerSpec, hosts)
 *   - validateLayerSchema(layerSpec, metadataPayload)
 *   - verifyManifestSchemas(manifest, options)
 *   - formatSchemaDriftReport(summary)
 *
 * DEPENDENCIES:
 *   - node >= 22 (global fetch, AbortSignal.timeout), node:url
 *
 * DATA FLOW:
 *   Input:  Wired GIS layer manifest + live `?f=json` responses (or mocked fetch in tests)
 *   Output: Structured drift report on stdout/stderr; exit 0 when all pass, exit 1 on drift/error
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to close GIS_DATA_GOVERNANCE.md schema drift coverage gap.
 *
 * AI AGENT NOTES:
 *   - Do NOT add any of the 60 unverified HEL-42 map layers to WIRED_GIS_SCHEMA_MANIFEST.
 *   - Keep PR quality gates offline via scripts/qa/verify-gis-upstream-schema.test.mjs.
 * ============================================================
 */

import { pathToFileURL } from 'node:url';

export const COCT_PRIMARY_HOST = (
  process.env.COCT_GIS_PRIMARY_HOST ||
  process.env.VITE_COCT_GIS_PRIMARY_HOST ||
  'https://citymaps.capetown.gov.za'
).replace(/\/+$/, '');

export const COCT_FALLBACK_HOST = (
  process.env.COCT_GIS_FALLBACK_HOST ||
  process.env.VITE_COCT_GIS_FALLBACK_HOST ||
  'https://esapqa.capetown.gov.za'
).replace(/\/+$/, '');

export const DEFAULT_SCHEMA_TIMEOUT_MS = 15_000;

/**
 * Manifest of wired runtime CoCT ODP and WCG GIS endpoints and their expected
 * `outFields` / `keyFields`. Strictly excludes unverified HEL-42 layers.
 */
export const WIRED_GIS_SCHEMA_MANIFEST = [
  // CoCT ArcGIS Online (services6.arcgis.com) — cctOpenDataClient + CURATED_OPEN_DATASETS
  {
    id: 'cct-land-parcels',
    provider: 'coct-arcgis-online',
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
    id: 'cct-zoning-dms',
    provider: 'coct-arcgis-online',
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
    id: 'cct-valuations-2022-2025',
    provider: 'coct-arcgis-online',
    url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Valuations_Suburbs_for_2022_and_2025/FeatureServer/0',
    expectedFields: [
      'OBJECTID',
      'OFFICIAL_SUBURB',
      'NUM_RES_PROP',
      'MED_LAND_EXTENT_m2',
      'MED_TOT_BLD_AREA_m2',
      'GV2022_VAL',
      'GV2025_VAL',
    ],
  },
  {
    id: 'cct-tree-canopies',
    provider: 'coct-arcgis-online',
    url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Tree_Canopies/FeatureServer/1',
    expectedFields: ['OBJECTID', 'SHAPE_Area', 'SHAPE_Length'],
  },
  {
    id: 'cct-wetlands',
    provider: 'coct-arcgis-online',
    url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Wetlands/FeatureServer/0',
    expectedFields: ['OBJECTID', 'WETLAND_TYPE', 'ECOLOGICAL_CONDITION', 'CATCHMENT'],
  },
  {
    id: 'cct-building-plans',
    provider: 'coct-arcgis-online',
    url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Building_Plan_Approvals_2014_to_2025/FeatureServer/0',
    expectedFields: ['OBJECTID', 'PLAN_TYPE', 'SUB_COUNCIL', 'VALUATION_ESTIMATE', 'APPROVAL_DATE'],
  },
  {
    id: 'cct-service-requests',
    provider: 'coct-arcgis-online',
    url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Service_Requests_2023_until_20_May_2026/FeatureServer/0',
    expectedFields: ['OBJECTID', 'NOTIFICATION_TYPE', 'SUBURB', 'CREATION_DATE', 'STATUS'],
  },
  {
    id: 'cct-suburb-water-billing',
    provider: 'coct-arcgis-online',
    url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Suburb_Level_Water_Billing_2021_to_March_2026/FeatureServer/0',
    expectedFields: ['OBJECTID', 'SUBURB', 'CONSUMPTION_KL', 'BILLING_ZAR', 'BILLING_MONTH'],
  },
  {
    id: 'cct-air-quality-pm10',
    provider: 'coct-arcgis-online',
    url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Air_Quality___Particulate_Matter(PM10)_2022_to_2024/FeatureServer/0',
    expectedFields: ['OBJECTID', 'STATION_NAME', 'PM10_UG_M3', 'EXCEEDANCE_COUNT'],
  },
  {
    id: 'cct-property-disposals',
    provider: 'coct-arcgis-online',
    url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property_Disposals_Jan_2025_to_June_2026/FeatureServer/0',
    expectedFields: ['OBJECTID', 'ERF_NO', 'SUBURB', 'DISPOSAL_METHOD', 'RESERVE_PRICE_ZAR'],
  },

  // CoCT Municipal ODP (citymaps.capetown.gov.za primary, esapqa.capetown.gov.za fallback)
  {
    id: 'cct-suburb-wards',
    provider: 'coct-odp',
    servicePath: '/agsext/rest/services/Theme_Based/ODP_SPLIT_5/FeatureServer/6',
    expectedFields: ['OBJECTID', 'WARD_NAME', 'WARD_CODE', 'SUB_COUNCIL'],
  },
  {
    id: 'cct-street-address-numbers',
    provider: 'coct-odp',
    servicePath: '/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/1',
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
    id: 'cct-hpoz-formal-protections',
    provider: 'coct-odp',
    servicePath: '/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/3',
    expectedFields: [
      'OBJECTID',
      'CNSR_AREA',
      'GZT_NMBR',
      'GZT_DATE',
      'STTS',
      'STMT_SGNF',
      'HPO',
      'GRD',
      'ML',
      'PLAN_NMBR',
      'FILE_NMBR',
      'SPCL_PRVS',
    ],
  },
  {
    id: 'cct-myciti-stations',
    provider: 'coct-odp',
    servicePath: '/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/10',
    expectedFields: ['OBJECTID', 'STOP_NAME', 'ROUTE_CODE', 'ACCESSIBLE'],
  },
  {
    id: 'cct-parking-zones',
    provider: 'coct-odp',
    servicePath: '/agsext/rest/services/Theme_Based/ODP_SPLIT_4/FeatureServer/0',
    expectedFields: ['OBJECTID', 'ZONE_NAME', 'BAY_COUNT', 'TARIFF_TIER'],
  },
  {
    id: 'cct-health-facilities',
    provider: 'coct-odp',
    servicePath: '/agsext/rest/services/Theme_Based/ODP_SPLIT_2/FeatureServer/13',
    expectedFields: ['OBJECTID', 'FACILITY_NAME', 'SUBURB', 'SERVICES_OFFERED'],
  },
  {
    id: 'cct-public-libraries',
    provider: 'coct-odp',
    servicePath: '/agsext/rest/services/Theme_Based/ODP_SPLIT_1/FeatureServer/15',
    expectedFields: ['OBJECTID', 'LIBRARY_NAME', 'SUBURB', 'WIFI_AVAILABLE'],
  },
  {
    id: 'cct-public-parks',
    provider: 'coct-odp',
    servicePath: '/agsext/rest/services/Theme_Based/ODP_SPLIT_2/FeatureServer/3',
    expectedFields: ['OBJECTID', 'PARK_NAME', 'SUBURB', 'CATEGORY'],
  },

  // Western Cape Government (WCG) Surveyor General Cadastre — server.ts hydration
  {
    id: 'wcg-provincial-cadastre',
    provider: 'wcg-gis',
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
];

export function extractArcGisErrorPayload(payload) {
  if (!payload || typeof payload !== 'object') return null;
  if (payload.error !== undefined && payload.error !== null && payload.error !== false) {
    if (typeof payload.error === 'string') {
      return { message: payload.error };
    }
    if (typeof payload.error === 'object') {
      const code = payload.error.code;
      const message =
        typeof payload.error.message === 'string' && payload.error.message.trim().length > 0
          ? payload.error.message.trim()
          : code !== undefined
            ? `ArcGIS error ${code}`
            : 'ArcGIS upstream returned an error';
      return { code, message };
    }
    return { message: String(payload.error) };
  }
  return null;
}

export function buildCandidateMetadataUrls(
  layerSpec,
  hosts = [COCT_PRIMARY_HOST, COCT_FALLBACK_HOST]
) {
  const uniqueHosts = [...new Set(hosts.map((h) => h.replace(/\/+$/, '')))];
  const baseUrls = layerSpec.servicePath
    ? uniqueHosts.map((host) => `${host}${layerSpec.servicePath}`)
    : [layerSpec.url];

  return baseUrls.map((baseUrl) => {
    const separator = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${separator}f=json`;
  });
}

export function validateLayerSchema(layerSpec, metadataPayload, resolvedUrl = layerSpec.url ?? layerSpec.servicePath) {
  const arcGisError = extractArcGisErrorPayload(metadataPayload);
  if (arcGisError) {
    const codePart = arcGisError.code !== undefined ? ` (code ${arcGisError.code})` : '';
    return {
      id: layerSpec.id,
      provider: layerSpec.provider,
      url: resolvedUrl,
      ok: false,
      status: 'arcgis_error',
      missingFields: [],
      upstreamFieldCount: 0,
      error: `ArcGIS HTTP-200 error${codePart}: ${arcGisError.message}`,
    };
  }

  if (!metadataPayload || !Array.isArray(metadataPayload.fields)) {
    return {
      id: layerSpec.id,
      provider: layerSpec.provider,
      url: resolvedUrl,
      ok: false,
      status: 'invalid_metadata',
      missingFields: [...layerSpec.expectedFields],
      upstreamFieldCount: 0,
      error: 'Metadata payload is missing a fields[] array',
    };
  }

  const upstreamNames = new Set(
    metadataPayload.fields
      .filter((f) => f && typeof f.name === 'string')
      .map((f) => f.name)
  );

  const missingFields = layerSpec.expectedFields.filter((field) => !upstreamNames.has(field));

  return {
    id: layerSpec.id,
    provider: layerSpec.provider,
    url: resolvedUrl,
    ok: missingFields.length === 0,
    status: missingFields.length === 0 ? 'ok' : 'schema_drift',
    missingFields,
    upstreamFieldCount: upstreamNames.size,
    error:
      missingFields.length > 0
        ? `Missing expected fields: ${missingFields.join(', ')}`
        : null,
  };
}

export async function verifySingleLayerSchema(layerSpec, options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_SCHEMA_TIMEOUT_MS;
  const hosts = options.hosts ?? [COCT_PRIMARY_HOST, COCT_FALLBACK_HOST];
  const candidateUrls = buildCandidateMetadataUrls(layerSpec, hosts);

  let lastResult = null;

  for (let idx = 0; idx < candidateUrls.length; idx++) {
    const candidateUrl = candidateUrls[idx];
    const hasMore = idx < candidateUrls.length - 1;

    try {
      const response = await fetchImpl(candidateUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        lastResult = {
          id: layerSpec.id,
          provider: layerSpec.provider,
          url: candidateUrl,
          ok: false,
          status: 'http_error',
          missingFields: [],
          upstreamFieldCount: 0,
          error: `Upstream returned HTTP ${response.status}`,
          usedFallback: idx > 0,
        };
        if (hasMore && (response.status >= 500 || response.status === 404 || response.status === 408)) {
          continue;
        }
        return lastResult;
      }

      const payload = await response.json();
      const validation = validateLayerSchema(layerSpec, payload, candidateUrl);
      validation.usedFallback = idx > 0;

      if (validation.status === 'arcgis_error' && hasMore) {
        lastResult = validation;
        continue;
      }
      return validation;
    } catch (err) {
      const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      lastResult = {
        id: layerSpec.id,
        provider: layerSpec.provider,
        url: candidateUrl,
        ok: false,
        status: 'network_error',
        missingFields: [],
        upstreamFieldCount: 0,
        error: message,
        usedFallback: idx > 0,
      };
      if (hasMore) {
        continue;
      }
      return lastResult;
    }
  }

  return lastResult;
}

export async function verifyManifestSchemas(manifest = WIRED_GIS_SCHEMA_MANIFEST, options = {}) {
  const results = [];
  for (const layerSpec of manifest) {
    results.push(await verifySingleLayerSchema(layerSpec, options));
  }
  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  return {
    ok: failed === 0,
    total: results.length,
    passed,
    failed,
    checkedAt: new Date().toISOString(),
    results,
  };
}

export function formatSchemaDriftReport(summary) {
  const lines = [
    `GIS Upstream Schema Drift Report (${summary.checkedAt})`,
    `Checked: ${summary.total} | Passed: ${summary.passed} | Failed: ${summary.failed}`,
    '',
  ];

  for (const item of summary.results) {
    const icon = item.ok ? 'PASS' : 'FAIL';
    const fallbackTag = item.usedFallback ? ' [fallback-host]' : '';
    if (item.ok) {
      lines.push(`  [${icon}] ${item.id}${fallbackTag} (${item.upstreamFieldCount} fields)`);
    } else {
      lines.push(`  [${icon}] ${item.id}${fallbackTag} (${item.status}) — ${item.error}`);
      lines.push(`         URL: ${item.url}`);
      if (item.missingFields.length > 0) {
        lines.push(`         Missing: ${item.missingFields.join(', ')}`);
      }
    }
  }

  return lines.join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const jsonMode = args.includes('--json');
  const timeoutArg = args.find((a) => a.startsWith('--timeout='));
  const timeoutMs = timeoutArg ? Number(timeoutArg.split('=')[1]) : DEFAULT_SCHEMA_TIMEOUT_MS;

  const summary = await verifyManifestSchemas(WIRED_GIS_SCHEMA_MANIFEST, {
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_SCHEMA_TIMEOUT_MS,
  });

  if (jsonMode) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(formatSchemaDriftReport(summary));
  }

  if (!summary.ok) {
    process.exitCode = 1;
  }
}

const isDirectRun =
  process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;

if (isDirectRun) {
  main().catch((err) => {
    console.error('[verify-gis-upstream-schema] Fatal error:', err);
    process.exitCode = 1;
  });
}
