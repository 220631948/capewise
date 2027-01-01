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
import { PDFDocument } from 'pdf-lib';
import { evaluateLiquorCompliance } from '../../permitwise/LiquorComplianceService';
import type { LiquorSensitiveScreeningResult } from '../../permitwise/LiquorSensitiveSiteScreener';
import {
  buildBrandedFilename,
  computeContrastRatio,
  resolvePdfBranding,
} from '../../branding/pdfBrandingAdapter';
import { A4_PAGE_WIDTH, type PdfDrawRecord } from '../../pdf/pdfDocumentEngine';
import { buildLiquorSitingDossierPdf } from '../liquorSitingDossierPdf';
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

  it('prevents label-to-value overlaps, margin overflows, orphan headings, and footer collisions across all 5 sensitive-site categories and 9 sites', async () => {
    const compliance = evaluateLiquorCompliance({
      zoningCode: 'GB1',
      licenceType: 'on_consumption',
      venueSubtype: 'restaurant_bar',
      proposedTradingWindow: {
        closingHour24: 26,
        sundayTradingRequested: true,
      },
    });

    const sensitiveScreening: LiquorSensitiveScreeningResult = {
      coordinates: [18.4241, -33.9249],
      radiusMeters: 500,
      completenessStatus: 'PARTIAL_UNVERIFIED',
      clearApprovalBlocked: true,
      blockedReason:
        'Overpass sensitive-site layer timed out; manual Designated Liquor Officer (DLO) inspection is required before issuing a clear siting recommendation.',
      wardBoundary: {
        wardNumber: '115',
        wardName: 'Ward 115 — City Bowl',
        subcouncil: 'Subcouncil 16',
        suburbName: 'Cape Town City Centre',
        sourceAttribution: 'CoCT ODP Suburb Wards',
      },
      layers: {
        schools: {
          layer: 'schools',
          status: 'ATTESTED',
          attested: true,
          provenance: 'SERVER_VERIFIED_SPATIAL',
        },
        health: {
          layer: 'health',
          status: 'ATTESTED',
          attested: true,
          provenance: 'SERVER_VERIFIED_SPATIAL',
        },
        suburbWards: {
          layer: 'suburbWards',
          status: 'ATTESTED',
          attested: true,
          provenance: 'SERVER_VERIFIED_SPATIAL',
        },
        overpassSensitiveSites: {
          layer: 'overpassSensitiveSites',
          status: 'TIMED_OUT',
          attested: false,
          provenance: 'USER_SUPPLIED_UNVERIFIED',
          reason: 'Timeout after 6000ms',
        },
      },
      summaryCounts: {
        total: 9,
        schools: 2,
        healthFacilities: 2,
        placesOfWorship: 2,
        agedCare: 1,
        rehabilitationCentres: 2,
      },
      sites: [
        {
          id: 'site-1',
          name: 'Good Hope Seminary High School',
          category: 'school',
          categoryLabel: 'Educational Institution (School)',
          distanceMeters: 85,
          coordinates: [18.4245, -33.9252],
          sourceLayer: 'schools',
          sourceAttribution: 'CoCT ODP',
          wclaClause: 'WCLA s34(1)(e)(iii)',
        },
        {
          id: 'site-2',
          name: 'St Georges Cathedral',
          category: 'place_of_worship',
          categoryLabel: 'Religious Institution (Place of Worship)',
          distanceMeters: 112,
          coordinates: [18.4231, -33.9255],
          sourceLayer: 'overpassSensitiveSites',
          sourceAttribution: 'OSM Overpass',
          wclaClause: 'WCLA s34(1)(e)(v)',
        },
        {
          id: 'site-3',
          name: 'Cape Town Central Recovery Centre',
          category: 'rehabilitation_centre',
          categoryLabel: 'Drug / Alcohol Dependency Rehabilitation Centre',
          distanceMeters: 148,
          coordinates: [18.4252, -33.9241],
          sourceLayer: 'overpassSensitiveSites',
          sourceAttribution: 'OSM Overpass',
          wclaClause: 'WCLA s34(1)(e)(iv)',
        },
        {
          id: 'site-4',
          name: 'City Bowl Community Clinic',
          category: 'health_facility',
          categoryLabel: 'Health / Clinic Facility',
          distanceMeters: 190,
          coordinates: [18.4228, -33.9238],
          sourceLayer: 'health',
          sourceAttribution: 'CoCT ODP',
          wclaClause: 'WCLA s34(1)(e)(iv)',
        },
        {
          id: 'site-5',
          name: 'Gardens Senior Care Home',
          category: 'aged_care',
          categoryLabel: 'Aged / Frail Care Facility',
          distanceMeters: 235,
          coordinates: [18.4215, -33.9261],
          sourceLayer: 'overpassSensitiveSites',
          sourceAttribution: 'OSM Overpass',
          wclaClause: 'WCLA s34(1)(e)(ii)',
        },
        {
          id: 'site-6',
          name: 'Jan van Riebeeck Primary School',
          category: 'school',
          categoryLabel: 'Educational Institution (School)',
          distanceMeters: 280,
          coordinates: [18.4201, -33.9269],
          sourceLayer: 'schools',
          sourceAttribution: 'CoCT ODP',
          wclaClause: 'WCLA s34(1)(e)(iii)',
        },
        {
          id: 'site-7',
          name: 'Auwal Mosque Bo-Kaap',
          category: 'place_of_worship',
          categoryLabel: 'Religious Institution (Place of Worship)',
          distanceMeters: 340,
          coordinates: [18.4188, -33.9222],
          sourceLayer: 'overpassSensitiveSites',
          sourceAttribution: 'OSM Overpass',
          wclaClause: 'WCLA s34(1)(e)(v)',
        },
        {
          id: 'site-8',
          name: 'Western Cape Sobriety Clinic',
          category: 'rehabilitation_centre',
          categoryLabel: 'Drug / Alcohol Dependency Rehabilitation Centre',
          distanceMeters: 410,
          coordinates: [18.4271, -33.9278],
          sourceLayer: 'overpassSensitiveSites',
          sourceAttribution: 'OSM Overpass',
          wclaClause: 'WCLA s34(1)(e)(iv)',
        },
        {
          id: 'site-9',
          name: 'District Six Community Health Centre',
          category: 'health_facility',
          categoryLabel: 'Health / Clinic Facility',
          distanceMeters: 465,
          coordinates: [18.4285, -33.9285],
          sourceLayer: 'health',
          sourceAttribution: 'CoCT ODP',
          wclaClause: 'WCLA s34(1)(e)(iv)',
        },
      ],
      screenedAt: '2026-12-31T10:00:00.000Z',
    };

    let records: readonly PdfDrawRecord[] = [];
    const pdfBytes = await buildLiquorSitingDossierPdf({
      parcelId: 'cct-1042',
      erfNumber: '1042',
      allotmentArea: 'Cape Town City Centre',
      zoningCode: 'GB1',
      coordinates: [18.4241, -33.9249],
      compliance,
      sensitiveScreening,
      generatedAt: '2026-12-31T10:00:00.000Z',
      sealShortCode: 'CW-1234ABCD',
      sealDigestHex: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      onDrawRecords: (recs) => {
        records = recs;
      },
    });

    assert.ok(pdfBytes.byteLength > 1000);
    assert.ok(records.length > 0);

    const marginX = 44;
    const contentRight = A4_PAGE_WIDTH - marginX;
    const byPage = new Map<number, PdfDrawRecord[]>();
    for (const rec of records) {
      assert.ok(rec.x >= marginX - 0.5, `Left overflow for "${rec.text}" at x=${rec.x}`);
      assert.ok(
        rec.x + rec.width <= contentRight + 0.5,
        `Right overflow for "${rec.text}" at right=${rec.x + rec.width}`,
      );
      const list = byPage.get(rec.pageIndex) ?? [];
      list.push(rec);
      byPage.set(rec.pageIndex, list);
    }

    const totalPages = byPage.size;
    assert.ok(totalPages >= 2, `Expected >= 2 pages for 9-site fixture (got ${totalPages})`);

    for (const [pageIndex, pageRecords] of byPage.entries()) {
      // Zero horizontal overlaps on the same line (covers key-value label/value and footer seal/Page X of Y)
      for (let i = 0; i < pageRecords.length; i += 1) {
        for (let j = i + 1; j < pageRecords.length; j += 1) {
          const a = pageRecords[i];
          const b = pageRecords[j];
          const sameLine = Math.abs(a.y - b.y) < Math.min(a.size, b.size) * 0.75;
          if (sameLine) {
            const aRight = a.x + a.width;
            const bRight = b.x + b.width;
            const overlap = a.x < bRight + 0.5 && b.x < aRight + 0.5;
            assert.equal(
              overlap,
              false,
              `Page ${pageIndex}: horizontal overlap between "${a.text}" [${a.x.toFixed(1)}, ${aRight.toFixed(1)}] and "${b.text}" [${b.x.toFixed(1)}, ${bRight.toFixed(1)}]`,
            );
          }
        }
      }

      // Zero body-to-footer collisions
      const footerRecs = pageRecords.filter((r) => r.zone === 'footer');
      const bodyRecs = pageRecords.filter((r) => r.zone === 'body');
      assert.ok(footerRecs.length > 0, `Expected footer draw records on page ${pageIndex}`);
      const highestFooterTop = Math.max(...footerRecs.map((f) => f.y + f.size));
      for (const b of bodyRecs) {
        assert.ok(
          b.y >= highestFooterTop + 1,
          `Page ${pageIndex}: body "${b.text}" (y=${b.y.toFixed(1)}) collided with footer top=${highestFooterTop.toFixed(1)}`,
        );
      }

      // Every page displays accurate Page X of Y numbering and seal short-code
      assert.ok(
        footerRecs.some((f) => f.text === `Page ${pageIndex + 1} of ${totalPages}`),
        `Page ${pageIndex}: missing "Page ${pageIndex + 1} of ${totalPages}" footer`,
      );
      assert.ok(
        footerRecs.some((f) => f.text.includes('CW-1234ABCD')),
        `Page ${pageIndex}: missing seal short-code in footer`,
      );
    }

    // Zero orphan section headings
    const headings = records.filter((r) => r.zone === 'body' && /^[1-5]\.\s/.test(r.text));
    assert.equal(headings.length, 5, 'Expected all 5 numbered section headings');
    for (const heading of headings) {
      const hasContentBelow = records.some(
        (r) => r.pageIndex === heading.pageIndex && r.zone === 'body' && r.y < heading.y - 2,
      );
      assert.equal(
        hasContentBelow,
        true,
        `Orphan section heading "${heading.text}" on page ${heading.pageIndex}`,
      );
    }
  });

  it('applies Enterprise white-label branding with >= 4.5:1 WCAG AA contrast, branded metadata/filename, and deterministic sealing', async () => {
    const compliance = evaluateLiquorCompliance({
      zoningCode: 'GB1',
      licenceType: 'off_consumption',
      venueSubtype: 'liquor_shop',
    });

    const enterpriseBranding = resolvePdfBranding(
      {
        agencyName: 'Vanguard Licensing Attorneys',
        whiteLabeling: true,
        primaryColorHex: '#fef08a',
        customDisclaimer: 'Prepared exclusively for Vanguard Licensing Attorneys client review.',
      },
      { enterpriseEligible: true },
    );

    // WCAG AA >= 4.5:1 contrast on light primary hex
    const darkBannerContrast = computeContrastRatio(
      enterpriseBranding.primaryDarkOnColorRgb,
      enterpriseBranding.primaryDarkRgb,
    );
    assert.ok(
      darkBannerContrast >= 4.5,
      `Expected >= 4.5:1 contrast on white-label banner, got ${darkBannerContrast.toFixed(2)}`,
    );

    // Branded filename replaces CapeWise prefix
    const brandedFilename = buildBrandedFilename(
      enterpriseBranding,
      'WCLA_Liquor_Siting_Dossier_1042_CW-TEST0001.pdf',
      { defaultFilename: 'CapeWise_WCLA_Liquor_Siting_Dossier_1042_CW-TEST0001.pdf' },
    );
    assert.equal(
      brandedFilename,
      'Vanguard_Licensing_Attorneys_WCLA_Liquor_Siting_Dossier_1042_CW-TEST0001.pdf',
    );

    let records: readonly PdfDrawRecord[] = [];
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
      onDrawRecords: (recs: readonly PdfDrawRecord[]) => {
        records = recs;
      },
    };

    const sealedA = await buildAndSealLiquorSitingDossier(input, {
      tenantId: 'tenant-vanguard-enterprise',
      generatedByUserId: 'uid-vanguard-partner',
      branding: enterpriseBranding,
    });
    const sealedB = await buildAndSealLiquorSitingDossier(input, {
      tenantId: 'tenant-vanguard-enterprise',
      generatedByUserId: 'uid-vanguard-partner',
      branding: enterpriseBranding,
    });

    // Deterministic SHA-256 payload and PDF artefact digests
    assert.equal(sealedA.sealRecord.id, sealedB.sealRecord.id);
    assert.equal(sealedA.sealRecord.pdfBinarySha256, sealedB.sealRecord.pdfBinarySha256);
    assert.equal(
      sealedA.sealRecord.pdfBinarySha256,
      computeArtifactDigest(sealedA.pdfBytes),
    );

    // PDF metadata uses Enterprise agency name rather than hardcoded CapeWise
    const loadedDoc = await PDFDocument.load(sealedA.pdfBytes);
    assert.ok(loadedDoc.getTitle()?.includes('Vanguard Licensing Attorneys'));
    assert.equal(loadedDoc.getAuthor(), 'Vanguard Licensing Attorneys');
    assert.ok(loadedDoc.getCreator()?.includes('Vanguard Licensing Attorneys'));

    // Header and footer draw records reflect Enterprise branding
    assert.ok(
      records.some((r) => r.zone === 'header' && r.text.includes('VANGUARD LICENSING ATTORNEYS')),
      'Expected Enterprise agency name in header banner',
    );
    assert.ok(
      records.some(
        (r) =>
          r.zone === 'footer' &&
          r.text.includes('Vanguard Licensing Attorneys WCLA Public-Interest Siting Dossier'),
      ),
      'Expected Enterprise agency name in footer notice',
    );
  });
});
