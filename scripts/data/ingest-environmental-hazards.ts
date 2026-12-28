/**
 * ============================================================
 * FILE: scripts/data/ingest-environmental-hazards.ts
 * PURPOSE:
 *   Offline municipal GIS ingestion pipeline for City of Cape Town
 *   Open Data Portal environmental hazard layers (Wetlands, Coastal
 *   Management / Setback Lines, Watercourses, and future licensed
 *   1:100-year floodlines). Downloads or reads GeoJSON/ArcGIS REST
 *   feeds, validates EPSG:4326 geometries, strips PII attributes,
 *   enforces WC-COCT-05 commercial redistribution clearance gates,
 *   loads into PostGIS (`public.planning_environmental_hazard_zones`),
 *   and exports vector tiles + a SHA-256 provenance manifest.
 *
 * RESPONSIBILITIES:
 *   - Page verified CoCT ODP FeatureServers (e.g. esapqa ODP_SPLIT_3/15
 *     for 8,329 real Wetlands; explicitly excluding US NWI sample layer)
 *   - Keep DATA-007 (1:100-year floodlines) marked as unmapped until
 *     official CoCT feeds are released
 *   - Validate EPSG:4326 bounds, reject Null Island [0, 0], normalize
 *     Polygon -> MultiPolygon
 *   - Strip PII fields (owner names, emails, phone numbers, IDs, age/gender)
 *   - Enforce written CoCT commercial redistribution clearance before
 *     marking bulk exported tiles as paid-tier publishable
 *   - Batch-upsert into PostGIS using SQL_HOST/SQL_DB_NAME/SQL_USER/SQL_PASSWORD
 *   - Export NDJSON GeoJSON and optional Tippecanoe PMTiles + manifest JSON
 *
 * ARCHITECTURE ROLE:
 *   Offline build/ETL CLI tool. Never imported by the browser bundle or
 *   Express 5 runtime. Native GIS tools (tippecanoe) remain externalized.
 *
 * KEY ELEMENTS:
 *   - COCT_HAZARD_SOURCES, DATA_007_FLOODLINE_STATUS
 *   - stripPiiProperties, validateAndNormalizeHazardFeature
 *   - buildHazardDatasetManifest, ingestEnvironmentalHazards
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:crypto, node:child_process, node:url
 *   - pg (Pool — offline CLI loader only, reading SQL_HOST/SQL_DB_NAME/SQL_USER/SQL_PASSWORD)
 *   - @/types/environmentalHazard (HazardType)
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import type { Feature, FeatureCollection, MultiPolygon, Polygon, Position } from 'geojson';
import type { HazardType } from '../../src/types/environmentalHazard';

export interface CoctHazardSourceConfig {
  datasetId: string;
  name: string;
  hazardType: HazardType;
  recurrenceInterval: number | null;
  sourceAuthority: 'City of Cape Town' | 'Western Cape Government' | 'Department of Water and Sanitation';
  gazetteRef: string;
  regulatoryNotice: string;
  arcgisQueryUrl: string;
  licenceRef: string;
  expectedMinFeatures?: number;
}

/**
 * Authoritative City of Cape Town Open Data Portal hazard layers (WC-COCT-05).
 * Note: `services6.../Wetlands/0` is excluded because it contains US NWI sample data;
 * real Cape Town wetlands (8,329 polygons) are hosted on `esapqa.../ODP_SPLIT_3/15`.
 */
export const COCT_HAZARD_SOURCES: readonly CoctHazardSourceConfig[] = [
  {
    datasetId: 'coct-odp-wetlands',
    name: 'City of Cape Town Wetlands (ODP_SPLIT_3/15)',
    hazardType: 'wetland',
    recurrenceInterval: null,
    sourceAuthority: 'City of Cape Town',
    gazetteRef: 'NWA Section 21(c)/(i) & CoCT Floodplain and River Corridor Management Policy',
    regulatoryNotice:
      'Property intersects or lies adjacent to a mapped City of Cape Town wetland. Water use authorisation under NWA Section 21(c)/(i) and NEMA Basic Assessment buffers may apply.',
    arcgisQueryUrl:
      'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/MapServer/15/query',
    licenceRef: 'WC-COCT-05',
    expectedMinFeatures: 8000,
  },
  {
    datasetId: 'coct-odp-coastal-edge',
    name: 'City of Cape Town Coastal Urban Edge & Management Line',
    hazardType: 'coastal_setback_100yr',
    recurrenceInterval: 100,
    sourceAuthority: 'City of Cape Town',
    gazetteRef: 'Provincial Gazette 8339 / CoCT Coastal Management By-Law 2020',
    regulatoryNotice:
      'Property intersects the City of Cape Town Coastal Management / Setback corridor. Coastal development restrictions under NEM:ICMA Section 15 and CoCT Coastal By-Law 2020 apply.',
    arcgisQueryUrl:
      'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/MapServer/10/query',
    licenceRef: 'WC-COCT-05',
  },
  {
    datasetId: 'coct-odp-watercourses',
    name: 'City of Cape Town Watercourses & River Corridors',
    hazardType: 'watercourse',
    recurrenceInterval: null,
    sourceAuthority: 'City of Cape Town',
    gazetteRef: 'CoCT Management of Urban Stormwater Impacts Policy (Policy 21142)',
    regulatoryNotice:
      'Property intersects or lies within 100m of a mapped municipal watercourse corridor. Stormwater attenuation and riparian setback requirements apply.',
    arcgisQueryUrl:
      'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/MapServer/14/query',
    licenceRef: 'WC-COCT-05',
  },
];

/**
 * Explicit status record for municipal 1:100-year floodlines (DATA-007).
 * Kept unmapped until official City of Cape Town feeds are released.
 */
export const DATA_007_FLOODLINE_STATUS = {
  datasetId: 'DATA-007',
  name: 'City of Cape Town 1:100-Year Floodlines',
  status: 'UNMAPPED_PENDING_OFFICIAL_RELEASE' as const,
  reason: 'Zero official CoCT 1:100-year floodline feeds are published openly on CoCT ODP.',
};

const PII_KEY_PATTERNS: readonly RegExp[] = [
  /owner/i,
  /applicant/i,
  /contact/i,
  /email/i,
  /e_mail/i,
  /tel/i,
  /phone/i,
  /mobile/i,
  /cell/i,
  /id_?num/i,
  /identity/i,
  /passport/i,
  /person/i,
  /surname/i,
  /first_?name/i,
  /last_?name/i,
  /age/i,
  /gender/i,
  /sex/i,
  /case_title/i,
];

const NULL_ISLAND_EPSILON = 1e-4;
const MAX_UPSERT_BATCH_SIZE = 250;

export interface NormalizedHazardRecord {
  id: string;
  datasetId: string;
  sourceFeatureId: string | null;
  hazardType: HazardType;
  recurrenceInterval: number | null;
  watercourseOrReach: string;
  sourceAuthority: 'City of Cape Town' | 'Western Cape Government' | 'Department of Water and Sanitation';
  gazetteRef: string;
  regulatoryNotice: string;
  effectiveDate: string | null;
  sourceUrl: string;
  licenceStatus: 'approved_commercial_redistribution' | 'coct_odp_pending_commercial_clearance';
  metadata: Record<string, string | number | boolean | null>;
  geometry: MultiPolygon;
}

export interface HazardFeatureRejection {
  index: number;
  reason: string;
}

export interface HazardIngestionManifest {
  generatedAt: string;
  licenceRef: string;
  commercialRedistributionCleared: boolean;
  commercialClearanceRef: string | null;
  paidTierPublishable: boolean;
  datasetsIngested: Array<{
    datasetId: string;
    hazardType: HazardType;
    featureCount: number;
    rejectedCount: number;
  }>;
  unmappedDatasets: Array<{
    datasetId: string;
    name: string;
    status: string;
    reason: string;
  }>;
  totalAccepted: number;
  totalRejected: number;
  ndjsonSha256: string | null;
  pmtilesPath: string | null;
}

/**
 * Strips any potential PII attributes from raw municipal GeoJSON properties.
 */
export function stripPiiProperties(
  rawProps: Record<string, unknown> | null | undefined
): Record<string, string | number | boolean | null> {
  const clean: Record<string, string | number | boolean | null> = {};
  if (!rawProps || typeof rawProps !== 'object') {
    return clean;
  }

  for (const [key, value] of Object.entries(rawProps)) {
    if (PII_KEY_PATTERNS.some((pattern) => pattern.test(key))) {
      continue;
    }
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      clean[key] = value;
    }
  }
  return clean;
}

function isValidWgs84Position(pos: Position): boolean {
  if (!Array.isArray(pos) || pos.length < 2) return false;
  const [lng, lat] = pos;
  if (typeof lng !== 'number' || typeof lat !== 'number') return false;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return false;
  if (Math.abs(lng) < NULL_ISLAND_EPSILON && Math.abs(lat) < NULL_ISLAND_EPSILON) return false;
  return true;
}

function validateAndNormalizeMultiPolygon(
  geometry: Feature['geometry'] | null | undefined
): MultiPolygon | null {
  if (!geometry) return null;

  let polygons: Position[][][];
  if (geometry.type === 'Polygon') {
    polygons = [(geometry as Polygon).coordinates];
  } else if (geometry.type === 'MultiPolygon') {
    polygons = (geometry as MultiPolygon).coordinates;
  } else {
    return null;
  }

  if (!Array.isArray(polygons) || polygons.length === 0) return null;

  for (const poly of polygons) {
    if (!Array.isArray(poly) || poly.length === 0) return null;
    for (const ring of poly) {
      if (!Array.isArray(ring) || ring.length < 4) return null;
      for (const pos of ring) {
        if (!isValidWgs84Position(pos)) return null;
      }
    }
  }

  return {
    type: 'MultiPolygon',
    coordinates: polygons,
  };
}

/**
 * Validates, strips PII from, and normalizes a raw GeoJSON feature into a PostGIS hazard record.
 */
export function validateAndNormalizeHazardFeature(
  feature: Feature,
  source: CoctHazardSourceConfig,
  index: number,
  commercialClearanceRef: string | null
): { ok: true; record: NormalizedHazardRecord } | { ok: false; rejection: HazardFeatureRejection } {
  const multiPolygon = validateAndNormalizeMultiPolygon(feature?.geometry);
  if (!multiPolygon) {
    return {
      ok: false,
      rejection: {
        index,
        reason: 'Invalid, non-polygonal, out-of-bounds, or Null Island geometry',
      },
    };
  }

  const sanitizedMeta = stripPiiProperties(feature.properties as Record<string, unknown> | undefined);
  const rawFeatureId =
    sanitizedMeta.OBJECTID ??
    sanitizedMeta.objectid ??
    sanitizedMeta.FID ??
    sanitizedMeta.ID ??
    feature.id ??
    index;

  const sourceFeatureId = String(rawFeatureId).slice(0, 120);
  const recordId = `${source.datasetId}-${sourceFeatureId}`.slice(0, 128);

  const reachName = String(
    sanitizedMeta.WETLAND_NA ??
      sanitizedMeta.NAME ??
      sanitizedMeta.RIVER_NAME ??
      sanitizedMeta.CATCHMENT ??
      sanitizedMeta.SUBTYPE ??
      source.name
  ).trim();

  const licenceStatus =
    commercialClearanceRef && commercialClearanceRef.trim().length > 0
      ? 'approved_commercial_redistribution'
      : 'coct_odp_pending_commercial_clearance';

  return {
    ok: true,
    record: {
      id: recordId,
      datasetId: source.datasetId,
      sourceFeatureId,
      hazardType: source.hazardType,
      recurrenceInterval: source.recurrenceInterval,
      watercourseOrReach: (reachName || source.name).slice(0, 255),
      sourceAuthority: source.sourceAuthority,
      gazetteRef: source.gazetteRef,
      regulatoryNotice: source.regulatoryNotice,
      effectiveDate: null,
      sourceUrl: source.arcgisQueryUrl,
      licenceStatus,
      metadata: sanitizedMeta,
      geometry: multiPolygon,
    },
  };
}

export interface IngestEnvironmentalHazardsOptions {
  inputGeoJsonPath?: string;
  outputDir: string;
  sourceConfig?: CoctHazardSourceConfig;
  commercialClearanceRef?: string | null;
  publishPaidTier?: boolean;
  skipDb?: boolean;
  exportPmtiles?: boolean;
  fetchImpl?: typeof fetch;
  dbUpsertBatch?: (records: NormalizedHazardRecord[]) => Promise<number>;
}

/**
 * Loads normalized hazard records into PostGIS in bounded batches.
 * Uses SQL_HOST / SQL_DB_NAME / SQL_USER / SQL_PASSWORD (never POSTGRES_URL).
 */
async function upsertRecordsToPostGis(records: NormalizedHazardRecord[]): Promise<number> {
  if (!process.env.SQL_HOST) {
    throw new Error('SQL_HOST is required to load records into PostGIS (or pass --skip-db).');
  }

  const { default: pg } = await import('pg');
  const pool = new pg.Pool({
    host: process.env.SQL_HOST,
    database: process.env.SQL_DB_NAME,
    user: process.env.SQL_USER,
    password: process.env.SQL_PASSWORD,
    max: 5,
    connectionTimeoutMillis: 15_000,
    idleTimeoutMillis: 30_000,
  });

  let upserted = 0;
  try {
    for (let i = 0; i < records.length; i += MAX_UPSERT_BATCH_SIZE) {
      const batch = records.slice(i, i + MAX_UPSERT_BATCH_SIZE);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const rec of batch) {
          await client.query(
            `
            INSERT INTO public.planning_environmental_hazard_zones (
              id, dataset_id, source_feature_id, hazard_type, recurrence_interval,
              watercourse_or_reach, source_authority, gazette_ref, regulatory_notice,
              effective_date, source_url, licence_status, metadata, retrieved_at, ingested_at, geom
            ) VALUES (
              $1, $2, $3, $4, $5,
              $6, $7, $8, $9,
              $10, $11, $12, $13::jsonb, NOW(), NOW(),
              ST_Multi(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON($14), 4326)))
            )
            ON CONFLICT (id) DO UPDATE SET
              dataset_id = EXCLUDED.dataset_id,
              source_feature_id = EXCLUDED.source_feature_id,
              hazard_type = EXCLUDED.hazard_type,
              recurrence_interval = EXCLUDED.recurrence_interval,
              watercourse_or_reach = EXCLUDED.watercourse_or_reach,
              source_authority = EXCLUDED.source_authority,
              gazette_ref = EXCLUDED.gazette_ref,
              regulatory_notice = EXCLUDED.regulatory_notice,
              source_url = EXCLUDED.source_url,
              licence_status = EXCLUDED.licence_status,
              metadata = EXCLUDED.metadata,
              ingested_at = NOW(),
              geom = EXCLUDED.geom
            `,
            [
              rec.id,
              rec.datasetId,
              rec.sourceFeatureId,
              rec.hazardType,
              rec.recurrenceInterval,
              rec.watercourseOrReach,
              rec.sourceAuthority,
              rec.gazetteRef,
              rec.regulatoryNotice,
              rec.effectiveDate,
              rec.sourceUrl,
              rec.licenceStatus,
              JSON.stringify(rec.metadata),
              JSON.stringify(rec.geometry),
            ]
          );
          upserted += 1;
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }
  } finally {
    await pool.end();
  }

  return upserted;
}

async function fetchArcGisFeatures(
  source: CoctHazardSourceConfig,
  fetchImpl: typeof fetch
): Promise<Feature[]> {
  const allFeatures: Feature[] = [];
  let offset = 0;
  const pageSize = 1000;

  while (true) {
    const url = new URL(source.arcgisQueryUrl);
    url.searchParams.set('where', '1=1');
    url.searchParams.set('outFields', '*');
    url.searchParams.set('outSR', '4326');
    url.searchParams.set('f', 'geojson');
    url.searchParams.set('resultOffset', String(offset));
    url.searchParams.set('resultRecordCount', String(pageSize));

    const res = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) {
      throw new Error(`ArcGIS query failed for ${source.datasetId}: HTTP ${res.status}`);
    }
    const payload = (await res.json()) as FeatureCollection & { exceededTransferLimit?: boolean };
    const pageFeatures = Array.isArray(payload.features) ? payload.features : [];
    allFeatures.push(...pageFeatures);

    if (pageFeatures.length < pageSize && !payload.exceededTransferLimit) {
      break;
    }
    offset += pageFeatures.length;
    if (pageFeatures.length === 0) break;
  }

  return allFeatures;
}

/**
 * Executes the offline municipal environmental hazard ingestion pipeline.
 */
export async function ingestEnvironmentalHazards(
  options: IngestEnvironmentalHazardsOptions
): Promise<{
  manifest: HazardIngestionManifest;
  accepted: NormalizedHazardRecord[];
  rejections: HazardFeatureRejection[];
}> {
  const clearanceRef = options.commercialClearanceRef?.trim() || null;

  // Guardrail: WC-COCT-05 requires written CoCT commercial redistribution clearance
  // before publishing bulk ingested ODP hazard tiles in paid tiers.
  if (options.publishPaidTier && !clearanceRef) {
    throw new Error(
      'WC-COCT-05 guardrail: Written City of Cape Town commercial redistribution clearance (--commercial-clearance-ref) is required before publishing bulk ODP hazard tiles to paid tiers.'
    );
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const sourcesToProcess = options.sourceConfig ? [options.sourceConfig] : [...COCT_HAZARD_SOURCES];

  const accepted: NormalizedHazardRecord[] = [];
  const rejections: HazardFeatureRejection[] = [];
  const datasetsIngested: HazardIngestionManifest['datasetsIngested'] = [];

  for (const source of sourcesToProcess) {
    let rawFeatures: Feature[];
    if (options.inputGeoJsonPath) {
      const content = fs.readFileSync(options.inputGeoJsonPath, 'utf8');
      const parsed = JSON.parse(content) as FeatureCollection;
      rawFeatures = Array.isArray(parsed.features) ? parsed.features : [];
    } else {
      rawFeatures = await fetchArcGisFeatures(source, fetchImpl);
    }

    let sourceAccepted = 0;
    let sourceRejected = 0;

    rawFeatures.forEach((feat, idx) => {
      const outcome = validateAndNormalizeHazardFeature(feat, source, idx, clearanceRef);
      if (outcome.ok) {
        accepted.push(outcome.record);
        sourceAccepted += 1;
      } else {
        rejections.push(outcome.rejection);
        sourceRejected += 1;
      }
    });

    datasetsIngested.push({
      datasetId: source.datasetId,
      hazardType: source.hazardType,
      featureCount: sourceAccepted,
      rejectedCount: sourceRejected,
    });
  }

  fs.mkdirSync(options.outputDir, { recursive: true });
  const ndjsonPath = path.join(options.outputDir, 'environmental_hazards.ndjson');
  const ndjsonLines = accepted.map((rec) =>
    JSON.stringify({
      type: 'Feature',
      id: rec.id,
      properties: {
        hazard_id: rec.id,
        dataset_id: rec.datasetId,
        hazard_type: rec.hazardType,
        recurrence_interval: rec.recurrenceInterval,
        watercourse_or_reach: rec.watercourseOrReach,
        source_authority: rec.sourceAuthority,
      },
      geometry: rec.geometry,
    })
  );
  const ndjsonPayload = ndjsonLines.join('\n') + (ndjsonLines.length > 0 ? '\n' : '');
  fs.writeFileSync(ndjsonPath, ndjsonPayload, 'utf8');
  const ndjsonSha256 = crypto.createHash('sha256').update(ndjsonPayload).digest('hex');

  if (!options.skipDb && accepted.length > 0) {
    const loader = options.dbUpsertBatch ?? upsertRecordsToPostGis;
    await loader(accepted);
  }

  let pmtilesPath: string | null = null;
  if (options.exportPmtiles && accepted.length > 0) {
    const targetPmtiles = path.join(options.outputDir, 'environmental_hazards.pmtiles');
    const result = spawnSync(
      'tippecanoe',
      [
        '-o',
        targetPmtiles,
        '--force',
        '--layer=environmental_hazards',
        '--minimum-zoom=9',
        '--maximum-zoom=16',
        '--no-tile-size-limit',
        '--no-feature-limit',
        ndjsonPath,
      ],
      { encoding: 'utf8' }
    );
    if (result.status !== 0) {
      throw new Error(`tippecanoe failed: ${result.stderr || result.error?.message || 'unknown error'}`);
    }
    pmtilesPath = targetPmtiles;
  }

  const manifest: HazardIngestionManifest = {
    generatedAt: new Date().toISOString(),
    licenceRef: 'WC-COCT-05',
    commercialRedistributionCleared: Boolean(clearanceRef),
    commercialClearanceRef: clearanceRef,
    paidTierPublishable: Boolean(options.publishPaidTier && clearanceRef),
    datasetsIngested,
    unmappedDatasets: [DATA_007_FLOODLINE_STATUS],
    totalAccepted: accepted.length,
    totalRejected: rejections.length,
    ndjsonSha256,
    pmtilesPath,
  };

  fs.writeFileSync(
    path.join(options.outputDir, 'environmental_hazards.manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
    'utf8'
  );

  return { manifest, accepted, rejections };
}

function parseCliArgs(argv: string[]): IngestEnvironmentalHazardsOptions {
  const args = new Map<string, string | boolean>();
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args.set(token, next);
        i += 1;
      } else {
        args.set(token, true);
      }
    }
  }

  return {
    inputGeoJsonPath: typeof args.get('--input') === 'string' ? String(args.get('--input')) : undefined,
    outputDir: typeof args.get('--out') === 'string' ? String(args.get('--out')) : 'artifacts/environmental-hazards',
    commercialClearanceRef:
      typeof args.get('--commercial-clearance-ref') === 'string'
        ? String(args.get('--commercial-clearance-ref'))
        : null,
    publishPaidTier: Boolean(args.get('--publish-paid-tier')),
    skipDb: Boolean(args.get('--skip-db') || args.get('--dry-run')),
    exportPmtiles: Boolean(args.get('--export-tiles')),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cliOptions = parseCliArgs(process.argv.slice(2));
  ingestEnvironmentalHazards(cliOptions)
    .then(({ manifest }) => {
      console.log(JSON.stringify(manifest, null, 2));
    })
    .catch((err) => {
      console.error('[ingest-environmental-hazards] Failed:', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    });
}
