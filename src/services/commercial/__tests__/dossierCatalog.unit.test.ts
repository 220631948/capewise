/**
 * ============================================================
 * FILE: src/services/commercial/__tests__/dossierCatalog.unit.test.ts
 * PURPOSE:
 *   Unit tests for the shared commercial dossier SKU catalog verifying
 *   canonical ZAR prices, SARS invoice labels, library badge labels,
 *   search keyword matching, and strict profile parsing.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DOSSIER_SKU_CATALOG,
  VALID_DOSSIER_PROFILES,
  getDossierSku,
  isDossierProfile,
  matchesDossierProfileSearch,
  parseDossierProfile,
  resolveDossierSku,
} from '@/services/commercial/dossierCatalog';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';

describe('dossierCatalog', () => {
  it('defines canonical prices and labels for all three commercial dossier SKUs', () => {
    assert.deepEqual(VALID_DOSSIER_PROFILES, [
      'TIER_1_FACTUAL',
      'TIER_2_FEASIBILITY',
      'TIER_3_LIQUOR_SITING',
    ]);

    assert.equal(DOSSIER_SKU_CATALOG.TIER_1_FACTUAL.basePriceZar, 199);
    assert.equal(DOSSIER_SKU_CATALOG.TIER_2_FEASIBILITY.basePriceZar, 450);
    assert.equal(DOSSIER_SKU_CATALOG.TIER_3_LIQUOR_SITING.basePriceZar, 550);

    assert.equal(
      DOSSIER_SKU_CATALOG.TIER_1_FACTUAL.invoiceLineItemLabel,
      'CapeWise Factual Snapshot Dossier (Tier 1)'
    );
    assert.equal(
      DOSSIER_SKU_CATALOG.TIER_2_FEASIBILITY.invoiceLineItemLabel,
      'CapeWise Feasibility Dossier (Tier 2)'
    );
    assert.equal(
      DOSSIER_SKU_CATALOG.TIER_3_LIQUOR_SITING.invoiceLineItemLabel,
      'CapeWise WCLA Liquor Siting Dossier (Tier 3)'
    );

    assert.equal(DOSSIER_SKU_CATALOG.TIER_1_FACTUAL.libraryBadgeLabel, 'Tier 1 Factual');
    assert.equal(DOSSIER_SKU_CATALOG.TIER_2_FEASIBILITY.libraryBadgeLabel, 'Tier 2 Feasibility');
    assert.equal(DOSSIER_SKU_CATALOG.TIER_3_LIQUOR_SITING.libraryBadgeLabel, 'WCLA Liquor Siting');
  });

  it('keeps DOSSIER_TIERS presentation prices synchronized with DOSSIER_SKU_CATALOG', () => {
    for (const profile of VALID_DOSSIER_PROFILES) {
      assert.equal(DOSSIER_TIERS[profile].priceZar, DOSSIER_SKU_CATALOG[profile].basePriceZar);
      assert.ok(
        DOSSIER_TIERS[profile].shortLabel.includes(`R${DOSSIER_SKU_CATALOG[profile].basePriceZar}`),
        `Expected ${profile} shortLabel to include R${DOSSIER_SKU_CATALOG[profile].basePriceZar}`
      );
    }
  });

  it('parses valid DossierProfile strings without silently defaulting unknown values', () => {
    assert.equal(parseDossierProfile('TIER_1_FACTUAL'), 'TIER_1_FACTUAL');
    assert.equal(parseDossierProfile('TIER_2_FEASIBILITY'), 'TIER_2_FEASIBILITY');
    assert.equal(parseDossierProfile('TIER_3_LIQUOR_SITING'), 'TIER_3_LIQUOR_SITING');
    assert.equal(parseDossierProfile('  TIER_3_LIQUOR_SITING  '), 'TIER_3_LIQUOR_SITING');

    assert.equal(parseDossierProfile('TIER_4_UNKNOWN'), undefined);
    assert.equal(parseDossierProfile(''), undefined);
    assert.equal(parseDossierProfile(null), undefined);
    assert.equal(parseDossierProfile(undefined), undefined);

    assert.equal(isDossierProfile('TIER_3_LIQUOR_SITING'), true);
    assert.equal(isDossierProfile('INVALID'), false);
  });

  it('resolves SKUs accurately via getDossierSku and resolveDossierSku', () => {
    assert.equal(getDossierSku('TIER_3_LIQUOR_SITING').basePriceZar, 550);
    assert.equal(resolveDossierSku('TIER_3_LIQUOR_SITING').basePriceZar, 550);
    assert.equal(resolveDossierSku('TIER_2_FEASIBILITY').basePriceZar, 450);
    assert.equal(resolveDossierSku('TIER_1_FACTUAL').basePriceZar, 199);
    assert.equal(resolveDossierSku(undefined).id, 'TIER_1_FACTUAL');
    assert.equal(resolveDossierSku('unknown', 'TIER_2_FEASIBILITY').id, 'TIER_2_FEASIBILITY');
  });

  it('matches library search queries for liquor, wcla, and tier 3 on TIER_3_LIQUOR_SITING', () => {
    assert.equal(matchesDossierProfileSearch('TIER_3_LIQUOR_SITING', 'liquor'), true);
    assert.equal(matchesDossierProfileSearch('TIER_3_LIQUOR_SITING', 'WCLA'), true);
    assert.equal(matchesDossierProfileSearch('TIER_3_LIQUOR_SITING', 'tier 3'), true);
    assert.equal(matchesDossierProfileSearch('TIER_3_LIQUOR_SITING', 'factual'), false);

    assert.equal(matchesDossierProfileSearch('TIER_2_FEASIBILITY', 'feasibility'), true);
    assert.equal(matchesDossierProfileSearch('TIER_2_FEASIBILITY', 'liquor'), false);

    assert.equal(matchesDossierProfileSearch('TIER_1_FACTUAL', 'factual'), true);
    assert.equal(matchesDossierProfileSearch('TIER_1_FACTUAL', 'liquor'), false);
  });
});
