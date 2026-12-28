/**
 * ============================================================
 * FILE: src/components/valuation/Gv2025FilingChecklistCard.tsx
 * PURPOSE:
 *   Shared GV2025 City of Cape Town valuation objection filing checklist
 *   card rendered in both ValuationAppealsPage (/app/appeals) and
 *   ValuationAppealStudioDrawer (map studio).
 *
 * RESPONSIBILITIES:
 *   - Communicate the 1 July 2025 statutory valuation base date for comparables
 *   - List required supporting documents for MPRA Section 49 Forms A, B, and C
 *   - Outline concise City of Cape Town e-Services submission steps
 *   - Support `compact` (drawer) and `standard` (page) density layouts using
 *     semantic Tailwind tokens from src/index.css
 *
 * ARCHITECTURE ROLE:
 *   Shared presentation card consumed by
 *   src/pages/app/ValuationAppealsPage.tsx (`standard`) and
 *   src/components/valuation/ValuationAppealStudioDrawer.tsx (`compact`).
 *
 * KEY ELEMENTS:
 *   - Gv2025FilingChecklistDensity type ('compact' | 'standard')
 *   - Gv2025FilingChecklistCardProps interface
 *   - Gv2025FilingChecklistCard component
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react (ClipboardCheck, Calendar, FileText, Globe)
 *
 * DATA FLOW:
 *   Input: optional `density` prop
 *   Output: Accessible GV2025 City of Cape Town filing guidance card
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for FY2026/27 appeals migration with Form C and
 *     City of Cape Town GV2025 e-Services filing checklist.
 * ============================================================
 */

import React from 'react';
import { ClipboardCheck, Calendar, FileText, Globe } from 'lucide-react';

export type Gv2025FilingChecklistDensity = 'compact' | 'standard';

export interface Gv2025FilingChecklistCardProps {
  /** Layout density: `'compact'` for the map drawer, `'standard'` for the appeals page. */
  density?: Gv2025FilingChecklistDensity;
}

const SUPPORTING_DOCUMENTS = [
  'Signed MPRA Section 49 objection form (Form A Residential, Form B Commercial, or Form C Agricultural / Sectional Title)',
  'Copy of SA ID / company registration and signed power of attorney if lodged by an authorised representative',
  'Comparable sales schedule (Deeds Office transfers anchored to 1 July 2025) and property photographs or independent valuation report',
  'Surveyor-General diagram or title deed excerpt when objecting on site extent or registered servitudes',
] as const;

const ESERVICES_STEPS = [
  'Sign in to City of Cape Town e-Services (eservices.capetown.gov.za) and open Property Valuations.',
  'Confirm your Erf or Sectional Title unit number and municipal rates account details.',
  'Upload the signed MPRA Section 49 PDF dossier together with your supporting evidence files.',
  'Record the e-Services objection reference number issued upon submission for adjudication tracking.',
] as const;

export const Gv2025FilingChecklistCard: React.FC<Gv2025FilingChecklistCardProps> = ({
  density = 'standard',
}) => {
  const isCompact = density === 'compact';

  return (
    <section
      aria-label="GV2025 City of Cape Town Filing Checklist"
      className={
        isCompact
          ? 'rounded-xl border border-border-default bg-muted/40 p-3 space-y-2.5 text-xs'
          : 'rounded-2xl border border-surface-200 bg-surface-100/60 p-5 shadow-sm space-y-3.5 text-xs'
      }
    >
      <div className="flex items-start gap-2">
        <ClipboardCheck
          className={`shrink-0 text-primary-600 dark:text-primary-400 ${isCompact ? 'mt-0.5 h-4 w-4' : 'mt-0.5 h-5 w-5'}`}
          aria-hidden="true"
        />
        <div>
          <h3 className={isCompact ? 'text-xs font-semibold text-fg-primary' : 'text-sm font-semibold text-surface-900'}>
            GV2025 City of Cape Town Filing Checklist
          </h3>
          <p className={isCompact ? 'text-[11px] text-fg-secondary mt-0.5' : 'text-xs text-surface-600 dark:text-surface-400 mt-0.5'}>
            Prepare your evidence pack and submit through City of Cape Town e-Services before the GV2025 objection window closes.
          </p>
        </div>
      </div>

      {/* Valuation Base Date Callout */}
      <div
        className={
          isCompact
            ? 'rounded-lg border border-primary-500/25 bg-primary-500/5 p-2.5 flex items-start gap-2'
            : 'rounded-xl border border-primary-500/25 bg-primary-500/5 p-3 flex items-start gap-2.5'
        }
      >
        <Calendar className="mt-0.5 h-4 w-4 shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />
        <div>
          <span className="font-semibold text-fg-primary block">
            Valuation Base Date: 1 July 2025
          </span>
          <p className="text-[11px] text-fg-secondary mt-0.5">
            All comparable sales evidence and market value motivations must reflect arm&apos;s length market value as of 1 July 2025 (GV2025 roll base date).
          </p>
        </div>
      </div>

      {/* Required Supporting Documents */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
          <FileText className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
          <span>Required Supporting Documents</span>
        </div>
        <ul className="list-disc pl-4 space-y-1 text-[11px] text-fg-secondary">
          {SUPPORTING_DOCUMENTS.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>

      {/* CoCT e-Services Submission Steps */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
          <Globe className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
          <span>City of Cape Town e-Services Submission Steps</span>
        </div>
        <ol className="list-decimal pl-4 space-y-1 text-[11px] text-fg-secondary">
          {ESERVICES_STEPS.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </div>
    </section>
  );
};
