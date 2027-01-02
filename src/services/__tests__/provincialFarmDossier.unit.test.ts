/**
 * ============================================================
 * FILE: src/services/__tests__/provincialFarmDossier.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying the unified provincial farm profile,
 *   deterministic SALA & DWS WARMS compliance screening,
 *   fail-closed agricultural municipal rates handling,
 *   provincial catchment screening, provincial dossier model,
 *   and cryptographically sealed rural due diligence PDF output.
 * ============================================================
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  computeFeatureBboxLngLat,
  isProvincialFarmProperties,
  normalizeProvincialFarmFeature,
  resolveProvincialFarmByKeyOrName,
  searchProvincialFarms,
  toParcelDetailRecord,
} from '../provincialFarmService';
import { WesternCapeProvider } from '../geospatialProviders/WesternCapeProvider';
import {
  buildDwsWarmsChecklist,
  evaluateAgriculturalCompliance,
  screenSalaCompliance,
} from '../agriculturalComplianceService';
import {
  computeCoctRates,
  computeMunicipalRatesSafe,
} from '../municipalRatesService';
import { evaluateFloodAndWaterTableRisk } from '../riskService';
import {
  buildDossierModel,
  buildPlanningSection,
  buildTaxSection,
} from '../dossierModel';
import { buildProvincialFarmDossierPdf } from '../dossierPdfService';
import {
  A4_PAGE_WIDTH,
  DEFAULT_MARGIN_X,
  type PdfDrawRecord,
} from '../pdf/pdfDocumentEngine';
import { buildAndSealProvincialFarmDossier } from '../reports/provincialFarmDossierSeal';
import { computeArtifactDigest } from '../reports/ReportSealEngine';

describe('Provincial Farm Lookup & WesternCapeProvider', () => {
  it('resolves SG21 farm attributes from wcg_provincial_cadastre_seed.json without Cape Town fallback', async () => {
    const results = await searchProvincialFarms('BEAUFORT WEST', 5);
    assert.ok(results.length > 0, 'Expected at least one Beaufort West farm in seed data');

    const first = results[0];
    assert.ok(first.prclKey.length >= 21, 'Expected SG21 PRCL_KEY');
    assert.ok(first.farmName.length > 0, 'Expected FARM_NAME');
    assert.ok(first.portionNo.length > 0, 'Expected PORTION_NO');
    assert.ok(first.rdName.length > 0, 'Expected RD_name');
    assert.ok(first.district.length > 0, 'Expected DISTRICT');
    assert.ok(
      typeof first.areaM2 === 'number' && first.areaM2 > 0,
      'Expected positive AREA_M2',
    );
    assert.ok(first.csgLink && first.csgLink.startsWith('http'), 'Expected CSG_link URL');
    assert.ok(first.bbox, 'Expected EPSG:4326 bounding box');
    assert.ok(first.bbox[0] > 17 && first.bbox[2] < 25, 'Expected Western Cape longitudes');
    assert.ok(first.bbox[1] < -30 && first.bbox[3] > -35, 'Expected Western Cape latitudes');

    const byKey = await resolveProvincialFarmByKeyOrName(first.prclKey);
    assert.ok(byKey, 'Expected exact PRCL_KEY resolution');
    assert.equal(byKey.prclKey, first.prclKey);

    const parcelRecord = toParcelDetailRecord(byKey);
    assert.equal(parcelRecord.isProvincialFarm, true);
    assert.equal(parcelRecord.prclKey, first.prclKey);
    assert.equal(parcelRecord.farmName, first.farmName);
    assert.equal(parcelRecord.portionNo, first.portionNo);
    assert.equal(parcelRecord.rdName, first.rdName);
    assert.equal(parcelRecord.district, first.district);
    assert.equal(parcelRecord.csgLink, first.csgLink);
    assert.notEqual(parcelRecord.municipality, 'Cape Town Metro');
  });

  it('rejects Null-Island [0, 0] coordinates in computeFeatureBboxLngLat and normalizeProvincialFarmFeature', () => {
    const nullIslandFeature = {
      type: 'Feature' as const,
      geometry: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [0, 0],
            [0, 0],
            [0, 0],
            [0, 0],
          ],
        ],
      },
      properties: {
        PRCL_KEY: 'W053C009000000000162000440',
        FARM_NAME: 'Test Farm',
        PORTION_NO: '1/162',
        RD_name: 'BEAUFORT WEST',
        DISTRICT: 'Central Karoo',
        AREA_M2: 50000,
      },
    };

    assert.equal(computeFeatureBboxLngLat(nullIslandFeature.geometry), null);
    const normalized = normalizeProvincialFarmFeature(nullIslandFeature);
    assert.ok(normalized, 'Record metadata is preserved');
    assert.equal(normalized.bbox, null, 'Null-Island bbox must be rejected');
    assert.equal(normalized.coordinates, null, 'Null-Island coordinates must be rejected');
  });

  it('exposes SG21 field definitions and lookup helpers on WesternCapeProvider', async () => {
    const provider = new WesternCapeProvider();
    const meta = await provider.getLayerMetadata('wcg-provincial-cadastre');
    assert.ok(meta, 'Expected wcg-provincial-cadastre layer metadata');
    const fieldNames = new Set(
      (meta.fieldDefinitions ?? []).map((f) => f.name),
    );
    for (const required of [
      'PRCL_KEY',
      'FARM_NAME',
      'PORTION_NO',
      'RD_name',
      'DISTRICT',
      'CSG_link',
      'AREA_M2',
    ]) {
      assert.ok(
        fieldNames.has(required),
        `Expected WesternCapeProvider layer to define ${required}`,
      );
    }

    const farm = await provider.lookupProvincialFarm('W053C009000000000162000440');
    assert.ok(farm, 'Expected WesternCapeProvider.lookupProvincialFarm to resolve seed PRCL_KEY');
    assert.equal(farm.prclKey, 'W053C009000000000162000440');
  });

  it('detects provincial farm properties deterministically', () => {
    assert.equal(
      isProvincialFarmProperties({
        PRCL_KEY: 'W053C009000000000162000440',
        FARM_NAME: 'BEAUFORT WEST Farm',
      }),
      true,
    );
    assert.equal(
      isProvincialFarmProperties({
        ERF_NO: '1554',
        SUBURB: 'Gardens',
        ZONING: 'SR1',
      }),
      false,
    );
  });
});

describe('Agricultural Compliance Service (SALA Act 70 of 1970 & DWS WARMS)', () => {
  it('screens SALA triggers fail-closed without fabricating exemptions', () => {
    const sala = screenSalaCompliance({
      areaM2: 450_000, // 45 ha
      portionNo: '44/162',
      municipality: 'Stellenbosch',
      district: 'Cape Winelands',
      zoningCode: 'Agricultural',
    });

    assert.equal(sala.statute, 'Subdivision of Agricultural Land Act 70 of 1970');
    assert.equal(sala.status, 'ministerial_consent_likely_required');
    assert.equal(sala.requiresMinisterialVerification, true);
    assert.ok(sala.triggers.length >= 4);
    assert.ok(
      sala.triggers.some((t) => t.triggered === true && t.statutoryReference.includes('Section 3')),
    );
  });

  it('builds DWS WARMS / NWA Section 21 verification checklist with all items unverified by default', () => {
    const checklist = buildDwsWarmsChecklist({
      municipality: 'Stellenbosch',
      district: 'Cape Winelands',
    });

    assert.equal(checklist.statute, 'National Water Act 36 of 1998 (Section 21 & WARMS)');
    assert.equal(checklist.overallStatus, 'unverified_manual_confirmation_required');
    assert.equal(checklist.verifiedCount, 0);
    assert.ok(checklist.items.length >= 5);
    assert.ok(
      checklist.items.every((item) => item.status === 'unverified'),
      'Every DWS WARMS item must default to unverified',
    );
    assert.ok(checklist.items.some((i) => i.section.includes('21(a)')));
    assert.ok(checklist.items.some((i) => i.section.includes('21(b)')));
    assert.ok(checklist.items.some((i) => i.section.includes('21(c)')));
    assert.ok(checklist.items.some((i) => i.section.includes('32')));
  });

  it('combines SALA and DWS WARMS via evaluateAgriculturalCompliance', () => {
    const evaluation = evaluateAgriculturalCompliance({
      prclKey: 'W053C009000000000162000440',
      farmName: 'BEAUFORT WEST Farm',
      portionNo: '44/162',
      rdName: 'BEAUFORT WEST',
      municipality: 'Beaufort West',
      district: 'Central Karoo',
      areaM2: 1126.39,
    });

    assert.equal(evaluation.sala.requiresMinisterialVerification, true);
    assert.equal(evaluation.warms.overallStatus, 'unverified_manual_confirmation_required');
    assert.ok(evaluation.statutoryDisclaimer.includes('Act 70 of 1970'));
  });
});

describe('Fail-closed Agricultural Municipal Rates & Provincial Catchment Screening', () => {
  it('handles gated agricultural category gracefully via computeMunicipalRatesSafe while preserving computeCoctRates throw', () => {
    assert.throws(
      () =>
        computeCoctRates({
          marketValueZar: 4_500_000,
          category: 'agricultural' as unknown as 'residential',
        }),
      /Agricultural rating category is gated/i,
    );

    const safeResult = computeMunicipalRatesSafe({
      marketValueZar: 4_500_000,
      category: 'agricultural',
      municipality: 'Stellenbosch',
      isProvincialFarm: true,
    });

    assert.equal(safeResult.status, 'pending_verification');
    assert.equal(safeResult.category, 'agricultural');
    assert.equal(safeResult.monthlyRatesZar, null);
    assert.equal(safeResult.annualRatesZar, null);
    assert.ok(safeResult.message.includes('Stellenbosch'));
  });

  it('returns explicit provincial catchment screening state outside Cape Flats', () => {
    const risk = evaluateFloodAndWaterTableRisk(
      'Beaufort West',
      null,
      false,
      [22.5829, -32.3567],
      {
        isProvincialFarm: true,
        municipality: 'Beaufort West',
        district: 'Central Karoo',
      },
    );

    assert.equal(risk.isProvincialScreening, true);
    assert.equal(risk.catchmentJurisdiction, 'western_cape_provincial');
    assert.equal(risk.waterTableDepthM, null);
    assert.equal(risk.floodRiskTier, 'Unverified');
    assert.ok(risk.waterTableDepthEstimate.includes('Provincial'));
  });
});

describe('Provincial Farm Dossier Model & Cryptographically Sealed Rural PDF', () => {
  const farmProps = {
    PRCL_KEY: 'W053C009000000000162000440',
    FARM_NAME: 'BEAUFORT WEST Farm',
    PORTION_NO: '44/162',
    RD_name: 'BEAUFORT WEST',
    DISTRICT: 'Central Karoo',
    MUNICNAME: 'Beaufort West',
    CSG_link: 'https://csg.dla.gov.za/diagrams/W053C009000000000162000440',
    AREA_M2: 450_000,
    ZONING: 'Agricultural',
    isProvincialFarm: true,
    jurisdictionMode: 'provincial_farm',
  };
  const farmCoords: [number, number] = [22.5829, -32.3567];

  it('builds dossier model in provincial_farm mode omitting CoCT DMS 2015 and UDZ sections', () => {
    const model = buildDossierModel(farmProps, farmCoords);

    assert.equal(model.jurisdictionMode, 'provincial_farm');
    assert.equal(model.omitUrbanSections, true);
    assert.notEqual(model.allotmentArea, 'Cape Town Metro');
    assert.ok(model.farmMetadata);
    assert.equal(model.farmMetadata.municipality, 'Beaufort West');
    assert.equal(model.farmMetadata.prclKey, 'W053C009000000000162000440');
    assert.equal(model.farmMetadata.farmName, 'BEAUFORT WEST Farm');
    assert.equal(model.farmMetadata.portionNo, '44/162');
    assert.equal(model.farmMetadata.rdName, 'BEAUFORT WEST');
    assert.equal(model.farmMetadata.district, 'Central Karoo');
    assert.equal(model.farmMetadata.areaM2, 450_000);
    assert.ok(model.agriculturalCompliance);

    const taxSection = buildTaxSection(farmProps, farmCoords);
    const planningSection = buildPlanningSection(farmProps, farmCoords);
    assert.equal(taxSection.omittedForProvincialFarm, true);
    assert.equal(taxSection.eligibility, null);
    assert.equal(taxSection.illustration, null);
    assert.equal(planningSection.omittedForProvincialFarm, true);
    assert.equal(planningSection.developmentRights, null);
    assert.equal(planningSection.heritage, null);

    const disclaimer = model.statutoryDisclaimer ?? '';
    assert.ok(disclaimer.includes('Act 70 of 1970'));
    assert.ok(!disclaimer.includes('DMS 2015'));
    assert.ok(!disclaimer.includes('UDZ'));
  });

  it('renders provincial farm PDF via PdfDocumentEngine and seals bytes via ReportSealEngine', async () => {
    const sealed = await buildAndSealProvincialFarmDossier(
      {
        properties: farmProps,
        coordinates: farmCoords,
        generatedAt: '2026-09-15T08:00:00Z',
        ndvi: {
          ndviScore: 0.64,
          acquisitionDate: '2026-09-14',
          cloudCoverPercent: 4.2,
          sceneId: 'S2A_34HBH_20260914_0_L2A',
          previousAcquisitionDate: '2026-08-15',
          sceneCount: 2,
          retrievedAt: '2026-09-15T08:00:00Z',
        },
        wildfire: {
          riskTier: 'MODERATE',
          activeFiresWithin10km: 2,
          nearestFireDistanceMeters: 11_400,
          historicalFiresWithin5km: 3,
          wuiDistanceMeters: null,
          queriedAt: '2026-09-15T08:00:00Z',
        },
      },
      {
        tenantId: 'tenant-rural-test',
        generatedByUserId: 'user-rural-test',
      },
    );

    // Valid PDF header
    const header = Buffer.from(sealed.pdfBytes.slice(0, 5)).toString('ascii');
    assert.equal(header, '%PDF-');
    assert.ok(sealed.pdfBytes.byteLength > 1000, 'Expected non-empty PDF payload');

    // Cryptographic seal integrity matches exact PDF bytes
    const computedDigest = computeArtifactDigest(sealed.pdfBytes);
    assert.equal(sealed.sealRecord.pdfBinarySha256, computedDigest);
    assert.match(sealed.sealRecord.id, /^[a-f0-9]{64}$/);
    assert.match(sealed.sealRecord.shortCode, /^CW-[A-F0-9]{8}$/);
    assert.equal(sealed.sealRecord.parcelId, 'W053C009000000000162000440');
    assert.equal(sealed.model.jurisdictionMode, 'provincial_farm');
    assert.equal(sealed.model.omitUrbanSections, true);

    // Direct PDF builder without seal inputs renders UNVERIFIED DRAFT with no VERIFY URL
    const draftDrawTexts: string[] = [];
    const directBytes = await buildProvincialFarmDossierPdf({
      properties: farmProps,
      coordinates: farmCoords,
      generatedAt: '2026-09-15T08:00:00Z',
      ndvi: {
        ndviScore: 0.64,
        acquisitionDate: '2026-09-14',
        cloudCoverPercent: 4.2,
      },
      wildfire: null,
      onLayoutAudit: (records) => {
        for (const rec of records) {
          if (typeof rec.text === 'string') draftDrawTexts.push(rec.text);
        }
      },
    });
    assert.equal(Buffer.from(directBytes.slice(0, 5)).toString('ascii'), '%PDF-');
    const extractParsedUrls = (text: string): URL[] => {
      const urls: URL[] = [];
      for (const token of text.split(/\s+/)) {
        if (!token.startsWith('https://') && !token.startsWith('http://')) continue;
        try {
          urls.push(new URL(token));
        } catch {
          // Ignore non-URL tokens
        }
      }
      return urls;
    };

    const combinedDraftText = draftDrawTexts.join('\n');
    assert.ok(
      combinedDraftText.includes('UNVERIFIED DRAFT'),
      'Unsealed draft PDF must label itself UNVERIFIED DRAFT'
    );
    assert.ok(
      !combinedDraftText.includes('VERIFY:'),
      'Unsealed draft PDF must never print a VERIFY prefix'
    );
    assert.ok(
      !combinedDraftText.includes('SEAL CODE:'),
      'Unsealed draft PDF must never print a SEAL CODE'
    );
    const unsealedVerifyUrls = extractParsedUrls(combinedDraftText).filter(
      (u) => u.hostname === 'capewise.io' && u.pathname.startsWith('/verify/'),
    );
    assert.equal(unsealedVerifyUrls.length, 0, 'Unsealed PDF must omit verify URL');
    assert.ok(
      combinedDraftText.includes('2026-09-14') && combinedDraftText.includes('0.64'),
      'Draft PDF must include prefetched NDVI telemetry when available'
    );
    assert.ok(
      combinedDraftText.includes('NASA FIRMS thermal telemetry not retrieved at export time') &&
        combinedDraftText.includes('Unavailable'),
      'Draft PDF must mark only the missing wildfire telemetry row as unavailable'
    );

    // Partial seal inputs (shortCode without digestHex) also stay unverified draft
    const partialDrawTexts: string[] = [];
    await buildProvincialFarmDossierPdf({
      properties: farmProps,
      coordinates: farmCoords,
      generatedAt: '2026-09-15T08:00:00Z',
      sealShortCode: 'CW-12345678',
      onLayoutAudit: (records) => {
        for (const rec of records) {
          if (typeof rec.text === 'string') partialDrawTexts.push(rec.text);
        }
      },
    });
    const partialText = partialDrawTexts.join('\n');
    assert.ok(!partialText.includes('VERIFY:'), 'Partial seal inputs must not print a VERIFY URL');
    assert.ok(
      partialText.includes('UNVERIFIED DRAFT'),
      'Partial seal inputs must print explicit UNVERIFIED DRAFT marker'
    );

    // Sealed PDF explicitly includes SEAL CODE and VERIFY URL
    const sealedDrawTexts: string[] = [];
    await buildProvincialFarmDossierPdf({
      properties: farmProps,
      coordinates: farmCoords,
      generatedAt: '2026-09-15T08:00:00Z',
      sealShortCode: sealed.sealRecord.shortCode,
      sealDigestHex: sealed.sealRecord.id,
      onLayoutAudit: (records) => {
        for (const rec of records) {
          if (typeof rec.text === 'string') sealedDrawTexts.push(rec.text);
        }
      },
    });
    const combinedSealedText = sealedDrawTexts.join('\n');
    assert.ok(
      combinedSealedText.includes('SEAL CODE:'),
      'Sealed PDF must render SEAL CODE in header'
    );
    assert.ok(
      combinedSealedText.includes(`VERIFY: https://capewise.io/verify/${sealed.sealRecord.shortCode}`),
      'Sealed PDF must render VERIFY URL in footer'
    );
    assert.ok(
      !combinedSealedText.includes('UNVERIFIED DRAFT'),
      'Sealed PDF must not render UNVERIFIED DRAFT'
    );
    const sealedVerifyUrls = extractParsedUrls(combinedSealedText).filter(
      (u) =>
        u.protocol === 'https:' &&
        u.hostname === 'capewise.io' &&
        u.pathname === `/verify/${sealed.sealRecord.shortCode}`,
    );
    assert.ok(sealedVerifyUrls.length >= 1, 'Sealed PDF must include exact verify URL');
  });

  it('includes client-submitted EO summaries and SALA/WARMS status in canonical digest so changes alter digest and shortCode', async () => {
    const baseInput = {
      properties: farmProps,
      coordinates: farmCoords,
      generatedAt: '2026-09-15T08:00:00Z',
      ndvi: {
        ndviScore: 0.64,
        acquisitionDate: '2026-09-14',
        cloudCoverPercent: 4.2,
        sceneId: 'S2A_34HBH_20260914_0_L2A',
        previousAcquisitionDate: '2026-08-15',
        sceneCount: 2,
        retrievedAt: '2026-09-15T08:00:00Z',
      },
      wildfire: {
        riskTier: 'MODERATE',
        activeFiresWithin10km: 2,
        nearestFireDistanceMeters: 11_400,
        historicalFiresWithin5km: 3,
        wuiDistanceMeters: null,
        queriedAt: '2026-09-15T08:00:00Z',
      },
    };
    const opts = { tenantId: 'tenant-rural-test', generatedByUserId: 'user-rural-test' };

    const baseline = await buildAndSealProvincialFarmDossier(baseInput, opts);
    const parsedCanonical = JSON.parse(baseline.sealRecord.canonicalJson);
    assert.equal(parsedCanonical.eoSource, 'client_submitted');
    assert.equal(parsedCanonical.eoNdviSummary.cloudCoverPercent, 4.2);
    assert.equal(parsedCanonical.eoWildfireSummary.riskTier, 'MODERATE');
    assert.equal(parsedCanonical.salaComplianceStatus.status, 'ministerial_consent_likely_required');
    assert.equal(parsedCanonical.warmsComplianceStatus.overallStatus, 'unverified_manual_confirmation_required');

    // Mutating NDVI alters digest and shortCode
    const changedNdvi = await buildAndSealProvincialFarmDossier(
      {
        ...baseInput,
        ndvi: { ...baseInput.ndvi, cloudCoverPercent: 18.5 },
      },
      opts
    );
    assert.notEqual(changedNdvi.sealRecord.id, baseline.sealRecord.id);
    assert.notEqual(changedNdvi.sealRecord.shortCode, baseline.sealRecord.shortCode);

    // Mutating wildfire alters digest and shortCode
    const changedWildfire = await buildAndSealProvincialFarmDossier(
      {
        ...baseInput,
        wildfire: { ...baseInput.wildfire, riskTier: 'HIGH', activeFiresWithin10km: 5 },
      },
      opts
    );
    assert.notEqual(changedWildfire.sealRecord.id, baseline.sealRecord.id);
    assert.notEqual(changedWildfire.sealRecord.shortCode, baseline.sealRecord.shortCode);

    // Mutating SALA compliance (verified exclusion notice) alters digest and shortCode
    const changedSala = await buildAndSealProvincialFarmDossier(
      {
        ...baseInput,
        properties: {
          ...farmProps,
          verifiedSalaExclusionNotice: 'DALRRD-EX-2026-991',
        },
      },
      opts
    );
    assert.notEqual(changedSala.sealRecord.id, baseline.sealRecord.id);
    assert.notEqual(changedSala.sealRecord.shortCode, baseline.sealRecord.shortCode);

    // Mutating DWS WARMS compliance (verified registration number) alters digest and shortCode
    const changedWarms = await buildAndSealProvincialFarmDossier(
      {
        ...baseInput,
        properties: {
          ...farmProps,
          verifiedWarmsRegistrationNo: 'WARMS-WC-2026-441',
        },
      },
      opts
    );
    assert.notEqual(changedWarms.sealRecord.id, baseline.sealRecord.id);
    assert.notEqual(changedWarms.sealRecord.shortCode, baseline.sealRecord.shortCode);
  });

  it('renders complete verification URL and full 64-char SHA-256 digest in every page footer without truncation while keeping full cadastral source in the disclaimer banner', async () => {
    const shortCode = 'CW-8B4F2C9A';
    const fullDigestHex = 'b1c2d3e4f5061728394a5b6c7d8e9f0ab1c2d3e4f5061728394a5b6c7d8e9f0a';
    let auditRecords: readonly PdfDrawRecord[] = [];

    const pdfBytes = await buildProvincialFarmDossierPdf({
      properties: farmProps,
      coordinates: farmCoords,
      generatedAt: '2026-09-15T08:00:00Z',
      sealShortCode: shortCode,
      sealDigestHex: fullDigestHex,
      onLayoutAudit: (records) => {
        auditRecords = records;
      },
    });

    assert.equal(Buffer.from(pdfBytes.slice(0, 5)).toString('ascii'), '%PDF-');
    assert.ok(auditRecords.length > 0, 'Expected layout audit records');

    const pageIndices = [...new Set(auditRecords.map((r) => r.pageIndex))].sort((a, b) => a - b);
    assert.ok(pageIndices.length >= 2, `Expected multi-page Provincial Farm PDF, got ${pageIndices.length} page(s)`);

    const contentRight = A4_PAGE_WIDTH - DEFAULT_MARGIN_X;

    for (const pageIndex of pageIndices) {
      const footerVerifyRecord = auditRecords.find(
        (r) => r.zone === 'footer' && r.pageIndex === pageIndex && r.text.includes('VERIFY:')
      );
      assert.ok(footerVerifyRecord, `Expected footer verification record on page ${pageIndex + 1}`);
      assert.ok(
        footerVerifyRecord.text.includes(`https://capewise.io/verify/${shortCode}`),
        `Page ${pageIndex + 1}: footer missing full verification URL: "${footerVerifyRecord.text}"`
      );
      assert.ok(
        footerVerifyRecord.text.includes(fullDigestHex),
        `Page ${pageIndex + 1}: footer clipped cryptographic digest: "${footerVerifyRecord.text}"`
      );
      assert.ok(
        !footerVerifyRecord.text.includes('...'),
        `Page ${pageIndex + 1}: footer verification line must not truncate with ellipsis: "${footerVerifyRecord.text}"`
      );
    }

    // Horizontal bounds invariant across every draw record
    for (const rec of auditRecords) {
      assert.ok(
        rec.x >= DEFAULT_MARGIN_X - 1e-6,
        `Text "${rec.text}" x=${rec.x} below left margin ${DEFAULT_MARGIN_X}`
      );
      assert.ok(
        rec.x + rec.width <= contentRight + 1e-6,
        `Text "${rec.text}" right=${rec.x + rec.width} exceeded contentRight ${contentRight}`
      );
    }

    // Full PROVINCIAL_FARM_CADASTRAL_SOURCE attribution preserved in body disclaimer banner
    const bodyText = auditRecords
      .filter((r) => r.zone === 'body')
      .map((r) => r.text)
      .join(' ');
    assert.ok(
      bodyText.includes('Chief Surveyor-General SG21 Cadastre'),
      'Expected full Chief Surveyor-General SG21 Cadastre attribution in body disclaimer banner'
    );
    assert.ok(
      bodyText.includes('Western Cape Provincial Cadastre'),
      'Expected Western Cape Provincial Cadastre attribution in body disclaimer banner'
    );
  });

  it('seals accurate eoSource provenance for server_hydrated, client_submitted, and unavailable EO states', async () => {
    const baseInput = {
      properties: farmProps,
      coordinates: farmCoords,
      generatedAt: '2026-09-15T08:00:00Z',
      ndvi: {
        ndviScore: 0.64,
        acquisitionDate: '2026-09-14',
        cloudCoverPercent: 4.2,
        sceneId: 'S2A_34HBH_20260914_0_L2A',
      },
      wildfire: {
        riskTier: 'MODERATE',
        activeFiresWithin10km: 1,
        nearestFireDistanceMeters: 6200,
        historicalFiresWithin5km: null,
        wuiDistanceMeters: null,
        queriedAt: '2026-09-15T08:00:00Z',
      },
    };

    const clientSealed = await buildAndSealProvincialFarmDossier(baseInput, {
      tenantId: 'tenant-eo-provenance',
      eoSource: 'client_submitted',
    });
    assert.equal(JSON.parse(clientSealed.sealRecord.canonicalJson).eoSource, 'client_submitted');

    const serverSealed = await buildAndSealProvincialFarmDossier(baseInput, {
      tenantId: 'tenant-eo-provenance',
      eoSource: 'server_hydrated',
    });
    assert.equal(JSON.parse(serverSealed.sealRecord.canonicalJson).eoSource, 'server_hydrated');
    assert.notEqual(
      serverSealed.sealRecord.id,
      clientSealed.sealRecord.id,
      'Different eoSource provenance must produce distinct SHA-256 seal digests'
    );

    // When both ndvi and wildfire are null, eoSource must always derive to 'unavailable'
    const unavailableDefault = await buildAndSealProvincialFarmDossier(
      {
        properties: farmProps,
        coordinates: farmCoords,
        generatedAt: '2026-09-15T08:00:00Z',
        ndvi: null,
        wildfire: null,
      },
      { tenantId: 'tenant-eo-provenance' }
    );
    const unavailablePayload = JSON.parse(unavailableDefault.sealRecord.canonicalJson);
    assert.equal(unavailablePayload.eoSource, 'unavailable');
    assert.equal(unavailablePayload.eoNdviSummary, null);
    assert.equal(unavailablePayload.eoWildfireSummary, null);

    const unavailableExplicitOverride = await buildAndSealProvincialFarmDossier(
      {
        properties: farmProps,
        coordinates: farmCoords,
        generatedAt: '2026-09-15T08:00:00Z',
        ndvi: null,
        wildfire: null,
      },
      { tenantId: 'tenant-eo-provenance', eoSource: 'server_hydrated' }
    );
    assert.equal(
      JSON.parse(unavailableExplicitOverride.sealRecord.canonicalJson).eoSource,
      'unavailable',
      'Null NDVI and null wildfire must seal as unavailable even if caller passes another eoSource'
    );
  });
});
