/**
 * ============================================================
 * FILE: src/services/permitwise/epcReportPdfService.ts
 * PURPOSE:
 *   Dual-tier (PLAIN / SEALED) A4 vector PDF generator for CapeWise
 *   Advisory EPC & SANS 10400-XA Compliance Packs.
 *
 * RESPONSIBILITIES:
 *   - Build deterministic A4 advisory PDFs via PdfDocumentEngine over pdf-lib
 *   - Embed mandatory DMRE EPC GN R700 threshold & two-year operational
 *     eligibility determination, indicative SANS 1544 A-G energy band,
 *     fail-closed rooftop PV offset / EDGE 20% readiness, SANS 10400-XA
 *     Regulation XA2 hot-water & thermal envelope checklist, and verified
 *     statutory citations
 *   - Enforce fail-closed advisory disclaimers on every page/export (never
 *     presenting the output as a legal SANAS-accredited EPC)
 *   - Gate SEALED tier so cryptographic sealing requires verified measured
 *     net floor area, confirmed operational eligibility inputs, and
 *     non-fabricated zoning metadata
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
 *   - 2027-01-01: Updated for GN R700 inclusive thresholds (>= 1,000 / >= 2,000 m²),
 *     operational eligibility rows, fail-closed PV state, SANS 10400-XA Regulation XA2
 *     checklist, and strict SEALED tier prerequisite gating.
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
import { ReportSealStore, type ReportSealStoreDeps } from '../reports/ReportSealStore';
import type { CanonicalSealPayload, ReportSealRecord } from '../reports/types';
import type { EpcComplianceResult, EpcMandatoryStatus } from './epcComplianceScreener';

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
  zoningCode: string | null;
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

function formatBooleanConfirmation(value: boolean | null): string {
  if (value === true) return 'Yes (Confirmed)';
  if (value === false) return 'No (Confirmed)';
  return 'Unconfirmed';
}

function formatMandatoryStatusCode(status: EpcMandatoryStatus): string {
  switch (status) {
    case 'mandatory_triggered':
      return 'MANDATORY TRIGGERED';
    case 'exempt_operational_period':
      return 'EXEMPT (OPERATIONAL PERIOD)';
    case 'below_threshold':
      return 'BELOW THRESHOLD';
    case 'indeterminate':
    default:
      return 'INDETERMINATE';
  }
}

/**
 * Generates a deterministic A4 advisory EPC & SANS 10400-XA Compliance PDF Pack.
 */
export async function generateEpcCompliancePdf(
  parcel: EpcReportParcelContext,
  screening: EpcComplianceResult,
  options: EpcCompliancePdfOptions
): Promise<EpcCompliancePdfResult> {
  const resolvedZoningCode =
    screening.verifiedZoningCode ??
    (typeof parcel.zoningCode === 'string' && parcel.zoningCode.trim().length > 0
      ? parcel.zoningCode.trim()
      : null);

  if (options.tier === 'SEALED') {
    const blockers = [...screening.sealedExportBlockers];
    if (!resolvedZoningCode) {
      if (!blockers.some((entry) => entry.toLowerCase().includes('zoning'))) {
        blockers.push(
          'Verified City of Cape Town DMS zoning metadata is required before sealing an advisory pack.'
        );
      }
    }
    if (
      !screening.sealedExportEligible ||
      blockers.length > 0 ||
      screening.indicativeBand === null ||
      screening.energyIntensityKwhM2Yr === null ||
      !resolvedZoningCode
    ) {
      throw new Error(
        `Cannot generate SEALED EPC compliance pack: ${
          blockers.join(' ') || 'Required verified screening inputs are missing.'
        }`
      );
    }
  }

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
    subtitle: `Indicative DMRE EPC (GN R700 / SANS 1544) & SANS 10400-XA Screening · ${options.generatedAt.slice(0, 10)}`,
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
    text: '1 · Parcel Identification & DMRE EPC (GN R700) Determination',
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
    labelWidth: 108,
    columnGap: 14,
    rowGap: 5,
    bottomGap: 8,
    rows: [
      ['Parcel ID / ERF', `${parcel.parcelId} (ERF ${parcel.erfNumber})`],
      ['Allotment / Suburb', parcel.allotmentArea],
      ['Zoning Code', resolvedZoningCode ?? 'Unverified (not supplied)'],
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
        'Measured Net Floor Area',
        screening.netFloorAreaM2 !== null
          ? `${screening.netFloorAreaM2.toLocaleString('en-ZA')} m² (User Entered)`
          : 'Not supplied (Indeterminate)',
      ],
      [
        'DMRE EPC Status',
        `${formatMandatoryStatusCode(screening.mandatoryStatus)} (>= ${screening.applicableThresholdM2.toLocaleString('en-ZA')} m²)`,
      ],
      ['In Operation >= 2 Yrs', formatBooleanConfirmation(screening.inOperationAtLeast2Years)],
      ['Major Renovation <= 2 Yrs', formatBooleanConfirmation(screening.majorRenovationWithin2Years)],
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

  const energyRows: Array<[string, string]> = [
    [
      'Indicative Band',
      screening.indicativeBand !== null && screening.referenceRatio !== null
        ? `Band ${screening.indicativeBand} (${screening.referenceRatio}x Zone 4 Ref)`
        : 'Indeterminate (measured net floor area required)',
    ],
    [
      'Energy Intensity',
      screening.energyIntensityKwhM2Yr !== null
        ? `${screening.energyIntensityKwhM2Yr} kWh/m²/yr`
        : 'Unavailable',
    ],
    ['Zone 4 Reference', `${screening.zone4ReferenceKwhM2Yr} kWh/m²/yr`],
    [
      'Annual Electricity',
      screening.annualElectricityKwh !== null
        ? `${screening.annualElectricityKwh.toLocaleString('en-ZA')} kWh/yr`
        : 'Unavailable',
    ],
    [
      'Consumption Source',
      screening.electricitySource === 'user_entered'
        ? 'User-entered 12-month load'
        : screening.electricitySource === 'zone4_occupancy_benchmark'
          ? 'Unmodulated Zone 4 occupancy benchmark'
          : 'Unavailable',
    ],
    ['Climatic Zone', screening.climaticZone],
  ];

  if (screening.suburbBenchmark) {
    energyRows.push([
      'Suburb Telemetry (Context)',
      `${screening.suburbBenchmark.suburb}: ${screening.suburbBenchmark.annualizedSuburbTotalKwh.toLocaleString('en-ZA')} kWh/yr (${screening.suburbBenchmark.monthsSampled} mo; context only)`,
    ]);
  }

  engine.drawStatsGrid({
    columns: 2,
    layout: 'inline',
    labelColor: textMuted,
    valueColor: textDark,
    labelSize: 8.5,
    valueSize: 8.5,
    labelWidth: 112,
    columnGap: 14,
    rowGap: 5,
    bottomGap: 12,
    rows: energyRows,
  });

  engine.drawHeadingBand({
    text: '3 · Rooftop PV Estimate (Separate) & SANS 10400-XA Regulation XA2 Checklist',
    backgroundColor: primaryColor,
    textColor: white,
    size: 10.5,
    bottomGap: 8,
  });

  if (screening.solarOffset.available) {
    engine.drawStatsGrid({
      columns: 2,
      layout: 'inline',
      labelColor: textMuted,
      valueColor: textDark,
      labelSize: 8.5,
      valueSize: 8.5,
      labelWidth: 112,
      columnGap: 14,
      rowGap: 5,
      bottomGap: 8,
      rows: [
        [
          'Roof Area',
          `${screening.solarOffset.roofAreaM2?.toLocaleString('en-ZA')} m² (Usable: ${screening.solarOffset.usableRoofAreaM2?.toLocaleString('en-ZA')} m²)`,
        ],
        [
          'Annual GHI',
          `${screening.solarOffset.annualGhKwhM2?.toLocaleString('en-ZA')} kWh/m²/yr`,
        ],
        [
          'Est. Rooftop PV',
          `${screening.solarOffset.estimatedAnnualPvKwh?.toLocaleString('en-ZA')} kWh/yr (${screening.solarOffset.solarOffsetPercent}% offset)`,
        ],
        ['Net Intensity After PV', `${screening.solarOffset.netEnergyIntensityKwhM2Yr} kWh/m²/yr`],
        [
          'EDGE 20% Estimate',
          `${screening.solarOffset.edgeEnergyReductionPercent}% vs Zone 4 Ref (${
            screening.solarOffset.edge20PercentReady ? 'Meets 20% Target' : 'Below 20% Target'
          })`,
        ],
      ],
    });
  } else {
    engine.drawParagraphs([
      {
        text: `Rooftop PV Potential: ${
          screening.solarOffset.unavailableReason ??
          'Unavailable — supply a verified roof polygon or measured rooftop area.'
        }`,
        color: textMuted,
        size: 8.5,
        lineHeight: 11.5,
        bottomGap: 8,
      },
    ]);
  }

  engine.drawParagraphs(
    screening.sans10400XaChecklist.map((item, idx) => ({
      text: `${item.regulationRef} — ${item.title}: ${item.requirementSummary}`,
      color: textDark,
      size: 8,
      lineHeight: 10.5,
      bottomGap: idx === screening.sans10400XaChecklist.length - 1 ? 12 : 5,
    }))
  );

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
      zoningCode: resolvedZoningCode!,
      coordinates: parcel.coordinates,
      generatedAt: options.generatedAt,
      tenantId: parcel.tenantId,
      epcAdvisoryIncluded: true,
      epcOccupancyClass: screening.occupancyClass,
      epcOwnershipType: screening.ownershipType,
      epcIndicativeBand: screening.indicativeBand!,
      epcMandatoryTriggered: screening.mandatoryEpcTriggered,
      epcEnergyIntensityKwhM2Yr: screening.energyIntensityKwhM2Yr!,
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
