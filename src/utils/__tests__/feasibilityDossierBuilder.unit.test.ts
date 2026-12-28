/**
 * ============================================================
 * FILE: src/utils/__tests__/feasibilityDossierBuilder.unit.test.ts
 * PURPOSE:
 *   Unit and contract test suite for src/utils/feasibilityDossierBuilder.ts,
 *   verifying parity between FeasibilityDossierService and dossierPdfService
 *   local fallback payload construction as well as browser bundle isolation.
 *
 * RESPONSIBILITIES:
 *   - Verify valued residential and commercial parcels produce identical rates,
 *     zoning rights, statutory notices, and canonical SHA-256 seals
 *   - Verify unvalued parcels honor includeUnvaluedExplanatoryNote (true vs false)
 *   - Verify resolved vs unresolved/empty zoning codes and fail-closed sealing
 *   - Verify caller-specific fields (profile, tenantId, generatedAt, address, pdfBinarySha256)
 *   - Verify headless buildDossierPdfDocument fallback produces valid PDF bytes
 *   - Verify browser-safe import hygiene (no runtime node:crypto, ReportSealEngine,
 *     FeasibilityDossierService, or pdf-lib imports)
 *
 * ARCHITECTURE ROLE:
 *   Unit regression gate for the shared feasibility dossier builder module.
 *
 * KEY ELEMENTS:
 *   - buildBaseFeasibilityDossierPayload contract tests
 *   - FeasibilityDossierService / dossierPdfService parity checks
 *   - Static bundle-hygiene assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *   - pdf-lib (PDFDocument)
 *   - @/utils/feasibilityDossierBuilder
 *   - @/services/permitwise/FeasibilityDossierService
 *   - @/services/dossierPdfService
 *   - @/services/reports/browserSealDigest
 *   - @/types/spatial
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial creation alongside extraction of feasibilityDossierBuilder.ts.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import {
  buildBaseFeasibilityDossierPayload,
  SAPOA_JUDICIAL_NOTICE,
  UNVALUED_PARCEL_EXPLANATORY_NOTE,
  DOSSIER_LEGAL_STATUTORY_DISCLAIMER,
  DOSSIER_DATA_LICENSE_ATTRIBUTION,
  DOSSIER_CADASTRAL_SOURCE,
} from '@/utils/feasibilityDossierBuilder';
import { FeasibilityDossierService } from '@/services/permitwise/FeasibilityDossierService';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
import { buildDossierPdfDocument } from '@/services/dossierPdfService';
import {
  computeCanonicalPayloadDigestAsync,
  deriveShortCode,
} from '@/services/reports/browserSealDigest';
import type { CanonicalSealPayload } from '@/services/reports/types';
import type { ErfRecord } from '@/types/spatial';

const FIXED_TIMESTAMP = '2026-12-27T10:00:00.000Z';

const residentialErf: ErfRecord = {
  id: 'ERF-1029',
  erfNumber: '1029',
  propertyId: 'ERF-1029',
  allotmentArea: 'Claremont',
  suburb: 'Claremont',
  areaSqm: 540,
  zoning: 'SR1',
  lastValuation: 2850000,
  address: '14 Keurboom Road, Claremont',
  center: { lng: 18.465, lat: -33.985 },
};

const commercialErf: ErfRecord = {
  id: 'ERF-500',
  erfNumber: '500',
  propertyId: 'ERF-500',
  allotmentArea: 'Cape Town',
  suburb: 'Cape Town City Centre',
  areaSqm: 1200,
  zoning: 'GB1',
  lastValuation: 18500000,
  address: '100 Bree Street, Cape Town',
  center: { lng: 18.42, lat: -33.92 },
};

describe('feasibilityDossierBuilder: shared pure browser-safe builder', () => {
  test('1. Valued residential parcel produces identical output and canonical SHA-256 seal across builder and FeasibilityDossierService', async () => {
    const hazardEval = EnvironmentalHazardService.evaluateCoordinate([
      residentialErf.center.lng,
      residentialErf.center.lat,
    ]);
    const environmentalHazards = {
      ...hazardEval,
      evaluatedAt: FIXED_TIMESTAMP,
    };

    const fromBuilder = await buildBaseFeasibilityDossierPayload({
      erfNumber: '1029',
      sg26Code: 'ERF-1029',
      suburb: 'Claremont',
      extentM2: 540,
      zoningCode: 'SR1',
      municipalValuationZar: 2850000,
      profile: 'TIER_1_FACTUAL',
      tenantId: 'tenant-abc',
      generatedAt: FIXED_TIMESTAMP,
      dossierId: 'DOS-1029-FIXED',
      address: '14 Keurboom Road, Claremont',
      includeUnvaluedExplanatoryNote: true,
      environmentalHazards,
    });

    const fromService = await FeasibilityDossierService.generateDossier(residentialErf, {
      profile: 'TIER_1_FACTUAL',
      tenantId: 'tenant-abc',
      fixedTimestamp: FIXED_TIMESTAMP,
    });

    assert.deepStrictEqual(
      { ...fromBuilder, dossierId: 'NORM' },
      { ...fromService, dossierId: 'NORM' }
    );

    const expectedSeal = await computeCanonicalPayloadDigestAsync({
      erf: '1029',
      extentM2: 540,
      zoningCode: 'SR1',
      sg26Code: 'ERF-1029',
      valuationZar: 2850000,
      profile: 'TIER_1_FACTUAL',
      generatedAt: FIXED_TIMESTAMP,
      tenantId: 'tenant-abc',
      environmentalHazards: {
        verdict: hazardEval.verdict,
        primaryHazardId: hazardEval.primaryHazard?.hazardId ?? null,
        primaryHazardType: hazardEval.primaryHazard?.hazardType ?? null,
        hazardIds: hazardEval.allHazards.map((h) => h.hazardId),
        nearestDistanceMeters: hazardEval.nearestDistanceMeters,
        floodRiskTier: null,
        wildfireStatus: null,
        wildfireRiskTier: null,
        wildfireRiskScore: null,
        ndviStatus: null,
        ndviSceneId: null,
        solarStatus: null,
        solarAnnualPvYieldKwh: null,
      },
    } as unknown as CanonicalSealPayload);

    assert.strictEqual(fromBuilder.legalAndProvenance.cryptographicSealSha256, expectedSeal);
    assert.strictEqual(fromBuilder.legalAndProvenance.shortCode, deriveShortCode(expectedSeal));
    assert.strictEqual(fromBuilder.municipalRates.judicialNotice, SAPOA_JUDICIAL_NOTICE);
    assert.strictEqual(fromBuilder.legalAndProvenance.statutoryDisclaimer, DOSSIER_LEGAL_STATUTORY_DISCLAIMER);
    assert.strictEqual(fromBuilder.legalAndProvenance.dataLicenseAttribution, DOSSIER_DATA_LICENSE_ATTRIBUTION);
    assert.strictEqual(fromBuilder.legalAndProvenance.cadastralSource, DOSSIER_CADASTRAL_SOURCE);
  });

  test('2. Valued commercial parcel computes commercial sliding-scale and 1.308% interim rates identically', async () => {
    const commercialHazard = {
      ...EnvironmentalHazardService.evaluateCoordinate([
        commercialErf.center.lng,
        commercialErf.center.lat,
      ]),
      evaluatedAt: FIXED_TIMESTAMP,
    };

    const fromBuilder = await buildBaseFeasibilityDossierPayload({
      erfNumber: '500',
      sg26Code: 'ERF-500',
      suburb: 'Cape Town City Centre',
      extentM2: 1200,
      zoningCode: 'gb1',
      municipalValuationZar: 18500000,
      profile: 'TIER_1_FACTUAL',
      tenantId: 'public',
      generatedAt: FIXED_TIMESTAMP,
      address: '100 Bree Street, Cape Town',
      includeUnvaluedExplanatoryNote: true,
      environmentalHazards: commercialHazard,
    });

    const fromService = await FeasibilityDossierService.generateDossier(commercialErf, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp: FIXED_TIMESTAMP,
    });

    assert.deepStrictEqual(fromBuilder.municipalRates, fromService.municipalRates);
    assert.strictEqual(fromBuilder.municipalRates.interimUniformModel.rateFactor, 0.01308);
    assert.match(fromBuilder.municipalRates.interimUniformModel.description, /1\.308% Commercial Base/);
    assert.strictEqual(
      fromBuilder.legalAndProvenance.cryptographicSealSha256,
      fromService.legalAndProvenance.cryptographicSealSha256
    );
  });

  test('3. Unvalued parcels honor includeUnvaluedExplanatoryNote (included for service, omitted for fallback)', async () => {
    const withNote = await buildBaseFeasibilityDossierPayload({
      erfNumber: '999',
      sg26Code: 'ERF-999',
      suburb: 'Hout Bay',
      extentM2: 800,
      zoningCode: 'SR1',
      municipalValuationZar: 0,
      profile: 'TIER_1_FACTUAL',
      generatedAt: FIXED_TIMESTAMP,
      includeUnvaluedExplanatoryNote: true,
    });

    const withoutNote = await buildBaseFeasibilityDossierPayload({
      erfNumber: '999',
      sg26Code: 'ERF-999',
      suburb: 'Hout Bay',
      extentM2: 800,
      zoningCode: 'SR1',
      municipalValuationZar: 0,
      profile: 'TIER_1_FACTUAL',
      generatedAt: FIXED_TIMESTAMP,
      includeUnvaluedExplanatoryNote: false,
    });

    assert.strictEqual(withNote.municipalRates.valuationStatus, 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED');
    assert.strictEqual(withNote.municipalRates.valuationZar, null);
    assert.strictEqual(withNote.municipalRates.promulgatedModel.monthlyRatesZar, null);
    assert.strictEqual(withNote.municipalRates.interimUniformModel.monthlyRatesZar, null);
    assert.strictEqual(withNote.municipalRates.explanatoryNote, UNVALUED_PARCEL_EXPLANATORY_NOTE);

    assert.strictEqual(withoutNote.municipalRates.valuationStatus, 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED');
    assert.strictEqual(withoutNote.municipalRates.explanatoryNote, undefined);
    assert.strictEqual('explanatoryNote' in withoutNote.municipalRates, false);

    // Canonical seal is identical because explanatoryNote is display copy outside the canonical seal payload
    assert.strictEqual(
      withNote.legalAndProvenance.cryptographicSealSha256,
      withoutNote.legalAndProvenance.cryptographicSealSha256
    );
  });

  test('4. Unresolved and empty zoning codes fail closed while callers retain their own default normalization', async () => {
    const emptyZone = await buildBaseFeasibilityDossierPayload({
      erfNumber: '1029',
      sg26Code: 'ERF-1029',
      suburb: 'Claremont',
      extentM2: 540,
      zoningCode: '',
      municipalValuationZar: 2850000,
      profile: 'TIER_1_FACTUAL',
      generatedAt: FIXED_TIMESTAMP,
      includeUnvaluedExplanatoryNote: true,
    });

    const unknownZone = await buildBaseFeasibilityDossierPayload({
      erfNumber: '1029',
      sg26Code: 'ERF-1029',
      suburb: 'Claremont',
      extentM2: 540,
      zoningCode: 'MU3',
      municipalValuationZar: 2850000,
      profile: 'TIER_1_FACTUAL',
      generatedAt: FIXED_TIMESTAMP,
      includeUnvaluedExplanatoryNote: true,
    });

    for (const payload of [emptyZone, unknownZone]) {
      assert.strictEqual(payload.zoning.code, 'UNAVAILABLE');
      assert.strictEqual(payload.zoning.category, 'UNAVAILABLE');
      assert.deepStrictEqual(payload.zoning.primaryRights, []);
      assert.deepStrictEqual(payload.zoning.consentUses, []);
      assert.deepStrictEqual(payload.zoning.prohibitedUses, ['Not determined — zoning unavailable']);
    }

    assert.strictEqual(
      emptyZone.legalAndProvenance.cryptographicSealSha256,
      unknownZone.legalAndProvenance.cryptographicSealSha256,
      'Both empty and unrecognised zones seal as ZONING_UNAVAILABLE'
    );
  });

  test('5. Optional pdfBinarySha256 and address fields are forwarded only when provided', async () => {
    const fakePdfSha = 'a'.repeat(64);
    const withOptionals = await buildBaseFeasibilityDossierPayload({
      erfNumber: '1029',
      sg26Code: 'ERF-1029',
      suburb: 'Claremont',
      extentM2: 540,
      zoningCode: 'SR1',
      municipalValuationZar: 2850000,
      profile: 'TIER_2_FEASIBILITY',
      generatedAt: FIXED_TIMESTAMP,
      address: '14 Keurboom Road',
      pdfBinarySha256: fakePdfSha,
      includeUnvaluedExplanatoryNote: true,
    });

    const withoutOptionals = await buildBaseFeasibilityDossierPayload({
      erfNumber: '1029',
      sg26Code: 'ERF-1029',
      suburb: 'Claremont',
      extentM2: 540,
      zoningCode: 'SR1',
      municipalValuationZar: 2850000,
      profile: 'TIER_2_FEASIBILITY',
      generatedAt: FIXED_TIMESTAMP,
      includeUnvaluedExplanatoryNote: false,
    });

    assert.strictEqual(withOptionals.property.address, '14 Keurboom Road');
    assert.strictEqual(withOptionals.legalAndProvenance.pdfBinarySha256, fakePdfSha);

    assert.strictEqual('address' in withoutOptionals.property, false);
    assert.strictEqual('pdfBinarySha256' in withoutOptionals.legalAndProvenance, false);
  });

  test('6. Headless buildDossierPdfDocument fallback delegates to shared builder and produces valid PDF with CW- shortCode', async () => {
    assert.strictEqual(typeof (globalThis as Record<string, unknown>).window, 'undefined');

    const pdfBytes = await buildDossierPdfDocument({
      erfNumber: '1029',
      suburb: 'Claremont',
      coordinates: [18.465, -33.985],
      extentM2: 540,
      municipalValuationZar: 0,
    });

    assert.ok(pdfBytes instanceof Uint8Array);
    assert.ok(pdfBytes.length > 2000);
    const loadedDoc = await PDFDocument.load(pdfBytes);
    assert.ok(loadedDoc.getPageCount() >= 1);
    assert.match(loadedDoc.getSubject() || '', /CW-[A-F0-9]{8}/);
  });

  test('7. Bundle Hygiene: feasibilityDossierBuilder.ts has zero runtime imports of server-only or PDF modules and dossierPdfService.ts removed sha256HexBrowserSafe', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const stripComments = (src: string) =>
      src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

    const builderSrc = stripComments(
      fs.readFileSync(path.resolve(here, '../feasibilityDossierBuilder.ts'), 'utf8')
    );
    const dossierPdfSrc = stripComments(
      fs.readFileSync(path.resolve(here, '../../services/dossierPdfService.ts'), 'utf8')
    );

    assert.doesNotMatch(
      builderSrc,
      /['"]node:crypto['"]/,
      'feasibilityDossierBuilder.ts must never reference node:crypto'
    );
    assert.doesNotMatch(
      builderSrc,
      /^\s*import\s+(?!type\b)[^;]*?from\s+['"][^'"]*(?:ReportSealEngine|FeasibilityDossierService|pdf-lib)['"]/m,
      'feasibilityDossierBuilder.ts must never runtime-import ReportSealEngine, FeasibilityDossierService, or pdf-lib'
    );
    assert.doesNotMatch(
      dossierPdfSrc,
      /\bsha256HexBrowserSafe\b/,
      'dossierPdfService.ts must remove the local sha256HexBrowserSafe helper'
    );
  });
});
