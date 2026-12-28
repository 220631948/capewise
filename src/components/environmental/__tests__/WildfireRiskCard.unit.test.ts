/**
 * ============================================================
 * FILE: src/components/environmental/__tests__/WildfireRiskCard.unit.test.ts
 * PURPOSE:
 *   Unit tests for WildfireRiskCard (PBI-052).
 *   Verifies quad-state rendering, zero "fire-safe" badge claims,
 *   statutory disclosure presence, loading skeletons, and Phase 2
 *   WUI distance, fuel load, wind conditions, and partial availability.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WildfireRiskCard } from '../WildfireRiskCard';
import type { EnvironmentalRiskResult } from '@/types/environmentalRisk';

const MOCK_HIGH_RISK: EnvironmentalRiskResult = {
  parcelSg26: 'C01600000000012300000',
  wildfireRiskScore: 82,
  riskTier: 'HIGH',
  nearestFireDistanceMeters: 450,
  activeFiresWithin10km: 3,
  historicalFiresWithin5km: 14,
  activeHotspots: [],
  wuiDistanceMeters: 85,
  biophysicalFactors: {
    fuelLoadClass: 'VERY_HIGH',
    vegetationType: 'Peninsula Sandstone Fynbos',
    windSpeedKmh: 44,
    windDirectionDegrees: 135,
    windGustsKmh: 65,
    windExposureTier: 'HIGH',
    windBlowingTowardParcel: true,
    availability: {
      sanbiWui: {
        status: 'available',
        sourceId: 'sanbi_bgis_biodiversity',
        attribution: 'SANBI BGIS',
      },
      openMeteoWind: {
        status: 'available',
        sourceId: 'open_meteo_flood_risk',
        attribution: 'Open-Meteo',
      },
    },
  },
  dataAvailability: 'available',
  provenance: {
    source: 'NASA FIRMS',
    evidenceTier: 'Tier 1',
    attribution: 'NASA LANCE / FIRMS MODIS & VIIRS',
    queriedAt: '2026-11-07T10:00:00Z',
    queryWindowHours: 72,
    endpoint: 'nasa-firms-direct',
  },
};

const MOCK_LOW_RISK: EnvironmentalRiskResult = {
  parcelSg26: 'C01600000000012300000',
  wildfireRiskScore: 10,
  riskTier: 'LOW',
  nearestFireDistanceMeters: null,
  activeFiresWithin10km: 0,
  historicalFiresWithin5km: 1,
  activeHotspots: [],
  wuiDistanceMeters: null,
  dataAvailability: 'available',
  provenance: {
    source: 'NASA FIRMS',
    evidenceTier: 'Tier 1',
    attribution: 'NASA LANCE / FIRMS MODIS & VIIRS',
    queriedAt: '2026-11-07T10:00:00Z',
    queryWindowHours: 72,
    endpoint: 'nasa-firms-direct',
  },
};

const MOCK_PARTIAL_BIOPHYSICAL: EnvironmentalRiskResult = {
  ...MOCK_HIGH_RISK,
  riskTier: 'MODERATE',
  wildfireRiskScore: 38,
  wuiDistanceMeters: null,
  biophysicalFactors: {
    fuelLoadClass: null,
    windSpeedKmh: 36,
    windDirectionDegrees: 150,
    windGustsKmh: 52,
    windExposureTier: 'HIGH',
    windBlowingTowardParcel: false,
    availability: {
      sanbiWui: {
        status: 'unavailable',
        sourceId: 'sanbi_bgis_biodiversity',
        attribution: 'SANBI BGIS',
        unavailableReason: 'timeout',
      },
      openMeteoWind: {
        status: 'available',
        sourceId: 'open_meteo_flood_risk',
        attribution: 'Open-Meteo',
      },
    },
  },
};

test('WildfireRiskCard renders HIGH exposure state with WUI distance, fuel load, and wind conditions', () => {
  const html = renderToStaticMarkup(
    React.createElement(WildfireRiskCard, { assessment: MOCK_HIGH_RISK })
  );

  assert.ok(html.includes('ELEVATED WILDFIRE EXPOSURE'));
  assert.ok(html.includes('3'));
  assert.ok(html.includes('450 m'));
  assert.ok(html.includes('14 fires'));
  assert.ok(html.includes('85 m'));
  assert.ok(html.includes('Very High'));
  assert.ok(html.includes('Peninsula Sandstone Fynbos'));
  assert.ok(html.includes('44 km/h SE'));
  assert.ok(html.includes('Gusts 65 km/h'));
  assert.ok(html.includes('Toward parcel'));
  assert.ok(html.includes('SANBI BGIS (available)'));
  assert.ok(html.includes('Open-Meteo wind (available)'));
  assert.ok(html.includes('National Veld &amp; Forest Fire Act'));
});

test('WildfireRiskCard shows explicit partial unavailability when SANBI WUI times out', () => {
  const html = renderToStaticMarkup(
    React.createElement(WildfireRiskCard, { assessment: MOCK_PARTIAL_BIOPHYSICAL })
  );

  assert.ok(html.includes('BUFFER PROXIMITY'));
  assert.ok(html.includes('Unavailable'));
  assert.ok(html.includes('36 km/h SE'));
  assert.ok(html.includes('SANBI BGIS (unavailable)'));
  assert.ok(html.includes('Open-Meteo wind (available)'));
});

test('WildfireRiskCard strictly avoids "clear" or "fire-safe" badge claims', () => {
  const html = renderToStaticMarkup(
    React.createElement(WildfireRiskCard, { assessment: MOCK_LOW_RISK })
  );

  assert.ok(html.includes('NO ACTIVE MAPPED INCIDENTS'));
  // Must NOT include deceptive words
  assert.strictEqual(html.toLowerCase().includes('fire-safe'), false);
  assert.strictEqual(html.toLowerCase().includes('hazard-free'), false);
  assert.strictEqual(html.toLowerCase().includes('zero risk'), false);
});

test('WildfireRiskCard renders loading state gracefully', () => {
  const html = renderToStaticMarkup(
    React.createElement(WildfireRiskCard, { assessment: null, isLoading: true })
  );

  assert.ok(html.includes('animate-pulse'));
});
