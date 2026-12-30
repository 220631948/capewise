/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/strComplianceScreener.unit.test.ts
 * PURPOSE:
 *   Unit tests for Airbnb/STR INTENT_MAPPINGS aliases, deterministic DMS 2015
 *   STR compliance screening, FY2026/27 residential-to-commercial rates shock
 *   computation, and /str-screener URL query parameter helpers.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DMS_2015_RULES_MATRIX,
  STATUTORY_DISCLAIMER,
  resolveStatutoryUseName,
} from '@/services/permitwise/dms2015RulesMatrix';
import {
  computeStrRatesShock,
  screenStrCompliance,
} from '@/services/permitwise/strComplianceScreener';
import {
  buildStrScreenerPath,
  parseStrResident,
  parseStrRooms,
  parseStrValuation,
  parseStrZone,
} from '@/utils/strScreenerUrl';
import {
  ANNEXURE6_FIXED_UTILITIES_VERIFIED,
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';

describe('STR Compliance Screener, INTENT_MAPPINGS & URL Helpers', () => {
  it('resolves Airbnb and short-term rental aliases to canonical accommodation uses without false collisions', () => {
    for (const query of [
      'airbnb',
      'Airbnb listing',
      'short-term rental',
      'short term rental',
      'holiday letting',
      'str',
      'Cape Town STR',
    ]) {
      const resolved = resolveStatutoryUseName(query);
      assert.strictEqual(
        resolved,
        'Guest house',
        `Expected "${query}" to resolve to Guest house, got ${String(resolved)}`
      );
    }

    // Ensure short acronym "str" does not hijack unrelated words containing "str"
    assert.strictEqual(resolveStatutoryUseName('industry'), 'Industry');
    assert.strictEqual(resolveStatutoryUseName('industrial'), 'Industry');
    assert.strictEqual(resolveStatutoryUseName('bistro'), 'Restaurant');
    assert.strictEqual(resolveStatutoryUseName('instruction'), 'Place of instruction');
  });

  it('classifies SR1 inputs into ADDITIONAL_USE and CONSENT_REQUIRED with DMS Item 24(a) limits and plain-English citations', () => {
    const bnb = screenStrCompliance({
      zoneCode: 'SR1',
      guestRooms: 2,
      payingGuests: 4,
      residentOperator: true,
    });
    assert.strictEqual(bnb.pathway, 'ADDITIONAL_USE');
    assert.strictEqual(bnb.canonicalUseName, 'Bed and breakfast establishment');
    assert.strictEqual(bnb.statutoryCitation, 'CoCT MPBL Item 21(b)');
    assert.ok(bnb.conditions.some((c) => c.includes('6 paying guests')));
    assert.ok(bnb.conditions.some((c) => c.includes('30 consecutive days')));
    assert.strictEqual(bnb.disclaimer, STATUTORY_DISCLAIMER);

    // 3 rooms + 7 paying guests exceeds DMS Item 24(a) 6-guest cap -> CONSENT_REQUIRED
    const consentByPayingGuests = screenStrCompliance({
      zoneCode: 'SR1',
      guestRooms: 3,
      payingGuests: 7,
      residentOperator: true,
    });
    assert.strictEqual(consentByPayingGuests.pathway, 'CONSENT_REQUIRED');
    assert.strictEqual(consentByPayingGuests.canonicalUseName, 'Guest house');
    assert.strictEqual(consentByPayingGuests.applicationType, 'Section 42(i) Consent Use');
    assert.strictEqual(consentByPayingGuests.statutoryCitation, 'CoCT MPBL Item 21(c)');
    assert.ok(consentByPayingGuests.summary.includes('Item 24(a)'));
    assert.ok(consentByPayingGuests.summary.includes('6 paying guests'));

    const consentByRooms = screenStrCompliance({
      zoneCode: 'SR1',
      guestRooms: 4,
      residentOperator: true,
    });
    assert.strictEqual(consentByRooms.pathway, 'CONSENT_REQUIRED');
    assert.strictEqual(consentByRooms.canonicalUseName, 'Guest house');
    assert.strictEqual(consentByRooms.applicationType, 'Section 42(i) Consent Use');
    assert.strictEqual(consentByRooms.statutoryCitation, 'CoCT MPBL Item 21(c)');

    const consentNonResident = screenStrCompliance({
      zoneCode: 'SR1',
      guestRooms: 2,
      residentOperator: false,
    });
    assert.strictEqual(consentNonResident.pathway, 'CONSENT_REQUIRED');
    assert.strictEqual(consentNonResident.applicationType, 'Section 42(i) Consent Use');

    // >6 rooms on SR1: no fixed 6-room statutory Guest house ceiling in DMS Schedule 3
    const largeGuestHouse = screenStrCompliance({
      zoneCode: 'SR1',
      guestRooms: 7,
      residentOperator: true,
    });
    assert.strictEqual(largeGuestHouse.pathway, 'CONSENT_REQUIRED');
    assert.strictEqual(largeGuestHouse.canonicalUseName, 'Guest house');
    assert.strictEqual(largeGuestHouse.statutoryCitation, 'CoCT MPBL Item 21(c)');
    assert.strictEqual(largeGuestHouse.maxGuestRoomsForPathway, null);
    assert.ok(largeGuestHouse.summary.includes('no fixed 6-room statutory ceiling'));

    for (const res of [
      bnb,
      consentByPayingGuests,
      consentByRooms,
      consentNonResident,
      largeGuestHouse,
    ]) {
      const combined = [
        res.pathwayLabel,
        res.statutoryCitation,
        res.applicationType ?? '',
        res.summary,
        ...res.conditions,
      ].join(' ');
      assert.ok(!combined.includes('§'), `Plain-English citation violated in: ${combined}`);
    }
  });

  it('fails closed to ZONING_UNAVAILABLE when zoneCode is blank or unrecognized (never defaulting to SR1)', () => {
    for (const invalidZone of ['', '   ', 'UNRECOGNIZED_ZONE_99']) {
      const res = screenStrCompliance({
        zoneCode: invalidZone,
        guestRooms: 2,
        residentOperator: true,
      });
      assert.strictEqual(res.pathway, 'ZONING_UNAVAILABLE');
      assert.strictEqual(res.zoneCode, 'ZONING_UNAVAILABLE');
      assert.strictEqual(res.applicationType, null);
      assert.strictEqual(res.maxGuestRoomsForPathway, null);
      assert.strictEqual(res.disclaimer, STATUTORY_DISCLAIMER);
    }
  });

  it('returns CONSENT_REQUIRED (not PRIMARY_RIGHT) for GR3-GR6 and LB1-LB2 and screens non-SR1 zones accurately', () => {
    for (const zoneCode of ['GR3', 'GR4', 'GR5', 'GR6']) {
      const res = screenStrCompliance({ zoneCode, guestRooms: 4, residentOperator: false });
      assert.strictEqual(
        res.pathway,
        'CONSENT_REQUIRED',
        `Expected ${zoneCode} to require consent use, got ${res.pathway}`
      );
      assert.strictEqual(res.statutoryCitation, 'CoCT MPBL Item 40(c)');
    }

    const lb1 = screenStrCompliance({ zoneCode: 'LB1', guestRooms: 4, residentOperator: false });
    assert.strictEqual(lb1.pathway, 'CONSENT_REQUIRED');
    assert.strictEqual(lb1.statutoryCitation, 'CoCT MPBL Item 50(c)');

    const lb2 = screenStrCompliance({ zoneCode: 'LB2', guestRooms: 4, residentOperator: false });
    assert.strictEqual(lb2.pathway, 'CONSENT_REQUIRED');
    assert.strictEqual(lb2.statutoryCitation, 'CoCT MPBL Item 55(c)');

    const gb2 = screenStrCompliance({ zoneCode: 'GB2', guestRooms: 4, residentOperator: false });
    assert.strictEqual(gb2.pathway, 'PRIMARY_RIGHT');
    assert.strictEqual(gb2.statutoryCitation, 'CoCT MPBL Item 59(a)');

    const gb4 = screenStrCompliance({ zoneCode: 'GB4', guestRooms: 8, residentOperator: false });
    assert.strictEqual(gb4.pathway, 'PRIMARY_RIGHT');
    assert.strictEqual(gb4.statutoryCitation, 'CoCT MPBL Item 59(a)');

    const gr2Consent = screenStrCompliance({
      zoneCode: 'GR2',
      guestRooms: 4,
      residentOperator: false,
    });
    assert.strictEqual(gr2Consent.pathway, 'CONSENT_REQUIRED');
    assert.strictEqual(gr2Consent.statutoryCitation, 'CoCT MPBL Item 40(c)');

    const gr2Large = screenStrCompliance({
      zoneCode: 'GR2',
      guestRooms: 8,
      residentOperator: false,
    });
    assert.strictEqual(gr2Large.pathway, 'CONSENT_REQUIRED');
    assert.strictEqual(gr2Large.maxGuestRoomsForPathway, null);
    assert.ok(gr2Large.summary.includes('no fixed 6-room statutory ceiling'));

    const gi1 = screenStrCompliance({ zoneCode: 'GI1', guestRooms: 2, residentOperator: false });
    assert.strictEqual(gi1.pathway, 'REZONING_REQUIRED');
  });

  it('verifies all 22 covered DMS_2015_RULES_MATRIX zones cite verified DMS Schedule 3 use-list Item numbers', () => {
    const expectedItems: Record<string, number> = {
      SR1: 21,
      SR2: 26,
      GR1: 34,
      GR2: 40,
      GR3: 40,
      GR4: 40,
      GR5: 40,
      GR6: 40,
      LB1: 50,
      LB2: 55,
      GB1: 59,
      GB2: 59,
      GB3: 59,
      GB4: 59,
      GB5: 59,
      GB6: 59,
      GB7: 59,
      MU1: 63,
      MU2: 63,
      MU3: 63,
      GI1: 67,
      GI2: 67,
    };

    for (const [zoneCode, expectedItem] of Object.entries(expectedItems)) {
      const zone = DMS_2015_RULES_MATRIX[zoneCode];
      assert.ok(zone, `Missing zone ${zoneCode} in DMS_2015_RULES_MATRIX`);

      const checks: Array<[string, string, typeof zone.primaryUses]> = [
        ['primaryUses', 'a', zone.primaryUses],
        ['additionalUses', 'b', zone.additionalUses],
        ['consentUses', 'c', zone.consentUses],
      ];

      for (const [listName, letter, uses] of checks) {
        for (const use of uses) {
          const expectedPrefix = `CoCT MPBL Item ${expectedItem}(${letter})`;
          assert.ok(
            use.sectionReference?.startsWith(expectedPrefix),
            `${zoneCode}.${listName} "${use.useName}" cited "${use.sectionReference}", expected prefix "${expectedPrefix}"`
          );
        }
      }
    }
  });

  it('computes exact FY2026/27 residential-to-commercial rates shock via computeCoctRates()', () => {
    const shock5m = computeStrRatesShock(5_000_000);
    assert.strictEqual(shock5m.residential.annualRatesZar, 30_704);
    assert.strictEqual(shock5m.commercial.annualRatesZar, 84_550);
    assert.strictEqual(shock5m.annualDeltaZar, 53_846);
    assert.strictEqual(shock5m.monthlyDeltaZar, 4_487);
    assert.strictEqual(shock5m.residentialExemptionLostZar, 620_000);
    assert.strictEqual(shock5m.baseFactorRatio, 2.41);
    assert.strictEqual(shock5m.effectiveMultiplier, 2.75);
    assert.ok(shock5m.disclaimers.some((d) => d.includes('0% VAT')));
    assert.ok(shock5m.disclaimers.some((d) => d.includes('FY2026/27')));

    const shock10m = computeStrRatesShock(10_000_000);
    assert.strictEqual(shock10m.residentialExemptionLostZar, 0);
    assert.strictEqual(shock10m.residential.annualRatesZar, 70_100);
    assert.strictEqual(shock10m.commercial.annualRatesZar, 169_100);
    assert.strictEqual(shock10m.annualDeltaZar, 99_000);
  });

  it('parses and builds shareable /str-screener URL query parameters safely', () => {
    assert.strictEqual(parseStrValuation('5000000'), 5_000_000);
    assert.strictEqual(parseStrValuation('-100'), undefined);
    assert.strictEqual(parseStrRooms('4'), 4);
    assert.strictEqual(parseStrRooms('0'), undefined);
    assert.strictEqual(parseStrRooms('99'), undefined);
    assert.strictEqual(parseStrResident('1'), true);
    assert.strictEqual(parseStrResident('false'), false);
    assert.strictEqual(parseStrResident('maybe'), undefined);
    assert.strictEqual(parseStrZone('sr1'), 'SR1');
    assert.strictEqual(parseStrZone('GR2: Flats'), 'GR2');
    assert.strictEqual(parseStrZone('bad zone!@#'), undefined);

    const path = buildStrScreenerPath({
      val: 5_000_000,
      rooms: 4,
      resident: false,
      zone: 'SR1',
      erf: '1234',
      suburb: 'Sea Point',
    });
    assert.strictEqual(
      path,
      '/str-screener?val=5000000&rooms=4&resident=0&zone=SR1&erf=1234&suburb=Sea+Point'
    );
  });

  it('preserves mandatory compliance flags as false', () => {
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    assert.strictEqual(ANNEXURE6_FIXED_UTILITIES_VERIFIED, false);
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);
  });
});
