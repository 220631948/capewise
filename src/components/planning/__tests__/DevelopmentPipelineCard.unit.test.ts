/**
 * ============================================================
 * FILE: src/components/planning/__tests__/DevelopmentPipelineCard.unit.test.ts
 * PURPOSE:
 *   SSR unit tests for DevelopmentPipelineCard (DATA-031 BDM & LUM pipeline).
 *   Verifies official parcel vs nearby case separation, interactive radius
 *   controls, empty/unavailable states, and negation-aware zero-clearance guards.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DevelopmentPipelineCard } from '../DevelopmentPipelineCard';
import type { DevelopmentPipelineResult } from '@/types/developmentPipeline';

const BASE_PROVENANCE = {
  dataset: 'Submitted BDM & Land Use Cases',
  datasetId: 'DATA-031' as const,
  attribution: 'City of Cape Town Open Data Portal (Development Management)',
  licence: 'City of Cape Town Open Data Terms of Use',
  retrievedAt: '2026-12-26T04:00:00.000Z',
  sourcesQueried: ['ODP_SPLIT_11/FeatureServer/1', 'ODP_SPLIT_11/FeatureServer/2'],
};

const OFFICIAL_RESULT: DevelopmentPipelineResult = {
  evidenceTier: 'TIER_1_OFFICIAL_REGISTER',
  parcelSg26: 'C0160007000204880000000000',
  parcelKey: 9243,
  center: [18.408, -33.91],
  radiusMeters: 250,
  parcelCases: [
    {
      caseKey: '70432035',
      category: 'BDM',
      caseType: 'Building Plan > 500m2',
      status: 'In Circulation',
      updatedAt: '2026-11-12',
      parcelKey: 9243,
      matchScope: 'PARCEL_EXACT',
      distanceMeters: 0,
      coordinates: [18.408, -33.91],
    },
  ],
  nearbyCases: [
    {
      caseKey: '70445196',
      category: 'LUM',
      caseType: 'Multiple Applications',
      status: 'Assess Application',
      updatedAt: '2026-10-03',
      parcelKey: 229938,
      matchScope: 'NEARBY_CONTEXT',
      distanceMeters: 142,
      coordinates: [18.4092, -33.9108],
    },
  ],
  summary: {
    parcelBdmCount: 1,
    parcelLumCount: 0,
    nearbyBdmCount: 0,
    nearbyLumCount: 1,
    inCirculationCount: 1,
    latestUpdateDate: '2026-11-12',
    statusBreakdown: { 'In Circulation': 1, 'Assess Application': 1 },
  },
  statutoryNotice:
    'Municipal case statuses are published snapshots and do not constitute formal approval, consent, or permission to build.',
  provenance: BASE_PROVENANCE,
};

function assertNoClearanceBadge(html: string) {
  assert.doesNotMatch(html, />\s*(?:clear|cleared|compliant|approved\s+to\s+build)\s*</i);
}

describe('DevelopmentPipelineCard', () => {
  it('renders official parcel cases separately from nearby cases with radius controls', () => {
    const html = renderToStaticMarkup(
      React.createElement(DevelopmentPipelineCard, {
        result: OFFICIAL_RESULT,
        radiusMeters: 250,
        onRadiusChange: () => {},
      }),
    );

    assert.ok(html.includes('Development Pipeline (BDM &amp; Land Use)'));
    assert.ok(html.includes('On this parcel'));
    assert.ok(html.includes('Nearby pipeline'));
    assert.ok(html.includes('70432035'));
    assert.ok(html.includes('Building Plan &gt; 500m2'));
    assert.ok(html.includes('70445196'));
    assert.ok(html.includes('142 m'));
    assert.ok(html.includes('100m'));
    assert.ok(html.includes('250m'));
    assert.ok(html.includes('500m'));
    assert.ok(html.includes('City of Cape Town Open Data Portal'));
    assertNoClearanceBadge(html);
  });

  it('renders NO_ACTIVE_CASES_RECORDED without implying clearance', () => {
    const empty: DevelopmentPipelineResult = {
      ...OFFICIAL_RESULT,
      evidenceTier: 'NO_ACTIVE_CASES_RECORDED',
      parcelCases: [],
      nearbyCases: [],
      summary: {
        parcelBdmCount: 0,
        parcelLumCount: 0,
        nearbyBdmCount: 0,
        nearbyLumCount: 0,
        inCirculationCount: 0,
        latestUpdateDate: null,
        statusBreakdown: {},
      },
    };
    const html = renderToStaticMarkup(
      React.createElement(DevelopmentPipelineCard, { result: empty }),
    );
    assert.ok(html.includes('No active cases recorded'));
    assert.ok(html.includes('absence of a record'));
    assertNoClearanceBadge(html);
  });

  it('renders UPSTREAM_UNAVAILABLE distinctly from empty records', () => {
    const unavailable: DevelopmentPipelineResult = {
      ...OFFICIAL_RESULT,
      evidenceTier: 'UPSTREAM_UNAVAILABLE',
      parcelCases: [],
      nearbyCases: [],
      summary: {
        parcelBdmCount: 0,
        parcelLumCount: 0,
        nearbyBdmCount: 0,
        nearbyLumCount: 0,
        inCirculationCount: 0,
        latestUpdateDate: null,
        statusBreakdown: {},
      },
      unavailableReason: 'upstream_error',
    };
    const html = renderToStaticMarkup(
      React.createElement(DevelopmentPipelineCard, { result: unavailable }),
    );
    assert.ok(html.includes('Pipeline register unavailable'));
    assert.ok(!html.includes('No active cases recorded'));
    assertNoClearanceBadge(html);
  });
});
