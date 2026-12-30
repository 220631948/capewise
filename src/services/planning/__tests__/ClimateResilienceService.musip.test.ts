/**
 * ============================================================
 * FILE: src/services/planning/__tests__/ClimateResilienceService.musip.test.ts
 * PURPOSE:
 *   Unit tests for ClimateResilienceService live pluvial flood and
 *   drought/water-stress scoring, CoCT Policy 21142 (MUSIP) SuDS
 *   trigger and detention volume pre-sizing, CoCT borehole
 *   registration checklist, coordinate invariants, and fail-closed
 *   behavior when upstream ArcGIS or Sentinel-2 feeds fail.
 *
 * RESPONSIBILITIES:
 *   - Verify distinct site-specific pluvial_flood and drought_water_stress scores
 *   - Verify MUSIP > 4,000 m² impervious trigger and positive detention m³
 *   - Verify Cape Flats Aquifer / shallow water-table borehole checklist & caution
 *   - Verify fail-closed unavailability (no synthetic 30/50 fallback)
 *   - Verify EPSG:4326 / Null-Island [0, 0] rejection
 *   - Verify client/shared modules never import server-only sentinelCogSampler
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite auto-discovered by `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ClimateResilienceService,
  MUSIP_IMPERVIOUS_THRESHOLD_M2,
  buildBoreholeRegistrationChecklist,
  evaluateMusipSuDS,
} from '../ClimateResilienceService';
import type { ErfRecord } from '@/types/spatial';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeParcel(overrides: Partial<ErfRecord> & Record<string, unknown> = {}): ErfRecord {
  return {
    id: 'erf-test-1',
    erfNumber: '12345',
    suburb: 'Philippi',
    areaSqm: 6000,
    zoning: 'GI1',
    center: { lng: 18.562, lat: -34.018 },
    ...overrides,
  } as ErfRecord;
}

describe('ClimateResilienceService — MUSIP SuDS & Water Resilience', () => {
  it('produces distinct site-specific pluvial_flood and drought_water_stress scores from live feeds', async () => {
    const highRiskFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('Flood_Lines_and_Risk_Areas')) {
        return makeJsonResponse({ count: 2 });
      }
      if (url.includes('Wetlands')) {
        return makeJsonResponse({ count: 1 });
      }
      if (url.includes('Suburb_Level_Water_Billing')) {
        return makeJsonResponse({
          features: [
            { attributes: { BILLING_PERIOD: '2025-01', CONSUMPTION_KL: 10000 } },
            { attributes: { BILLING_PERIOD: '2026-01', CONSUMPTION_KL: 12500 } },
          ],
        });
      }
      if (url.includes('/api/context/earth-observation')) {
        return makeJsonResponse({
          state: 'LIVE',
          data: {
            ndwi: -0.42,
            clearSkyPixels: 18,
            acquisitionDate: '2026-12-20T08:30:00Z',
            indexComputed: true,
          },
        });
      }
      return makeJsonResponse({}, 404);
    };

    const lowRiskFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('Flood_Lines_and_Risk_Areas')) {
        return makeJsonResponse({ count: 0 });
      }
      if (url.includes('Wetlands')) {
        return makeJsonResponse({ count: 0 });
      }
      if (url.includes('Suburb_Level_Water_Billing')) {
        return makeJsonResponse({
          features: [
            { attributes: { BILLING_PERIOD: '2025-01', CONSUMPTION_KL: 12000 } },
            { attributes: { BILLING_PERIOD: '2026-01', CONSUMPTION_KL: 9600 } },
          ],
        });
      }
      if (url.includes('/api/context/earth-observation')) {
        return makeJsonResponse({
          state: 'LIVE',
          data: {
            ndwi: 0.14,
            clearSkyPixels: 24,
            acquisitionDate: '2026-12-20T08:30:00Z',
            indexComputed: true,
          },
        });
      }
      return makeJsonResponse({}, 404);
    };

    const highProfile = await ClimateResilienceService.assessParcelResilience(
      makeParcel({ suburb: 'Philippi', areaSqm: 6000 }),
      { proposedImperviousRatio: 0.8, fetchImpl: highRiskFetch },
    );

    const lowProfile = await ClimateResilienceService.assessParcelResilience(
      makeParcel({ suburb: 'Newlands', areaSqm: 1200, center: { lng: 18.46, lat: -33.97 } }),
      { proposedImperviousRatio: 0.3, fetchImpl: lowRiskFetch },
    );

    const highPluvial = highProfile.stormwaterWaterResilience!.pluvialFlood;
    const lowPluvial = lowProfile.stormwaterWaterResilience!.pluvialFlood;
    const highDrought = highProfile.stormwaterWaterResilience!.droughtWaterStress;
    const lowDrought = lowProfile.stormwaterWaterResilience!.droughtWaterStress;

    assert.equal(highPluvial.status, 'available');
    assert.equal(lowPluvial.status, 'available');
    assert.equal(highDrought.status, 'available');
    assert.equal(lowDrought.status, 'available');

    assert.ok(highPluvial.score !== null && lowPluvial.score !== null);
    assert.ok(highPluvial.score > lowPluvial.score, 'floodline + wetland + high imperviousness must score higher');
    assert.notEqual(highPluvial.score, 30);
    assert.notEqual(lowPluvial.score, 30);

    assert.ok(highDrought.score !== null && lowDrought.score !== null);
    assert.ok(highDrought.score > lowDrought.score, 'dry NDWI + rising billing + aquifer must score higher');
    assert.notEqual(highDrought.score, 50);
    assert.notEqual(lowDrought.score, 50);
    assert.equal(highDrought.sentinelNdwi, -0.42);
    assert.equal(lowDrought.sentinelNdwi, 0.14);
  });

  it('triggers MUSIP Policy 21142 for > 4,000 m² proposed impervious cover with positive detention volume', () => {
    const result = evaluateMusipSuDS({
      parcelAreaM2: 6000,
      proposedImperviousRatio: 0.75,
      existingImperviousRatio: 0.2,
    });

    assert.equal(result.status, 'available');
    assert.equal(result.imperviousThresholdM2, MUSIP_IMPERVIOUS_THRESHOLD_M2);
    assert.equal(result.proposedImperviousAreaM2, 4500);
    assert.equal(result.musipTriggered, true);
    assert.ok(result.detentionVolumeM3 !== null && result.detentionVolumeM3 > 0);
    assert.ok(result.formulaInputs !== null);
    assert.equal(result.formulaInputs.parcelAreaM2, 6000);
    assert.equal(result.formulaInputs.proposedImperviousRatio, 0.75);
    assert.ok(result.formulaSummary.includes('m³'));
    assert.match(result.statutoryDisclaimer, /PrEng/i);
  });

  it('fails closed on MUSIP pre-sizing when parcel area is missing', () => {
    const result = evaluateMusipSuDS({
      parcelAreaM2: 0,
      proposedImperviousRatio: 0.75,
    });
    assert.equal(result.status, 'unavailable');
    assert.equal(result.musipTriggered, false);
    assert.equal(result.detentionVolumeM3, null);
  });

  it('flags Cape Flats Aquifer and shallow water-table caution with full 4-point CoCT borehole checklist', () => {
    const checklist = buildBoreholeRegistrationChecklist('Philippi', 8, false, [18.562, -34.018]);

    assert.equal(checklist.inCapeFlatsAquiferZone, true);
    assert.equal(checklist.inShallowWaterTableZone, true);
    assert.ok(checklist.waterTableCaution && checklist.waterTableCaution.length > 0);
    assert.equal(checklist.items.length, 4);
    const ids = checklist.items.map((item) => item.id);
    assert.deepEqual(ids, [
      'municipal_registration',
      'property_signage',
      'abstraction_metering',
      'dual_plumbing_separation',
    ]);
  });

  it('fails closed without synthetic 30/50 fallback when ArcGIS errors and Sentinel-2 is cloud-masked', async () => {
    const failingFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('/api/context/earth-observation')) {
        return makeJsonResponse({
          state: 'LIVE',
          data: {
            ndwi: null,
            clearSkyPixels: 0,
            acquisitionDate: '2026-12-20T08:30:00Z',
            indexComputed: false,
          },
        });
      }
      return makeJsonResponse({ error: { message: 'Service Unavailable' } }, 503);
    };

    const profile = await ClimateResilienceService.assessParcelResilience(makeParcel(), {
      fetchImpl: failingFetch,
    });

    const swr = profile.stormwaterWaterResilience!;
    assert.equal(swr.pluvialFlood.status, 'unavailable');
    assert.equal(swr.pluvialFlood.score, null);
    assert.equal(swr.pluvialFlood.exposureRating, 'Unavailable');
    assert.ok(swr.pluvialFlood.unavailableReason);

    assert.equal(swr.droughtWaterStress.status, 'unavailable');
    assert.equal(swr.droughtWaterStress.score, null);
    assert.equal(swr.droughtWaterStress.exposureRating, 'Unavailable');
    assert.equal(swr.droughtWaterStress.sentinelClearSkyPixels, 0);
    assert.match(swr.droughtWaterStress.unavailableReason ?? '', /cloud-masked/i);

    const pluvialHazard = profile.hazards.find((h) => h.hazard === 'pluvial_flood')!;
    const droughtHazard = profile.hazards.find((h) => h.hazard === 'drought_water_stress')!;
    assert.equal(pluvialHazard.dataStatus, 'unavailable');
    assert.notEqual(pluvialHazard.vulnerabilityScore, 30);
    assert.equal(droughtHazard.dataStatus, 'unavailable');
    assert.notEqual(droughtHazard.vulnerabilityScore, 50);
  });

  it('rejects Null-Island [0, 0] and out-of-range EPSG:4326 coordinates', async () => {
    await assert.rejects(
      () =>
        ClimateResilienceService.assessParcelResilience(
          makeParcel({ center: { lng: 0, lat: 0 } }),
        ),
      /Null Island/i,
    );

    await assert.rejects(
      () =>
        ClimateResilienceService.assessParcelResilience(
          makeParcel({ center: { lng: 200, lat: -33.9 } }),
        ),
      /EPSG:4326/i,
    );
  });

  it('never imports server-only sentinelCogSampler in client/shared resilience modules', () => {
    const serviceSource = fs.readFileSync(
      fileURLToPath(new URL('../ClimateResilienceService.ts', import.meta.url)),
      'utf8',
    );
    const cardSource = fs.readFileSync(
      fileURLToPath(new URL('../../../components/map/drawer/MusipWaterResilienceCard.tsx', import.meta.url)),
      'utf8',
    );

    assert.doesNotMatch(serviceSource, /from\s+['"][^'"]*sentinelCogSampler/);
    assert.doesNotMatch(cardSource, /from\s+['"][^'"]*sentinelCogSampler/);
  });

  it('normalizes trailing slashes in earthObservationBaseUrl in linear time without ReDoS', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('/api/context/earth-observation')) {
        return makeJsonResponse({
          state: 'LIVE',
          data: {
            ndwi: -0.15,
            clearSkyPixels: 12,
            acquisitionDate: '2026-12-20T08:30:00Z',
            indexComputed: true,
          },
        });
      }
      return makeJsonResponse({ count: 0 });
    };

    await ClimateResilienceService.assessParcelResilience(makeParcel(), {
      earthObservationBaseUrl: 'http://127.0.0.1:3000///',
      fetchImpl: mockFetch,
    });

    const eoUrl = requestedUrls.find((u) => u.includes('/api/context/earth-observation'));
    assert.ok(eoUrl);
    assert.ok(
      eoUrl.startsWith('http://127.0.0.1:3000/api/context/earth-observation?'),
      `Expected trailing slashes stripped, got: ${eoUrl}`,
    );

    const pathologicalBase = `http://127.0.0.1:3000/${'/'.repeat(50000)}x`;
    const startedAt = performance.now();
    await ClimateResilienceService.assessParcelResilience(makeParcel(), {
      earthObservationBaseUrl: pathologicalBase,
      fetchImpl: mockFetch,
    });
    const elapsedMs = performance.now() - startedAt;
    assert.ok(
      elapsedMs < 500,
      `Expected linear-time earthObservationBaseUrl normalization, took ${elapsedMs.toFixed(1)}ms`,
    );
  });
});
