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
import crypto from 'node:crypto';
import { Buffer } from 'node:buffer';
import { inflateSync } from 'node:zlib';
import { PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import {
  buildScrubbedEpcAiSummaryPayload,
  calculateSolarRenewableOffset,
  classifySans1544Band,
  deriveSuburbElectricityBenchmarkKwh,
  screenParcelEpcCompliance,
  type EpcOccupancyClass,
} from '../epcComplianceScreener';
import { getStatutoryCitation } from '../statutoryCitationRegistry';
import {
  EPC_REPORT_DISPLAY_LABEL,
  generateEpcCompliancePdf,
} from '../epcReportPdfService';
import {
  createEpcCompliancePackEntitlementMiddleware,
  createEpcCompliancePackHandler,
} from '../epcReportHandlers';
import { createReportSealRecordWithArtifact } from '../../reports/ReportSealEngine';
import { sanitizePublicVerification } from '../../reports/ReportVerificationService';
import { computeContrastRatio, resolvePdfBranding } from '../../branding/pdfBrandingAdapter';
import { geminiService } from '../../geminiService';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '../../../config/complianceFlags';
import type { CanonicalSealPayload } from '../../reports/types';
import type { SubscriptionRecord } from '../../billing/types';
import type { CctSuburbBillingSeries } from '../../../source_connectors/cctOpenDataClient';

async function extractAllPdfText(pdfBytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(pdfBytes);
  const chunks: string[] = [];
  for (const page of doc.getPages()) {
    const contents = page.node.Contents();
    const streams: PDFRawStream[] = [];
    if (contents instanceof PDFRawStream) {
      streams.push(contents);
    } else if (contents instanceof PDFArray) {
      for (let i = 0; i < contents.size(); i++) {
        const item = doc.context.lookup(contents.get(i));
        if (item instanceof PDFRawStream) streams.push(item);
      }
    }
    for (const st of streams) {
      const filter = st.dict.lookup(PDFName.of('Filter'));
      const raw = st.contents;
      const buf =
        filter && String(filter).includes('FlateDecode') ? inflateSync(raw) : Buffer.from(raw);
      const text = buf.toString('latin1');
      for (const line of text.split('\n')) {
        const hexTj = /<([0-9A-Fa-f]+)>\s*Tj/.exec(line);
        if (hexTj) {
          chunks.push(Buffer.from(hexTj[1], 'hex').toString('latin1'));
        }
      }
    }
  }
  return chunks.join(' ');
}

function createMockTransactionalDb(opts: {
  subscriptions?: Record<string, SubscriptionRecord>;
  tenants?: Record<string, Record<string, unknown>>;
  branding?: Record<string, Record<string, unknown>>;
} = {}) {
  const savedSeals: Array<{ id: string; data: unknown }> = [];
  const subscriptions: Record<string, SubscriptionRecord> = { ...(opts.subscriptions || {}) };
  const tenants = opts.tenants || {};
  const branding = opts.branding || {};

  const db = {
    collection: (name: string) => ({
      doc: (id: string) => ({
        _collection: name,
        _id: id,
        set: async (data: unknown) => {
          if (name === 'subscriptions') {
            subscriptions[id] = { ...(subscriptions[id] || {}), ...(data as SubscriptionRecord) };
            return;
          }
          savedSeals.push({ id, data });
        },
        get: async () => {
          if (name === 'subscriptions' && subscriptions[id]) {
            return { exists: true, data: () => ({ ...subscriptions[id] }) };
          }
          if (name === 'tenants' && tenants[id]) {
            return { exists: true, data: () => ({ ...tenants[id] }) };
          }
          return { exists: false, data: () => undefined };
        },
        collection: (subName: string) => ({
          doc: (subId: string) => ({
            get: async () => {
              if (name === 'tenants' && subName === 'settings' && subId === 'branding' && branding[id]) {
                return { exists: true, data: () => ({ ...branding[id] }) };
              }
              return { exists: false, data: () => undefined };
            },
          }),
        }),
      }),
      where: () => ({ limit: () => ({ get: async () => ({ empty: true, docs: [] }) }) }),
    }),
    runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      const tx = {
        get: async (docRef: any) => docRef.get(),
        set: (docRef: any, data: any) => {
          if (docRef._collection === 'subscriptions') {
            subscriptions[docRef._id] = { ...(subscriptions[docRef._id] || {}), ...data };
          }
        },
        update: (docRef: any, patch: any) => {
          if (docRef._collection === 'subscriptions' && subscriptions[docRef._id]) {
            subscriptions[docRef._id] = { ...subscriptions[docRef._id], ...patch };
          }
        },
      };
      return fn(tx);
    },
  };

  return { db, savedSeals, subscriptions };
}

function makeActiveProSub(tenantId: string, overrides: Partial<SubscriptionRecord> = {}): SubscriptionRecord {
  const now = Date.now();
  return {
    tenantId,
    planId: 'pro',
    status: 'active',
    currentPeriodStart: new Date(now - 24 * 60 * 60 * 1000).toISOString(),
    currentPeriodEnd: new Date(now + 29 * 24 * 60 * 60 * 1000).toISOString(),
    exportQuota: 25,
    exportsUsed: 0,
    maxUsers: 5,
    monthlyPriceZar: 2499,
    cancelAtPeriodEnd: false,
    canceledAt: null,
    activeReservations: {},
    updatedAt: new Date(now).toISOString(),
    ...overrides,
  };
}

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
    const { db: mockDb, savedSeals, subscriptions } = createMockTransactionalDb({
      subscriptions: {
        'tenant-1': makeActiveProSub('tenant-1', { exportsUsed: 2, exportQuota: 25 }),
      },
    });

    interface MockRes {
      status(code: number): MockRes;
      json(payload: unknown): MockRes;
    }

    const handler = createEpcCompliancePackHandler<
      {
        body?: Record<string, unknown>;
        auth?: { identity?: { tenantId?: string; uid?: string; role?: string; isSuperAdmin?: boolean } };
      },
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

    // Valid Cape Town SEALED pack succeeds, enforces server timestamp, and increments quota
    const okRes = createMockRes();
    await handler(
      {
        body: {
          tier: 'SEALED',
          generatedAt: '2020-01-01T00:00:00.000Z',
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
    assert.notStrictEqual(
      okRes.state.body.generatedAt,
      '2020-01-01T00:00:00.000Z',
      'SEALED packs must enforce server-side generatedAt and ignore client-supplied backdated timestamps'
    );
    assert.strictEqual(savedSeals.length, 1);
    assert.strictEqual(subscriptions['tenant-1'].exportsUsed, 3);
  });

  test('deriveSuburbElectricityBenchmarkKwh is intensity-neutral across suburbs with different aggregate kWh volumes', () => {
    const makeSeries = (suburb: string, monthlyKwh: number): CctSuburbBillingSeries => ({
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
      ],
    });

    const smallSuburb = deriveSuburbElectricityBenchmarkKwh(makeSeries('LLANDUDNO', 50_000), 2500, 'G1');
    const largeSuburb = deriveSuburbElectricityBenchmarkKwh(makeSeries('CLAREMONT', 50_000_000), 2500, 'G1');

    assert.ok(smallSuburb && largeSuburb);
    assert.strictEqual(
      smallSuburb.estimatedBuildingAnnualKwh,
      largeSuburb.estimatedBuildingAnnualKwh,
      'Two identical buildings in suburbs with different total kWh volumes must receive the same estimate'
    );
    assert.notStrictEqual(
      smallSuburb.annualizedSuburbTotalKwh,
      largeSuburb.annualizedSuburbTotalKwh,
      'Contextual suburb telemetry totals should still be preserved'
    );
  });

  test('ParcelDetailPage does not pass cadastral erf geometry as roofPolygonCoordinates and screener falls back to statutory_footprint_proxy', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const pageSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/app/ParcelDetailPage.tsx'),
      'utf8'
    );
    const tabBlockStart = pageSource.indexOf('<EnergyComplianceWorkbenchTab');
    const tabBlockEnd = pageSource.indexOf('/>', tabBlockStart);
    const tabBlock = pageSource.slice(tabBlockStart, tabBlockEnd);
    assert.ok(
      !tabBlock.includes('roofPolygonCoordinates'),
      'ParcelDetailPage must not pass cadastral erf parcelData.geometry as roofPolygonCoordinates'
    );

    const screening = screenParcelEpcCompliance({
      occupancyClass: 'G1',
      ownershipType: 'private',
      parcelAreaM2: 2000,
      zoningCode: 'GB3',
    });
    assert.strictEqual(screening.solarOffset.roofAreaSource, 'statutory_footprint_proxy');
    assert.strictEqual(screening.solarOffset.roofAreaM2, screening.statutoryCoverageFootprintM2);
    assert.strictEqual(screening.floorAreaSource, 'statutory_bulk_gfa');
    assert.ok(
      screening.disclaimers.some((d) => d.includes('gross floor area (gfaM2)')),
      'Statutory GFA proxy disclaimer must be included when floor area is not overridden'
    );
  });

  test('generateEpcCompliancePdf meets WCAG 2.1 AA >= 4.5:1 contrast across default, light, and dark tenant hex colors', async () => {
    const screening = screenParcelEpcCompliance({
      occupancyClass: 'G1',
      ownershipType: 'private',
      parcelAreaM2: 2000,
      zoningCode: 'GB3',
    });
    const parcel = {
      parcelId: 'cct-104958',
      erfNumber: '104958',
      allotmentArea: 'Cape Town',
      zoningCode: 'GB3',
      valuationZar: 42_000_000,
      monthlyRatesZar: 48_500,
      coordinates: [18.4241, -33.9249] as [number, number],
      tenantId: 'tenant-contrast',
    };

    const brandingCases = [
      { label: 'default CapeWise', input: null },
      {
        label: 'light tenant hex (#f5e042)',
        input: {
          whiteLabeling: true,
          agencyName: 'Sunlit Advisory',
          primaryColorHex: '#f5e042',
          customDisclaimer: 'Custom sunlit disclaimer.',
        },
      },
      {
        label: 'dark tenant hex (#0b1f3a)',
        input: {
          whiteLabeling: true,
          agencyName: 'Midnight Properties',
          primaryColorHex: '#0b1f3a',
          customDisclaimer: 'Custom midnight disclaimer.',
        },
      },
    ];

    for (const c of brandingCases) {
      const resolved = resolvePdfBranding(c.input);
      const headingRatio = computeContrastRatio(resolved.primaryRgb, resolved.primaryOnColorRgb);
      const headerRatio = computeContrastRatio(
        resolved.primaryDarkRgb,
        resolved.primaryDarkOnColorRgb
      );
      assert.ok(
        headingRatio >= 4.5,
        `${c.label} heading band contrast ${headingRatio.toFixed(2)}:1 must be >= 4.5:1`
      );
      assert.ok(
        headerRatio >= 4.5,
        `${c.label} header bar contrast ${headerRatio.toFixed(2)}:1 must be >= 4.5:1`
      );

      let drawCount = 0;
      const result = await generateEpcCompliancePdf(parcel, screening, {
        tier: 'PLAIN',
        generatedAt: '2026-12-30T10:00:00.000Z',
        advisoryNarrative: 'Advisory summary paragraph for section 4.',
        branding: resolved,
        onDrawRecords: (recs) => {
          drawCount = recs.length;
        },
      });
      assert.ok(drawCount > 0, `${c.label} must emit PdfDocumentEngine draw records`);
      assert.ok(result.pdfBytes.length > 500);
    }
  });

  test('SEALED EPC PDF embeds shortCode, seal ID prefix, /verify/ path, human-readable label, and matches pdfBinarySha256', async () => {
    const screening = screenParcelEpcCompliance({
      occupancyClass: 'G1',
      ownershipType: 'private',
      parcelAreaM2: 2000,
      zoningCode: 'GB3',
    });
    const parcel = {
      parcelId: 'cct-104958',
      erfNumber: '104958',
      allotmentArea: 'Cape Town',
      zoningCode: 'GB3',
      valuationZar: 42_000_000,
      monthlyRatesZar: 48_500,
      coordinates: [18.4241, -33.9249] as [number, number],
      tenantId: 'tenant-epc-seal',
    };

    const result = await generateEpcCompliancePdf(parcel, screening, {
      tier: 'SEALED',
      generatedAt: '2026-12-30T10:00:00.000Z',
      generatedByUserId: 'uid-tester',
    });

    assert.ok(result.sealRecord !== null);
    const decodedText = await extractAllPdfText(result.pdfBytes);
    assert.ok(
      decodedText.includes(result.sealRecord.shortCode),
      `Decoded PDF must embed shortCode ${result.sealRecord.shortCode}`
    );
    assert.ok(
      decodedText.includes(result.sealRecord.id.slice(0, 16)),
      `Decoded PDF must embed seal ID prefix ${result.sealRecord.id.slice(0, 16)}`
    );
    assert.ok(
      decodedText.includes(`/verify/${result.sealRecord.shortCode}`),
      `Decoded PDF must embed /verify/${result.sealRecord.shortCode}`
    );
    assert.ok(
      decodedText.includes(EPC_REPORT_DISPLAY_LABEL),
      `Decoded PDF must print human-readable report label "${EPC_REPORT_DISPLAY_LABEL}"`
    );
    assert.ok(
      !decodedText.includes('Report Type: epc_energy_compliance_pack'),
      'Decoded PDF must not print raw internal reportType identifier'
    );
    assert.ok(
      decodedText.includes('Statutory Bulk GFA'),
      'Unoverridden export must preserve Statutory Bulk GFA provenance label'
    );
    assert.ok(
      decodedText.includes('gross floor area (gfaM2)'),
      'Unoverridden export must preserve statutory GFA proxy disclaimer'
    );

    const actualSha256 = crypto.createHash('sha256').update(result.pdfBytes).digest('hex');
    assert.strictEqual(
      result.sealRecord.pdfBinarySha256,
      actualSha256,
      'sealRecord.pdfBinarySha256 must match SHA-256 of returned pdfBytes containing printed seal code'
    );
  });

  test('Enterprise white-label branding replaces CapeWise header title and passes customDisclaimer to footers', async () => {
    const screening = screenParcelEpcCompliance({
      occupancyClass: 'G1',
      ownershipType: 'private',
      netFloorAreaM2Override: 2500,
      annualElectricityKwh: 400_000,
    });
    const parcel = {
      parcelId: 'cct-104958',
      erfNumber: '104958',
      allotmentArea: 'Claremont',
      zoningCode: 'GB1',
      valuationZar: 12_000_000,
      monthlyRatesZar: 20_000,
      coordinates: [18.465, -33.981] as [number, number],
      tenantId: 'tenant-enterprise',
    };

    const result = await generateEpcCompliancePdf(parcel, screening, {
      tier: 'PLAIN',
      generatedAt: '2026-12-30T10:00:00.000Z',
      branding: {
        whiteLabeling: true,
        agencyName: 'Atlantic Crest Advisors',
        primaryColorHex: '#1b4965',
        customDisclaimer: 'Prepared exclusively by Atlantic Crest Advisors for client review.',
      },
    });

    const decodedText = await extractAllPdfText(result.pdfBytes);
    assert.ok(
      decodedText.includes('ATLANTIC CREST ADVISORS'),
      'White-labeled PDF header must include tenant display name'
    );
    assert.ok(
      !decodedText.includes('CAPEWISE ADVISORY ENERGY COMPLIANCE PACK'),
      'White-labeled PDF header must replace default CapeWise title'
    );
    assert.ok(
      decodedText.includes('Prepared exclusively by Atlantic Crest Advisors'),
      'White-labeled PDF footer must include customDisclaimer'
    );
  });

  test('createEpcCompliancePackEntitlementMiddleware & handler enforce 403 tenantless, 402 quota-exhausted, 503 no-db, and PLAIN bypass', async () => {
    const createMockRes = () => {
      const state: { statusCode: number; body: Record<string, unknown> | null } = {
        statusCode: 200,
        body: null,
      };
      const res: any = {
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

    const baseBody = {
      tier: 'SEALED',
      generatedAt: '2020-01-01T00:00:00.000Z',
      parcelId: 'SG-CANARY-EPC-001',
      erfNumber: '99999',
      allotmentArea: 'Claremont',
      zoningCode: 'GB1',
      valuationZar: 12345678,
      monthlyRatesZar: 54321,
      coordinates: [18.465, -33.981],
      occupancyClass: 'G1',
      ownershipType: 'private',
      netFloorAreaM2: 2500,
      annualElectricityKwh: 400000,
    };

    // 1. Middleware fails closed with 503 when Firestore is unavailable on SEALED
    {
      const mw = createEpcCompliancePackEntitlementMiddleware({ getDb: () => null });
      const { res, state } = createMockRes();
      let nextCalled = false;
      await mw(
        { body: baseBody, auth: { identity: { tenantId: 'tenant-1' } } } as any,
        res,
        () => {
          nextCalled = true;
        }
      );
      assert.strictEqual(nextCalled, false);
      assert.strictEqual(state.statusCode, 503);
      assert.strictEqual(state.body?.code, 'ENTITLEMENT_SERVICE_UNAVAILABLE');
    }

    // 2. Middleware lets PLAIN pass through even when Firestore is null
    {
      const mw = createEpcCompliancePackEntitlementMiddleware({ getDb: () => null });
      const { res } = createMockRes();
      let nextCalled = false;
      await mw({ body: { ...baseBody, tier: 'PLAIN' } } as any, res, () => {
        nextCalled = true;
      });
      assert.strictEqual(nextCalled, true);
    }

    // 3. Middleware rejects free-tier / quota-exhausted tenant with HTTP 402
    {
      const { db } = createMockTransactionalDb({
        subscriptions: {
          'tenant-free': makeActiveProSub('tenant-free', {
            planId: 'free',
            exportQuota: 0,
            exportsUsed: 0,
          }),
        },
      });
      const mw = createEpcCompliancePackEntitlementMiddleware({ getDb: () => db });
      const { res, state } = createMockRes();
      let nextCalled = false;
      await mw(
        { body: baseBody, auth: { identity: { tenantId: 'tenant-free' } } } as any,
        res,
        () => {
          nextCalled = true;
        }
      );
      assert.strictEqual(nextCalled, false);
      assert.strictEqual(state.statusCode, 402);
      assert.strictEqual(state.body?.code, 'QUOTA_EXHAUSTED');
    }

    // 4. Handler rejects tenantless SEALED request with 403 TENANT_REQUIRED and 0 seal writes
    {
      const { db, savedSeals } = createMockTransactionalDb();
      const handler = createEpcCompliancePackHandler({
        getSealStoreDb: () => db,
        errorHandler: (res: any, err) => res.status(500).json({ error: String(err) }),
      });
      const { res, state } = createMockRes();
      await handler({ body: baseBody, auth: { identity: { uid: 'uid-no-tenant' } } }, res);
      assert.strictEqual(state.statusCode, 403);
      assert.strictEqual(state.body?.code, 'TENANT_REQUIRED');
      assert.strictEqual(savedSeals.length, 0);
    }

    // 5. Handler rejects quota-exhausted SEALED request with 402 QUOTA_EXHAUSTED and 0 seal writes
    {
      const { db, savedSeals } = createMockTransactionalDb({
        subscriptions: {
          'tenant-free': makeActiveProSub('tenant-free', {
            planId: 'free',
            exportQuota: 0,
            exportsUsed: 0,
          }),
        },
      });
      const handler = createEpcCompliancePackHandler({
        getSealStoreDb: () => db,
        errorHandler: (res: any, err) => res.status(500).json({ error: String(err) }),
      });
      const { res, state } = createMockRes();
      await handler(
        { body: baseBody, auth: { identity: { tenantId: 'tenant-free', uid: 'uid-free' } } },
        res
      );
      assert.strictEqual(state.statusCode, 402);
      assert.strictEqual(state.body?.code, 'QUOTA_EXHAUSTED');
      assert.strictEqual(savedSeals.length, 0);
    }

    // 6. Handler fails closed with 503 when Firestore is null or lacks runTransaction on SEALED
    {
      const handlerNullDb = createEpcCompliancePackHandler({
        getSealStoreDb: () => null,
        errorHandler: (res: any, err) => res.status(500).json({ error: String(err) }),
      });
      const { res, state } = createMockRes();
      await handlerNullDb(
        { body: baseBody, auth: { identity: { tenantId: 'tenant-1', uid: 'uid-1' } } },
        res
      );
      assert.strictEqual(state.statusCode, 503);
      assert.strictEqual(state.body?.code, 'ENTITLEMENT_SERVICE_UNAVAILABLE');
    }

    // 7. Handler resolves Enterprise tenant branding when sealDb and tenantId exist, and PLAIN consumes 0 quota
    {
      const { db, savedSeals, subscriptions } = createMockTransactionalDb({
        subscriptions: {
          'tenant-ent': makeActiveProSub('tenant-ent', {
            planId: 'enterprise',
            exportQuota: 100,
            exportsUsed: 5,
          }),
        },
        tenants: {
          'tenant-ent': { tier: 'enterprise' },
        },
        branding: {
          'tenant-ent': {
            tenantId: 'tenant-ent',
            agencyName: 'Table Bay Estates',
            primaryColorHex: '#123456',
            whiteLabeling: true,
            customDisclaimer: 'Table Bay Estates advisory disclaimer.',
            updatedAt: '2026-12-30T00:00:00.000Z',
          },
        },
      });
      const handler = createEpcCompliancePackHandler({
        getSealStoreDb: () => db,
        errorHandler: (res: any, err) => res.status(500).json({ error: String(err) }),
      });

      // PLAIN does not consume quota
      const plainRes = createMockRes();
      await handler(
        {
          body: { ...baseBody, tier: 'PLAIN' },
          auth: { identity: { tenantId: 'tenant-ent', uid: 'uid-ent' } },
        },
        plainRes.res
      );
      assert.strictEqual(plainRes.state.statusCode, 200);
      assert.strictEqual(plainRes.state.body?.isSealed, false);
      assert.strictEqual(subscriptions['tenant-ent'].exportsUsed, 5);
      assert.strictEqual(savedSeals.length, 0);

      // SEALED resolves Enterprise branding, persists seal, and increments exportsUsed
      const sealedRes = createMockRes();
      await handler(
        {
          body: baseBody,
          auth: { identity: { tenantId: 'tenant-ent', uid: 'uid-ent' } },
        },
        sealedRes.res
      );
      assert.strictEqual(sealedRes.state.statusCode, 200);
      assert.strictEqual(subscriptions['tenant-ent'].exportsUsed, 6);
      assert.strictEqual(savedSeals.length, 1);

      const pdfBytes = Buffer.from(String(sealedRes.state.body?.pdfBase64), 'base64');
      const decodedText = await extractAllPdfText(pdfBytes);
      assert.ok(decodedText.includes('TABLE BAY ESTATES'));
      assert.ok(decodedText.includes(String(sealedRes.state.body?.shortCode)));
    }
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
