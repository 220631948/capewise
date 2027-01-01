/**
 * ============================================================
 * FILE: src/services/reports/__tests__/signagePrescreenDossierSeal.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying server-side sealing for Outdoor Advertising & DOOH
 *   pre-screen dossiers ('signage_prescreen_dossier'), unsealed draft omission
 *   of CW- short codes and /verify/ URLs for both WCLA and Signage builders,
 *   and HTTP error mapping for client workbenches.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import {
  SignageControlAreaService,
  type SignageScreeningResult,
} from '../../planning/SignageControlAreaService';
import type { HeritageStatusResult } from '../../planning/hpozLiveAdapter';
import type {
  BoundedQueryResult,
  ParkOverlayFeature,
  ResidentialParcelZoneFeature,
  RoadCenterlineSegment,
  ScenicOverlayFeature,
} from '../../planning/signageSpatialAdapter';
import { evaluateLiquorCompliance } from '../../permitwise/LiquorComplianceService';
import { buildLiquorSitingDossierPdf } from '../liquorSitingDossierPdf';
import { buildAndSealSignagePrescreenDossier } from '../signagePrescreenDossierSeal';
import { computeArtifactDigest, computeCanonicalPayloadDigest } from '../ReportSealEngine';
import { sanitizePublicVerification } from '../ReportVerificationService';
import { mapDossierExportError } from '../../../utils/dossierExportErrors';

async function extractPdfText(pdfBytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(pdfBytes);
  const chunks: string[] = [];
  for (const page of doc.getPages()) {
    const contents = page.node.Contents();
    const streams: PDFRawStream[] = [];
    if (contents instanceof PDFRawStream) {
      streams.push(contents);
    } else if (contents instanceof PDFArray) {
      for (let i = 0; i < contents.size(); i += 1) {
        const item = doc.context.lookup(contents.get(i));
        if (item instanceof PDFRawStream) streams.push(item);
      }
    }
    for (const st of streams) {
      const filter = st.dict.lookup(PDFName.of('Filter'));
      const raw = st.contents;
      const buf = filter && String(filter).includes('FlateDecode') ? inflateSync(raw) : Buffer.from(raw);
      const latin = buf.toString('latin1');
      for (const match of latin.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) {
        chunks.push(Buffer.from(match[1], 'hex').toString('latin1'));
      }
    }
  }
  return chunks.join(' ');
}

function makeEmptyLiveResult<T>(endpointUrl: string): BoundedQueryResult<T> {
  return {
    status: 'LIVE',
    records: [],
    endpointUrl,
    envelope: [18.48, -33.93, 18.50, -33.91],
    retrievedAt: '2027-01-01T10:00:00.000Z',
    fromCache: false,
    failureReason: null,
  };
}

function makeClearHeritage(): HeritageStatusResult {
  return {
    verdict: 'OUTSIDE_MAPPED_EXTENT',
    status: 'clear',
    zoneId: null,
    zoneName: null,
    grade: null,
    protectionTier: null,
    permitRequired: false,
    advisoryReview: false,
    distanceMeters: 420,
    provenanceNote: 'Outside mapped HPOZ.',
    proclamationGazette: null,
    section34: {
      yearBuilt: null,
      ageYears: null,
      isStructureAge60Plus: null,
      source: 'unverified',
      section34Triggered: false,
      advisoryNotice: 'Unverified.',
    },
    isStructureAge60Plus: null,
    structureAgeYears: null,
    datasetId: 'DATA-022',
    datasetVersionDate: '2026-12-31',
    retrievedAt: '2027-01-01T10:00:00.000Z',
    dataSource: 'cct-odp-split3-live',
  };
}

async function createSampleSignageScreening(): Promise<SignageScreeningResult> {
  return SignageControlAreaService.screenParcel(
    {
      erfNumber: '4812',
      parcelId: 'cct-4812',
      suburb: 'Paarden Eiland',
      coordinates: [18.4915, -33.9212],
      zoningCode: 'GI1',
      parcelAreaM2: 3150,
      signFormat: 'rooftop_dooh',
      rateCard: null,
    },
    {
      prefetched: {
        heritage: makeClearHeritage(),
        roads: makeEmptyLiveResult<RoadCenterlineSegment>('roads'),
        scenic: makeEmptyLiveResult<ScenicOverlayFeature>('scenic'),
        parks: makeEmptyLiveResult<ParkOverlayFeature>('parks'),
        residential: makeEmptyLiveResult<ResidentialParcelZoneFeature>('zoning'),
      },
    },
  );
}

describe('signage_prescreen_dossier cryptographic sealing & unsealed draft guards', () => {
  it('seals signage pre-screen dossiers with real parcel area, deterministic SHA-256, and zero-PII public verification', async () => {
    const screening = await createSampleSignageScreening();
    const fixedTimestamp = '2027-01-01T10:00:00.000Z';

    const input = {
      parcelId: 'cct-4812',
      erfNumber: '4812',
      allotmentArea: 'Paarden Eiland',
      zoningCode: 'GI1',
      extentM2: 3150,
      coordinates: [18.4915, -33.9212] as const,
      screening,
      signFormat: 'rooftop_dooh' as const,
      generatedAt: fixedTimestamp,
    };

    const options = {
      tenantId: 'tenant-dooh-operator-88',
      valuationZar: 12500000,
      monthlyRatesZar: 0,
      generatedByUserId: 'uid-dooh-planner-07',
    };

    const sealedA = await buildAndSealSignagePrescreenDossier(input, options);
    const sealedB = await buildAndSealSignagePrescreenDossier(input, options);

    assert.equal(Buffer.from(sealedA.pdfBytes.slice(0, 5)).toString('ascii'), '%PDF-');
    assert.equal(sealedA.sealRecord.reportType, 'signage_prescreen_dossier');
    assert.equal(sealedA.sealRecord.tenantId, 'tenant-dooh-operator-88');
    assert.match(sealedA.sealRecord.id, /^[0-9a-f]{64}$/);
    assert.match(sealedA.sealRecord.shortCode, /^CW-[0-9A-F]{8}$/);
    assert.equal(sealedA.sealRecord.id, sealedB.sealRecord.id);
    assert.equal(sealedA.sealRecord.shortCode, sealedB.sealRecord.shortCode);

    // Canonical payload records real parcel area (3150 m2), not 540 m2
    const parsedCanonical = JSON.parse(sealedA.sealRecord.canonicalJson);
    assert.equal(parsedCanonical.signageExtentM2, 3150);
    assert.equal(parsedCanonical.tenantId, 'tenant-dooh-operator-88');

    // Artefact digest matches exact PDF bytes
    assert.equal(
      sealedA.sealRecord.pdfBinarySha256,
      computeArtifactDigest(sealedA.pdfBytes),
    );
    assert.equal(
      sealedA.sealRecord.id,
      computeCanonicalPayloadDigest(parsedCanonical),
    );

    // Printed PDF includes server shortCode and verify URL
    const pdfText = await extractPdfText(sealedA.pdfBytes);
    assert.ok(pdfText.includes(sealedA.sealRecord.shortCode));
    assert.ok(pdfText.includes(`https://capewise.io/verify/${sealedA.sealRecord.shortCode}`));
    assert.ok(!pdfText.includes('tenant-dooh-operator-88'), 'PDF must not print internal tenantId');

    // Public verification strips PII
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
    const serialized = JSON.stringify(sanitized);
    assert.ok(!serialized.includes('tenant-dooh-operator-88'));
    assert.ok(!serialized.includes('uid-dooh-planner-07'));
  });

  it('omits CW- short codes and /verify/ URLs on unsealed buildLiquorSitingDossierPdf drafts', async () => {
    const compliance = evaluateLiquorCompliance({
      zoningCode: 'GB1',
      licenceType: 'on_consumption',
      venueSubtype: 'restaurant_bar',
    });

    const draftPdfBytes = await buildLiquorSitingDossierPdf({
      parcelId: 'cct-1042',
      erfNumber: '1042',
      allotmentArea: 'Cape Town City Centre',
      zoningCode: 'GB1',
      coordinates: [18.4241, -33.9249],
      compliance,
      sensitiveScreening: null,
      generatedAt: '2027-01-01T10:00:00.000Z',
    });

    const text = await extractPdfText(draftPdfBytes);
    assert.ok(text.includes('UNSEALED DRAFT'), 'Unsealed WCLA PDF must show explicit unsealed draft label');
    assert.ok(!/CW-[0-9A-F]{8}/i.test(text), 'Unsealed WCLA PDF must never print a CW- short code');
    assert.ok(!text.includes('https://capewise.io/verify/'), 'Unsealed WCLA PDF must never print a /verify/ URL');
  });

  it('maps HTTP 400, 401, 402, 403, 429, and 5xx export errors to actionable recovery messages', () => {
    const e400 = mapDossierExportError(400, {
      code: 'MISSING_PARCEL_ATTRIBUTES',
      missingFields: ['zoningCode', 'extentM2'],
    });
    assert.match(e400.message, /zoning code/i);
    assert.match(e400.message, /parcel area/i);

    const e401 = mapDossierExportError(401, null);
    assert.match(e401.message, /sign in/i);

    const e402 = mapDossierExportError(402, { code: 'QUOTA_EXHAUSTED' });
    assert.match(e402.message, /quota|credits/i);

    const e403 = mapDossierExportError(403, { code: 'TENANT_REQUIRED' });
    assert.match(e403.message, /permission/i);

    const e429 = mapDossierExportError(429, null);
    assert.match(e429.message, /rate limit/i);

    const e503 = mapDossierExportError(503, null);
    assert.match(e503.message, /try again/i);
  });
});
