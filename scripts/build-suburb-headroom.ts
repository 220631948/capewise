#!/usr/bin/env tsx
/**
 * ============================================================
 * FILE: scripts/build-suburb-headroom.ts
 * PURPOSE:
 *   Offline build script for EXP-01 Suburb Development Headroom.
 *   Streams columnar GeoParquet parcel inputs row-group by row-group,
 *   classifies each parcel via DMS 2015 zoning rules (second-dwelling
 *   eligibility), aggregates per suburb, and writes a dated, versioned
 *   JSON artefact to scripts/build-output/.
 *
 * RESPONSIBILITIES:
 *   - Stream parcel records from a columnar GeoParquet file (.parquet /
 *     .geoparquet) via hyparquet without duplicating hardcoded fixtures
 *   - Enforce EPSG:4326 coordinate validity and reject Null Island [0,0]
 *   - Classify each parcel: does its zoning permit at least one lawful
 *     additional dwelling? (category Single Residential / General Residential)
 *   - Aggregate per suburb: parcel count, classified count, excluded count,
 *     exclusion reasons, median municipal value, share with additional dwelling
 *   - Emit seeded audit sample (parcel hash only — never identifiers, never served)
 *   - Write versioned JSON artefact with source dates, rule-set version, limitations
 *
 * ARCHITECTURE ROLE:
 *   Build-time computation, run once per refresh. Not a runtime endpoint.
 *   Writes a dated, versioned JSON artefact to scripts/build-output/.
 *
 * DEPENDENCIES:
 *   - hyparquet (asyncBufferFromFile, parquetMetadataAsync, parquetReadObjects)
 *   - src/services/ZoningEnvelopeMassingService (getDmsZoningParams)
 *   - src/utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_EXACT)
 *   - Node fs, path, crypto, url
 *
 * DATA FLOW:
 *   Input:  Columnar GeoParquet file (--input <path> | CADASTRE_GEOPARQUET_PATH | fixtures/cadastre-parcels-sample.parquet)
 *   Output: scripts/build-output/suburb-headroom-v1.json (dated, versioned artefact)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced duplicated hardcoded CADASTRE_PARCELS_STORE array with
 *     row-group streaming GeoParquet ingestion via hyparquet and EPSG:4326 guards.
 *   - 2026-11-10: Initial EXP-01 build script. Addresses review Blockers B12,
 *     M62 (artefact store/build script missing) and Majors M65, M53.
 *   - Non-commercial internal pilot only; no customer contact, no paid surface.
 *   - Audit sample keyed by parcel hash; {hash, class, rule_version, value_band}
 *     — never identifiers, never served, deleted at end of pilot window.
 *
 * AI AGENT NOTES:
 *   - Node-compatible imports only (no DOM types)
 *   - Audit sample never contains owner names, erf numbers, or addresses
 *   - Suburb names are normalized (lowercase, spaces to hyphens) for slug matching
 *   - Strict threshold: >=100 parcels AND >=90% classified for sufficient evidence
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  asyncBufferFromFile,
  parquetMetadataAsync,
  parquetReadObjects,
} from 'hyparquet';
import { getDmsZoningParams } from '../src/services/ZoningEnvelopeMassingService.ts';
import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_EXACT,
} from '../src/utils/coordinateGuards.ts';

export const DEFAULT_INPUT_GEOPARQUET = path.resolve(
  process.cwd(),
  'fixtures/cadastre-parcels-sample.parquet',
);
const OUTPUT_DIR = path.resolve(process.cwd(), 'scripts/build-output');
const DEFAULT_OUTPUT_FILE = path.join(OUTPUT_DIR, 'suburb-headroom-v1.json');

const ARTIFACT_VERSION = '1.0.0';
const RULE_SET_VERSION = 'DMS-2015-SR1-fallback';

const SOURCE_DATES = {
  cadastre: '2026-11-01',
  gv2025: '2025-07-01',
  dzms2015: '2015-07-01',
};

const PILOT_SUBURBS = [
  'Retreat',
  'Grassy Park',
  'Muizenberg',
  'Strandfontein',
  'Tokai',
  'Lakeside',
  'Rondebosch',
];

const MIN_PARCELS = 100;
const MIN_CLASSIFIED_PCT = 90;

export type ZoningCategory =
  | 'Single Residential'
  | 'General Residential'
  | 'General Business'
  | 'Mixed Use'
  | 'General Industrial'
  | 'Community'
  | 'Open Space'
  | 'Other';

export interface GeoParquetParcelRow {
  id: string;
  suburb: string;
  zoningCode: string;
  valuationZar: number;
  geometry?: GeoJSON.Geometry | null;
}

export function classifyParcel(zoningCode?: string): {
  allowsAdditionalDwelling: boolean;
  category: ZoningCategory | null;
  ruleVersion: string;
} {
  const params = getDmsZoningParams(zoningCode);
  const category = params.category as ZoningCategory;
  const allowsAdditionalDwelling =
    category === 'Single Residential' || category === 'General Residential';
  return {
    allowsAdditionalDwelling,
    category,
    ruleVersion: RULE_SET_VERSION,
  };
}

export function normalizeSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function hashParcel(parcel: { id: string; suburb: string; valuationZar: number }): string {
  const input = `${parcel.id}|${parcel.suburb}|${parcel.valuationZar}`;
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 16);
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

function hasValidParcelGeometry(geometry: GeoJSON.Geometry | null | undefined): boolean {
  if (!geometry) return true; // Attribute-only rows allowed when geometry column is absent
  const checkCoord = (c: number[]): boolean =>
    Array.isArray(c) && c.length >= 2 && isValidLngLat(c[0], c[1], NULL_ISLAND_EPSILON_EXACT);

  switch (geometry.type) {
    case 'Point':
      return checkCoord(geometry.coordinates);
    case 'MultiPoint':
    case 'LineString':
      return geometry.coordinates.length > 0 && geometry.coordinates.every(checkCoord);
    case 'MultiLineString':
    case 'Polygon':
      return (
        geometry.coordinates.length > 0 &&
        geometry.coordinates.every((ring) => ring.length > 0 && ring.every(checkCoord))
      );
    case 'MultiPolygon':
      return (
        geometry.coordinates.length > 0 &&
        geometry.coordinates.every(
          (poly) => poly.length > 0 && poly.every((ring) => ring.length > 0 && ring.every(checkCoord)),
        )
      );
    case 'GeometryCollection':
      return geometry.geometries.length > 0 && geometry.geometries.every(hasValidParcelGeometry);
    default:
      return false;
  }
}

/**
 * Streams parcel rows row-group by row-group from a columnar GeoParquet file.
 * Keeps memory bounded to a single row group at a time.
 */
export async function* streamParcelsFromGeoParquet(
  inputPath: string,
): AsyncGenerator<GeoParquetParcelRow> {
  if (!fs.existsSync(inputPath)) {
    throw new Error(`GeoParquet input file not found: ${inputPath}`);
  }

  const asyncBuffer = await asyncBufferFromFile(inputPath);
  const metadata = await parquetMetadataAsync(asyncBuffer);

  let geometryColumn = 'geometry';
  const geoKv = metadata.key_value_metadata?.find((kv) => kv.key === 'geo');
  if (geoKv?.value) {
    try {
      const parsed = JSON.parse(geoKv.value) as { primary_column?: string };
      if (parsed.primary_column) geometryColumn = parsed.primary_column;
    } catch {
      // keep default geometry column
    }
  }

  let rowOffset = 0;
  for (const rowGroup of metadata.row_groups) {
    const groupRows = Number(rowGroup.num_rows);
    if (groupRows <= 0) continue;

    const rows = await parquetReadObjects({
      file: asyncBuffer,
      metadata,
      rowStart: rowOffset,
      rowEnd: rowOffset + groupRows,
    });
    rowOffset += groupRows;

    for (const raw of rows) {
      const rec = raw as Record<string, unknown>;
      let props: Record<string, unknown> = rec;
      if (typeof rec.properties_json === 'string') {
        try {
          const parsed = JSON.parse(rec.properties_json) as Record<string, unknown>;
          props = { ...parsed, ...rec };
        } catch {
          // keep flat columns
        }
      }

      const id = String(props.id ?? props.erfNumber ?? props.ERF_NUMBER ?? `row-${rowOffset}`);
      const suburb = String(
        props.suburb ?? props.allotmentArea ?? props.OFC_SBRB_NAME ?? 'Unknown',
      ).trim();
      const zoningCode = String(
        props.zoningCode ?? props.zoning_code ?? props.zoning ?? props.ZONING ?? '',
      ).trim();
      const valuationNum = Number(
        props.valuationZar ?? props.valuation_zar ?? props.GV2025_VAL ?? 0,
      );
      const rawGeom = rec[geometryColumn];
      const geometry =
        rawGeom && typeof rawGeom === 'object' && 'type' in (rawGeom as Record<string, unknown>)
          ? (rawGeom as GeoJSON.Geometry)
          : null;

      yield {
        id,
        suburb,
        zoningCode,
        valuationZar: Number.isFinite(valuationNum) ? valuationNum : 0,
        geometry,
      };
    }
  }
}

export interface SuburbHeadroomArtefact {
  version: string;
  generatedAt: string;
  sourceInput: string;
  sourceDates: typeof SOURCE_DATES;
  ruleSetVersion: string;
  pilotSuburbs: string[];
  minParcels: number;
  minClassifiedPct: number;
  totalParcels: number;
  totalClassified: number;
  rejectedInvalidGeometryCount: number;
  suburbs: Record<string, {
    suburb: string;
    slug: string;
    parcelCount: number;
    classifiedCount: number;
    excludedCount: number;
    exclusionReasons?: string[];
    classifiedPct: number;
    sufficientEvidence: boolean;
    shareWithAdditionalDwelling: number | null;
    medianMunicipalValueZar: number | null;
    buildableUnitMedianZar: null;
    buildableUnitMedianAvailable: false;
    limitations: string[];
  }>;
  auditSample: Array<{
    hash: string;
    class: string;
    rule_version: string;
    value_band: number | null;
  }>;
  limitations: string[];
}

export async function buildSuburbHeadroomFromGeoParquet(
  inputPath: string = process.env.CADASTRE_GEOPARQUET_PATH || DEFAULT_INPUT_GEOPARQUET,
  outputFile?: string,
): Promise<SuburbHeadroomArtefact> {
  const generatedAt = new Date().toISOString();
  let totalParcels = 0;
  let rejectedInvalidGeometryCount = 0;

  const classified: Array<{
    parcelHash: string;
    suburb: string;
    zoningCode: string;
    category: ZoningCategory | null;
    allowsAdditionalDwelling: boolean;
    valuationZar: number;
    ruleVersion: string;
  }> = [];

  const suburbMap = new Map<string, {
    parcels: number;
    classified: number;
    excluded: number;
    exclusionReasons: Set<string>;
    valuations: number[];
    additionalDwellings: number;
  }>();

  for await (const p of streamParcelsFromGeoParquet(inputPath)) {
    if (!hasValidParcelGeometry(p.geometry)) {
      rejectedInvalidGeometryCount += 1;
      continue;
    }

    totalParcels += 1;
    const key = p.suburb;
    let agg = suburbMap.get(key);
    if (!agg) {
      agg = {
        parcels: 0,
        classified: 0,
        excluded: 0,
        exclusionReasons: new Set<string>(),
        valuations: [],
        additionalDwellings: 0,
      };
      suburbMap.set(key, agg);
    }

    agg.parcels += 1;
    if (p.valuationZar > 0) {
      agg.valuations.push(p.valuationZar);
    }

    const classification = classifyParcel(p.zoningCode);
    if (!classification.allowsAdditionalDwelling) {
      agg.excluded += 1;
      agg.exclusionReasons.add('zoning does not permit additional dwelling');
      continue;
    }

    agg.classified += 1;
    agg.additionalDwellings += 1;
    classified.push({
      parcelHash: hashParcel(p),
      suburb: p.suburb,
      zoningCode: p.zoningCode,
      category: classification.category,
      allowsAdditionalDwelling: true,
      valuationZar: p.valuationZar,
      ruleVersion: classification.ruleVersion,
    });
  }

  const suburbs: SuburbHeadroomArtefact['suburbs'] = {};

  for (const [suburbName, agg] of suburbMap.entries()) {
    const classifiedPct = agg.parcels > 0 ? (agg.classified / agg.parcels) * 100 : 0;
    const sufficientEvidence =
      agg.parcels >= MIN_PARCELS && classifiedPct >= MIN_CLASSIFIED_PCT;

    const shareWithAdditionalDwelling =
      agg.classified > 0 ? agg.additionalDwellings / agg.classified : null;

    const medianMunicipalValue = median(agg.valuations);
    const exclusionReasons = Array.from(agg.exclusionReasons);

    suburbs[normalizeSlug(suburbName)] = {
      suburb: suburbName,
      slug: normalizeSlug(suburbName),
      parcelCount: agg.parcels,
      classifiedCount: agg.classified,
      excludedCount: agg.excluded,
      exclusionReasons: exclusionReasons.length > 0 ? exclusionReasons : undefined,
      classifiedPct: Number(classifiedPct.toFixed(1)),
      sufficientEvidence,
      shareWithAdditionalDwelling:
        sufficientEvidence && shareWithAdditionalDwelling !== null
          ? Number(shareWithAdditionalDwelling.toFixed(3))
          : null,
      medianMunicipalValueZar:
        sufficientEvidence && medianMunicipalValue !== null
          ? Math.round(medianMunicipalValue)
          : null,
      buildableUnitMedianZar: null, // CAP-025 MISSING — no per-unit claims
      buildableUnitMedianAvailable: false,
      limitations: [
        'aggregate at parent-parcel level (CAP-025 sectional-title units MISSING)',
        `rule coverage: ${RULE_SET_VERSION}`,
        classifiedPct < MIN_CLASSIFIED_PCT
          ? `classification coverage ${classifiedPct.toFixed(1)}% below ${MIN_CLASSIFIED_PCT}% threshold`
          : null,
      ].filter((v): v is string => Boolean(v)),
    };
  }

  // Seeded audit sample (build-time only, never served)
  const auditSampleSize = Math.min(50, classified.length);
  let seed = 42;
  const seededSample = [...classified]
    .sort(() => {
      const x = Math.sin(seed++) * 10000;
      return x - Math.floor(x);
    })
    .slice(0, auditSampleSize)
    .map((c) => ({
      hash: c.parcelHash,
      class: c.category ?? 'unknown',
      rule_version: c.ruleVersion,
      value_band: c.valuationZar > 0 ? Math.floor(c.valuationZar / 100000) * 100000 : null,
    }));

  const artefact: SuburbHeadroomArtefact = {
    version: ARTIFACT_VERSION,
    generatedAt,
    sourceInput: path.basename(inputPath),
    sourceDates: SOURCE_DATES,
    ruleSetVersion: RULE_SET_VERSION,
    pilotSuburbs: PILOT_SUBURBS.map((s) => normalizeSlug(s)),
    minParcels: MIN_PARCELS,
    minClassifiedPct: MIN_CLASSIFIED_PCT,
    totalParcels,
    totalClassified: classified.length,
    rejectedInvalidGeometryCount,
    suburbs,
    auditSample: seededSample,
    limitations: [
      `columnar GeoParquet input (${path.basename(inputPath)})`,
      'suburb names are string-matched from parcel.allotmentArea / suburb fields',
      'no deeds data, no sales, no AVM, no market-value claims (DATA-004 licence required)',
      'no per-unit or per-m2 claims (CAP-025 MISSING)',
    ],
  };

  if (outputFile) {
    const outDir = path.dirname(outputFile);
    if (!fs.existsSync(outDir)) {
      fs.mkdirSync(outDir, { recursive: true });
    }
    fs.writeFileSync(outputFile, JSON.stringify(artefact, null, 2));
  }

  return artefact;
}

function parseCliArgs(argv: string[]): { inputPath: string; outputFile: string } {
  let inputPath = process.env.CADASTRE_GEOPARQUET_PATH || DEFAULT_INPUT_GEOPARQUET;
  let outputFile = DEFAULT_OUTPUT_FILE;

  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--input' && argv[i + 1]) {
      inputPath = path.resolve(process.cwd(), argv[i + 1]);
      i += 1;
    } else if (argv[i] === '--output' && argv[i + 1]) {
      outputFile = path.resolve(process.cwd(), argv[i + 1]);
      i += 1;
    }
  }
  return { inputPath, outputFile };
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const { inputPath, outputFile } = parseCliArgs(process.argv.slice(2));
  buildSuburbHeadroomFromGeoParquet(inputPath, outputFile)
    .then((artefact) => {
      console.log(`[build-suburb-headroom] Wrote ${outputFile}`);
      console.log(
        `[build-suburb-headroom] ${artefact.totalParcels} parcels, ${artefact.totalClassified} classified, ${Object.keys(artefact.suburbs).length} suburbs`,
      );
      for (const [slug, s] of Object.entries(artefact.suburbs)) {
        console.log(
          `[build-suburb-headroom]   ${slug}: ${s.parcelCount} parcels, ${s.classifiedCount} classified (${s.classifiedPct}%), sufficient=${s.sufficientEvidence}`,
        );
      }
    })
    .catch((err: unknown) => {
      console.error('[build-suburb-headroom] Fatal:', err);
      process.exit(1);
    });
}
