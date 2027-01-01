/**
 * ============================================================
 * FILE: src/components/property/__tests__/AccessibilityScorecardCard.unit.test.ts
 * PURPOSE:
 *   Unit tests for AccessibilityScorecardCard (PBI-053).
 *   Verifies 15-minute city walk score rendering, amenity counts,
 *   loading skeletons, error notices, and routed street-network provenance notice.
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

test('AccessibilityScorecardCard displays straight-line estimate notice without internal spec marker when contours are absent', () => {
  const html = renderToStaticMarkup(
    React.createElement(AccessibilityScorecardCard, { scorecard: MOCK_SCORECARD })
  );

  assert.ok(html.includes('Straight-Line Estimate Notice'));
  assert.ok(!html.includes('SPEC-UPDATE-087'), 'must not leak internal spec governance marker');
});

test('AccessibilityScorecardCard renders explicit error notice when error prop is provided', () => {
  const html = renderToStaticMarkup(
    React.createElement(AccessibilityScorecardCard, {
      scorecard: null,
      error: 'Accessibility scorecard request failed (HTTP 503).',
    })
  );

  assert.ok(html.includes('Data unavailable'));
  assert.ok(html.includes('Accessibility scorecard request failed (HTTP 503).'));
});

test('AccessibilityScorecardCard renders loading skeleton when requested', () => {
  const html = renderToStaticMarkup(
    React.createElement(AccessibilityScorecardCard, { scorecard: null, isLoading: true })
  );

  assert.ok(html.includes('animate-pulse'));
});

test('AccessibilityScorecardCard renders explicit unavailable state when scorecard is null', () => {
  const html = renderToStaticMarkup(
    React.createElement(AccessibilityScorecardCard, { scorecard: null })
  );

  assert.ok(html.includes('Data unavailable'));
  assert.ok(html.includes('Accessibility data unavailable for this parcel'));
  assert.ok(!html.includes('74'), 'must not render fabricated Walk Score 74');
  assert.ok(!html.includes('68'), 'must not render fabricated Transit Score 68');
  assert.ok(!html.includes('Walkable Metro'), 'must not render static Walkable Metro badge');
});

test('AccessibilityScorecardCard renders explicit unavailable state when scorecard status is unavailable', () => {
  const unavailableScorecard: AccessibilityScorecard = {
    parcelSg26: 'C01600000000045600000',
    status: 'unavailable',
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
      networkVersion: 'unconfigured',
      evidenceTier: 'unavailable',
    },
    unavailableReason: 'Routing provider is offline.',
  };

  const html = renderToStaticMarkup(
    React.createElement(AccessibilityScorecardCard, { scorecard: unavailableScorecard })
  );

  assert.ok(html.includes('Data unavailable'));
  assert.ok(html.includes('Routing provider is offline.'));
  assert.ok(!html.includes('74'), 'must not render fabricated Walk Score 74');
  assert.ok(!html.includes('68'), 'must not render fabricated Transit Score 68');
  assert.ok(!html.includes('Walkable Metro'), 'must not render static Walkable Metro badge');
});

test('AccessibilityScorecardCard renders network-routed provenance notice when contours are present', () => {
  const routedScorecard: AccessibilityScorecard = {
    ...MOCK_SCORECARD,
    isochroneContours: {
      minutes5: {
        type: 'Feature',
        properties: { minutes: 5 },
        geometry: {
          type: 'Polygon',
          coordinates: [[[18.42, -33.93], [18.43, -33.93], [18.43, -33.92], [18.42, -33.92], [18.42, -33.93]]],
        },
      },
      minutes10: {
        type: 'Feature',
        properties: { minutes: 10 },
        geometry: {
          type: 'Polygon',
          coordinates: [[[18.41, -33.94], [18.44, -33.94], [18.44, -33.91], [18.41, -33.91], [18.41, -33.94]]],
        },
      },
      minutes15: {
        type: 'Feature',
        properties: { minutes: 15 },
        geometry: {
          type: 'Polygon',
          coordinates: [[[18.4, -33.95], [18.45, -33.95], [18.45, -33.9], [18.4, -33.9], [18.4, -33.95]]],
        },
      },
      networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
    },
    provenance: {
      networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
      evidenceTier: 'Tier 0',
    },
  };

  const html = renderToStaticMarkup(
    React.createElement(AccessibilityScorecardCard, { scorecard: routedScorecard })
  );

  assert.ok(html.includes('Network-Routed Catchment (OSM_WESTERN_CAPE_2026_Q4)'));
  assert.ok(html.includes('pedestrian street network'));
  assert.ok(!html.includes('Straight-Line Estimate Notice'));
  assert.ok(!html.includes('SPEC-UPDATE-087'));
});

test('AccessibilityScorecardCard renders accessible retry button when onRetry is provided on unavailable state', () => {
  const html = renderToStaticMarkup(
    React.createElement(AccessibilityScorecardCard, {
      scorecard: null,
      error: 'Routing timed out.',
      onRetry: () => {},
    })
  );

  assert.ok(html.includes('Routing timed out.'));
  assert.ok(html.includes('Retry routing lookup'));
});
