/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/LiquorComplianceService.unit.test.ts
 * PURPOSE:
 *   Unit tests for DMS 2015 alcohol land-use schedule entries, natural-language
 *   intent aliases, LiquorComplianceService zoning evaluation, WCLA Section 36
 *   prerequisites, and CoCT 2013 Liquor By-law Category 1-4 / Section 6 trading
 *   hours under WCLA Section 59.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isLiquorLandUseQuery,
  LIQUOR_STATUTORY_USES,
  matchLandUseIntent,
  matchLiquorIntents,
  resolveStatutoryUseName,
} from '../dms2015RulesMatrix';
import {
  evaluateCoctTradingHours,
  evaluateLiquorCompliance,
  LIQUOR_STATUTORY_DISCLAIMER,
} from '../LiquorComplianceService';

describe('CoCT DMS 2015 alcohol land-use schedule & intent aliases', () => {
  it('resolves canonical alcohol statutory use names and natural-language aliases', () => {
    assert.equal(resolveStatutoryUseName('Liquor shop'), 'Liquor shop');
    assert.equal(resolveStatutoryUseName('bottle store'), 'Liquor shop');
    assert.equal(resolveStatutoryUseName('off-consumption'), 'Liquor shop');
    assert.equal(resolveStatutoryUseName('Place of entertainment'), 'Place of entertainment');
    assert.equal(resolveStatutoryUseName('nightclub'), 'Place of entertainment');
    assert.equal(resolveStatutoryUseName('Tavern'), 'Tavern');
    assert.equal(resolveStatutoryUseName('shebeen'), 'Tavern');
    assert.equal(resolveStatutoryUseName('Sale of alcoholic beverages'), 'Sale of alcoholic beverages');
    assert.equal(resolveStatutoryUseName('taproom'), 'Sale of alcoholic beverages');
    assert.equal(isLiquorLandUseQuery('bottle store'), true);
    assert.equal(isLiquorLandUseQuery('dwelling house'), false);
  });

  it('matchLiquorIntents returns all 4 statutory alcohol uses for a liquor query', () => {
    const matches = matchLiquorIntents('liquor licence', 'GB1');
    assert.equal(matches.length, LIQUOR_STATUTORY_USES.length);
    const byName = new Map(matches.map((m) => [m.statutoryUseName, m.regulatoryStatus]));
    assert.equal(byName.get('Liquor shop'), 'PRIMARY_RIGHT');
    assert.equal(byName.get('Place of entertainment'), 'PRIMARY_RIGHT');
    assert.equal(byName.get('Sale of alcoholic beverages'), 'PRIMARY_RIGHT');
    assert.equal(byName.get('Tavern'), 'CONSENT_REQUIRED');
  });

  it('matches primary, consent, and prohibited alcohol rights across base zones', () => {
    assert.equal(matchLandUseIntent('bottle store', 'GB4')?.regulatoryStatus, 'PRIMARY_RIGHT');
    assert.equal(matchLandUseIntent('bottle store', 'MU1')?.regulatoryStatus, 'CONSENT_REQUIRED');
    assert.equal(matchLandUseIntent('bottle store', 'GI1')?.regulatoryStatus, 'CONSENT_REQUIRED');
    assert.equal(matchLandUseIntent('bottle store', 'SR1')?.regulatoryStatus, 'REZONING_REQUIRED');
    assert.equal(matchLandUseIntent('tavern', 'SR2')?.regulatoryStatus, 'CONSENT_REQUIRED');
    assert.equal(matchLandUseIntent('tavern', 'GR4')?.regulatoryStatus, 'REZONING_REQUIRED');
  });
});

describe('LiquorComplianceService — zoning rights & WCLA Section 36 prerequisites', () => {
  it('evaluates primary rights in commercial (GB1-GB7) and high-intensity mixed-use (MU2-MU3) zones', () => {
    const gbResult = evaluateLiquorCompliance({
      zoningCode: 'GB1',
      licenceType: 'off_consumption',
      venueSubtype: 'liquor_shop',
    });
    assert.equal(gbResult.status, 'PERMITTED_PRIMARY');
    assert.equal(gbResult.normalizedZoneCode, 'GB1');
    assert.equal(gbResult.wclaSection36.municipalApplicationRequired, false);
    assert.match(gbResult.dmsItemReference, /CoCT MPBL Item 55\(a\)/);
    assert.equal(gbResult.statutoryDisclaimer, LIQUOR_STATUTORY_DISCLAIMER);

    const mu2Result = evaluateLiquorCompliance({
      zoningCode: 'MU2',
      licenceType: 'on_consumption',
      venueSubtype: 'place_of_entertainment',
    });
    assert.equal(mu2Result.status, 'PERMITTED_PRIMARY');
    assert.equal(mu2Result.wclaSection36.municipalApplicationRequired, false);
  });

  it('evaluates consent-use requirements in MU1, LB2, GI1, and SR2 zones', () => {
    const mu1Shop = evaluateLiquorCompliance({
      zoningCode: 'MU1',
      licenceType: 'off_consumption',
      venueSubtype: 'liquor_shop',
    });
    assert.equal(mu1Shop.status, 'CONSENT_USE_REQUIRED');
    assert.equal(mu1Shop.wclaSection36.municipalApplicationRequired, true);
    assert.match(mu1Shop.wclaSection36.statutoryCitation, /Section 36/);

    const gi1Taproom = evaluateLiquorCompliance({
      zoningCode: 'GI1',
      licenceType: 'on_consumption',
      venueSubtype: 'micro_manufacturer_taproom',
    });
    assert.equal(gi1Taproom.status, 'CONSENT_USE_REQUIRED');

    const sr2Tavern = evaluateLiquorCompliance({
      zoningCode: 'SR2',
      licenceType: 'on_consumption',
      venueSubtype: 'tavern',
    });
    assert.equal(sr2Tavern.status, 'CONSENT_USE_REQUIRED');
  });

  it('evaluates prohibited/rezoning-required outcomes in SR1, GR2, CO1, and OS1 zones', () => {
    for (const zone of ['SR1', 'GR2', 'CO1', 'OS1']) {
      const res = evaluateLiquorCompliance({
        zoningCode: zone,
        licenceType: 'off_consumption',
        venueSubtype: 'liquor_shop',
      });
      assert.equal(res.status, 'REZONING_REQUIRED', `Expected REZONING_REQUIRED for ${zone}`);
      assert.equal(res.wclaSection36.municipalApplicationRequired, true);
    }
  });

  it('fails closed with ZONING_UNAVAILABLE on missing or unrecognized zoning', () => {
    const missing = evaluateLiquorCompliance({
      zoningCode: null,
      licenceType: 'on_consumption',
    });
    assert.equal(missing.status, 'ZONING_UNAVAILABLE');
    assert.equal(missing.tradingHours.bylawCategory, 'UNRESOLVED');

    const unknown = evaluateLiquorCompliance({
      zoningCode: 'UNKNOWN_SPECIAL_99',
      licenceType: 'off_consumption',
    });
    assert.equal(unknown.status, 'ZONING_UNAVAILABLE');
    assert.equal(unknown.tradingHours.bylawCategory, 'UNRESOLVED');
  });
});

describe('CoCT 2013 Liquor By-law Category 1-4 & Section 6 trading-hours rules (WCLA Section 59)', () => {
  it('resolves Category 1 (SR1/LB1), Category 2 (MU1/LB2), Category 3 (GB1/MU2), Category 4 (GI1)', () => {
    const cat1 = evaluateCoctTradingHours('SR1', 'on_consumption', {
      closingHour24: 24,
      sundayTradingRequested: false,
    });
    assert.equal(cat1.bylawCategory, 'CATEGORY_1');
    assert.equal(cat1.standardClosingTime, '23:00');
    assert.equal(cat1.extendedHoursEligible, false);
    assert.equal(cat1.exceedsMaximumCeiling, true);

    const cat2 = evaluateCoctTradingHours('MU1', 'on_consumption', {
      closingHour24: 26, // 02:00
      sundayTradingRequested: false,
    });
    assert.equal(cat2.bylawCategory, 'CATEGORY_2');
    assert.equal(cat2.standardClosingTime, '00:00');
    assert.equal(cat2.maxExtendedClosingTime, '02:00');
    assert.equal(cat2.section6ExtendedHoursRequired, true);
    assert.equal(cat2.exceedsMaximumCeiling, false);

    const cat3 = evaluateCoctTradingHours('GB1', 'on_consumption', {
      closingHour24: 28, // 04:00
      sundayTradingRequested: false,
    });
    assert.equal(cat3.bylawCategory, 'CATEGORY_3');
    assert.equal(cat3.standardClosingTime, '02:00');
    assert.equal(cat3.maxExtendedClosingTime, '04:00');
    assert.equal(cat3.section6ExtendedHoursRequired, true);

    const cat4 = evaluateCoctTradingHours('GI1', 'on_consumption', {
      closingHour24: 26, // 02:00 standard
      sundayTradingRequested: false,
    });
    assert.equal(cat4.bylawCategory, 'CATEGORY_4');
    assert.equal(cat4.standardClosingTime, '02:00');
    assert.equal(cat4.section6ExtendedHoursRequired, false);
  });

  it('flags Section 6 extended (18:00-20:00) and Sunday (11:00-18:00) off-consumption applications', () => {
    const standard = evaluateCoctTradingHours('GB1', 'off_consumption', {
      closingHour24: 18,
      sundayTradingRequested: false,
    });
    assert.equal(standard.standardClosingTime, '18:00');
    assert.equal(standard.section6ExtendedHoursRequired, false);
    assert.equal(standard.section6SundayTradingRequired, false);
    assert.equal(standard.exceedsMaximumCeiling, false);

    const extendedAndSunday = evaluateCoctTradingHours('GB1', 'off_consumption', {
      closingHour24: 20,
      sundayTradingRequested: true,
    });
    assert.equal(extendedAndSunday.section6ExtendedHoursRequired, true);
    assert.equal(extendedAndSunday.section6SundayTradingRequired, true);
    assert.equal(extendedAndSunday.exceedsMaximumCeiling, false);
    assert.ok(extendedAndSunday.consentPrerequisites.length >= 2);

    const overCeiling = evaluateCoctTradingHours('GB1', 'off_consumption', {
      closingHour24: 21,
      sundayTradingRequested: false,
    });
    assert.equal(overCeiling.exceedsMaximumCeiling, true);
  });
});
