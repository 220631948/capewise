/**
 * ============================================================
 * FILE: src/services/geospatialProviders/__tests__/UsgsSeismicProvider.geotech.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying that UsgsSeismicProvider enriches seismic risk
 *   summaries with attested bedrock/soil amplification context from
 *   GeotechnicalScreeningService instead of returning only the static
 *   1969 Ceres M6.3 note.
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:discover` and `npm run gates`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { UsgsSeismicProvider } from '../UsgsSeismicProvider';

describe('UsgsSeismicProvider geotechnical soil/bedrock amplification', () => {
  it('attaches attested bedrock/soil amplification context for Cape Town parcels and UNKNOWN_COVERAGE outside coverage', async () => {
    const provider = new UsgsSeismicProvider();
    // Stub live USGS fetch so the unit test stays 100% offline and deterministic
    provider.fetchRegionalEvents = async () => [];

    const capeFlats = await provider.getPropertySeismicRisk(18.56, -34.015, { forceFresh: true });
    assert.strictEqual(capeFlats.data?.siteAmplificationContext.status, 'MAPPED');
    assert.strictEqual(
      capeFlats.data?.siteAmplificationContext.amplificationFactor,
      'HIGH_UNCONSOLIDATED_SAND'
    );
    assert.strictEqual(capeFlats.data?.siteAmplificationContext.liquefactionSusceptibility, 'HIGH');
    assert.ok(capeFlats.data?.geotechnicalNote.includes('1969 Ceres M6.3'));
    assert.ok(capeFlats.data?.geotechnicalNote.includes('Quaternary Cape Flats Sand'));

    const sandstone = await provider.getPropertySeismicRisk(18.404, -33.962, { forceFresh: true });
    assert.strictEqual(sandstone.data?.siteAmplificationContext.status, 'MAPPED');
    assert.strictEqual(sandstone.data?.siteAmplificationContext.amplificationFactor, 'LOW_ROCK');
    assert.ok(sandstone.data?.geotechnicalNote.includes('Table Mountain Group Sandstone'));

    const rural = await provider.getPropertySeismicRisk(19.44, -33.65, { forceFresh: true });
    assert.strictEqual(rural.data?.siteAmplificationContext.status, 'UNKNOWN_COVERAGE');
    assert.strictEqual(rural.data?.siteAmplificationContext.amplificationFactor, 'UNVERIFIED');
    assert.ok(rural.data?.geotechnicalNote.includes('PrEng/PrSciNat'));
  });
});
