/**
 * ============================================================
 * FILE: src/services/pdf/projectPreflightPdfBuilder.ts
 * PURPOSE:
 *   Deterministic A4 light-paper vector PDF builder for Project Due Diligence
 *   Publication Preflight Summaries (replacing raw window.print() in
 *   ProjectDetailPage.tsx).
 *
 * RESPONSIBILITIES:
 *   - Dynamically import pdf-lib so client bundles never eagerly pull vendor-pdf
 *   - Render a branded light-paper A4 header banner with tenant white-labeling
 *   - Render Project overview and linked parcel provenance (with explicit
 *     fallback labels when no parcel is linked)
 *   - Render the deterministic Publication Preflight Checklist with exact
 *     light-paper PASS / WARNING / REQUIRED status pills
 *   - Render persisted Statutory Findings table with explicit empty-state row
 *     when no statutory dossiers exist
 *   - Explicitly document field-photo evidence separation (uploaded, not verified)
 *   - Render standardized advisory footers on every page
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded PDF builder invoked on demand by ProjectDetailPage.tsx.
 *
 * KEY ELEMENTS:
 *   - ProjectPreflightPdfOptions
 *   - buildProjectPreflightPdfBytes(options): Promise<Uint8Array>
 *
 * DEPENDENCIES:
 *   - pdf-lib (dynamically imported inside buildProjectPreflightPdfBytes)
 *   - @/hooks/useProjects (LinkedProjectParcel, SavedProject)
 *   - @/lib/projectVerification (ProjectPreflightEvaluation, SpatialFindingsSummary)
 *   - @/services/branding/pdfBrandingAdapter (resolvePdfBranding)
 *   - @/services/branding/types (BrandingResolutionInput, ResolvedPdfBranding)
 *   - @/services/pdf/pdfLayoutPrimitives
 *
 * DATA FLOW:
 *   Input:  project, linkedParcel, preflight, findingsSummary, branding, generatedAt
 *   Output: Uint8Array containing deterministic A4 vector PDF bytes
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created lazy pdf-lib project preflight summary builder to
 *     replace window.print() in ProjectDetailPage.tsx.
 *
 * AI AGENT NOTES:
 *   - Keep pdf-lib dynamically imported inside buildProjectPreflightPdfBytes.
 *   - Handle empty findings or missing linked parcel with explicit fallback
 *     labels rather than blank pages.
 * ============================================================
 */

import type { LinkedProjectParcel, SavedProject } from '@/hooks/useProjects';
import type {
  PreflightCheckStatus,
  ProjectPreflightEvaluation,
  SpatialFindingsSummary,
} from '@/lib/projectVerification';
import { resolvePdfBranding } from '@/services/branding/pdfBrandingAdapter';
import type {
  BrandingResolutionInput,
  ResolvedPdfBranding,
} from '@/services/branding/types';
import {
  createPdfCursor,
  createPdfPalette,
  drawBrandedHeaderBanner,
  drawSectionHeading,
  drawStandardizedFooters,
  drawStatusPill,
  drawWrappedTable,
  ensurePageSpace,
  resolveStatusPillColors,
  sanitizePdfText,
  wrapPdfTextByWidth,
  type PdfStatusTone,
} from '@/services/pdf/pdfLayoutPrimitives';

export interface ProjectPreflightPdfOptions {
  project: Pick<SavedProject, 'id' | 'title' | 'description' | 'status' | 'updatedAt'>;
  linkedParcel: LinkedProjectParcel | null;
  preflight: ProjectPreflightEvaluation;
  findingsSummary: SpatialFindingsSummary;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  generatedAt?: Date | string;
}

function formatDateLabel(input?: Date | string | null): string {
  const date =
    input instanceof Date ? input : input ? new Date(input) : new Date();
  if (Number.isNaN(date.getTime())) {
    return String(input ?? '');
  }
  return date.toISOString().slice(0, 10);
}

function mapPreflightStatusToTone(status: PreflightCheckStatus): PdfStatusTone {
  switch (status) {
    case 'pass':
      return 'success';
    case 'warn':
      return 'warning';
    case 'fail':
    default:
      return 'error';
  }
}

function mapPreflightStatusToLabel(status: PreflightCheckStatus): string {
  switch (status) {
    case 'pass':
      return 'PASS';
    case 'warn':
      return 'WARNING';
    case 'fail':
    default:
      return 'REQUIRED';
  }
}

/**
 * Generates a deterministic A4 light-paper vector PDF for a Project Due Diligence
 * Publication Preflight Summary.
 */
export async function buildProjectPreflightPdfBytes(
  options: ProjectPreflightPdfOptions
): Promise<Uint8Array> {
  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const { project, linkedParcel, preflight, findingsSummary } = options;
  const resolvedBranding = resolvePdfBranding(options.branding ?? null);
  const palette = createPdfPalette(rgb, resolvedBranding);
  const generatedDate = formatDateLabel(options.generatedAt);
  const projectTitle = project.title?.trim() || 'Untitled Project';

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(
    sanitizePdfText(
      `${resolvedBranding.displayName} Project Due Diligence Preflight Summary - ${projectTitle}`
    )
  );
  pdfDoc.setAuthor(sanitizePdfText(resolvedBranding.displayName));
  pdfDoc.setSubject(sanitizePdfText(`Project Preflight Summary (${project.id})`));
  pdfDoc.setCreator(sanitizePdfText(resolvedBranding.displayName));

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const cursor = createPdfCursor({
    pdfDoc,
    fontRegular,
    fontBold,
    palette,
    rgb,
  });

  await drawBrandedHeaderBanner(cursor, {
    branding: resolvedBranding,
    title: `${resolvedBranding.displayName.toUpperCase()} — DUE DILIGENCE PREFLIGHT SUMMARY`,
    subtitle: `Project: ${projectTitle}`,
    rightLines: [
      {
        text: preflight.isReadyForPrint ? 'PREFLIGHT READY' : 'PREFLIGHT INCOMPLETE',
        bold: true,
      },
      {
        text: `${preflight.passedRequiredCount}/${preflight.totalRequiredCount} Required Checks Passed · ${generatedDate}`,
      },
    ],
  });

  // Readiness Banner
  const readinessTone: PdfStatusTone = preflight.isReadyForPrint ? 'success' : 'warning';
  const readinessColors = resolveStatusPillColors(palette, readinessTone);
  const readinessCopy = preflight.isReadyForPrint
    ? 'This project has a live-cadastre linked parcel and persisted statutory dossier records ready for review. Uploaded field photos remain segregated as unverified.'
    : 'One or more required preflight checks remain incomplete. Complete the required items below before publication.';
  const readinessLines = wrapPdfTextByWidth(
    readinessCopy,
    cursor.fontRegular,
    8.1,
    cursor.contentWidth - 20
  );
  const bannerHeight = 28 + readinessLines.length * 11;
  ensurePageSpace(cursor, bannerHeight + 10);

  const bannerBottomY = cursor.y - bannerHeight;
  cursor.page.drawRectangle({
    x: cursor.marginX,
    y: bannerBottomY,
    width: cursor.contentWidth,
    height: bannerHeight,
    color: readinessColors.bg,
    borderColor: readinessColors.border,
    borderWidth: 0.7,
  });

  drawStatusPill(cursor.page, cursor.fontBold, palette, {
    x: cursor.marginX + 10,
    y: cursor.y - 20,
    label: preflight.isReadyForPrint ? 'PREFLIGHT PASSED' : 'ACTION REQUIRED',
    tone: readinessTone,
  });

  readinessLines.forEach((line, idx) => {
    cursor.page.drawText(line, {
      x: cursor.marginX + 10,
      y: cursor.y - 34 - idx * 11,
      size: 8.1,
      font: cursor.fontRegular,
      color: readinessColors.text,
    });
  });

  cursor.y = bannerBottomY - 14;

  // 1. Project & Linked Parcel Provenance
  drawSectionHeading(
    cursor,
    '1. PROJECT & LINKED PARCEL PROVENANCE',
    'Authoritative project record and linked cadastral parcel binding'
  );

  drawWrappedTable(
    cursor,
    [
      { header: 'Field', width: 160 },
      { header: 'Value', width: cursor.contentWidth - 160 },
    ],
    [
      { cells: [{ text: 'Project Title', bold: true }, projectTitle] },
      { cells: [{ text: 'Project ID', bold: true }, project.id || 'Unavailable'] },
      {
        cells: [
          { text: 'Project Status', bold: true },
          project.status ? String(project.status) : 'Active',
        ],
      },
      {
        cells: [
          { text: 'Description', bold: true },
          project.description?.trim() || 'No project description provided.',
        ],
      },
      {
        cells: [
          { text: 'Linked Parcel', bold: true },
          linkedParcel
            ? `Erf ${linkedParcel.erfNumber} · ${linkedParcel.suburb} (Parcel ID: ${linkedParcel.parcelId})`
            : 'No parcel linked to this project.',
        ],
      },
      {
        cells: [
          { text: 'Parcel Source', bold: true },
          linkedParcel
            ? `${linkedParcel.source} (linked ${formatDateLabel(linkedParcel.linkedAt)})`
            : 'Unavailable',
        ],
      },
      {
        cells: [
          { text: 'Uploaded Field Photos', bold: true },
          preflight.unverifiedPhotoCount > 0
            ? `${preflight.unverifiedPhotoCount} uploaded file(s) — segregated as unverified field evidence`
            : '0 uploaded field photos',
        ],
      },
    ]
  );

  // 2. Deterministic Preflight Checklist
  drawSectionHeading(
    cursor,
    '2. DETERMINISTIC PREFLIGHT CHECKLIST',
    `${preflight.passedRequiredCount} of ${preflight.totalRequiredCount} required checks passed`
  );

  const checklistRows =
    preflight.checks.length > 0
      ? preflight.checks.map((check) => ({
          cells: [
            { text: check.label, bold: true },
            {
              text: mapPreflightStatusToLabel(check.status),
              pillTone: mapPreflightStatusToTone(check.status),
            },
            check.detail,
          ],
        }))
      : [
          {
            cells: [
              { text: 'No checks', muted: true },
              { text: 'UNAVAILABLE', pillTone: 'neutral' as PdfStatusTone },
              { text: 'No preflight checks were provided.', muted: true },
            ],
          },
        ];

  drawWrappedTable(
    cursor,
    [
      { header: 'Check', width: 145 },
      { header: 'Status', width: 78, align: 'center' },
      { header: 'Verification Detail', width: cursor.contentWidth - 223 },
    ],
    checklistRows
  );

  // 3. Persisted Statutory Findings
  drawSectionHeading(
    cursor,
    '3. PERSISTED STATUTORY FINDINGS',
    `${findingsSummary.totalCount} persisted dossier(s) · ${findingsSummary.matchingLinkedParcelCount} matching linked parcel · ${findingsSummary.liveCadastreCount} live cadastre`
  );

  const findingsRows =
    findingsSummary.findings.length > 0
      ? findingsSummary.findings.map((finding) => ({
          cells: [
            { text: `${finding.title} (${finding.dossierType.replace('_', ' ')} v${finding.version})`, bold: true },
            {
              text: finding.matchesLinkedParcel ? 'MATCHED' : `ERF ${finding.erfNumber}`,
              pillTone: (finding.matchesLinkedParcel ? 'success' : 'warning') as PdfStatusTone,
            },
            `Parcel: ${finding.parcelSource} · Heritage: ${finding.heritageSource ?? 'none'} · Retrieved: ${formatDateLabel(finding.retrievedAt)}`,
          ],
        }))
      : [
          {
            cells: [
              { text: 'No findings recorded', muted: true },
              { text: 'NONE', pillTone: 'neutral' as PdfStatusTone },
              {
                text: 'No persisted statutory dossiers recorded for this project.',
                muted: true,
              },
            ],
          },
        ];

  drawWrappedTable(
    cursor,
    [
      { header: 'Statutory Dossier', width: 175 },
      { header: 'Parcel Match', width: 82, align: 'center' },
      { header: 'Provenance & Retrieval', width: cursor.contentWidth - 257 },
    ],
    findingsRows
  );

  drawStandardizedFooters(pdfDoc, {
    fontRegular,
    fontBold,
    palette,
    statutoryNotice:
      'Due diligence preflight summary prepared from persisted project records. Uploaded field photos are segregated as unverified and excluded from statutory claims.',
    secondaryLine: `${resolvedBranding.displayName} · Project Preflight Summary · ${generatedDate}`,
    customDisclaimer: resolvedBranding.customDisclaimer,
  });

  return pdfDoc.save();
}
