/**
 * ============================================================
 * FILE: src/server/routes/valuationAnomalyScan.test.ts
 * PURPOSE:
 *   Unit and HTTP route tests for POST /api/valuation/anomaly-scan
 *   verifying live suburb-level GV2022/GV2025 roll metrics, zero
 *   fabricated sampleParcels, and clean upstream error mapping.
 *
 * RESPONSIBILITIES:
 *   - Assert matched suburb returns live metrics and zero fabricated parcels
 *   - Assert metro-wide scan computes live median growth (never hardcoded 21.5)
 *   - Assert unmatched suburb returns null matchedSuburb and null median
 *   - Assert upstream errors map to 502 and TimeoutError maps to 504
 *
 * ARCHITECTURE ROLE:
 *   Regression gate protecting POST /api/valuation/anomaly-scan from
 *   reintroducing hardcoded sampleParcels or synthetic medians.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express + node:http
 *   - ./valuationAnomalyScan.ts and ../text/sanitizeAgentText.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created with the live suburb benchmark migration.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Server } from 'node:http';
import { createValuationAnomalyScanHandler } from './valuationAnomalyScan.ts';
import { sanitizeAgentText } from '../text/sanitizeAgentText.ts';
import type { SuburbListItem } from '../../types/suburb.ts';

const MOCK_SUBURBS: SuburbListItem[] = [
  {
    suburb: 'Claremont',
    medianValueZar: 4100000,
    zarPerSqm: 6200,
    propertyCount: 5120,
    valueChangePct: 18.4,
    provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
  },
  {
    suburb: 'Sea Point',
    medianValueZar: 5900000,
    zarPerSqm: 14800,
    propertyCount: 3890,
    valueChangePct: 29.6,
    provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
  },
  {
    suburb: 'Retreat',
    medianValueZar: 1350000,
    zarPerSqm: 3100,
    propertyCount: 6410,
    valueChangePct: 14.2,
    provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
  },
];

async function startServer(getSuburbList: () => Promise<SuburbListItem[]>) {
  const app = express();
  app.use(express.json());
  app.post(
    '/api/valuation/anomaly-scan',
    createValuationAnomalyScanHandler({
      getSuburbList,
      sanitizeAgentText,
      clampInt: (v, def, min, max) => {
        const n = v === undefined ? def : Number(v);
        if (!Number.isFinite(n)) return def;
        return Math.min(max, Math.max(min, Math.floor(n)));
      },
      planningError: (res, err) => {
        res.status(err?.status || 500).json({
          success: false,
          error: err?.message || 'Planning request failed',
          code: err?.code || 'PLANNING_ERROR',
        });
      },
    })
  );

  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no ephemeral port');
  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
}

test('anomaly-scan returns live matched suburb metrics with zero fabricated sampleParcels', async () => {
  const { server, baseUrl } = await startServer(async () => MOCK_SUBURBS);
  try {
    const res = await fetch(`${baseUrl}/api/valuation/anomaly-scan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ suburb: 'Claremont', thresholdPercent: 15 }),
    });
    assert.equal(res.status, 200);
    const json: any = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.suburb, 'Claremont');
    assert.equal(json.matchedSuburb.suburb, 'Claremont');
    assert.equal(json.matchedSuburb.valueChangePct, 18.4);
    assert.equal(json.medianSuburbGrowthPercent, 18.4);
    assert.equal(json.scannedParcelsCount, 0);
    assert.equal(json.anomalousCount, 0);
    assert.deepEqual(json.anomalies, []);
    assert.equal(json.provenance.granularity, 'suburb_aggregate');
    assert.equal(json.provenance.parcelLevelDataAvailable, false);
    assert.equal(json.provenance.datasetId, 'cct-valuations-2022-2025');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('anomaly-scan computes live metro-wide median growth and filters suburb benchmarks by threshold', async () => {
  const { server, baseUrl } = await startServer(async () => MOCK_SUBURBS);
  try {
    const res = await fetch(`${baseUrl}/api/valuation/anomaly-scan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ suburb: 'Cape Town Metro', thresholdPercent: 25 }),
    });
    assert.equal(res.status, 200);
    const json: any = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.matchedSuburb, null);
    // Median of [14.2, 18.4, 29.6] = 18.4 (not hardcoded 21.5)
    assert.equal(json.medianSuburbGrowthPercent, 18.4);
    assert.equal(json.scannedSuburbsCount, 3);
    assert.equal(json.anomalousSuburbsCount, 1);
    assert.equal(json.suburbBenchmarks.length, 1);
    assert.equal(json.suburbBenchmarks[0].suburb, 'Sea Point');
    assert.deepEqual(json.anomalies, []);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('anomaly-scan returns null matchedSuburb and null median when suburb is not in live roll', async () => {
  const { server, baseUrl } = await startServer(async () => MOCK_SUBURBS);
  try {
    const res = await fetch(`${baseUrl}/api/valuation/anomaly-scan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ suburb: 'Atlantis Industrial', thresholdPercent: 20 }),
    });
    assert.equal(res.status, 200);
    const json: any = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.matchedSuburb, null);
    assert.equal(json.medianSuburbGrowthPercent, null);
    assert.deepEqual(json.suburbBenchmarks, []);
    assert.deepEqual(json.anomalies, []);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('anomaly-scan maps upstream failures to 502 and TimeoutError to 504', async () => {
  const srv502 = await startServer(async () => {
    throw new Error('Upstream down');
  });
  try {
    const res = await fetch(`${srv502.baseUrl}/api/valuation/anomaly-scan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ suburb: 'Claremont' }),
    });
    assert.equal(res.status, 502);
    const json: any = await res.json();
    assert.equal(json.code, 'UPSTREAM_UNAVAILABLE');
  } finally {
    await new Promise<void>((resolve) => srv502.server.close(() => resolve()));
  }

  const srv504 = await startServer(async () => {
    const err = new Error('Timed out');
    err.name = 'TimeoutError';
    throw err;
  });
  try {
    const res = await fetch(`${srv504.baseUrl}/api/valuation/anomaly-scan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ suburb: 'Claremont' }),
    });
    assert.equal(res.status, 504);
    const json: any = await res.json();
    assert.equal(json.code, 'UPSTREAM_TIMEOUT');
  } finally {
    await new Promise<void>((resolve) => srv504.server.close(() => resolve()));
  }
});
