/**
 * ============================================================
 * FILE: src/server/services/firmsLoader.test.ts
 * PURPOSE:
 *   Unit tests for the shared server-side NASA FIRMS VIIRS CSV loader.
 *
 * RESPONSIBILITIES:
 *   - Verify UTC ISO timestamp combination from acq_date and acq_time.
 *   - Verify CSV parsing of latitude, longitude, bright_ti4, brightness,
 *     confidence, satellite, acq_date, and acq_time with Null-Island filtering.
 *   - Verify missing API key, timeout, HTTP error, and byte-size limit errors.
 *
 * ARCHITECTURE ROLE:
 *   Offline unit test suite for src/server/services/firmsLoader.ts.
 *
 * KEY ELEMENTS:
 *   - buildFirmsIsoDatetime tests
 *   - parseFirmsCsv tests
 *   - loadFirmsRecords fail-loud and size-bound tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./firmsLoader.ts
 *
 * DATA FLOW:
 *   Input: deterministic FIRMS CSV fixtures and stubbed fetch implementations.
 *   Output: assertions on normalized records and typed FirmsLoaderError values.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created with the shared FIRMS loader extraction.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FIRMS_DAY_RANGE,
  FirmsLoaderError,
  IN_PROCESS_FIRMS_PROVENANCE_ENDPOINT,
  buildFirmsIsoDatetime,
  buildFirmsProvenanceEndpoint,
  loadFirmsRecords,
  parseFirmsCsv,
} from './firmsLoader.ts';

describe('firmsLoader — timestamp normalization and CSV parsing', () => {
  test('buildFirmsIsoDatetime combines acq_date and acq_time into UTC ISO strings', () => {
    assert.equal(buildFirmsIsoDatetime('2026-11-05', '0815'), '2026-11-05T08:15:00.000Z');
    assert.equal(buildFirmsIsoDatetime('2026-11-05', '815'), '2026-11-05T08:15:00.000Z');
    assert.equal(buildFirmsIsoDatetime('2026-11-05', '45'), '2026-11-05T00:45:00.000Z');
    assert.equal(buildFirmsIsoDatetime('2026-11-05', 0), '2026-11-05T00:00:00.000Z');
    assert.equal(buildFirmsIsoDatetime('2026-11-05', '08:15'), '2026-11-05T08:15:00.000Z');
    assert.equal(buildFirmsIsoDatetime('2026-11-05'), '2026-11-05T00:00:00.000Z');
    assert.equal(
      buildFirmsIsoDatetime('2026-11-05T08:15:00Z'),
      '2026-11-05T08:15:00.000Z',
    );
    assert.equal(buildFirmsIsoDatetime('2026-02-31', '0815'), null);
    assert.equal(buildFirmsIsoDatetime('2026-11-05', '2599'), null);
    assert.equal(buildFirmsIsoDatetime('', '0815'), null);
  });

  test('parseFirmsCsv parses VIIRS columns and filters invalid/Null-Island rows', () => {
    const csv = [
      'latitude,longitude,bright_ti4,acq_date,acq_time,satellite,confidence',
      '-33.925,18.4105,341.2,2026-11-05,0815,N20,high',
      '-34.10,19.20,305.5,2026-11-04,5,NPP,nominal',
      '0,0,320.0,2026-11-05,0815,N20,high',
      'not-a-lat,18.40,320.0,2026-11-05,0815,N20,high',
    ].join('\n');

    const records = parseFirmsCsv(csv);
    assert.equal(records.length, 2);
    assert.deepEqual(records[0], {
      latitude: -33.925,
      longitude: 18.4105,
      bright_ti4: 341.2,
      brightness: 341.2,
      confidence: 'high',
      satellite: 'N20',
      acq_date: '2026-11-05',
      acq_time: '0815',
      acq_datetime: '2026-11-05T08:15:00.000Z',
    });
    assert.deepEqual(records[1], {
      latitude: -34.1,
      longitude: 19.2,
      bright_ti4: 305.5,
      brightness: 305.5,
      confidence: 'nominal',
      satellite: 'NPP',
      acq_date: '2026-11-04',
      acq_time: '5',
      acq_datetime: '2026-11-04T00:05:00.000Z',
    });
  });

  test('loadFirmsRecords throws typed FirmsLoaderError on missing key, HTTP error, timeout, and size overflow', async () => {
    const prevKey = process.env.FIRMS_MAP_KEY;
    delete process.env.FIRMS_MAP_KEY;
    try {
      await assert.rejects(
        loadFirmsRecords(),
        (err: unknown) => err instanceof FirmsLoaderError && err.reason === 'missing_api_key',
      );

      await assert.rejects(
        loadFirmsRecords({
          apiKey: 'TESTKEY',
          fetchImpl: async () => new Response('forbidden', { status: 403 }),
        }),
        (err: unknown) =>
          err instanceof FirmsLoaderError
          && err.reason === 'upstream_error'
          && err.upstreamStatus === 403,
      );

      await assert.rejects(
        loadFirmsRecords({
          apiKey: 'TESTKEY',
          timeoutMs: 5,
          fetchImpl: (_url, init) =>
            new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () =>
                reject(new DOMException('Timed out', 'TimeoutError')),
              );
            }),
        }),
        (err: unknown) => err instanceof FirmsLoaderError && err.reason === 'timeout',
      );

      await assert.rejects(
        loadFirmsRecords({
          apiKey: 'TESTKEY',
          maxBytes: 16,
          fetchImpl: async () =>
            new Response('latitude,longitude\n-33.92,18.42\n-33.93,18.43', { status: 200 }),
        }),
        (err: unknown) => err instanceof FirmsLoaderError && err.reason === 'invalid_response',
      );
    } finally {
      if (prevKey !== undefined) {
        process.env.FIRMS_MAP_KEY = prevKey;
      } else {
        delete process.env.FIRMS_MAP_KEY;
      }
    }
  });

  test('loadFirmsRecords requests 3-day NRT window by default and provenance reports /3', async () => {
    const requestedUrls: string[] = [];
    const records = await loadFirmsRecords({
      apiKey: 'TESTKEY',
      fetchImpl: async (input) => {
        requestedUrls.push(String(input));
        return new Response(
          'latitude,longitude,bright_ti4,acq_date,acq_time,satellite,confidence\n-33.925,18.4105,341.2,2026-11-03,1000,N20,high',
          { status: 200, headers: { 'content-type': 'text/csv' } },
        );
      },
    });

    assert.equal(DEFAULT_FIRMS_DAY_RANGE, 3);
    assert.equal(records.length, 1);
    assert.equal(
      requestedUrls[0],
      'https://firms.modaps.eosdis.nasa.gov/api/area/csv/TESTKEY/VIIRS_NOAA20_NRT/17.5,-35.0,24.5,-30.5/3',
    );
    assert.ok(IN_PROCESS_FIRMS_PROVENANCE_ENDPOINT.endsWith('/3'));
    assert.equal(
      buildFirmsProvenanceEndpoint(3),
      'nasa-firms:VIIRS_NOAA20_NRT/17.5,-35.0,24.5,-30.5/3',
    );
  });
});
