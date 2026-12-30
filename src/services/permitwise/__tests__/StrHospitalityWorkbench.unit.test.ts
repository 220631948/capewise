/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/StrHospitalityWorkbench.unit.test.ts
 * PURPOSE:
 *   Comprehensive deterministic unit & contract test suite for the CapeWise
 *   Short-Term Rental (STR) Compliance, Commercial Rates Delta, Seasonal Yield,
 *   and Tier 2 Sealed Dossier Appendix workbench.
 *
 * RESPONSIBILITIES:
 *   - Verify zero classification conflicts between dms2015RulesMatrix.ts and
 *     ZoningEnvelopeMassingService.ts across all supported base zones (SR1,
 *     SR2, GR1-GR6, LB1-LB2, GB1-GB7, MU1-MU3, GI1-GI2).
 *   - Verify SR1 Bed & Breakfast moved out of primaryUses into additionalUses.
 *   - Verify STR intent synonyms (airbnb, short-term rental, holiday let,
 *     serviced apartment, self-catering) resolve to Bed and breakfast
 *     establishment, Guest house, and Hotel.
 *   - Verify DMS Item 137 per-guest-room parking across Standard, PT1, PT2
 *     and fail-closed ZONING_UNAVAILABLE on empty/unknown zoning.
 *   - Verify computeStrRatesReclassificationDelta(5_000_000) reproduces exact
 *     FY2026/27 Residential (R30,704), Commercial (R84,550), Delta (R53,846),
 *     2.75x multiplier, and FY2025 baseline.
 *   - Verify fail-closed seasonal yield calculator (INPUTS_REQUIRED until valid
 *     ADR & occupancy entered; separate Residential and Commercial net yields).
 *   - Verify Tier 2 sealed dossier with optional STR appendix generates valid
 *     PDF bytes via buildDossierPdfFromPayload, binds to ReportSealEngine, and
 *     emits zero governance markers or PII.
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test discovered by npm run test:discover.
 * ============================================================
 */

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  DMS_2015_RULES_MATRIX,
  getDmsZoningRules,
  isStrHospitalityQuery,
  matchHospitalityIntents,
  matchLandUseIntent,
} from '@/services/permitwise/dms2015RulesMatrix.ts';
import {
  DMS_ZONING_DATABASE,
  getDmsZoningParams,
} from '@/services/ZoningEnvelopeMassingService.ts';
import { DevelopmentRightsService } from '@/services/planning/DevelopmentRightsService.ts';
import {
  STR_STATUTORY_SAFE_HARBOR_NOTICE,
  evaluateStrHospitalityCompliance,
} from '@/services/permitwise/StrHospitalityComplianceService.ts';
import { computeStrRatesReclassificationDelta } from '@/services/municipalRatesService.ts';
import { calculateStrSeasonalYield } from '@/services/strYieldService.ts';
import { FeasibilityDossierService } from '@/services/permitwise/FeasibilityDossierService.ts';
import { buildDossierPdfFromPayload } from '@/services/dossierPdfService.ts';
import { createReportSealRecordWithArtifact } from '@/services/reports/ReportSealEngine.ts';
import type { ErfRecord } from '@/types/spatial.ts';

console.log('--- Running STR Hospitality Workbench Unit & Contract Tests ---');

async function runTests() {
  // 1. Reconciled SR1 & zero conflicts across all shared base zones
  {
    const sr1Massing = getDmsZoningParams('SR1');
    assert.ok(
      !sr1Massing.primaryUses.some((u) => /bed\s*(&|and)\s*breakfast/i.test(u)),
      'SR1 primaryUses in ZoningEnvelopeMassingService must NOT contain Bed & Breakfast'
    );
    assert.ok(
      (sr1Massing.additionalUses ?? []).some((u) => /bed and breakfast/i.test(u)),
      'SR1 additionalUses in ZoningEnvelopeMassingService must include Bed and breakfast establishment'
    );

    const sr1Matrix = getDmsZoningRules('SR1');
    assert.ok(
      !sr1Matrix.primaryUses.some((u) => /bed\s*(&|and)\s*breakfast/i.test(u.useName)),
      'SR1 primaryUses in dms2015RulesMatrix must NOT contain Bed & Breakfast'
    );
    assert.ok(
      sr1Matrix.additionalUses.some((u) => /bed and breakfast/i.test(u.useName)),
      'SR1 additionalUses in dms2015RulesMatrix must include Bed and breakfast establishment'
    );

    const requiredZones = [
      'SR1', 'SR2',
      'GR1', 'GR2', 'GR3', 'GR4', 'GR5', 'GR6',
      'LB1', 'LB2',
      'GB1', 'GB2', 'GB3', 'GB4', 'GB5', 'GB6', 'GB7',
      'MU1', 'MU2', 'MU3',
      'GI1', 'GI2',
    ];
    for (const code of requiredZones) {
      assert.ok(
        DMS_2015_RULES_MATRIX[code],
        `DMS_2015_RULES_MATRIX missing required base zone ${code}`
      );
      assert.strictEqual(
        getDmsZoningRules(code).code,
        code,
        `getDmsZoningRules(${code}) should return exact zone ${code}`
      );
    }

    // Zero classification conflicts across all overlapping zones between DMS_ZONING_DATABASE and DMS_2015_RULES_MATRIX
    const hospitalityNames = ['Bed and breakfast establishment', 'Guest house', 'Hotel'];
    for (const code of Object.keys(DMS_ZONING_DATABASE)) {
      const matrixZone = DMS_2015_RULES_MATRIX[code];
      if (!matrixZone) continue;
      const massingZone = DMS_ZONING_DATABASE[code];

      for (const hUse of hospitalityNames) {
        const lower = hUse.toLowerCase();
        const inMatrixPrimary = matrixZone.primaryUses.some((u) => u.useName.toLowerCase() === lower);
        const inMatrixAdditional = matrixZone.additionalUses.some((u) => u.useName.toLowerCase() === lower);
        const inMatrixConsent = matrixZone.consentUses.some((u) => u.useName.toLowerCase() === lower);

        const inMassingPrimary = massingZone.primaryUses.some((u) => u.toLowerCase() === lower);
        const inMassingAdditional = (massingZone.additionalUses ?? []).some((u) => u.toLowerCase() === lower);
        const inMassingConsent = massingZone.consentUses.some((u) => u.toLowerCase() === lower);

        if (inMassingPrimary) {
          assert.ok(
            inMatrixPrimary,
            `Conflict on ${code}: "${hUse}" is primary in ZoningEnvelopeMassingService but not primary in dms2015RulesMatrix`
          );
        }
        if (inMassingAdditional) {
          assert.ok(
            inMatrixAdditional,
            `Conflict on ${code}: "${hUse}" is additional in ZoningEnvelopeMassingService but not additional in dms2015RulesMatrix`
          );
        }
        if (inMassingConsent) {
          assert.ok(
            inMatrixConsent,
            `Conflict on ${code}: "${hUse}" is consent in ZoningEnvelopeMassingService but not consent in dms2015RulesMatrix`
          );
        }
      }
    }
    console.log('PASS: SR1 reconciliation & zero conflicts across all base zones');
  }

  // 2. STR intent synonyms resolve to Bed and breakfast establishment, Guest house, and Hotel
  {
    const synonyms = [
      'airbnb',
      'short-term rental',
      'short term rental',
      'holiday let',
      'serviced apartment',
      'self-catering',
    ];
    for (const query of synonyms) {
      assert.strictEqual(
        isStrHospitalityQuery(query),
        true,
        `Expected isStrHospitalityQuery("${query}") to be true`
      );
      const primaryMatch = matchLandUseIntent(query, 'SR1');
      assert.ok(primaryMatch !== null, `matchLandUseIntent("${query}", "SR1") should match`);

      const allHospitality = matchHospitalityIntents(query, 'SR1');
      const resolvedNames = allHospitality.map((m) => m.statutoryUseName);
      assert.deepStrictEqual(
        resolvedNames,
        ['Bed and breakfast establishment', 'Guest house', 'Hotel'],
        `Query "${query}" should resolve all 3 statutory hospitality uses`
      );
      assert.strictEqual(allHospitality[0].regulatoryStatus, 'ADDITIONAL_USE');
      assert.strictEqual(allHospitality[1].regulatoryStatus, 'CONSENT_REQUIRED');
      assert.strictEqual(allHospitality[2].regulatoryStatus, 'REZONING_REQUIRED');
    }

    const matrixViewSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/planning/permitwise/PermitRightsMatrixView.tsx'),
      'utf8'
    );
    assert.ok(
      matrixViewSrc.includes('Unlock Full Land Use & Consent Matrix') &&
        matrixViewSrc.includes('filteredPrimary.slice(0, 3)'),
      'PermitRightsMatrixView must preserve the guest paywall for additional/consent uses'
    );
    console.log('PASS: STR intent synonyms & PermitRightsMatrixView guest paywall preserved');
  }

  // 3. Deterministic STR Compliance + DMS Item 137 Parking + Fail-closed ZONING_UNAVAILABLE
  {
    for (const badZone of [null, undefined, '', 'UNKNOWN_ZONE_99']) {
      const failRes = evaluateStrHospitalityCompliance({
        zoningCode: badZone,
        guestBedrooms: 3,
        payingGuests: 6,
        residentOperator: true,
        parkingZone: 'Standard',
      });
      assert.strictEqual(failRes.status, 'ZONING_UNAVAILABLE');
      assert.strictEqual(failRes.parking, null);
      assert.strictEqual(failRes.applicableUseCategory, 'None');
    }

    // SR1 B&B (<= 3 guest bedrooms, <= 6 guests, resident owner) -> PERMITTED_ADDITIONAL
    const sr1Bnb = evaluateStrHospitalityCompliance({
      zoningCode: 'SR1',
      guestBedrooms: 3,
      payingGuests: 6,
      residentOperator: true,
      parkingZone: 'Standard',
    });
    assert.strictEqual(sr1Bnb.status, 'PERMITTED_ADDITIONAL');
    assert.strictEqual(sr1Bnb.applicableUseCategory, 'Bed and breakfast establishment');
    assert.ok(sr1Bnb.parking !== null);
    assert.strictEqual(sr1Bnb.parking!.totalBaysRequired, 5); // 2 dwelling + 3 guest

    // SR1 Guest House (> 3 rooms or non-resident) -> CONSENT_USE_REQUIRED (Section 42(i))
    const sr1GuestHouse = evaluateStrHospitalityCompliance({
      zoningCode: 'SR1',
      guestBedrooms: 6,
      payingGuests: 12,
      residentOperator: false,
      parkingZone: 'PT1',
    });
    assert.strictEqual(sr1GuestHouse.status, 'CONSENT_USE_REQUIRED');
    assert.strictEqual(sr1GuestHouse.applicableUseCategory, 'Guest house');
    assert.ok(sr1GuestHouse.requiredApplication.includes('42(i)'));
    assert.strictEqual(sr1GuestHouse.parking!.ratioPerGuestRoom, 1.0);
    assert.strictEqual(sr1GuestHouse.parking!.totalBaysRequired, 6); // ceil(6 * 1.0) = 6 under DMS Item 137 PT1
    assert.ok(sr1GuestHouse.summary.includes('no fixed 6-room statutory ceiling'));

    // Safe-harbor notice cites MPBL Section 137 (not Section 13) and preserves PPA Section 41
    assert.ok(STR_STATUTORY_SAFE_HARBOR_NOTICE.includes('MPBL Section 137 zoning certificate'));
    assert.ok(!STR_STATUTORY_SAFE_HARBOR_NOTICE.includes('Section 13 zoning certificate'));
    assert.ok(STR_STATUTORY_SAFE_HARBOR_NOTICE.includes('Section 41 of the Planning Profession Act 36 of 2002'));

    // GR3-GR6 Hotel consent (> 6 bedrooms) cites Item 40(c), never hardcoded Item 41(c)
    for (const grZone of ['GR3', 'GR4', 'GR5', 'GR6']) {
      const grHotel = evaluateStrHospitalityCompliance({
        zoningCode: grZone,
        guestBedrooms: 10,
        payingGuests: 20,
        residentOperator: false,
        parkingZone: 'Standard',
      });
      assert.strictEqual(grHotel.status, 'CONSENT_USE_REQUIRED');
      assert.strictEqual(grHotel.applicableUseCategory, 'Hotel');
      assert.strictEqual(grHotel.policyReference, 'CoCT MPBL Item 40(c)');
      assert.ok(!grHotel.summary.includes('Item 41(c)'));
    }

    // DMS Item 137 hospitality parking ratios: PT1 B&B/Guest house (1.0/room) & Standard/PT1 Hotel (0.75/0.5 + 20/10 per 100 m2 public-room GLA)
    const pt1BnbParking = DevelopmentRightsService.calculateHospitalityParking({
      useCategory: 'BED_AND_BREAKFAST',
      guestRooms: 3,
      parkingZone: 'PT1',
      residentOperator: true,
    });
    assert.strictEqual(pt1BnbParking.ratioPerGuestRoom, 1.0);
    assert.strictEqual(pt1BnbParking.guestRoomBays, 3);
    assert.strictEqual(pt1BnbParking.operatorDwellingBays, 1);
    assert.strictEqual(pt1BnbParking.totalBaysRequired, 4);

    const stdHotelParking = DevelopmentRightsService.calculateHospitalityParking({
      useCategory: 'HOTEL',
      guestRooms: 10,
      parkingZone: 'Standard',
      publicRoomGlaSqm: 100,
    });
    assert.strictEqual(stdHotelParking.ratioPerGuestRoom, 0.75);
    assert.strictEqual(stdHotelParking.guestRoomBays, 8); // ceil(10 * 0.75) = 8
    assert.strictEqual(stdHotelParking.publicRoomRatioPer100Sqm, 20);
    assert.strictEqual(stdHotelParking.publicRoomBays, 20); // (100 / 100) * 20 = 20
    assert.strictEqual(stdHotelParking.totalBaysRequired, 28);

    const pt1HotelParking = DevelopmentRightsService.calculateHospitalityParking({
      useCategory: 'HOTEL',
      guestRooms: 10,
      parkingZone: 'PT1',
      publicRoomGlaSqm: 150,
    });
    assert.strictEqual(pt1HotelParking.ratioPerGuestRoom, 0.5);
    assert.strictEqual(pt1HotelParking.guestRoomBays, 5); // ceil(10 * 0.5) = 5
    assert.strictEqual(pt1HotelParking.publicRoomRatioPer100Sqm, 10);
    assert.strictEqual(pt1HotelParking.publicRoomBays, 15); // (150 / 100) * 10 = 15
    assert.strictEqual(pt1HotelParking.totalBaysRequired, 20);

    // PT2 parking area -> 0 minimum off-street bays
    const pt2Parking = DevelopmentRightsService.calculateHospitalityParking({
      useCategory: 'GUEST_HOUSE',
      guestRooms: 6,
      parkingZone: 'PT2',
    });
    assert.strictEqual(pt2Parking.totalBaysRequired, 0);

    // GB2 Hotel -> PERMITTED_PRIMARY
    const gb2Hotel = evaluateStrHospitalityCompliance({
      zoningCode: 'GB2',
      guestBedrooms: 15,
      payingGuests: 30,
      residentOperator: false,
      parkingZone: 'Standard',
    });
    assert.strictEqual(gb2Hotel.status, 'PERMITTED_PRIMARY');
    assert.strictEqual(gb2Hotel.applicableUseCategory, 'Hotel');
    assert.strictEqual(gb2Hotel.policyReference, 'CoCT MPBL Item 59(a)');
    console.log('PASS: Deterministic STR compliance, DMS Item 137 parking (Standard/PT1/PT2), and fail-closed ZONING_UNAVAILABLE');
  }

  // 4. Canonical FY2026/27 Residential vs Commercial Rates Reclassification Delta
  {
    const delta5m = computeStrRatesReclassificationDelta(5_000_000);
    assert.strictEqual(delta5m.fy2026_27.residential.annualRatesZar, 30_704);
    assert.strictEqual(delta5m.fy2026_27.commercial.annualRatesZar, 84_550);
    assert.strictEqual(delta5m.fy2026_27.annualDeltaZar, 53_846);
    assert.strictEqual(delta5m.fy2026_27.rateMultiplier, 2.75);
    assert.ok(delta5m.fy2025Baseline.annualDeltaZar > 0);
    assert.ok(delta5m.notices.some((d) => d.includes('SAPOA')));
    assert.ok(delta5m.notices.some((d) => d.includes('FY2026/27')));
    console.log('PASS: computeStrRatesReclassificationDelta(5_000_000) exact R30,704 vs R84,550 (R53,846 delta, 2.75x)');
  }

  // 5. Fail-closed Seasonal Hospitality Yield Underwriting
  {
    const missing = calculateStrSeasonalYield({
      marketValueZar: 5_000_000,
      nightlyAdrZar: null,
      peakOccupancyPct: null,
      shoulderOccupancyPct: null,
      offPeakOccupancyPct: null,
      operatingExpenseRatioPct: 25,
    });
    assert.strictEqual(missing.status, 'INPUTS_REQUIRED');
    assert.strictEqual(missing.residentialRatesCase, null);
    assert.ok(missing.missingFields.length > 0);

    const invalidOcc = calculateStrSeasonalYield({
      marketValueZar: 5_000_000,
      nightlyAdrZar: 3000,
      peakOccupancyPct: 120,
      shoulderOccupancyPct: 60,
      offPeakOccupancyPct: 40,
      operatingExpenseRatioPct: 25,
    });
    assert.strictEqual(invalidOcc.status, 'INPUTS_REQUIRED');
    assert.strictEqual(invalidOcc.residentialRatesCase, null);

    const computed = calculateStrSeasonalYield({
      marketValueZar: 5_000_000,
      nightlyAdrZar: 2800,
      peakOccupancyPct: 80,
      shoulderOccupancyPct: 55,
      offPeakOccupancyPct: 35,
      operatingExpenseRatioPct: 25,
    });
    assert.strictEqual(computed.status, 'COMPUTED');
    if (computed.status === 'COMPUTED') {
      assert.strictEqual(computed.residentialRatesCase.annualMunicipalRatesZar, 30_704);
      assert.strictEqual(computed.commercialRatesCase.annualMunicipalRatesZar, 84_550);
      assert.strictEqual(
        computed.residentialRatesCase.netAnnualIncomeZar -
          computed.commercialRatesCase.netAnnualIncomeZar,
        53_846
      );
      assert.ok(
        (computed.residentialRatesCase.netYieldPct ?? 0) >
          (computed.commercialRatesCase.netYieldPct ?? 0)
      );
    }
    console.log('PASS: Fail-closed seasonal yield calculator & side-by-side Residential vs Commercial net yields');
  }

  // 6. Tier 2 Sealed Dossier with optional STR Appendix -> PDF bytes -> ReportSealEngine
  {
    const mockFeature: ErfRecord = {
      id: 'cct-104958',
      erfNumber: '104958',
      propertyId: 'C016000000000010495800000',
      suburb: 'Sea Point',
      allotmentArea: 'Cape Town',
      address: '42 Main Road, Sea Point',
      zoning: 'SR1',
      areaSqm: 540,
      lastValuation: 5_000_000,
      center: { lng: 18.388, lat: -33.918 },
    };

    const payload = await FeasibilityDossierService.generateDossier(mockFeature, {
      profile: 'TIER_2_FEASIBILITY',
      fixedTimestamp: '2026-12-29T12:00:00.000Z',
      strHospitality: {
        enabled: true,
        guestBedrooms: 4,
        payingGuests: 8,
        ownerResidentOnPremises: true,
        parkingArea: 'Standard',
      },
    });

    assert.ok(payload.strHospitalityAppendix, 'Tier 2 dossier should include strHospitalityAppendix');
    assert.strictEqual(payload.strHospitalityAppendix!.status, 'CONSENT_USE_REQUIRED');
    assert.strictEqual(payload.strHospitalityAppendix!.applicableUseCategory, 'Guest house');
    assert.strictEqual(payload.strHospitalityAppendix!.parking!.totalRequiredBays, 6);
    assert.strictEqual(payload.strHospitalityAppendix!.ratesReclassificationDelta!.annualDeltaZar, 53_846);

    const appendixJson = JSON.stringify(payload.strHospitalityAppendix);
    assert.ok(!/§\d+/.test(appendixJson), 'Appendix must contain zero §N governance markers');
    assert.ok(!/AGENTS\.md/i.test(appendixJson), 'Appendix must contain zero AGENTS.md references');

    const drawnTexts: string[] = [];
    const pdfBytes = await buildDossierPdfFromPayload(payload, {
      onLayoutAudit: (records) => {
        for (const r of records) drawnTexts.push(r.text);
      },
    });

    assert.ok(pdfBytes instanceof Uint8Array && pdfBytes.length > 1000, 'Valid PDF bytes generated');
    const allPdfText = drawnTexts.join(' ');
    assert.ok(
      allPdfText.includes('SHORT-TERM RENTAL'),
      'Rendered PDF must contain STR appendix heading'
    );
    assert.ok(
      !/§\d+/.test(allPdfText),
      'Rendered PDF text must contain zero §N governance markers'
    );

    const sealRecord = createReportSealRecordWithArtifact(
      {
        erfNumber: payload.property.erfNumber,
        allotmentArea: payload.property.suburb,
        valuationZar: 5_000_000,
        monthlyRatesZar: payload.municipalRates.interimUniformModel.monthlyRatesZar ?? 0,
        zoningCode: payload.zoning.code,
        coordinates: [18.388, -33.918],
        generatedAt: payload.generatedAt,
        tenantId: 'public',
        strAppendixIncluded: true,
        strApplicableUseCategory: payload.strHospitalityAppendix!.applicableUseCategory ?? undefined,
      },
      {
        parcelId: payload.property.sg26Code,
        reportType: 'feasibility_dossier',
      },
      pdfBytes
    );

    assert.strictEqual(sealRecord.id.length, 64);
    assert.ok(sealRecord.shortCode.startsWith('CW-'));
    assert.strictEqual(sealRecord.pdfBinarySha256?.length, 64);
    console.log('PASS: Tier 2 sealed dossier with STR appendix -> PDF bytes -> ReportSealEngine');
  }

  console.log('--- ALL STR HOSPITALITY WORKBENCH TESTS PASSED ---');
}

runTests().catch((err) => {
  console.error('STR Hospitality Workbench test failed:', err);
  process.exit(1);
});
