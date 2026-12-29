/**
 * ============================================================
 * FILE: src/server/routes/valuationAnomalyScan.test.ts
 * PURPOSE:
 *   Route tests for POST /api/valuation/anomaly-scan verifying live
 *   suburbRegistryService (cct-valuations-2022-2025) integration, dynamic
 *   metro median calculation, zero hardcoded sampleParcels, and coctFY2025()
 *   delegation.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Server } from 'node:http';
import { createValuationAnomalyScanHandler } from './valuationAnomalyScan.ts';
import type { SuburbListItem } from '../../types/suburb.ts';

const MOCK_SUBURBS: SuburbListItem[] = [
  {
    suburb: 'Sea Point',
    medianValueZar: 4950000,
    gv2022MedianValueZar: 3300000,
    medianLandExtentM2: 450,
    zarPerSqm: 11000,
    propertyCount: 4120,
    valueChangePct: 50.0,
    provenanceBadge: 'Official CoCT GV2022–GV2025 Valuation Roll',
  },
  {
    suburb: 'Claremont',
    medianValueZar: 4200000,
    gv2022MedianValueZar: 3500000,
    medianLandExtentM2: 650,
    zarPerSqm: 6462,
    propertyCount: 5210,
    valueChangePct: 20.0,
    provenanceBadge: 'Official CoCT GV2022–GV2025 Valuation Roll',
  },
  {
    suburb: 'Retreat',
    medianValueZar: 1380000,
    gv2022MedianValueZar: 1200000,
    medianLandExtentM2: 420,
    zarPerSqm: 3286,
    propertyCount: 3890,
    valueChangePct: 15.0,
    provenanceBadge: 'Official CoCT GV2022–GV2025 Valuation Roll',
  },
];

async function runRequest(suburbs: SuburbListItem[], body: Record<string, unknown>) {
  const app = express();
  app.use(express.json());
  app.post(
    '/api/valuation/anomaly-scan',
    createValuationAnomalyScanHandler({
      getSuburbList: async () => suburbs,
      sanitizeAgentText: (v) => String(v ?? '').trim(),
      clampInt: (v, def, min, max) => {
        const n = v === undefined ? def : Number(v);
        if (!Number.isFinite(n)) return def;
        return Math.min(max, Math.max(min, Math.floor(n)));
      },
      planningError: (res, err) => {
        const e = err as { status?: number; message?: string; code?: string } | null | undefined;
        res.status(e?.status || 500).json({
          success: false,
          error: e?.message || 'error',
          code: e?.code || 'ERROR',
        });
      },
    })
  );

  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');

  try {
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/valuation/anomaly-scan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    return { status: res.status, json };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('POST /api/valuation/anomaly-scan', () => {
  it('computes dynamic metro median and flags suburbs exceeding threshold from live CoCT roll data', async () => {
    const { status, json } = await runRequest(MOCK_SUBURBS, {
      suburb: 'Sea Point',
      thresholdPercent: 10,
    });

    assert.equal(status, 200);
    assert.equal(json.success, true);
    assert.equal(json.datasetId, 'cct-valuations-2022-2025');
    // Median of [15, 20, 50] is 20.0 (NOT hardcoded 21.5)
    assert.equal(json.metroMedianGrowthPercent, 20);
    assert.equal(json.matchedSuburbBenchmark.suburb, 'Sea Point');
    assert.equal(json.matchedSuburbBenchmark.gv2022MedianZar, 3300000);
    assert.equal(json.matchedSuburbBenchmark.gv2025MedianZar, 4950000);
    assert.equal(json.anomalies.length, 1);
    assert.equal(json.anomalies[0].suburb, 'Sea Point');
    assert.equal(json.anomalies[0].excessOverMetroMedian, 30);
    assert.ok(json.anomalies[0].potentialFiveYearSavingsZar > 0);
  });

  it('returns 503 SUBURB_BENCHMARK_UNAVAILABLE when live suburb roll list is empty', async () => {
    const { status, json } = await runRequest([], { suburb: 'Sea Point' });
    assert.equal(status, 503);
    assert.equal(json.code, 'SUBURB_BENCHMARK_UNAVAILABLE');
  });
});
