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
  let callIndex = 0;
  const v3Fetch = (async () => {
    callIndex += 1;
    if (callIndex === 1) {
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

  const passOutcomes = await runOpenAqV3SchemaProbe({
    apiKey: 'probe-test-key',
    fetchImpl: v3Fetch,
  });
  assert.equal(passOutcomes.length, 2);
  assert.ok(passOutcomes.every((o) => o.status === 'passed'));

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
