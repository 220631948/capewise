/**
 * ============================================================
 * FILE: src/services/spatial/__tests__/NemaScreeningService.test.ts
 * PURPOSE:
 *   Unit and integration tests for NemaScreeningService, Listing Notice 1/2/3
 *   checklist routing, competent-authority routing, commercial CoCT ODP
 *   fail-closed gating, Null Island coordinate guards, and expanded
 *   WesternCapeProvider environmental datasets.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Feature, Polygon } from 'geojson';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '@/config/complianceFlags';
import { WesternCapeProvider } from '@/services/geospatialProviders/WesternCapeProvider';
import { CURATED_OPEN_DATASETS } from '@/services/openDataCatalogService';
import { NemaScreeningService } from '@/services/spatial/NemaScreeningService';

describe('NemaScreeningService — 5-theme deterministic pre-screener', () => {
  const service = new NemaScreeningService();

  it('evaluates all 5 themes with explicit provenance for a valid Western Cape parcel', () => {
    // Rondevlei / Zeekoevlei area: hits WCBSP CBA1, NFEPA Wetland, Cape Flats Aquifer
    const result = service.evaluate({
      parcelId: 'C0160000000014230000000000',
      erfNumber: '1423',
      suburb: 'Zeekoevlei',
      extentM2: 6500,
      coordinates: [18.502, -34.070],
    });

    assert.equal(result.coordinatesValid, true);
    assert.equal(result.themeList.length, 5);

    const themeKeys = result.themeList.map((t) => t.theme);
    assert.deepEqual(themeKeys, ['biodiversity', 'freshwater', 'coastal', 'heritage', 'aquifer']);

    assert.equal(result.themes.biodiversity.verdict, 'INTERSECTS');
    assert.equal(result.themes.biodiversity.sensitivityRating, 'Very High');
    assert.equal(result.themes.biodiversity.provenance.datasetId, 'wcg-wcbsp-cba-esa');

    assert.equal(result.themes.freshwater.verdict, 'INTERSECTS');
    assert.equal(result.themes.freshwater.provenance.datasetId, 'wcg-nfeps-wetlands');

    assert.equal(result.themes.aquifer.verdict, 'INTERSECTS');
    assert.equal(result.themes.aquifer.sensitivityRating, 'Very High');
    assert.equal(result.themes.aquifer.provenance.datasetId, 'wcg-aquifer-vulnerability');

    // Heritage >5,000 m2 triggers NHRA Section 38 NID
    assert.equal(result.themes.heritage.verdict, 'INTERSECTS');
    assert.ok(result.triggeredActivities.some((a) => a.id === 'nhra-sec38-nid-5000m2'));

    // Competent authorities include DEA&DP, HWC, DWS
    const codes = new Set(result.competentAuthorities.map((c) => c.code));
    assert.ok(codes.has('WC_DEADP'));
    assert.ok(codes.has('HWC'));
    assert.ok(codes.has('DWS'));
  });

  it('routes Basic Assessment vs Scoping & EIA vs Pre-Application Consultation deterministically', () => {
    // 1. Pre-Application Consultation: inland site outside mapped polygons, small extent, no triggers
    const preApp = service.evaluate({
      parcelId: 'rural-wc-1',
      erfNumber: '9001',
      suburb: 'Worcester',
      extentM2: 450,
      coordinates: [19.448, -33.646],
    });
    assert.equal(preApp.processRoute, 'PRE_APPLICATION_CONSULTATION');
    assert.ok(preApp.competentAuthorities.some((c) => c.code === 'WC_DEADP'));

    // 2. Basic Assessment: 3 ha indigenous vegetation clearance (LN1 Activity 27)
    const ba = service.evaluate({
      parcelId: 'rural-wc-2',
      erfNumber: '9002',
      suburb: 'Worcester',
      extentM2: 35000,
      coordinates: [19.448, -33.646],
      checklistOverrides: {
        indigenousVegetationClearanceHa: 3.0,
      },
    });
    assert.equal(ba.processRoute, 'BASIC_ASSESSMENT');
    assert.ok(ba.triggeredActivities.some((a) => a.id === 'ln1-act27-clearance-1ha'));

    // 3. Scoping & EIA: 25 ha indigenous vegetation clearance (LN2 Activity 15) + national priority (DFFE)
    const eia = service.evaluate({
      parcelId: 'rural-wc-3',
      erfNumber: '9003',
      suburb: 'Worcester',
      extentM2: 300000,
      coordinates: [19.448, -33.646],
      checklistOverrides: {
        indigenousVegetationClearanceHa: 25,
        isCrossBoundaryOrNationalPriority: true,
        within100mHighWaterMark: true,
        isWithinCityOfCapeTownMetro: true,
        structureAgeYears: 75,
      },
    });
    assert.equal(eia.processRoute, 'SCOPING_AND_EIA');
    assert.ok(eia.triggeredActivities.some((a) => a.id === 'ln2-act15-clearance-20ha'));
    assert.ok(eia.triggeredActivities.some((a) => a.id === 'nhra-sec34-60yr'));

    const caCodes = new Set(eia.competentAuthorities.map((c) => c.code));
    assert.ok(caCodes.has('WC_DEADP'));
    assert.ok(caCodes.has('DFFE'));
    assert.ok(caCodes.has('HWC'));
    assert.ok(caCodes.has('COCT_EHM'));
  });

  it('returns UNKNOWN_COVERAGE across all 5 themes for Null Island [0, 0] and invalid coordinates without throwing', () => {
    for (const badCoords of [[0, 0] as [number, number], [220, -95] as [number, number], null]) {
      const result = service.evaluate({
        parcelId: 'bad-parcel',
        erfNumber: '0000',
        coordinates: badCoords,
      });

      assert.equal(result.coordinatesValid, false);
      assert.equal(result.themeList.length, 5);
      for (const theme of result.themeList) {
        assert.equal(theme.verdict, 'UNKNOWN_COVERAGE');
        assert.equal(theme.sensitivityRating, 'Unknown');
      }
    }
  });

  it('keeps commercial CoCT ODP layers fail-closed when COCT_COMMERCIAL_CLEARANCE_APPROVED is false while evaluating open provincial and user overlays', () => {
    assert.equal(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);

    const customFootprint: Feature<Polygon> = {
      type: 'Feature',
      properties: { name: 'Farm Portion 12' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [19.440, -33.640],
            [19.445, -33.640],
            [19.445, -33.645],
            [19.440, -33.645],
            [19.440, -33.640],
          ],
        ],
      },
    };

    const userBioOverlay: Feature<Polygon> = {
      type: 'Feature',
      properties: { name: 'Specialist Botanical Survey CBA1' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [19.441, -33.641],
            [19.444, -33.641],
            [19.444, -33.644],
            [19.441, -33.644],
            [19.441, -33.641],
          ],
        ],
      },
    };

    const result = service.evaluate({
      parcelId: 'farm-portion-12',
      erfNumber: 'Farm 12/3',
      suburb: 'Breede Valley',
      footprintGeometry: customFootprint,
      coctCommercialClearanceApproved: false,
      requestCommercialCoctLayers: true,
      userOverlays: [
        {
          theme: 'biodiversity',
          label: 'Client Specialist Botanical Survey',
          featureCollection: {
            type: 'FeatureCollection',
            features: [userBioOverlay],
          },
        },
      ],
    });

    assert.equal(result.commercialClearanceGate.approved, false);
    assert.equal(result.commercialClearanceGate.status, 'FAIL_CLOSED');
    assert.ok(result.commercialClearanceGate.excludedLayerIds.includes('coct_biodiversity_network'));
    assert.equal(result.themes.biodiversity.verdict, 'INTERSECTS');
    assert.equal(result.themes.biodiversity.provenance.sourceKind, 'user_uploaded_overlay');
    assert.equal(result.themes.biodiversity.provenance.commercialGateApplied, true);
  });

  it('registers open Western Cape provincial environmental endpoints in CURATED_OPEN_DATASETS and WesternCapeProvider', async () => {
    const expectedIds = [
      'wcg-wcbsp-cba-esa',
      'wcg-nfeps-wetlands',
      'wcg-aquifer-vulnerability',
      'wcg-coastal-management-lines',
    ];

    for (const id of expectedIds) {
      const entry = CURATED_OPEN_DATASETS.find((d) => d.id === id);
      assert.ok(entry, `Expected ${id} in CURATED_OPEN_DATASETS`);
      assert.equal(entry.sourcePortal, 'Western Cape Government');
      assert.ok(entry.serviceUrl.startsWith('https://gis.westerncape.gov.za/'));
    }

    const provider = new WesternCapeProvider();
    const layers = await provider.discoverLayers();
    const layerIds = new Set(layers.map((l) => l.id));
    for (const id of expectedIds) {
      assert.ok(layerIds.has(id), `Expected ${id} in WesternCapeProvider.discoverLayers()`);
    }
  });
});
