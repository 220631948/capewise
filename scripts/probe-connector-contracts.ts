/**
 * ============================================================
 * FILE: scripts/probe-connector-contracts.ts
 * PURPOSE:
 *   Live upstream contract verification script for CapeWise's typed
 *   open-data connectors:
 *   1. Executes BigQuery `dryRun: true` validation on every server-owned
 *      `planet_features` OSM query (zero bytes billed).
 *   2. Validates live OpenAQ v3 `/v3/locations` and `/v3/locations/{id}/latest`
 *      responses against the shared Zod schemas.
 *
 * RESPONSIBILITIES:
 *   - Validate all BigQuery OSM templates via `dryRun: true` when credentials exist
 *   - Validate live OpenAQ v3 responses against Zod schemas when OPENAQ_API_KEY exists
 *   - Skip cleanly with an explicit notice when credentials are absent in local dev
 *   - Return structured pass/fail/skipped diagnostics for CLI and smoke-test integration
 *
 * ARCHITECTURE ROLE:
 *   Staging/release-candidate contract probe invoked standalone via
 *   `npm run smoke:contracts` or integrated inside `scripts/smoke-test-deployment.ts`.
 *
 * KEY ELEMENTS:
 *   - isRequireConnectorProbesEnabled()
 *   - runBigQueryDryRunProbe()
 *   - runOpenAqV3SchemaProbe()
 *   - runConnectorContractProbes()
 *
 * DEPENDENCIES:
 *   - @google-cloud/bigquery (BigQuery)
 *   - ../src/server/connectors/bigqueryOsmConnector.ts
 *   - ../src/server/connectors/openAqV3Connector.ts
 *
 * DATA FLOW:
 *   Input: Environment credentials (GOOGLE_APPLICATION_CREDENTIALS / BIGQUERY_PROJECT_ID,
 *          OPENAQ_API_KEY) or injected test clients
 *   Output: Structured ConnectorProbeSummary + terminal logs + exit code 0/1
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to catch upstream BigQuery `planet_features` and OpenAQ v3
 *     schema drift before deployment.
 *   - 2026-12-30: Switched OpenAQ v3 probe to the shared `buildOpenAqV3LocationsUrl`
 *     and `buildOpenAqV3LatestUrl` builders (no legacy v2 sort params, bypasses cache)
 *     and prioritized eligible nearby stations when probing `/latest`.
 *   - 2026-12-30: Added fail-closed enforcement via `--require-contracts` and
 *     `REQUIRE_CONNECTOR_PROBES=true` so skipped probes fail production gates.
 *   - 2027-01-01: Reported OpenAQ v3 per-station license-metadata presence,
 *     commercial allowlist compliance, and upstream provider/owner metadata
 *     counts during live `/v3/locations` schema probes.
 * ============================================================
 */

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BigQuery } from '@google-cloud/bigquery';
import {
  getAllOsmContractQueries,
  type BigQueryOsmQueryOptions,
} from '../src/server/connectors/bigqueryOsmConnector.ts';
import {
  OpenAqV3LatestResponseSchema,
  OpenAqV3LocationsResponseSchema,
  buildOpenAqV3LatestUrl,
  buildOpenAqV3LocationsUrl,
  resolveApprovedOpenAqLicense,
  selectEligibleOpenAqV3Locations,
  selectFallbackOpenAqV3Location,
} from '../src/server/connectors/openAqV3Connector.ts';

export type ProbeStatus = 'passed' | 'failed' | 'skipped';

export interface SingleProbeOutcome {
  name: string;
  status: ProbeStatus;
  detail: string;
  estimatedBytesProcessed?: string;
}

export interface ConnectorProbeSummary {
  ok: boolean;
  outcomes: SingleProbeOutcome[];
}

export interface DryRunBigQueryClientLike {
  createQueryJob(
    options: BigQueryOsmQueryOptions & { dryRun: true },
  ): Promise<[{ metadata?: { statistics?: { totalBytesProcessed?: string } } }]>;
}

export interface BigQueryDryRunProbeOptions {
  hasCredentials?: () => boolean;
  createBigQueryClient?: () => DryRunBigQueryClientLike;
}

export async function runBigQueryDryRunProbe(
  opts: BigQueryDryRunProbeOptions = {},
): Promise<SingleProbeOutcome[]> {
  const hasCreds =
    opts.hasCredentials ??
    (() =>
      Boolean(
        process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.BIGQUERY_PROJECT_ID,
      ));

  if (!hasCreds()) {
    return [
      {
        name: 'bigquery:osm_dry_run',
        status: 'skipped',
        detail:
          'Skipped BigQuery dryRun contract probe: neither GOOGLE_APPLICATION_CREDENTIALS nor BIGQUERY_PROJECT_ID is configured (0 bytes billed).',
      },
    ];
  }

  const createClient =
    opts.createBigQueryClient ??
    (() => new BigQuery() as unknown as DryRunBigQueryClientLike);

  let client: DryRunBigQueryClientLike;
  try {
    client = createClient();
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return [
      {
        name: 'bigquery:client_init',
        status: 'failed',
        detail: `BigQuery client initialization failed: ${message}`,
      },
    ];
  }

  const queries = getAllOsmContractQueries();
  const outcomes: SingleProbeOutcome[] = [];

  for (const entry of queries) {
    try {
      const [job] = await client.createQueryJob({
        ...entry.options,
        dryRun: true,
      });
      const estimatedBytes =
        job?.metadata?.statistics?.totalBytesProcessed ?? '0';
      outcomes.push({
        name: `bigquery:${entry.name}`,
        status: 'passed',
        detail: `dryRun validated (0 bytes billed, estimated scan ${estimatedBytes} bytes)`,
        estimatedBytesProcessed: estimatedBytes,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      outcomes.push({
        name: `bigquery:${entry.name}`,
        status: 'failed',
        detail: `dryRun schema validation failed: ${message}`,
      });
    }
  }

  return outcomes;
}

export interface OpenAqSchemaProbeOptions {
  apiKey?: string | null;
  lat?: number;
  lon?: number;
  radiusMeters?: number;
  limit?: number;
  timeoutMs?: number;
  nowMs?: number;
  fetchImpl?: typeof fetch;
}

export async function runOpenAqV3SchemaProbe(
  opts: OpenAqSchemaProbeOptions = {},
): Promise<SingleProbeOutcome[]> {
  const apiKey = opts.apiKey !== undefined ? opts.apiKey : process.env.OPENAQ_API_KEY;
  if (!apiKey) {
    return [
      {
        name: 'openaq:v3_schema',
        status: 'skipped',
        detail:
          'Skipped OpenAQ v3 live schema probe: OPENAQ_API_KEY is not configured.',
      },
    ];
  }

  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  const lat = opts.lat ?? -33.9249;
  const lon = opts.lon ?? 18.4241;
  const radiusMeters = opts.radiusMeters ?? 25_000;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const nowMs = opts.nowMs ?? Date.now();
  const headers = { 'X-API-Key': apiKey };
  const outcomes: SingleProbeOutcome[] = [];

  // Always bypass the connector discovery cache in live contract probes.
  const locationsUrl = buildOpenAqV3LocationsUrl({
    lat,
    lon,
    radiusMeters,
    limit: opts.limit,
  });
  try {
    const locRes = await fetchFn(locationsUrl, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!locRes.ok) {
      outcomes.push({
        name: 'openaq:v3_locations',
        status: 'failed',
        detail: `GET /v3/locations returned HTTP ${locRes.status}`,
      });
      return outcomes;
    }

    const locJson = await locRes.json();
    const parsedLocations = OpenAqV3LocationsResponseSchema.safeParse(locJson);
    if (!parsedLocations.success) {
      outcomes.push({
        name: 'openaq:v3_locations',
        status: 'failed',
        detail: `OpenAQ v3 /locations Zod validation failed: ${parsedLocations.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      });
      return outcomes;
    }

    const returnedLocations = parsedLocations.data.results;
    const withLicenseMetadataCount = returnedLocations.filter(
      (loc) => Array.isArray(loc.licenses) && loc.licenses.length > 0,
    ).length;
    const commercialLicensedCount = returnedLocations.filter(
      (loc) => resolveApprovedOpenAqLicense(loc, nowMs) !== null,
    ).length;
    const withAttributionMetadataCount = returnedLocations.filter(
      (loc) => Boolean(loc.provider?.name?.trim() || loc.owner?.name?.trim()),
    ).length;

    outcomes.push({
      name: 'openaq:v3_locations',
      status: 'passed',
      detail: `Validated /v3/locations schema (${returnedLocations.length} location(s) returned; license metadata present on ${withLicenseMetadataCount}/${returnedLocations.length}, ${commercialLicensedCount}/${returnedLocations.length} commercially allowlisted, ${withAttributionMetadataCount}/${returnedLocations.length} with provider/owner metadata)`,
    });

    const eligibleLocations = selectEligibleOpenAqV3Locations({
      queryLat: lat,
      queryLon: lon,
      locations: parsedLocations.data.results,
      nowMs,
      maxDistanceKm: radiusMeters / 1000,
    });
    const targetLoc =
      eligibleLocations[0]?.location ??
      selectFallbackOpenAqV3Location(lat, lon, parsedLocations.data.results);
    if (!targetLoc) {
      outcomes.push({
        name: 'openaq:v3_latest',
        status: 'skipped',
        detail: 'No OpenAQ v3 location found within probe radius to check /latest.',
      });
      return outcomes;
    }

    const latestUrl = buildOpenAqV3LatestUrl(targetLoc.id);
    const latestRes = await fetchFn(latestUrl, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!latestRes.ok) {
      outcomes.push({
        name: 'openaq:v3_latest',
        status: 'failed',
        detail: `GET /v3/locations/${targetLoc.id}/latest returned HTTP ${latestRes.status}`,
      });
      return outcomes;
    }

    const latestJson = await latestRes.json();
    const parsedLatest = OpenAqV3LatestResponseSchema.safeParse(latestJson);
    if (!parsedLatest.success) {
      outcomes.push({
        name: 'openaq:v3_latest',
        status: 'failed',
        detail: `OpenAQ v3 /latest Zod validation failed: ${parsedLatest.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      });
      return outcomes;
    }

    outcomes.push({
      name: 'openaq:v3_latest',
      status: 'passed',
      detail: `Validated /v3/locations/${targetLoc.id}/latest schema (${parsedLatest.data.results.length} sensor reading(s))`,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    outcomes.push({
      name: 'openaq:v3_schema',
      status: 'failed',
      detail: `OpenAQ v3 contract probe error: ${message}`,
    });
  }

  return outcomes;
}

export interface ConnectorContractProbesOptions {
  bigquery?: BigQueryDryRunProbeOptions;
  openAq?: OpenAqSchemaProbeOptions;
  requireContracts?: boolean;
}

export function isRequireConnectorProbesEnabled(
  argv: readonly string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (argv.includes('--require-contracts')) {
    return true;
  }
  return env.REQUIRE_CONNECTOR_PROBES?.trim().toLowerCase() === 'true';
}

export async function runConnectorContractProbes(
  opts: ConnectorContractProbesOptions = {},
): Promise<ConnectorProbeSummary> {
  const [bqOutcomes, aqOutcomes] = await Promise.all([
    runBigQueryDryRunProbe(opts.bigquery),
    runOpenAqV3SchemaProbe(opts.openAq),
  ]);
  const outcomes = [...bqOutcomes, ...aqOutcomes];
  const requireContracts = opts.requireContracts ?? false;
  const ok = requireContracts
    ? outcomes.every((o) => o.status === 'passed')
    : outcomes.every((o) => o.status !== 'failed');
  return { ok, outcomes };
}

function isDirectCliRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(resolve(entry)).href;
}

if (isDirectCliRun()) {
  const requireContracts = isRequireConnectorProbesEnabled();
  runConnectorContractProbes({ requireContracts })
    .then((summary) => {
      console.log('====================================================');
      console.log('CAPEWISE CONNECTOR CONTRACT PROBES');
      console.log(
        `Mode: ${requireContracts ? 'REQUIRED (fail-closed)' : 'optional (skip when credentials unset)'}`,
      );
      console.log('====================================================');
      for (const outcome of summary.outcomes) {
        const isFailClosedSkip = outcome.status === 'skipped' && requireContracts;
        const tag =
          outcome.status === 'passed'
            ? '✓ [PASS]'
            : isFailClosedSkip
              ? '✗ [FAIL]'
              : outcome.status === 'skipped'
                ? '○ [SKIP]'
                : '✗ [FAIL]';
        const logFn =
          outcome.status === 'failed' || isFailClosedSkip ? console.error : console.log;
        const detail = isFailClosedSkip
          ? `Skipped while fail-closed enforcement is active (--require-contracts / REQUIRE_CONNECTOR_PROBES=true): ${outcome.detail}`
          : outcome.detail;
        logFn(`  ${tag} ${outcome.name} — ${detail}`);
      }
      console.log('====================================================');
      if (!summary.ok) {
        process.exit(1);
      }
    })
    .catch((err: unknown) => {
      console.error('Fatal error running connector contract probes:', err);
      process.exit(1);
    });
}
