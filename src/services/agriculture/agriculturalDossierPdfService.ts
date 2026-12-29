/**
 * ============================================================
 * FILE: src/services/agriculture/agriculturalDossierPdfService.ts
 * PURPOSE:
 *   Multi-page A4 agricultural due-diligence PDF dossier generator and
 *   cryptographic sealing pipeline for Western Cape rural farm transactions.
 *
 * RESPONSIBILITIES:
 *   - Dynamically import `pdf-lib` to preserve lazy-chunk bundle boundaries
 *   - Render farm cadastre, agro-climatic soil, DWS quaternary catchment,
 *     CapeNature WUI buffer distance, 3-year seasonal NDVI summary, SALA
 *     Act 70 of 1970 & DWS WARMS Section 21 compliance checklists, uploaded
 *     evidence status markers, and unverified rural municipal rates notice
 *     using `PdfDocumentEngine`
 *   - Stamp provincial statutory disclaimers and `Page X of Y` footers
 *   - Seal final PDF bytes via `ReportSealEngine.createReportSealRecordWithArtifact`
 *
 * ARCHITECTURE ROLE:
 *   Server-side PDF & sealing service invoked by `agricultureRoutes.ts`
 *   (`POST /api/agriculture/dossier/export`).
 *
 * KEY ELEMENTS:
 *   - generateSealedAgriculturalDossierPdf()
 *   - AgriculturalDossierExportResult
 *
 * DEPENDENCIES:
 *   - pdf-lib (dynamically imported)
 *   - @/services/pdf/pdfDocumentEngine (PdfDocumentEngine)
 *   - @/services/dossierModel (buildAgriculturalDossierModel)
 *   - @/services/dossierStatutoryConstants (AGRI_*)
 *   - @/services/reports/ReportSealEngine (createReportSealRecordWithArtifact)
 *
 * AI AGENT NOTES:
 *   - Never add a static runtime import of `pdf-lib`.
 *   - Never fabricate rural municipal rates or live NDVI readings.
 * ============================================================
 */

import {
  buildAgriculturalDossierModel,
  type AgriculturalDossierModel,
} from '@/services/dossierModel';
import {
  AGRI_DOSSIER_PROVENANCE_NOTICE,
  AGRI_DOSSIER_STATUTORY_DISCLAIMER,
  AGRI_RURAL_RATES_UNVERIFIED_NOTICE,
  AGRI_SALA_WARMS_ADVISORY,
} from '@/services/dossierStatutoryConstants';
import {
  A4_PAGE_HEIGHT,
  A4_PAGE_WIDTH,
  PdfDocumentEngine,
} from '@/services/pdf/pdfDocumentEngine';
import {
  createReportSealRecord,
  createReportSealRecordWithArtifact,
} from '@/services/reports/ReportSealEngine';
import type { CanonicalSealPayload, ReportSealRecord } from '@/services/reports/types';
import type { FarmIntelligenceBundle } from './types.ts';

export interface GenerateAgriculturalDossierOptions {
  bundle: FarmIntelligenceBundle;
  tenantId: string;
  generatedByUserId: string;
  dealId?: string | null;
  brokerNotes?: string | null;
  generatedAt?: string;
}

export interface AgriculturalDossierExportResult {
  model: AgriculturalDossierModel;
  pdfBytes: Uint8Array;
  pageCount: number;
  seal: ReportSealRecord;
  fileName: string;
}

function formatStatusLabel(value: string): string {
  return value.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export async function generateSealedAgriculturalDossierPdf(
  options: GenerateAgriculturalDossierOptions,
): Promise<AgriculturalDossierExportResult> {
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const model = buildAgriculturalDossierModel(options.bundle, {
    dealId: options.dealId,
    generatedAt,
  });

  const sealPayload: CanonicalSealPayload = {
    erfNumber: model.prclKey,
    allotmentArea: `${model.rdName} (${model.district})`,
    valuationZar: 0,
    monthlyRatesZar: 0,
    zoningCode: 'AGRICULTURAL',
    coordinates: model.coordinates,
    generatedAt,
    tenantId: options.tenantId,
  };

  // Pre-compute deterministic seal shortCode so it can be stamped into PDF footers
  // before sealing the final artefact bytes.
  const preliminarySeal = createReportSealRecord(sealPayload, {
    parcelId: model.prclKey,
    reportType: 'agricultural_due_diligence_dossier',
    generatedByUserId: options.generatedByUserId,
  });

  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`CapeWise Agricultural Due Diligence — ${model.farmName} (${model.prclKey})`);
  pdfDoc.setAuthor('CapeWise Western Cape Agricultural Intelligence');
  pdfDoc.setSubject('Western Cape Agricultural Due Diligence Dossier');
  pdfDoc.setCreator('CapeWise PdfDocumentEngine');

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const engine = new PdfDocumentEngine({
    pdfDoc,
    fontRegular,
    fontBold,
    rgb,
    pageWidth: A4_PAGE_WIDTH,
    pageHeight: A4_PAGE_HEIGHT,
  });

  const primary = rgb(0.055, 0.40, 0.60);
  const primaryDark = rgb(0.06, 0.14, 0.24);
  const surfaceBg = rgb(0.96, 0.97, 0.98);
  const borderCol = rgb(0.82, 0.86, 0.90);
  const textDark = rgb(0.11, 0.15, 0.20);
  const textMuted = rgb(0.36, 0.42, 0.48);
  const headerInk = rgb(0.97, 0.98, 0.99);
  const headerSubInk = rgb(0.82, 0.90, 0.96);
  const warnBg = rgb(0.99, 0.96, 0.88);
  const warnBorder = rgb(0.85, 0.55, 0.10);
  const warnInk = rgb(0.45, 0.27, 0.04);

  // Page 1: Header, Cadastral Identity, Agro-Climatic & Catchment Profile
  engine.drawHeaderBar({
    backgroundColor: primaryDark,
    accentStripColor: primary,
    titleColor: headerInk,
    subtitleColor: headerSubInk,
    title: 'WESTERN CAPE AGRICULTURAL DUE DILIGENCE DOSSIER',
    subtitle: `${model.farmName} • Portion ${model.portionNo} • Registration Division ${model.rdName}`,
    metaLines: [
      { text: `SG PRCL_KEY: ${model.prclKey}`, bold: true },
      { text: `Seal Ref: ${preliminarySeal.shortCode}` },
      { text: `Generated: ${generatedAt.slice(0, 10)}` },
    ],
  });

  engine.drawSectionHeading({
    text: '1. Cadastral Identity & Provincial Farm Metadata',
    color: primaryDark,
    dividerColor: borderCol,
    keepWithNextHeight: 110,
  });

  engine.drawKeyValuePanel({
    backgroundColor: surfaceBg,
    borderColor: borderCol,
    defaultLabelColor: textMuted,
    defaultValueColor: textDark,
    leftItems: [
      { label: 'SG 21/26-Digit Key', value: model.prclKey, valueBold: true },
      { label: 'Farm Name', value: model.farmName, valueBold: true },
      { label: 'Portion Number', value: model.portionNo },
      { label: 'Registration Division', value: model.rdName },
    ],
    rightItems: [
      { label: 'District / Municipality', value: `${model.district} / ${model.municipality}` },
      { label: 'Cadastral Extent', value: `${model.areaHa.toFixed(2)} ha (${Math.round(model.areaM2).toLocaleString('en-ZA')} m²)` },
      { label: 'Centroid (EPSG:4326)', value: `${model.coordinates[0].toFixed(5)}, ${model.coordinates[1].toFixed(5)}` },
      { label: 'Linked Deal ID', value: model.dealId ?? 'Not linked to deal' },
    ],
  });

  engine.drawSectionHeading({
    text: '2. Agro-Climatic Soil Capability & DWS Quaternary Catchment',
    color: primaryDark,
    dividerColor: borderCol,
    keepWithNextHeight: 120,
  });

  engine.drawKeyValuePanel({
    backgroundColor: surfaceBg,
    borderColor: borderCol,
    defaultLabelColor: textMuted,
    defaultValueColor: textDark,
    leftItems: [
      { label: 'Soil Capability Class', value: model.soil.capabilityClass, valueBold: true },
      { label: 'Soil Association', value: model.soil.soilAssociation },
      { label: 'Dominant Texture', value: model.soil.dominantTexture },
      { label: 'Effective Depth / Rain', value: `${model.soil.effectiveDepthCm ?? 'N/A'} cm • ${model.soil.annualRainfallMm ?? 'N/A'} mm/yr` },
      { label: 'Viticulture Suitability', value: model.soil.viticultureSuitability },
    ],
    rightItems: [
      { label: 'DWS Quaternary Code', value: model.catchment.quaternaryCode, valueBold: true },
      { label: 'Water Management Area', value: model.catchment.waterManagementArea },
      { label: 'River Basin', value: model.catchment.riverBasin },
      { label: 'Aquifer / Borehole Yield', value: `${model.catchment.aquiferType} (${model.catchment.groundwaterYieldLps ?? 'N/A'} L/s)` },
      { label: 'Water Stress Tier', value: model.catchment.waterStressTier, valueBold: true },
    ],
  });

  engine.drawSectionHeading({
    text: '3. CapeNature Wildfire-Urban Interface (WUI) & Rural Municipal Rates',
    color: primaryDark,
    dividerColor: borderCol,
    keepWithNextHeight: 120,
  });

  engine.drawKeyValuePanel({
    backgroundColor: surfaceBg,
    borderColor: borderCol,
    defaultLabelColor: textMuted,
    defaultValueColor: textDark,
    leftItems: [
      {
        label: 'Geodesic WUI Distance',
        value:
          model.wildfireWui.wuiDistanceMeters !== null
            ? `${model.wildfireWui.wuiDistanceMeters.toLocaleString('en-ZA')} m`
            : 'Unavailable (fail-closed)',
        valueBold: true,
      },
      {
        label: 'Nearest Protected Area',
        value: model.wildfireWui.nearestProtectedAreaName ?? 'No CapeNature boundary resolved',
      },
      { label: 'WUI Exposure Tier', value: model.wildfireWui.exposureTier },
    ],
    rightItems: [
      { label: 'Rural Rates Status', value: 'Unverified Local Municipality Tariff', valueBold: true },
      { label: 'Local Municipality', value: model.ruralRates.municipality },
      { label: 'Estimated Monthly Rates', value: 'Not calculated (unverified tariff)' },
    ],
  });

  engine.drawAlertBanner({
    title: 'RURAL MUNICIPAL TARIFF NOTICE',
    body: AGRI_RURAL_RATES_UNVERIFIED_NOTICE,
    backgroundColor: warnBg,
    borderColor: warnBorder,
    titleColor: warnInk,
    bodyColor: textDark,
  });

  // Page 2: 3-Year Sentinel-2 NDVI, SALA Act 70 of 1970, DWS WARMS Section 21 & Evidence Ledger
  engine.addPage();

  engine.drawSectionHeading({
    text: '4. Multi-Season Sentinel-2 NDVI Crop Vigor (3-Year Window)',
    color: primaryDark,
    dividerColor: borderCol,
    keepWithNextHeight: 110,
  });

  engine.drawKeyValuePanel({
    backgroundColor: surfaceBg,
    borderColor: borderCol,
    defaultLabelColor: textMuted,
    defaultValueColor: textDark,
    leftItems: [
      { label: 'NDVI Data Availability', value: formatStatusLabel(model.ndviSummary.dataAvailability), valueBold: true },
      {
        label: '3-Year Mean NDVI',
        value: model.ndviSummary.averageNdvi !== null ? model.ndviSummary.averageNdvi.toFixed(3) : 'Unavailable',
        valueBold: true,
      },
    ],
    rightItems: [
      { label: 'Multi-Year Vigor Trend', value: formatStatusLabel(model.ndviSummary.trend) },
      { label: 'Computed Seasons', value: `${model.ndviSummary.seasonCount} of ${options.bundle.ndvi.points.length}` },
    ],
  });

  if (model.ndviSummary.unavailableReason) {
    engine.drawAlertBanner({
      title: 'EARTH OBSERVATION FEED STATUS',
      body: model.ndviSummary.unavailableReason,
      backgroundColor: warnBg,
      borderColor: warnBorder,
      titleColor: warnInk,
      bodyColor: textDark,
    });
  }

  engine.drawWrappedTable({
    columns: [
      { header: 'Season', width: 120 },
      { header: 'Mean NDVI', width: 75, align: 'right' },
      { header: 'Range (Min-Max)', width: 105, align: 'right' },
      { header: 'Cloud %', width: 65, align: 'right' },
      { header: 'Availability', width: 158 },
    ],
    rows: options.bundle.ndvi.points.map((pt) => ({
      cells: [
        pt.seasonLabel,
        pt.meanNdvi !== null ? pt.meanNdvi.toFixed(3) : 'N/A',
        pt.minNdvi !== null && pt.maxNdvi !== null
          ? `${pt.minNdvi.toFixed(2)} - ${pt.maxNdvi.toFixed(2)}`
          : 'N/A',
        pt.cloudCoverPercent !== null ? `${pt.cloudCoverPercent.toFixed(1)}%` : 'N/A',
        pt.dataAvailability === 'available'
          ? `Verified (${pt.acquisitionDate?.slice(0, 10) ?? 'STAC'})`
          : 'Unavailable (fail-closed)',
      ],
    })),
    headerBg: primaryDark,
    headerTextColor: headerInk,
    borderColor: borderCol,
    rowBg: rgb(1, 1, 1),
    altRowBg: surfaceBg,
    textColor: textDark,
    mutedColor: textMuted,
    fontSize: 8,
    headerFontSize: 8,
  });

  engine.drawSectionHeading({
    text: '5. SALA Act 70 of 1970 & DWS WARMS Section 21 Compliance Pack',
    color: primaryDark,
    dividerColor: borderCol,
    keepWithNextHeight: 110,
  });

  engine.drawKeyValuePanel({
    backgroundColor: surfaceBg,
    borderColor: borderCol,
    defaultLabelColor: textMuted,
    defaultValueColor: textDark,
    leftItems: [
      { label: 'SALA Act 70 of 1970 Status', value: formatStatusLabel(model.compliance.salaStatus), valueBold: true },
      { label: 'Subdivision Proposed', value: model.compliance.salaSubdivisionProposed ? 'Yes — DALRRD consent required' : 'No' },
      { label: 'SALA Consent Ref', value: model.compliance.salaConsentNumber ?? 'Not recorded' },
    ],
    rightItems: [
      { label: 'DWS WARMS Status', value: formatStatusLabel(model.compliance.warmsStatus), valueBold: true },
      { label: 'WARMS Registration No.', value: model.compliance.warmsRegistrationNumber ?? 'Not recorded' },
      {
        label: 'Annual Water Allocation',
        value:
          model.compliance.warmsAnnualVolumeM3 !== null
            ? `${model.compliance.warmsAnnualVolumeM3.toLocaleString('en-ZA')} m³/yr`
            : 'Unverified',
      },
    ],
  });

  engine.drawWrappedTable({
    columns: [
      { header: 'Evidence Document', width: 210 },
      { header: 'Category', width: 115 },
      { header: 'Status', width: 100 },
      { header: 'Uploaded', width: 98 },
    ],
    rows:
      model.compliance.evidenceDocuments.length > 0
        ? model.compliance.evidenceDocuments.map((doc) => ({
            cells: [
              doc.fileName,
              formatStatusLabel(doc.category),
              formatStatusLabel(doc.status),
              doc.uploadedAt.slice(0, 10),
            ],
          }))
        : [
            {
              cells: [
                'No SALA or WARMS evidence files uploaded yet',
                'Pending Conveyancer Upload',
                'Unverified',
                '—',
              ],
            },
          ],
    headerBg: primary,
    headerTextColor: headerInk,
    borderColor: borderCol,
    rowBg: rgb(1, 1, 1),
    altRowBg: surfaceBg,
    textColor: textDark,
    mutedColor: textMuted,
    fontSize: 8,
    headerFontSize: 8,
  });

  if (options.brokerNotes?.trim()) {
    engine.drawParagraphs([
      {
        text: `Broker & Conveyancer Notes: ${options.brokerNotes.trim()}`,
        color: textDark,
        size: 8.5,
      },
    ]);
  }

  engine.drawSectionHeading({
    text: '6. Provincial Feed Provenance & Cryptographic Seal',
    color: primaryDark,
    dividerColor: borderCol,
    keepWithNextHeight: 120,
  });

  engine.drawWrappedTable({
    columns: [
      { header: 'Provincial Feed', width: 195 },
      { header: 'Status', width: 95 },
      { header: 'Records', width: 60, align: 'right' },
      { header: 'Last Synced', width: 173 },
    ],
    rows: options.bundle.feeds.map((feed) => ({
      cells: [
        feed.label,
        formatStatusLabel(feed.status),
        String(feed.recordCount),
        feed.fetchedAt ? feed.fetchedAt.slice(0, 19).replace('T', ' ') : 'Offline / Unavailable',
      ],
    })),
    headerBg: primaryDark,
    headerTextColor: headerInk,
    borderColor: borderCol,
    rowBg: rgb(1, 1, 1),
    altRowBg: surfaceBg,
    textColor: textDark,
    mutedColor: textMuted,
    fontSize: 8,
    headerFontSize: 8,
  });

  engine.drawSealBox({
    title: 'CRYPTOGRAPHIC ARTIFACT SEAL (VERIFIABLE AT /verify)',
    leftLines: [
      { text: `Seal Short Code: ${preliminarySeal.shortCode}`, bold: true },
      { text: `Canonical SHA-256: ${preliminarySeal.id}` },
      { text: `Verify online: /verify/${preliminarySeal.shortCode}` },
    ],
    caption: AGRI_SALA_WARMS_ADVISORY,
    backgroundColor: surfaceBg,
    accentColor: primary,
    borderColor: borderCol,
    titleColor: primaryDark,
    defaultTextColor: textDark,
    captionColor: textMuted,
  });

  engine.drawParagraphs([
    { text: AGRI_DOSSIER_PROVENANCE_NOTICE, color: textMuted, size: 7.5 },
  ]);

  engine.finalizeFooters({
    dividerColor: borderCol,
    noticeText: 'CapeWise Western Cape Agricultural Intelligence • Provincial Statutory Screening Pack',
    noticeColor: textMuted,
    verificationText: `Seal ${preliminarySeal.shortCode} • Verify at /verify/${preliminarySeal.shortCode}`,
    verificationColor: primaryDark,
    pageNumberColor: textMuted,
    customDisclaimer: AGRI_DOSSIER_STATUTORY_DISCLAIMER,
    disclaimerColor: textMuted,
    disclaimerSize: 6.5,
    disclaimerMaxLines: 4,
  });

  const pdfBytes = await pdfDoc.save();
  const seal = createReportSealRecordWithArtifact(
    sealPayload,
    {
      parcelId: model.prclKey,
      reportType: 'agricultural_due_diligence_dossier',
      generatedByUserId: options.generatedByUserId,
    },
    pdfBytes,
  );

  const safeSlug = model.prclKey.replace(/[^a-zA-Z0-9_-]/g, '_');
  return {
    model,
    pdfBytes,
    pageCount: pdfDoc.getPageCount(),
    seal,
    fileName: `CapeWise_Agricultural_Dossier_${safeSlug}_${seal.shortCode}.pdf`,
  };
}
