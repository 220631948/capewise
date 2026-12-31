/**
 * ============================================================
 * FILE: src/server/connectors/connectorContracts.test.ts
 * PURPOSE:
 *   Unit tests for scripts/probe-connector-contracts.ts verifying
 *   BigQuery `dryRun: true` validation, OpenAQ v3 Zod schema probing,
 *   failure reporting on schema drift, and clean credential-absent skips.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  runBigQueryDryRunProbe,
  runConnectorContractProbes,
  runOpenAqV3SchemaProbe,
} from '../../../scripts/probe-connector-contracts.ts';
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
