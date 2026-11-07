/**
 * ============================================================
 * FILE: src/components/property/__tests__/AccessibilityScorecardCard.unit.test.ts
 * PURPOSE:
 *   Unit tests for AccessibilityScorecardCard (PBI-053).
 *   Verifies 15-minute city walk score rendering, amenity counts,
 *   loading skeletons, and mandatory straight-line estimate notice.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AccessibilityScorecardCard } from '../AccessibilityScorecardCard';
import type { AccessibilityScorecard } from '@/types/accessibilityScorecard';

const MOCK_SCORECARD: AccessibilityScorecard = {
  parcelSg26: 'C01600000000045600000',
  status: 'available',
  walkScore15Min: 85,
  transitScore15Min: 78,
  amenitiesWithin15MinWalk: {
    schools: 4,
    healthcare: 3,
    groceryRetail: 8,
    publicParks: 2,
    mycitiBusStops: 6,
    railStations: 1,
  },
  isochroneContours: null,
  provenance: {
    networkVersion: 'OSM_COCT_2026_Q4',
    evidenceTier: 'Tier 0',
  },
};

test('AccessibilityScorecardCard renders scores and amenity counts accurately', () => {
  const html = renderToStaticMarkup(
    React.createElement(AccessibilityScorecardCard, { scorecard: MOCK_SCORECARD })
  );

  assert.ok(html.includes('85'));
  assert.ok(html.includes('78'));
  assert.ok(html.includes('Schools'));
  assert.ok(html.includes('Clinics'));
  assert.ok(html.includes('MyCiTi Stops'));
});

test('AccessibilityScorecardCard displays mandatory Straight-Line Estimate notice', () => {
  const html = renderToStaticMarkup(
    React.createElement(AccessibilityScorecardCard, { scorecard: MOCK_SCORECARD })
  );

  assert.ok(html.includes('Straight-Line Estimate Notice'));
  assert.ok(html.includes('geodesic distance estimates'));
});

test('AccessibilityScorecardCard renders loading skeleton when requested', () => {
  const html = renderToStaticMarkup(
    React.createElement(AccessibilityScorecardCard, { scorecard: null, isLoading: true })
  );

  assert.ok(html.includes('animate-pulse'));
});
