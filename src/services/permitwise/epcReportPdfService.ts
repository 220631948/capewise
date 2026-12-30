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
 *   - For SEALED tier, compute SHA-256 over final PDF bytes via
 *     createReportSealRecordWithArtifact with reportType =
 *     'epc_energy_compliance_pack' and persist via ReportSealStore when a
 *     Firestore-compatible db is supplied
 *
 * ARCHITECTURE ROLE:
 *   Server-side PDF generator consumed by epcReportHandlers.ts and unit tests.
 *   Never imported directly into client-side eager bundles.
 *
 * DEPENDENCIES:
 *   - pdf-lib (PDFDocument, rgb, StandardFonts)
 *   - @/services/pdf/pdfDocumentEngine
 *   - @/services/reports/ReportSealEngine (createReportSealRecordWithArtifact)
 *   - @/services/reports/ReportSealStore (ReportSealStore)
 *   - @/services/reports/types (CanonicalSealPayload, ReportSealRecord)
 *   - ./epcComplianceScreener (EpcComplianceResult)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for sealed advisory EPC & SANS 10400-XA PDF packs.
 * ============================================================
 */

import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import {
  A4_PAGE_HEIGHT,
  A4_PAGE_WIDTH,
  PdfDocumentEngine,
} from '../pdf/pdfDocumentEngine';
import { createReportSealRecordWithArtifact } from '../reports/ReportSealEngine';
import { ReportSealStore } from '../reports/ReportSealStore';
import type { CanonicalSealPayload, ReportSealRecord } from '../reports/types';
import type { EpcComplianceResult } from './epcComplianceScreener';

const MARGIN = 44;

const primaryColor = rgb(0.055, 0.596, 0.851); // CapeWise primary-500 (#0e98d9)
const primaryDark = rgb(0.039, 0.255, 0.388);
const white = rgb(1, 1, 1);
const subtitleLight = rgb(0.84, 0.92, 0.98);
const textDark = rgb(0.10, 0.14, 0.18);
const textMuted = rgb(0.40, 0.45, 0.51);
const surfaceLight = rgb(0.96, 0.97, 0.98);
const dividerColor = rgb(0.84, 0.88, 0.92);
const alertAmber = rgb(0.68, 0.42, 0.04);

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
  sealStoreDb?: {
    collection: (name: string) => {
      doc: (id: string) => { set: (data: any) => Promise<any> };
      where: (field: string, op: string, val: any) => any;
    };
  };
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
 * Generates a deterministic A4 advisory EPC & SANS 10400-XA Compliance PDF Pack.
 */
export async function generateEpcCompliancePdf(
  parcel: EpcReportParcelContext,
  screening: EpcComplianceResult,
  options: EpcCompliancePdfOptions
): Promise<EpcCompliancePdfResult> {
  const pdfDoc = await PDFDocument.create();
  const fixedDate = resolveDeterministicDate(options.generatedAt);
  pdfDoc.setCreationDate(fixedDate);
  pdfDoc.setModificationDate(fixedDate);
  pdfDoc.setTitle(`CapeWise Advisory EPC & SANS 10400-XA Pack — ERF ${parcel.erfNumber}`);
  pdfDoc.setSubject('Indicative Advisory Energy Performance & SANS 10400-XA Compliance Screening');

  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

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

  engine.drawHeaderBar({
    backgroundColor: primaryDark,
    titleColor: white,
    subtitleColor: subtitleLight,
    title: 'CAPEWISE ADVISORY ENERGY COMPLIANCE PACK',
    subtitle: `Indicative DMRE EPC (SANS 1544) & SANS 10400-XA / EDGE Screening · ${options.generatedAt.slice(0, 10)}`,
    titleSize: 13,
    subtitleSize: 8.5,
    minHeight: 66,
    bottomGap: 14,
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
    textColor: white,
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
    textColor: white,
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
    textColor: white,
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
      [
        'Roof Area (UTM 34S)',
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
      textColor: white,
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

  engine.drawSealBox({
    title: 'STATUTORY CITATIONS & CRYPTOGRAPHIC SEAL ATTESTATION',
    leftLines: [
      { text: `DMRE EPC: ${screening.citations.sans1544.fullCitation}`, size: 7.5 },
      { text: `SANS 10400-XA: ${screening.citations.sans10400Xa.fullCitation}`, size: 7.5 },
    ],
    rightLines: [
      { text: `Tier: ${options.tier}`, bold: true, size: 8 },
      { text: 'Report Type: epc_energy_compliance_pack', size: 7.5 },
      { text: `Generated: ${options.generatedAt}`, size: 7.5 },
    ],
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
    noticeText: `CapeWise Advisory EPC Pack · ERF ${parcel.erfNumber} · Indicative Screening Only`,
    noticeColor: textMuted,
    verificationText: `${parcel.parcelId} · ${options.tier}`,
    verificationColor: textMuted,
    pageNumberColor: textMuted,
  });

  const pdfBytes = await pdfDoc.save();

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

    const sealRecord = createReportSealRecordWithArtifact(
      payload,
      {
        parcelId: parcel.parcelId,
        reportType: 'epc_energy_compliance_pack',
        generatedByUserId: options.generatedByUserId,
        expiresAt: null,
      },
      pdfBytes
    );

    if (options.sealStoreDb) {
      const store = new ReportSealStore({ db: options.sealStoreDb });
      await store.saveSeal(sealRecord);
    }

    return {
      pdfBytes,
      tier: 'SEALED',
      sealRecord,
    };
  }

  return {
    pdfBytes,
    tier: 'PLAIN',
    sealRecord: null,
  };
}
