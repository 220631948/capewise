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

  it('classifies SR1 inputs into ADDITIONAL_USE, CONSENT_REQUIRED, and REZONING_REQUIRED with plain-English citations', () => {
    const bnb = screenStrCompliance({ zoneCode: 'SR1', guestRooms: 2, residentOperator: true });
    assert.strictEqual(bnb.pathway, 'ADDITIONAL_USE');
    assert.strictEqual(bnb.canonicalUseName, 'Bed and breakfast establishment');
    assert.strictEqual(bnb.statutoryCitation, 'CoCT MPBL Item 21(b)');
    assert.ok(bnb.conditions.some((c) => c.includes('6 paying guests')));
    assert.strictEqual(bnb.disclaimer, STATUTORY_DISCLAIMER);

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

    const rezoning = screenStrCompliance({
      zoneCode: 'SR1',
      guestRooms: 7,
      residentOperator: true,
    });
    assert.strictEqual(rezoning.pathway, 'REZONING_REQUIRED');
    assert.strictEqual(rezoning.applicationType, 'Section 42(a) Rezoning Application');
    assert.strictEqual(rezoning.statutoryCitation, 'CoCT MPBL Section 42(a)');

    for (const res of [bnb, consentByRooms, consentNonResident, rezoning]) {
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

  it('screens non-SR1 zones from DMS_2015_RULES_MATRIX accurately', () => {
    const gb4 = screenStrCompliance({ zoneCode: 'GB4', guestRooms: 8, residentOperator: false });
    assert.strictEqual(gb4.pathway, 'PRIMARY_RIGHT');

    const gr2Primary = screenStrCompliance({
      zoneCode: 'GR2',
      guestRooms: 4,
      residentOperator: false,
    });
    assert.strictEqual(gr2Primary.pathway, 'PRIMARY_RIGHT');

    const sr2Consent = screenStrCompliance({
      zoneCode: 'SR2',
      guestRooms: 4,
      residentOperator: false,
    });
    assert.strictEqual(sr2Consent.pathway, 'CONSENT_REQUIRED');

    const sr2Rezone = screenStrCompliance({
      zoneCode: 'SR2',
      guestRooms: 8,
      residentOperator: false,
    });
    assert.strictEqual(sr2Rezone.pathway, 'REZONING_REQUIRED');

    const gi1 = screenStrCompliance({ zoneCode: 'GI1', guestRooms: 2, residentOperator: false });
    assert.strictEqual(gi1.pathway, 'REZONING_REQUIRED');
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
