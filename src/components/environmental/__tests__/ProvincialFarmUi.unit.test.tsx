/**
 * ============================================================
 * FILE: src/components/environmental/__tests__/ProvincialFarmUi.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying provincial farm UI rendering contracts:
 *   - NdviVegetationCard removes static hardcoded defaults,
 *     supports agricultural vigor labels & multi-date comparison
 *   - WildfireRiskCard generalizes beyond TMNP and displays
 *     explicit Unavailable WUI distance when null
 *   - FloodWaterTableRiskCard displays explicit provincial
 *     catchment screening state outside Cape Flats
 *   - RatesServicesScorecard handles gated agricultural tariffs
 *     without crashing
 *   - EnvironmentTab wires /api/raster/stac/ndvi with
 *     useParcelAsyncFetch cancellation
 * ============================================================
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';

import { NdviVegetationCard } from '../NdviVegetationCard';
import { WildfireRiskCard } from '../WildfireRiskCard';
import { FloodWaterTableRiskCard } from '../../map/drawer/FloodWaterTableRiskCard';
import { RatesServicesScorecard } from '../../property/RatesServicesScorecard';

describe('NdviVegetationCard provincial farm & live EO telemetry contract', () => {
  it('never renders hardcoded legacy defaults when live props are omitted', () => {
    const html = renderToStaticMarkup(React.createElement(NdviVegetationCard, {}));
    assert.ok(!html.includes('0.42'), 'Must not render hardcoded 0.42 NDVI score');
    assert.ok(!html.includes('2026-10-28'), 'Must not render hardcoded 2026-10-28 date');
    assert.ok(!html.includes('2.4%'), 'Must not render hardcoded 2.4% cloud cover');
    assert.ok(!html.includes('0.38'), 'Must not render hardcoded 0.38 baseline');
    assert.ok(html.includes('Unavailable'), 'Must render explicit unavailable state');
  });

  it('switches urban garden labels to agricultural vegetation vigor labels for provincial farms', () => {
    const html = renderToStaticMarkup(
      React.createElement(NdviVegetationCard, {
        ndviScore: 0.68,
        sceneDate: '2026-09-14',
        cloudCoverPct: 3.1,
        sceneId: 'S2A_34HBH_20260914_0_L2A',
        previousSceneDate: '2026-08-15',
        previousCloudCoverPct: 8.4,
        sceneCount: 2,
        retrievedAt: '2026-09-15T08:00:00Z',
        isProvincialFarm: true,
      }),
    );

    assert.ok(html.includes('High Crop / Orchard Vigor'));
    assert.ok(!html.includes('Lush Urban Garden'));
    assert.ok(html.includes('0.68'));
    assert.ok(html.includes('2026-09-14'));
    assert.ok(html.includes('2026-08-15'));
    assert.ok(html.includes('3.1%'));
  });
});

describe('WildfireRiskCard regional generalization & WUI unavailable contract', () => {
  it('generalizes beyond TMNP and renders explicit WUI Distance Unavailable when null', () => {
    const html = renderToStaticMarkup(
      React.createElement(WildfireRiskCard, {
        isProvincialFarm: true,
        assessment: {
          status: 'available',
          riskTier: 'MODERATE',
          riskScore: 48,
          activeFireCount: 2,
          nearestFireDistanceMeters: 11_400,
          historicalFireCount5yr: 3,
          wuiDistanceMeters: null,
          wuiBoundaryStatus: 'unavailable',
          summary: '2 thermal anomalies detected within 20 km in the Western Cape.',
          provenance: {
            source: 'NASA FIRMS VIIRS/MODIS',
            dataset: 'VIIRS_SNPP_NRT',
            tier: 'Tier 1',
            retrievedAt: '2026-09-15T08:00:00Z',
          },
        } as unknown as React.ComponentProps<typeof WildfireRiskCard>['assessment'],
      }),
    );

    assert.ok(html.includes('WUI Distance'));
    assert.ok(html.includes('Unavailable'));
    assert.ok(html.includes('11.4 km'));
    assert.ok(html.includes('Rural Wildfire'));
    assert.ok(!html.includes('Table Mountain National Park'));
  });
});

describe('FloodWaterTableRiskCard provincial catchment screening contract', () => {
  it('renders explicit provincial catchment screening instead of urban CoCT defaults', () => {
    const html = renderToStaticMarkup(
      React.createElement(FloodWaterTableRiskCard, {
        feature: {
          id: 'wcgp-W053C009000000000162000440',
          suburb: 'BEAUFORT WEST',
          municipality: 'Beaufort West',
          district: 'Central Karoo',
          isProvincialFarm: true,
          center: { lat: -32.3567, lng: 22.5829 },
          properties: {
            PRCL_KEY: 'W053C009000000000162000440',
            FARM_NAME: 'BEAUFORT WEST Farm',
            MUNICNAME: 'Beaufort West',
            DISTRICT: 'Central Karoo',
          },
        },
      }),
    );

    assert.ok(html.includes('Provincial'));
    assert.ok(html.includes('Unverified'));
    assert.ok(!html.includes('Standard Cape Town Urban'));
  });
});

describe('RatesServicesScorecard agricultural tariff fail-closed contract', () => {
  it('renders pending verification banner without crashing for agricultural/provincial farm parcels', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(RatesServicesScorecard, {
          parcel: {
            id: 'W053C009000000000162000440',
            erfNumber: '44/162',
            allotmentArea: 'BEAUFORT WEST',
            municipality: 'Beaufort West',
            district: 'Central Karoo',
            zoning: 'Agricultural',
            isProvincialFarm: true,
            center: { lat: -32.3567, lng: 22.5829 },
            lastValuation: 4_500_000,
          },
        }),
      ),
    );

    assert.ok(html.includes('agricultural-rates-pending'));
    assert.ok(html.toLowerCase().includes('pending'));
    assert.ok(html.includes('Beaufort West'));
  });
});

describe('EnvironmentTab live STAC NDVI wiring contract', () => {
  it('wires /api/raster/stac/ndvi through useParcelAsyncFetch and computeFeatureBboxLngLat', () => {
    const envTabPath = path.resolve(
      process.cwd(),
      'src/components/map/drawer/EnvironmentTab.tsx',
    );
    const source = fs.readFileSync(envTabPath, 'utf8');
    assert.ok(source.includes('/api/raster/stac/ndvi'));
    assert.ok(source.includes('useParcelAsyncFetch'));
    assert.ok(source.includes('computeFeatureBboxLngLat'));
    assert.ok(source.includes('isProvincialFarm'));
    assert.ok(source.includes('previousSceneDate'));
  });
});
