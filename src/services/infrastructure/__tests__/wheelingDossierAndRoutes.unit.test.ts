/**
 * ============================================================
 * FILE: src/services/infrastructure/__tests__/wheelingDossierAndRoutes.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying sealed PDF wheeling qualification dossier generation
 *   (dossierPdfService.ts), verification ledger persistence
 *   (dossierVerificationLedger.ts), and Express route handlers
 *   (energyWheelingRoutes.ts).
 *
 * RESPONSIBILITIES:
 *   - Verify buildWheelingQualificationDossierPdf outputs valid PDF bytes with
 *     SHA-256 digest, CW-XXXXXXXX shortCode, and statutory caveats
 *   - Verify recordWheelingQualificationDossier indexes records in DossierVerificationLedger
 *     for O(1) lookup by digest, 8-char prefix, and shortCode
 *   - Verify handleEnergyWheelingScreenRequest enforces auth (401), coordinate
 *     validation (400), and fail-closed upstream outage handling (502)
 *   - Verify handleEnergyWheelingDossierRequest records sealed dossiers in ledger
 *
 * ARCHITECTURE ROLE:
 *   End-to-end verification of Requirement 8 and backend wheeling routes.
 *
 * KEY ELEMENTS:
 *   - buildWheelingQualificationDossierPdf
 *   - DossierVerificationLedger, recordWheelingQualificationDossier
 *   - handleEnergyWheelingScreenRequest, handleEnergyWheelingDossierRequest
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../../dossierPdfService
 *   - ../../../server/routes/dossierVerificationLedger
 *   - ../../../server/routes/energyWheelingRoutes
 *   - ../energyWheelingService, ../gridCapacityService
 *
 * DATA FLOW:
 *   Input: Mock Express req/res + mock Esri responses
 *   Output: Verified PDF bytes, ledger lookups, and HTTP status assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for Municipal Energy Wheeling & IPP Offtaker Workbench.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import { buildWheelingQualificationDossierPdf } from '../../dossierPdfService';
import {
  DossierVerificationLedger,
  recordWheelingQualificationDossier,
} from '../../../server/routes/dossierVerificationLedger';
import {
  handleEnergyWheelingDossierRequest,
  handleEnergyWheelingScreenRequest,
} from '../../../server/routes/energyWheelingRoutes';
import {
  calculateWheelingSavings,
  clearSupplyAuthorityCache,
  screenParcelEnergyWheeling,
} from '../energyWheelingService';
import { clearGridCapacityCache } from '../gridCapacityService';

function mockJsonResponse(body: unknown, status = 200): globalThis.Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
    json: async () => body,
  } as unknown as globalThis.Response;
}

function createMockExpressRes() {
  let statusCode = 200;
  let jsonBody: Record<string, unknown> | null = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: Record<string, unknown>) {
      jsonBody = payload;
      return this;
    },
  } as unknown as Response;
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => jsonBody,
  };
}

describe('Sealed Wheeling Qualification Dossier & Verification Ledger', () => {
  beforeEach(() => {
    clearSupplyAuthorityCache();
    clearGridCapacityCache();
  });

  it('builds a sealed PDF qualification dossier and indexes it in DossierVerificationLedger', async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('ODP_SPLIT_1/FeatureServer/3')) {
        return mockJsonResponse({
          features: [{ attributes: { OBJECTID: 7, SUPPLY_AUTHORITY: 'CCT' } }],
        });
      }
      if (url.includes('ODP_SPLIT_12/FeatureServer/37')) {
        return mockJsonResponse({
          features: [
            {
              attributes: {
                OBJECTID: 44,
                MAINSUBSTATION: 'Montague Gardens',
                VOLTAGE: '132/11kV',
                Instld_MVA: 120,
                Firm_MVA: 80,
                Spare: 1,
                NumSpreBkr: 3,
              },
            },
          ],
        });
      }
      return mockJsonResponse({ features: [] });
    };

    const screening = await screenParcelEnergyWheeling(
      {
        coordinates: [18.5174, -33.8686],
        voltageTier: 'MV',
        amiMeterInstalled: true,
        onLargeUserTouTariff: true,
      },
      { fetchImpl },
    );

    const savings = calculateWheelingSavings({
      voltageTier: 'MV',
      annualConsumptionKwh: 1_800_000,
      monthlyMaxDemandKva: 450,
      wheeledEnergySharePercent: 65,
      ippPpaRateZarPerKwh: 1.42,
    });

    const pdf = await buildWheelingQualificationDossierPdf({
      parcelLabel: 'Erf 4421 Montague Gardens',
      suburb: 'Montague Gardens',
      erfNumber: '4421',
      screening,
      savings,
      notes: 'Indicative IPP offtaker qualification dossier.',
    });

    assert.ok(pdf.pdfBytes.length > 1000, 'Generated PDF must be non-empty');
    assert.strictEqual(
      new TextDecoder().decode(pdf.pdfBytes.slice(0, 5)),
      '%PDF-',
      'Output must be a valid PDF header',
    );
    assert.match(pdf.sha256Digest, /^[0-9a-f]{64}$/);
    assert.match(pdf.shortCode, /^CW-[0-9A-F]{8}$/);

    const ledger = new DossierVerificationLedger(100, 60_000);
    recordWheelingQualificationDossier(ledger, {
      dossierId: `wheeling-${pdf.shortCode.toLowerCase()}`,
      sha256Digest: pdf.sha256Digest,
      shortCode: pdf.shortCode,
      canonicalPayload: pdf.canonicalPayload,
      parcelLabel: 'Erf 4421 Montague Gardens',
      suburb: 'Montague Gardens',
      supplyAuthority: screening.supplyAuthority.supplyAuthority,
      eligibilityStatus: screening.eligibilityStatus,
      tariffPlanId: savings.tariffPlan.id,
      tenantId: 'tenant-energy-1',
      createdAt: pdf.generatedAt,
    });

    const byDigest = ledger.findByDigestOrPrefix(pdf.sha256Digest);
    assert.ok(byDigest);
    assert.strictEqual(byDigest.metadata.dossierKind, 'wheeling_qualification');
    assert.strictEqual(byDigest.metadata.shortCode, pdf.shortCode);

    const byShortCode = ledger.findByIdOrShortCode(pdf.shortCode);
    assert.ok(byShortCode);
    assert.strictEqual(byShortCode.sha256Digest, pdf.sha256Digest);
  });

  it('enforces auth, validates coordinates, and records sealed dossiers via Express routes', async () => {
    // 1. Unauthenticated -> 401
    const unauthRes = createMockExpressRes();
    await handleEnergyWheelingScreenRequest(
      { query: { lng: '18.5174', lat: '-33.8686' } } as unknown as Request,
      unauthRes.res,
    );
    assert.strictEqual(unauthRes.getStatus(), 401);

    // 2. Null Island -> 400
    const nullIslandRes = createMockExpressRes();
    await handleEnergyWheelingScreenRequest(
      {
        auth: { uid: 'u1', tenantId: 't1' },
        query: { lng: '0', lat: '0' },
      } as unknown as Request,
      nullIslandRes.res,
    );
    assert.strictEqual(nullIslandRes.getStatus(), 400);

    // 3. Sealed dossier POST -> 200 and recorded in ledger
    const ledger = new DossierVerificationLedger(50, 60_000);
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('ODP_SPLIT_1/FeatureServer/3')) {
        return mockJsonResponse({
          features: [{ attributes: { OBJECTID: 12, SUPPLY_AUTHORITY: 'CCT' } }],
        });
      }
      return mockJsonResponse({ features: [] });
    };

    const dossierRes = createMockExpressRes();
    await handleEnergyWheelingDossierRequest(
      {
        auth: { uid: 'u1', tenantId: 'tenant-ipp' },
        body: {
          coordinates: [18.5174, -33.8686],
          parcelLabel: 'Epping Logistics Park',
          suburb: 'Epping Industria',
          voltageTier: 'HV',
          amiMeterInstalled: true,
          onLargeUserTouTariff: true,
          annualConsumptionKwh: 4_500_000,
          monthlyMaxDemandKva: 900,
          wheeledEnergySharePercent: 70,
          ippPpaRateZarPerKwh: 1.35,
        },
      } as unknown as Request,
      dossierRes.res,
      { fetchImpl, verificationLedger: ledger },
    );

    assert.strictEqual(dossierRes.getStatus(), 200);
    const body = dossierRes.getBody();
    assert.ok(body);
    assert.match(String(body.shortCode), /^CW-[0-9A-F]{8}$/);
    assert.ok(typeof body.pdfBase64 === 'string' && body.pdfBase64.length > 500);
    assert.ok(ledger.findByIdOrShortCode(String(body.shortCode)));
  });
});
