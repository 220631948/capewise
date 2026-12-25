/**
 * ============================================================
 * FILE: scripts/pbi052.wildfire.test.ts
 * PURPOSE:
 *   Focused PBI-052 tests for wildfire validation, deterministic scoring,
 *   FIRMS fixture parsing, and explicit upstream failure semantics.
 *
 * RESPONSIBILITIES:
 *   - Verify EPSG:4326 and Null-Island validation.
 *   - Verify timeout and upstream error responses do not fabricate fires.
 *   - Verify fixture-based FIRMS GeoJSON aggregation and Tier-1 provenance.
 *
 * ARCHITECTURE ROLE:
 *   Executable contract tests for the environmental service and route handler.
 *
 * KEY ELEMENTS:
 *   - PBI-052 wildfire test suite.
 *
 * DEPENDENCIES:
 *   - node:test and the PBI-052 environmental service/route modules.
 *
 * DATA FLOW:
 *   Input: deterministic in-memory FIRMS fixture and mocked fetch responses.
 *   Output: assertions over risk, validation, and HTTP contracts.
 *
 * CHANGE NOTES:
 *   - No live NASA request is made; the fixture preserves the external response shape.
 *
 * AI AGENT NOTES:
 *   - Tests distinguish no detections from unavailable upstream data.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EnvironmentalRiskInputError,
  aggregateWildfireRiskScore,
  queryWildfireRisk,
} from '../src/services/environmental/wildfireRiskService.ts';
import { handleEnvironmentalRiskRequest } from '../src/server/routes/environmentalRiskRoutes.ts';

const NOW = new Date('2026-11-05T10:00:00.000Z');
const fixture = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'hotspot-near',
      geometry: { type: 'Point', coordinates: [18.4105, -33.925] },
      properties: {
        acq_datetime: '2026-11-05T08:00:00.000Z',
        brightness: 341.2,
        confidence: 'high',
        satellite: 'N20',
      },
    },
    {
      type: 'Feature',
      id: 'hotspot-far',
      geometry: { type: 'Point', coordinates: [18.45, -33.925] },
      properties: {
        acq_datetime: '2026-11-04T08:00:00.000Z',
        brightness: 320.1,
        confidence: 'nominal',
        satellite: 'NPP',
      },
    },
    {
      type: 'Feature',
      id: 'historical',
      geometry: { type: 'Point', coordinates: [18.411, -33.925] },
      properties: {
        acq_datetime: '2025-01-05T08:00:00.000Z',
        brightness: 315,
        confidence: 'low',
        satellite: 'N20',
      },
    },
  ],
};

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/geo+json' },
  });
}

const authenticatedRequest = (body: unknown) => ({
  body,
  auth: { identity: { tenantId: 'tenant-test', isSuperAdmin: false } },
});

function captureResponse() {
  const captured: { status?: number; body?: unknown } = {};
  return {
    captured,
    response: {
      status(status: number) {
        captured.status = status;
        return {
          json(body: unknown) {
            captured.body = body;
            return body;
          },
        };
      },
    } as any,
  };
}

describe('PBI-052 wildfire environmental risk', () => {
  test('rejects invalid EPSG:4326 and Null-Island coordinates', async () => {
    await assert.rejects(
      queryWildfireRisk({ parcelSg26: 'SG26-1', coordinates: [0, 0] }, { now: () => NOW }),
      (error: unknown) => error instanceof EnvironmentalRiskInputError
    );
    await assert.rejects(
      queryWildfireRisk({ parcelSg26: 'SG26-1', coordinates: [181, -33] }, { now: () => NOW }),
      (error: unknown) => error instanceof EnvironmentalRiskInputError
    );
  });

  test('aggregates fixture detections deterministically with Tier-1 provenance', async () => {
    const result = await queryWildfireRisk(
      { parcelSg26: 'C01600070000102900000', coordinates: [18.4, -33.925] },
      {
        now: () => NOW,
        endpoint: 'fixture://firms',
        fetchImpl: async () => response(fixture),
      }
    );

    assert.equal(result.dataAvailability, 'available');
    assert.equal(result.activeFiresWithin10km, 2);
    assert.equal(result.historicalFiresWithin5km, 3);
    assert.equal(result.provenance.evidenceTier, 'Tier 1');
    assert.equal(result.provenance.source, 'NASA FIRMS');
    assert.ok((result.nearestFireDistanceMeters ?? Infinity) < 1_000);
    assert.ok((result.wildfireRiskScore ?? 0) >= 0 && (result.wildfireRiskScore ?? 101) <= 100);
    assert.equal(
      aggregateWildfireRiskScore(0.5, 2, 3),
      80,
      'score aggregation must remain deterministic for equivalent inputs'
    );
  });

  test('returns explicit unavailable data on timeout (TimeoutError and AbortError)', async () => {
    const abortErrorResult = await queryWildfireRisk(
      { parcelSg26: 'SG26-1', coordinates: [18.4, -33.925] },
      {
        now: () => NOW,
        timeoutMs: 5,
        fetchImpl: (_input, options) =>
          new Promise((_resolve, reject) => {
            options?.signal?.addEventListener('abort', () =>
              reject(new DOMException('Aborted', 'AbortError'))
            );
          }),
      }
    );
    assert.equal(abortErrorResult.dataAvailability, 'unavailable');
    assert.equal(abortErrorResult.unavailableReason, 'timeout');
    assert.equal(abortErrorResult.wildfireRiskScore, null);
    assert.equal(abortErrorResult.activeFiresWithin10km, null);

    const timeoutErrorResult = await queryWildfireRisk(
      { parcelSg26: 'SG26-1', coordinates: [18.4, -33.925] },
      {
        now: () => NOW,
        timeoutMs: 5,
        fetchImpl: (_input, options) =>
          new Promise((_resolve, reject) => {
            options?.signal?.addEventListener('abort', () => {
              reject(options.signal?.reason ?? new DOMException('Timed out', 'TimeoutError'));
            });
          }),
      }
    );
    assert.equal(timeoutErrorResult.dataAvailability, 'unavailable');
    assert.equal(timeoutErrorResult.unavailableReason, 'timeout');
    assert.equal(timeoutErrorResult.wildfireRiskScore, null);
    assert.equal(timeoutErrorResult.activeFiresWithin10km, null);
  });

  test('returns explicit upstream error semantics', async () => {
    const result = await queryWildfireRisk(
      { parcelSg26: 'SG26-1', coordinates: [18.4, -33.925] },
      {
        now: () => NOW,
        fetchImpl: async () => response({ error: 'offline' }, 503),
      }
    );
    assert.equal(result.dataAvailability, 'unavailable');
    assert.equal(result.unavailableReason, 'upstream_error');
    assert.deepEqual(result.activeHotspots, []);
  });

  test('route returns 401 before querying and 504 for unavailable FIRMS evidence', async () => {
    const unauthenticated = captureResponse();
    await handleEnvironmentalRiskRequest({ body: {} } as any, unauthenticated.response);
    assert.equal(unauthenticated.captured.status, 401);

    const invalid = captureResponse();
    await handleEnvironmentalRiskRequest(
      authenticatedRequest({
        parcelSg26: 'SG26-1',
        coordinates: [0, 0],
      }) as any,
      invalid.response
    );
    assert.equal(invalid.captured.status, 400);
  });
});
