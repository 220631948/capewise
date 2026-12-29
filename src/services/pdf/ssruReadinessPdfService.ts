/**
 * ============================================================
 * FILE: src/services/pdf/ssruReadinessPdfService.ts
 * PURPOSE:
 *   Generates a sealed A4 PDF Small-Scale Rental Unit (SSRU) Fast-Track
 *   Readiness Pack for Cape Town micro-developers, affordable-housing lenders,
 *   draughtspersons, and town planners using pdf-lib and PdfDocumentEngine.
 *
 * RESPONSIBILITIES:
 *   - Build deterministic A4 PDF bytes containing cadastral facts, 2nd/3rd
 *     dwelling and 8–12 SSRU unit caps, live/manual PT1/PT2 parking provenance,
 *     0.0m boundary fire-wall & setback checklist, matched CoCT pre-approved
 *     plan typologies, DC rebate flag & statutory citations, and CoCT DMS 2015
 *     advisory disclaimers
 *   - Preserve client lazy-chunk boundaries by dynamically importing pdf-lib
 *   - Provide a browser download helper using shared tenant branding and downloadBlob
 *
 * ARCHITECTURE ROLE:
 *   Reporting service consumed by SsruFastTrackStudio.tsx and unit-tested
 *   hermetically in Node via buildSsruReadinessPdfBytes().
 *
 * KEY ELEMENTS:
 *   - SsruReadinessPdfInput
 *   - buildSsruReadinessPdfBytes()
 *   - generateSsruReadinessPdf()
 *
 * DEPENDENCIES:
 *   - pdf-lib (dynamic runtime import only)
 *   - ./pdfDocumentEngine (PdfDocumentEngine, A4_PAGE_WIDTH, A4_PAGE_HEIGHT)
 *   - ../planning/SsruComplianceService (SsruComplianceEvaluation, SSRU_ADVISORY_DISCLAIMER)
 *   - ../comparisonDossierService (COCT_DMS_2015_STATUTORY_DISCLAIMER)
 *   - ../branding/pdfBrandingAdapter (resolvePdfBranding, embedBrandingLogoInPdf, buildBrandedFilename)
 *   - ../branding/clientBranding (fetchActiveTenantBranding)
 *   - ../../utils/blobDownload (downloadBlob)
 *
 * DATA FLOW:
 *   Input:  SsruReadinessPdfInput (erfNumber, suburb, address, coordinates, evaluation, branding)
 *   Output: Uint8Array PDF bytes (A4) or triggered browser PDF file download
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for CoCT SSRU & Micro-Developer Fast-Track Studio.
 *
 * AI AGENT NOTES:
 *   - Never add a static runtime import of 'pdf-lib'; keep it dynamically imported
 *     to satisfy npm run qa:lazy-chunks.
 *   - Always include explicit CoCT DMS 2015 and SSRU statutory disclaimers.
 * ============================================================
 */

import {
  A4_PAGE_HEIGHT,
  A4_PAGE_WIDTH,
  PdfDocumentEngine,
  sanitizePdfText,
} from '@/services/pdf/pdfDocumentEngine';
import {
  SSRU_ADVISORY_DISCLAIMER,
  type SsruComplianceEvaluation,
} from '@/services/planning/SsruComplianceService';
import { COCT_DMS_2015_STATUTORY_DISCLAIMER } from '@/services/comparisonDossierService';
import {
  buildBrandedFilename,
  embedBrandingLogoInPdf,
  resolvePdfBranding,
} from '@/services/branding/pdfBrandingAdapter';
import { fetchActiveTenantBranding } from '@/services/branding/clientBranding';
import type {
  BrandingResolutionInput,
  ResolvedPdfBranding,
} from '@/services/branding/types';
import { downloadBlob } from '@/utils/blobDownload';

export interface SsruReadinessPdfInput {
  erfNumber: string;
  suburb: string;
  address?: string | null;
  coordinates?: [number, number] | null;
  evaluation: SsruComplianceEvaluation;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
}

function rgbFromBrandingColor(
  rgb: (r: number, g: number, b: number) => ReturnType<typeof import('pdf-lib').rgb>,
  color: { r: number; g: number; b: number }
) {
  return rgb(color.r, color.g, color.b);
}

function formatTierLabel(tier: SsruComplianceEvaluation['eligibility']['tier']): string {
  if (tier === 'fast_track') return 'FAST-TRACK ELIGIBLE';
  if (tier === 'conditional') return 'CONDITIONAL SSRU INFILL';
  return 'OUTSIDE SSRU SCHEDULE';
}

function formatRebateLabel(tier: SsruComplianceEvaluation['dcRebate']['rebateTier']): string {
  switch (tier) {
    case 'full_exemption_candidate':
      return 'Full Exemption Candidate (Up to 100%)';
    case 'partial_rebate_candidate':
      return 'Partial Rebate Candidate (Est. 50%)';
    case 'review_required':
      return 'Targeted Rebate Review (Est. 25%)';
    default:
      return 'Standard Bulk Engineering Levy (0%)';
  }
}

export async function buildSsruReadinessPdfBytes(
  input: SsruReadinessPdfInput
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');

  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const resolvedBranding =
    input.branding && 'primaryRgb' in input.branding
      ? input.branding
      : resolvePdfBranding(input.branding ?? null);
  const logoImage = await embedBrandingLogoInPdf(pdfDoc, resolvedBranding);

  const engine = new PdfDocumentEngine({
    pdfDoc,
    fontRegular,
    fontBold,
    rgb,
    pageWidth: A4_PAGE_WIDTH,
    pageHeight: A4_PAGE_HEIGHT,
  });

  const evalData = input.evaluation;
  const { eligibility, parking, firewallChecklist, matchedTypologies, dcRebate } = evalData;

  const brandPrimary = rgbFromBrandingColor(rgb, resolvedBranding.primaryRgb);
  const headerInkPrimary = rgbFromBrandingColor(rgb, resolvedBranding.headerTextRgb);
  const headerInkSecondary = rgbFromBrandingColor(rgb, resolvedBranding.headerSubtextRgb);
  const inkDark = rgb(0.1, 0.14, 0.2);
  const inkMuted = rgb(0.35, 0.4, 0.48);
  const panelBg = rgb(0.96, 0.97, 0.99);
  const panelBorder = rgb(0.84, 0.88, 0.92);
  const dividerColor = rgb(0.85, 0.88, 0.92);
  const alertBg =
    parking.coverageStatus === 'unknown' || parking.isManualOverride
      ? rgb(0.99, 0.95, 0.88)
      : rgb(0.92, 0.98, 0.94);
  const alertBorder =
    parking.coverageStatus === 'unknown' || parking.isManualOverride
      ? rgb(0.85, 0.56, 0.12)
      : rgb(0.16, 0.62, 0.42);
  const alertInk =
    parking.coverageStatus === 'unknown' || parking.isManualOverride
      ? rgb(0.55, 0.31, 0.04)
      : rgb(0.08, 0.38, 0.24);

  const erfLabel = sanitizePdfText(input.erfNumber || 'Unassigned Erf');
  const suburbLabel = sanitizePdfText(input.suburb || 'Cape Town');
  const coordText =
    input.coordinates &&
    Number.isFinite(input.coordinates[0]) &&
    Number.isFinite(input.coordinates[1])
      ? `${input.coordinates[0].toFixed(5)} E, ${input.coordinates[1].toFixed(5)} N (EPSG:4326)`
      : 'Not supplied';

  // 1. Header Bar
  engine.drawHeaderBar({
    backgroundColor: brandPrimary,
    titleColor: headerInkPrimary,
    subtitleColor: headerInkSecondary,
    title: 'CoCT SSRU Fast-Track Readiness Pack',
    subtitle: `${resolvedBranding.displayName} • Small-Scale Rental Unit & Micro-Developer Screening`,
    logo: logoImage ? { image: logoImage.image, width: logoImage.width, height: logoImage.height } : null,
    metaLines: [
      { text: `ERF ${erfLabel} • ${suburbLabel}`, bold: true, size: 9.5 },
      { text: `Status: ${formatTierLabel(eligibility.tier)}`, size: 8.5 },
      { text: `Compiled: ${evalData.evaluatedAt.slice(0, 10)}`, size: 8 },
    ],
  });

  // 2. Cadastral Facts Panel
  engine.drawSectionHeading({
    text: '1. Cadastral Identity & Zoning Envelope',
    color: brandPrimary,
    dividerColor,
    keepWithNextHeight: 90,
  });

  engine.drawKeyValuePanel({
    backgroundColor: panelBg,
    borderColor: panelBorder,
    defaultLabelColor: inkMuted,
    defaultValueColor: inkDark,
    leftItems: [
      { label: 'Erf Number', value: erfLabel, valueBold: true },
      { label: 'Suburb / Allotment', value: suburbLabel },
      { label: 'Street Address', value: sanitizePdfText(input.address || 'Not recorded') },
      { label: 'Coordinates', value: coordText },
    ],
    rightItems: [
      { label: 'Base Zoning', value: `${eligibility.zoningCode} — ${eligibility.zoningName}`, valueBold: true },
      { label: 'Erf Extent', value: `${eligibility.erfAreaSqm.toLocaleString('en-ZA')} m²` },
      {
        label: 'Max Coverage / GFA',
        value: `${eligibility.maxCoveragePct}% (${eligibility.maxCoverageSqm} m²) • GFA ${eligibility.maxGfaSqm} m²`,
      },
      {
        label: 'Setbacks (St / Com / Rear)',
        value: `${eligibility.setbacks.streetM.toFixed(1)}m / ${eligibility.setbacks.commonM.toFixed(1)}m / ${eligibility.setbacks.rearM.toFixed(1)}m`,
      },
    ],
  });

  // 3. Deterministic Unit Caps & Coverage KPI Grid
  engine.drawSectionHeading({
    text: '2. Deterministic Dwelling & SSRU Unit Caps',
    color: brandPrimary,
    dividerColor,
    keepWithNextHeight: 80,
  });

  engine.drawMetricGrid({
    columns: 4,
    backgroundColor: panelBg,
    borderColor: panelBorder,
    labelColor: inkMuted,
    valueColor: inkDark,
    items: [
      {
        label: '2nd Dwelling',
        value: eligibility.maxSecondDwellingUnits > 0 ? 'Permitted (1)' : 'Not Eligible',
      },
      {
        label: '3rd Dwelling',
        value: eligibility.maxThirdDwellingUnits > 0 ? 'Permitted (1)' : 'Not Eligible',
      },
      {
        label: 'SSRU Unit Cap (8–12)',
        value: eligibility.eligible ? `Up to ${eligibility.ssruEffectiveUnitCap} Units` : 'Ineligible',
      },
      {
        label: 'Max Storeys',
        value: `${eligibility.maxStoreys} Storeys`,
      },
    ],
  });

  engine.drawParagraphs({
    text: eligibility.summary,
    color: inkDark,
    size: 9,
    bottomGap: 10,
  });

  // 4. PT1/PT2 Parking Waiver Provenance
  engine.drawSectionHeading({
    text: '3. PT1/PT2 Public Transport Parking Waiver Provenance',
    color: brandPrimary,
    dividerColor,
    keepWithNextHeight: 90,
  });

  engine.drawAlertBanner({
    title: parking.isManualOverride
      ? `Manual Parking Override Active: ${parking.effectiveZone} (Live Status: ${parking.liveZone})`
      : parking.coverageStatus === 'unknown'
        ? 'Live PT1/PT2 Overlay Unverified — Fail-Closed to Standard Parking'
        : `Verified CoCT Parking Area: ${parking.effectiveZone}`,
    body: [
      parking.advisoryNote,
      `SSRU Parking Required: ${parking.baysRequiredForSsru} bay(s) vs Standard Baseline ${parking.standardBaysBaseline} bay(s) (Bays Saved: ${parking.baysSaved}). 3-Dwelling Requirement: ${parking.baysRequiredForThreeDwellings} bay(s).`,
      `Provenance Source: ${parking.dataSource} • Retrieved: ${parking.retrievedAt.slice(0, 19)}Z`,
    ],
    backgroundColor: alertBg,
    borderColor: alertBorder,
    titleColor: alertInk,
    bodyColor: inkDark,
  });

  // 5. 0.0m Boundary Fire-Wall & Setback Checklist
  engine.drawSectionHeading({
    text: '4. 0.0m Boundary Fire-Wall & Setback Compliance Checklist',
    color: brandPrimary,
    dividerColor,
    keepWithNextHeight: 80,
  });

  engine.drawKeyValueRows({
    labelColor: inkDark,
    valueColor: inkMuted,
    labelColumnWidth: 165,
    size: 8.5,
    rows: firewallChecklist.map((item) => ({
      label: `[${item.status.toUpperCase()}] ${item.title}`,
      value: `${item.requirement} (${item.citation})`,
    })),
  });

  // 6. Matched Pre-Approved CoCT Building Plan Typologies
  engine.drawSectionHeading({
    text: '5. Matched CoCT Pre-Approved Building Plan Typologies',
    color: brandPrimary,
    dividerColor,
    keepWithNextHeight: 80,
  });

  const topTypologies = matchedTypologies.slice(0, 5);
  engine.drawKeyValueRows({
    labelColor: inkDark,
    valueColor: inkMuted,
    labelColumnWidth: 185,
    size: 8.5,
    rows: topTypologies.map((typ) => ({
      label: `${typ.fitsParcel ? '[FIT]' : '[REVIEW]'} ${typ.name} (${typ.coctPlanRef})`,
      value: `${typ.targetUnits} units • ${typ.storeys} storeys • ${typ.footprintSqm}m² footprint • Score ${typ.fitScore}/100 — ${typ.matchReason}`,
    })),
  });

  // 7. Development Charge (DC) Rebate Screening
  engine.drawSectionHeading({
    text: '6. Development Charge (DC) Rebate Eligibility & Citations',
    color: brandPrimary,
    dividerColor,
    keepWithNextHeight: 85,
  });

  engine.drawKeyValuePanel({
    backgroundColor: panelBg,
    borderColor: panelBorder,
    defaultLabelColor: inkMuted,
    defaultValueColor: inkDark,
    leftItems: [
      { label: 'DC Rebate Flag', value: dcRebate.eligible ? 'ELIGIBLE CANDIDATE' : 'STANDARD LEVY', valueBold: true },
      { label: 'Rebate Tier', value: formatRebateLabel(dcRebate.rebateTier) },
      { label: 'Indicative Relief', value: `${dcRebate.estimatedRebatePct}%` },
    ],
    rightItems: [
      { label: 'Assessment', value: dcRebate.summary },
      { label: 'Statutory Citations', value: dcRebate.citations.join(' | ') },
    ],
  });

  // 8. Statutory Disclaimers
  engine.drawSectionHeading({
    text: '7. Statutory Notices & Advisory Disclaimer',
    color: brandPrimary,
    dividerColor,
    keepWithNextHeight: 70,
  });

  engine.drawParagraphs({
    text: `${SSRU_ADVISORY_DISCLAIMER}\n\n${COCT_DMS_2015_STATUTORY_DISCLAIMER}`,
    color: inkMuted,
    size: 8.2,
    lineHeight: 11.5,
    bottomGap: 8,
  });

  engine.finalizeFooters({
    dividerColor,
    noticeText: 'Advisory SSRU Screening Only — Final approval & DC rebate confirmation rest with the City of Cape Town.',
    noticeColor: inkMuted,
    verificationText: `${resolvedBranding.displayName} • CoCT DMS 2015 SSRU Readiness Pack`,
    verificationColor: inkMuted,
    pageNumberColor: inkDark,
  });

  return pdfDoc.save();
}

export async function generateSsruReadinessPdf(
  input: SsruReadinessPdfInput
): Promise<void> {
  const branding = input.branding ?? (await fetchActiveTenantBranding().catch(() => null));
  const bytes = await buildSsruReadinessPdfBytes({
    ...input,
    branding,
  });

  const resolvedBranding =
    branding && 'primaryRgb' in branding ? branding : resolvePdfBranding(branding ?? null);
  const safeErf = (input.erfNumber || 'ERF').replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = buildBrandedFilename(
    resolvedBranding,
    `ERF_${safeErf}_SSRU_Readiness_Pack.pdf`
  );

  const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' });
  downloadBlob(blob, filename);
}
