/**
 * ============================================================
 * FILE: src/components/partners/WhiteLabelDossierPreview.tsx
 * PURPOSE:
 *   Interactive, purely client-side white-label PDF dossier preview widget
 *   for /partners and /partners/* pages. Allows prospective B2B buyers to
 *   type an agency name, choose an accent preset, toggle CapeWise vs
 *   Enterprise white-label mode, and inspect the live contrast-safe PDF
 *   header and branded export filename without calling server endpoints.
 *
 * RESPONSIBILITIES:
 *   - Reuse resolvePdfBranding, THEME_ACCENT_HEX_MAP, buildBrandedFilename,
 *     and computeContrastRatio from src/services/branding/pdfBrandingAdapter.ts
 *   - Export buildWhiteLabelPreviewState pure helper for deterministic testing
 *   - Render accessible >=44px controls with semantic design tokens only
 *   - Render SAMPLE_SEA_POINT_PDF_HREF and getPopiaWarrantyNotice() beside
 *     the live preview surface
 *
 * ARCHITECTURE ROLE:
 *   Public partner showcase component mounted on PartnersHubPage and
 *   PartnerVerticalLayout. Never mutates or calls PUT /api/tenants/branding.
 *
 * KEY ELEMENTS:
 *   - buildWhiteLabelPreviewState (pure helper)
 *   - WhiteLabelDossierPreview (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react (useId, useMemo, useState)
 *   - react-router (Link)
 *   - lucide-react (FileDown, Shield, ShieldCheck, Sparkles, Check)
 *   - @/services/branding/pdfBrandingAdapter
 *   - @/components/commercial/DossierTierComparisonTable
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial client-side white-label dossier preview widget.
 * ============================================================
 */

import React, { useId, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { FileDown, Shield, ShieldCheck, Sparkles, Check } from 'lucide-react';
import {
  THEME_ACCENT_HEX_MAP,
  buildBrandedFilename,
  computeContrastRatio,
  resolvePdfBranding,
} from '@/services/branding/pdfBrandingAdapter';
import type { BrandingResolvedColors, ResolvedPdfBranding } from '@/services/branding/types';
import {
  SAMPLE_SEA_POINT_PDF_HREF,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';

export type AccentPresetKey = keyof typeof THEME_ACCENT_HEX_MAP;

export const ACCENT_PRESET_OPTIONS: ReadonlyArray<{
  key: string;
  label: string;
  hex: string;
}> = [
  { key: 'indigo', label: 'Ocean Blue', hex: THEME_ACCENT_HEX_MAP.indigo },
  { key: 'teal', label: 'Coastal Teal', hex: THEME_ACCENT_HEX_MAP.teal },
  { key: 'emerald', label: 'Fynbos Emerald', hex: THEME_ACCENT_HEX_MAP.emerald },
  { key: 'slate', label: 'Executive Slate', hex: THEME_ACCENT_HEX_MAP.slate },
];

export interface WhiteLabelPreviewInput {
  agencyName: string;
  accentPreset: string;
  whiteLabelMode: boolean;
  sampleSuffix: string;
  defaultFilename: string;
}

export interface WhiteLabelPreviewState {
  resolved: ResolvedPdfBranding;
  filename: string;
  headerBgCss: string;
  headerTextCss: string;
  headerSubtextCss: string;
  headerContrastRatio: number;
}

function rgbRatioToCss(rgb: BrandingResolvedColors): string {
  const r = Math.round(Math.max(0, Math.min(1, rgb.r)) * 255);
  const g = Math.round(Math.max(0, Math.min(1, rgb.g)) * 255);
  const b = Math.round(Math.max(0, Math.min(1, rgb.b)) * 255);
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Pure client-side preview state resolver delegating directly to
 * pdfBrandingAdapter helpers so the public preview matches Enterprise
 * PDF export branding and WCAG 2.1 AA header ink contrast.
 */
export function buildWhiteLabelPreviewState(
  input: WhiteLabelPreviewInput
): WhiteLabelPreviewState {
  const resolved = resolvePdfBranding(
    {
      agencyName: input.agencyName,
      themeAccent: input.accentPreset,
      whiteLabeling: input.whiteLabelMode,
    },
    { enterpriseEligible: input.whiteLabelMode }
  );

  const filename = buildBrandedFilename(resolved, input.sampleSuffix, {
    defaultFilename: input.defaultFilename,
  });

  const headerContrastRatio = computeContrastRatio(resolved.headerTextRgb, resolved.primaryRgb);

  return {
    resolved,
    filename,
    headerBgCss: resolved.primaryColorHex,
    headerTextCss: rgbRatioToCss(resolved.headerTextRgb),
    headerSubtextCss: rgbRatioToCss(resolved.headerSubtextRgb),
    headerContrastRatio,
  };
}

export interface WhiteLabelDossierPreviewProps {
  defaultAgencyName?: string;
  defaultAccent?: string;
  sampleSuffix?: string;
  defaultFilename?: string;
  documentLabel?: string;
  pilotHref?: string;
}

export const WhiteLabelDossierPreview: React.FC<WhiteLabelDossierPreviewProps> = ({
  defaultAgencyName = 'Atlantic Seaboard Realty',
  defaultAccent = 'indigo',
  sampleSuffix = 'Erf_1042_Sea_Point_Dossier.pdf',
  defaultFilename = 'CapeWise_Erf_1042_Sea_Point_Dossier.pdf',
  documentLabel = 'Property Due Diligence Dossier',
  pilotHref = '/pilot?intent=white_label_enterprise&source=white_label_preview',
}) => {
  const agencyInputId = useId();
  const [agencyName, setAgencyName] = useState(defaultAgencyName);
  const [accentPreset, setAccentPreset] = useState(defaultAccent);
  const [whiteLabelMode, setWhiteLabelMode] = useState(true);

  const preview = useMemo(
    () =>
      buildWhiteLabelPreviewState({
        agencyName,
        accentPreset,
        whiteLabelMode,
        sampleSuffix,
        defaultFilename,
      }),
    [agencyName, accentPreset, whiteLabelMode, sampleSuffix, defaultFilename]
  );

  const contrastFormatted = preview.headerContrastRatio.toFixed(2);
  const effectiveWhiteLabel = preview.resolved.isWhiteLabeled;

  return (
    <section
      aria-labelledby="white-label-preview-heading"
      className="rounded-3xl border border-surface-800 bg-surface-900/80 p-6 sm:p-8 shadow-2xl"
    >
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-primary-300">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Interactive White-Label Preview
          </p>
          <h2
            id="white-label-preview-heading"
            className="mt-1 font-display text-2xl font-bold text-surface-50 sm:text-3xl"
          >
            Preview your firm&apos;s branded PDF header
          </h2>
          <p className="mt-1.5 max-w-2xl text-sm text-surface-300 leading-relaxed">
            Test how Enterprise white-label exports adapt your firm name, accent preset, contrast-safe
            header text, and download filename. This preview runs locally in your browser without
            saving any settings.
          </p>
        </div>
        <span className="rounded-full border border-primary-500/40 bg-primary-500/10 px-3 py-1 font-mono text-xs font-semibold text-primary-300">
          Enterprise Tier Feature
        </span>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-start">
        {/* Controls Column */}
        <div className="lg:col-span-5 space-y-5">
          {/* Mode Toggle */}
          <div className="space-y-2">
            <span className="block text-xs font-bold uppercase tracking-wider text-surface-200">
              Branding Mode
            </span>
            <div
              role="group"
              aria-label="Branding mode selector"
              className="grid grid-cols-2 gap-2 rounded-xl border border-surface-800 bg-canvas p-1.5"
            >
              <button
                type="button"
                aria-pressed={!whiteLabelMode}
                onClick={() => setWhiteLabelMode(false)}
                className={`min-h-[44px] rounded-lg px-3 py-2 text-xs font-bold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                  !whiteLabelMode
                    ? 'bg-primary-600 text-surface-50'
                    : 'text-surface-200 hover:bg-surface-800 hover:text-surface-50'
                }`}
              >
                CapeWise Standard
              </button>
              <button
                type="button"
                aria-pressed={whiteLabelMode}
                onClick={() => setWhiteLabelMode(true)}
                className={`min-h-[44px] rounded-lg px-3 py-2 text-xs font-bold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                  whiteLabelMode
                    ? 'bg-primary-600 text-surface-50'
                    : 'text-surface-200 hover:bg-surface-800 hover:text-surface-50'
                }`}
              >
                Enterprise White-Label
              </button>
            </div>
          </div>

          {/* Agency Name Input */}
          <div className="space-y-2">
            <label
              htmlFor={agencyInputId}
              className="block text-xs font-bold uppercase tracking-wider text-surface-200"
            >
              Firm or Agency Name
            </label>
            <input
              id={agencyInputId}
              type="text"
              maxLength={80}
              value={agencyName}
              onChange={(event) => setAgencyName(event.target.value)}
              placeholder="Enter your brokerage or practice name"
              className="w-full min-h-[44px] rounded-xl border border-border-control bg-canvas px-3.5 text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
            {whiteLabelMode && agencyName.trim().length === 0 && (
              <p className="text-xs text-surface-300">
                Enter a firm name to preview white-label branding; blank names fall back to CapeWise
                standard branding.
              </p>
            )}
          </div>

          {/* Accent Preset Selector */}
          <fieldset className="space-y-2">
            <legend className="text-xs font-bold uppercase tracking-wider text-surface-200">
              Accent Colour Preset
            </legend>
            <div className="grid grid-cols-2 gap-2">
              {ACCENT_PRESET_OPTIONS.map((option) => {
                const isSelected = accentPreset === option.key;
                return (
                  <button
                    key={option.key}
                    type="button"
                    aria-pressed={isSelected}
                    disabled={!whiteLabelMode}
                    onClick={() => setAccentPreset(option.key)}
                    className={`flex min-h-[44px] items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      !whiteLabelMode
                        ? 'cursor-not-allowed border-surface-800 bg-canvas/60 text-surface-400 opacity-60'
                        : isSelected
                          ? 'cursor-pointer border-primary-500 bg-primary-500/15 text-surface-50'
                          : 'cursor-pointer border-surface-700 bg-canvas text-surface-200 hover:border-surface-600'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <span
                        className="h-3.5 w-3.5 shrink-0 rounded-full border border-surface-50/30"
                        style={{ backgroundColor: option.hex }}
                        aria-hidden="true"
                      />
                      <span className="truncate">{option.label}</span>
                    </span>
                    {isSelected && whiteLabelMode && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-primary-300" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* Action links */}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link
              to={pilotHref}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-primary-600 px-4 py-2.5 text-xs font-bold text-surface-50 transition-colors hover:bg-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Enquire about Enterprise branding
            </Link>
            <a
              href={SAMPLE_SEA_POINT_PDF_HREF}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-surface-700 bg-canvas px-4 py-2.5 text-xs font-semibold text-surface-100 transition-colors hover:border-primary-500/60 hover:text-surface-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <FileDown className="h-4 w-4 shrink-0 text-primary-400" aria-hidden="true" />
              <span>View Sample PDF (Sea Point)</span>
            </a>
          </div>
        </div>

        {/* Live PDF Header Preview Column */}
        <div className="lg:col-span-7 space-y-4">
          <div
            data-testid="white-label-pdf-preview"
            className="overflow-hidden rounded-2xl border border-surface-700 bg-canvas shadow-xl"
          >
            {/* Dynamic PDF Cover Header Banner */}
            <div
              data-testid="white-label-preview-banner"
              className="p-5 sm:p-6 transition-colors"
              style={{
                backgroundColor: preview.headerBgCss,
                color: preview.headerTextCss,
              }}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    data-testid="white-label-badge"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border font-display text-sm font-extrabold tracking-wider"
                    style={{
                      borderColor: preview.headerSubtextCss,
                      color: preview.headerTextCss,
                    }}
                  >
                    {preview.resolved.badgeText}
                  </div>
                  <div className="min-w-0">
                    <p
                      data-testid="white-label-display-name"
                      className="truncate font-display text-base font-extrabold tracking-wide sm:text-lg"
                      style={{ color: preview.headerTextCss }}
                    >
                      {preview.resolved.displayNameUpper}
                    </p>
                    <p
                      className="mt-0.5 text-xs font-medium"
                      style={{ color: preview.headerSubtextCss }}
                    >
                      {documentLabel} · City of Cape Town Advisory Pack
                    </p>
                  </div>
                </div>
                <span
                  className="shrink-0 rounded-full border px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-wider"
                  style={{
                    borderColor: preview.headerSubtextCss,
                    color: preview.headerTextCss,
                  }}
                >
                  {effectiveWhiteLabel ? 'White-Label' : 'Standard'}
                </span>
              </div>
            </div>

            {/* Mock Dossier Metadata Strip */}
            <div className="space-y-4 p-5 sm:p-6">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-surface-800 bg-surface-900/70 p-3">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-surface-400">
                    Sample Parcel
                  </p>
                  <p className="mt-1 font-mono text-xs font-bold text-surface-100">
                    Erf 1042 · Sea Point
                  </p>
                </div>
                <div className="rounded-xl border border-surface-800 bg-surface-900/70 p-3">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-surface-400">
                    Header Contrast
                  </p>
                  <p
                    data-testid="white-label-contrast-ratio"
                    className="mt-1 font-mono text-xs font-bold text-state-success"
                  >
                    {contrastFormatted}:1 WCAG AA
                  </p>
                </div>
                <div className="rounded-xl border border-surface-800 bg-surface-900/70 p-3">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-surface-400">
                    Verification Seal
                  </p>
                  <Link
                    to="/verify"
                    className="mt-1 inline-flex items-center gap-1 font-mono text-xs font-bold text-primary-300 underline decoration-primary-400/50 underline-offset-2 hover:text-primary-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    /verify lookup
                  </Link>
                </div>
              </div>

              {/* Branded Filename Readout */}
              <div className="rounded-xl border border-surface-800 bg-surface-900/90 p-3.5">
                <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-surface-400">
                  Generated Export Filename
                </p>
                <p
                  data-testid="white-label-filename"
                  className="mt-1 break-all font-mono text-xs font-semibold text-primary-300"
                >
                  {preview.filename}
                </p>
              </div>
            </div>
          </div>

          {/* Mandatory WD-STAT-01 POPIA Warranty Notice */}
          <p
            data-testid="white-label-popia-notice"
            className="flex items-start gap-2 rounded-xl border border-surface-800 bg-canvas/70 p-3.5 text-xs leading-relaxed text-surface-300"
          >
            <Shield className="mt-0.5 h-4 w-4 shrink-0 text-primary-400" aria-hidden="true" />
            <span>{getPopiaWarrantyNotice()}</span>
          </p>
        </div>
      </div>
    </section>
  );
};
