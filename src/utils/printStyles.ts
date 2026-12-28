/**
 * ============================================================
 * FILE: src/utils/printStyles.ts
 * PURPOSE:
 *   Canonical A4 print pageStyle definitions for react-to-print workflows
 *   across PropertyPDFReport, DealMemoPDFReport, and FeasibilityDossierExportModal.
 *
 * RESPONSIBILITIES:
 *   - Provide explicit A4 @page defaults (size and paper margins) that
 *     override react-to-print's default zero-margin pageStyle
 *   - Force light-mode surface, semantic role, and status tokens in
 *     @media print even when html.dark is active in the parent workspace
 *   - Enable print-color-adjust: exact / -webkit-print-color-adjust: exact
 *     so badges, callouts, valuation cards, and branded headers keep fills
 *   - Optionally inject a fixed diagonal advisory watermark for unentitled
 *     feasibility dossier print previews
 *
 * ARCHITECTURE ROLE:
 *   Shared print utility consumed by ParcelPrintReportController,
 *   DealDossierDrawer, and FeasibilityDossierExportModal.
 *
 * KEY ELEMENTS:
 *   - buildA4PrintPageStyle(options?: { watermarkText?: string }): string
 *   - A4_PRINT_PAGE_STYLE: string
 *
 * DEPENDENCIES:
 *   - None (pure CSS string builder)
 *
 * DATA FLOW:
 *   Input: optional watermarkText string
 *   Output: CSS string passed to useReactToPrint({ pageStyle })
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created shared A4 print pageStyle helper with forced
 *     light-mode token resets and optional advisory preview watermark.
 * ============================================================
 */

export interface A4PrintPageStyleOptions {
  /** Optional diagonal print-only watermark text (omitted when undefined/empty). */
  watermarkText?: string;
}

function escapeCssString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
}

/**
 * Builds an explicit A4 `pageStyle` string for `useReactToPrint`.
 * Overrides `react-to-print`'s default `margin: 0` rule, enforces light-mode
 * surface/semantic/status tokens on paper, and preserves background fills.
 */
export function buildA4PrintPageStyle(options: A4PrintPageStyleOptions = {}): string {
  const watermarkText = options.watermarkText?.trim();
  const watermarkCss = watermarkText
    ? `
    body::before {
      content: "${escapeCssString(watermarkText)}";
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%) rotate(-45deg);
      font-size: 42px;
      font-weight: 900;
      color: rgba(15, 23, 42, 0.09);
      pointer-events: none;
      z-index: 9999;
      white-space: nowrap;
    }`
    : '';

  return `
  @page {
    size: A4 portrait;
    margin: 12mm;
  }

  @media print {
    :root,
    html,
    html.dark,
    .dark {
      color-scheme: light !important;
      --surface-50: #F8FAFC;
      --surface-100: #F1F5F9;
      --surface-200: #E2E8F0;
      --surface-300: #CBD5E1;
      --surface-400: #94A3B8;
      --surface-500: #64748B;
      --surface-600: #475569;
      --surface-700: #334155;
      --surface-800: #1E293B;
      --surface-900: #0F172A;
      --color-surface-50: #F8FAFC;
      --color-surface-100: #F1F5F9;
      --color-surface-200: #E2E8F0;
      --color-surface-300: #CBD5E1;
      --color-surface-400: #94A3B8;
      --color-surface-500: #64748B;
      --color-surface-600: #475569;
      --color-surface-700: #334155;
      --color-surface-800: #1E293B;
      --color-surface-900: #0F172A;
      --bg-canvas: #FFFFFF;
      --bg-elevated: #FFFFFF;
      --bg-muted: #F1F5F9;
      --bg-inverse: #0F172A;
      --bg-primary: #004E73;
      --bg-primary-hover: #0369A1;
      --fg-primary: #0F172A;
      --fg-secondary: #475569;
      --fg-inverse: #F8FAFC;
      --fg-on-primary: #FFFFFF;
      --fg-placeholder: #5A677A;
      --border-default: #CBD5E1;
      --border-control: #64748B;
      --color-canvas: #FFFFFF;
      --color-elevated: #FFFFFF;
      --color-muted: #F1F5F9;
      --color-inverse: #0F172A;
      --color-primary-fill: #004E73;
      --color-primary-fill-hover: #0369A1;
      --color-fg-primary: #0F172A;
      --color-fg-secondary: #475569;
      --color-fg-inverse: #F8FAFC;
      --color-fg-on-primary: #FFFFFF;
      --color-fg-placeholder: #5A677A;
      --color-border-default: #CBD5E1;
      --color-border-control: #64748B;
      --color-primary-500: #006699;
      --color-primary-600: #004e73;
      --state-success: #15803d;
      --state-success-bg: #f0fdf4;
      --state-success-border: #bbf7d0;
      --state-success-solid: #15803d;
      --state-success-on-solid: #FFFFFF;
      --state-warning: #9b5e07;
      --state-warning-bg: #fffbeb;
      --state-warning-border: #fde68a;
      --state-warning-solid: #9b5e07;
      --state-warning-on-solid: #FFFFFF;
      --state-error: #b91c1c;
      --state-error-bg: #fef2f2;
      --state-error-border: #fecaca;
      --state-error-solid: #b91c1c;
      --state-error-on-solid: #FFFFFF;
      --state-info: #0369a1;
      --state-info-bg: #f0f9ff;
      --state-info-border: #bae6fd;
      --state-info-solid: #0369a1;
      --state-info-on-solid: #FFFFFF;
      --color-state-success: #15803d;
      --color-state-success-bg: #f0fdf4;
      --color-state-success-border: #bbf7d0;
      --color-state-success-solid: #15803d;
      --color-state-success-on-solid: #FFFFFF;
      --color-state-warning: #9b5e07;
      --color-state-warning-bg: #fffbeb;
      --color-state-warning-border: #fde68a;
      --color-state-warning-solid: #9b5e07;
      --color-state-warning-on-solid: #FFFFFF;
      --color-state-error: #b91c1c;
      --color-state-error-bg: #fef2f2;
      --color-state-error-border: #fecaca;
      --color-state-error-solid: #b91c1c;
      --color-state-error-on-solid: #FFFFFF;
      --color-state-info: #0369a1;
      --color-state-info-bg: #f0f9ff;
      --color-state-info-border: #bae6fd;
      --color-state-info-solid: #0369a1;
      --color-state-info-on-solid: #FFFFFF;
    }

    html,
    body {
      margin: 0;
      padding: 0;
      background: #ffffff !important;
      background-color: #ffffff !important;
      color: #0f172a !important;
      print-color-adjust: exact;
      -webkit-print-color-adjust: exact;
    }

    *,
    *::before,
    *::after {
      print-color-adjust: exact;
      -webkit-print-color-adjust: exact;
    }${watermarkCss}
  }
`;
}

/** Standard A4 portrait print style for institutional property reports and deal memos. */
export const A4_PRINT_PAGE_STYLE = buildA4PrintPageStyle();
