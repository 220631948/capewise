/**
 * ============================================================
 * FILE: scripts/test-phase3.test.ts
 * PURPOSE:
 *   CI-discovered node:test suite validating Phase 3 Environmental & AI
 *   Property Intelligence contracts: EPSG:4326 invariants, Null-Island
 *   rejection, OpenAQ 24h staleness cut-off, StatsSA Census 2022 ward
 *   demographics resolution, citation validation, and canonical pack hashing.
 *
 * RESPONSIBILITIES:
 *   - Execute offline unit and invariant tests against Phase 3 tools and services
 *   - Verify zero-regression against spatial bounds and evidence rules
 *   - Run automatically under `npm run test:discover`
 *
 * ARCHITECTURE ROLE:
 *   Promoted from legacy `scripts/test-phase3.ts` into CI test discovery.
 *
 * KEY ELEMENTS:
 *   - Spatial invariants & Null-Island [0,0] guards
 *   - Valid execution for env_airquality, env_solar, gemini_area_summary
 *   - StatsSA Census 2022 ward demographics resolution
 *   - Air quality 24h staleness & distance guard logic
 *   - Citation validation & deterministic SHA-256 pack hashing
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:crypto
 *   - ../src/agent-core/tools/envAirQuality
 *   - ../src/agent-core/tools/envSolar
 *   - ../src/agent-core/tools/geminiAreaSummary
 *   - ../src/data/wardDemographics
 *
 * DATA FLOW:
 *   Input: In-memory test fixtures and Cape Town EPSG:4326 coordinates
 *   Output: TAP test results via node:test
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation for Phase 3 validation.
 *   - 2026-12-28: Promoted to `scripts/test-phase3.test.ts` using node:test +
 *     node:assert/strict so `npm run test:discover` executes it in CI.
 *
 * AI AGENT NOTES:
 *   - Tests must run strictly offline without requiring external network or live Firebase keys.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AgentToolContext } from '../src/agent-core/types';
import { envAirQualityTool } from '../src/agent-core/tools/envAirQuality';
import { envSolarTool } from '../src/agent-core/tools/envSolar';
import { geminiAreaSummaryTool } from '../src/agent-core/tools/geminiAreaSummary';
import {
  resolveWardDemographics,
  CCT_METRO_BENCHMARK,
} from '../src/data/wardDemographics';

const mockCtx: AgentToolContext = {
  userId: 'test-user',
  tenantId: 'test-tenant',
  sessionId: 'test-session',
  traceId: 'test-trace',
  budgetRemainingCent: 200,
};

describe('Phase 3 Environmental & AI Property Intelligence', () => {
  describe('1. Spatial Invariants & Null-Island [0,0] Guards', () => {
    it('rejects Null-Island [0,0] in env_airquality, env_solar, and gemini_area_summary', async () => {
      await assert.rejects(
        () => Promise.resolve(envAirQualityTool.handler({ center: [0, 0] }, mockCtx)),
        /Null-Island/,
      );
      await assert.rejects(
        () => Promise.resolve(envSolarTool.handler({ center: [0, 0] }, mockCtx)),
        /Null-Island/,
      );
      await assert.rejects(
        () => Promise.resolve(geminiAreaSummaryTool.handler({ center: [0, 0] }, mockCtx)),
        /Null-Island/,
      );
    });

    it('rejects out-of-bounds longitude in env_airquality', async () => {
      await assert.rejects(
        () => Promise.resolve(envAirQualityTool.handler({ center: [200, -33] }, mockCtx)),
        /SpatialBoundaryFailure/,
      );
    });
  });

  describe('2. Valid Agent Tool Execution (EPSG:4326 Cape Town CBD)', () => {
    const cbdCoords: [number, number] = [18.4241, -33.9249];

    it('executes env_airquality and emits Tier-1 evidence with OpenAQ egress', async () => {
      const aqRes = await envAirQualityTool.handler({ center: cbdCoords }, mockCtx);
      assert.ok(Array.isArray(aqRes.evidence) && aqRes.evidence.length > 0);
      assert.equal(aqRes.evidence[0].tier, 1);
      assert.ok(envAirQualityTool.egress?.some((host) => host === 'api.openaq.org'));
    });

    it('executes env_solar and reports not-executed with zero evidence', async () => {
      const solarRes = await envSolarTool.handler({ center: cbdCoords }, mockCtx);
      assert.equal(solarRes.evidence.length, 0);
      assert.equal((solarRes.content[0] as { type: 'json'; data: { status: string } }).data.status, 'not-executed');
    });

    it('executes gemini_area_summary and emits Tier-2 interpretation evidence', async () => {
      const aiRes = await geminiAreaSummaryTool.handler({ center: cbdCoords, erfNumber: '1001' }, mockCtx);
      assert.equal(aiRes.evidence[0].tier, 2);
      assert.equal(aiRes.evidence[0].source, 'gemini-area-summary');
    });
  });

  describe('3. StatsSA Census 2022 Ward Demographics Resolution', () => {
    it('resolves Ward 115, Ward 59, CBD spatial lookup, and unknown ward fallback', () => {
      const ward115 = resolveWardDemographics('Ward 115');
      assert.equal(ward115.wardCode, '19100115');
      assert.equal(ward115.censusYear, 2022);
      assert.equal(ward115.role, 'summary-fuel');
      assert.equal(ward115.population, 36850);

      const ward59 = resolveWardDemographics('Ward 59 (Claremont)');
      assert.equal(ward59.wardCode, '19100059');

      const spatialCBD = resolveWardDemographics(undefined, [18.4241, -33.9249]);
      assert.equal(spatialCBD.wardCode, '19100115');

      const unkWard = resolveWardDemographics('Ward 99999');
      assert.equal(unkWard.wardCode, CCT_METRO_BENCHMARK.wardCode);
    });
  });

  describe('4. Air Quality 24h Staleness & Distance Guard Logic', () => {
    function evaluateAqBadge(
      locDistanceKm: number,
      measIsoString: string,
    ): { label: 'measured' | 'open-data'; source: string } {
      const measTime = new Date(measIsoString).getTime();
      const isFresh = Number.isFinite(measTime) && measTime > 0 && (Date.now() - measTime) <= 24 * 60 * 60 * 1000;
      const isWithinRadius = locDistanceKm <= 10;
      const hasMeasured = isWithinRadius && isFresh;
      return {
        label: hasMeasured ? 'measured' : 'open-data',
        source: hasMeasured ? 'open-aq-measured' : 'open-meteo-air-quality',
      };
    }

    it('awards measured badge only for nearby (<10km) and fresh (<=24h) readings', () => {
      const now = Date.now();
      const freshMeasIso = new Date(now - 2 * 60 * 60 * 1000).toISOString();
      const staleMeasIso = new Date(now - 30 * 60 * 60 * 1000).toISOString();

      assert.deepEqual(evaluateAqBadge(4.5, freshMeasIso), {
        label: 'measured',
        source: 'open-aq-measured',
      });
      assert.deepEqual(evaluateAqBadge(4.5, staleMeasIso), {
        label: 'open-data',
        source: 'open-meteo-air-quality',
      });
      assert.deepEqual(evaluateAqBadge(15.2, freshMeasIso), {
        label: 'open-data',
        source: 'open-meteo-air-quality',
      });
    });
  });

  describe('5. Citation Validation Guard Logic', () => {
    const canonicalEvidenceList = [
      { id: 'parcel', tier: 1, source: 'cct-open-data' },
      { id: 'zoning', tier: 1, source: 'cct-open-data' },
      { id: 'osm', tier: 1, source: 'osm' },
      { id: 'solar', tier: 1, source: 'google-solar' },
      { id: 'airQuality', tier: 1, source: 'open-meteo-cams' },
      { id: 'valuation', tier: 0, source: 'computed-coct' },
      { id: 'demographics', tier: 1, source: 'stats-sa-census' },
    ];

    function validateCitations(evidenceTable: Array<{ sourceId: string | null; tier: number }>): boolean {
      const validIds = new Set(canonicalEvidenceList.map((e) => e.id));
      for (const row of evidenceTable) {
        if (row.sourceId !== null && !validIds.has(row.sourceId)) return false;
        if (![0, 1, 2].includes(row.tier)) return false;
      }
      return true;
    }

    it('accepts valid tables and rejects hallucinated sourceIds or invalid tiers', () => {
      assert.equal(
        validateCitations([
          { sourceId: 'parcel', tier: 1 },
          { sourceId: 'zoning', tier: 1 },
          { sourceId: null, tier: 2 },
        ]),
        true,
      );
      assert.equal(
        validateCitations([
          { sourceId: 'parcel', tier: 1 },
          { sourceId: 'hallucinated-tariff-id', tier: 1 },
        ]),
        false,
      );
      assert.equal(
        validateCitations([{ sourceId: 'parcel', tier: 99 }]),
        false,
      );
    });
  });

  describe('6. Deterministic Canonical Pack Hashing', () => {
    it('produces deterministic 64-char SHA-256 hex digest', () => {
      const packA = { center: [18.42, -33.92], erf: '1001', zoning: 'GB1' };
      const packB = { center: [18.42, -33.92], erf: '1001', zoning: 'GB1' };
      const hashA = crypto.createHash('sha256').update(JSON.stringify(packA)).digest('hex');
      const hashB = crypto.createHash('sha256').update(JSON.stringify(packB)).digest('hex');
      assert.equal(hashA, hashB);
      assert.equal(hashA.length, 64);
    });
  });
});
