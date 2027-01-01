/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/epcComplianceScreener.unit.test.ts
 * PURPOSE:
 *   Unit test suite for parcel EPC & SANS 10400-XA compliance screener,
 *   statutory citations, cryptographic sealing, verification decoupled
 *   claims, PII scrubbing, and Express pack route handler.
 *
 * RESPONSIBILITIES:
 *   - Verify DMRE EPC thresholds: public > 1,000 m² and private A1/A2/A3/G1 > 2,000 m²
 *   - Verify rejection of invalid or non-positive floor areas and electricity inputs
 *   - Verify deterministic SANS 1544 A-G band classification and UTM 34S solar offset + EDGE 20% math
 *   - Verify statutoryCitationRegistry resolution for SANS 1544 and SANS 10400-XA
 *   - Verify createReportSealRecordWithArtifact with epc_energy_compliance_pack,
 *     deterministic SHA-256 digests, and ReportVerificationService decoupled claims
 *   - Verify buildScrubbedEpcAiSummaryPayload invokes geminiService.scrubParcelData
 *     and COCT_COMMERCIAL_CLEARANCE_APPROVED remains false
 *   - Verify createEpcCompliancePackHandler validates EPSG:4326 Cape Town coordinates,
 *     rejects Null Island [0, 0], and produces PLAIN and SEALED PDF packs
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

describe('epcComplianceScreener', () => {
  test('flags public buildings above 1,000 m² and not at or below 1,000 m²', () => {
    const triggered = screenParcelEpcCompliance({
      occupancyClass: 'A3',
      ownershipType: 'public',
      netFloorAreaM2Override: 1001,
      annualElectricityKwh: 200_000,
    });
    assert.strictEqual(triggered.mandatoryEpcTriggered, true);
    assert.strictEqual(triggered.applicableThresholdM2, 1000);

    const boundary = screenParcelEpcCompliance({
      occupancyClass: 'A3',
      ownershipType: 'public',
      netFloorAreaM2Override: 1000,
      annualElectricityKwh: 200_000,
    });
    assert.strictEqual(boundary.mandatoryEpcTriggered, false);
  });

  test('flags private A1, A2, A3, and G1 buildings above 2,000 m² and not at or below 2,000 m²', () => {
    const classes: EpcOccupancyClass[] = ['A1', 'A2', 'A3', 'G1'];
    for (const occupancyClass of classes) {
      const above = screenParcelEpcCompliance({
        occupancyClass,
        ownershipType: 'private',
        netFloorAreaM2Override: 2500,
        annualElectricityKwh: 400_000,
      });
      assert.strictEqual(above.mandatoryEpcTriggered, true, `${occupancyClass} above 2,000 m² must trigger`);
      assert.strictEqual(above.applicableThresholdM2, 2000);

      const atLimit = screenParcelEpcCompliance({
        occupancyClass,
        ownershipType: 'private',
        netFloorAreaM2Override: 2000,
        annualElectricityKwh: 320_000,
      });
      assert.strictEqual(atLimit.mandatoryEpcTriggered, false, `${occupancyClass} at 2,000 m² must not trigger`);
    }
  });

  test('derives permissible GFA from calculateStatutoryBulk when netFloorAreaM2Override is omitted', () => {
    const result = screenParcelEpcCompliance({
      occupancyClass: 'G1',
      ownershipType: 'private',
      parcelAreaM2: 2000,
      zoningCode: 'GB3', // floorFactor 2.0 -> 4,000 m² GFA
      annualElectricityKwh: 640_000,
    });
    assert.strictEqual(result.floorAreaSource, 'statutory_bulk_gfa');
    assert.ok(result.statutoryBulkGfaM2 !== null && result.statutoryBulkGfaM2 > 2000);
    assert.strictEqual(result.netFloorAreaM2, result.statutoryBulkGfaM2);
    assert.strictEqual(result.mandatoryEpcTriggered, true);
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

  test('computes UTM Zone 34S roof area solar offset and EDGE 20% readiness deterministically', () => {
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

    assert.strictEqual(offset.roofAreaSource, 'utm34s_polygon');
    assert.strictEqual(offset.irradianceSource, 'pvgis_tmy');
    assert.ok(offset.roofAreaM2 > 1500 && offset.roofAreaM2 < 2500, `Expected ~2000m² roof, got ${offset.roofAreaM2}`);
    assert.ok(offset.estimatedAnnualPvKwh > 100_000);
    assert.ok(offset.solarOffsetPercent > 25);
    assert.strictEqual(offset.edge20PercentReady, true);
    assert.strictEqual(offset.sans10400XaIndicativeAligned, true);
  });

  test('supports CoCT suburb electricity billing proxy while respecting COCT_COMMERCIAL_CLEARANCE_APPROVED = false', () => {
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);

    const mockSeries: CctSuburbBillingSeries = {
      suburb: 'CLAREMONT',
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
          consumption: 12_500_000,
          consumptionKwh: 12_500_000,
          consumptionKl: null,
          billedAmountZar: 35_000_000,
        },
        {
          period: '2026-02',
          consumption: 11_800_000,
          consumptionKwh: 11_800_000,
          consumptionKl: null,
          billedAmountZar: 33_000_000,
        },
      ],
    };

    const result = screenParcelEpcCompliance({
      occupancyClass: 'G1',
      ownershipType: 'private',
      netFloorAreaM2Override: 2400,
      suburbBillingSeries: mockSeries,
    });

    assert.strictEqual(result.electricitySource, 'coct_suburb_proxy');
    assert.strictEqual(result.commercialClearanceApproved, false);
    assert.ok(result.suburbBenchmark !== null);
    assert.strictEqual(result.suburbBenchmark.commercialRedistributionAllowed, false);
    assert.strictEqual(result.citations.sans1544.key, 'DMRE_EPC_SANS_1544');
    assert.strictEqual(result.citations.sans10400Xa.key, 'SANS_10400_XA_ENERGY_USAGE');
  });

  test('resolves SANS 1544 and SANS 10400-XA citations from statutoryCitationRegistry', () => {
    const sans1544 = getStatutoryCitation('DMRE_EPC_SANS_1544');
    const sans10400Xa = getStatutoryCitation('SANS_10400_XA_ENERGY_USAGE');
    assert.ok(sans1544.fullCitation.includes('SANS 1544'));
    assert.ok(sans10400Xa.fullCitation.includes('SANS 10400-XA'));
  });

  test('seals epc_energy_compliance_pack deterministically and exposes decoupled advisory claims via ReportVerificationService', async () => {
    const screening = screenParcelEpcCompliance({
      occupancyClass: 'G1',
      ownershipType: 'private',
      netFloorAreaM2Override: 3000,
      annualElectricityKwh: 450_000,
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
      epcIndicativeBand: screening.indicativeBand,
      epcMandatoryTriggered: true,
      epcEnergyIntensityKwhM2Yr: screening.energyIntensityKwhM2Yr,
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

  test('createEpcCompliancePackHandler rejects Null Island and seals valid Cape Town EPC packs', async () => {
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
        },
        auth: { identity: { tenantId: 'tenant-1', uid: 'uid-1' } },
      },
      nullRes.res
    );
    assert.strictEqual(nullRes.state.statusCode, 400);
    assert.strictEqual(nullRes.state.body.code, 'NULL_ISLAND_REJECTED');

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
          annualElectricityKwh: 420_000,
        },
        auth: { identity: { tenantId: 'tenant-1', uid: 'uid-1' } },
      },
      okRes.res
    );
    assert.strictEqual(okRes.state.statusCode, 200);
    assert.strictEqual(okRes.state.body.isSealed, true);
    assert.strictEqual(okRes.state.body.reportType, 'epc_energy_compliance_pack');
    assert.ok(String(okRes.state.body.shortCode).startsWith('CW-'));
    assert.ok(typeof okRes.state.body.pdfBase64 === 'string' && okRes.state.body.pdfBase64.length > 100);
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
