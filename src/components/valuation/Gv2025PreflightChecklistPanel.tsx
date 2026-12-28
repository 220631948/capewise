/**
 * ============================================================
 * FILE: src/components/valuation/Gv2025PreflightChecklistPanel.tsx
 * PURPOSE:
 *   Interactive GV2025 pre-flight readiness panel that validates
 *   comparable sale dates against the 1 July 2024 to 1 July 2025
 *   valuation window, verifies objector completeness and statutory
 *   grounds, and guides City of Cape Town e-Services filing steps
 *   before PDF synthesis.
 *
 * RESPONSIBILITIES:
 *   - Validate selected comparables against GV2025 1 July 2025 date window
 *   - Surface clear warnings when selected comparables fall outside
 *     1 July 2024 – 1 July 2025 or when required checklist items are unchecked
 *   - Reflect Form A, Form B, or Form C selection and agricultural gate status
 *   - Provide an interactive City of Cape Town e-Services submission guide
 *     (advisory only; no direct API submission)
 *
 * ARCHITECTURE ROLE:
 *   Shared valuation UI component consumed by ValuationAppealsPage and
 *   ValuationAppealStudioDrawer.
 *
 * KEY ELEMENTS:
 *   - GV2025_FILING_CHECKLIST_ITEMS
 *   - buildGv2025PreflightSummary
 *   - Gv2025PreflightChecklistPanel
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/services/valuationAppealService (ValuationAppealService)
 *   - @/types/valuationAppeal
 *
 * DATA FLOW:
 *   Input: formType, formCSubCategory, isAgriculturalGated, objectorComplete,
 *          selectedGroundsCount, comparables, checkedItemIds, onToggleItem
 *   Output: Pre-flight readiness status, warnings, interactive checklist
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for guided GV2025 objection workflow.
 *
 * AI AGENT NOTES:
 *   - Keep copy plain and WCAG-compliant; avoid governance markers or surface-950.
 * ============================================================
 */

import React, { useMemo } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardCheck, ExternalLink } from 'lucide-react';
import {
  GV2025_VALUATION_DATE,
  ValuationAppealService,
} from '@/services/valuationAppealService';
import type {
  ComparableAppealEvidence,
  FormCSubCategory,
  Gv2025PreflightSummary,
  MpraObjectionFormType,
} from '@/types/valuationAppeal';

export interface Gv2025ChecklistItem {
  id: string;
  label: string;
  detail: string;
}

export const GV2025_FILING_CHECKLIST_ITEMS: readonly Gv2025ChecklistItem[] = [
  {
    id: 'verify-gv2025-notice',
    label: 'Confirmed GV2025 Valuation Notice & Erf / Unit Particulars',
    detail: 'Verify erf number, allotment area, and certified market value match your official City of Cape Town GV2025 notice.',
  },
  {
    id: 'verify-comparables-window',
    label: 'Verified Comparable Sales Within 1 July 2024 – 1 July 2025 Window',
    detail: 'Confirm attached Deeds Office sales occurred within 12 months of the 1 July 2025 valuation date.',
  },
  {
    id: 'verify-authority-docs',
    label: 'Prepared Supporting Title Deed / Power of Attorney (If Applicable)',
    detail: 'Authorized representatives must attach a signed Power of Attorney or company resolution alongside the objection.',
  },
  {
    id: 'verify-eservices-route',
    label: 'Ready to Lodge via City of Cape Town e-Services Portal',
    detail: 'Upload the signed MPRA PDF and annexures at eservices.capetown.gov.za before the published GV2025 closing date.',
  },
] as const;

export function getFormDisplayLabel(
  formType: MpraObjectionFormType,
  formCSubCategory?: FormCSubCategory | null
): string {
  if (formType === 'FORM_B_COMMERCIAL') return 'Form B (Commercial / Non-Residential)';
  if (formType === 'FORM_C_AGRICULTURAL_SECTIONAL') {
    if (formCSubCategory === 'AGRICULTURAL') return 'Form C (Agricultural Holding)';
    return 'Form C (Sectional Title)';
  }
  return 'Form A (Residential Full Title)';
}

export function buildGv2025PreflightSummary(params: {
  formType: MpraObjectionFormType;
  formCSubCategory: FormCSubCategory | null;
  isAgriculturalGated: boolean;
  objectorComplete: boolean;
  groundsCount: number;
  comparables: ComparableAppealEvidence[];
  checkedChecklistIds: string[];
}): Gv2025PreflightSummary {
  const compValidation = ValuationAppealService.validateComparableWindow(
    params.comparables,
    GV2025_VALUATION_DATE
  );
  const checklistTotalCount = GV2025_FILING_CHECKLIST_ITEMS.length;
  const checklistCompletedCount = GV2025_FILING_CHECKLIST_ITEMS.filter((item) =>
    params.checkedChecklistIds.includes(item.id)
  ).length;

  const hasBlockersOrWarnings =
    !params.objectorComplete ||
    params.groundsCount === 0 ||
    compValidation.hasWarnings ||
    checklistCompletedCount < checklistTotalCount ||
    params.isAgriculturalGated;

  return {
    formType: params.formType,
    formCSubCategory: params.formCSubCategory,
    isAgriculturalGated: params.isAgriculturalGated,
    objectorComplete: params.objectorComplete,
    groundsCount: params.groundsCount,
    selectedComparablesCount: compValidation.totalSelected,
    validWindowComparablesCount: compValidation.validSelectedCount,
    outOfWindowComparablesCount: compValidation.outOfWindowIds.length,
    checklistCompletedCount,
    checklistTotalCount,
    filingChannel: 'City of Cape Town e-Services (eservices.capetown.gov.za)',
    readinessStatus: hasBlockersOrWarnings ? 'WARNINGS_PRESENT' : 'READY',
  };
}

interface Gv2025PreflightChecklistPanelProps {
  formType: MpraObjectionFormType;
  formCSubCategory: FormCSubCategory | null;
  isAgriculturalGated: boolean;
  objectorComplete: boolean;
  groundsCount: number;
  comparables: ComparableAppealEvidence[];
  checkedChecklistIds: string[];
  onToggleChecklistItem: (itemId: string) => void;
  density?: 'standard' | 'compact';
}

export const Gv2025PreflightChecklistPanel: React.FC<Gv2025PreflightChecklistPanelProps> = ({
  formType,
  formCSubCategory,
  isAgriculturalGated,
  objectorComplete,
  groundsCount,
  comparables,
  checkedChecklistIds,
  onToggleChecklistItem,
  density = 'standard',
}) => {
  const compValidation = useMemo(
    () => ValuationAppealService.validateComparableWindow(comparables, GV2025_VALUATION_DATE),
    [comparables]
  );

  const checklistCompletedCount = GV2025_FILING_CHECKLIST_ITEMS.filter((item) =>
    checkedChecklistIds.includes(item.id)
  ).length;
  const uncheckedCount = GV2025_FILING_CHECKLIST_ITEMS.length - checklistCompletedCount;

  const warnings: string[] = [];
  if (!objectorComplete) {
    warnings.push('Objector particulars are incomplete; complete all required Section 49 fields.');
  }
  if (groundsCount === 0) {
    warnings.push('Select at least one statutory ground of objection under MPRA Section 49.');
  }
  warnings.push(...compValidation.warnings);
  if (uncheckedCount > 0) {
    warnings.push(
      `${uncheckedCount} GV2025 filing checklist item${uncheckedCount === 1 ? '' : 's'} remain unchecked.`
    );
  }
  if (isAgriculturalGated) {
    warnings.push('Agricultural Form C tariff calculation is pending verification; PDF will omit unverified rates.');
  }

  const isReady = warnings.length === 0;
  const isCompact = density === 'compact';

  return (
    <div
      role="region"
      aria-label="GV2025 Pre-Flight Readiness Checklist"
      className={`rounded-xl border border-border-default bg-surface-100/60 space-y-3 ${
        isCompact ? 'p-3 text-[11px]' : 'p-4 text-xs'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ClipboardCheck className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
          <h3 className="font-semibold text-fg-primary">
            GV2025 Pre-Flight Readiness &amp; CoCT Filing Check
          </h3>
        </div>
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
            isReady
              ? 'bg-state-success-bg text-state-success'
              : 'bg-state-warning-bg text-state-warning'
          }`}
        >
          {isReady ? (
            <>
              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              Ready for PDF Export
            </>
          ) : (
            <>
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              {warnings.length} Check{warnings.length === 1 ? '' : 's'} to Review
            </>
          )}
        </span>
      </div>

      {/* Automated Pre-Flight Checks Summary */}
      <div className="grid grid-cols-2 gap-2 rounded-lg border border-border-default bg-surface-50 p-2.5 text-[11px]">
        <div>
          <span className="text-fg-secondary block text-[10px]">Selected Statutory Form</span>
          <span className="font-semibold text-fg-primary">
            {getFormDisplayLabel(formType, formCSubCategory)}
          </span>
        </div>
        <div>
          <span className="text-fg-secondary block text-[10px]">
            Comparables (1 Jul 2024 – 1 Jul 2025)
          </span>
          <span
            className={`font-semibold ${
              compValidation.hasWarnings ? 'text-state-warning' : 'text-state-success'
            }`}
          >
            {compValidation.validSelectedCount} / {compValidation.totalSelected} in window
          </span>
        </div>
        <div>
          <span className="text-fg-secondary block text-[10px]">Objector Details</span>
          <span className={`font-semibold ${objectorComplete ? 'text-state-success' : 'text-state-warning'}`}>
            {objectorComplete ? 'Complete' : 'Incomplete'}
          </span>
        </div>
        <div>
          <span className="text-fg-secondary block text-[10px]">Filing Checklist</span>
          <span
            className={`font-semibold ${
              uncheckedCount === 0 ? 'text-state-success' : 'text-fg-primary'
            }`}
          >
            {checklistCompletedCount} / {GV2025_FILING_CHECKLIST_ITEMS.length} verified
          </span>
        </div>
      </div>

      {/* Active Warnings */}
      {warnings.length > 0 && (
        <div
          role="status"
          className="rounded-lg border border-state-warning-border bg-state-warning-bg p-2.5 space-y-1"
        >
          <p className="font-semibold text-fg-primary flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-state-warning" aria-hidden="true" />
            <span>Pre-Flight Warnings</span>
          </p>
          <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-fg-secondary">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Interactive Filing Checklist */}
      <div className="space-y-1.5">
        {GV2025_FILING_CHECKLIST_ITEMS.map((item) => {
          const checked = checkedChecklistIds.includes(item.id);
          return (
            <label
              key={item.id}
              className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-2 transition-colors focus-within:ring-2 focus-within:ring-focus-ring ${
                checked
                  ? 'border-state-success-border bg-state-success-bg/50'
                  : 'border-border-default bg-surface-50 hover:bg-surface-200/40'
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => onToggleChecklistItem(item.id)}
                className="mt-0.5 h-4 w-4 rounded border-border-control accent-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
              <div className="flex-1">
                <span className="font-medium text-fg-primary block">{item.label}</span>
                {!isCompact && (
                  <span className="text-[10px] text-fg-secondary">{item.detail}</span>
                )}
              </div>
            </label>
          );
        })}
      </div>

      {/* CoCT e-Services Filing Guide */}
      <div className="rounded-lg border border-border-default bg-surface-50 p-2.5 text-[11px] text-fg-secondary space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-fg-primary">
            City of Cape Town e-Services Filing Route
          </span>
          <a
            href="https://eservices.capetown.gov.za"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium text-primary-600 hover:underline dark:text-primary-400"
          >
            <span>eservices.capetown.gov.za</span>
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        </div>
        <p className="text-[10px] leading-relaxed">
          Export your signed PDF packet, sign before a Commissioner of Oaths if required, and upload under Property Valuations &rarr; Lodge GV2025 Objection. Direct portal submission is not automated in CapeWise.
        </p>
      </div>
    </div>
  );
};
