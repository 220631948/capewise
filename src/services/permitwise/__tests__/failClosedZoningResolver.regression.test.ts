/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/failClosedZoningResolver.regression.test.ts
 * PURPOSE:
 *   End-to-end regression test suite verifying the unified fail-closed
 *   zoning resolver contract across all six planning, massing, currency,
 *   and dossier modules, plus downstream caller states.
 *
 * RESPONSIBILITIES:
 *   - Verify empty, undefined, AG, OS1, CO1, TR2, LB1 fail closed to UNKNOWN_ZONING
 *   - Verify 2025 MPBL aliases R1 -> SR1 and R2 -> SR2 resolve uniformly across all modules
 *   - Verify createZoningEnvelopeFeature returns MISSING_PARCEL_AREA when areaSqm is missing/<=0
 *   - Verify computeNormativeRuleHash omits SR1 setback/parking defaults on non-SR1 zones
 *   - Verify mapDmsZoningRights returns baseParams: null whenever zoningResolved is false
 *   - Verify existing DMS_2015_RULES_MATRIX zones keep identical statutory outputs
 *   - Verify downstream callers fail closed without fabricating SR1 or 500 m² defaults
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  CANONICAL_DMS_2015_CODES,
  MPBL_2025_ZONING_ALIASES,
  getZoningResolverCacheSize,
  resolveCanonicalZoningCode,
} from '@/services/permitwise/zoningResolver';
import { InMemoryDmsScheduleRepository } from '@/services/permitwise/DmsScheduleRepository';
import {
  DMS_2015_RULES_MATRIX,
  getDmsZoningRules,
} from '@/services/permitwise/dms2015RulesMatrix';
import {
  createZoningEnvelopeFeature,
  getDmsZoningParams,
  resolveStatutoryBulk,
} from '@/services/ZoningEnvelopeMassingService';
import { getZoningDetails } from '@/utils/zoningLookup';
import { DevelopmentRightsService } from '@/services/planning/DevelopmentRightsService';
import { StatutoryCurrencyService } from '@/services/permitwise/StatutoryCurrencyService';
import {
  buildNormativeRulePayload,
  computeNormativeRuleHash,
} from '@/services/permitwise/statutoryVersions';
import { mapDmsZoningRights } from '@/utils/dmsZoningRightsMapper';
import { buildBaseFeasibilityDossierPayload } from '@/utils/feasibilityDossierBuilder';
import { calculateScenarioBulk } from '@/services/siteAssemblyService';
import { buildZoningEnvelopeFromCode } from '@/components/deals/dealZoningUtils';

const UNMAPPED_INPUTS: ReadonlyArray<string | undefined> = [
  '',
  undefined,
  '   ',
  'AG',
  'OS1',
  'CO1',
  'TR2',
  'LB1',
];

const VALID_PARCEL_GEOMETRY = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [18.4875, -34.0545],
      [18.4879, -34.0545],
      [18.4879, -34.0549],
      [18.4875, -34.0549],
      [18.4875, -34.0545],
    ],
  ],
};

describe('Unified fail-closed zoning resolver contract across six modules', () => {
  it('1. Shared resolver fails closed on empty, undefined, and unmapped codes (AG, OS1, CO1, TR2, LB1)', () => {
    for (const input of UNMAPPED_INPUTS) {
      const res = resolveCanonicalZoningCode(input);
      assert.equal(res.status, 'UNKNOWN_ZONING', `Expected UNKNOWN_ZONING for ${String(input)}`);
      assert.equal(res.canonicalCode, null);
    }

    assert.equal(MPBL_2025_ZONING_ALIASES.R1, 'SR1');
    assert.equal(MPBL_2025_ZONING_ALIASES.R2, 'SR2');
  });

  it('2. getDmsZoningParams, getZoningDetails, normalizeZoningCode, evaluateDevelopmentRights, evaluateCurrency, computeNormativeRuleHash, mapDmsZoningRights, and getDmsZoningRules all fail closed with UNKNOWN_ZONING', async () => {
    const repo = new InMemoryDmsScheduleRepository();

    for (const input of UNMAPPED_INPUTS) {
      // 2.1 getDmsZoningParams
      const params = getDmsZoningParams(input);
      assert.equal(params.status, 'UNKNOWN_ZONING', `getDmsZoningParams(${String(input)}) must return UNKNOWN_ZONING`);
      assert.equal('floorFactor' in params, false, 'Unresolved getDmsZoningParams must not leak SR1 fields');

      // 2.2 getZoningDetails
      const details = getZoningDetails(input);
      assert.equal(details.status, 'UNKNOWN_ZONING', `getZoningDetails(${String(input)}) must return UNKNOWN_ZONING`);
      assert.equal('primaryUses' in details, false, 'Unresolved getZoningDetails must not leak SR1 primaryUses');

      // 2.3 DevelopmentRightsService.normalizeZoningCode & evaluateDevelopmentRights
      const normalized = DevelopmentRightsService.normalizeZoningCode(input);
      assert.equal(normalized, 'UNKNOWN_ZONING', `normalizeZoningCode(${String(input)}) must return UNKNOWN_ZONING`);

      const rights = DevelopmentRightsService.evaluateDevelopmentRights({
        zoningCode: input,
        erfAreaSqm: 600,
      });
      assert.equal(rights.status, 'UNKNOWN_ZONING', `evaluateDevelopmentRights(${String(input)}) must return UNKNOWN_ZONING`);
      assert.equal(rights.zoningCode, 'UNKNOWN_ZONING');
      assert.equal(rights.coveragePct, 0, 'Must never fabricate 50% fallback coverage');
      assert.equal(rights.maxCoverageSqm, 0);
      assert.equal(rights.maxGfaSqm, 0, 'Must never fabricate 1.0 floor factor');
      assert.equal(rights.setbacks, null, 'Must never fabricate SR1 setbacks');
      assert.equal(rights.parkingStandard, null);
      assert.equal(rights.secondaryDwelling, null);

      // 2.4 StatutoryCurrencyService.evaluateCurrency
      const currency = await StatutoryCurrencyService.evaluateCurrency({
        sg26: 'C01600010000100100000',
        zoningCode: input,
      });
      assert.equal(currency.status, 'UNKNOWN_ZONING', `evaluateCurrency(${String(input)}) must return UNKNOWN_ZONING`);
      assert.equal(currency.zoningCode, 'UNKNOWN_ZONING');
      assert.equal(currency.isCurrent, false);
      assert.equal(currency.amendmentDetected, false);
      assert.deepEqual(currency.affectedFields, []);

      // 2.5 computeNormativeRuleHash
      const hash = computeNormativeRuleHash(input, 'DMS-2015-v2.4');
      assert.equal(hash, 'UNKNOWN_ZONING', `computeNormativeRuleHash(${String(input)}) must return UNKNOWN_ZONING`);

      // 2.6 mapDmsZoningRights
      const mapped = mapDmsZoningRights(input);
      assert.equal(mapped.status, 'UNKNOWN_ZONING', `mapDmsZoningRights(${String(input)}) must return UNKNOWN_ZONING`);
      assert.equal(mapped.zoningResolved, false);
      assert.equal(mapped.baseParams, null, 'baseParams must be null whenever zoningResolved is false');
      assert.equal(mapped.zoning.code, 'UNAVAILABLE');
      assert.deepEqual(mapped.zoning.primaryRights, []);

      // 2.7 getDmsZoningRules & DmsScheduleRepository
      const rules = getDmsZoningRules(input);
      assert.equal(rules.status, 'UNKNOWN_ZONING', `getDmsZoningRules(${String(input)}) must return UNKNOWN_ZONING`);
      assert.equal(rules.category, 'OTHER');
      assert.deepEqual(rules.primaryUses, []);

      assert.equal(repo.getZone(input ?? ''), null, `DmsScheduleRepository.getZone(${String(input)}) must return null`);
    }
  });

  it('3. getZoningDetails fails closed on GB7 and MU2 instead of spreading SR1 rules', () => {
    for (const code of ['GB7', 'MU2']) {
      const details = getZoningDetails(code);
      assert.equal(details.status, 'UNKNOWN_ZONING', `getZoningDetails(${code}) must fail closed rather than spreading SR1`);
      assert.equal('maxHeight' in details, false);
    }
  });

  it('4. All six modules and getDmsZoningRules resolve 2025 MPBL R1 -> SR1 and R2 -> SR2 consistently', async () => {
    const repo = new InMemoryDmsScheduleRepository();

    for (const [alias, canonical] of [
      ['R1', 'SR1'],
      ['R2', 'SR2'],
      ['  r1  ', 'SR1'],
      ['r2', 'SR2'],
    ] as const) {
      // Repository
      const repoZone = repo.getZone(alias);
      assert.ok(repoZone, `repo.getZone(${alias}) must resolve`);
      assert.equal(repoZone.code, canonical);

      // DMS rules matrix
      const matrixRules = getDmsZoningRules(alias);
      assert.equal(matrixRules.status, 'RESOLVED');
      assert.equal(matrixRules.code, canonical);
      assert.equal(matrixRules.aliasApplied, true);
      assert.equal(matrixRules.inputCode, alias.trim());

      // ZoningEnvelopeMassingService
      const params = getDmsZoningParams(alias);
      assert.equal(params.status, 'RESOLVED');
      if (params.status === 'RESOLVED') {
        assert.equal(params.code, canonical);
        assert.equal(params.canonicalCode, canonical);
        assert.equal(params.aliasApplied, true);
      }

      // zoningLookup
      const details = getZoningDetails(alias);
      assert.equal(details.status, 'RESOLVED');
      if (details.status === 'RESOLVED') {
        assert.equal(details.code, canonical);
        assert.equal(details.canonicalCode, canonical);
        assert.equal(details.aliasApplied, true);
      }

      // DevelopmentRightsService
      assert.equal(DevelopmentRightsService.normalizeZoningCode(alias), canonical);
      const rights = DevelopmentRightsService.evaluateDevelopmentRights({
        zoningCode: alias,
        erfAreaSqm: 500,
      });
      assert.equal(rights.status, 'RESOLVED');
      assert.equal(rights.zoningCode, canonical);
      assert.equal(rights.aliasApplied, true);

      // StatutoryCurrencyService & computeNormativeRuleHash
      const currency = await StatutoryCurrencyService.evaluateCurrency({
        sg26: 'C01600010000100100000',
        zoningCode: alias,
        assessedSchemeVersion: 'DMS-2015-v2.4',
      });
      assert.equal(currency.status, 'RESOLVED');
      assert.equal(currency.zoningCode, canonical);
      assert.equal(currency.isCurrent, true);

      assert.equal(
        computeNormativeRuleHash(alias, 'DMS-2015-v2.4'),
        computeNormativeRuleHash(canonical, 'DMS-2015-v2.4'),
      );

      // mapDmsZoningRights
      const mapped = mapDmsZoningRights(alias);
      assert.equal(mapped.status, 'RESOLVED');
      assert.equal(mapped.zoningResolved, true);
      assert.equal(mapped.zoning.code, canonical);
      assert.ok(mapped.baseParams !== null);
      assert.equal(mapped.baseParams?.code, canonical);
    }
  });

  it('5. createZoningEnvelopeFeature returns MISSING_PARCEL_AREA when areaSqm is missing or <= 0 and UNKNOWN_ZONING when zoning is unmapped', () => {
    for (const invalidArea of [undefined, 0, -250, Number.NaN]) {
      const res = createZoningEnvelopeFeature({
        id: 'erf-test-area',
        erfNumber: '1029',
        areaSqm: invalidArea,
        zoning: 'SR1',
        geometry: VALID_PARCEL_GEOMETRY,
      });
      assert.equal(res.status, 'MISSING_PARCEL_AREA', `Expected MISSING_PARCEL_AREA for areaSqm=${String(invalidArea)}`);
      assert.equal('properties' in res, false, 'Must never substitute 500 m² and build a Feature');
    }

    for (const badZoning of [undefined, '', 'AG', 'OS1', 'CO1', 'TR2', 'LB1']) {
      const res = createZoningEnvelopeFeature({
        id: 'erf-test-zoning',
        erfNumber: '1029',
        areaSqm: 540,
        zoning: badZoning,
        geometry: VALID_PARCEL_GEOMETRY,
      });
      assert.equal(res.status, 'UNKNOWN_ZONING', `Expected UNKNOWN_ZONING for zoning=${String(badZoning)}`);
      assert.equal('properties' in res, false, 'Must never default to SR1');
    }

    // Valid R1 parcel with verified area resolves cleanly
    const validRes = createZoningEnvelopeFeature({
      id: 'erf-r1-valid',
      erfNumber: '1029',
      areaSqm: 540,
      zoning: 'R1',
      geometry: VALID_PARCEL_GEOMETRY,
    });
    assert.equal(validRes.status, 'RESOLVED');
    if (validRes.status === 'RESOLVED') {
      assert.equal(validRes.properties.zoningCode, 'SR1');
      assert.equal(validRes.properties.parcelAreaM2, 540);
    }
  });

  it('6. computeNormativeRuleHash omits SR1 setback and parking defaults for non-SR1 zones', () => {
    for (const nonSr1Code of ['GR1', 'GR2', 'GR4', 'GB1', 'GB4', 'GB7', 'MU1', 'MU2', 'GI1', 'GI2']) {
      const payload = buildNormativeRulePayload(nonSr1Code, 'DMS-2015-v2.4');
      assert.ok(payload, `Expected payload for ${nonSr1Code}`);

      const rawRules = DMS_2015_RULES_MATRIX[nonSr1Code];
      assert.equal(
        payload.streetSetbackM,
        rawRules.streetSetbackM ?? null,
        `${nonSr1Code} must not inherit SR1 3.5m street setback default`,
      );
      assert.equal(
        payload.commonSetbackM,
        rawRules.commonSetbackM ?? null,
        `${nonSr1Code} must not inherit SR1 3.0m common setback default`,
      );
      if (!rawRules.parkingRules) {
        assert.equal(
          payload.parkingRules,
          null,
          `${nonSr1Code} must not inherit SR1 parking defaults (standardRatio: 1.0, pt1Ratio: 0.5)`,
        );
      }

      const hash = computeNormativeRuleHash(nonSr1Code, 'DMS-2015-v2.4');
      assert.equal(hash.length, 64);
      assert.notEqual(hash, computeNormativeRuleHash('SR1', 'DMS-2015-v2.4'));
    }
  });

  it('7. Existing valid DMS_2015_RULES_MATRIX codes preserve identical statutory outputs and bounded cache stays within limit', () => {
    for (const code of CANONICAL_DMS_2015_CODES) {
      const rules = getDmsZoningRules(code);
      assert.equal(rules.status, 'RESOLVED');
      assert.equal(rules.code, code);
      assert.equal(rules.name, DMS_2015_RULES_MATRIX[code].name);
      assert.equal(rules.category, DMS_2015_RULES_MATRIX[code].category);

      const bulk = resolveStatutoryBulk({ parcelAreaM2: 1000, zoningCode: code });
      assert.equal(bulk.status, 'RESOLVED');
      if (bulk.status === 'RESOLVED') {
        assert.equal(bulk.data.zoningCode, code);
      }
    }

    // Bounded cache invariant: 600 unique lookups never exceed 500 cache entries
    for (let i = 0; i < 600; i++) {
      resolveCanonicalZoningCode(`UNMAPPED_CODE_${i}`);
    }
    assert.ok(getZoningResolverCacheSize() <= 500, 'Resolver cache must remain bounded at <= 500 entries');
  });

  it('8. Downstream callers (dealZoningUtils, siteAssemblyService, feasibilityDossierBuilder) fail closed cleanly', async () => {
    // dealZoningUtils: AG does not pull SR1 details
    const agEnvelope = buildZoningEnvelopeFromCode('AG');
    assert.equal(agEnvelope?.zoningCode, 'AG');
    assert.equal(agEnvelope?.primaryPermittedUses, undefined);
    assert.equal(buildZoningEnvelopeFromCode(''), undefined);

    // siteAssemblyService: AG fails closed to UNKNOWN_ZONING with 0 bulk
    const agScenario = calculateScenarioBulk(1000, 'AG');
    assert.equal(agScenario.zoningCode, 'UNKNOWN_ZONING');
    assert.equal(agScenario.permissibleGlaSqm, 0);
    assert.deepEqual(agScenario.primaryUses, []);

    // feasibilityDossierBuilder: R1 resolves to SR1, AG fails closed to UNAVAILABLE
    const r1Dossier = await buildBaseFeasibilityDossierPayload({
      erfNumber: '1029',
      sg26Code: 'C01600010000100100000',
      suburb: 'Retreat',
      extentM2: 540,
      zoningCode: 'R1',
      municipalValuationZar: 1500000,
      profile: 'TIER_1_FACTUAL',
      includeUnvaluedExplanatoryNote: false,
    });
    assert.equal(r1Dossier.zoning.code, 'SR1');
    assert.ok(r1Dossier.zoning.primaryRights.length > 0);

    const agDossier = await buildBaseFeasibilityDossierPayload({
      erfNumber: '1030',
      sg26Code: 'C01600010000100100000',
      suburb: 'Constantia',
      extentM2: 5000,
      zoningCode: 'AG',
      municipalValuationZar: 4500000,
      profile: 'TIER_1_FACTUAL',
      includeUnvaluedExplanatoryNote: false,
    });
    assert.equal(agDossier.zoning.code, 'UNAVAILABLE');
    assert.deepEqual(agDossier.zoning.primaryRights, []);
  });
});
