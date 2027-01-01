/**
 * ============================================================
 * FILE: src/components/environmental/__tests__/UrbanForestryBioNetCard.unit.test.tsx
 * PURPOSE:
 *   Unit tests for UrbanForestryBioNetCard covering all 10 CapeWise UI states
 *   (Loading, Success, Empty, Error, Unauthorized, Forbidden, Offline,
 *   Slow network, Retry, Partial failure) and verifying fail-closed
 *   UNKNOWN_COVERAGE behavior with zero fabricated metrics and zero "Clear" badges.
 *
 * RESPONSIBILITIES:
 *   - Assert every one of the 10 core UI states renders accessible semantic markup
 *   - Assert Success renders canopy area (m²), canopy %, BioNet class, offset ratio,
 *     and optional Sentinel-2 NDVI context
 *   - Assert outside-BioNet Success never displays "Biodiversity-Clear" or "Clear" badge
 *   - Assert UNKNOWN_COVERAGE and Partial failure render Retry control and zero
 *     fabricated metrics for unavailable sources
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI component test under src/components/environmental/__tests__/.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  UrbanForestryBioNetCard,
  UrbanForestryBioNetCardView,
} from '../UrbanForestryBioNetCard';
import {
  COCT_TREE_CANOPIES_QUERY_URL,
  STATUTORY_ECOLOGY_DISCLAIMER,
  WCG_BIONET_QUERY_URL,
  getBioNetOffsetGuidance,
  type ForestryBiodiversityResult,
} from '../../../services/planning/forestryBiodiversityAdapter';
import type { ErfRecord } from '../../../types/spatial';

const SAMPLE_ERF: ErfRecord = {
  id: 'erf-9001',
  erfNumber: '9001',
  suburb: 'Newlands',
  municipality: 'City of Cape Town',
  areaSqm: 1000,
  center: { lng: 18.458, lat: -33.975 },
} as unknown as ErfRecord;

const noop = () => {};

function makeLiveProtectedResult(): ForestryBiodiversityResult {
  return {
    verdict: 'BIONET_PROTECTED',
    status: 'protected',
    partialFailure: false,
    coordinates: [18.458, -33.975],
    bioNetCategory: 'CBA 1a',
    bioNetSiteName: 'Newlands Forest Fringe',
    vegetationType: 'Peninsula Granite Fynbos',
    bioNetMatches: [
      {
        featureId: '101',
        category: 'CBA 1a',
        name: 'Newlands Forest Fringe',
        vegetationType: 'Peninsula Granite Fynbos',
      },
    ],
    offsetGuidance: getBioNetOffsetGuidance('CBA 1a'),
    canopy: {
      canopyAreaSqm: 380,
      parcelAreaSqm: 1000,
      canopyCoveragePct: 38,
      canopyPolygonCount: 3,
      proposedClearedCanopySqm: null,
      indicativeReplacementTrees: null,
      replacementRatioUsed: 5,
    },
    sourceStatus: { bioNet: 'live', treeCanopies: 'live' },
    sourceErrors: { bioNet: null, treeCanopies: null },
    endpoints: {
      bioNetUrl: WCG_BIONET_QUERY_URL,
      treeCanopiesUrl: COCT_TREE_CANOPIES_QUERY_URL,
    },
    retrievedAt: '2027-01-01T10:00:00.000Z',
    statutoryNotice: STATUTORY_ECOLOGY_DISCLAIMER,
    provenanceNote: 'Live spatial screening confirmed CBA 1a intersection.',
  };
}

function makeOutsideBioNetResult(): ForestryBiodiversityResult {
  return {
    verdict: 'CANOPY_MEASURED_OUTSIDE_BIONET',
    status: 'outside_mapped_bionet',
    partialFailure: false,
    coordinates: [18.458, -33.975],
    bioNetCategory: 'NONE_MAPPED',
    bioNetSiteName: null,
    vegetationType: null,
    bioNetMatches: [],
    offsetGuidance: getBioNetOffsetGuidance('NONE_MAPPED'),
    canopy: {
      canopyAreaSqm: 120,
      parcelAreaSqm: 1000,
      canopyCoveragePct: 12,
      canopyPolygonCount: 2,
      proposedClearedCanopySqm: null,
      indicativeReplacementTrees: null,
      replacementRatioUsed: 2,
    },
    sourceStatus: { bioNet: 'live', treeCanopies: 'live' },
    sourceErrors: { bioNet: null, treeCanopies: null },
    endpoints: {
      bioNetUrl: WCG_BIONET_QUERY_URL,
      treeCanopiesUrl: COCT_TREE_CANOPIES_QUERY_URL,
    },
    retrievedAt: '2027-01-01T10:00:00.000Z',
    statutoryNotice: STATUTORY_ECOLOGY_DISCLAIMER,
    provenanceNote: 'Live spatial screening measured canopy outside mapped BioNet.',
  };
}

describe('UrbanForestryBioNetCard — all 10 CapeWise UI states', () => {
  it('1. Loading state renders accessible skeleton with aria-busy', () => {
    const html = renderToStaticMarkup(
      React.createElement(UrbanForestryBioNetCardView, {
        state: { kind: 'loading', slow: false },
        onRetry: noop,
      })
    );
    assert.ok(html.includes('aria-busy="true"'));
    assert.ok(html.includes('animate-pulse'));
  });

  it('2. Slow network state renders slow-response advisory while loading', () => {
    const html = renderToStaticMarkup(
      React.createElement(UrbanForestryBioNetCardView, {
        state: { kind: 'loading', slow: true },
        onRetry: noop,
      })
    );
    assert.ok(html.includes('aria-busy="true"'));
    assert.match(html, /responding slowly/i);
  });

  it('3. Success state renders measured canopy, BioNet class, offset ratio, and NDVI context', () => {
    const html = renderToStaticMarkup(
      React.createElement(UrbanForestryBioNetCardView, {
        state: { kind: 'ready', result: makeLiveProtectedResult() },
        onRetry: noop,
        ndviScore: 0.54,
        ndviSceneDate: '2026-12-28',
      })
    );
    assert.ok(html.includes('380 m²'));
    assert.ok(html.includes('38% of parcel'));
    assert.ok(html.includes('CBA 1a'));
    assert.ok(html.includes('Offset 30:1'));
    assert.ok(html.includes('NDVI 0.54'));
    assert.ok(html.includes('2026-12-28'));
    assert.match(html, /not constitute NEMA/i);
  });

  it('3b. Outside-BioNet Success never displays Clear or Biodiversity-Clear badge', () => {
    const html = renderToStaticMarkup(
      React.createElement(UrbanForestryBioNetCardView, {
        state: { kind: 'ready', result: makeOutsideBioNetResult() },
        onRetry: noop,
      })
    );
    assert.ok(html.includes('No Mapped Overlay (Caveat Applies)'));
    assert.ok(!/Biodiversity-Clear/i.test(html));
    assert.ok(!/>Clear</i.test(html));
  });

  it('4. Empty state renders honest UNKNOWN_COVERAGE message when coordinates are missing', () => {
    const html = renderToStaticMarkup(
      React.createElement(UrbanForestryBioNetCard, {
        feature: {
          id: 'erf-null-island',
          suburb: 'Unknown',
          municipality: 'City of Cape Town',
          center: { lng: 0, lat: 0 },
        } as unknown as ErfRecord,
      })
    );
    assert.ok(html.includes('UNKNOWN_COVERAGE'));
    assert.ok(!html.includes('m²'));
  });

  it('5. Error state renders role="alert" and Retry button', () => {
    const html = renderToStaticMarkup(
      React.createElement(UrbanForestryBioNetCardView, {
        state: { kind: 'error', message: 'Upstream spatial service timed out.' },
        onRetry: noop,
      })
    );
    assert.ok(html.includes('role="alert"'));
    assert.ok(html.includes('Upstream spatial service timed out.'));
    assert.ok(html.includes('Retry'));
    assert.ok(html.includes('min-h-[44px]'));
  });

  it('6. Unauthorized state prompts sign-in', () => {
    const html = renderToStaticMarkup(
      React.createElement(UrbanForestryBioNetCardView, {
        state: { kind: 'unauthorized' },
        onRetry: noop,
      })
    );
    assert.match(html, /Sign in/i);
  });

  it('7. Forbidden state renders forbidden card with testId', () => {
    const html = renderToStaticMarkup(
      React.createElement(UrbanForestryBioNetCardView, {
        state: { kind: 'forbidden' },
        onRetry: noop,
      })
    );
    assert.ok(html.includes('urban-forestry-bionet-forbidden'));
    assert.match(html, /does not have access/i);
  });

  it('8. Offline state renders offline notice and Retry button', () => {
    const html = renderToStaticMarkup(
      React.createElement(UrbanForestryBioNetCardView, {
        state: { kind: 'offline' },
        onRetry: noop,
      })
    );
    assert.match(html, /offline/i);
    assert.ok(html.includes('Retry'));
  });

  it('9 & 10. Partial failure and full UNKNOWN_COVERAGE render Retry control and zero fabricated metrics', () => {
    const partialResult: ForestryBiodiversityResult = {
      ...makeLiveProtectedResult(),
      verdict: 'UNKNOWN_COVERAGE',
      status: 'unknown',
      partialFailure: true,
      bioNetCategory: null,
      bioNetSiteName: null,
      vegetationType: null,
      bioNetMatches: [],
      offsetGuidance: null,
      sourceStatus: { bioNet: 'unavailable', treeCanopies: 'live' },
      sourceErrors: { bioNet: 'WCG BioNet upstream HTTP 500', treeCanopies: null },
      provenanceNote: 'Partial screening failure: Western Cape BioNet could not be verified.',
    };

    const partialHtml = renderToStaticMarkup(
      React.createElement(UrbanForestryBioNetCardView, {
        state: { kind: 'ready', result: partialResult },
        onRetry: noop,
      })
    );
    assert.ok(partialHtml.includes('urban-forestry-partial-failure'));
    assert.ok(partialHtml.includes('UNKNOWN_COVERAGE'));
    assert.ok(partialHtml.includes('380 m²'));
    assert.ok(partialHtml.includes('Western Cape BioNet layer unavailable'));
    assert.ok(partialHtml.includes('Retry Unverified Source'));
    assert.ok(!partialHtml.includes('Offset 30:1'));

    const fullUnknownResult: ForestryBiodiversityResult = {
      ...partialResult,
      partialFailure: false,
      canopy: null,
      sourceStatus: { bioNet: 'unavailable', treeCanopies: 'unavailable' },
      sourceErrors: {
        bioNet: 'WCG BioNet upstream HTTP 500',
        treeCanopies: 'CoCT Tree Canopies upstream HTTP 500',
      },
      provenanceNote: 'Upstream spatial services were unavailable.',
    };

    const fullUnknownHtml = renderToStaticMarkup(
      React.createElement(UrbanForestryBioNetCard, {
        feature: SAMPLE_ERF,
        stateOverride: { kind: 'ready', result: fullUnknownResult },
        onRetryOverride: noop,
      })
    );
    assert.ok(fullUnknownHtml.includes('urban-forestry-unknown-coverage'));
    assert.ok(fullUnknownHtml.includes('UNKNOWN_COVERAGE'));
    assert.ok(fullUnknownHtml.includes('Retry Screening'));
    assert.ok(!fullUnknownHtml.includes('380 m²'));
  });
});
