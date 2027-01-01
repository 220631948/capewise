/**
 * ============================================================
 * FILE: src/services/permitwise/epcReportPdfService.ts
 * PURPOSE:
 *   Dual-tier (PLAIN / SEALED) A4 vector PDF generator for CapeWise
 *   Advisory EPC & SANS 10400-XA Compliance Packs.
 *
 * RESPONSIBILITIES:
 *   - Build deterministic A4 advisory PDFs via PdfDocumentEngine over pdf-lib
 *   - Embed mandatory DMRE EPC threshold determination, indicative SANS 1544
 *     A-G energy band, SANS 10400-XA rooftop solar offset, EDGE 20% energy
 *     reduction readiness, and verified statutory citations
 *   - Enforce fail-closed advisory disclaimers on every page/export (never
 *     presenting the output as a legal SANAS-accredited EPC)
 *   - For SEALED tier, run unified two-phase sealing via
 *     DossierSealService.sealDossier so sealId and shortCode are pre-computed
 *     before PDF rendering, printed in the seal box and footer, bound to final
 *     PDF bytes with reportType = 'epc_energy_compliance_pack', and persisted
 *     via ReportSealStore when a Firestore-compatible db is supplied
 *   - Resolve tenant white-label branding and WCAG 2.1 AA contrast-safe
 *     foreground ink via resolvePdfBranding and embedBrandingLogoInPdf
 *
 * ARCHITECTURE ROLE:
 *   Server-side PDF generator consumed by epcReportHandlers.ts and unit tests.
 *   Never imported directly into client-side eager bundles.
 *
 * DEPENDENCIES:
 *   - pdf-lib (PDFDocument, rgb, StandardFonts)
 *   - @/services/pdf/pdfDocumentEngine
 *   - @/services/branding/pdfBrandingAdapter
 *   - @/services/reports/DossierSealService (dossierSealService)
 *   - @/services/reports/ReportSealStore (ReportSealStoreDeps)
 *   - @/services/reports/types (CanonicalSealPayload, ReportSealRecord)
 *   - ./epcComplianceScreener (EpcComplianceResult)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for sealed advisory EPC & SANS 10400-XA PDF packs.
 *   - 2027-01-01: Adopted resolvePdfBranding (WCAG AA contrast tokens, logo,
 *     white-label titles, custom disclaimer) and DossierSealService two-phase
 *     sealing with embedded CW- short code, seal ID prefix, and /verify/ path.
 * ============================================================
 */

import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import {
  A4_PAGE_HEIGHT,
  A4_PAGE_WIDTH,
  PdfDocumentEngine,
  type PdfDrawRecord,
  type SealBoxLine,
} from '../pdf/pdfDocumentEngine';
import {
  embedBrandingLogoInPdf,
  resolvePdfBranding,
  tryFetchLogoPngBytes,
} from '../branding/pdfBrandingAdapter';
import type {
  BrandingResolutionInput,
  ResolvedPdfBranding,
} from '../branding/types';
import {
  dossierSealService,
  type DossierSealQuotaOptions,
} from '../reports/DossierSealService';
import type { ReportSealStoreDeps } from '../reports/ReportSealStore';
import type { CanonicalSealPayload, ReportSealRecord } from '../reports/types';
import type { EpcComplianceResult } from './epcComplianceScreener';

const MARGIN = 44;

const textDark = rgb(0.10, 0.14, 0.18);
const textMuted = rgb(0.40, 0.45, 0.51);
const surfaceLight = rgb(0.96, 0.97, 0.98);
const dividerColor = rgb(0.84, 0.88, 0.92);
const alertAmber = rgb(0.68, 0.42, 0.04);

export const EPC_REPORT_DISPLAY_LABEL = 'EPC & SANS 10400-XA Advisory Pack';

export interface EpcReportParcelContext {
  parcelId: string;
  erfNumber: string;
  allotmentArea: string;
  zoningCode: string;
  valuationZar: number;
  monthlyRatesZar: number;
  coordinates: [number, number]; // EPSG:4326 [lng, lat]
  tenantId: string;
}

export interface EpcCompliancePdfOptions {
  tier: 'PLAIN' | 'SEALED';
  generatedAt: string;
  generatedByUserId?: string;
  advisoryNarrative?: string | null;
  sealStoreDb?: ReportSealStoreDeps['db'];
  /** Optional transactional quota reservation lifecycle configuration. */
  quota?: DossierSealQuotaOptions | null;
  /** Optional tenant white-label branding configuration. */
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  /** Optional layout telemetry callback receiving all PdfDocumentEngine draw records. */
  onDrawRecords?: (records: readonly PdfDrawRecord[]) => void;
}

export interface EpcCompliancePdfResult {
  pdfBytes: Uint8Array;
  tier: 'PLAIN' | 'SEALED';
  sealRecord: ReportSealRecord | null;
}

function resolveDeterministicDate(isoString: string): Date {
  const parsed = Date.parse(isoString);
  return Number.isNaN(parsed) ? new Date(0) : new Date(parsed);
}

/**
 * Builds the pdf-lib document exclusively via PdfDocumentEngine. Pure: no I/O, no sealing.
 */
async function buildEpcCompliancePdfDocument(
  parcel: EpcReportParcelContext,
  screening: EpcComplianceResult,
  options: EpcCompliancePdfOptions,
  resolvedBranding: ResolvedPdfBranding,
  precomputedSeal?: { id: string; shortCode: string } | null
): Promise<{ pdfDoc: PDFDocument; drawRecords: readonly PdfDrawRecord[] }> {
  const pdfDoc = await PDFDocument.create();
  const fixedDate = resolveDeterministicDate(options.generatedAt);
  pdfDoc.setCreationDate(fixedDate);
  pdfDoc.setModificationDate(fixedDate);
  const titlePrefix = resolvedBranding.isWhiteLabeled
    ? `${resolvedBranding.displayName} Advisory EPC & SANS 10400-XA Pack`
    : 'CapeWise Advisory EPC & SANS 10400-XA Pack';
  pdfDoc.setTitle(`${titlePrefix} — ERF ${parcel.erfNumber}`);
  pdfDoc.setSubject('Indicative Advisory Energy Performance & SANS 10400-XA Compliance Screening');

  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const primaryColor = rgb(
    resolvedBranding.primaryRgb.r,
    resolvedBranding.primaryRgb.g,
    resolvedBranding.primaryRgb.b
  );
  const primaryOnColor = rgb(
    resolvedBranding.primaryOnColorRgb.r,
    resolvedBranding.primaryOnColorRgb.g,
    resolvedBranding.primaryOnColorRgb.b
  );
  const primaryDark = rgb(
    resolvedBranding.primaryDarkRgb.r,
    resolvedBranding.primaryDarkRgb.g,
    resolvedBranding.primaryDarkRgb.b
  );
  const primaryDarkOnColor = rgb(
    resolvedBranding.primaryDarkOnColorRgb.r,
    resolvedBranding.primaryDarkOnColorRgb.g,
    resolvedBranding.primaryDarkOnColorRgb.b
  );
  const primaryDarkOnColorMuted = rgb(
    resolvedBranding.primaryDarkOnColorMutedRgb.r,
    resolvedBranding.primaryDarkOnColorMutedRgb.g,
    resolvedBranding.primaryDarkOnColorMutedRgb.b
  );

  const engine = new PdfDocumentEngine({
    pdfDoc,
    fontRegular: font,
    fontBold: boldFont,
    rgb,
    pageWidth: A4_PAGE_WIDTH,
    pageHeight: A4_PAGE_HEIGHT,
    marginX: MARGIN,
    reservedFooterHeight: 60,
    continuationTopMargin: 44,
  });

  const embeddedLogo = await embedBrandingLogoInPdf(pdfDoc, resolvedBranding, {
    maxWidth: 36,
    maxHeight: 36,
  });

  const headerTitle = resolvedBranding.isWhiteLabeled
    ? `${resolvedBranding.displayNameUpper} — ADVISORY ENERGY COMPLIANCE PACK`
    : 'CAPEWISE ADVISORY ENERGY COMPLIANCE PACK';

  engine.drawHeaderBar({
    backgroundColor: primaryDark,
    titleColor: primaryDarkOnColor,
    subtitleColor: primaryDarkOnColorMuted,
    title: headerTitle,
    subtitle: `Indicative DMRE EPC (SANS 1544) & SANS 10400-XA / EDGE Screening · ${options.generatedAt.slice(0, 10)}`,
    titleSize: 13,
    subtitleSize: 8.5,
    minHeight: 66,
    bottomGap: 14,
    logo: embeddedLogo,
    accentStripColor: primaryColor,
    accentStripHeight: 3,
    metaLines: [
      { text: options.tier === 'SEALED' ? 'SEALED TIER' : 'PLAIN TIER', bold: true, size: 8.5 },
      { text: `ERF ${parcel.erfNumber} · ${parcel.allotmentArea}`, size: 7.5 },
    ],
  });

  engine.drawParagraphs([
    {
      text: `MANDATORY ADVISORY DISCLAIMER: ${screening.disclaimers.join(' ')}`,
      color: alertAmber,
      size: 8,
      lineHeight: 10.5,
      bottomGap: 12,
    },
  ]);

  engine.drawHeadingBand({
    text: '1 · Parcel Identification & DMRE EPC Threshold Determination',
    backgroundColor: primaryColor,
    textColor: primaryOnColor,
    size: 10.5,
    bottomGap: 8,
  });

  engine.drawStatsGrid({
    columns: 2,
    layout: 'inline',
    labelColor: textMuted,
    valueColor: textDark,
    labelSize: 8.5,
    valueSize: 8.5,
    labelWidth: 96,
    columnGap: 14,
    rowGap: 5,
    bottomGap: 8,
    rows: [
      ['Parcel ID / ERF', `${parcel.parcelId} (ERF ${parcel.erfNumber})`],
      ['Allotment / Suburb', parcel.allotmentArea],
      ['Zoning Code', parcel.zoningCode],
      [
        'Coordinates',
        `[${parcel.coordinates[0].toFixed(5)}, ${parcel.coordinates[1].toFixed(5)}] EPSG:4326`,
      ],
      ['Occupancy Class', screening.occupancyLabel],
      [
        'Ownership',
        screening.ownershipType === 'public' ? 'Public / Organ of State' : 'Private Commercial',
      ],
      [
        'Net Floor Area',
        `${screening.netFloorAreaM2.toLocaleString('en-ZA')} m² (${
          screening.floorAreaSource === 'user_override' ? 'User Override' : 'Statutory Bulk GFA'
        })`,
      ],
      [
        'DMRE EPC Status',
        `${screening.mandatoryEpcTriggered ? 'MANDATORY TRIGGERED' : 'BELOW THRESHOLD'} (>${screening.applicableThresholdM2.toLocaleString('en-ZA')} m²)`,
      ],
    ],
  });

  engine.drawParagraphs([
    {
      text: screening.mandatoryStatusReason,
      color: textDark,
      size: 8.5,
      lineHeight: 11.5,
      bottomGap: 12,
    },
  ]);

  engine.drawHeadingBand({
    text: '2 · Indicative SANS 1544 Energy Band (Cape Town Climatic Zone 4)',
    backgroundColor: primaryColor,
    textColor: primaryOnColor,
    size: 10.5,
    bottomGap: 8,
  });

  engine.drawStatsGrid({
    columns: 2,
    layout: 'inline',
    labelColor: textMuted,
    valueColor: textDark,
    labelSize: 8.5,
    valueSize: 8.5,
    labelWidth: 104,
    columnGap: 14,
    rowGap: 5,
    bottomGap: 12,
    rows: [
      ['Indicative Band', `Band ${screening.indicativeBand} (${screening.referenceRatio}x Zone 4 Ref)`],
      ['Energy Intensity', `${screening.energyIntensityKwhM2Yr} kWh/m²/yr`],
      ['Zone 4 Reference', `${screening.zone4ReferenceKwhM2Yr} kWh/m²/yr`],
      ['Annual Electricity', `${screening.annualElectricityKwh.toLocaleString('en-ZA')} kWh/yr`],
      [
        'Consumption Source',
        screening.electricitySource === 'user_entered'
          ? 'User-entered annual load'
          : screening.electricitySource === 'coct_suburb_proxy'
            ? 'CoCT suburb advisory proxy'
            : 'Zone 4 occupancy benchmark',
      ],
      ['Climatic Zone', screening.climaticZone],
    ],
  });

  engine.drawHeadingBand({
    text: '3 · SANS 10400-XA Rooftop Solar Offset & EDGE 20% Readiness',
    backgroundColor: primaryColor,
    textColor: primaryOnColor,
    size: 10.5,
    bottomGap: 8,
  });

  const roofAreaLabel =
    screening.solarOffset.roofAreaSource === 'utm34s_polygon'
      ? 'Roof Area (UTM 34S)'
      : screening.solarOffset.roofAreaSource === 'user_override'
        ? 'Roof Area (User Override)'
        : 'Roof Area (Statutory Proxy)';

  engine.drawStatsGrid({
    columns: 2,
    layout: 'inline',
    labelColor: textMuted,
    valueColor: textDark,
    labelSize: 8.5,
    valueSize: 8.5,
    labelWidth: 104,
    columnGap: 14,
    rowGap: 5,
    bottomGap: 12,
    rows: [
      [
        roofAreaLabel,
        `${screening.solarOffset.roofAreaM2.toLocaleString('en-ZA')} m² (Usable: ${screening.solarOffset.usableRoofAreaM2.toLocaleString('en-ZA')} m²)`,
      ],
      ['Annual GHI', `${screening.solarOffset.annualGhKwhM2.toLocaleString('en-ZA')} kWh/m²/yr`],
      [
        'Est. Rooftop PV',
        `${screening.solarOffset.estimatedAnnualPvKwh.toLocaleString('en-ZA')} kWh/yr (${screening.solarOffset.solarOffsetPercent}% offset)`,
      ],
      [
        'SANS 10400-XA Score',
        `${screening.solarOffset.sans10400XaSolarOffsetScore}/100 (${
          screening.solarOffset.sans10400XaIndicativeAligned
            ? 'Indicatively Aligned'
            : 'Efficiency Needed'
        })`,
      ],
      ['Net Intensity', `${screening.solarOffset.netEnergyIntensityKwhM2Yr} kWh/m²/yr`],
      [
        'EDGE 20% Estimate',
        `${screening.solarOffset.edgeEnergyReductionPercent}% vs Zone 4 Ref (${
          screening.solarOffset.edge20PercentReady ? 'Meets 20% Target' : 'Below 20% Target'
        })`,
      ],
    ],
  });

  if (options.advisoryNarrative && options.advisoryNarrative.trim()) {
    engine.drawHeadingBand({
      text: '4 · Advisory Screening Summary',
      backgroundColor: primaryColor,
      textColor: primaryOnColor,
      size: 10.5,
      bottomGap: 8,
    });
    engine.drawParagraphs([
      {
        text: options.advisoryNarrative.trim(),
        color: textDark,
        size: 8.5,
        lineHeight: 11.5,
        bottomGap: 12,
      },
    ]);
  }

  const sealLeftLines: SealBoxLine[] = [
    { text: `DMRE EPC: ${screening.citations.sans1544.fullCitation}`, size: 7.5 },
    { text: `SANS 10400-XA: ${screening.citations.sans10400Xa.fullCitation}`, size: 7.5 },
    ...(precomputedSeal
      ? [{ text: `Verify: /verify/${precomputedSeal.shortCode}`, size: 7.5, color: primaryDark }]
      : []),
  ];

  const sealRightLines: SealBoxLine[] = [
    { text: `Tier: ${options.tier}`, bold: true, size: 8 },
    { text: `Report Type: ${EPC_REPORT_DISPLAY_LABEL}`, size: 7.5 },
    { text: `Generated: ${options.generatedAt}`, size: 7.5 },
    ...(precomputedSeal
      ? [
          {
            text: `Seal Short Code: ${precomputedSeal.shortCode}`,
            bold: true,
            color: primaryDark,
            size: 8,
          },
          {
            text: `Seal ID: ${precomputedSeal.id.slice(0, 16)}...`,
            size: 7.5,
          },
        ]
      : []),
  ];

  engine.drawSealBox({
    title: 'STATUTORY CITATIONS & CRYPTOGRAPHIC SEAL ATTESTATION',
    leftLines: sealLeftLines,
    rightLines: sealRightLines,
    caption:
      'Indicative advisory screening only — NOT a legal Energy Performance Certificate issued by a SANAS-accredited inspection body.',
    backgroundColor: surfaceLight,
    accentColor: primaryColor,
    borderColor: dividerColor,
    titleColor: primaryDark,
    defaultTextColor: textDark,
    captionColor: textMuted,
    bottomGap: 10,
  });

  engine.finalizeFooters({
    dividerColor,
    noticeText: resolvedBranding.isWhiteLabeled
      ? `${resolvedBranding.displayNameUpper} · Advisory EPC Pack · ERF ${parcel.erfNumber} · Indicative Screening Only`
      : `CapeWise Advisory EPC Pack · ERF ${parcel.erfNumber} · Indicative Screening Only`,
    noticeColor: textMuted,
    verificationText: precomputedSeal
      ? `${parcel.parcelId} · SEALED · ${precomputedSeal.shortCode} · /verify/${precomputedSeal.shortCode}`
      : `${parcel.parcelId} · ${options.tier}`,
    verificationColor: textMuted,
    pageNumberColor: textMuted,
    customDisclaimer: resolvedBranding.customDisclaimer ?? undefined,
    disclaimerColor: textMuted,
    disclaimerSize: 7,
    disclaimerMaxLines: 4,
  });

  const drawRecords = engine.getDrawRecords();
  options.onDrawRecords?.(drawRecords);

  return { pdfDoc, drawRecords };
}

/**
 * Generates a deterministic A4 advisory EPC & SANS 10400-XA Compliance PDF Pack.
 */
export async function generateEpcCompliancePdf(
  parcel: EpcReportParcelContext,
  screening: EpcComplianceResult,
  options: EpcCompliancePdfOptions
): Promise<EpcCompliancePdfResult> {
  const baseResolved = resolvePdfBranding(options.branding ?? null);
  const prefetchedLogoBytes =
    baseResolved.isWhiteLabeled && !baseResolved.logoPngBytes && baseResolved.logoUrl
      ? await tryFetchLogoPngBytes(baseResolved.logoUrl)
      : baseResolved.logoPngBytes ?? null;
  const resolvedBranding: ResolvedPdfBranding = {
    ...baseResolved,
    logoPngBytes: prefetchedLogoBytes,
  };

  if (options.tier === 'SEALED') {
    const payload: CanonicalSealPayload = {
      erfNumber: parcel.erfNumber,
      allotmentArea: parcel.allotmentArea,
      valuationZar: parcel.valuationZar,
      monthlyRatesZar: parcel.monthlyRatesZar,
      zoningCode: parcel.zoningCode,
      coordinates: parcel.coordinates,
      generatedAt: options.generatedAt,
      tenantId: parcel.tenantId,
      epcAdvisoryIncluded: true,
      epcOccupancyClass: screening.occupancyClass,
      epcOwnershipType: screening.ownershipType,
      epcIndicativeBand: screening.indicativeBand,
      epcMandatoryTriggered: screening.mandatoryEpcTriggered,
      epcEnergyIntensityKwhM2Yr: screening.energyIntensityKwhM2Yr,
    };

    const sealed = await dossierSealService.sealDossier({
      payload,
      parcelId: parcel.parcelId,
      reportType: 'epc_energy_compliance_pack',
      generatedByUserId: options.generatedByUserId,
      expiresAt: null,
      sealStoreDb: options.sealStoreDb ?? null,
      quota: options.quota ?? null,
      renderPdf: async ({ sealId, shortCode }) => {
        const { pdfDoc } = await buildEpcCompliancePdfDocument(
          parcel,
          screening,
          options,
          resolvedBranding,
          { id: sealId, shortCode }
        );
        return pdfDoc.save();
      },
    });

    return {
      pdfBytes: sealed.pdfBytes,
      tier: 'SEALED',
      sealRecord: sealed.sealRecord,
    };
  }

  const { pdfDoc } = await buildEpcCompliancePdfDocument(
    parcel,
    screening,
    options,
    resolvedBranding
  );
  const pdfBytes = await pdfDoc.save();

  return {
    pdfBytes,
    tier: 'PLAIN',
    sealRecord: null,
  };
}
