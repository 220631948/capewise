/**
 * ============================================================
 * FILE: src/services/infrastructure/__tests__/infrastructureSitingService.test.ts
 * PURPOSE:
 *   Unit tests for DMS 2015 telecom/EV/BESS schedule coverage across all 28
 *   zones, infrastructureSitingService deterministic scorecards & fail-closed
 *   caveats, and the infrastructure_siting_screen agent-core tool.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Updated DMS 2015 zone count assertion from 27 to 28 to match
 *     REQUIRED_DMS_ZONE_CODES after Risk Industry (RI) zone addition.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  REQUIRED_DMS_ZONE_CODES,
  dmsScheduleRepository,
} from '../../permitwise/DmsScheduleRepository';
import {
  DMS_ITEM_130_CRITERIA,
  STATUTORY_DISCLAIMER,
  matchLandUseIntent,
} from '../../permitwise/dms2015Registry';
import {
  GRID_CAPACITY_STATUTORY_NOTICE,
  GRID_UNMAPPED_SUPPLY_NOTE,
  clearGridCapacityCache,
} from '../gridCapacityService';
import {
  InfrastructureSitingInputError,
  screenParcelInfrastructureSiting,
} from '../infrastructureSitingService';
import { createInfrastructureSitingTool } from '../../../agent-core/tools/infrastructureSiting';
import type { AgentEngineDeps } from '../../../agent-core/types';

function makeMockFetch(opts: {
  txFeatures?: Array<{ attributes: Record<string, unknown> }>;
  dxFeatures?: Array<{ attributes: Record<string, unknown> }>;
  gridFail?: boolean;
  bufferCounts?: Partial<Record<'substations' | 'road' | 'heritage' | 'schools' | 'health', number>>;
  bufferFail?: boolean;
}): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0]) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

    // Grid capacity layers 36 & 37
    if (url.includes('ODP_SPLIT_12/FeatureServer/36')) {
      if (opts.gridFail) return new Response('upstream down', { status: 503 });
      return new Response(JSON.stringify({ features: opts.txFeatures ?? [] }), { status: 200 });
    }
    if (url.includes('ODP_SPLIT_12/FeatureServer/37')) {
      if (opts.gridFail) return new Response('upstream down', { status: 503 });
      return new Response(JSON.stringify({ features: opts.dxFeatures ?? [] }), { status: 200 });
    }

    if (opts.bufferFail) {
      return new Response('layer offline', { status: 502 });
    }

    const makePointFeatures = (count: number) =>
      Array.from({ length: count }, (_, idx) => ({
        attributes: { OBJECTID: idx + 1 },
        geometry: { x: 18.4722, y: -33.9145 },
      }));

    if (url.includes('ODP_SPLIT_1/FeatureServer/0')) {
      throw new Error('ODP_SPLIT_1/FeatureServer/0 must not be queried by infrastructureSitingService');
    }
    if (url.includes('ODP_SPLIT_6/FeatureServer/8')) {
      return new Response(
        JSON.stringify({ features: makePointFeatures(opts.bufferCounts?.road ?? 1) }),
        { status: 200 },
      );
    }
    if (url.includes('ODP_SPLIT_3/FeatureServer/3')) {
      return new Response(
        JSON.stringify({ features: makePointFeatures(opts.bufferCounts?.heritage ?? 0) }),
        { status: 200 },
      );
    }
    if (url.includes('Community_Services/MapServer/6')) {
      return new Response(
        JSON.stringify({ features: makePointFeatures(opts.bufferCounts?.schools ?? 0) }),
        { status: 200 },
      );
    }
    if (url.includes('ODP_SPLIT_2/FeatureServer/13')) {
      return new Response(
        JSON.stringify({ features: makePointFeatures(opts.bufferCounts?.health ?? 0) }),
        { status: 200 },
      );
    }

    return new Response(JSON.stringify({ features: [] }), { status: 200 });
  }) as unknown as typeof fetch;
}

describe('DMS 2015 telecom, EV, and BESS statutory schedule coverage', () => {
  it('resolves 5G freestanding mast, rooftop mast, EV charging, and BESS rules across all 28 zones', () => {
    assert.equal(dmsScheduleRepository.zoneCodes.length, REQUIRED_DMS_ZONE_CODES.length);
    assert.equal(dmsScheduleRepository.zoneCodes.length, 28);
    const queries = [
      '5g mast',
      'rooftop mast',
      'ev charging',
      'grid-scale bess',
    ];

    for (const zoneCode of REQUIRED_DMS_ZONE_CODES) {
      for (const q of queries) {
        const match = matchLandUseIntent(q, zoneCode);
        assert.ok(match, `Expected DMS match for "${q}" in zone ${zoneCode}`);
        assert.ok(
          ['PRIMARY_RIGHT', 'ADDITIONAL_USE', 'CONSENT_REQUIRED', 'REZONING_REQUIRED'].includes(
            match.regulatoryStatus,
          ),
        );
      }
    }

    assert.equal(matchLandUseIntent('5g mast', 'GI1')?.regulatoryStatus, 'PRIMARY_RIGHT');
    assert.equal(matchLandUseIntent('5g mast', 'GB4')?.regulatoryStatus, 'CONSENT_REQUIRED');
    assert.equal(matchLandUseIntent('5g mast', 'SR1')?.regulatoryStatus, 'REZONING_REQUIRED');
    assert.equal(matchLandUseIntent('rooftop mast', 'SR1')?.regulatoryStatus, 'CONSENT_REQUIRED');
    assert.equal(matchLandUseIntent('ev charging', 'GB1')?.regulatoryStatus, 'PRIMARY_RIGHT');
    assert.equal(matchLandUseIntent('ev charging', 'LB1')?.regulatoryStatus, 'ADDITIONAL_USE');
    assert.equal(matchLandUseIntent('grid-scale bess', 'GI2')?.regulatoryStatus, 'PRIMARY_RIGHT');
    assert.equal(matchLandUseIntent('grid-scale bess', 'GB5')?.regulatoryStatus, 'CONSENT_REQUIRED');
    assert.equal(matchLandUseIntent('grid-scale bess', 'SR1')?.regulatoryStatus, 'REZONING_REQUIRED');
    assert.equal(DMS_ITEM_130_CRITERIA.freestandingMaxHeightM, 25);
  });
});

describe('infrastructureSitingService', () => {
  it('rejects [0, 0] and invalid coordinates with InfrastructureSitingInputError', async () => {
    await assert.rejects(
      () =>
        screenParcelInfrastructureSiting({
          coordinates: [0, 0],
          profile: '5g_mast',
          zoningCode: 'GI1',
        }),
      (err: unknown) => err instanceof InfrastructureSitingInputError,
    );

    await assert.rejects(
      () =>
        screenParcelInfrastructureSiting({
          coordinates: [Number.NaN, -33.92],
          profile: 'ev_charging_hub',
          zoningCode: 'GB1',
        }),
      (err: unknown) => err instanceof InfrastructureSitingInputError,
    );
  });

  it('produces deterministic PASS scorecard for mapped CoCT GI1 parcel with headroom and clear buffers', async () => {
    clearGridCapacityCache();
    const fetchImpl = makeMockFetch({
      dxFeatures: [
        {
          attributes: {
            OBJECTID: 101,
            MAINSUBSTATION: 'Paarden Eiland Main',
            VOLTAGE: '132/11kV',
            Instld_MVA: 40,
            Firm_MVA: 25,
            Spare: 1,
            NumSpreBkr: 3,
            Year: 2025,
          },
        },
      ],
      bufferCounts: { substations: 1, road: 2, heritage: 0, schools: 0, health: 0 },
    });

    const result = await screenParcelInfrastructureSiting(
      {
        coordinates: [18.4721, -33.9145],
        profile: 'grid_scale_bess',
        zoningCode: 'GI1',
        parcelSg26: 'C0160007000001010000000000',
      },
      { fetchImpl, now: () => new Date('2026-12-30T10:00:00.000Z') },
    );

    assert.equal(result.scorecard.verdict, 'PASS');
    assert.equal(result.scorecard.headroomClearBadgeAllowed, true);
    assert.equal(result.scorecard.compositeScore, 100);
    assert.equal(result.substationSummary.primarySubstationName, 'Paarden Eiland Main');
    assert.equal(result.substationSummary.installedMva, 40);
    assert.equal(result.substationSummary.spareBreakers, 3);
    assert.equal(result.notices.statutoryDisclaimer, STATUTORY_DISCLAIMER);
    assert.equal(result.notices.gridCapacityNotice, GRID_CAPACITY_STATUTORY_NOTICE);
    assert.equal(result.notices.unmappedSupplyNoteApplied, false);
    const subBuffer = result.buffers.find((b) => b.layerKey === 'electricitySubstations');
    assert.equal(subBuffer?.status, 'ADVISORY');
    assert.equal(subBuffer?.featureCount, null);
    assert.equal(subBuffer?.nearestDistanceM, null);
    assert.match(subBuffer?.note ?? '', /no public city of cape town substation point layer/i);
    assert.equal(
      result.provenance.sourcesQueried.some((u) => u.includes('ODP_SPLIT_1/FeatureServer/0')),
      false,
    );
  });

  it('fails closed on unmapped Eskom direct-supply areas (NO_MAPPED_CAPACITY_ZONE)', async () => {
    clearGridCapacityCache();
    const fetchImpl = makeMockFetch({
      txFeatures: [],
      dxFeatures: [],
      bufferCounts: { substations: 0, road: 1, heritage: 0, schools: 0, health: 0 },
    });

    const result = await screenParcelInfrastructureSiting(
      {
        coordinates: [18.5101, -33.8801],
        profile: 'ev_charging_hub',
        zoningCode: 'GB4',
      },
      { fetchImpl, now: () => new Date('2026-12-30T10:00:00.000Z') },
    );

    assert.equal(result.substationSummary.evidenceTier, 'NO_MAPPED_CAPACITY_ZONE');
    assert.equal(result.scorecard.verdict, 'INCOMPLETE_DATA');
    assert.equal(result.scorecard.headroomClearBadgeAllowed, false);
    assert.equal(result.scorecard.subScores.gridHeadroom.score, null);
    assert.equal(result.substationSummary.installedMva, null);
    assert.equal(result.substationSummary.spareBreakers, null);
    assert.equal(result.notices.unmappedSupplyNoteApplied, true);
    assert.equal(result.notices.gridSupplyNote, GRID_UNMAPPED_SUPPLY_NOTE);
    assert.equal(result.notices.gridCapacityNotice, GRID_CAPACITY_STATUTORY_NOTICE);
  });

  it('fails closed on upstream ODP outages (UPSTREAM_UNAVAILABLE) without fabricating values', async () => {
    clearGridCapacityCache();
    const fetchImpl = makeMockFetch({
      gridFail: true,
      bufferFail: true,
    });

    const result = await screenParcelInfrastructureSiting(
      {
        coordinates: [18.4241, -33.9249],
        profile: '5g_mast',
        zoningCode: 'GB1',
      },
      { fetchImpl, now: () => new Date('2026-12-30T10:00:00.000Z') },
    );

    assert.equal(result.gridCapacity.evidenceTier, 'UPSTREAM_UNAVAILABLE');
    assert.equal(result.scorecard.verdict, 'INCOMPLETE_DATA');
    assert.equal(result.scorecard.headroomClearBadgeAllowed, false);
    assert.equal(result.scorecard.subScores.gridHeadroom.score, null);
    assert.equal(result.scorecard.subScores.roadAccess.score, null);
    assert.equal(result.scorecard.subScores.bufferClearance.score, null);
    assert.equal(result.substationSummary.installedMva, null);
    assert.equal(result.substationSummary.spareBreakers, null);
    for (const buf of result.buffers) {
      if (buf.layerKey === 'electricitySubstations') {
        assert.equal(buf.status, 'ADVISORY');
      } else {
        assert.equal(buf.status, 'UNAVAILABLE');
      }
      assert.equal(buf.featureCount, null);
      assert.equal(buf.nearestDistanceM, null);
    }
    assert.equal(result.notices.gridSupplyNote, GRID_UNMAPPED_SUPPLY_NOTE);
    assert.equal(result.notices.gridCapacityNotice, GRID_CAPACITY_STATUTORY_NOTICE);
  });

  it('flags DMS Item 130 and heritage/school buffers for 5G mast in SR1 as BLOCKED', async () => {
    clearGridCapacityCache();
    const fetchImpl = makeMockFetch({
      dxFeatures: [
        {
          attributes: {
            OBJECTID: 5,
            MAINSUBSTATION: 'Claremont Main',
            VOLTAGE: '66/11kV',
            Instld_MVA: 30,
            Spare: 1,
            NumSpreBkr: 2,
          },
        },
      ],
      bufferCounts: { substations: 1, road: 1, heritage: 1, schools: 1, health: 0 },
    });

    const result = await screenParcelInfrastructureSiting(
      {
        coordinates: [18.4651, -33.9805],
        profile: '5g_mast',
        zoningCode: 'SR1',
      },
      { fetchImpl, now: () => new Date('2026-12-30T10:00:00.000Z') },
    );

    assert.equal(result.scorecard.verdict, 'BLOCKED');
    assert.equal(result.statutory.regulatoryStatus, 'REZONING_REQUIRED');
    assert.equal(result.statutory.dmsItem130.applicable, true);
    assert.equal(result.statutory.dmsItem130.rooftopConsentStatus, 'CONSENT_REQUIRED');
    assert.ok(result.statutory.dmsItem130.flags.length >= 2);
    assert.equal(result.buffers.find((b) => b.layerKey === 'heritage')?.status, 'FLAGGED');
    assert.equal(result.buffers.find((b) => b.layerKey === 'schools')?.status, 'FLAGGED');
  });

  it('agent-core tool infrastructure_siting_screen validates coords and returns Tier-1 evidence', async () => {
    clearGridCapacityCache();
    const deps: AgentEngineDeps = {
      fetch: makeMockFetch({
        dxFeatures: [
          {
            attributes: {
              OBJECTID: 7,
              MAINSUBSTATION: 'Bellville Main',
              VOLTAGE: '132/11kV',
              Instld_MVA: 45,
              Spare: 1,
              NumSpreBkr: 2,
            },
          },
        ],
        bufferCounts: { substations: 1, road: 1, heritage: 0, schools: 0, health: 0 },
      }),
      now: () => new Date('2026-12-30T10:00:00.000Z'),
      newId: () => 'test-id',
    };

    const tool = createInfrastructureSitingTool(deps);
    assert.equal(tool.name, 'infrastructure_siting_screen');
    assert.equal(tool.requiresAuth, true);

    await assert.rejects(() =>
      Promise.resolve(
        tool.handler(
          { center: [0, 0], profile: '5g_mast' },
          { userId: 'u1', tenantId: 't1', sessionId: 's1', traceId: 'tr1', budgetRemainingCent: 100 },
        ),
      ),
    );

    const out = await tool.handler(
      { center: [18.6301, -33.9001], profile: 'ev_charging_hub', zoningCode: 'GB4' },
      { userId: 'u1', tenantId: 't1', sessionId: 's1', traceId: 'tr1', budgetRemainingCent: 100 },
    );
    assert.equal(out.evidence.length, 1);
    assert.equal(out.evidence[0].tier, 1);
    assert.equal(out.evidence[0].toolName, 'infrastructure_siting_screen');
  });
});
