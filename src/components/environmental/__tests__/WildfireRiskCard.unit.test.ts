/**
 * ============================================================
 * FILE: src/components/environmental/__tests__/WildfireRiskCard.unit.test.ts
 * PURPOSE:
 *   Unit tests for WildfireRiskCard (PBI-052).
 *   Verifies quad-state rendering, zero "fire-safe" badge claims,
 *   statutory disclosure presence, and loading skeletons.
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
  wuiDistanceMeters: null,
  dataAvailability: 'available',
  provenance: {
    source: 'NASA FIRMS',
    evidenceTier: 'Tier 1',
    attribution: 'NASA LANCE / FIRMS MODIS & VIIRS',
    queriedAt: '2026-11-07T10:00:00Z',
    queryWindowHours: 72,
    endpoint: '/api/context/fires',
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
    endpoint: '/api/context/fires',
  },
};

test('WildfireRiskCard renders HIGH exposure state accurately', () => {
  const html = renderToStaticMarkup(
    React.createElement(WildfireRiskCard, { assessment: MOCK_HIGH_RISK })
  );

  assert.ok(html.includes('ELEVATED WILDFIRE EXPOSURE'));
  assert.ok(html.includes('3'));
  assert.ok(html.includes('450 m'));
  assert.ok(html.includes('14 fires'));
  assert.ok(html.includes('National Veld &amp; Forest Fire Act'));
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

test('WildfireRiskCard renders Unavailable for 5-Yr History when historicalFiresWithin5km is null', () => {
  const nrtAssessment: EnvironmentalRiskResult = {
    ...MOCK_LOW_RISK,
    historicalFiresWithin5km: null,
    historicalBurnStatus: 'unavailable',
  };
  const html = renderToStaticMarkup(
    React.createElement(WildfireRiskCard, { assessment: nrtAssessment })
  );

  assert.ok(html.includes('5-Yr History'));
  assert.strictEqual(html.includes('0 fires'), false, 'null history must never fall back to 0 fires');
  const unavailableMatches = html.match(/>Unavailable</g) ?? [];
  assert.ok(
    unavailableMatches.length >= 2,
    'both 5-Yr History and WUI Distance must render Unavailable when unmeasured',
  );
});

test('WildfireRiskCard renders Unavailable for 5-Yr History when historicalBurnStatus is unavailable even if numeric value is supplied', () => {
  const nrtAssessment: EnvironmentalRiskResult = {
    ...MOCK_LOW_RISK,
    historicalFiresWithin5km: 0,
    historicalBurnStatus: 'unavailable',
  };
  const html = renderToStaticMarkup(
    React.createElement(WildfireRiskCard, { assessment: nrtAssessment })
  );

  assert.strictEqual(html.includes('0 fires'), false);
  const unavailableMatches = html.match(/>Unavailable</g) ?? [];
  assert.ok(unavailableMatches.length >= 2);
});
