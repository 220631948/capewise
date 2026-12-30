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
  type RegulatoryStatus,
} from '@/services/permitwise/dms2015RulesMatrix';
import {
  computeStrRatesShock,
  screenStrCompliance,
} from '@/services/permitwise/strComplianceScreener';
import {
  evaluateStrHospitalityCompliance,
  type StrComplianceStatus,
} from '@/services/permitwise/StrHospitalityComplianceService';
import {
  buildStrScreenerPath,
  parseStrGuests,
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

const STATUS_TO_PATHWAY: Record<StrComplianceStatus, RegulatoryStatus | 'ZONING_UNAVAILABLE'> = {
  PERMITTED_PRIMARY: 'PRIMARY_RIGHT',
  PERMITTED_ADDITIONAL: 'ADDITIONAL_USE',
  CONSENT_USE_REQUIRED: 'CONSENT_REQUIRED',
  REZONING_OR_DEPARTURE_REQUIRED: 'REZONING_REQUIRED',
  PROHIBITED: 'REZONING_REQUIRED',
  ZONING_UNAVAILABLE: 'ZONING_UNAVAILABLE',
};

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

  it('classifies SR1 inputs accurately with DMS Item 24(a), 30-day rule, and plain-English citations', () => {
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
    assert.ok(bnb.safeHarborNotice.includes('MPBL Section 137'));

    // Exceeding 6 paying guests with only 2 rooms rejects Additional Use B&B under DMS Item 24(a)
    const exceedGuests = screenStrCompliance({
      zoneCode: 'SR1',
      guestRooms: 2,
      payingGuests: 7,
      residentOperator: true,
    });
    assert.strictEqual(exceedGuests.pathway, 'CONSENT_REQUIRED');
    assert.strictEqual(exceedGuests.canonicalUseName, 'Guest house');
    assert.strictEqual(exceedGuests.applicationType, 'Section 42(i) Consent Use');
    assert.strictEqual(exceedGuests.statutoryCitation, 'CoCT MPBL Item 21(c)');
    assert.ok(
      exceedGuests.conditions.some((c) => c.includes('DMS Item 24(a)') && c.includes('6 paying guests')),
      'Must cite DMS Item 24(a) 6 paying guests cap'
    );
    assert.ok(
      exceedGuests.conditions.some((c) => c.includes('30 consecutive days')),
      'Must cite 30-consecutive-day transient-guest rule'
    );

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

    // > 6 rooms on SR1 stays Consent Use (Guest house) with explicit town-planner scale confirmation (no fabricated 6-room statutory cutoff)
    const scaleConfirm = screenStrCompliance({
      zoneCode: 'SR1',
      guestRooms: 7,
      residentOperator: true,
    });
    assert.strictEqual(scaleConfirm.pathway, 'CONSENT_REQUIRED');
    assert.strictEqual(scaleConfirm.canonicalUseName, 'Guest house');
    assert.strictEqual(scaleConfirm.applicationType, 'Section 42(i) Consent Use');
    assert.strictEqual(scaleConfirm.statutoryCitation, 'CoCT MPBL Item 21(c)');
    assert.ok(
      scaleConfirm.conditions.some((c) => /town[- ]planner/i.test(c)),
      'Must flag town-planner scale confirmation for > 6 rooms'
    );

    for (const res of [bnb, exceedGuests, consentByRooms, consentNonResident, scaleConfirm]) {
      const combined = [
        res.pathwayLabel,
        res.statutoryCitation,
        res.applicationType ?? '',
        res.summary,
        res.safeHarborNotice,
        ...res.conditions,
      ].join(' ');
      assert.ok(!combined.includes('§'), `Plain-English citation violated in: ${combined}`);
    }
  });

  it('fails closed to ZONING_UNAVAILABLE on empty or unrecognized zoneCode instead of defaulting to SR1', () => {
    for (const badZone of ['', '   ', 'UNKNOWN_ZONE_99']) {
      const res = screenStrCompliance({
        zoneCode: badZone,
        guestRooms: 2,
        payingGuests: 4,
        residentOperator: true,
      });
      assert.strictEqual(res.pathway, 'ZONING_UNAVAILABLE', `Expected ZONING_UNAVAILABLE for "${badZone}"`);
      assert.strictEqual(res.parking, null);
      assert.notStrictEqual(res.zoneCode, 'SR1');
    }
  });

  it('maintains 100% parity with evaluateStrHospitalityCompliance across all 22+ DMS 2015 zones and never returns PRIMARY for GR3-GR6 or LB1-LB2', () => {
    const allZones = Object.keys(DMS_2015_RULES_MATRIX);
    assert.ok(allZones.length >= 22, `Expected at least 22 zones, got ${allZones.length}`);

    const nonPrimaryZones = new Set(['GR3', 'GR4', 'GR5', 'GR6', 'LB1', 'LB2']);
    const scenarios = [
      { guestRooms: 2, payingGuests: 4, residentOperator: true },
      { guestRooms: 2, payingGuests: 7, residentOperator: true },
      { guestRooms: 4, payingGuests: 8, residentOperator: false },
      { guestRooms: 8, payingGuests: 16, residentOperator: false },
    ];

    for (const zoneCode of allZones) {
      for (const s of scenarios) {
        const screenerRes = screenStrCompliance({
          zoneCode,
          guestRooms: s.guestRooms,
          payingGuests: s.payingGuests,
          residentOperator: s.residentOperator,
        });
        const engineRes = evaluateStrHospitalityCompliance({
          zoningCode: zoneCode,
          guestBedrooms: s.guestRooms,
          payingGuests: s.payingGuests,
          residentOperator: s.residentOperator,
          parkingZone: 'Standard',
        });

        assert.strictEqual(
          screenerRes.pathway,
          STATUS_TO_PATHWAY[engineRes.status],
          `Parity mismatch on ${zoneCode} (${JSON.stringify(s)}): screener=${screenerRes.pathway}, engine=${engineRes.status}`
        );

        if (nonPrimaryZones.has(zoneCode)) {
          assert.notStrictEqual(
            screenerRes.pathway,
            'PRIMARY_RIGHT',
            `Zone ${zoneCode} must never return PRIMARY_RIGHT`
          );
          assert.notStrictEqual(
            engineRes.status,
            'PERMITTED_PRIMARY',
            `Zone ${zoneCode} must never return PERMITTED_PRIMARY`
          );
        }
      }
    }
  });

  it('screens non-SR1 zones from DMS_2015_RULES_MATRIX accurately', () => {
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
    assert.strictEqual(gr2Large.statutoryCitation, 'CoCT MPBL Item 40(c)');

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
    assert.strictEqual(parseStrGuests('7'), 7);
    assert.strictEqual(parseStrGuests('0'), undefined);
    assert.strictEqual(parseStrGuests('999'), undefined);
    assert.strictEqual(parseStrResident('1'), true);
    assert.strictEqual(parseStrResident('false'), false);
    assert.strictEqual(parseStrResident('maybe'), undefined);
    assert.strictEqual(parseStrZone('sr1'), 'SR1');
    assert.strictEqual(parseStrZone('GR2: Flats'), 'GR2');
    assert.strictEqual(parseStrZone('bad zone!@#'), undefined);

    const path = buildStrScreenerPath({
      val: 5_000_000,
      rooms: 4,
      guests: 8,
      resident: false,
      zone: 'SR1',
      erf: '1234',
      suburb: 'Sea Point',
    });
    assert.strictEqual(
      path,
      '/str-screener?val=5000000&rooms=4&guests=8&resident=0&zone=SR1&erf=1234&suburb=Sea+Point'
    );
  });

  it('preserves mandatory compliance flags as false', () => {
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    assert.strictEqual(ANNEXURE6_FIXED_UTILITIES_VERIFIED, false);
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);
  });
});
