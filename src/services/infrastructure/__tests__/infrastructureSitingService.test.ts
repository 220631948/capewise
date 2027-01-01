/**
 * ============================================================
 * FILE: src/services/infrastructure/__tests__/infrastructureSitingService.test.ts
 * PURPOSE:
 *   Unit tests for DMS 2015 telecom/EV/BESS schedule coverage across all 28
 *   zones, infrastructureSitingService deterministic scorecards & fail-closed
 *   caveats, and the infrastructure_siting_screen agent-core tool.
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
  bufferFailLayers?: ReadonlyArray<'substations' | 'road' | 'heritage' | 'schools' | 'health'>;
  bufferFeatures?: Partial<
    Record<
      'substations' | 'road' | 'heritage' | 'schools' | 'health',
      Array<{ attributes?: Record<string, unknown>; geometry?: Record<string, unknown> }>
    >
  >;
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

    // Place default point features at the center of the queried envelope so circular
    // buffer intersection filtering accurately reflects in-buffer mock features.
    const parsedUrl = new URL(url);
    const geomParam = parsedUrl.searchParams.get('geometry') ?? '';
    const envParts = geomParam.split(',').map(Number);
    const envCenter: [number, number] =
      envParts.length === 4 && envParts.every(Number.isFinite)
        ? [(envParts[0] + envParts[2]) / 2, (envParts[1] + envParts[3]) / 2]
        : [18.4722, -33.9145];

    const makePointFeatures = (count: number) =>
      Array.from({ length: count }, (_, idx) => ({
        attributes: { OBJECTID: idx + 1 },
        geometry: { x: envCenter[0], y: envCenter[1] },
      }));

    const layerMatch: Array<{
      key: 'substations' | 'road' | 'heritage' | 'schools' | 'health';
      pattern: string;
      defaultCount: number;
    }> = [
      { key: 'substations', pattern: 'ODP_SPLIT_1/FeatureServer/0', defaultCount: 1 },
      { key: 'road', pattern: 'ODP_SPLIT_6/FeatureServer/8', defaultCount: 1 },
      { key: 'heritage', pattern: 'ODP_SPLIT_3/FeatureServer/3', defaultCount: 0 },
      { key: 'schools', pattern: 'Community_Services/MapServer/6', defaultCount: 0 },
      { key: 'health', pattern: 'ODP_SPLIT_2/FeatureServer/13', defaultCount: 0 },
    ];

    for (const layer of layerMatch) {
      if (url.includes(layer.pattern)) {
        if (opts.bufferFailLayers?.includes(layer.key)) {
          return new Response('layer offline', { status: 503 });
        }
        const custom = opts.bufferFeatures?.[layer.key];
        const features =
          custom !== undefined
            ? custom
            : makePointFeatures(opts.bufferCounts?.[layer.key] ?? layer.defaultCount);
        return new Response(JSON.stringify({ features }), { status: 200 });
      }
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
      assert.equal(buf.status, 'UNAVAILABLE');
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

  it('fails closed to INCOMPLETE_DATA on buffer-only outages across all profiles when grid is mapped', async () => {
    const mappedDx = [
      {
        attributes: {
          OBJECTID: 201,
          MAINSUBSTATION: 'Paarden Eiland Main',
          VOLTAGE: '132/11kV',
          Instld_MVA: 40,
          Firm_MVA: 25,
          Spare: 1,
          NumSpreBkr: 3,
          Year: 2025,
        },
      },
    ];

    const cases: Array<{
      profile: '5g_mast' | 'ev_charging_hub' | 'grid_scale_bess';
      zoningCode: string;
      failLayers: ReadonlyArray<'heritage' | 'schools' | 'health' | 'road'>;
      expectBufferNull: boolean;
    }> = [
      { profile: '5g_mast', zoningCode: 'GI1', failLayers: ['heritage'], expectBufferNull: true },
      {
        profile: 'ev_charging_hub',
        zoningCode: 'GB1',
        failLayers: ['schools', 'health'],
        expectBufferNull: true,
      },
      {
        profile: 'grid_scale_bess',
        zoningCode: 'GI1',
        failLayers: ['road'],
        expectBufferNull: false,
      },
    ];

    for (const tc of cases) {
      clearGridCapacityCache();
      const result = await screenParcelInfrastructureSiting(
        {
          coordinates: [18.4721, -33.9145],
          profile: tc.profile,
          zoningCode: tc.zoningCode,
        },
        {
          fetchImpl: makeMockFetch({
            dxFeatures: mappedDx,
            bufferFailLayers: tc.failLayers,
          }),
          now: () => new Date('2027-01-01T10:00:00.000Z'),
        },
      );

      assert.equal(result.substationSummary.evidenceTier, 'TIER_1_OFFICIAL_GRID_CAPACITY');
      assert.equal(
        result.scorecard.verdict,
        'INCOMPLETE_DATA',
        `Expected INCOMPLETE_DATA for ${tc.profile} when ${tc.failLayers.join(', ')} unavailable`,
      );
      if (tc.expectBufferNull) {
        assert.equal(result.scorecard.subScores.bufferClearance.score, null);
        assert.equal(result.scorecard.subScores.bufferClearance.status, 'UNKNOWN');
      } else {
        assert.equal(result.scorecard.subScores.roadAccess.score, null);
        assert.equal(result.scorecard.subScores.roadAccess.status, 'UNKNOWN');
      }
      assert.ok(result.provenance.partialWarnings.length >= tc.failLayers.length);
    }
  });

  it('excludes square-envelope corner features outside radiusMeters via circular intersection', async () => {
    clearGridCapacityCache();
    // Parcel center; for 5g_mast, schools radius is 100m.
    // A point +90m east and +90m north is ~127m away (inside square bbox, outside 100m circle).
    const center: [number, number] = [18.4721, -33.9145];
    const cornerSchool = {
      attributes: { OBJECTID: 99 },
      geometry: {
        x: center[0] + 90 / 92430,
        y: center[1] + 90 / 111195,
      },
    };
    const cornerRoad = {
      attributes: { OBJECTID: 100 },
      geometry: {
        x: center[0] + 90 / 92430,
        y: center[1] + 90 / 111195,
      },
    };

    const result = await screenParcelInfrastructureSiting(
      {
        coordinates: center,
        profile: '5g_mast',
        zoningCode: 'GI1',
      },
      {
        fetchImpl: makeMockFetch({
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
              },
            },
          ],
          bufferFeatures: {
            schools: [cornerSchool],
            road: [cornerRoad],
          },
        }),
        now: () => new Date('2027-01-01T10:00:00.000Z'),
      },
    );

    const schoolsBuf = result.buffers.find((b) => b.layerKey === 'schools');
    assert.equal(schoolsBuf?.status, 'CLEAR');
    assert.equal(schoolsBuf?.featureCount, 0);
    assert.equal(schoolsBuf?.nearestDistanceM, null);

    const roadBuf = result.buffers.find((b) => b.layerKey === 'roadCenterline');
    assert.equal(roadBuf?.status, 'FLAGGED');
    assert.equal(roadBuf?.featureCount, 0);
    assert.equal(roadBuf?.nearestDistanceM, null);
  });

  it('computes 0m for contained polygon rings and exact perpendicular distance for straight roads', async () => {
    clearGridCapacityCache();
    const center: [number, number] = [18.4721, -33.9145];
    const degLng200m = 200 / 92430;
    const degLat20m = 20 / 111195;
    const degLat150m = 150 / 111195;

    // Heritage polygon enclosing the parcel center with vertices ~200m+ away
    const enclosingHeritagePolygon = {
      attributes: { OBJECTID: 301 },
      geometry: {
        rings: [
          [
            [center[0] - degLng200m, center[1] - degLat150m],
            [center[0] - degLng200m, center[1] + degLat150m],
            [center[0] + degLng200m, center[1] + degLat150m],
            [center[0] + degLng200m, center[1] - degLat150m],
            [center[0] - degLng200m, center[1] - degLat150m],
          ],
        ],
      },
    };

    // 400m straight east-west road passing 20m north of the parcel center (endpoints ~201m away)
    const straightRoadSegment = {
      attributes: { OBJECTID: 302 },
      geometry: {
        paths: [
          [
            [center[0] - degLng200m, center[1] + degLat20m],
            [center[0] + degLng200m, center[1] + degLat20m],
          ],
        ],
      },
    };

    const result = await screenParcelInfrastructureSiting(
      {
        coordinates: center,
        profile: '5g_mast',
        zoningCode: 'GI1',
      },
      {
        fetchImpl: makeMockFetch({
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
              },
            },
          ],
          bufferFeatures: {
            heritage: [enclosingHeritagePolygon],
            road: [straightRoadSegment],
          },
        }),
        now: () => new Date('2027-01-01T10:00:00.000Z'),
      },
    );

    const heritageBuf = result.buffers.find((b) => b.layerKey === 'heritage');
    assert.equal(heritageBuf?.status, 'FLAGGED');
    assert.equal(heritageBuf?.nearestDistanceM, 0);

    const roadBuf = result.buffers.find((b) => b.layerKey === 'roadCenterline');
    assert.equal(roadBuf?.status, 'PRESENT');
    assert.equal(roadBuf?.nearestDistanceM, 20);
    assert.equal(result.scorecard.subScores.roadAccess.score, 100);
  });

  it('paginates via queryCoctOdpLayer on exceededTransferLimit and fails closed when truncated sensitive layer is CLEAR', async () => {
    clearGridCapacityCache();
    const center: [number, number] = [18.4721, -33.9145];
    const heritageOffsets: string[] = [];
    const outOfCirclePoint = {
      attributes: { OBJECTID: 501 },
      geometry: {
        x: center[0] + 90 / 92430,
        y: center[1] + 90 / 111195,
      },
    };

    const baseFetch = makeMockFetch({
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
          },
        },
      ],
      bufferCounts: { substations: 1, road: 1, schools: 0, health: 0 },
    });

    const paginatedFetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('ODP_SPLIT_3/FeatureServer/3')) {
        const parsed = new URL(url);
        heritageOffsets.push(parsed.searchParams.get('resultOffset') ?? '0');
        return new Response(
          JSON.stringify({
            features: [outOfCirclePoint],
            exceededTransferLimit: true,
          }),
          { status: 200 },
        );
      }
      return baseFetch(input, init);
    }) as unknown as typeof fetch;

    const result = await screenParcelInfrastructureSiting(
      {
        coordinates: center,
        profile: '5g_mast',
        zoningCode: 'GI1',
      },
      {
        fetchImpl: paginatedFetch,
        now: () => new Date('2027-01-01T10:00:00.000Z'),
      },
    );

    assert.deepEqual(heritageOffsets, ['0', '1', '2']);
    const heritageBuf = result.buffers.find((b) => b.layerKey === 'heritage');
    assert.equal(heritageBuf?.status, 'CLEAR');
    assert.ok(heritageBuf?.note.includes('pagination limit'));
    assert.ok(
      result.provenance.partialWarnings.some((w) => w.includes('pagination limit')),
      'Expected truncation warning in provenance.partialWarnings',
    );
    assert.equal(result.scorecard.verdict, 'INCOMPLETE_DATA');
    assert.equal(result.scorecard.subScores.bufferClearance.score, null);
  });

  it('agent-core tool suppresses Tier-1 evidence and appends partialWarnings during buffer-only outages', async () => {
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
        bufferFailLayers: ['heritage'],
      }),
      now: () => new Date('2027-01-01T10:00:00.000Z'),
      newId: () => 'test-id',
    };

    const tool = createInfrastructureSitingTool(deps);
    const out = await tool.handler(
      { center: [18.6301, -33.9001], profile: 'grid_scale_bess', zoningCode: 'GI1' },
      { userId: 'u1', tenantId: 't1', sessionId: 's1', traceId: 'tr2', budgetRemainingCent: 100 },
    );

    assert.equal(out.evidence.length, 0);
    const textItem = out.content.find((c) => c.type === 'text');
    assert.ok(textItem && textItem.type === 'text');
    assert.ok(textItem.text.includes('INCOMPLETE_DATA'));
    assert.ok(textItem.text.includes('Heritage Protection & Inventory'));
  });
});
