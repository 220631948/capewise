/**
 * ============================================================
 * FILE: src/services/solar/solarDossierPdfService.ts
 * PURPOSE:
 *   Dual-tier PDF report generator for PBI-050 Solar Screening Dossiers.
 *   Uses PdfDocumentEngine over pdf-lib to construct multi-page institutional
 *   vector PDFs with guaranteed margin clamping, WinAnsi sanitization, WCAG AA
 *   banner contrast, and dynamic footer clearance.
 *   Tier PLAIN: free unsealed PDF summary for exploratory use.
 *   Tier SEALED: archival cryptographically sealed vector PDF registered in
 *   ReportSealStore with SHA-256 artefact binding (Decision D-29, D-30).
 *
 * RESPONSIBILITIES:
 *   - Page 1: Property Identification, Roof Footprint, System Sizing,
 *             Two-Branch CoCT vs Eskom Comparison.
 *   - Page 2: Monthly Energy Balance, Diurnal Dispatch, Self-Consumption vs Feed-In.
 *   - Page 3: 20-Year Lifecycle Cash Flows, NPV, IRR, Replacement Schedule,
 *             Sensitivity Grid.
 *   - Page 4: Permissions Checklist, Official Links, Licensing Attributions,
 *             Cryptographic SHA-256 Seal Stamp.
 *   - Seal SEALED tier via ReportSealEngine.createReportSealRecordWithArtifact
 *     and ReportSealStore.saveSeal when a Firestore db is supplied.
 *   - Operate deterministically: same dossier input => same PDF bytes.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts POST /api/solar/reports/dossier. Pure PDF builder;
 *   sealing requires an injected Firestore-compatible db (optional, testable
 *   without one).
 *
 * KEY ELEMENTS:
 *   - SolarDossierPdfOptions: tier, seal store db, generatedBy user id, branding, onDrawRecords.
 *   - generateDossierPdf(dossier, options): returns { pdfBytes, sealRecord? }.
 *   - buildSolarDossierPdfDocument(dossier, options, resolvedBranding): pure PdfDocumentEngine construction.
 *   - sealPdfArtifact(pdfBytes, dossier, options): seal + store.
 *
 * DEPENDENCIES:
 *   - pdf-lib (PDFDocument, rgb, StandardFonts)
 *   - src/services/pdf/pdfDocumentEngine (PdfDocumentEngine, PdfDrawRecord)
 *   - src/types/solarReport (SolarScreeningDossier)
 *   - src/services/reports/ReportSealEngine (createReportSealRecordWithArtifact)
 *   - src/services/reports/ReportSealStore (saveSeal)
 *
 * DATA FLOW:
 *   Input:  SolarScreeningDossier (manifest, two-branch comparison,
 *           financing metrics, permissions checklist, optional seal record).
 *   Output: PDF bytes (Uint8Array); optional ReportSealRecord for SEALED tier.
 *
 * CHANGE NOTES:
 *   - Authored for PBI-050 (FEAT-SOL-001 S5/S6, Decision D-30).
 *   - Financial projections labeled MODELLED; never imply statutory guarantee.
 *   - 2026-11-04: optional `assumptionsNotice` is drawn beside the coordinates
 *     when the caller's site inputs are demo-fixture defaults.
 *   - 2026-12-28: Migrated page construction exclusively onto PdfDocumentEngine
 *     using WCAG contrast-resolved branding tokens, index-based 2-column stats
 *     grids, auto-paginating wrapped sensitivity table, cryptographic seal box,
 *     and deterministic PDF metadata timestamps for SEALED SHA-256 stability.
 *   - 2026-12-30: Require authenticated tenantId for SEALED tier, include solar
 *     and financial metrics in CanonicalSealPayload, and pre-compute seal digest
 *     and shortCode before rendering so the cryptographic seal box prints both.
 *
 * AI AGENT NOTES:
 *   - Deterministic output: pin PDFDocument creation/modification dates to
 *     dossier.generatedAt so identical dossier inputs yield bit-identical bytes.
 *   - SEALED tier computes SHA-256 over final PDF bytes and stores in
 *     ReportSealStore only when db is supplied.
 *   - All monetary figures carry 'MODELLED' provenance disclaimers.
 *   - Direct callers that supply real geometry must omit `assumptionsNotice`;
 *     only the route's demo fixture path sets it.
 * ============================================================
 */

import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import type { SolarScreeningDossier } from '../../types/solarReport';
import {
  computeCanonicalPayloadDigest,
  createReportSealRecordWithArtifact,
  deriveShortCode,
} from '../reports/ReportSealEngine';
import { ReportSealStore } from '../reports/ReportSealStore';
import type { CanonicalSealPayload, ReportSealRecord } from '../reports/types';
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
  A4_PAGE_HEIGHT,
  A4_PAGE_WIDTH,
  PdfDocumentEngine,
  type PdfDrawRecord,
  type SealBoxLine,
} from '../pdf/pdfDocumentEngine';

const MARGIN = 44;

const surfaceLight = rgb(0.96, 0.97, 0.98);
const dividerColor = rgb(0.85, 0.88, 0.92);
const textDark = rgb(0.10, 0.14, 0.18);
const textMuted = rgb(0.42, 0.46, 0.52);
const successGreen = rgb(0.10, 0.60, 0.35);
const alertAmber = rgb(0.70, 0.45, 0.05);
const modelLabel = rgb(0.45, 0.48, 0.56);
const white = rgb(1, 1, 1);

export interface SolarDossierPdfOptions {
  tier: 'PLAIN' | 'SEALED';
  /** Authenticated tenant ID (required for SEALED tier; never falls back to siteId). */
  tenantId?: string;
  sealStoreDb?: {
    collection: (name: string) => {
      doc: (id: string) => { set: (data: any) => Promise<any> };
      where: (field: string, op: string, val: any) => any;
    };
  };
  generatedByUserId?: string;
  /** Optional system CapEx (ZAR) hashed into SEALED canonical seal payload. */
  systemCapexZar?: number;
  /** Optional main circuit breaker rating (kVA) hashed into SEALED canonical seal payload. */
  mainCircuitBreakerRatingKva?: number;
  /** Optional data-quality notice drawn beside the site coordinates. */
  assumptionsNotice?: string;
  /** Optional tenant white-label branding configuration. */
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  /** Optional layout telemetry callback receiving all PdfDocumentEngine draw records. */
  onDrawRecords?: (records: readonly PdfDrawRecord[]) => void;
}

export interface SolarDossierPdfResult {
  pdfBytes: Uint8Array;
  tier: 'PLAIN' | 'SEALED';
  sealRecord?: ReportSealRecord;
}

/**
 * Formats a ZAR amount with two decimals.
 */
function zar(amount: number): string {
  return `R${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Resolves a deterministic Date from dossier.generatedAt for stable PDF metadata.
 */
function resolveDeterministicDate(isoString: string): Date {
  const parsed = Date.parse(isoString);
  return Number.isNaN(parsed) ? new Date(0) : new Date(parsed);
}

/**
 * Builds the pdf-lib document exclusively via PdfDocumentEngine. Pure: no I/O, no sealing.
 */
async function buildSolarDossierPdfDocument(
  dossier: SolarScreeningDossier,
  options: SolarDossierPdfOptions,
  resolvedBranding: ResolvedPdfBranding,
  precomputedSeal?: { id: string; shortCode: string }
): Promise<{ pdfDoc: PDFDocument; drawRecords: readonly PdfDrawRecord[] }> {
  const pdfDoc = await PDFDocument.create();
  const fixedDate = resolveDeterministicDate(dossier.generatedAt);
  pdfDoc.setCreationDate(fixedDate);
  pdfDoc.setModificationDate(fixedDate);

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

  const manifest = dossier.manifest;
  const comparison = dossier.twoBranchComparison;
  const financing = dossier.financingMetrics;
  const permissions = dossier.permissionsChecklist;

  // ---------- Page 1: Property Identification, Roof, System Sizing, Two-Branch ----------
  {
    const embeddedLogo = await embedBrandingLogoInPdf(pdfDoc, resolvedBranding, {
      maxWidth: 36,
      maxHeight: 36,
    });

    const headerTitle = resolvedBranding.isWhiteLabeled
      ? `${resolvedBranding.displayNameUpper} — SOLAR SCREENING DOSSIER`
      : 'CAPEWISE SOLAR SCREENING DOSSIER';

    engine.drawHeaderBar({
      backgroundColor: primaryDark,
      titleColor: primaryDarkOnColor,
      subtitleColor: primaryDarkOnColorMuted,
      title: headerTitle,
      subtitle: `Dossier ${dossier.dossierId}  ·  ${dossier.generatedAt.slice(0, 10)}`,
      titleSize: 13.5,
      subtitleSize: 8.5,
      minHeight: 64,
      bottomGap: 14,
      logo: embeddedLogo,
      accentStripColor: primaryColor,
      accentStripHeight: 3,
      metaLines: [
        { text: dossier.isSealed ? 'SEALED TIER' : 'PLAIN TIER', bold: true, size: 8.5 },
        { text: manifest.erfNumber ? `ERF ${manifest.erfNumber}` : manifest.siteId, size: 7.5 },
      ],
    });

    engine.drawHeadingBand({
      text: '1 · Property Identification',
      backgroundColor: primaryColor,
      textColor: primaryOnColor,
      size: 11,
      bottomGap: 8,
    });

    engine.drawStatsGrid({
      columns: 2,
      layout: 'inline',
      labelColor: textMuted,
      valueColor: textDark,
      labelSize: 8.5,
      valueSize: 8.5,
      labelWidth: 88,
      columnGap: 14,
      rowGap: 5,
      bottomGap: options.assumptionsNotice ? 6 : 10,
      rows: [
        ['Site ID', manifest.siteId],
        ['ERF Number', manifest.erfNumber ?? '—'],
        ['Suburb', manifest.suburb ?? '—'],
        ['Projected CRS', manifest.projectedCrs],
        [
          'Coordinates',
          `[${manifest.coordinates[0].toFixed(5)}, ${manifest.coordinates[1].toFixed(5)}] EPSG:4326`,
        ],
        ['Dossier Tier', options.tier],
      ],
    });

    if (options.assumptionsNotice) {
      engine.drawParagraphs([
        {
          text: options.assumptionsNotice,
          color: alertAmber,
          size: 8,
          lineHeight: 10.5,
          bottomGap: 10,
        },
      ]);
    }

    engine.drawHeadingBand({
      text: '2 · Roof Footprint & System Sizing',
      backgroundColor: primaryColor,
      textColor: primaryOnColor,
      size: 11,
      bottomGap: 8,
    });

    engine.drawStatsGrid({
      columns: 2,
      layout: 'inline',
      labelColor: textMuted,
      valueColor: textDark,
      labelSize: 8.5,
      valueSize: 8.5,
      labelWidth: 92,
      columnGap: 14,
      rowGap: 5,
      bottomGap: 10,
      rows: [
        ['Capacity (kWp)', `${manifest.pvSystem.capacityKwp} kWp`],
        ['Azimuth (°)', `${manifest.pvSystem.azimuthDegrees.toFixed(0)}°`],
        ['Tilt (°)', `${manifest.pvSystem.tiltDegrees.toFixed(0)}°`],
        ['Module Area (m²)', `${manifest.pvSystem.moduleAreaM2.toLocaleString()} m²`],
        ['PV Provenance', manifest.pvSystem.provenance],
      ],
    });

    engine.drawHeadingBand({
      text: '3 · Two-Branch CoCT vs Eskom Comparison',
      backgroundColor: primaryColor,
      textColor: primaryOnColor,
      size: 11,
      bottomGap: 8,
    });

    const coct = comparison.coctBranch;
    const eskom = comparison.eskomBranch;
    engine.drawKeyValueRows({
      labelColor: textMuted,
      valueColor: textDark,
      labelColumnWidth: 150,
      size: 8.8,
      lineHeight: 12.5,
      bottomGap: 8,
      rows: [
        { label: 'CoCT Tariff Plan', value: coct.tariffPlan.tariffName },
        { label: 'CoCT Annual Cost', value: zar(coct.causalSummary.actualGridCostZar) },
        { label: 'CoCT Savings', value: zar(coct.causalSummary.totalSavingsZar) },
        { label: 'Eskom Tariff Plan', value: eskom.tariffPlan.tariffName },
        { label: 'Eskom Annual Cost', value: zar(eskom.causalSummary.actualGridCostZar) },
        { label: 'Eskom Savings', value: zar(eskom.causalSummary.totalSavingsZar) },
        { label: 'Applicable Distributor', value: 'Not assumed (null)' },
        { label: 'Simulation Intervals', value: `${comparison.simulationIntervalCount}` },
        {
          label: 'Conservation Delta (kWh)',
          value: `${comparison.coctBranch.causalSummary.maxEnergyConservationDeltaKwh}`,
        },
      ],
    });

    engine.drawParagraphs([
      {
        text: 'All financial figures are MODELLED estimates — not a statutory guarantee.',
        color: modelLabel,
        size: 8,
        lineHeight: 10.5,
        bottomGap: 4,
      },
    ]);
  }

  // ---------- Page 2: Energy Balance, Dispatch, Self-Consumption ----------
  {
    engine.addPage();
    engine.drawHeadingBand({
      text: '4 · Monthly Energy Balance & Dispatch',
      backgroundColor: primaryColor,
      textColor: primaryOnColor,
      size: 11,
      bottomGap: 8,
    });

    const coctSummary = comparison.coctBranch.causalSummary;
    engine.drawStatsGrid({
      columns: 2,
      layout: 'inline',
      labelColor: textMuted,
      valueColor: textDark,
      labelSize: 8.8,
      valueSize: 8.8,
      labelWidth: 108,
      columnGap: 14,
      rowGap: 6,
      bottomGap: 12,
      rows: [
        ['Total PV Yield (kWh)', coctSummary.totalPvYieldKwh.toLocaleString(undefined, { minimumFractionDigits: 1 })],
        ['Total Load (kWh)', coctSummary.totalLoadKwh.toLocaleString(undefined, { minimumFractionDigits: 1 })],
        ['PV to Load (kWh)', coctSummary.totalPvToLoadKwh.toLocaleString(undefined, { minimumFractionDigits: 1 })],
        ['PV to Battery (kWh)', coctSummary.totalPvToBatteryKwh.toLocaleString(undefined, { minimumFractionDigits: 1 })],
        ['PV Export (kWh)', coctSummary.totalPvExportKwh.toLocaleString(undefined, { minimumFractionDigits: 1 })],
        ['Grid Import (kWh)', coctSummary.totalGridImportKwh.toLocaleString(undefined, { minimumFractionDigits: 1 })],
      ],
    });

    engine.drawHeadingBand({
      text: '5 · Self-Consumption vs Feed-In',
      backgroundColor: primaryColor,
      textColor: primaryOnColor,
      size: 11,
      bottomGap: 8,
    });

    engine.drawKeyValueRows({
      labelColor: textMuted,
      valueColor: textDark,
      labelColumnWidth: 150,
      size: 8.8,
      lineHeight: 13,
      bottomGap: 10,
      rows: [
        {
          label: 'Self-Consumption (kWh)',
          value: coctSummary.selfConsumptionKwh.toLocaleString(undefined, { minimumFractionDigits: 1 }),
        },
        { label: 'Self-Consumption %', value: `${coctSummary.selfConsumptionPercent.toFixed(1)}%` },
        { label: 'Solar Fraction %', value: `${coctSummary.solarFractionPercent.toFixed(1)}%` },
        { label: 'Export Revenue', value: zar(coctSummary.totalExportRevenueZar) },
        { label: 'Net Energy Cost', value: zar(coctSummary.netEnergyCostZar) },
      ],
    });

    engine.drawParagraphs([
      {
        text: 'Hourly diurnal dispatch heatmap data is available via the API payload; this report prints summary aggregates.',
        color: textMuted,
        size: 8.2,
        lineHeight: 11,
        bottomGap: 10,
      },
      {
        text: '[Diurnal dispatch heatmap — rendered from simulation interval records]',
        color: textMuted,
        size: 8.5,
        lineHeight: 11,
        bottomGap: 6,
      },
    ]);
  }

  // ---------- Page 3: 20-Year Cash Flows, NPV, IRR, Sensitivity ----------
  {
    engine.addPage();
    engine.drawHeadingBand({
      text: '6 · 20-Year Lifecycle Cash Flows',
      backgroundColor: primaryColor,
      textColor: primaryOnColor,
      size: 11,
      bottomGap: 8,
    });

    engine.drawStatsGrid({
      columns: 2,
      layout: 'inline',
      labelColor: textMuted,
      valueColor: textDark,
      labelSize: 8.6,
      valueSize: 8.6,
      labelWidth: 116,
      columnGap: 14,
      rowGap: 6,
      bottomGap: 12,
      rows: [
        ['Net Present Value (NPV)', zar(financing.netPresentValueZar)],
        [
          'Internal Rate of Return',
          financing.internalRateOfReturnPercent === null
            ? 'n/a'
            : `${financing.internalRateOfReturnPercent.toFixed(2)}%`,
        ],
        [
          'Simple Payback (yrs)',
          financing.simplePaybackYears === null ? 'n/a' : financing.simplePaybackYears.toFixed(2),
        ],
        [
          'Discounted Payback',
          financing.discountedPaybackYears === null
            ? 'n/a'
            : financing.discountedPaybackYears.toFixed(2),
        ],
        ['Lifetime Savings', zar(financing.totalLifetimeSavingsZar)],
        ['Lifetime Net Benefit', zar(financing.totalLifetimeNetBenefitZar)],
      ],
    });

    engine.drawHeadingBand({
      text: '7 · Sensitivity Grid (3×3)',
      backgroundColor: primaryColor,
      textColor: primaryOnColor,
      size: 11,
      bottomGap: 8,
    });

    const scenarios = (financing as any).sensitivityScenarios ?? [];
    if (scenarios.length > 0) {
      const colW = engine.contentWidth / 6;
      engine.drawWrappedTable({
        columns: [
          { header: 'Escalation', width: colW * 0.85, align: 'right' },
          { header: 'Capex ×', width: colW * 0.75, align: 'right' },
          { header: 'Adjusted Capex', width: colW * 1.25, align: 'right' },
          { header: 'NPV', width: colW * 1.25, align: 'right' },
          { header: 'Payback', width: colW * 0.95, align: 'right' },
          { header: 'IRR', width: colW * 0.95, align: 'right' },
        ],
        rows: scenarios.slice(0, 9).map((cell: any) => ({
          cells: [
            cell.tariffEscalationPercent?.toFixed?.(1) ?? '—',
            cell.capexMultiplier?.toFixed?.(2) ?? '—',
            zar(cell.adjustedCapexZar ?? 0),
            zar(cell.npvZar ?? 0),
            cell.simplePaybackYears === null ? 'n/a' : cell.simplePaybackYears.toFixed(2),
            cell.irrPercent === null ? 'n/a' : cell.irrPercent.toFixed(2),
          ],
        })),
        headerBg: primaryDark,
        headerTextColor: primaryDarkOnColor,
        borderColor: dividerColor,
        rowBg: white,
        altRowBg: surfaceLight,
        textColor: textDark,
        mutedColor: textMuted,
        fontSize: 7.5,
        headerFontSize: 7.2,
        cellPaddingX: 5,
        cellPaddingY: 4,
        lineHeight: 9.5,
        headerHeight: 18,
        uppercaseHeaders: false,
        bottomGap: 10,
      });
    } else {
      engine.drawParagraphs([
        {
          text: 'Sensitivity scenarios available via financing engine; not included in this summary.',
          color: textMuted,
          size: 8.5,
          lineHeight: 11,
          bottomGap: 10,
        },
      ]);
    }

    engine.drawParagraphs([
      {
        text: 'NPV, IRR, and payback are MODELLED outputs based on configurable assumptions (lifespan, discount rate, escalation, degradation).',
        color: modelLabel,
        size: 8,
        lineHeight: 10.5,
        bottomGap: 4,
      },
    ]);
  }

  // ---------- Page 4: Permissions Checklist, Official Links, Seal ----------
  {
    engine.addPage();
    engine.drawHeadingBand({
      text: '8 · Permissions Checklist (PROPOSED references)',
      backgroundColor: primaryColor,
      textColor: primaryOnColor,
      size: 11,
      bottomGap: 8,
    });

    const permissionRows = [
      { label: 'SSEG Application Required', value: String(permissions.ssegApplicationRequired) },
      { label: 'SSEG Category', value: permissions.ssegCategory },
      { label: 'Requires City Approval', value: String(permissions.requiresCityApproval) },
      { label: 'Heritage Review Triggered', value: String(permissions.heritageReviewTriggered) },
    ];
    if (permissions.heritageReason) {
      permissionRows.push({ label: 'Heritage Reason', value: permissions.heritageReason });
    }

    engine.drawKeyValueRows({
      labelColor: textMuted,
      valueColor: textDark,
      labelColumnWidth: 155,
      size: 8.6,
      lineHeight: 12.5,
      bottomGap: 6,
      rows: permissionRows,
    });

    engine.drawParagraphs([
      {
        text: 'Recommended Next Steps:',
        color: textDark,
        size: 8.8,
        lineHeight: 11.5,
        boldFirstLine: true,
        bottomGap: 3,
      },
      ...permissions.recommendedNextSteps.map((step) => ({
        text: `• ${step}`,
        color: textDark,
        size: 8.4,
        lineHeight: 11,
        indentX: 8,
        bottomGap: 3,
      })),
    ]);
    engine.advanceCursor(6);

    engine.drawHeadingBand({
      text: '9 · Official References (PROPOSED_REFERENCE)',
      backgroundColor: primaryColor,
      textColor: primaryOnColor,
      size: 11,
      bottomGap: 8,
    });

    engine.drawParagraphs(
      permissions.officialReferences.flatMap((ref) => [
        {
          text: `• ${ref.title}`,
          color: textDark,
          size: 8.5,
          lineHeight: 11,
          bottomGap: 1,
        },
        {
          text: `[${ref.regulatoryAuthority}] ${ref.url}`,
          color: textMuted,
          size: 7.4,
          lineHeight: 9.5,
          indentX: 10,
          bottomGap: 5,
        },
      ])
    );
    engine.advanceCursor(4);

    engine.drawHeadingBand({
      text: '10 · Dataset Licensing Attributions',
      backgroundColor: primaryColor,
      textColor: primaryOnColor,
      size: 11,
      bottomGap: 8,
    });

    engine.drawParagraphs(
      manifest.datasetLicences.map((lic) => ({
        text: `• ${lic.dataset} — ${lic.licenceType}${lic.attributionRequired ? ' (attribution required)' : ''}`,
        color: textDark,
        size: 8.5,
        lineHeight: 11.5,
        bottomGap: 4,
      }))
    );
    engine.advanceCursor(6);

    const sealLeftLines: SealBoxLine[] = [
      { text: `Manifest Digest: ${manifest.sha256Digest?.slice(0, 16) ?? 'n/a'}...`, color: textDark, size: 8 },
      {
        text: `Sealed: ${dossier.isSealed ? 'YES' : 'NO (plain tier)'}`,
        color: dossier.isSealed ? successGreen : alertAmber,
        bold: true,
        size: 8,
      },
      { text: `Dossier ID: ${dossier.dossierId}`, color: textDark, size: 8 },
    ];

    const effectiveSeal = precomputedSeal ?? dossier.sealRecord;
    const sealRightLines: SealBoxLine[] | undefined = effectiveSeal
      ? [
          {
            text: `Seal Short Code: ${effectiveSeal.shortCode}`,
            bold: true,
            color: primaryDark,
            size: 8.5,
          },
          {
            text: `Seal ID: ${effectiveSeal.id.slice(0, 16)}...`,
            color: textDark,
            size: 8,
          },
        ]
      : undefined;

    engine.drawSealBox({
      title: 'CRYPTOGRAPHIC SEAL (SHA-256)',
      leftLines: sealLeftLines,
      rightLines: sealRightLines,
      caption: 'Financial projections are MODELLED — advisory only, not a statutory guarantee.',
      backgroundColor: surfaceLight,
      accentColor: primaryColor,
      borderColor: dividerColor,
      titleColor: primaryDark,
      defaultTextColor: textDark,
      captionColor: modelLabel,
      bottomGap: 10,
    });
  }

  engine.finalizeFooters({
    dividerColor,
    noticeText: resolvedBranding.isWhiteLabeled
      ? `${resolvedBranding.displayNameUpper} · Solar Screening Dossier`
      : 'CapeWise Solar Screening Dossier · Modelled Advisory Report',
    noticeColor: textMuted,
    verificationText: `Dossier ${dossier.dossierId} · ${dossier.isSealed ? 'SEALED' : 'PLAIN'}`,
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
 * Builds the canonical seal payload for a SEALED solar screening dossier,
 * binding tenant identity, manifest digest, simulation hash, PV sizing,
 * financial inputs/outputs, solar radiation, and breaker rating.
 */
function buildSolarCanonicalSealPayload(
  dossier: SolarScreeningDossier,
  options: SolarDossierPdfOptions,
  tenantId: string
): CanonicalSealPayload {
  const manifest = dossier.manifest;
  const year1SavingsZar = Math.max(
    0,
    dossier.twoBranchComparison.coctBranch.causalSummary.totalSavingsZar
  );

  let resolvedCapexZar: number | undefined;
  if (typeof options.systemCapexZar === 'number' && Number.isFinite(options.systemCapexZar)) {
    resolvedCapexZar = options.systemCapexZar;
  } else if (
    Array.isArray(dossier.financingMetrics?.cashFlows) &&
    dossier.financingMetrics.cashFlows.length > 0
  ) {
    const firstYear = dossier.financingMetrics.cashFlows[0];
    const derived = Number((firstYear.netCashFlowZar - firstYear.cumulativeCashFlowZar).toFixed(2));
    if (Number.isFinite(derived) && derived >= 0) {
      resolvedCapexZar = derived;
    }
  }

  const solarRadiation = manifest.weatherSource?.solarRadiationKwhM2Year;
  const pvCapacityKwp = manifest.pvSystem?.capacityKwp;

  return {
    erfNumber: manifest.erfNumber ?? 'UNKNOWN',
    allotmentArea: manifest.suburb ?? 'UNKNOWN',
    valuationZar: 0,
    monthlyRatesZar: 0,
    zoningCode: 'SOLAR_SCREENING',
    coordinates: manifest.coordinates,
    generatedAt: dossier.generatedAt,
    tenantId,
    ...(manifest.sha256Digest ? { solarManifestSha256: manifest.sha256Digest } : {}),
    ...(typeof manifest.simulationHash === 'string'
      ? { solarSimulationHash: manifest.simulationHash }
      : {}),
    ...(typeof pvCapacityKwp === 'number' && Number.isFinite(pvCapacityKwp)
      ? { solarPvCapacityKwp: pvCapacityKwp }
      : {}),
    ...(resolvedCapexZar !== undefined ? { solarSystemCapexZar: resolvedCapexZar } : {}),
    solarYear1SavingsZar: year1SavingsZar,
    ...(typeof solarRadiation === 'number' && Number.isFinite(solarRadiation)
      ? { solarRadiationKwhM2Year: solarRadiation }
      : {}),
    ...(typeof options.mainCircuitBreakerRatingKva === 'number' &&
    Number.isFinite(options.mainCircuitBreakerRatingKva)
      ? { solarMainCircuitBreakerRatingKva: options.mainCircuitBreakerRatingKva }
      : {}),
  };
}

/**
 * Seals a PDF artefact: computes SHA-256 over the final bytes, creates a
 * ReportSealRecord bound to the artefact, and stores it via ReportSealStore
 * when a db is supplied.
 */
async function sealPdfArtifact(
  pdfBytes: Uint8Array,
  canonicalPayload: CanonicalSealPayload,
  dossier: SolarScreeningDossier,
  options: SolarDossierPdfOptions
): Promise<{ sealRecord: ReportSealRecord; pdfBytes: Uint8Array }> {
  const manifest = dossier.manifest;

  const sealOptions = {
    parcelId: manifest.siteId,
    reportType: 'feasibility_dossier' as const,
    generatedByUserId: options.generatedByUserId,
    expiresAt: null,
  };

  const sealRecord = createReportSealRecordWithArtifact(canonicalPayload, sealOptions, pdfBytes);

  if (options.sealStoreDb) {
    const store = new ReportSealStore({ db: options.sealStoreDb });
    await store.saveSeal(sealRecord);
  }

  return { sealRecord, pdfBytes };
}

/**
 * Generates a Solar Screening Dossier PDF.
 * Tier PLAIN: unsealed PDF bytes only.
 * Tier SEALED: requires authenticated tenantId, pre-computes canonical seal
 * digest and short code before PDF rendering so both print in the seal box,
 * then binds final PDF bytes and persists via ReportSealStore when supplied.
 */
export async function generateDossierPdf(
  dossier: SolarScreeningDossier,
  options: SolarDossierPdfOptions
): Promise<SolarDossierPdfResult> {
  let canonicalPayload: CanonicalSealPayload | undefined;
  let precomputedSeal: { id: string; shortCode: string } | undefined;

  if (options.tier === 'SEALED') {
    const normalizedTenantId =
      typeof options.tenantId === 'string' ? options.tenantId.trim() : '';
    if (!normalizedTenantId) {
      const err = new Error('Authenticated tenantId is required for SEALED solar dossiers.');
      (err as any).status = 403;
      (err as any).code = 'TENANT_REQUIRED';
      throw err;
    }

    canonicalPayload = buildSolarCanonicalSealPayload(dossier, options, normalizedTenantId);
    const sealId = computeCanonicalPayloadDigest(canonicalPayload);
    const shortCode = deriveShortCode(sealId);
    precomputedSeal = { id: sealId, shortCode };
  }

  const baseResolved = resolvePdfBranding(options.branding ?? null);
  const prefetchedLogoBytes =
    baseResolved.isWhiteLabeled && !baseResolved.logoPngBytes && baseResolved.logoUrl
      ? await tryFetchLogoPngBytes(baseResolved.logoUrl)
      : baseResolved.logoPngBytes ?? null;
  const resolvedBranding: ResolvedPdfBranding = {
    ...baseResolved,
    logoPngBytes: prefetchedLogoBytes,
  };

  const { pdfDoc } = await buildSolarDossierPdfDocument(
    dossier,
    options,
    resolvedBranding,
    precomputedSeal
  );
  const pdfBytes = await pdfDoc.save();

  if (options.tier === 'SEALED' && canonicalPayload) {
    const sealed = await sealPdfArtifact(pdfBytes, canonicalPayload, dossier, options);
    return { pdfBytes: sealed.pdfBytes, tier: 'SEALED', sealRecord: sealed.sealRecord };
  }

  return { pdfBytes, tier: 'PLAIN' };
}
