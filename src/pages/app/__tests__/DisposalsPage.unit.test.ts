/**
 * ============================================================
 * FILE: src/pages/app/__tests__/DisposalsPage.unit.test.ts
 * PURPOSE:
 *   Unit tests for the /app/disposals CRM deal promotion helper
 *   (buildDealFromDisposal) verifying MATR metadata, due-diligence
 *   checklist seeding, coctFY2025() rates delegation, and Firestore
 *   payload safety (zero undefined values).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDealFromDisposal,
  MATR_DEAL_CHECKLIST_TEMPLATE,
} from '../../../components/disposals/disposalDealHelper.ts';
import { UdzTaxService } from '../../../services/tax/UdzTaxService.ts';
import type { MunicipalDisposalRecord } from '../../../types/disposals.ts';

function assertNoUndefinedValues(value: unknown, path = 'root'): void {
  if (value === undefined) {
    assert.fail(`Found undefined value at ${path} — Firestore rejects undefined fields`);
  }
  if (Array.isArray(value)) {
    value.forEach((entry, idx) => assertNoUndefinedValues(entry, `${path}[${idx}]`));
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      assertNoUndefinedValues(entry, `${path}.${key}`);
    }
  }
}

const SAMPLE_MATCHED: MunicipalDisposalRecord = {
  id: 'disposal-14820',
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
    udz: UdzTaxService.checkEligibility([18.4452, -33.9272]),
  },
  underwriting: {
    developmentRights: null,
    maxGfaSqm: 4000,
    coveragePct: 100,
    maxCoverageSqm: 1000,
    parkingZone: 'PT2',
    parkingBaysRequired: 0,
    reservePricePerBulkSqmZar: 1250,
    ratesEstimate: null,
    housingSuitability: null,
  },
  rawAttributes: {
    OBJECTID: 1,
    ERF_NO: '14820',
    SUBURB: 'WOODSTOCK',
  },
};

describe('buildDealFromDisposal (CRM Promote to Deal)', () => {
  it('builds a Firestore-safe DealRecord payload with MATR metadata and due-diligence checklist', () => {
    const deal = buildDealFromDisposal(SAMPLE_MATCHED, 'uid-alice');

    assertNoUndefinedValues(deal);
    assert.ok(deal.projectName.includes('14820'));
    assert.ok(deal.projectName.includes('WOODSTOCK'));
    assert.equal(deal.stage, 'due_diligence');
    assert.equal(deal.erfNumber, '14820');
    assert.equal(deal.value, 5000000);
    assert.ok(deal.tags?.includes('MATR'));
    assert.ok(deal.tags?.includes('PT2'));
    assert.equal(deal.matrMetadata.disposalId, 'disposal-14820');
    assert.equal(deal.matrMetadata.cadastreMatchStatus, 'MATCHED');
    assert.ok(deal.evidenceDossier);
    assert.equal(
      deal.evidenceDossier.dueDiligenceChecklist?.length,
      MATR_DEAL_CHECKLIST_TEMPLATE.length,
    );
    assert.ok(deal.evidenceDossier.statutoryUnderwriting.monthlyRatesZar > 0);
  });

  it('fails closed on UNMATCHED_CADASTRE without fabricating zoning or coordinates', () => {
    const unmatched: MunicipalDisposalRecord = {
      ...SAMPLE_MATCHED,
      id: 'disposal-unmatched',
      cadastreMatchStatus: 'UNMATCHED_CADASTRE',
      cadastreParcelId: null,
      zoningCode: null,
      erfAreaSqm: null,
      centroid: null,
      address: null,
      reservePriceZar: null,
      spatialContext: {
        nearestTransitDistanceM: null,
        nearestTransitStopName: null,
        parkingZone: null,
        parkingZoneName: null,
        udz: null,
      },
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

    const deal = buildDealFromDisposal(unmatched, 'uid-bob');
    assertNoUndefinedValues(deal);
    assert.equal(deal.zoningCode, undefined);
    assert.equal(deal.coordinates, undefined);
    assert.equal(deal.evidenceDossier?.coordinates, undefined);
    assert.equal(deal.evidenceDossier?.zoningEnvelope, undefined);
    assert.equal(deal.matrMetadata.cadastreMatchStatus, 'UNMATCHED_CADASTRE');
    assert.equal(deal.matrMetadata.udzEligible, false);
  });
});
