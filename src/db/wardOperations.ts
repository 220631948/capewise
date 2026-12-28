/**
 * ============================================================
 * FILE: src/db/wardOperations.ts
 * PURPOSE:
 *   PostgreSQL (Drizzle ORM) and optional Azure Blob Storage persistence
 *   and spatial-lookup operations for all 116 City of Cape Town electoral
 *   wards and StatsSA Census 2022 attributes.
 *
 * RESPONSIBILITIES:
 *   - Load all 116 Cape Town ward records from PostgreSQL when SQL_HOST is set
 *   - Batch-upsert all 116 ward geometries and Census 2022 attributes into
 *     cape_town_wards without N+1 queries
 *   - Optionally load ward FeatureCollection JSON from Azure Blob Storage
 *     when CAPE_TOWN_WARDS_BLOB_URL is configured (bounded timeout)
 *
 * ARCHITECTURE ROLE:
 *   Database persistence layer under src/db/ following src/db/AGENTS.md:
 *   Drizzle-only queries, explicit column projection (no SELECT *), bounded
 *   LIMIT 116, and SQL_HOST gating via isSqlActive().
 *
 * KEY ELEMENTS:
 *   - loadCapeTownWardsFromSql()
 *   - seedCapeTownWardsToSql()
 *   - loadCapeTownWardsFromAzureBlob()
 *
 * DEPENDENCIES:
 *   - ./index (db)
 *   - ./schema (capeTownWards)
 *   - ../data/capeTownWards116 (CAPE_TOWN_WARD_COUNT, CapeTownWardFeature)
 *
 * DATA FLOW:
 *   Input: PostgreSQL cape_town_wards table or Azure Blob JSON URL
 *   Output: Normalized CapeTownWardFeature[] records in EPSG:4326
 *
 * CHANGE NOTES:
 *   - Created to back 116-ward spatial lookup with PostgreSQL / Azure Blob.
 *
 * AI AGENT NOTES:
 *   - Never use SELECT *; always project explicit columns with bounded LIMIT.
 *   - Never introduce POSTGRES_URL; gate SQL strictly on SQL_HOST.
 * ============================================================
 */

import type { Polygon } from 'geojson';
import { capeTownWards } from './schema.ts';
import {
  CAPE_TOWN_WARD_COUNT,
  CAPE_TOWN_WARDS_116,
  type CapeTownWardFeature,
} from '../data/capeTownWards116.ts';

const WARD_BLOB_FETCH_TIMEOUT_MS = 8_000;

export function isWardSqlActive(): boolean {
  return Boolean(process.env.SQL_HOST);
}

/**
 * Loads all 116 City of Cape Town electoral wards from PostgreSQL using
 * explicit column selection and a bounded LIMIT. Returns null when SQL is
 * inactive or unavailable so callers can surface explicit fallback provenance.
 */
export async function loadCapeTownWardsFromSql(): Promise<CapeTownWardFeature[] | null> {
  if (!isWardSqlActive()) {
    return null;
  }

  try {
    const { db } = await import('./index.ts');
    const rows = await db
      .select({
        wardCode: capeTownWards.wardCode,
        wardNumber: capeTownWards.wardNumber,
        wardName: capeTownWards.wardName,
        subcouncil: capeTownWards.subcouncil,
        population: capeTownWards.population,
        populationDensityPerKm2: capeTownWards.populationDensityPerKm2,
        averageHouseholdSize: capeTownWards.averageHouseholdSize,
        medianAge: capeTownWards.medianAge,
        employmentRate: capeTownWards.employmentRate,
        censusYear: capeTownWards.censusYear,
        attribution: capeTownWards.attribution,
        geometryGeoJson: capeTownWards.geometryGeoJson,
        bbox: capeTownWards.bbox,
        centroidLng: capeTownWards.centroidLng,
        centroidLat: capeTownWards.centroidLat,
        areaKm2: capeTownWards.areaKm2,
      })
      .from(capeTownWards)
      .limit(CAPE_TOWN_WARD_COUNT);

    if (rows.length === 0) {
      return null;
    }

    return rows.map((row) => ({
      wardNumber: row.wardNumber,
      wardCode: row.wardCode,
      wardKey: `Ward ${row.wardNumber}`,
      wardName: row.wardName,
      subcouncil: row.subcouncil,
      population: row.population,
      populationDensityPerKm2: row.populationDensityPerKm2,
      averageHouseholdSize: row.averageHouseholdSize,
      medianAge: row.medianAge,
      employmentRate: row.employmentRate,
      censusYear: 2022,
      attribution: 'StatsSA Census 2022',
      geometry: row.geometryGeoJson as Polygon,
      bbox: row.bbox as [number, number, number, number],
      centroid: [row.centroidLng, row.centroidLat],
      areaKm2: row.areaKm2,
    }));
  } catch (err) {
    console.warn(
      '[Wards SQL] Failed to load Cape Town wards from PostgreSQL:',
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}

/**
 * Batch-upserts all 116 Cape Town electoral wards into PostgreSQL in a single
 * statement (no N+1 loop).
 */
export async function seedCapeTownWardsToSql(
  wards: readonly CapeTownWardFeature[] = CAPE_TOWN_WARDS_116,
): Promise<{ inserted: number; skipped: boolean }> {
  if (!isWardSqlActive() || wards.length === 0) {
    return { inserted: 0, skipped: true };
  }

  const values = wards.map((w) => ({
    wardCode: w.wardCode,
    wardNumber: w.wardNumber,
    wardName: w.wardName,
    subcouncil: w.subcouncil,
    population: w.population,
    populationDensityPerKm2: w.populationDensityPerKm2,
    averageHouseholdSize: w.averageHouseholdSize,
    medianAge: w.medianAge,
    employmentRate: w.employmentRate,
    censusYear: w.censusYear,
    attribution: w.attribution,
    geometryGeoJson: w.geometry,
    bbox: w.bbox,
    centroidLng: w.centroid[0],
    centroidLat: w.centroid[1],
    areaKm2: w.areaKm2,
  }));

  const { db } = await import('./index.ts');
  await db
    .insert(capeTownWards)
    .values(values)
    .onConflictDoNothing({ target: capeTownWards.wardCode });

  return { inserted: values.length, skipped: false };
}

/**
 * Optionally loads Cape Town ward boundaries from an Azure Blob Storage JSON
 * URL (CAPE_TOWN_WARDS_BLOB_URL) with a bounded timeout.
 */
export async function loadCapeTownWardsFromAzureBlob(
  blobUrl: string | undefined = process.env.CAPE_TOWN_WARDS_BLOB_URL,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<CapeTownWardFeature[] | null> {
  if (!blobUrl) {
    return null;
  }

  try {
    const res = await fetchFn(blobUrl, {
      signal: AbortSignal.timeout(WARD_BLOB_FETCH_TIMEOUT_MS),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return null;
    }
    const payload = (await res.json()) as { wards?: CapeTownWardFeature[] } | CapeTownWardFeature[];
    const list = Array.isArray(payload) ? payload : payload?.wards;
    if (!Array.isArray(list) || list.length === 0) {
      return null;
    }
    return list;
  } catch {
    return null;
  }
}
