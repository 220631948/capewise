/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/epcComplianceScreener.unit.test.ts
 * PURPOSE:
 *   Unit test suite for parcel EPC (GN R700) & SANS 10400-XA compliance
 *   screener, statutory citations, cryptographic sealing, verification
 *   decoupled claims, PII scrubbing, and Express pack route handler.
 *
 * RESPONSIBILITIES:
 *   - Verify inclusive DMRE GN R700 thresholds: public >= 1,000 m² and
 *     private A1/A2/A3/G1 >= 2,000 m² with two-year operational and
 *     major-renovation eligibility checks
 *   - Verify fail-closed handling for missing zoningCode (no GB1 fallback)
 *     and omitted netFloorAreaM2Override (no statutory bulk GFA substitution)
 *   - Verify rejection of invalid or non-positive floor areas and electricity inputs
 *   - Verify deterministic SANS 1544 A-G band classification and unmodulated
 *     Zone 4 benchmark intensity independent of suburb billing scale
 *   - Verify fail-closed rooftop PV state when roof polygon and roof-area
 *     override are omitted, plus SANS 10400-XA Regulation XA2 checklist
 *   - Verify statutoryCitationRegistry resolution for SANS 1544 and SANS 10400-XA
 *   - Verify SEALED export gating in both generateEpcCompliancePdf and
 *     createEpcCompliancePackHandler, plus deterministic SHA-256 sealing and
 *     ReportVerificationService decoupled claims
 *   - Verify buildScrubbedEpcAiSummaryPayload invokes geminiService.scrubParcelData
 *     and COCT_COMMERCIAL_CLEARANCE_APPROVED remains false
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite discovered by npm run test:discover / npm run gates.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildScrubbedEpcAiSummaryPayload,
  calculateSolarRenewableOffset,
  classifySans1544Band,
  screenParcelEpcCompliance,
  type EpcOccupancyClass,
} from '../epcComplianceScreener';
import { getStatutoryCitation } from '../statutoryCitationRegistry';
import { generateEpcCompliancePdf } from '../epcReportPdfService';
import { createEpcCompliancePackHandler } from '../epcReportHandlers';
import { createReportSealRecordWithArtifact } from '../../reports/ReportSealEngine';
import { sanitizePublicVerification } from '../../reports/ReportVerificationService';
import { geminiService } from '../../geminiService';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '../../../config/complianceFlags';
import type { CanonicalSealPayload } from '../../reports/types';
import type { CctSuburbBillingSeries } from '../../../source_connectors/cctOpenDataClient';

function buildSuburbSeries(suburb: string, monthlyKwh: number): CctSuburbBillingSeries {
  return {
    suburb,
    service: 'electricity',
    unit: 'kWh',
    available: true,
    source: 'cct-odp-suburb-billing-electricity',
    retrievedAt: '2026-12-30T00:00:00.000Z',
    provenance: 'cct-odp-suburb-billing-electricity',
    note: null,
    billingClasses: [],
    byBillingClass: {},
    redactedQuantityCount: 0,
    points: [
      {
        period: '2026-01',
        consumption: monthlyKwh,
        consumptionKwh: monthlyKwh,
        consumptionKl: null,
        billedAmountZar: monthlyKwh * 2.8,
      },
      {
        period: '2026-02',
        consumption: monthlyKwh,
        consumptionKwh: monthlyKwh,
        consumptionKl: null,
        billedAmountZar: monthlyKwh * 2.8,
      },
    ],
  };
}

describe('epcComplianceScreener', () => {
  test('applies inclusive GN R700 threshold (>= 1,000 m²) for public buildings with 2-year operational eligibility', () => {
    const exactBoundary = screenParcelEpcCompliance({
      occupancyClass: 'A3',
      ownershipType: 'public',
      netFloorAreaM2Override: 1000,
      inOperationAtLeast2Years: true,
      majorRenovationWithin2Years: false,
      annualElectricityKwh: 200_000,
    });
    assert.strictEqual(exactBoundary.mandatoryStatus, 'mandatory_triggered');
    assert.strictEqual(exactBoundary.mandatoryEpcTriggered, true);
    assert.strictEqual(exactBoundary.applicableThresholdM2, 1000);

    const belowBoundary = screenParcelEpcCompliance({
      occupancyClass: 'A3',
      ownershipType: 'public',
      netFloorAreaM2Override: 999,
      inOperationAtLeast2Years: true,
      majorRenovationWithin2Years: false,
      annualElectricityKwh: 200_000,
    });
    assert.strictEqual(belowBoundary.mandatoryStatus, 'below_threshold');
    assert.strictEqual(belowBoundary.mandatoryEpcTriggered, false);
  });

  test('applies inclusive GN R700 threshold (>= 2,000 m²) for private A1, A2, A3, and G1 buildings', () => {
    const classes: EpcOccupancyClass[] = ['A1', 'A2', 'A3', 'G1'];
    for (const occupancyClass of classes) {
      const exactBoundary = screenParcelEpcCompliance({
        occupancyClass,
        ownershipType: 'private',
        netFloorAreaM2Override: 2000,
        inOperationAtLeast2Years: true,
        majorRenovationWithin2Years: false,
        annualElectricityKwh: 320_000,
      });
      assert.strictEqual(
        exactBoundary.mandatoryStatus,
        'mandatory_triggered',
        `${occupancyClass} at exact 2,000 m² must trigger`
      );
      assert.strictEqual(exactBoundary.mandatoryEpcTriggered, true);
      assert.strictEqual(exactBoundary.applicableThresholdM2, 2000);

      const belowBoundary = screenParcelEpcCompliance({
        occupancyClass,
        ownershipType: 'private',
        netFloorAreaM2Override: 1999,
        inOperationAtLeast2Years: true,
        majorRenovationWithin2Years: false,
        annualElectricityKwh: 320_000,
      });
      assert.strictEqual(
        belowBoundary.mandatoryStatus,
        'below_threshold',
        `${occupancyClass} at 1,999 m² must be below_threshold`
      );
      assert.strictEqual(belowBoundary.mandatoryEpcTriggered, false);
    }
  });

  test('returns exempt_operational_period for buildings under 2 years old or renovated within 2 years, and indeterminate when unconfirmed', () => {
    const underTwoYears = screenParcelEpcCompliance({
      occupancyClass: 'G1',
      ownershipType: 'private',
      netFloorAreaM2Override: 2500,
      inOperationAtLeast2Years: false,
      majorRenovationWithin2Years: false,
      zoningCode: 'GB5',
    });
    assert.strictEqual(underTwoYears.mandatoryStatus, 'exempt_operational_period');
    assert.strictEqual(underTwoYears.mandatoryEpcTriggered, false);
    assert.strictEqual(underTwoYears.sealedExportEligible, true);

    const recentRenovation = screenParcelEpcCompliance({
      occupancyClass: 'G1',
      ownershipType: 'private',
      netFloorAreaM2Override: 2500,
      inOperationAtLeast2Years: true,
      majorRenovationWithin2Years: true,
      zoningCode: 'GB5',
    });
    assert.strictEqual(recentRenovation.mandatoryStatus, 'exempt_operational_period');
    assert.strictEqual(recentRenovation.mandatoryEpcTriggered, false);
    assert.strictEqual(recentRenovation.sealedExportEligible, true);

    const unconfirmed = screenParcelEpcCompliance({
      occupancyClass: 'G1',
      ownershipType: 'private',
      netFloorAreaM2Override: 2500,
      zoningCode: 'GB5',
    });
    assert.strictEqual(unconfirmed.mandatoryStatus, 'indeterminate');
    assert.strictEqual(unconfirmed.mandatoryEpcTriggered, false);
    assert.strictEqual(unconfirmed.sealedExportEligible, false);
  });

  test('fails closed when zoningCode or netFloorAreaM2Override is missing without fabricating GB1 or copying statutory bulk', () => {
    // Unzoned 2,000 m² vacant parcel must NOT default to GB1 or trigger a 3,000 m² EPC
    const unzoned = screenParcelEpcCompliance({
      occupancyClass: 'G1',
      ownershipType: 'private',
      parcelAreaM2: 2000,
    });
    assert.strictEqual(unzoned.verifiedZoningCode, null);
    assert.strictEqual(unzoned.statutoryBulkGfaM2, null);
    assert.strictEqual(unzoned.netFloorAreaM2, null);
    assert.strictEqual(unzoned.floorAreaSource, 'unverified_missing');
    assert.strictEqual(unzoned.mandatoryStatus, 'indeterminate');
    assert.strictEqual(unzoned.mandatoryEpcTriggered, false);
    assert.strictEqual(unzoned.sealedExportEligible, false);
    assert.strictEqual(unzoned.solarOffset.available, false);

    // Verified zoning provides statutoryBulkGfaM2 ONLY as a reference hint, never copied into netFloorAreaM2
    const verifiedZoneNoNfa = screenParcelEpcCompliance({
      occupancyClass: 'G1',
      ownershipType: 'private',
      parcelAreaM2: 2000,
      zoningCode: 'GB3',
    });
    assert.strictEqual(verifiedZoneNoNfa.verifiedZoningCode, 'GB3');
    assert.ok(verifiedZoneNoNfa.statutoryBulkGfaM2 !== null && verifiedZoneNoNfa.statutoryBulkGfaM2 > 2000);
    assert.strictEqual(verifiedZoneNoNfa.netFloorAreaM2, null);
    assert.strictEqual(verifiedZoneNoNfa.floorAreaSource, 'unverified_missing');
    assert.strictEqual(verifiedZoneNoNfa.mandatoryStatus, 'indeterminate');
    assert.strictEqual(verifiedZoneNoNfa.mandatoryEpcTriggered, false);
    assert.strictEqual(verifiedZoneNoNfa.sealedExportEligible, false);
  });

  test('rejects invalid or non-positive floor areas and electricity values', () => {
    assert.throws(() =>
      screenParcelEpcCompliance({
        occupancyClass: 'G1',
        ownershipType: 'private',
        netFloorAreaM2Override: 0,
      })
    );
    assert.throws(() =>
      screenParcelEpcCompliance({
        occupancyClass: 'G1',
        ownershipType: 'private',
        netFloorAreaM2Override: -500,
      })
    );
    assert.throws(() =>
      screenParcelEpcCompliance({
        occupancyClass: 'G1',
        ownershipType: 'private',
        netFloorAreaM2Override: Number.NaN,
      })
    );
    assert.throws(() =>
      screenParcelEpcCompliance({
        occupancyClass: 'G1',
        ownershipType: 'private',
        parcelAreaM2: -100,
      })
    );
    assert.throws(() =>
      screenParcelEpcCompliance({
        occupancyClass: 'G1',
        ownershipType: 'private',
        netFloorAreaM2Override: 2500,
        annualElectricityKwh: -10,
      })
    );
  });

  test('computes deterministic SANS 1544 A-G bands for Cape Town Climatic Zone 4', () => {
    // G1 Zone 4 reference = 190 kWh/m2/yr
    assert.strictEqual(classifySans1544Band(40, 'G1').band, 'A');
    assert.strictEqual(classifySans1544Band(76, 'G1').band, 'B');
    assert.strictEqual(classifySans1544Band(120, 'G1').band, 'C');
    assert.strictEqual(classifySans1544Band(190, 'G1').band, 'D');
    assert.strictEqual(classifySans1544Band(220, 'G1').band, 'E');
    assert.strictEqual(classifySans1544Band(270, 'G1').band, 'F');
    assert.strictEqual(classifySans1544Band(320, 'G1').band, 'G');
  });

  test('fails closed on rooftop PV when roof polygon and override are omitted, and computes UTM 34S offset when provided', () => {
    const unavailable = calculateSolarRenewableOffset({
      annualElectricityKwh: 380_000,
      netFloorAreaM2: 2500,
      zone4ReferenceKwhM2Yr: 190,
    });
    assert.strictEqual(unavailable.available, false);
    assert.strictEqual(unavailable.roofAreaSource, 'unavailable');
    assert.strictEqual(unavailable.roofAreaM2, null);
    assert.strictEqual(unavailable.edge20PercentReady, null);
    assert.strictEqual('sans10400XaSolarOffsetScore' in unavailable, false);
    assert.strictEqual('sans10400XaIndicativeAligned' in unavailable, false);

    // ~50m x 40m Cape Town roof polygon in EPSG:4326 [lng, lat]
    const roofPolygon: [number, number][][] = [[
      [18.4240, -33.9250],
      [18.42454, -33.9250],
      [18.42454, -33.92536],
      [18.4240, -33.92536],
      [18.4240, -33.9250],
    ]];

    const offset = calculateSolarRenewableOffset({
      roofPolygonCoordinates: roofPolygon,
      tmyDataset: { annualGhKwhM2: 2010 },
      annualElectricityKwh: 380_000,
      netFloorAreaM2: 2500,
      zone4ReferenceKwhM2Yr: 190,
    });

    assert.strictEqual(offset.available, true);
    assert.strictEqual(offset.roofAreaSource, 'utm34s_polygon');
    assert.strictEqual(offset.irradianceSource, 'pvgis_tmy');
    assert.ok(
      offset.roofAreaM2 !== null && offset.roofAreaM2 > 1500 && offset.roofAreaM2 < 2500,
      `Expected ~2000m² roof, got ${offset.roofAreaM2}`
    );
    assert.ok(offset.estimatedAnnualPvKwh !== null && offset.estimatedAnnualPvKwh > 100_000);
    assert.ok(offset.solarOffsetPercent !== null && offset.solarOffsetPercent > 25);
    assert.strictEqual(offset.edge20PercentReady, true);
  });

  test('produces identical unmodulated building benchmark intensity for small and large suburbs while surfacing suburb telemetry as context', () => {
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);

    const smallSuburb = buildSuburbSeries('SMALL_SUBURB', 50_000);
    const largeSuburb = buildSuburbSeries('LARGE_SUBURB', 120_000_000);

    const smallResult = screenParcelEpcCompliance({
      occupancyClass: 'G1',
      ownershipType: 'private',
      netFloorAreaM2Override: 2500,
      inOperationAtLeast2Years: true,
      majorRenovationWithin2Years: false,
      zoningCode: 'GB5',
      suburbBillingSeries: smallSuburb,
    });

    const largeResult = screenParcelEpcCompliance({
      occupancyClass: 'G1',
      ownershipType: 'private',
      netFloorAreaM2Override: 2500,
      inOperationAtLeast2Years: true,
      majorRenovationWithin2Years: false,
      zoningCode: 'GB5',
      suburbBillingSeries: largeSuburb,
    });

    assert.strictEqual(smallResult.electricitySource, 'zone4_occupancy_benchmark');
    assert.strictEqual(largeResult.electricitySource, 'zone4_occupancy_benchmark');
    assert.strictEqual(smallResult.annualElectricityKwh, 437_500);
    assert.strictEqual(largeResult.annualElectricityKwh, 437_500);
    assert.strictEqual(smallResult.energyIntensityKwhM2Yr, 175);
    assert.strictEqual(largeResult.energyIntensityKwhM2Yr, 175);

    assert.ok(smallResult.suburbBenchmark !== null);
    assert.ok(largeResult.suburbBenchmark !== null);
    assert.strictEqual(smallResult.suburbBenchmark.commercialRedistributionAllowed, false);
    assert.strictEqual(largeResult.suburbBenchmark.commercialRedistributionAllowed, false);
    assert.strictEqual(smallResult.suburbBenchmark.annualizedSuburbTotalKwh, 600_000);
    assert.strictEqual(largeResult.suburbBenchmark.annualizedSuburbTotalKwh, 1_440_000_000);

    // SANS 10400-XA Regulation XA2 advisory checklist is attached
    assert.ok(
      smallResult.sans10400XaChecklist.some((item) => item.id === 'hot_water_50_percent_non_resistance'),
      'Regulation XA2 50% non-electrical-resistance hot-water checklist item must be present'
    );
    assert.ok(
      smallResult.sans10400XaChecklist.some((item) => item.id === 'thermal_envelope_fenestration'),
      'Thermal envelope verification checklist item must be present'
    );
  });

  test('resolves SANS 1544 and SANS 10400-XA citations from statutoryCitationRegistry with inclusive GN R700 wording', () => {
    const sans1544 = getStatutoryCitation('DMRE_EPC_SANS_1544');
    const sans10400Xa = getStatutoryCitation('SANS_10400_XA_ENERGY_USAGE');
    assert.ok(sans1544.fullCitation.includes('SANS 1544'));
    assert.ok(sans1544.verificationNote.includes('at least 1,000 m2'));
    assert.ok(sans1544.verificationNote.includes('at least 2,000 m2'));
    assert.ok(sans1544.verificationNote.includes('at least two years'));
    assert.ok(sans1544.verificationNote.includes('major renovation'));
    assert.ok(sans10400Xa.fullCitation.includes('SANS 10400-XA'));
  });

  test('gates SEALED PDF generation on verified inputs and seals deterministically when complete', async () => {
    const incompleteScreening = screenParcelEpcCompliance({
      occupancyClass: 'G1',
      ownershipType: 'private',
      parcelAreaM2: 2000,
    });

    const parcel = {
      parcelId: 'cct-104958',
      erfNumber: '104958',
      allotmentArea: 'Cape Town',
      zoningCode: 'GB5',
      valuationZar: 42_000_000,
      monthlyRatesZar: 48_500,
      coordinates: [18.4241, -33.9249] as [number, number],
      tenantId: 'tenant-epc-test',
    };

    const generatedAt = '2026-12-30T10:00:00.000Z';

    await assert.rejects(
      () =>
        generateEpcCompliancePdf(
          { ...parcel, zoningCode: null },
          incompleteScreening,
          { tier: 'SEALED', generatedAt, generatedByUserId: 'uid-tester' }
        ),
      /Cannot generate SEALED EPC compliance pack/i
    );

    const screening = screenParcelEpcCompliance({
      occupancyClass: 'G1',
      ownershipType: 'private',
      netFloorAreaM2Override: 3000,
      inOperationAtLeast2Years: true,
      majorRenovationWithin2Years: false,
      zoningCode: 'GB5',
      annualElectricityKwh: 450_000,
    });

    const pdf1 = await generateEpcCompliancePdf(parcel, screening, {
      tier: 'SEALED',
      generatedAt,
      generatedByUserId: 'uid-tester',
    });
    const pdf2 = await generateEpcCompliancePdf(parcel, screening, {
      tier: 'SEALED',
      generatedAt,
      generatedByUserId: 'uid-tester',
    });

    assert.ok(pdf1.sealRecord !== null);
    assert.ok(pdf2.sealRecord !== null);
    assert.strictEqual(pdf1.sealRecord.reportType, 'epc_energy_compliance_pack');
    assert.strictEqual(pdf1.sealRecord.id, pdf2.sealRecord.id, 'Canonical payload SHA-256 must be deterministic');
    assert.strictEqual(
      pdf1.sealRecord.pdfBinarySha256,
      pdf2.sealRecord.pdfBinarySha256,
      'PDF artefact SHA-256 must be deterministic'
    );
    assert.ok(pdf1.sealRecord.shortCode.startsWith('CW-'));

    // Direct ReportSealEngine check with CanonicalSealPayload EPC fields
    const payload: CanonicalSealPayload = {
      erfNumber: '104958',
      allotmentArea: 'Cape Town',
      valuationZar: 42_000_000,
      monthlyRatesZar: 48_500,
      zoningCode: 'GB5',
      coordinates: [18.4241, -33.9249],
      generatedAt,
      tenantId: 'tenant-epc-test',
      epcAdvisoryIncluded: true,
      epcOccupancyClass: 'G1',
      epcOwnershipType: 'private',
      epcIndicativeBand: screening.indicativeBand!,
      epcMandatoryTriggered: true,
      epcEnergyIntensityKwhM2Yr: screening.energyIntensityKwhM2Yr!,
    };
    const directSeal = createReportSealRecordWithArtifact(
      payload,
      { parcelId: 'cct-104958', reportType: 'epc_energy_compliance_pack' },
      pdf1.pdfBytes
    );
    assert.strictEqual(directSeal.id, pdf1.sealRecord.id);
    assert.strictEqual(directSeal.pdfBinarySha256, pdf1.sealRecord.pdfBinarySha256);

    // ReportVerificationService decoupled claims check
    const verified = sanitizePublicVerification(
      directSeal,
      {
        status: 'verified',
        sealId: directSeal.id,
        shortCode: directSeal.shortCode,
        verifiedAt: generatedAt,
        attestationText: 'Verified',
      },
      { artifactSha256: directSeal.pdfBinarySha256, artifactMatches: true }
    );
    assert.strictEqual(verified.artifactVerified, true);
    assert.ok(verified.claims.professionalApprovalClaim.includes('SANAS-accredited'));
    assert.ok(!('tenantId' in verified), 'Sanitized public verification must strip tenantId');
  });

  test('buildScrubbedEpcAiSummaryPayload invokes geminiService.scrubParcelData and strips owner PII', () => {
    let scrubCalled = false;
    const originalScrub = geminiService.scrubParcelData;
    geminiService.scrubParcelData = <T extends Record<string, unknown>>(p: T): T => {
      scrubCalled = true;
      return originalScrub.call(geminiService, p);
    };

    try {
      const screening = screenParcelEpcCompliance({
        occupancyClass: 'G1',
        ownershipType: 'private',
        netFloorAreaM2Override: 2500,
        inOperationAtLeast2Years: true,
        majorRenovationWithin2Years: false,
        zoningCode: 'GB5',
        annualElectricityKwh: 400_000,
      });

      const parcelWithPii = {
        parcelId: 'cct-104958',
        erfNumber: '104958',
        owner: 'Jane Doe Trust',
        ownerName: 'Jane Doe',
        idNumber: '8001015009087',
        zoningCode: 'GB5',
      };

      const { scrubbedParcel, promptText } = buildScrubbedEpcAiSummaryPayload(
        parcelWithPii,
        screening
      );

      assert.strictEqual(scrubCalled, true, 'geminiService.scrubParcelData must be invoked');
      assert.strictEqual('owner' in scrubbedParcel, false, 'owner PII must be stripped');
      assert.strictEqual('ownerName' in scrubbedParcel, false, 'ownerName PII must be stripped');
      assert.strictEqual('idNumber' in scrubbedParcel, false, 'idNumber PII must be stripped');
      assert.ok(!promptText.includes('Jane Doe'), 'Prompt must not contain scrubbed PII');
      assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    } finally {
      geminiService.scrubParcelData = originalScrub;
    }
  });

  test('createEpcCompliancePackHandler rejects Null Island, gates SEALED on verified inputs, and seals valid packs', async () => {
    const savedSeals: Array<{ id: string; data: unknown }> = [];
    const mockDb = {
      collection: () => ({
        doc: (id: string) => ({
          set: async (data: unknown) => {
            savedSeals.push({ id, data });
          },
        }),
        where: () => ({ limit: () => ({ get: async () => ({ empty: true, docs: [] }) }) }),
      }),
    };

    interface MockRes {
      status(code: number): MockRes;
      json(payload: unknown): MockRes;
    }

    const handler = createEpcCompliancePackHandler<
      { body?: Record<string, unknown>; auth?: { identity?: { tenantId?: string; uid?: string } } },
      MockRes
    >({
      getSealStoreDb: () => mockDb,
      errorHandler: (res, err) => {
        res.status(500).json({ error: String(err) });
      },
    });

    const createMockRes = () => {
      const state: { statusCode: number; body: Record<string, unknown> | null } = {
        statusCode: 200,
        body: null,
      };
      const res: MockRes = {
        status(code: number) {
          state.statusCode = code;
          return res;
        },
        json(payload: unknown) {
          state.body = payload as Record<string, unknown>;
          return res;
        },
      };
      return { res, state };
    };

    // Null Island [0, 0] rejected
    const nullRes = createMockRes();
    await handler(
      {
        body: {
          tier: 'SEALED',
          parcelId: 'cct-104958',
          coordinates: [0, 0],
          occupancyClass: 'G1',
          ownershipType: 'private',
          netFloorAreaM2: 2500,
          inOperationAtLeast2Years: true,
          majorRenovationWithin2Years: false,
          zoningCode: 'GB5',
        },
        auth: { identity: { tenantId: 'tenant-1', uid: 'uid-1' } },
      },
      nullRes.res
    );
    assert.strictEqual(nullRes.state.statusCode, 400);
    assert.strictEqual(nullRes.state.body?.code, 'NULL_ISLAND_REJECTED');

    // SEALED rejected when zoningCode, netFloorAreaM2, or operational eligibility is missing
    const unzonedSealedRes = createMockRes();
    await handler(
      {
        body: {
          tier: 'SEALED',
          parcelId: 'cct-104958',
          coordinates: [18.4241, -33.9249],
          occupancyClass: 'G1',
          ownershipType: 'private',
          parcelAreaM2: 2000,
        },
        auth: { identity: { tenantId: 'tenant-1', uid: 'uid-1' } },
      },
      unzonedSealedRes.res
    );
    assert.strictEqual(unzonedSealedRes.state.statusCode, 400);
    assert.strictEqual(unzonedSealedRes.state.body?.code, 'SEALED_EXPORT_PREREQUISITES_UNMET');
    assert.strictEqual(savedSeals.length, 0);

    // Valid Cape Town SEALED pack succeeds
    const okRes = createMockRes();
    await handler(
      {
        body: {
          tier: 'SEALED',
          parcelId: 'cct-104958',
          erfNumber: '104958',
          allotmentArea: 'Cape Town',
          zoningCode: 'GB5',
          coordinates: [18.4241, -33.9249],
          occupancyClass: 'G1',
          ownershipType: 'private',
          netFloorAreaM2: 2600,
          inOperationAtLeast2Years: true,
          majorRenovationWithin2Years: false,
          annualElectricityKwh: 420_000,
        },
        auth: { identity: { tenantId: 'tenant-1', uid: 'uid-1' } },
      },
      okRes.res
    );
    assert.strictEqual(okRes.state.statusCode, 200);
    assert.strictEqual(okRes.state.body?.isSealed, true);
    assert.strictEqual(okRes.state.body?.reportType, 'epc_energy_compliance_pack');
    assert.ok(String(okRes.state.body?.shortCode).startsWith('CW-'));
    assert.ok(typeof okRes.state.body?.pdfBase64 === 'string' && okRes.state.body.pdfBase64.length > 100);
    assert.strictEqual(savedSeals.length, 1);
  });

  test('epcComplianceScreener imports browser-safe roofAreaGeometry without server-only modules', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { calculateRoofAreaM2: browserSafeCalc } = await import('../../solar/roofAreaGeometry');
    const { calculateRoofAreaM2: solarServiceReexport } = await import('../../solar/SolarSiteService');

    const screenerSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/services/permitwise/epcComplianceScreener.ts'),
      'utf8'
    );
    const geometrySource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/services/solar/roofAreaGeometry.ts'),
      'utf8'
    );

    assert.ok(
      !screenerSource.includes('SolarSiteService'),
      'epcComplianceScreener must not import server-coupled SolarSiteService'
    );
    assert.ok(
      screenerSource.includes("from '@/services/solar/roofAreaGeometry'"),
      'epcComplianceScreener must import calculateRoofAreaM2 from browser-safe roofAreaGeometry'
    );
    assert.ok(
      !/from ['"](?:node:|express|.*server\/|@sentry\/node)/.test(geometrySource),
      'roofAreaGeometry must not import node:*, express, server/*, or @sentry/node'
    );

    const roofPolygon: [number, number][][] = [[
      [18.4240, -33.9250],
      [18.42454, -33.9250],
      [18.42454, -33.92536],
      [18.4240, -33.92536],
      [18.4240, -33.9250],
    ]];
    assert.strictEqual(browserSafeCalc(roofPolygon), solarServiceReexport(roofPolygon));
  });
});
