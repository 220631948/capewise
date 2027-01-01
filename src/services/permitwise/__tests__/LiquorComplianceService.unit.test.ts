/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/LiquorComplianceService.unit.test.ts
 * PURPOSE:
 *   Unit tests for canonical CoCT DMS 2015 alcohol land-use schedule entries,
 *   natural-language intent aliases, LiquorComplianceService zoning evaluation,
 *   WCLA Section 36(1)(b) prerequisites, and CoCT 2013 Liquor By-law
 *   Category 1-6 / Section 5 / Section 6 trading hours under WCLA Section 59(1).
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

describe('CoCT DMS 2015 canonical alcohol land-use schedule & intent aliases', () => {
  it('resolves canonical DMS 2015 alcohol statutory use names and colloquial aliases', () => {
    assert.equal(resolveStatutoryUseName('Business premises'), 'Business premises');
    assert.equal(resolveStatutoryUseName('Liquor shop'), 'Business premises');
    assert.equal(resolveStatutoryUseName('bottle store'), 'Business premises');
    assert.equal(resolveStatutoryUseName('off-consumption'), 'Business premises');
    assert.equal(resolveStatutoryUseName('Place of entertainment'), 'Place of entertainment');
    assert.equal(resolveStatutoryUseName('nightclub'), 'Place of entertainment');
    assert.equal(resolveStatutoryUseName('Tavern'), 'Place of entertainment');
    assert.equal(resolveStatutoryUseName('shebeen'), 'Place of entertainment');
    assert.equal(resolveStatutoryUseName('Sale of alcoholic beverages'), 'Sale of alcoholic beverages');
    assert.equal(resolveStatutoryUseName('taproom'), 'Sale of alcoholic beverages');
    assert.equal(isLiquorLandUseQuery('bottle store'), true);
    assert.equal(isLiquorLandUseQuery('dwelling house'), false);
  });

  it('matchLiquorIntents returns the 3 canonical DMS 2015 alcohol uses for a liquor query', () => {
    const matches = matchLiquorIntents('liquor licence', 'GB1');
    assert.equal(matches.length, LIQUOR_STATUTORY_USES.length);
    assert.deepEqual([...LIQUOR_STATUTORY_USES], [
      'Business premises',
      'Place of entertainment',
      'Sale of alcoholic beverages',
    ]);
    const byName = new Map(matches.map((m) => [m.statutoryUseName, m.regulatoryStatus]));
    assert.equal(byName.get('Business premises'), 'PRIMARY_RIGHT');
    assert.equal(byName.get('Place of entertainment'), 'PRIMARY_RIGHT');
    assert.equal(byName.get('Sale of alcoholic beverages'), 'PRIMARY_RIGHT');
  });

  it('matches primary, consent, and prohibited alcohol rights across base zones using canonical DMS items', () => {
    assert.equal(matchLandUseIntent('bottle store', 'GB4')?.regulatoryStatus, 'PRIMARY_RIGHT');
    assert.equal(matchLandUseIntent('bottle store', 'MU1')?.regulatoryStatus, 'PRIMARY_RIGHT');
    assert.equal(matchLandUseIntent('taproom', 'GI1')?.regulatoryStatus, 'CONSENT_REQUIRED');
    assert.equal(matchLandUseIntent('bottle store', 'GI1')?.regulatoryStatus, 'REZONING_REQUIRED');
    assert.equal(matchLandUseIntent('bottle store', 'SR1')?.regulatoryStatus, 'REZONING_REQUIRED');
    assert.equal(matchLandUseIntent('tavern', 'SR2')?.regulatoryStatus, 'REZONING_REQUIRED');
    assert.equal(matchLandUseIntent('tavern', 'GR4')?.regulatoryStatus, 'REZONING_REQUIRED');
    assert.equal(matchLandUseIntent('restaurant alcohol service', 'LB1')?.regulatoryStatus, 'REZONING_REQUIRED');
    assert.equal(matchLandUseIntent('restaurant alcohol service', 'OS2')?.regulatoryStatus, 'REZONING_REQUIRED');
  });
});

describe('LiquorComplianceService — zoning rights & WCLA Section 36(1)(b) prerequisites', () => {
  it('evaluates primary rights in commercial (GB1-GB7) and mixed-use (MU1-MU3) zones with verified MPBL Items', () => {
    const gbResult = evaluateLiquorCompliance({
      zoningCode: 'GB1',
      licenceType: 'off_consumption',
      venueSubtype: 'liquor_shop',
    });
    assert.equal(gbResult.status, 'PERMITTED_PRIMARY');
    assert.equal(gbResult.normalizedZoneCode, 'GB1');
    assert.equal(gbResult.mappedStatutoryUseName, 'Business premises');
    assert.equal(gbResult.wclaSection36.municipalApplicationRequired, false);
    assert.match(gbResult.dmsItemReference, /CoCT MPBL Item 59\(a\)/);
    assert.match(gbResult.wclaSection36.statutoryCitation, /Section 36\(1\)\(b\)/);
    assert.equal(gbResult.statutoryDisclaimer, LIQUOR_STATUTORY_DISCLAIMER);

    const mu1Result = evaluateLiquorCompliance({
      zoningCode: 'MU1',
      licenceType: 'off_consumption',
      venueSubtype: 'liquor_shop',
    });
    assert.equal(mu1Result.status, 'PERMITTED_PRIMARY');
    assert.match(mu1Result.dmsItemReference, /CoCT MPBL Item 63\(a\)/);

    const mu2Result = evaluateLiquorCompliance({
      zoningCode: 'MU2',
      licenceType: 'on_consumption',
      venueSubtype: 'place_of_entertainment',
    });
    assert.equal(mu2Result.status, 'PERMITTED_PRIMARY');
    assert.match(mu2Result.dmsItemReference, /CoCT MPBL Item 63\(a\)/);
    assert.equal(mu2Result.wclaSection36.municipalApplicationRequired, false);
  });

  it('evaluates consent-use requirements in GI1 and LB2 and rezoning in SR2', () => {
    const gi1Taproom = evaluateLiquorCompliance({
      zoningCode: 'GI1',
      licenceType: 'on_consumption',
      venueSubtype: 'micro_manufacturer_taproom',
    });
    assert.equal(gi1Taproom.status, 'CONSENT_USE_REQUIRED');
    assert.equal(gi1Taproom.wclaSection36.municipalApplicationRequired, true);
    assert.match(gi1Taproom.wclaSection36.statutoryCitation, /Section 36\(1\)\(b\)/);

    const lb2Entertainment = evaluateLiquorCompliance({
      zoningCode: 'LB2',
      licenceType: 'on_consumption',
      venueSubtype: 'place_of_entertainment',
    });
    assert.equal(lb2Entertainment.status, 'CONSENT_USE_REQUIRED');

    const sr2Tavern = evaluateLiquorCompliance({
      zoningCode: 'SR2',
      licenceType: 'on_consumption',
      venueSubtype: 'tavern',
    });
    assert.equal(sr2Tavern.status, 'REZONING_REQUIRED');
    assert.equal(sr2Tavern.wclaSection36.municipalApplicationRequired, true);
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

  it('emits zero repealed WCLA citations in serialized compliance payloads', () => {
    const samples = [
      evaluateLiquorCompliance({ zoningCode: 'GB1', licenceType: 'off_consumption', venueSubtype: 'liquor_shop' }),
      evaluateLiquorCompliance({ zoningCode: 'MU2', licenceType: 'on_consumption', venueSubtype: 'restaurant_bar' }),
      evaluateLiquorCompliance({ zoningCode: 'SR1', licenceType: 'on_consumption', venueSubtype: 'hotel_lounge' }),
      evaluateLiquorCompliance({ zoningCode: null, licenceType: 'on_consumption' }),
    ];
    const serialized = JSON.stringify(samples);
    for (const banned of ['36(1)(b)-(c)', '36(1)(c)', '59(1)-(2)', '59(2)', 'Section 34(e)']) {
      assert.ok(!serialized.includes(banned), `Must not emit repealed citation "${banned}"`);
    }
  });
});

describe('CoCT 2013 Liquor By-law Category 1-6, Section 5 & Section 6 trading-hours rules (WCLA Section 59(1))', () => {
  it('maps LB1/LB2/MU1-MU3 to Category 2 (11:00-00:00, NO Section 6(5) extension) and GB1-GB7 to Category 3', () => {
    const cat1 = evaluateCoctTradingHours('SR1', 'on_consumption', {
      closingHour24: 24,
      sundayTradingRequested: false,
    });
    assert.equal(cat1.bylawCategory, 'CATEGORY_1');
    assert.equal(cat1.standardOpeningTime, '11:00');
    assert.equal(cat1.standardClosingTime, '23:00');
    assert.equal(cat1.extendedHoursEligible, false);
    assert.equal(cat1.exceedsMaximumCeiling, true);

    for (const cat2Zone of ['LB1', 'LB2', 'MU1', 'MU2', 'MU3']) {
      const cat2 = evaluateCoctTradingHours(cat2Zone, 'on_consumption', {
        closingHour24: 26, // 02:00 — prohibited in Cat 2 under Section 6(5)
        sundayTradingRequested: false,
      });
      assert.equal(cat2.bylawCategory, 'CATEGORY_2', `${cat2Zone} must map to CATEGORY_2`);
      assert.equal(cat2.standardOpeningTime, '11:00');
      assert.equal(cat2.standardClosingTime, '00:00');
      assert.equal(cat2.extendedHoursEligible, false, `${cat2Zone} cannot extend on-consumption hours under Section 6(5)`);
      assert.equal(cat2.maxExtendedClosingTime, null);
      assert.equal(cat2.section6ExtendedHoursRequired, false);
      assert.equal(cat2.exceedsMaximumCeiling, true);
    }

    const cat3 = evaluateCoctTradingHours('GB1', 'on_consumption', {
      closingHour24: 28, // 04:00
      sundayTradingRequested: false,
    });
    assert.equal(cat3.bylawCategory, 'CATEGORY_3');
    assert.equal(cat3.standardClosingTime, '02:00');
    assert.equal(cat3.extendedHoursEligible, true);
    assert.equal(cat3.maxExtendedClosingTime, '04:00');
    assert.equal(cat3.section6ExtendedHoursRequired, true);
    assert.equal(cat3.exceedsMaximumCeiling, false);

    const cat4 = evaluateCoctTradingHours('GI1', 'on_consumption', {
      closingHour24: 26, // 02:00 standard
      sundayTradingRequested: false,
    });
    assert.equal(cat4.bylawCategory, 'CATEGORY_4');
    assert.equal(cat4.standardClosingTime, '02:00');
    assert.equal(cat4.extendedHoursEligible, true);
    assert.equal(cat4.maxExtendedClosingTime, '04:00');
    assert.equal(cat4.section6ExtendedHoursRequired, false);
  });

  it('applies Hotel / Casino Schedule row (11:00-02:00) for hotel_lounge in Category 1 and Category 2', () => {
    const sr1Hotel = evaluateLiquorCompliance({
      zoningCode: 'SR1',
      licenceType: 'on_consumption',
      venueSubtype: 'hotel_lounge',
      proposedTradingWindow: { closingHour24: 26, sundayTradingRequested: false },
    });
    assert.equal(sr1Hotel.tradingHours.bylawCategory, 'CATEGORY_1');
    assert.equal(sr1Hotel.tradingHours.standardOpeningTime, '11:00');
    assert.equal(sr1Hotel.tradingHours.standardClosingTime, '02:00');
    assert.equal(sr1Hotel.tradingHours.exceedsMaximumCeiling, false);

    const mu2Hotel = evaluateLiquorCompliance({
      zoningCode: 'MU2',
      licenceType: 'on_consumption',
      venueSubtype: 'hotel_lounge',
      proposedTradingWindow: { closingHour24: 26, sundayTradingRequested: false },
    });
    assert.equal(mu2Hotel.tradingHours.bylawCategory, 'CATEGORY_2');
    assert.equal(mu2Hotel.tradingHours.standardOpeningTime, '11:00');
    assert.equal(mu2Hotel.tradingHours.standardClosingTime, '02:00');
    assert.equal(mu2Hotel.tradingHours.exceedsMaximumCeiling, false);
  });

  it('enforces 09:00-18:00 off-consumption default (Section 5) and flags Section 6(6)(b) / 6(7) / 6(9)', () => {
    const standard = evaluateCoctTradingHours('GB1', 'off_consumption', {
      closingHour24: 18,
      sundayTradingRequested: false,
    });
    assert.equal(standard.standardOpeningTime, '09:00');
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
    assert.ok(extendedAndSunday.consentPrerequisites.some((p) => p.includes('Section 6(6)(b)')));
    assert.ok(extendedAndSunday.consentPrerequisites.some((p) => p.includes('Section 6(7)')));
    assert.ok(extendedAndSunday.consentPrerequisites.some((p) => p.includes('Section 6(9)')));

    const overCeiling = evaluateCoctTradingHours('GB1', 'off_consumption', {
      closingHour24: 21,
      sundayTradingRequested: false,
    });
    assert.equal(overCeiling.exceedsMaximumCeiling, true);
  });
});
