/**
 * ============================================================
 * FILE: src/services/reports/__tests__/filmEventsBriefSeal.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying A4 PDF generation without WinAnsi errors and
 *   deterministic SHA-256 cryptographic sealing for reportType
 *   'film_events_scouting_brief', compatible with /verify/:sealId.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { buildAndSealFilmEventsBrief } from '../filmEventsBriefSeal';
import { screenFilmEventsCompliance } from '../../permitwise/filmEventsComplianceScreener';
import { calculateDailySolarWindows } from '../../../utils/solarPosition';
import { computeArtifactDigest, computeCanonicalPayloadDigest } from '../ReportSealEngine';
import { sanitizePublicVerification } from '../ReportVerificationService';

const BO_KAAP_COORDS: [number, number] = [18.4145, -33.9212];

describe('film_events_scouting_brief PDF & cryptographic sealing', () => {
  it('renders a valid A4 PDF without WinAnsi errors and produces a verifiable CW- seal', async () => {
    const compliance = screenFilmEventsCompliance({
      mode: 'film',
      scalePreset: 'medium',
      requiresRoadClosure: true,
      usesAmplifiedSoundOrGenerators: true,
      inHeritageOverlay: true,
      unknownCoverageCount: 1,
      unknownCoverageLayers: ['Coastal Management Line'],
    });
    const solar = calculateDailySolarWindows(BO_KAAP_COORDS, '2026-12-21');
    const fixedTimestamp = '2026-12-01T10:00:00.000Z';

    const input = {
      parcelId: 'cct-erf-1234',
      erfNumber: '1234',
      allotmentArea: 'Bo-Kaap — Cape Town', // includes Unicode em-dash to test WinAnsi sanitization
      zoningCode: 'GR2',
      coordinates: BO_KAAP_COORDS,
      shootDateIso: '2026-12-21',
      compliance,
      screening: null,
      solar,
      generatedAt: fixedTimestamp,
    };

    const sealedA = await buildAndSealFilmEventsBrief(input, { tenantId: 'public-guest-screener' });
    const sealedB = await buildAndSealFilmEventsBrief(input, { tenantId: 'public-guest-screener' });

    assert.equal(sealedA.sealRecord.reportType, 'film_events_scouting_brief');
    assert.match(sealedA.sealRecord.shortCode, /^CW-[0-9A-F]{8}$/);
    assert.equal(sealedA.sealRecord.id.length, 64);
    assert.equal(sealedA.sealRecord.id, sealedB.sealRecord.id);
    assert.equal(sealedA.sealRecord.shortCode, sealedB.sealRecord.shortCode);
    assert.equal(sealedA.sealRecord.pdfBinarySha256, computeArtifactDigest(sealedA.pdfBytes));
    assert.equal(
      sealedA.sealRecord.id,
      computeCanonicalPayloadDigest(JSON.parse(sealedA.sealRecord.canonicalJson)),
    );

    // Verify valid A4 PDF structure via pdf-lib
    const parsedPdf = await PDFDocument.load(sealedA.pdfBytes);
    assert.ok(parsedPdf.getPageCount() >= 1);
    const firstPageSize = parsedPdf.getPage(0).getSize();
    assert.ok(Math.abs(firstPageSize.width - 595.28) < 1);
    assert.ok(Math.abs(firstPageSize.height - 841.89) < 1);

    // Verify compatibility with ReportVerificationService (/verify/:sealId) and zero-PII sanitization
    const verification = sanitizePublicVerification(
      sealedA.sealRecord,
      {
        status: 'verified',
        sealId: sealedA.sealRecord.id,
        verifiedAt: fixedTimestamp,
        attestationText: 'Verified in CapeWise trust ledger',
      },
      { artifactSha256: sealedA.sealRecord.pdfBinarySha256 },
    );

    assert.equal(verification.status, 'verified');
    assert.equal(verification.shortCode, sealedA.sealRecord.shortCode);
    assert.equal(verification.artifactVerified, true);
    assert.ok(
      verification.claims.professionalApprovalClaim.includes('Film Permit Office'),
      'verification claim must reflect film & events indicative advisory disclaimer',
    );
    assert.equal('tenantId' in verification, false);
  });
});
