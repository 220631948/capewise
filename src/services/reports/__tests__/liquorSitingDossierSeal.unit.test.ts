/**
 * ============================================================
 * FILE: src/services/reports/__tests__/liquorSitingDossierSeal.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying deterministic SHA-256 payload and PDF artefact digests
 *   for 'liquor_siting_dossier' reports via ReportSealEngine and zero-PII
 *   public verification sanitization via ReportVerificationService.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateLiquorCompliance } from '../../permitwise/LiquorComplianceService';
import { buildAndSealLiquorSitingDossier } from '../liquorSitingDossierSeal';
import { computeArtifactDigest, computeCanonicalPayloadDigest } from '../ReportSealEngine';
import { sanitizePublicVerification } from '../ReportVerificationService';

describe('liquor_siting_dossier cryptographic sealing & zero-PII verification', () => {
  it('produces valid PDF bytes with deterministic SHA-256 payload and artefact digests', async () => {
    const compliance = evaluateLiquorCompliance({
      zoningCode: 'GB1',
      licenceType: 'off_consumption',
      venueSubtype: 'liquor_shop',
      proposedTradingWindow: {
        closingHour24: 20,
        sundayTradingRequested: true,
      },
    });

    const fixedTimestamp = '2026-12-31T10:00:00.000Z';
    const input = {
      parcelId: 'cct-1042',
      erfNumber: '1042',
      allotmentArea: 'Cape Town City Centre',
      zoningCode: 'GB1',
      coordinates: [18.4241, -33.9249] as const,
      compliance,
      sensitiveScreening: null,
      generatedAt: fixedTimestamp,
    };

    const options = {
      tenantId: 'tenant-confidential-law-firm-99',
      valuationZar: 4500000,
      monthlyRatesZar: 3200,
      generatedByUserId: 'uid-private-attorney-01',
    };

    const sealedA = await buildAndSealLiquorSitingDossier(input, options);
    const sealedB = await buildAndSealLiquorSitingDossier(input, options);

    // Valid PDF header (%PDF-)
    const header = Buffer.from(sealedA.pdfBytes.slice(0, 5)).toString('ascii');
    assert.equal(header, '%PDF-');
    assert.ok(sealedA.pdfBytes.byteLength > 1000);

    // Report type and seal record structure
    assert.equal(sealedA.sealRecord.reportType, 'liquor_siting_dossier');
    assert.match(sealedA.sealRecord.id, /^[0-9a-f]{64}$/);
    assert.match(sealedA.sealRecord.shortCode, /^CW-[0-9A-F]{8}$/);
    assert.equal(sealedA.sealRecord.id, sealedB.sealRecord.id);
    assert.equal(sealedA.sealRecord.shortCode, sealedB.sealRecord.shortCode);

    // Artefact digest matches exact PDF bytes
    assert.equal(
      sealedA.sealRecord.pdfBinarySha256,
      computeArtifactDigest(sealedA.pdfBytes),
    );
    assert.equal(
      sealedA.sealRecord.id,
      computeCanonicalPayloadDigest(JSON.parse(sealedA.sealRecord.canonicalJson)),
    );

    // Public verification strips tenantId and generatedByUserId (zero PII leak)
    const sanitized = sanitizePublicVerification(
      sealedA.sealRecord,
      {
        status: 'verified',
        sealId: sealedA.sealRecord.id,
        verifiedAt: fixedTimestamp,
        attestationText: 'Verified in CapeWise trust ledger',
      },
      { artifactSha256: sealedA.sealRecord.pdfBinarySha256 },
    );

    assert.equal(sanitized.status, 'verified');
    assert.equal(sanitized.artifactVerified, true);
    assert.equal(sanitized.erfNumber, '1042');
    assert.equal(sanitized.zoningCode, 'GB1');

    const serializedPublic = JSON.stringify(sanitized);
    assert.ok(!serializedPublic.includes('tenant-confidential-law-firm-99'), 'Must never leak tenantId');
    assert.ok(!serializedPublic.includes('uid-private-attorney-01'), 'Must never leak generatedByUserId');
    assert.equal('tenantId' in sanitized, false);
    assert.equal('generatedByUserId' in sanitized, false);
  });
});
