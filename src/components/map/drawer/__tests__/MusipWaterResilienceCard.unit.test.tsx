/**
 * ============================================================
 * FILE: src/components/map/drawer/__tests__/MusipWaterResilienceCard.unit.test.tsx
 * PURPOSE:
 *   Unit tests for MusipWaterResilienceCard verifying live MUSIP SuDS
 *   trigger rendering, advisory detention volume and formula display,
 *   Cape Flats Aquifer borehole checklist and caution notice,
 *   fail-closed Unavailable badges, and permanent PrEng disclaimer.
 *
 * ARCHITECTURE ROLE:
 *   Component unit test suite auto-discovered by `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MusipWaterResilienceCard } from '../MusipWaterResilienceCard';
import {
  MUSIP_IMPERVIOUS_THRESHOLD_M2,
  MUSIP_STATUTORY_DISCLAIMER,
  buildBoreholeRegistrationChecklist,
  evaluateMusipSuDS,
} from '@/services/planning/ClimateResilienceService';
import type { ParcelClimateResilienceProfile } from '@/types/planning';

function buildSampleProfile(available: boolean): ParcelClimateResilienceProfile {
  const musip = evaluateMusipSuDS({
    parcelAreaM2: 6000,
    proposedImperviousRatio: 0.75,
    existingImperviousRatio: 0.2,
  });
  const boreholeChecklist = buildBoreholeRegistrationChecklist('Philippi', 8, false, [18.562, -34.018]);

  return {
    id: 'clim-test',
    parcelId: 'erf-9001',
    erfNumber: '9001',
    suburb: 'Philippi',
    coordinates: [18.562, -34.018],
    compositeClimateRiskScore: available ? 54 : 30,
    resilienceRating: available ? 'Moderate Risk' : 'Resilient',
    hazards: [],
    emergencyEvacuationRouteAccess: 'Optimal',
    evaluatedAt: '2026-12-30T12:00:00Z',
    sourceDatasetVersions: { flood_risk: 'CoCT-Catchment-2024.1' },
    stormwaterWaterResilience: {
      pluvialFlood: available
        ? {
            status: 'available',
            score: 74,
            exposureRating: 'Severe',
            intersectsFloodLine: true,
            floodZoneCount: 1,
            nearWetland: true,
            wetlandCount: 2,
            imperviousRatio: 0.75,
            unavailableReason: null,
            sources: ['CoCT Flood Lines & Risk Areas', 'CoCT Wetlands'],
          }
        : {
            status: 'unavailable',
            score: null,
            exposureRating: 'Unavailable',
            intersectsFloodLine: null,
            floodZoneCount: null,
            nearWetland: null,
            wetlandCount: null,
            imperviousRatio: 0.75,
            unavailableReason: 'CoCT ArcGIS flood-line endpoint timed out.',
            sources: [],
          },
      droughtWaterStress: available
        ? {
            status: 'available',
            score: 68,
            exposureRating: 'Severe',
            suburbWaterBillingStatus: 'available',
            billingTrendDeltaPct: 14.5,
            latestBillingPeriod: '2026-03',
            sentinelNdwi: -0.34,
            sentinelClearSkyPixels: 22,
            sentinelSceneDate: '2026-12-21T08:30:00Z',
            aquiferCatchmentName: boreholeChecklist.aquiferCatchmentName,
            inCapeFlatsAquiferZone: boreholeChecklist.inCapeFlatsAquiferZone,
            waterTableDepthEstimate: boreholeChecklist.waterTableDepthEstimate,
            unavailableReason: null,
            sources: ['CoCT Suburb Water Billing', 'Sentinel-2 NDWI'],
          }
        : {
            status: 'unavailable',
            score: null,
            exposureRating: 'Unavailable',
            suburbWaterBillingStatus: 'unavailable',
            billingTrendDeltaPct: null,
            latestBillingPeriod: null,
            sentinelNdwi: null,
            sentinelClearSkyPixels: 0,
            sentinelSceneDate: null,
            aquiferCatchmentName: boreholeChecklist.aquiferCatchmentName,
            inCapeFlatsAquiferZone: boreholeChecklist.inCapeFlatsAquiferZone,
            waterTableDepthEstimate: boreholeChecklist.waterTableDepthEstimate,
            unavailableReason: 'Sentinel-2 pixels are cloud-masked (0 clear-sky pixels).',
            sources: [],
          },
      musip,
      boreholeChecklist,
      statutoryDisclaimer: MUSIP_STATUTORY_DISCLAIMER,
    },
  };
}

describe('MusipWaterResilienceCard', () => {
  it('renders MUSIP trigger badge, detention volume, interactive slider, borehole checklist, and PrEng disclaimer', () => {
    const profile = buildSampleProfile(true);
    const html = renderToStaticMarkup(
      React.createElement(MusipWaterResilienceCard, {
        feature: { id: 'erf-9001', suburb: 'Philippi', areaSqm: 6000 },
        profile,
      }),
    );

    assert.match(html, /MUSIP Triggered/);
    assert.match(html, /74/);
    assert.match(html, /68/);
    assert.match(html, /NDWI -0\.34/);
    assert.match(html, /156\.8 m³/);
    assert.match(html, /type="range"/);
    assert.match(html, /Aquifer &amp; Shallow Water-Table Caution/);
    assert.match(html, /CoCT Municipal Borehole Registration/);
    assert.match(html, /Visible Street-Facing Signage/);
    assert.match(html, /Flow Metering &amp; Usage Logging/);
    assert.match(html, /Non-Potable Dual-Plumbing Separation/);
    assert.match(html, /PrEng/);
    assert.ok(html.includes(String(MUSIP_IMPERVIOUS_THRESHOLD_M2.toLocaleString('en-ZA'))));
  });

  it('renders explicit Unavailable badges and reasons when upstream GIS or Sentinel-2 feeds fail', () => {
    const profile = buildSampleProfile(false);
    const html = renderToStaticMarkup(
      React.createElement(MusipWaterResilienceCard, {
        feature: { id: 'erf-9001', suburb: 'Philippi', areaSqm: 6000 },
        profile,
      }),
    );

    assert.match(html, /Unavailable/);
    assert.match(html, /CoCT ArcGIS flood-line endpoint timed out/);
    assert.match(html, /Sentinel-2 pixels are cloud-masked/);
    assert.doesNotMatch(html, />30<\/span>/);
    assert.doesNotMatch(html, />50<\/span>/);
    assert.match(html, /PrEng/);
  });
});
