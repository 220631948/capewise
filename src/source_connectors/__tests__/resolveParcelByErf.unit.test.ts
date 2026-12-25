/**
 * ============================================================
 * FILE: src/source_connectors/__tests__/resolveParcelByErf.unit.test.ts
 * PURPOSE:
 *   Unit test suite for the shared `resolveParcelByErf` / `normalizeParcelFeature`
 *   cadastral resolver, `RezoningWizard` 5-step summary export builder, and
 *   statutory page wiring contracts (`HeritagePage`, `RezoningWizard`,
 *   `ValuationAppealsPage`).
 *
 * RESPONSIBILITIES:
 *   - Verify live ArcGIS FeatureServer feature normalization (attributes, centroid,
 *     `live-cadastre` provenance, and `valuationZar: null` when omitted).
 *   - Verify Tier-2 demo fixture normalization (`demo-fixture` provenance and
 *     `DEMO_FIXTURE_CADASTRE` badge).
 *   - Verify empty `FeatureCollection` and blank query handling (`null`).
 *   - Verify Null-Island `[0, 0]` and out-of-range coordinate rejection.
 *   - Verify `buildRezoningSummaryMarkdown` includes all five wizard steps.
 *   - Verify static contracts across `HeritagePage`, `RezoningWizard`, and
 *     `ValuationAppealsPage`.
 *
 * ARCHITECTURE ROLE:
 *   Regression suite protecting the shared Erf lookup contract and all three
 *   primary spatial sidebar statutory workflows.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CADASTRE_PARCELS_STORE_PROVENANCE,
  resolveParcelByErf,
} from '@/source_connectors/cctOpenDataClient';
import {
  buildRezoningSummaryMarkdown,
  createDefaultWizardState,
} from '@/pages/planning/RezoningWizard';
import { calculateStatutoryBulk } from '@/services/ZoningEnvelopeMassingService';

const ROOT = process.cwd();

test('resolveParcelByErf normalizes live CoCT ArcGIS features with live-cadastre provenance and null valuation', async () => {
  const liveFeatureCollection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 987654,
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [18.414, -33.921],
              [18.416, -33.921],
              [18.416, -33.923],
              [18.414, -33.923],
              [18.414, -33.921],
            ],
          ],
        },
        properties: {
          OBJECTID: 987654,
          PRTY_NMBR: '1423',
          OFC_SBRB_NAME: 'BO-KAAP',
          Shape__Area: 412.7,
          ZONING: 'Single Residential 1 (SR1)',
          ADR_NO: '42',
          STR_NAME: 'WALE',
          LU_STR_NAME_TYPE: 'STREET',
        },
      },
    ],
  };

  const resolved = await resolveParcelByErf('1423', {
    searchFn: async () => liveFeatureCollection,
  });

  assert.ok(resolved, 'Expected live ArcGIS feature to resolve');
  assert.equal(resolved.id, 'cct-987654');
  assert.equal(resolved.objectId, 987654);
  assert.equal(resolved.erfNumber, '1423');
  assert.equal(resolved.suburb, 'BO-KAAP');
  assert.equal(resolved.address, '42 WALE STREET, BO-KAAP');
  assert.equal(resolved.zoningCode, 'SR1');
  assert.equal(resolved.zoningDescription, 'Single Residential 1 (SR1)');
  assert.equal(resolved.extentM2, 413);
  assert.equal(resolved.valuationZar, null, 'Live ArcGIS features without valuation fields must return valuationZar: null');
  assert.equal(resolved.provenance, 'live-cadastre');
  assert.equal(resolved.provenanceBadge, 'LIVE_COCT_CADASTRE');
  assert.ok(resolved.center, 'Expected valid EPSG:4326 centroid');
  assert.ok(resolved.lngLat, 'Expected valid [lng, lat] tuple');
  assert.ok(Math.abs(resolved.center.lng - 18.415) < 0.001);
  assert.ok(Math.abs(resolved.center.lat - -33.922) < 0.001);
});

test('resolveParcelByErf normalizes Tier-2 demo fixtures with demo-fixture provenance and DEMO_FIXTURE_CADASTRE badge', async () => {
  const resolved = await resolveParcelByErf('1029');

  assert.ok(resolved, 'Expected Tier-2 fixture Erf 1029 to resolve');
  assert.equal(resolved.id, 'wcgp-1029');
  assert.equal(resolved.erfNumber, '1029');
  assert.equal(resolved.suburb, 'Cafda Village, Retreat');
  assert.equal(resolved.address, '5 Retreat Road, Cafda Village, Cape Town');
  assert.equal(resolved.zoningCode, 'SR1');
  assert.equal(resolved.extentM2, 495);
  assert.equal(resolved.valuationZar, 1450000);
  assert.equal(resolved.provenance, 'demo-fixture');
  assert.equal(resolved.provenanceBadge, CADASTRE_PARCELS_STORE_PROVENANCE);
  assert.ok(resolved.center && resolved.lngLat);
  assert.ok(Math.abs(resolved.center.lng - 18.472) < 0.001);
  assert.ok(Math.abs(resolved.center.lat - -34.058) < 0.001);
});

test('resolveParcelByErf returns null for empty FeatureCollection and blank queries', async () => {
  const blankResult = await resolveParcelByErf('   ', {
    searchFn: async () => {
      throw new Error('searchFn should not be called for blank queries');
    },
  });
  assert.equal(blankResult, null);

  const emptyResult = await resolveParcelByErf('99999999', {
    searchFn: async () => ({ type: 'FeatureCollection', features: [] }),
  });
  assert.equal(emptyResult, null);
});

test('resolveParcelByErf rejects Null-Island [0, 0] and out-of-range coordinates', async () => {
  const nullIslandFeature = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 111,
        geometry: {
          type: 'Point',
          coordinates: [0, 0],
        },
        properties: {
          OBJECTID: 111,
          PRTY_NMBR: '7777',
          OFC_SBRB_NAME: 'CAPE TOWN',
        },
      },
    ],
  };

  const resolvedNullIsland = await resolveParcelByErf('7777', {
    searchFn: async () => nullIslandFeature,
  });
  assert.ok(resolvedNullIsland);
  assert.equal(resolvedNullIsland.center, null, 'Null-Island [0, 0] must yield center: null');
  assert.equal(resolvedNullIsland.lngLat, null, 'Null-Island [0, 0] must yield lngLat: null');

  const outOfBoundsFeature = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 222,
        geometry: {
          type: 'Point',
          coordinates: [250, -120],
        },
        properties: {
          OBJECTID: 222,
          PRTY_NMBR: '8888',
          OFC_SBRB_NAME: 'CAPE TOWN',
        },
      },
    ],
  };

  const resolvedOutOfBounds = await resolveParcelByErf('8888', {
    searchFn: async () => outOfBoundsFeature,
  });
  assert.ok(resolvedOutOfBounds);
  assert.equal(resolvedOutOfBounds.center, null, 'Out-of-range coords must yield center: null');
  assert.equal(resolvedOutOfBounds.lngLat, null, 'Out-of-range coords must yield lngLat: null');
});

test('buildRezoningSummaryMarkdown exports all five wizard steps and statutory disclaimer', () => {
  const state = createDefaultWizardState();
  state.erfNumber = '5890';
  state.suburb = 'Claremont';
  state.extentM2 = 890;
  state.currentZoning = 'GB5';
  state.proposedZoning = 'MU2';
  state.proposedHeightMeters = 28;
  state.proposedCoveragePercent = 85;
  state.splumaAlignment.spatialJustice = 'Custom spatial justice alignment note.';
  state.aiDraftedMotivation = 'Draft statutory planning motivation for Erf 5890.';

  const currentBulk = calculateStatutoryBulk({ parcelAreaM2: state.extentM2, zoningCode: state.currentZoning });
  const proposedBulk = calculateStatutoryBulk({ parcelAreaM2: state.extentM2, zoningCode: state.proposedZoning });

  const markdown = buildRezoningSummaryMarkdown(state, currentBulk, proposedBulk, '2026-12-25T12:00:00.000Z');

  assert.ok(markdown.includes('## Step 1: Cadastre & Baseline Rights'));
  assert.ok(markdown.includes('Erf 5890'));
  assert.ok(markdown.includes('## Step 2: Proposed Rights & Development Scope'));
  assert.ok(markdown.includes('MU2'));
  assert.ok(markdown.includes('## Step 3: Statutory Departure Gap Analysis'));
  assert.ok(markdown.includes('## Step 4: SPLUMA Act 16 of 2013 Section 7 Alignment'));
  assert.ok(markdown.includes('Custom spatial justice alignment note.'));
  assert.ok(markdown.includes('## Step 5: Non-Authoritative Planning Motivation Draft'));
  assert.ok(markdown.includes('Draft statutory planning motivation for Erf 5890.'));
  assert.ok(markdown.includes('STATUTORY ADVISORY:'));
});

test('Statutory pages wire resolveParcelByErf, live HPOZ screening, and truthful provenance', () => {
  const heritageSrc = fs.readFileSync(path.join(ROOT, 'src/pages/app/HeritagePage.tsx'), 'utf8');
  const wizardSrc = fs.readFileSync(path.join(ROOT, 'src/pages/planning/RezoningWizard.tsx'), 'utf8');
  const appealsSrc = fs.readFileSync(path.join(ROOT, 'src/pages/app/ValuationAppealsPage.tsx'), 'utf8');

  // HeritagePage contracts
  assert.ok(heritageSrc.includes('resolveParcelByErf'));
  assert.ok(heritageSrc.includes('HeritageService.checkHeritageStatusLive'));
  assert.ok(heritageSrc.includes('extractValidLngLat'));
  assert.equal(heritageSrc.includes('cct-ehm-cadastre-overlay-2025'), false);
  assert.equal(heritageSrc.includes("suburbLower.includes('bo-kaap')"), false);
  assert.equal(heritageSrc.includes('cct-hpoz-gazetted-2019'), false);

  // RezoningWizard contracts
  assert.ok(wizardSrc.includes('resolveParcelByErf'));
  assert.ok(wizardSrc.includes('localStorage'));
  assert.ok(wizardSrc.includes('buildRezoningSummaryMarkdown'));
  assert.equal(wizardSrc.includes('Rezoning Dossier Saved'), false);

  // ValuationAppealsPage contracts
  assert.ok(appealsSrc.includes('resolveParcelByErf'));
  assert.ok(appealsSrc.includes('CADASTRE_PARCELS_STORE_PROVENANCE'));
  assert.equal(appealsSrc.includes('found.valuationZar || 2500000'), false);
});
