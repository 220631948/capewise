/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/GeotechnicalScreeningService.unit.test.ts
 * PURPOSE:
 *   Unit tests for GeotechnicalScreeningService, StatutoryHardBlockerService
 *   geotechnical conditional gates, PermitWiseScreeningOrchestrator fail-closed
 *   geotechnical attestation, and FeasibilityDossierService SHA-256 sealing of
 *   the optional geotechnical appendix.
 *
 * RESPONSIBILITIES:
 *   - Verify regional Cape Town geological unit classification (Malmesbury
 *     Group shale, Table Mountain Group sandstone, Cape Granite Suite,
 *     Quaternary Cape Flats sand)
 *   - Verify NHBRC / SANS 10400-H site-class computation
 *   - Verify excavation-vs-water-table dewatering alerts and shoring advisories
 *   - Verify fail-closed UNKNOWN_COVERAGE fallback for Null-Island, invalid,
 *     missing, and out-of-coverage coordinates
 *   - Verify prohibited clearance phrases never appear in outputs
 *   - Verify StatutoryHardBlockerService emits conditional gates backed by
 *     statutoryCitationRegistry.ts for slopes >25%, retaining >1.5 m,
 *     high-risk site classes, and dewatering triggers
 *   - Verify PermitWiseScreeningOrchestrator records UNKNOWN_COVERAGE on
 *     unmapped parcels or timeouts and never upgrades DEMO_FIXTURE_SPATIAL
 *   - Verify FeasibilityDossierService seals optional geotechnicalAppendix
 *     into the canonical SHA-256 digest when enabled
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:discover` and `npm run gates`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GeotechnicalScreeningService } from '../GeotechnicalScreeningService';
import { StatutoryHardBlockerService } from '../StatutoryHardBlockerService';
import {
  PermitWiseScreeningOrchestrator,
  type ParcelEvidenceAdapter,
} from '../PermitWiseScreeningOrchestrator';
import { FeasibilityDossierService } from '../FeasibilityDossierService';
import { getStatutoryCitation } from '../statutoryCitationRegistry';
import type { ErfRecord } from '@/types/spatial';

const FORBIDDEN_PHRASES = [
  'geotech-clear',
  'no shoring needed',
  'safe to excavate',
];

function assertNoForbiddenPhrases(payload: unknown): void {
  const serialized = JSON.stringify(payload).toLowerCase();
  for (const phrase of FORBIDDEN_PHRASES) {
    assert.ok(
      !serialized.includes(phrase),
      `Output must never contain prohibited clearance phrase "${phrase}"`
    );
  }
}

describe('GeotechnicalScreeningService', () => {
  it('classifies Sea Point (Malmesbury Group shale) with 2-level basement as soldier piles and dewatering', () => {
    const res = GeotechnicalScreeningService.screenParcel({
      coordinates: [18.389, -33.917],
      suburb: 'Sea Point',
      elevationM: 18,
      slopePercentage: 10,
      excavationDepthM: 6.4,
      basementLevels: 2,
      retainingHeightM: 2.0,
    });

    assert.strictEqual(res.status, 'MAPPED');
    assert.strictEqual(res.geologicalUnit?.code, 'MALMESBURY_SHALE');
    assert.ok(['H1', 'H2'].includes(res.siteClass));
    assert.strictEqual(res.dewateringAlert.triggered, true);
    assert.ok(['REQUIRED', 'CRITICAL'].includes(res.dewateringAlert.severity));
    assert.ok(['SOLDIER_PILES', 'SECANT_PILES'].includes(res.shoringAdvisory.method));
    assert.ok(
      res.statutoryTriggers.some((t) => t.code === 'DMS_ITEM_126_RETAINING'),
      '2.0 m retaining height must trigger DMS Item 126'
    );
    assertNoForbiddenPhrases(res);
  });

  it('classifies Table Mountain sandstone outcrop as Class R and battered cut for shallow dry excavation', () => {
    const res = GeotechnicalScreeningService.screenParcel({
      coordinates: [18.404, -33.962],
      suburb: 'Tamboerskloof',
      elevationM: 320,
      slopePercentage: 10,
      excavationDepthM: 2.0,
      basementLevels: 0,
      retainingHeightM: 0.8,
    });

    assert.strictEqual(res.status, 'MAPPED');
    assert.strictEqual(res.geologicalUnit?.code, 'TABLE_MOUNTAIN_SANDSTONE');
    assert.strictEqual(res.siteClass, 'R');
    assert.strictEqual(res.dewateringAlert.triggered, false);
    assert.strictEqual(res.shoringAdvisory.method, 'BATTERED_CUT');
    assertNoForbiddenPhrases(res);
  });

  it('classifies Cape Granite Suite on steep Camps Bay slope (>25%) as Class P with soil nailing', () => {
    const res = GeotechnicalScreeningService.screenParcel({
      coordinates: [18.378, -33.951],
      suburb: 'Camps Bay',
      elevationM: 70,
      slopePercentage: 28,
      excavationDepthM: 2.5,
      basementLevels: 0,
      retainingHeightM: 2.2,
    });

    assert.strictEqual(res.status, 'MAPPED');
    assert.strictEqual(res.geologicalUnit?.code, 'CAPE_GRANITE');
    assert.strictEqual(res.siteClass, 'P');
    assert.strictEqual(res.isHighRiskFoundation, true);
    assert.strictEqual(res.shoringAdvisory.method, 'SOIL_NAILING');
    assert.ok(res.statutoryTriggers.some((t) => t.code === 'STEEP_SLOPE_GEOTECHNICAL'));
    assert.ok(res.statutoryTriggers.some((t) => t.code === 'DMS_ITEM_126_RETAINING'));
    assertNoForbiddenPhrases(res);
  });

  it('classifies Quaternary Cape Flats sand (Philippi) basement as Class S2 with secant piles and critical wellpoint dewatering', () => {
    const res = GeotechnicalScreeningService.screenParcel({
      coordinates: [18.56, -34.015],
      suburb: 'Philippi',
      elevationM: 10,
      slopePercentage: 2,
      excavationDepthM: 3.5,
      basementLevels: 1,
      retainingHeightM: 0.5,
    });

    assert.strictEqual(res.status, 'MAPPED');
    assert.strictEqual(res.geologicalUnit?.code, 'QUATERNARY_CAPE_FLATS_SAND');
    assert.strictEqual(res.siteClass, 'S2');
    assert.strictEqual(res.isHighRiskFoundation, true);
    assert.strictEqual(res.dewateringAlert.triggered, true);
    assert.strictEqual(res.dewateringAlert.severity, 'CRITICAL');
    assert.strictEqual(res.dewateringAlert.method, 'WELLPOINT_DEWATERING');
    assert.strictEqual(res.shoringAdvisory.method, 'SECANT_PILES');
    assertNoForbiddenPhrases(res);
  });

  it('fails closed with UNKNOWN_COVERAGE for Null-Island [0, 0], missing, invalid, and out-of-coverage rural coordinates', () => {
    const cases: Array<readonly [number, number] | null> = [
      null,
      [0, 0],
      [Number.NaN, -33.9],
      [19.44, -33.65], // Worcester rural Western Cape
      [28.04, -26.2], // Johannesburg
    ];

    for (const coords of cases) {
      const res = GeotechnicalScreeningService.screenParcel({
        coordinates: coords,
        excavationDepthM: 4.0,
        basementLevels: 1,
      });

      assert.strictEqual(res.status, 'UNKNOWN_COVERAGE');
      assert.strictEqual(res.geologicalUnit, null);
      assert.strictEqual(res.siteClass, 'UNKNOWN');
      assert.strictEqual(res.shoringAdvisory.method, 'SITE_INVESTIGATION_REQUIRED');
      assert.strictEqual(res.dewateringAlert.severity, 'UNKNOWN');
      assert.ok(res.safeHarborNotice.includes('PrEng'));
      assert.ok(res.safeHarborNotice.includes('PrSciNat'));
      assertNoForbiddenPhrases(res);
    }
  });
});

describe('StatutoryHardBlockerService geotechnical conditional gates', () => {
  it('emits DMS Item 126 retaining, steep slope (>25%), high-risk site class, and dewatering gates backed by statutoryCitationRegistry', () => {
    const assessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', {
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
      isHeritageProtected: false,
      isCoastalHazardZone: false,
      isFloodLineHazard: false,
      slopePercentage: 28,
      retainingStructureHeightM: 2.0,
      nhbrcSiteClass: 'H2',
      requiresDewatering: true,
    });

    assert.strictEqual(assessment.verdict, 'CONDITIONAL_CLEARANCE_REQUIRED');

    const slopeGate = assessment.findings.find((f) => f.key === 'SLOPE_GEOTECHNICAL_BURDEN');
    const retainingGate = assessment.findings.find((f) => f.key === 'RETAINING_STRUCTURE_DMS_126');
    const siteClassGate = assessment.findings.find((f) => f.key === 'HIGH_RISK_FOUNDATION_SITE_CLASS');
    const dewateringGate = assessment.findings.find((f) => f.key === 'BASEMENT_EXCAVATION_DEWATERING');

    assert.strictEqual(slopeGate?.active, true);
    assert.strictEqual(retainingGate?.active, true);
    assert.strictEqual(
      retainingGate?.statute,
      getStatutoryCitation('DMS_ITEM_126_RETAINING_STRUCTURES').fullCitation
    );
    assert.strictEqual(siteClassGate?.active, true);
    assert.strictEqual(
      siteClassGate?.statute,
      getStatutoryCitation('NHBRC_SITE_CLASSIFICATION').fullCitation
    );
    assert.strictEqual(dewateringGate?.active, true);
    assert.strictEqual(
      dewateringGate?.statute,
      getStatutoryCitation('NBR_PART_H_FOUNDATIONS').fullCitation
    );
  });
});

describe('PermitWiseScreeningOrchestrator geotechnical layer attestation', () => {
  it('attests mapped SERVER_VERIFIED_SPATIAL parcels and degrades unmapped or timed-out parcels to UNKNOWN_COVERAGE', async () => {
    const mappedAdapter: ParcelEvidenceAdapter = {
      resolveParcel: (sg26) => ({
        sg26,
        coordinates: [18.389, -33.917] as const,
        provenance: 'SERVER_VERIFIED_SPATIAL',
        spatialFlags: {
          isHeritageProtected: false,
          isCoastalHazardZone: false,
          isFloodLineHazard: false,
        },
      }),
    };

    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter: mappedAdapter,
      screenHeritage: () => ({
        verdict: 'OUTSIDE_MAPPED_HPOZ',
        isHeritageProtected: false,
        grade: null,
        isStructureAge60Plus: null,
        structureAgeYears: null,
      }) as never,
      screenEnvironmental: () => ({
        verdict: 'NO_MAPPED_INTERSECTION',
        allHazards: [],
      }) as never,
    });

    const mappedEvidence = await orchestrator.screenParcel('C01600070000102900000', {
      geotechnicalOptions: {
        suburb: 'Sea Point',
        excavationDepthM: 6.4,
        basementLevels: 2,
        retainingHeightM: 2.0,
      },
    });

    assert.strictEqual(mappedEvidence.layers.geotechnical?.status, 'ATTESTED');
    assert.strictEqual(mappedEvidence.layers.geotechnical?.attested, true);
    assert.strictEqual(mappedEvidence.layers.geotechnical?.provenance, 'SERVER_VERIFIED_SPATIAL');
    assert.strictEqual(mappedEvidence.spatialContext.subScreeners?.geotechnicalScreener?.status, 'MAPPED');

    // Out-of-coverage parcel degrades to UNKNOWN_COVERAGE
    const unmappedAdapter: ParcelEvidenceAdapter = {
      resolveParcel: (sg26) => ({
        sg26,
        coordinates: [19.44, -33.65] as const,
        provenance: 'SERVER_VERIFIED_SPATIAL',
        spatialFlags: {},
      }),
    };
    const unmappedOrchestrator = new PermitWiseScreeningOrchestrator({
      adapter: unmappedAdapter,
      screenHeritage: () => ({ verdict: 'OUTSIDE_MAPPED_HPOZ' }) as never,
      screenEnvironmental: () => ({ verdict: 'NO_MAPPED_INTERSECTION', allHazards: [] }) as never,
    });
    const unmappedEvidence = await unmappedOrchestrator.screenParcel('C01600070000102900000');
    assert.strictEqual(unmappedEvidence.layers.geotechnical?.status, 'UNKNOWN_COVERAGE');
    assert.strictEqual(unmappedEvidence.layers.geotechnical?.attested, false);

    // Timeout degrades to UNKNOWN_COVERAGE
    const timeoutOrchestrator = new PermitWiseScreeningOrchestrator({
      adapter: mappedAdapter,
      subScreenerTimeoutMs: 20,
      screenHeritage: () => ({ verdict: 'OUTSIDE_MAPPED_HPOZ' }) as never,
      screenEnvironmental: () => ({ verdict: 'NO_MAPPED_INTERSECTION', allHazards: [] }) as never,
      screenGeotechnical: () =>
        new Promise((resolve) =>
          setTimeout(
            () => resolve(GeotechnicalScreeningService.screenParcel({ coordinates: [18.389, -33.917] })),
            150
          )
        ),
    });
    const timeoutEvidence = await timeoutOrchestrator.screenParcel('C01600070000102900000');
    assert.strictEqual(timeoutEvidence.layers.geotechnical?.status, 'UNKNOWN_COVERAGE');
    assert.strictEqual(timeoutEvidence.layers.geotechnical?.attested, false);
    assert.ok(timeoutEvidence.layers.geotechnical?.reason?.includes('timeout'));

    // Demo fixture never upgrades to SERVER_VERIFIED_SPATIAL
    const demoOrchestrator = PermitWiseScreeningOrchestrator.fromParcelStore(
      [
        {
          sg26: 'C01600070000102900000',
          center: [18.389, -33.917],
          isDemoFixture: true,
        },
      ],
      { isDemoFixtureStore: true }
    );
    const demoEvidence = await demoOrchestrator.screenParcel('C01600070000102900000');
    assert.strictEqual(demoEvidence.evidenceProvenance, 'DEMO_FIXTURE_SPATIAL');
    assert.strictEqual(demoEvidence.layers.geotechnical?.provenance, 'DEMO_FIXTURE_SPATIAL');
    assert.strictEqual(demoEvidence.layers.geotechnical?.status, 'UNKNOWN_COVERAGE');
    assert.strictEqual(demoEvidence.layers.geotechnical?.attested, false);
  });
});

describe('FeasibilityDossierService geotechnical appendix SHA-256 sealing', () => {
  const sampleErf: ErfRecord = {
    id: 'erf-1029',
    erfNumber: '1029',
    propertyId: 'C01600070000102900000',
    suburb: 'Sea Point',
    allotmentArea: 'Sea Point',
    zoning: 'GR4',
    areaSqm: 620,
    lastValuation: 8_500_000,
  };

  it('seals optional geotechnicalAppendix into canonical SHA-256 digest when enabled', async () => {
    const fixedTimestamp = '2027-01-01T10:00:00.000Z';

    const baseline = await FeasibilityDossierService.generateDossier(sampleErf, {
      profile: 'TIER_2_FEASIBILITY',
      fixedTimestamp,
    });
    assert.strictEqual(baseline.geotechnicalAppendix, undefined);

    const withGeotech = await FeasibilityDossierService.generateDossier(sampleErf, {
      profile: 'TIER_2_FEASIBILITY',
      fixedTimestamp,
      geotechnical: {
        enabled: true,
        coordinates: [18.389, -33.917],
        elevationM: 18,
        slopePercentage: 12,
        excavationDepthM: 6.4,
        basementLevels: 2,
        retainingHeightM: 2.0,
      },
    });

    assert.ok(withGeotech.geotechnicalAppendix, 'geotechnicalAppendix must be attached when enabled');
    assert.strictEqual(withGeotech.geotechnicalAppendix?.status, 'MAPPED');
    assert.strictEqual(withGeotech.geotechnicalAppendix?.geologicalUnitCode, 'MALMESBURY_SHALE');
    assert.notStrictEqual(
      withGeotech.legalAndProvenance.cryptographicSealSha256,
      baseline.legalAndProvenance.cryptographicSealSha256,
      'Enabling geotechnicalAppendix must change the canonical SHA-256 seal digest'
    );

    // Deterministic seal for identical inputs
    const withGeotechRepeat = await FeasibilityDossierService.generateDossier(sampleErf, {
      profile: 'TIER_2_FEASIBILITY',
      fixedTimestamp,
      geotechnical: {
        enabled: true,
        coordinates: [18.389, -33.917],
        elevationM: 18,
        slopePercentage: 12,
        excavationDepthM: 6.4,
        basementLevels: 2,
        retainingHeightM: 2.0,
      },
    });
    assert.strictEqual(
      withGeotechRepeat.legalAndProvenance.cryptographicSealSha256,
      withGeotech.legalAndProvenance.cryptographicSealSha256
    );
  });
});
