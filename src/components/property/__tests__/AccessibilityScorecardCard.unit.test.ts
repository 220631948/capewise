/**
 * ============================================================
 * FILE: src/components/property/__tests__/AccessibilityScorecardCard.unit.test.ts
 * PURPOSE:
 *   Unit tests for AccessibilityScorecardCard.
 *   Verifies live routed walk/drive/transit score rendering, amenity counts,
 *   mode and MapLibre contour toggles, loading skeletons, live routed
 *   provenance notice, and explicit unavailable/timeout states with zero
 *   hardcoded fallback numbers.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AccessibilityScorecardCard } from '../AccessibilityScorecardCard';
import type { AccessibilityScorecard, NetworkContourSet } from '@/types/accessibilityScorecard';

function samplePolygon(minutes: number): GeoJSON.Feature<GeoJSON.Polygon> {
  return {
    type: 'Feature',
    properties: { minutes, geometryKind: 'network-routed' },
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.385, -33.920],
        [18.392, -33.920],
        [18.392, -33.914],
        [18.385, -33.914],
        [18.385, -33.920],
      ]],
    },
  };
}

const MOCK_CONTOURS: NetworkContourSet = {
  minutes5: samplePolygon(5),
  minutes10: samplePolygon(10),
  minutes15: samplePolygon(15),
  networkVersion: 'valhalla-osm-live',
};

const MOCK_SCORECARD: AccessibilityScorecard = {
  parcelSg26: 'C01600000000045600000',
  mode: 'walking',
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
  isochroneContours: MOCK_CONTOURS,
  provenance: {
    networkVersion: 'valhalla-osm-live',
    evidenceTier: 'Tier 0',
  },
};

test('AccessibilityScorecardCard renders scores, amenity counts, and mode/contour toggles accurately', () => {
  const html = renderToStaticMarkup(
    React.createElement(AccessibilityScorecardCard, {
      scorecard: MOCK_SCORECARD,
      mode: 'walking',
      onModeChange: () => {},
      showContoursOnMap: false,
      onToggleContoursOnMap: () => {},
    })
  );

  assert.ok(html.includes('85'));
  assert.ok(html.includes('78'));
  assert.ok(html.includes('Schools'));
  assert.ok(html.includes('Clinics'));
  assert.ok(html.includes('MyCiTi Stops'));
  assert.ok(html.includes('Walk'));
  assert.ok(html.includes('Drive'));
  assert.ok(html.includes('Transit'));
  assert.ok(html.includes('Show 5 / 10 / 15 min walk contours on map'));
});

test('AccessibilityScorecardCard displays live routed provenance notice instead of straight-line notice', () => {
  const html = renderToStaticMarkup(
    React.createElement(AccessibilityScorecardCard, { scorecard: MOCK_SCORECARD })
  );

  assert.ok(html.includes('Network-Routed Catchment Provenance'));
  assert.ok(html.includes('valhalla-osm-live'));
  assert.ok(!html.includes('Straight-Line Estimate Notice'));
});

test('AccessibilityScorecardCard displays no hardcoded fallback numbers when scorecard is null', () => {
  const html = renderToStaticMarkup(
    React.createElement(AccessibilityScorecardCard, { scorecard: null })
  );

  assert.ok(html.includes('accessibility-scorecard-unavailable'));
  assert.ok(html.includes('Routed accessibility analysis unavailable'));
  assert.ok(!html.includes('74<span'));
  assert.ok(!html.includes('68<span'));
});

test('AccessibilityScorecardCard renders explicit timeout banner with provenance metadata', () => {
  const timeoutScorecard: AccessibilityScorecard = {
    parcelSg26: 'C01600000000045600000',
    mode: 'driving',
    status: 'timeout',
    walkScore15Min: null,
    transitScore15Min: null,
    amenitiesWithin15MinWalk: {
      schools: 0,
      healthcare: 0,
      groceryRetail: 0,
      publicParks: 0,
      mycitiBusStops: 0,
      railStations: 0,
    },
    isochroneContours: null,
    provenance: {
      networkVersion: 'valhalla-osm-live',
      evidenceTier: 'unavailable',
    },
    unavailableReason: 'Routing provider exceeded 250ms timeout.',
  };

  const html = renderToStaticMarkup(
    React.createElement(AccessibilityScorecardCard, {
      scorecard: timeoutScorecard,
      onRetry: () => {},
    })
  );

  assert.ok(html.includes('Routed accessibility request timed out'));
  assert.ok(html.includes('Routing provider exceeded 250ms timeout.'));
  assert.ok(html.includes('valhalla-osm-live'));
  assert.ok(html.includes('Retry'));
  assert.ok(!html.includes('74<span'));
});

test('AccessibilityScorecardCard renders loading skeleton when requested', () => {
  const html = renderToStaticMarkup(
    React.createElement(AccessibilityScorecardCard, { scorecard: null, isLoading: true })
  );

  assert.ok(html.includes('animate-pulse'));
});
