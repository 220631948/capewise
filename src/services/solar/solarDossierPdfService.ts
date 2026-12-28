/**
 * ============================================================
 * FILE: src/services/solar/solarDossierPdfService.ts
 * PURPOSE:
 *   Dual-tier PDF report generator for PBI-050 Solar Screening Dossiers.
 *   Uses pdf-lib to construct multi-page institutional vector PDFs.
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
 *   - Seal SEARED tier via ReportSealEngine.createReportSealRecordWithArtifact
 *   and ReportSealStore.saveSeal when a Firestore db is supplied.
 *   - Operate deterministically: same dossier input => same PDF bytes.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts POST /api/solar/reports/dossier. Pure PDF builder;
 *   sealing requires an injected Firestore-compatible db (optional, testable
 *   without one).
 *
 * KEY ELEMENTS:
 *   - SolarDossierPdfOptions: tier, seal store db, generatedBy user id.
 *   - generateDossierPdf(dossier, options): returns { pdfBytes, sealRecord? }.
 *   - buildSolarDossierPdfDocument(dossier): pure pdf-lib document construction.
 *   - sealPdfArtifact(pdfBytes, dossier, options, db): seal + store.
 *
 * DEPENDENCIES:
 *   - pdf-lib (PDFDocument, rgb, StandardFonts)
 *   - src/types/solarReport (SolarScreeningDossier, SolarEvidenceManifest)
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
 *   - 2026-12-28: Routed all text drawing through sanitizePdfText, replaced
 *     hardcoded white banner/band ink with resolvedBranding contrast tokens,
 *     and fixed statsGrid column indexing.
 *
 * AI AGENT NOTES:
 *   - Deterministic output: do not embed timestamps that vary per byte run
 *     except the dossier's own generatedAt (already fixed at dossier build).
 *   - SEALED tier computes SHA-256 over final PDF bytes and stores in
 *     ReportSealStore only when db is supplied.
 *   - All monetary figures carry 'MODELLED' provenance disclaimers.
 *   - Direct callers that supply real geometry must omit `assumptionsNotice`;
 *     only the route's demo fixture path sets it.
 * ============================================================
 */

import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import type { SolarScreeningDossier } from '../../types/solarReport';
import { createReportSealRecordWithArtifact } from '../reports/ReportSealEngine';
import { ReportSealStore } from '../reports/ReportSealStore';
import {
  embedBrandingLogoInPdf,
  resolvePdfBranding,
  tryFetchLogoPngBytes,
} from '../branding/pdfBrandingAdapter';
import type {
  BrandingResolutionInput,
  ResolvedPdfBranding,
} from '../branding/types';
import { sanitizePdfText } from '../pdf/pdfTextLayout';

const PAGE_WIDTH = 595.28; // A4 width in points
const PAGE_HEIGHT = 841.89; // A4 height in points
const MARGIN = 54;
const CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN;

const DEFAULT_PRIMARY_COLOR = rgb(0.055, 0.596, 0.851); // #0e98d9 canonical primary blue
const DEFAULT_PRIMARY_DARK = rgb(0.02, 0.35, 0.55);
const surfaceLight = rgb(0.96, 0.97, 0.98);
const dividerColor = rgb(0.85, 0.88, 0.92);
const textDark = rgb(0.10, 0.14, 0.18);
const textMuted = rgb(0.42, 0.46, 0.52);
const successGreen = rgb(0.10, 0.60, 0.35);
const alertAmber = rgb(0.70, 0.45, 0.05);
const modelLabel = rgb(0.55, 0.55, 0.65);

export interface SolarDossierPdfOptions {
  tier: 'PLAIN' | 'SEALED';
  sealStoreDb?: {
    collection: (name: string) => {
      doc: (id: string) => { set: (data: any) => Promise<any> };
      where: (field: string, op: string, val: any) => any;
    };
  };
  generatedByUserId?: string;
  /** Optional data-quality notice drawn beside the site coordinates. */
  assumptionsNotice?: string;
  /** Optional tenant white-label branding configuration. */
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
}

export interface SolarDossierPdfResult {
  pdfBytes: Uint8Array;
  tier: 'PLAIN' | 'SEALED';
  sealRecord?: any;
}

/**
 * Formats a ZAR amount with two decimals.
 */
function zar(amount: number): string {
  return `R${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Draws a section heading band on a page.
 */
function headingBand(
  page: any,
  y: number,
  text: string,
  font: any,
  bandColor: any = DEFAULT_PRIMARY_COLOR,
  size = 13,
  textColor: any = rgb(1, 1, 1)
): number {
  page.drawRectangle({
    x: MARGIN, y, width: CONTENT_WIDTH, height: 22, color: bandColor,
  });
  page.drawText(sanitizePdfText(text), {
    x: MARGIN + 10, y: y + 7, size, font, color: textColor,
  });
  return y - 36;
}

/**
 * Draws a labeled field row.
 */
function fieldRow(page: any, y: number, label: string, value: string, font: any, size = 10): number {
  page.drawText(sanitizePdfText(label), { x: MARGIN, y, size, font, color: textMuted });
  page.drawText(sanitizePdfText(value), { x: MARGIN + 140, y, size, font, color: textDark });
  return y - 16;
}

/**
 * Draws a small two-column stats grid.
 */
export function statsGrid(page: any, y: number, rows: Array<[string, string]>, font: any, size = 10): number {
  const colX = [MARGIN, MARGIN + CONTENT_WIDTH / 2];
  let yy = y;
  for (let index = 0; index < rows.length; index++) {
    const [label, value] = rows[index];
    const col = index % 2;
    const x = colX[col];
    page.drawText(sanitizePdfText(label), { x, y: yy, size, font, color: textMuted });
    page.drawText(sanitizePdfText(value), { x: x + 120, y: yy, size, font, color: textDark });
    if (col === 1) yy -= 16;
  }
  if (rows.length % 2 === 1) yy -= 16;
  return yy;
}

/**
 * Builds the pdf-lib document (4 pages). Pure: no I/O, no sealing.
 */
async function buildSolarDossierPdfDocument(
  dossier: SolarScreeningDossier,
  options: SolarDossierPdfOptions,
  resolvedBranding: ResolvedPdfBranding
): Promise<PDFDocument> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const primaryColor = resolvedBranding.isWhiteLabeled
    ? rgb(resolvedBranding.primaryRgb.r, resolvedBranding.primaryRgb.g, resolvedBranding.primaryRgb.b)
    : DEFAULT_PRIMARY_COLOR;
  const primaryDark = resolvedBranding.isWhiteLabeled
    ? rgb(resolvedBranding.primaryDarkRgb.r, resolvedBranding.primaryDarkRgb.g, resolvedBranding.primaryDarkRgb.b)
    : DEFAULT_PRIMARY_DARK;
  const primaryOnColor = rgb(
    resolvedBranding.primaryOnColorRgb.r,
    resolvedBranding.primaryOnColorRgb.g,
    resolvedBranding.primaryOnColorRgb.b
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

  const drawText = (page: any, text: string, drawOptions: any) => {
    page.drawText(sanitizePdfText(text), drawOptions);
  };

  const manifest = dossier.manifest;
  const comparison = dossier.twoBranchComparison;
  const financing = dossier.financingMetrics;
  const permissions = dossier.permissionsChecklist;

  // ---------- Page 1: Property Identification, Roof, System Sizing, Two-Branch ----------
  {
    const page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    page.drawRectangle({ x: 0, y: PAGE_HEIGHT - 60, width: PAGE_WIDTH, height: 60, color: primaryDark });

    const embeddedLogo = await embedBrandingLogoInPdf(pdfDoc, resolvedBranding, {
      maxWidth: 36,
      maxHeight: 36,
    });
    let headerTextX = MARGIN;
    if (embeddedLogo) {
      page.drawImage(embeddedLogo.image, {
        x: MARGIN,
        y: PAGE_HEIGHT - 30 - embeddedLogo.height / 2,
        width: embeddedLogo.width,
        height: embeddedLogo.height,
      });
      headerTextX = MARGIN + embeddedLogo.width + 12;
    }

    const headerTitle = resolvedBranding.isWhiteLabeled
      ? `${resolvedBranding.displayNameUpper} — SOLAR SCREENING DOSSIER`
      : 'CAPEWISE SOLAR SCREENING DOSSIER';
    drawText(page, headerTitle, { x: headerTextX, y: PAGE_HEIGHT - 40, size: 15, font: boldFont, color: primaryDarkOnColor });
    drawText(page, `Dossier ${dossier.dossierId}  ·  ${dossier.generatedAt.slice(0, 10)}`, { x: headerTextX, y: PAGE_HEIGHT - 56, size: 9, font, color: primaryDarkOnColorMuted });

    let y = headingBand(page, PAGE_HEIGHT - 100, '1 · Property Identification', boldFont, primaryColor, 13, primaryOnColor);
    y = fieldRow(page, y, 'Site ID', manifest.siteId, font);
    y = fieldRow(page, y, 'ERF Number', manifest.erfNumber ?? '—', font);
    y = fieldRow(page, y, 'Suburb', manifest.suburb ?? '—', font);
    y = fieldRow(page, y, 'Coordinates', `[${manifest.coordinates[0].toFixed(5)}, ${manifest.coordinates[1].toFixed(5)}] EPSG:4326`, font);
    if (options.assumptionsNotice) {
      drawText(page, options.assumptionsNotice, { x: MARGIN, y, size: 8, font, color: alertAmber });
      y -= 16;
    }
    y = fieldRow(page, y, 'Projected CRS', manifest.projectedCrs, font);
    y -= 8;

    y = headingBand(page, y, '2 · Roof Footprint & System Sizing', boldFont, primaryColor, 13, primaryOnColor);
    y = fieldRow(page, y, 'Capacity (kWp)', `${manifest.pvSystem.capacityKwp} kWp`, font);
    y = fieldRow(page, y, 'Azimuth (°)', `${manifest.pvSystem.azimuthDegrees.toFixed(0)}°`, font);
    y = fieldRow(page, y, 'Tilt (°)', `${manifest.pvSystem.tiltDegrees.toFixed(0)}°`, font);
    y = fieldRow(page, y, 'Module Area (m²)', `${manifest.pvSystem.moduleAreaM2.toLocaleString()} m²`, font);
    y = fieldRow(page, y, 'PV Provenance', manifest.pvSystem.provenance, font);
    y -= 8;

    y = headingBand(page, y, '3 · Two-Branch CoCT vs Eskom Comparison', boldFont, primaryColor, 13, primaryOnColor);
    const coct = comparison.coctBranch;
    const eskom = comparison.eskomBranch;
    y = fieldRow(page, y, 'CoCT Tariff Plan', coct.tariffPlan.tariffName, font);
    y = fieldRow(page, y, 'CoCT Annual Cost', zar(coct.causalSummary.actualGridCostZar), font);
    y = fieldRow(page, y, 'CoCT Savings', zar(coct.causalSummary.totalSavingsZar), font);
    y = fieldRow(page, y, 'Eskom Tariff Plan', eskom.tariffPlan.tariffName, font);
    y = fieldRow(page, y, 'Eskom Annual Cost', zar(eskom.causalSummary.actualGridCostZar), font);
    y = fieldRow(page, y, 'Eskom Savings', zar(eskom.causalSummary.totalSavingsZar), font);
    y = fieldRow(page, y, 'Applicable Distributor', 'Not assumed (null)', font);
    y = fieldRow(page, y, 'Simulation Intervals', `${comparison.simulationIntervalCount}`, font);
    y = fieldRow(page, y, 'Conservation Delta (kWh)', `${comparison.coctBranch.causalSummary.maxEnergyConservationDeltaKwh}`, font);
    y -= 8;

    drawText(page, 'All financial figures are MODELLED estimates — not a statutory guarantee.', {
      x: MARGIN, y, size: 8, font, color: modelLabel,
    });
  }

  // ---------- Page 2: Energy Balance, Dispatch, Self-Consumption ----------
  {
    const page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    let y = headingBand(page, PAGE_HEIGHT - 70, '4 · Monthly Energy Balance & Dispatch', boldFont, primaryColor, 13, primaryOnColor);

    const coctSummary = comparison.coctBranch.causalSummary;
    y = fieldRow(page, y, 'Total PV Yield (kWh)', coctSummary.totalPvYieldKwh.toLocaleString(undefined, { minimumFractionDigits: 1 }), font);
    y = fieldRow(page, y, 'Total Load (kWh)', coctSummary.totalLoadKwh.toLocaleString(undefined, { minimumFractionDigits: 1 }), font);
    y = fieldRow(page, y, 'PV to Load (kWh)', coctSummary.totalPvToLoadKwh.toLocaleString(undefined, { minimumFractionDigits: 1 }), font);
    y = fieldRow(page, y, 'PV to Battery (kWh)', coctSummary.totalPvToBatteryKwh.toLocaleString(undefined, { minimumFractionDigits: 1 }), font);
    y = fieldRow(page, y, 'PV Export (kWh)', coctSummary.totalPvExportKwh.toLocaleString(undefined, { minimumFractionDigits: 1 }), font);
    y = fieldRow(page, y, 'Grid Import (kWh)', coctSummary.totalGridImportKwh.toLocaleString(undefined, { minimumFractionDigits: 1 }), font);
    y -= 8;

    y = headingBand(page, y, '5 · Self-Consumption vs Feed-In', boldFont, primaryColor, 13, primaryOnColor);
    y = fieldRow(page, y, 'Self-Consumption (kWh)', coctSummary.selfConsumptionKwh.toLocaleString(undefined, { minimumFractionDigits: 1 }), font);
    y = fieldRow(page, y, 'Self-Consumption %', `${coctSummary.selfConsumptionPercent.toFixed(1)}%`, font);
    y = fieldRow(page, y, 'Solar Fraction %', `${coctSummary.solarFractionPercent.toFixed(1)}%`, font);
    y = fieldRow(page, y, 'Export Revenue', zar(coctSummary.totalExportRevenueZar), font);
    y = fieldRow(page, y, 'Net Energy Cost', zar(coctSummary.netEnergyCostZar), font);
    y -= 8;

    drawText(page, 'Hourly diurnal dispatch heatmap data is available via the API payload; this report prints summary aggregates.', {
      x: MARGIN, y, size: 8, font, color: textMuted,
    });
    y -= 24;
    drawText(page, '[Diurnal dispatch heatmap — rendered from simulation interval records]', {
      x: MARGIN, y, size: 9, font, color: textMuted,
    });
  }

  // ---------- Page 3: 20-Year Cash Flows, NPV, IRR, Sensitivity ----------
  {
    const page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    let y = headingBand(page, PAGE_HEIGHT - 70, '6 · 20-Year Lifecycle Cash Flows', boldFont, primaryColor, 13, primaryOnColor);

    y = fieldRow(page, y, 'Net Present Value (NPV)', zar(financing.netPresentValueZar), font);
    y = fieldRow(page, y, 'Internal Rate of Return (IRR)', financing.internalRateOfReturnPercent === null ? 'n/a' : `${financing.internalRateOfReturnPercent.toFixed(2)}%`, font);
    y = fieldRow(page, y, 'Simple Payback (years)', financing.simplePaybackYears === null ? 'n/a' : financing.simplePaybackYears.toFixed(2), font);
    y = fieldRow(page, y, 'Discounted Payback (years)', financing.discountedPaybackYears === null ? 'n/a' : financing.discountedPaybackYears.toFixed(2), font);
    y = fieldRow(page, y, 'Total Lifetime Savings', zar(financing.totalLifetimeSavingsZar), font);
    y = fieldRow(page, y, 'Total Lifetime Net Benefit', zar(financing.totalLifetimeNetBenefitZar), font);
    y -= 8;

    y = headingBand(page, y, '7 · Sensitivity Grid (3×3)', boldFont, primaryColor, 13, primaryOnColor);
    const scenarios = (financing as any).sensitivityScenarios ?? [];
    if (scenarios.length > 0) {
      const headerRow = ['Escalation', 'Capex ×', 'Adjusted Capex', 'NPV', 'Payback', 'IRR'];
      const startX = MARGIN;
      const colWidth = CONTENT_WIDTH / headerRow.length;
      headerRow.forEach((h, i) => {
        drawText(page, h, { x: startX + i * colWidth, y, size: 8, font: boldFont, color: primaryDark });
      });
      y -= 14;
      for (const cell of scenarios.slice(0, 9)) {
        const vals = [cell.tariffEscalationPercent?.toFixed?.(1) ?? '—', cell.capexMultiplier?.toFixed?.(2) ?? '—', zar(cell.adjustedCapexZar ?? 0), zar(cell.npvZar ?? 0), cell.simplePaybackYears === null ? 'n/a' : cell.simplePaybackYears.toFixed(2), cell.irrPercent === null ? 'n/a' : cell.irrPercent.toFixed(2)];
        vals.forEach((v, i) => {
          drawText(page, String(v), { x: startX + i * colWidth, y, size: 8, font, color: textDark });
        });
        y -= 12;
        if (y < 100) break;
      }
    } else {
      drawText(page, 'Sensitivity scenarios available via financing engine; not included in this summary.', { x: MARGIN, y, size: 9, font, color: textMuted });
    }
    y -= 8;

    drawText(page, 'NPV, IRR, and payback are MODELLED outputs based on configurable assumptions (lifespan, discount rate, escalation, degradation).', {
      x: MARGIN, y, size: 8, font, color: modelLabel,
    });
  }

  // ---------- Page 4: Permissions Checklist, Official Links, Seal ----------
  {
    const page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    let y = headingBand(page, PAGE_HEIGHT - 70, '8 · Permissions Checklist (PROPOSED references)', boldFont, primaryColor, 13, primaryOnColor);

    y = fieldRow(page, y, 'SSEG Application Required', String(permissions.ssegApplicationRequired), font);
    y = fieldRow(page, y, 'SSEG Category', permissions.ssegCategory, font);
    y = fieldRow(page, y, 'Requires City Approval', String(permissions.requiresCityApproval), font);
    y = fieldRow(page, y, 'Heritage Review Triggered', String(permissions.heritageReviewTriggered), font);
    if (permissions.heritageReason) {
      y = fieldRow(page, y, 'Heritage Reason', permissions.heritageReason, font);
    }
    y -= 4;
    drawText(page, 'Recommended Next Steps:', { x: MARGIN, y, size: 9, font: boldFont, color: textDark });
    y -= 12;
    for (const step of permissions.recommendedNextSteps) {
      drawText(page, `• ${step}`, { x: MARGIN + 10, y, size: 9, font, color: textDark });
      y -= 12;
    }
    y -= 8;

    y = headingBand(page, y, '9 · Official References (PROPOSED_REFERENCE)', boldFont, primaryColor, 13, primaryOnColor);
    for (const ref of permissions.officialReferences) {
      drawText(page, `• ${ref.title}`, { x: MARGIN, y, size: 9, font, color: textDark });
      drawText(page, `[${ref.regulatoryAuthority}] ${ref.url}`, { x: MARGIN + 12, y: y + 10, size: 7, font, color: textMuted });
      y -= 24;
      if (y < 120) break;
    }
    y -= 8;

    // Licensing attributions
    y = headingBand(page, y, '10 · Dataset Licensing Attributions', boldFont, primaryColor, 13, primaryOnColor);
    for (const lic of manifest.datasetLicences) {
      drawText(page, `• ${lic.dataset} — ${lic.licenceType} ${lic.attributionRequired ? '(attribution required)' : ''}`, { x: MARGIN, y, size: 9, font, color: textDark });
      y -= 14;
    }

    if (resolvedBranding.customDisclaimer) {
      drawText(page, resolvedBranding.customDisclaimer.slice(0, 115), {
        x: MARGIN,
        y: 128,
        size: 7,
        font,
        color: textMuted,
      });
    }

    // Cryptographic seal stamp
    page.drawRectangle({ x: MARGIN, y: 60, width: CONTENT_WIDTH, height: 60, color: surfaceLight });
    page.drawRectangle({ x: MARGIN, y: 60, width: 4, height: 60, color: primaryColor });
    drawText(page, 'CRYPTOGRAPHIC SEAL (SHA-256)', { x: MARGIN + 12, y: 106, size: 9, font: boldFont, color: primaryDark });
    drawText(page, `Manifest Digest: ${manifest.sha256Digest?.slice(0, 16)}…`, { x: MARGIN + 12, y: 90, size: 8, font, color: textDark });
    drawText(page, `Sealed: ${dossier.isSealed ? 'YES' : 'NO (plain tier)'}`, { x: MARGIN + 12, y: 76, size: 8, font, color: dossier.isSealed ? successGreen : alertAmber });
    drawText(page, `Dossier ID: ${dossier.dossierId}`, { x: MARGIN + 12, y: 64, size: 8, font, color: textDark });
    drawText(page, 'Financial projections are MODELLED — advisory only, not a statutory guarantee.', { x: MARGIN + 12, y: 50, size: 7, font, color: modelLabel });

    if (dossier.sealRecord) {
      drawText(page, `Seal Short Code: ${dossier.sealRecord.shortCode}`, { x: PAGE_WIDTH - MARGIN - 120, y: 106, size: 9, font: boldFont, color: primaryDark });
      drawText(page, `Seal ID: ${dossier.sealRecord.id.slice(0, 16)}…`, { x: PAGE_WIDTH - MARGIN - 120, y: 90, size: 8, font, color: textDark });
    }
  }

  return pdfDoc;
}

/**
 * Seals a PDF artefact: computes SHA-256 over the bytes, creates a
 * ReportSealRecord bound to the artefact, and stores it via ReportSealStore
 * when a db is supplied.
 */
async function sealPdfArtifact(
  pdfBytes: Uint8Array,
  dossier: SolarScreeningDossier,
  options: SolarDossierPdfOptions
): Promise<{ sealRecord: any; pdfBytes: Uint8Array }> {
  const manifest = dossier.manifest;

  const payload = {
    erfNumber: manifest.erfNumber ?? 'UNKNOWN',
    allotmentArea: manifest.suburb ?? 'UNKNOWN',
    valuationZar: 0,
    monthlyRatesZar: 0,
    zoningCode: 'SOLAR_SCREENING',
    coordinates: manifest.coordinates,
    generatedAt: dossier.generatedAt,
    tenantId: manifest.siteId,
  };

  const sealOptions = {
    parcelId: manifest.siteId,
    reportType: 'feasibility_dossier' as const,
    generatedByUserId: options.generatedByUserId,
    expiresAt: null,
  };

  const sealRecord = createReportSealRecordWithArtifact(payload, sealOptions, pdfBytes);

  if (options.sealStoreDb) {
    const store = new ReportSealStore({ db: options.sealStoreDb });
    await store.saveSeal(sealRecord);
  }

  return { sealRecord, pdfBytes };
}

/**
 * Generates a Solar Screening Dossier PDF.
 * Tier PLAIN: unsealed PDF bytes only.
 * Tier SEALED: PDF bytes + ReportSealRecord (stored when sealStoreDb is provided).
 */
export async function generateDossierPdf(
  dossier: SolarScreeningDossier,
  options: SolarDossierPdfOptions
): Promise<SolarDossierPdfResult> {
  const baseResolved = resolvePdfBranding(options.branding ?? null);
  const prefetchedLogoBytes =
    baseResolved.isWhiteLabeled && !baseResolved.logoPngBytes && baseResolved.logoUrl
      ? await tryFetchLogoPngBytes(baseResolved.logoUrl)
      : baseResolved.logoPngBytes ?? null;
  const resolvedBranding: ResolvedPdfBranding = {
    ...baseResolved,
    logoPngBytes: prefetchedLogoBytes,
  };

  const pdfDoc = await buildSolarDossierPdfDocument(dossier, options, resolvedBranding);
  const pdfBytes = await pdfDoc.save();

  if (options.tier === 'SEALED') {
    const sealed = await sealPdfArtifact(pdfBytes, dossier, options);
    return { pdfBytes: sealed.pdfBytes, tier: 'SEALED', sealRecord: sealed.sealRecord };
  }

  return { pdfBytes, tier: 'PLAIN' };
}
