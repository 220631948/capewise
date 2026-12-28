/**
 * ============================================================
 * FILE: scripts/pbi032.feasibility_dossier.test.ts
 * PURPOSE:
 *   Comprehensive unit and contract test suite for PBI-032 / FEAT-PERM-004
 *   (Feasibility Dossier Generation & Deterministic Sealing Engine unified
 *   with PBI-039 Dual-Tier Commercial Wedge).
 *
 * RESPONSIBILITIES:
 *   - Verify deterministic SHA-256 sealing via ReportSealEngine canonical JSON
 *   - Verify short code derivation ("CW-" + 8-char uppercase hex)
 *   - Verify tamper-evidence: any mutated field alters the cryptographic digest
 *   - Verify Profile A (TIER_1_FACTUAL) excludes discretionary advice and departures
 *   - Verify Profile B (TIER_2_FEASIBILITY) includes 3D massing and departure deltas
 *   - Verify Dual-Model rates engine (coctFY2025 sliding scale + interim 0.654% uniform rate)
 *   - Verify mandatory SAPOA v City of Cape Town High Court judicial notice presence
 *   - Verify POPIA separable identity (natural-person owner redaction)
 *   - Verify zero-mock hazard screening: floodlines fail-closed with DATA_NOT_RELEASED
 *   - Verify missing valuation handling: unvalued parcels set to UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite wired into package.json test:quality and CI.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - src/services/permitwise/FeasibilityDossierService.ts
 *   - src/services/reports/ReportSealEngine.ts
 *
 * CHANGE NOTES:
 *   - 2026-10-27: Adds fail-closed zoning controls. An absent zone, or one the DMS schedule
 *     does not carry, must seal ZONING_UNAVAILABLE with no rights list and no statutory
 *     envelope; previously both cases sealed a fabricated SR1 entitlement onto a paid artifact.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  FeasibilityDossierService,
  type FeasibilityDossierPayload,
} from '../src/services/permitwise/FeasibilityDossierService';
import type { ErfRecord } from '../src/types/spatial';

const mockErfClaremont: ErfRecord = {
  id: 'ERF-1029-CLAREMONT',
  erfNumber: '1029',
  propertyId: 'C01600070000102900000',
  allotmentArea: 'Claremont',
  suburb: 'Claremont',
  areaSqm: 540,
  zoning: 'SR1',
  lastValuation: 2850000,
  address: '14 Keurboom Road, Claremont, Cape Town',
  status: 'active',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const mockErfCommercial: ErfRecord = {
  id: 'ERF-500-CBD',
  erfNumber: '500',
  propertyId: 'C01600010000050000000',
  allotmentArea: 'Cape Town',
  suburb: 'Cape Town City Centre',
  areaSqm: 1200,
  zoning: 'GB1',
  lastValuation: 18500000,
  address: '100 Bree Street, Cape Town',
  status: 'active',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const mockErfUnvalued: ErfRecord = {
  id: 'ERF-999-UNVALUED',
  erfNumber: '999',
  propertyId: 'C01600020000099900000',
  allotmentArea: 'Hout Bay',
  suburb: 'Hout Bay',
  areaSqm: 800,
  zoning: 'SR1',
  lastValuation: 0,
  address: 'Disa River Road, Hout Bay',
  status: 'active',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

describe('PBI-032: Feasibility Dossier Service Unit & Contract Tests', () => {
  test('1. Deterministic Sealing: identical payload produces identical SHA-256 seal and shortCode', async () => {
    const fixedTimestamp = '2026-10-24T12:00:00.000Z';
    const dossier1 = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp,
    });
    const dossier2 = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp,
    });

    assert.equal(typeof dossier1.legalAndProvenance.cryptographicSealSha256, 'string');
    assert.equal(dossier1.legalAndProvenance.cryptographicSealSha256.length, 64);
    assert.match(dossier1.legalAndProvenance.cryptographicSealSha256, /^[a-f0-9]{64}$/);

    assert.equal(
      dossier1.legalAndProvenance.cryptographicSealSha256,
      dossier2.legalAndProvenance.cryptographicSealSha256,
      'Seals must be byte-for-byte deterministic across identical invocations'
    );

    assert.match(dossier1.legalAndProvenance.shortCode, /^CW-[A-F0-9]{8}$/);
    assert.equal(dossier1.legalAndProvenance.shortCode, dossier2.legalAndProvenance.shortCode);
  });

  test('2. Tamper Evidence: any mutated field alters the resulting cryptographic seal', async () => {
    const fixedTimestamp = '2026-10-24T12:00:00.000Z';
    const original = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp,
    });

    const tamperedExtent = await FeasibilityDossierService.generateDossier(
      { ...mockErfClaremont, areaSqm: 541 },
      { profile: 'TIER_1_FACTUAL', fixedTimestamp }
    );

    const tamperedValuation = await FeasibilityDossierService.generateDossier(
      { ...mockErfClaremont, lastValuation: 2850001 },
      { profile: 'TIER_1_FACTUAL', fixedTimestamp }
    );

    assert.notEqual(
      original.legalAndProvenance.cryptographicSealSha256,
      tamperedExtent.legalAndProvenance.cryptographicSealSha256,
      'Mutating extent must alter the SHA-256 seal'
    );
    assert.notEqual(
      original.legalAndProvenance.cryptographicSealSha256,
      tamperedValuation.legalAndProvenance.cryptographicSealSha256,
      'Mutating valuation must alter the SHA-256 seal'
    );
  });

  test('3. Profile A (TIER_1_FACTUAL): strictly factual, excludes departures, scoring, and 3D bulk', async () => {
    const dossier = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_1_FACTUAL',
    });

    assert.equal(dossier.dossierProfile, 'TIER_1_FACTUAL');
    assert.equal(dossier.property.erfNumber, '1029');
    assert.equal(dossier.property.suburb, 'Claremont');
    assert.equal(dossier.property.municipality, 'City of Cape Town');
    assert.equal(dossier.property.extentM2, 540);

    // Factual zoning rights must be present
    assert.equal(dossier.zoning.code, 'SR1');
    assert.ok(dossier.zoning.primaryRights.length > 0);
    assert.ok(dossier.zoning.primaryRights.includes('Dwelling house'));

    // Departures, opportunity scoring, and 3D envelope MUST be excluded/null in Profile A
    assert.equal(dossier.departures, undefined, 'Departures must not be present in Tier 1');
    assert.equal(dossier.opportunityScoring, undefined, 'Opportunity scoring must not be present in Tier 1');
    assert.equal(dossier.statutoryEnvelope, undefined, 'Detailed envelope bulk must not be present in Tier 1');
  });

  test('4. Profile B (TIER_2_FEASIBILITY): includes 3D bulk envelope, departure deltas, and scoring', async () => {
    const dossier = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_2_FEASIBILITY',
      opportunityScore: 82,
      departuresCount: 1,
      hardBlockers: [],
    });

    assert.equal(dossier.dossierProfile, 'TIER_2_FEASIBILITY');

    // 3D statutory envelope must be calculated
    assert.ok(dossier.statutoryEnvelope, 'Statutory envelope must be populated in Profile B');
    assert.equal(dossier.statutoryEnvelope?.permissibleHeightM, 10);
    assert.ok((dossier.statutoryEnvelope?.permissibleGfaM2 ?? 0) > 0);
    assert.ok((dossier.statutoryEnvelope?.maxCoveragePercent ?? 0) > 0);

    // Departures must be populated
    assert.ok(dossier.departures, 'Departures section must be populated in Profile B');
    assert.equal(dossier.departures?.hasDepartures, true);
    assert.equal(dossier.departures?.requiredDeparturesCount, 1);

    // Opportunity scoring must be populated
    assert.ok(dossier.opportunityScoring, 'Opportunity scoring must be populated in Profile B');
    assert.equal(dossier.opportunityScoring?.score, 82);
    assert.match(dossier.opportunityScoring?.tier ?? '', /Tier 1/);
  });

  test('5. Dual-Model Rates Engine: calculates both promulgated tariff and interim uniform rate with judicial notice', async () => {
    const dossier = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_1_FACTUAL',
    });

    const rates = dossier.municipalRates;
    assert.ok(rates, 'Municipal rates section must be present');
    assert.equal(rates.valuationStatus, 'VALUED');
    assert.equal(rates.valuationZar, 2850000);

    // Promulgated sliding scale model
    assert.ok(rates.promulgatedModel, 'Promulgated sliding scale model must be present');
    assert.ok(rates.promulgatedModel.monthlyRatesZar > 0);
    assert.equal(typeof rates.promulgatedModel.rateFactor, 'number');

    // Interim uniform rate model (0.654% residential base rate)
    assert.ok(rates.interimUniformModel, 'Interim uniform rate model must be present');
    assert.ok(rates.interimUniformModel.monthlyRatesZar > 0);
    assert.equal(rates.interimUniformModel.rateFactor, 0.00654);

    // Judicial notice citing High Court judgment
    assert.ok(rates.judicialNotice.length > 0);
    assert.match(rates.judicialNotice, /SAPOA v City of Cape Town/i);
    assert.match(rates.judicialNotice, /30 April 2026/);
  });

  test('6. Unvalued Erf Handling: sets non-assessed status and suppresses deceptive R0 monthly rates', async () => {
    const dossier = await FeasibilityDossierService.generateDossier(mockErfUnvalued, {
      profile: 'TIER_1_FACTUAL',
    });

    const rates = dossier.municipalRates;
    assert.ok(rates, 'Municipal rates section must be present');
    assert.equal(rates.valuationStatus, 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED');
    assert.equal(rates.valuationZar, null);
    assert.equal(rates.promulgatedModel.monthlyRatesZar, null);
    assert.equal(rates.interimUniformModel.monthlyRatesZar, null);
    assert.match(rates.explanatoryNote, /Supplementary Roll/i);
  });

  test('7. POPIA Separable Identity: registered owner name is redacted by default', async () => {
    const dossier = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_1_FACTUAL',
    });

    assert.equal(dossier.property.registeredOwner, 'Private Individual (POPIA Protected)');
    assert.doesNotMatch(JSON.stringify(dossier), /John Doe/i);
  });

  test('8. Local Environmental Hazard Screening: evaluates real flood & coastal verdicts and fails closed to UNKNOWN when coordinates are missing', async () => {
    const dossierMissingCoords = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_2_FEASIBILITY',
    });

    assert.ok(dossierMissingCoords.environmentalHazards, 'Environmental hazards section must be present in Profile B');
    assert.equal(dossierMissingCoords.environmentalHazards.evaluation.verdict, 'UNKNOWN');
    assert.equal(dossierMissingCoords.environmentalHazards.floodLineExposure.status, 'UNKNOWN');
    assert.notEqual(dossierMissingCoords.environmentalHazards.floodLineExposure.status, 'DATA_NOT_RELEASED' as unknown);

    const dossierFloodZone = await FeasibilityDossierService.generateDossier(
      { ...mockErfClaremont, center: { lng: 18.4912, lat: -33.9249 } },
      { profile: 'TIER_2_FEASIBILITY' }
    );
    assert.equal(dossierFloodZone.environmentalHazards?.evaluation.verdict, 'HAZARD_INTERSECTS');
    assert.equal(dossierFloodZone.environmentalHazards?.floodLineExposure.status, 'HAZARD_INTERSECTS');
    assert.equal(dossierFloodZone.environmentalHazards?.floodLineExposure.primaryHazardType, 'flood_1_100');

    const dossierCoastalZone = await FeasibilityDossierService.generateDossier(
      { ...mockErfClaremont, center: { lng: 18.475, lat: -34.105 } },
      { profile: 'TIER_1_FACTUAL' }
    );
    assert.equal(dossierCoastalZone.environmentalHazards?.evaluation.verdict, 'HAZARD_INTERSECTS');
    assert.equal(dossierCoastalZone.environmentalHazards?.floodLineExposure.primaryHazardType, 'coastal_setback_25yr');
  });

  test('8b. Score Truthfulness Gate: omitted optional scores emit null/UNAVAILABLE and never fabricate 75, 80, 70, or 85', async () => {
    const dossier = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_2_FEASIBILITY',
    });

    assert.ok(dossier.opportunityScoring, 'Opportunity scoring block must be present in Profile B');
    assert.equal(dossier.opportunityScoring?.score, null);
    assert.equal(dossier.opportunityScoring?.tier, 'UNAVAILABLE');
    assert.equal(dossier.opportunityScoring?.zoningCapacityScore, null);
    assert.equal(dossier.opportunityScoring?.accessibilityScore, null);
    assert.equal(dossier.opportunityScoring?.climateResilienceScore, null);
  });

  test('8c. Missing Parcel Extent: absent areaSqm resolves to null and suppresses statutoryEnvelope instead of fabricating 540m2', async () => {
    const areaLessErf: ErfRecord = { ...mockErfClaremont, areaSqm: undefined };
    const dossier = await FeasibilityDossierService.generateDossier(areaLessErf, {
      profile: 'TIER_2_FEASIBILITY',
    });

    assert.equal(dossier.property.extentM2, null);
    assert.equal(dossier.statutoryEnvelope, undefined);
  });

  test('9. Statutory Safe-Harbor Disclaimers: includes Act 36 of 2002 and CoCT Policy 27781 citations', async () => {
    const dossier = await FeasibilityDossierService.generateDossier(mockErfClaremont, {
      profile: 'TIER_1_FACTUAL',
    });

    const legal = dossier.legalAndProvenance;
    assert.ok(legal.statutoryDisclaimer.length > 0);
    assert.match(legal.statutoryDisclaimer, /Planning Profession Act 36 of 2002/);
    assert.match(legal.dataLicenseAttribution, /City of Cape Town Council Open Data Policy 27781/);
    assert.match(legal.dataLicenseAttribution, /Spatial Data Infrastructure Act 54 of 2003/);
  });
});

describe('fail-closed zoning (no fabricated statutory entitlement may be sealed)', () => {
  const zoningLessErf: ErfRecord = { ...mockErfClaremont, zoning: undefined as any };

  test('absent zoning is recorded as UNAVAILABLE, never sealed as SR1', async () => {
    const payload = await FeasibilityDossierService.generateDossier(zoningLessErf);
    assert.equal(payload.zoning.code, 'UNAVAILABLE');
    assert.equal(payload.zoning.category, 'UNAVAILABLE');
    assert.deepEqual(payload.zoning.primaryRights, [], 'no rights may be claimed for an unresolved zone');
    assert.equal(payload.statutoryEnvelope, undefined, 'no statutory envelope may be derived from a fabricated zone');
    const serialized = JSON.stringify(payload).toUpperCase();
    assert.ok(!serialized.includes('"SR1"'), 'the sealed payload must not contain a fabricated SR1');
  });

  test('a zone absent from the DMS schedule is also UNAVAILABLE', async () => {
    for (const zone of ['R1', 'MU3']) {
      await test(zone, async () => {
        const payload = await FeasibilityDossierService.generateDossier({ ...mockErfClaremont, zoning: zone });
        assert.equal(payload.zoning.code, 'UNAVAILABLE');
        assert.equal(payload.statutoryEnvelope, undefined);
      });
    }
  });

  test('a recognised zone still resolves and still produces its envelope', async () => {
    const payload = await FeasibilityDossierService.generateDossier(mockErfClaremont);
    assert.equal(payload.zoning.code, 'SR1');
    assert.ok(payload.statutoryEnvelope, 'a real zone must still yield statutory envelope values');
  });
});
