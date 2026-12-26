/**
 * ============================================================
 * FILE: src/source_connectors/__tests__/resolveParcelByErf.unit.test.ts
 * PURPOSE:
 *   Unit and contract tests for `resolveParcelByErf`, `parseParcelFeature`,
 *   `compileRezoningSummaryText`, and statutory page truthfulness invariants
 *   across ValuationAppealsPage, RezoningWizard, and HeritagePage.
 *
 * RESPONSIBILITIES:
 *   - Verify `resolveParcelByErf` awaits `searchCCTParcels`, reads `features[0]`,
 *     and normalizes both Tier-2 fixtures and live ArcGIS `PARCEL_OUT_FIELDS`
 *   - Verify Null Island [0, 0] geometries are rejected safely
 *   - Verify live ArcGIS records preserve `valuationZar: null` instead of fabricating values
 *   - Verify `compileRezoningSummaryText` produces a complete plain-text advisory brief
 *   - Verify `RezoningWizard`, `HeritagePage`, and `ValuationAppealsPage` contracts
 *
 * ARCHITECTURE ROLE:
 *   Regression gate under `npm run test:unit` protecting live Erf resolution
 *   and statutory workflow honesty.
 *
 * KEY ELEMENTS:
 *   - parseParcelFeature, resolveParcelByErf
 *   - compileRezoningSummaryText, calculateStatutoryBulk
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/source_connectors/cctOpenDataClient
 *   - @/pages/planning/RezoningWizard
 *   - @/services/ZoningEnvelopeMassingService
 *
 * DATA FLOW:
 *   Input: synthetic GeoJSON FeatureCollections (Tier-2 and live ArcGIS) and wizard state
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Created to verify resolveParcelByErf, plain-text rezoning export,
 *     removal of fabricated heritage lineage, and Lab sidebar migration.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CADASTRE_PARCELS_STORE_PROVENANCE,
  resolveParcelByErf,
} from '@/source_connectors/cctOpenDataClient';
import {
  compileRezoningSummaryText,
  type WizardState,
} from '@/pages/planning/RezoningWizard';
import { calculateStatutoryBulk } from '@/services/ZoningEnvelopeMassingService';

const REPO_ROOT = path.resolve(process.cwd());

describe('resolveParcelByErf & statutory parcel resolution', () => {
  it('parses a live ArcGIS PARCEL_OUT_FIELDS feature with verified provenance and null valuation', async () => {
    const liveCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 987654,
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [18.412, -33.922],
                [18.413, -33.922],
                [18.413, -33.921],
                [18.412, -33.921],
                [18.412, -33.922],
              ],
            ],
          },
          properties: {
            OBJECTID: 987654,
            SG26_CODE: 'C0160007000142300000',
            SL_LAND_PRCL_KEY: 55123,
            ADR_NO: 42,
            ADR_NO_SFX: 'A',
            STR_NAME: 'WALE',
            LU_STR_NAME_TYPE: 'STREET',
            OFC_SBRB_NAME: 'BO-KAAP',
            ALT_NAME: 'CAPE TOWN',
            WARD_NAME: 'Ward 77',
            PRTY_NMBR: '1423',
            ZONING: 'Single Residential 1 (SR1)',
            Shape__Area: 312.7,
          },
        },
      ],
    };

    const resolved = await resolveParcelByErf('1423', {
      tier2Store: [],
      searchFn: async () => liveCollection,
    });

    assert.ok(resolved, 'Expected live ArcGIS feature to resolve');
    assert.equal(resolved.parcelId, 'cct-987654');
    assert.equal(resolved.erfNumber, '1423');
    assert.equal(resolved.sg26Code, 'C0160007000142300000');
    assert.equal(resolved.suburb, 'BO-KAAP');
    assert.equal(resolved.address, '42A WALE STREET, BO-KAAP');
    assert.equal(resolved.zoningCode, 'SR1');
    assert.equal(resolved.zoningDescription, 'Single Residential 1 (SR1)');
    assert.equal(resolved.extentM2, 313);
    assert.equal(
      resolved.municipalValuationZar,
      null,
      'Live ArcGIS FeatureServer has no valuation fields',
    );
    assert.ok(resolved.center, 'Expected valid WGS84 centroid');
    assert.ok(resolved.center.lng > 18.4 && resolved.center.lng < 18.5);
    assert.ok(resolved.center.lat < -33.9 && resolved.center.lat > -34.0);
    assert.equal(resolved.provenance, 'live-cadastre');
    assert.equal(resolved.isDemoFixture, false);
  });

  it('parses a Tier-2 fixture feature with explicit DEMO_FIXTURE_CADASTRE provenance', async () => {
    const resolved = await resolveParcelByErf('1029', {
      searchFn: async () => ({ type: 'FeatureCollection', features: [] }),
    });
    assert.ok(resolved, 'Expected Tier-2 fixture Erf 1029 to resolve');
    assert.equal(resolved.erfNumber, '1029');
    assert.equal(resolved.suburb, 'Cafda Village, Retreat');
    assert.equal(resolved.zoningCode, 'SR1');
    assert.equal(resolved.extentM2, 495);
    assert.equal(resolved.municipalValuationZar, 1450000);
    assert.equal(resolved.provenance, CADASTRE_PARCELS_STORE_PROVENANCE);
    assert.equal(resolved.isDemoFixture, true);
  });

  it('returns null for empty input or empty FeatureCollection', async () => {
    assert.equal(await resolveParcelByErf('   '), null);
    const empty = await resolveParcelByErf('99999999', {
      tier2Store: [],
      searchFn: async () => ({ type: 'FeatureCollection', features: [] }),
    });
    assert.equal(empty, null);
  });

  it('rejects Null Island [0, 0] geometry centroids safely', async () => {
    const resolved = await resolveParcelByErf('777', {
      tier2Store: [],
      searchFn: async () => ({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            id: 777,
            geometry: { type: 'Point', coordinates: [0, 0] },
            properties: {
              OBJECTID: 777,
              PRTY_NMBR: '777',
              OFC_SBRB_NAME: 'SEA POINT',
              ZONING: 'GR4',
              Shape__Area: 420,
            },
          },
        ],
      }),
    });
    assert.equal(resolved, null, 'Null Island [0,0] must be rejected');
  });
});

describe('Statutory tool honesty & export contracts', () => {
  it('compiles a complete plain-text rezoning & departure summary without project-save claims', () => {
    const wizardState: WizardState = {
      erfNumber: '2415',
      parcelId: 'erf-2415',
      suburb: 'Claremont',
      extentM2: 650,
      currentZoning: 'SR1',
      proposedZoning: 'GR2',
      proposedCoveragePercent: 60,
      proposedHeightMeters: 12.0,
      proposedFar: 1.0,
      proposedParkingBays: 4,
      streetSetbackMeters: 3.5,
      commonBoundarySetbackMeters: 1.5,
      coordinates: [18.465, -33.981],
      parcelProvenance: 'live-cadastre',
      splumaAlignment: {
        spatialJustice: 'Infill near transit.',
        sustainability: 'Reduces sprawl.',
        efficiency: 'Uses existing bulk infrastructure.',
        resilience: 'Permeable surfaces.',
        goodAdministration: 'Follows MPBL Section 82.',
      },
    };
    const currentBulk = calculateStatutoryBulk({ parcelAreaM2: 650, zoningCode: 'SR1' });
    const proposedBulk = calculateStatutoryBulk({ parcelAreaM2: 650, zoningCode: 'GR2' });

    const text = compileRezoningSummaryText(wizardState, currentBulk, proposedBulk);
    assert.ok(text.includes('Erf Number:      2415'));
    assert.ok(text.includes('Claremont'));
    assert.ok(text.includes('SR1'));
    assert.ok(text.includes('GR2'));
    assert.ok(text.includes('SPLUMA ACT 16 OF 2013'));
    assert.ok(text.includes('STATUTORY ADVISORY'));
    assert.ok(!text.includes('stored in project'));
  });

  it('enforces shared parcel resolution, live heritage screening, and honest persistence across statutory pages', () => {
    const wizardSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/pages/planning/RezoningWizard.tsx'),
      'utf8',
    );
    const heritageSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/pages/app/HeritagePage.tsx'),
      'utf8',
    );
    const appealsSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/pages/app/ValuationAppealsPage.tsx'),
      'utf8',
    );

    // RezoningWizard uses shared useResolvedStatutoryParcel, real persistence, and vector PDF export (no fake toast)
    assert.ok(wizardSrc.includes('useResolvedStatutoryParcel'));
    assert.ok(wizardSrc.includes('saveStatutoryDossier'));
    assert.ok(wizardSrc.includes('buildStatutorySummaryPdf'));
    assert.equal(wizardSrc.includes('Application parameters stored in project'), false);

    // HeritagePage uses shared useResolvedStatutoryParcel + live HPOZ screening with zero fabricated lineage metadata
    assert.ok(heritageSrc.includes('useResolvedStatutoryParcel'));
    assert.ok(heritageSrc.includes('fetchLiveHeritageScreening'));
    assert.equal(heritageSrc.includes('cct-ehm-cadastre-overlay-2025'), false);
    assert.equal(heritageSrc.includes('cct-hpoz-gazetted-2019'), false);
    assert.equal(heritageSrc.includes('verifiedAt'), false);

    // ValuationAppealsPage uses shared useResolvedStatutoryParcel and never fabricates missing roll valuation
    assert.ok(appealsSrc.includes('useResolvedStatutoryParcel'));
    assert.equal(appealsSrc.includes('results && results.length > 0'), false);
    assert.ok(appealsSrc.includes('municipalValuationZar'));
  });
});
