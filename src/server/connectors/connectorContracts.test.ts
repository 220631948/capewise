/**
 * ============================================================
 * FILE: src/server/connectors/connectorContracts.test.ts
 * PURPOSE:
 *   Unit tests for scripts/probe-connector-contracts.ts and Step 5 of
 *   scripts/smoke-test-deployment.ts verifying BigQuery `dryRun: true`
 *   validation, OpenAQ v3 Zod schema probing, failure reporting on schema
 *   drift, clean credential-absent skips in default mode, and fail-closed
 *   enforcement when `--require-contracts` or `REQUIRE_CONNECTOR_PROBES=true`
 *   is active.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import {
  isRequireConnectorProbesEnabled,
  runBigQueryDryRunProbe,
  runConnectorContractProbes,
  runOpenAqV3SchemaProbe,
} from '../../../scripts/probe-connector-contracts.ts';
import { reportConnectorContractOutcomes } from '../../../scripts/smoke-test-deployment.ts';
import { BIGQUERY_MAX_BYTES_BILLED } from './bigqueryOsmConnector.ts';

test('runBigQueryDryRunProbe skips cleanly with explicit notice when credentials are absent', async () => {
  const outcomes = await runBigQueryDryRunProbe({
    hasCredentials: () => false,
  });

  assert.equal(outcomes.length, 1);
  assert.equal(outcomes[0].status, 'skipped');
  assert.match(outcomes[0].detail, /dryRun/i);
  assert.match(outcomes[0].detail, /0 bytes billed/i);
});

test('runBigQueryDryRunProbe executes dryRun: true on all 6 OSM queries with zero bytes billed', async () => {
  const captured: Array<{ query: string; dryRun: boolean; maximumBytesBilled: string; useLegacySql: boolean; parameterMode: string }> = [];

  const outcomes = await runBigQueryDryRunProbe({
    hasCredentials: () => true,
    createBigQueryClient: () => ({
      async createQueryJob(options) {
        captured.push({
          query: options.query,
          dryRun: options.dryRun,
          maximumBytesBilled: options.maximumBytesBilled,
          useLegacySql: options.useLegacySql,
          parameterMode: options.parameterMode,
        });
        return [{ metadata: { statistics: { totalBytesProcessed: '1048576' } } }];
      },
    }),
  });

  assert.equal(captured.length, 6);
  assert.equal(outcomes.length, 6);
  for (const job of captured) {
    assert.equal(job.dryRun, true);
    assert.equal(job.maximumBytesBilled, BIGQUERY_MAX_BYTES_BILLED);
    assert.equal(job.useLegacySql, false);
    assert.equal(job.parameterMode, 'NAMED');
  }
  for (const outcome of outcomes) {
    assert.equal(outcome.status, 'passed');
    assert.equal(outcome.estimatedBytesProcessed, '1048576');
  }
});

test('runBigQueryDryRunProbe reports failure when BigQuery dryRun rejects a query', async () => {
  const outcomes = await runBigQueryDryRunProbe({
    hasCredentials: () => true,
    createBigQueryClient: () => ({
      async createQueryJob() {
        throw new Error('Unrecognized name: type at [2:20]');
      },
    }),
  });

  assert.equal(outcomes.length, 6);
  assert.ok(outcomes.every((o) => o.status === 'failed'));
  assert.match(outcomes[0].detail, /Unrecognized name: type/);
});

test('runOpenAqV3SchemaProbe skips cleanly when OPENAQ_API_KEY is absent', async () => {
  const outcomes = await runOpenAqV3SchemaProbe({ apiKey: null });
  assert.equal(outcomes.length, 1);
  assert.equal(outcomes[0].status, 'skipped');
  assert.match(outcomes[0].detail, /OPENAQ_API_KEY/);
});

test('runOpenAqV3SchemaProbe passes on authentic v3 payloads and fails on v2 schema drift', async () => {
  const seenUrls: string[] = [];
  const freshIso = new Date().toISOString();
  const staleIso = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();

  let callIndex = 0;
  const v3Fetch = (async (input: string | URL | Request) => {
    seenUrls.push(typeof input === 'string' ? input : input.toString());
    callIndex += 1;
    if (callIndex === 1) {
      return new Response(
        JSON.stringify({
          results: [
            {
              id: 2100,
              name: 'Stale Nearest Station',
              coordinates: { latitude: -33.9249, longitude: 18.4241 },
              datetimeLast: { utc: staleIso },
              sensors: [
                { id: 3900, parameter: { id: 2, name: 'pm25', units: 'µg/m³' } },
              ],
            },
            {
              id: 2101,
              name: 'Weather-Only Station',
              coordinates: { latitude: -33.926, longitude: 18.4241 },
              datetimeLast: { utc: freshIso },
              sensors: [
                { id: 3901, parameter: { id: 99, name: 'temperature', units: 'c' } },
              ],
            },
            {
              id: 2178,
              name: 'Cape Town CBD',
              coordinates: { latitude: -33.93, longitude: 18.4241 },
              datetimeLast: { utc: freshIso },
              provider: { id: 42, name: 'SAAQIS' },
              owner: { id: 7, name: 'City of Cape Town' },
              licenses: [{ id: 1, name: 'CC BY 4.0', dateTo: null }],
              sensors: [
                { id: 3917, parameter: { id: 2, name: 'pm25', units: 'µg/m³' } },
              ],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        results: [
          {
            datetime: { utc: freshIso },
            value: 8.7,
            sensorsId: 3917,
            locationsId: 2178,
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as unknown as typeof fetch;

  const passOutcomes = await runOpenAqV3SchemaProbe({
    apiKey: 'probe-test-key',
    fetchImpl: v3Fetch,
  });
  assert.equal(passOutcomes.length, 2);
  assert.ok(passOutcomes.every((o) => o.status === 'passed'));
  assert.match(passOutcomes[0].detail, /license metadata present on 1\/3/);
  assert.match(passOutcomes[0].detail, /1\/3 commercially allowlisted/);
  assert.match(passOutcomes[0].detail, /1\/3 with provider\/owner metadata/);
  assert.equal(
    seenUrls[0],
    'https://api.openaq.org/v3/locations?coordinates=-33.9249,18.4241&radius=25000&limit=25',
  );
  assert.doesNotMatch(seenUrls[0], /[?&](sort|order)=/);
  assert.match(seenUrls[1], /\/v3\/locations\/2178\/latest$/);

  // Now simulate upstream schema drift (v2 nested measurements)
  let driftIndex = 0;
  const driftFetch = (async () => {
    driftIndex += 1;
    if (driftIndex === 1) {
      return new Response(
        JSON.stringify({
          results: [
            {
              id: 2178,
              name: 'Cape Town CBD',
              coordinates: { latitude: -33.9249, longitude: 18.4241 },
              sensors: [],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        results: [
          {
            datetime: { utc: '2026-12-29T10:00:00Z' },
            measurements: [{ parameter: 'pm25', value: 8.7 }],
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as unknown as typeof fetch;

  const failSummary = await runConnectorContractProbes({
    bigquery: { hasCredentials: () => false },
    openAq: { apiKey: 'probe-test-key', fetchImpl: driftFetch },
  });
  assert.equal(failSummary.ok, false);
  const latestOutcome = failSummary.outcomes.find((o) => o.name === 'openaq:v3_latest');
  assert.equal(latestOutcome?.status, 'failed');
  assert.match(latestOutcome?.detail ?? '', /Zod validation failed/);
});

test('runOpenAqV3SchemaProbe uses shared v3 query builder without sort/order, selects eligible station, and bypasses cache', async () => {
  const nowMs = Date.parse('2026-12-30T12:00:00.000Z');
  const freshIso = '2026-12-30T11:00:00.000Z';
  const staleIso = '2026-12-28T09:00:00.000Z';
  const seenUrls: string[] = [];

  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    seenUrls.push(url);
    if (url.includes('/v3/locations?')) {
      return new Response(
        JSON.stringify({
          results: [
            // Closer but only temperature sensor -> ineligible
            {
              id: 5001,
              name: 'Weather Only Station',
              coordinates: { latitude: -33.9249, longitude: 18.4241 },
              datetimeLast: { utc: freshIso },
              sensors: [{ id: 1, parameter: { id: 99, name: 'temperature', units: 'c' } }],
            },
            // Closer but stale -> ineligible
            {
              id: 5002,
              name: 'Stale Pollutant Station',
              coordinates: { latitude: -33.925, longitude: 18.4241 },
              datetimeLast: { utc: staleIso },
              sensors: [{ id: 2, parameter: { id: 2, name: 'pm25', units: 'µg/m³' } }],
            },
            // Eligible station -> should be probed for /latest
            {
              id: 5003,
              name: 'Eligible Cape Town Station',
              coordinates: { latitude: -33.93, longitude: 18.4241 },
              datetimeLast: { utc: freshIso },
              provider: { id: 42, name: 'SAAQIS' },
              owner: { id: 7, name: 'City of Cape Town' },
              licenses: [{ id: 1, name: 'CC BY 4.0', dateTo: null }],
              sensors: [{ id: 3, parameter: { id: 2, name: 'pm25', units: 'µg/m³' } }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        results: [
          {
            datetime: { utc: freshIso },
            value: 10.2,
            sensorsId: 3,
            locationsId: 5003,
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as unknown as typeof fetch;

  const firstRun = await runOpenAqV3SchemaProbe({
    apiKey: 'probe-test-key',
    nowMs,
    fetchImpl: mockFetch,
  });
  assert.equal(firstRun.length, 2);
  assert.ok(firstRun.every((o) => o.status === 'passed'));

  const locationsUrl = new URL(seenUrls[0]);
  assert.equal(locationsUrl.pathname, '/v3/locations');
  assert.equal(locationsUrl.searchParams.get('coordinates'), '-33.9249,18.4241');
  assert.equal(locationsUrl.searchParams.get('radius'), '25000');
  assert.equal(Number(locationsUrl.searchParams.get('limit')), 25);
  assert.equal(locationsUrl.searchParams.has('sort'), false, 'probe must not send legacy sort param');
  assert.equal(locationsUrl.searchParams.has('order'), false, 'probe must not send legacy order param');
  assert.match(seenUrls[1], /\/v3\/locations\/5003\/latest$/);

  // Second run at the same coordinates must hit /v3/locations again (never read from cache)
  const secondRun = await runOpenAqV3SchemaProbe({
    apiKey: 'probe-test-key',
    nowMs: nowMs + 1_000,
    fetchImpl: mockFetch,
  });
  assert.equal(secondRun.length, 2);
  assert.ok(secondRun.every((o) => o.status === 'passed'));
  assert.equal(
    seenUrls.filter((u) => u.includes('/v3/locations?')).length,
    2,
    'contract probe must always bypass discovery cache',
  );
});

test('isRequireConnectorProbesEnabled honors --require-contracts and REQUIRE_CONNECTOR_PROBES=true', () => {
  assert.equal(isRequireConnectorProbesEnabled([], {}), false);
  assert.equal(
    isRequireConnectorProbesEnabled([], { REQUIRE_CONNECTOR_PROBES: 'false' }),
    false,
  );
  assert.equal(
    isRequireConnectorProbesEnabled([], { REQUIRE_CONNECTOR_PROBES: '' }),
    false,
  );
  assert.equal(isRequireConnectorProbesEnabled(['--require-contracts'], {}), true);
  assert.equal(
    isRequireConnectorProbesEnabled([], { REQUIRE_CONNECTOR_PROBES: 'true' }),
    true,
  );
  assert.equal(
    isRequireConnectorProbesEnabled([], { REQUIRE_CONNECTOR_PROBES: ' TRUE ' }),
    true,
  );
});

test('runConnectorContractProbes skips cleanly by default and fails closed when requireContracts is true', async () => {
  const defaultSummary = await runConnectorContractProbes({
    bigquery: { hasCredentials: () => false },
    openAq: { apiKey: null },
  });
  assert.equal(defaultSummary.ok, true);
  assert.equal(defaultSummary.outcomes.length, 2);
  assert.ok(defaultSummary.outcomes.every((o) => o.status === 'skipped'));

  const strictSummary = await runConnectorContractProbes({
    bigquery: { hasCredentials: () => false },
    openAq: { apiKey: null },
    requireContracts: true,
  });
  assert.equal(strictSummary.ok, false);
  assert.equal(strictSummary.outcomes.length, 2);
  assert.ok(strictSummary.outcomes.every((o) => o.status === 'skipped'));

  let aqCall = 0;
  const passingFetch = (async () => {
    aqCall += 1;
    if (aqCall === 1) {
      return new Response(
        JSON.stringify({
          results: [
            {
              id: 2178,
              name: 'Cape Town CBD',
              coordinates: { latitude: -33.9249, longitude: 18.4241 },
              datetimeLast: { utc: '2026-12-29T10:00:00Z' },
              sensors: [
                { id: 3917, parameter: { id: 2, name: 'pm25', units: 'µg/m³' } },
              ],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        results: [
          {
            datetime: { utc: '2026-12-29T10:00:00Z' },
            value: 8.7,
            sensorsId: 3917,
            locationsId: 2178,
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as unknown as typeof fetch;

  const strictPassSummary = await runConnectorContractProbes({
    bigquery: {
      hasCredentials: () => true,
      createBigQueryClient: () => ({
        async createQueryJob() {
          return [{ metadata: { statistics: { totalBytesProcessed: '512' } } }];
        },
      }),
    },
    openAq: { apiKey: 'probe-test-key', fetchImpl: passingFetch },
    requireContracts: true,
  });
  assert.equal(strictPassSummary.ok, true);
  assert.equal(strictPassSummary.outcomes.length, 8);
  assert.ok(strictPassSummary.outcomes.every((o) => o.status === 'passed'));
});

test('reportConnectorContractOutcomes logs [SKIP] in default mode and fails assertions in fail-closed mode', async () => {
  const summary = await runConnectorContractProbes({
    bigquery: { hasCredentials: () => false },
    openAq: { apiKey: null },
  });

  const defaultAssertions: Array<{ condition: boolean; testName: string; detail?: string }> = [];
  const defaultLogs: string[] = [];
  reportConnectorContractOutcomes(
    summary.outcomes,
    false,
    (condition, testName, detail) => {
      defaultAssertions.push({ condition, testName, detail });
    },
    (msg) => {
      defaultLogs.push(msg);
    },
  );
  assert.equal(defaultAssertions.length, 0);
  assert.equal(defaultLogs.length, 2);
  assert.ok(defaultLogs.every((line) => line.includes('[SKIP]')));

  const strictAssertions: Array<{ condition: boolean; testName: string; detail?: string }> = [];
  const strictLogs: string[] = [];
  reportConnectorContractOutcomes(
    summary.outcomes,
    true,
    (condition, testName, detail) => {
      strictAssertions.push({ condition, testName, detail });
    },
    (msg) => {
      strictLogs.push(msg);
    },
  );
  assert.equal(strictLogs.length, 0);
  assert.equal(strictAssertions.length, 2);
  assert.ok(strictAssertions.every((entry) => entry.condition === false));
  assert.match(strictAssertions[0].detail ?? '', /GOOGLE_APPLICATION_CREDENTIALS|BIGQUERY_PROJECT_ID/);
  assert.match(strictAssertions[1].detail ?? '', /OPENAQ_API_KEY/);
});

test('probe-connector-contracts CLI skips cleanly by default and exits 1 in fail-closed mode when credentials are unset', () => {
  const repoRoot = resolve(import.meta.dirname, '..', '..', '..');
  const tsxBin = resolve(repoRoot, 'node_modules', '.bin', 'tsx');
  const scriptPath = resolve(repoRoot, 'scripts', 'probe-connector-contracts.ts');

  const cleanEnv: NodeJS.ProcessEnv = { ...process.env };
  delete cleanEnv.GOOGLE_APPLICATION_CREDENTIALS;
  delete cleanEnv.BIGQUERY_PROJECT_ID;
  delete cleanEnv.OPENAQ_API_KEY;
  delete cleanEnv.REQUIRE_CONNECTOR_PROBES;

  const defaultRun = spawnSync(tsxBin, [scriptPath], {
    cwd: repoRoot,
    env: cleanEnv,
    encoding: 'utf8',
  });
  assert.equal(defaultRun.status, 0);
  assert.match(defaultRun.stdout, /\[SKIP\]/);

  const flagRun = spawnSync(tsxBin, [scriptPath, '--require-contracts'], {
    cwd: repoRoot,
    env: cleanEnv,
    encoding: 'utf8',
  });
  assert.equal(flagRun.status, 1);
  assert.match(flagRun.stderr, /GOOGLE_APPLICATION_CREDENTIALS/);
  assert.match(flagRun.stderr, /OPENAQ_API_KEY/);

  const envRun = spawnSync(tsxBin, [scriptPath], {
    cwd: repoRoot,
    env: { ...cleanEnv, REQUIRE_CONNECTOR_PROBES: 'true' },
    encoding: 'utf8',
  });
  assert.equal(envRun.status, 1);
  assert.match(envRun.stderr, /GOOGLE_APPLICATION_CREDENTIALS/);
  assert.match(envRun.stderr, /OPENAQ_API_KEY/);
});
