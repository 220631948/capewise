/**
 * ============================================================
 * FILE: src/services/pdf/__tests__/matrBidBriefPdfBuilder.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying buildMatrBidBriefPdfBytes generates valid A4 PDF
 *   bytes with fail-closed handling for UNMATCHED_CADASTRE records and
 *   integrates cleanly with ReportSealEngine artifact hashing.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildMatrBidBriefPdfBytes } from '../matrBidBriefPdfBuilder.ts';
import { createReportSealRecordWithArtifact } from '../../reports/ReportSealEngine.ts';
import { UdzTaxService } from '../../tax/UdzTaxService.ts';
import type { MunicipalDisposalRecord } from '../../../types/disposals.ts';

function makeMatchedRecord(): MunicipalDisposalRecord {
  const udz = UdzTaxService.checkEligibility([18.4452, -33.9272]);
  return {
    id: 'disposal-14820-woodstock',
    objectId: 1,
    erfNumber: '14820',
    suburb: 'WOODSTOCK',
    address: '42 Victoria Road, Woodstock',
    disposalMethod: 'Public Tender',
    reservePriceZar: 5000000,
    auctionDate: '2026-06-30',
    cadastreMatchStatus: 'MATCHED',
    cadastreParcelId: 'C01600070001482000000',
    zoningCode: 'MU2',
    erfAreaSqm: 1000,
    centroid: [18.4452, -33.9272],
    geometry: null,
    spatialContext: {
      nearestTransitDistanceM: 180,
      nearestTransitStopName: 'Woodstock MyCiTi Stop',
      parkingZone: 'PT2',
      parkingZoneName: 'PT2 Transit Area',
      udz,
    },
    underwriting: {
      developmentRights: null,
      maxGfaSqm: 4000,
      coveragePct: 100,
      maxCoverageSqm: 1000,
      parkingZone: 'PT2',
      parkingBaysRequired: 0,
      reservePricePerBulkSqmZar: 1250,
      ratesEstimate: {
        valuationBasisZar: 5000000,
        taxableValueZar: 5000000,
        exemptValueZar: 0,
        monthlyPropertyRatesZar: 8250,
        monthlyWaterBaseZar: 450,
        monthlyElectricityBaseZar: 650,
        monthlyRefuseBaseZar: 320,
        totalMonthlyUtilityEstimateZar: 9670,
        valuationTier: 'FY2025 Non-Residential',
        fiscalYear: 'FY2025',
        formulaReference: 'CoCT MPRA FY2025',
      },
      housingSuitability: null,
    },
    rawAttributes: {
      OBJECTID: 1,
      ERF_NO: '14820',
      SUBURB: 'WOODSTOCK',
    },
  };
}

describe('matrBidBriefPdfBuilder', () => {
  it('builds a valid A4 PDF and produces a verifiable ReportSealEngine artifact digest', async () => {
    const disposal = makeMatchedRecord();
    const bytes = await buildMatrBidBriefPdfBytes({
      disposal,
      sealShortCode: 'CW-MATR-9012',
      sealDigest: 'a'.repeat(64),
      generatedAt: '2026-12-29T10:00:00.000Z',
    });

    assert.ok(bytes instanceof Uint8Array);
    assert.ok(bytes.length > 1000, 'PDF output must be non-trivial');
    const header = Buffer.from(bytes.subarray(0, 5)).toString('ascii');
    assert.equal(header, '%PDF-');

    const seal = createReportSealRecordWithArtifact(
      {
        erfNumber: disposal.erfNumber,
        allotmentArea: disposal.suburb,
        valuationZar: disposal.reservePriceZar ?? 0,
        monthlyRatesZar: disposal.underwriting.ratesEstimate?.monthlyPropertyRatesZar ?? 0,
        zoningCode: disposal.zoningCode ?? 'UNAVAILABLE',
        coordinates: disposal.centroid!,
        generatedAt: '2026-12-29T10:00:00.000Z',
        tenantId: 'tenant-alpha',
      },
      {
        parcelId: disposal.id,
        reportType: 'matr_bid_brief',
        generatedByUserId: 'uid-alice',
      },
      bytes,
    );

    assert.ok(seal.shortCode.startsWith('CW-'));
    assert.equal(seal.reportType, 'matr_bid_brief');
    assert.equal(seal.pdfBinarySha256?.length, 64);
  });

  it('builds a fail-closed PDF cleanly for UNMATCHED_CADASTRE records without throwing', async () => {
    const unmatched: MunicipalDisposalRecord = {
      ...makeMatchedRecord(),
      id: 'disposal-unmatched',
      cadastreMatchStatus: 'UNMATCHED_CADASTRE',
      cadastreParcelId: null,
      zoningCode: null,
      erfAreaSqm: null,
      centroid: null,
      underwriting: {
        developmentRights: null,
        maxGfaSqm: null,
        coveragePct: null,
        maxCoverageSqm: null,
        parkingZone: null,
        parkingBaysRequired: null,
        reservePricePerBulkSqmZar: null,
        ratesEstimate: null,
        housingSuitability: null,
      },
    };

    const bytes = await buildMatrBidBriefPdfBytes({
      disposal: unmatched,
      generatedAt: '2026-12-29T10:00:00.000Z',
    });

    const header = Buffer.from(bytes.subarray(0, 5)).toString('ascii');
    assert.equal(header, '%PDF-');
  });
});
