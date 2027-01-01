/**
 * ============================================================
 * FILE: src/components/planning/__tests__/IndustrialScorecardCard.unit.test.ts
 * PURPOSE:
 *   SSR unit tests for IndustrialScorecardCard verifying power MVA,
 *   spare breakers, freight drive times, yard & truck-turning checks,
 *   NEMA EIA flags, Eskom direct-supply caveat, degraded routing state,
 *   mandatory statutory notices, and semantic token discipline.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { IndustrialScorecardCard } from '../IndustrialScorecardCard';
import { fetchIndustrialScorecard } from '@/services/planning/industrialScorecardClient';
import {
  INDUSTRIAL_DMS_STATUTORY_NOTICE,
  NEMA_EIA_ENGINEERING_NOTICE,
} from '@/services/planning/IndustrialSitingScorecardService';
import {
  GRID_CAPACITY_STATUTORY_NOTICE,
  GRID_UNMAPPED_SUPPLY_NOTE,
} from '@/services/infrastructure/gridCapacityService';
import type { IndustrialSitingScorecard } from '@/types/industrialScorecard';

const FULL_SCORECARD: IndustrialSitingScorecard = {
  parcelId: 'erf-gi2-5000',
  parcelSg26: 'C01600070002048800000',
  coordinates: [18.52, -33.89],
  evaluatedAt: '2026-12-30T10:00:00.000Z',
  zoning: {
    rawZoningCode: 'GI2',
    resolvedCode: 'GI2',
    zoneName: 'General Industrial 2: Heavy Industry & Logistics',
    category: 'Industrial',
    isIndustrialZone: true,
    maxHeight: '25.0m to top of structure',
    maxCoverage: '75%',
    far: '2.0',
    setbacks: { streetSetbackM: 5, commonSetbackM: 3, rearSetbackM: 3 },
    erfAreaSqm: 5000,
    maxGfaSqm: 10000,
    maxCoverageSqm: 3750,
    coveragePct: 75,
    industrialYard: {
      maxFootprintSqm: 3750,
      remainingOpenYardSqm: 1250,
      minOpenYardRatio: 0.25,
      openYardAreaRatio: 0.25,
      heavyVehicleTurningEnvelope: {
        standardArticulatedRadiusM: 15,
        minTurningApronSqm: 707,
        canFitArticulatedTurningCircle: true,
        status: 'adequate',
        note: 'Remaining open yard at maximum coverage comfortably accommodates a 15 m-radius articulated truck turning apron and dock staging.',
      },
    },
    dmsScheduleVersion: '2015-v1',
  },
  grid: {
    evidenceTier: 'TIER_1_OFFICIAL_GRID_CAPACITY',
    primarySubstationName: 'Montague Gardens Main',
    voltageLabel: '132/11 kV',
    installedMva: 80,
    firmMva: 40,
    spareBreakers: 3,
    spareCapacityFlag: 1,
    isEskomDirectSupplyPossible: false,
    supplyAreaNote: 'Published polygons cover City of Cape Town switching stations.',
    statutoryNotice: GRID_CAPACITY_STATUTORY_NOTICE,
    raw: {
      evidenceTier: 'TIER_1_OFFICIAL_GRID_CAPACITY',
      coordinates: [18.52, -33.89],
      parcelSg26: 'C01600070002048800000',
      transmissionZones: [],
      distributionZones: [],
      supplyAreaNote: 'Published polygons cover City of Cape Town switching stations.',
      statutoryNotice: GRID_CAPACITY_STATUTORY_NOTICE,
      provenance: {
        dataset: 'Electricity Transmission & Distribution Capacity',
        datasetId: 'DATA-032',
        attribution: 'City of Cape Town Open Data Portal',
        licence: 'City of Cape Town Open Data Terms of Use',
        retrievedAt: '2026-12-30T10:00:00.000Z',
        sourcesQueried: ['ODP_SPLIT_12/FeatureServer/36', 'ODP_SPLIT_12/FeatureServer/37'],
      },
    },
  },
  freight: {
    status: 'available',
    costing: 'truck',
    networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
    availableContourBandsMinutes: [15, 30, 45],
    destinations: [
      {
        id: 'port_of_cape_town',
        label: 'Port of Cape Town',
        coordinates: [18.4367, -33.9089],
        straightLineKm: 8.1,
        truckDriveMinutes: 18,
        truckDistanceKm: 14.2,
      },
      {
        id: 'cape_town_international_airport',
        label: 'Cape Town International Airport',
        coordinates: [18.6017, -33.9648],
        straightLineKm: 11.3,
        truckDriveMinutes: 22,
        truckDistanceKm: 18.6,
      },
    ],
    nearestRailway: {
      status: 'available',
      featureName: 'Montague Rail Siding',
      classification: 'Freight',
      distanceKm: 0.6,
      nearestCoordinate: [18.525, -33.892],
      sourceLayer: 'CoCT Railway Network',
    },
    nearestRoadCenterline: {
      status: 'available',
      featureName: 'Koeberg Road',
      classification: 'Arterial',
      distanceKm: 0.2,
      nearestCoordinate: [18.518, -33.889],
      sourceLayer: 'CoCT Road Centerline Network',
    },
  },
  airQualityPm10: {
    status: 'available',
    stationName: 'Table View',
    annualMeanUgM3: 28.4,
    exceedanceDays: 2,
    monitoringPeriod: '2022–2024',
    sourceLayer: 'CoCT Air Quality Particulate Matter (PM10) 2022–2024',
  },
  eiaFlags: [
    {
      id: 'nema-aqa-backup-diesel-generators',
      category: 'backup_generator',
      title: 'Backup Diesel Generators & Combustion Emissions',
      severity: 'required',
      thresholdSummary: 'Thermal input >= 10 MWth triggers NEM:AQA AEL.',
      statutoryReference: 'NEM:AQA (Act 39 of 2004) Section 21 Category 1',
      actionRequired: 'Commission AEL assessment prior to generator installation.',
    },
  ],
  statutoryNotices: {
    dmsZoningNotice: INDUSTRIAL_DMS_STATUTORY_NOTICE,
    gridCapacityNotice: GRID_CAPACITY_STATUTORY_NOTICE,
    eskomDirectSupplyNotice: GRID_UNMAPPED_SUPPLY_NOTE,
    nemaEiaSignOffNotice: NEMA_EIA_ENGINEERING_NOTICE,
  },
};

describe('IndustrialScorecardCard', () => {
  it('renders GI2 envelope, yard turning status, substation MVA, spare breakers, truck drive times, EIA flags, and statutory notices', () => {
    const html = renderToStaticMarkup(
      React.createElement(IndustrialScorecardCard, { scorecard: FULL_SCORECARD })
    );

    assert.ok(html.includes('Industrial &amp; Data-Centre Siting Scorecard'));
    assert.ok(html.includes('GI2'));
    assert.ok(html.includes('Articulated turning adequate'));
    assert.ok(html.includes('Montague Gardens Main'));
    assert.ok(html.includes('80 MVA'));
    assert.ok(html.includes('40 MVA'));
    assert.ok(html.includes('18 min (14.2 km)'));
    assert.ok(html.includes('22 min (18.6 km)'));
    assert.ok(html.includes('Port of Cape Town'));
    assert.ok(html.includes('Cape Town International Airport'));
    assert.ok(html.includes('Backup Diesel Generators'));
    assert.ok(html.includes('PM10 28.4 µg/m³'));
    assert.ok(html.includes('indicative municipal planning snapshot'));
    assert.ok(html.includes('Environmental Assessment Practitioner'));
    // Semantic token discipline check: no banned slate/zinc/white/black/indigo surface classes
    assert.doesNotMatch(html, /\b(?:bg|text|border)-(?:slate|zinc|indigo|white|black)\b/);
  });

  it('renders Eskom direct-supply caveat and unavailable freight routing cleanly', () => {
    const degraded: IndustrialSitingScorecard = {
      ...FULL_SCORECARD,
      grid: {
        ...FULL_SCORECARD.grid,
        evidenceTier: 'NO_MAPPED_CAPACITY_ZONE',
        isEskomDirectSupplyPossible: true,
        supplyAreaNote: GRID_UNMAPPED_SUPPLY_NOTE,
      },
      freight: {
        ...FULL_SCORECARD.freight,
        status: 'timeout',
        availableContourBandsMinutes: [],
        unavailableReason: 'Freight routing timed out after 3000ms.',
        destinations: FULL_SCORECARD.freight.destinations.map((d) => ({
          ...d,
          truckDriveMinutes: null,
          truckDistanceKm: null,
        })),
      },
    };

    const html = renderToStaticMarkup(
      React.createElement(IndustrialScorecardCard, { scorecard: degraded })
    );

    assert.ok(html.includes('Possible Eskom direct supply'));
    assert.ok(html.includes('Eskom direct-supply area'));
    assert.ok(html.includes('Routing timed out'));
    assert.ok(html.includes('Unavailable'));
  });
});

describe('fetchIndustrialScorecard auth gating', () => {
  const sampleIdentity = {
    parcelId: 'erf-gi2-5000',
    sg26: 'C01600070002048800000',
    center: [18.52, -33.89] as [number, number],
    zoningCode: 'GI2',
    areaSqm: 5000,
  };

  it('short-circuits to unauthorized with zero HTTP requests when no Bearer token is available', async () => {
    let fetchCalls = 0;
    const mockFetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
    }) as typeof fetch;

    const guestOutcome = await fetchIndustrialScorecard(sampleIdentity, {
      fetchImpl: mockFetch,
      getToken: async () => null,
    });
    assert.deepEqual(guestOutcome, { kind: 'unauthorized' });
    assert.equal(fetchCalls, 0);

    const blankTokenOutcome = await fetchIndustrialScorecard(sampleIdentity, {
      fetchImpl: mockFetch,
      getToken: async () => '   ',
    });
    assert.deepEqual(blankTokenOutcome, { kind: 'unauthorized' });
    assert.equal(fetchCalls, 0);
  });

  it('sends Authorization Bearer header and returns scorecard when authenticated', async () => {
    let capturedAuth: string | null = null;
    const mockFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      capturedAuth = headers.Authorization ?? null;
      return new Response(JSON.stringify({ data: FULL_SCORECARD }), { status: 200 });
    }) as typeof fetch;

    const outcome = await fetchIndustrialScorecard(sampleIdentity, {
      fetchImpl: mockFetch,
      getToken: async () => 'test-firebase-id-token',
    });
    assert.equal(capturedAuth, 'Bearer test-firebase-id-token');
    assert.equal(outcome.kind, 'ok');
    if (outcome.kind === 'ok') {
      assert.equal(outcome.result.parcelId, FULL_SCORECARD.parcelId);
    }
  });
});
