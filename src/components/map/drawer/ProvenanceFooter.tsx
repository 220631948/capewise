/**
 * ============================================================
 * FILE: src/components/map/drawer/ProvenanceFooter.tsx
 * PURPOSE:
 *   Reusable one-line provenance footer for EXP-01 Suburb Development Headroom.
 *   Renders on every headroom tile: source, roll, effective date, denominator,
 *   and limitation. Never collapsed by default. Never omitted when a number is
 *   displayed.
 *
 * RESPONSIBILITIES:
 *   - Render single-line provenance: Source · Roll GV2025 (effective <date>) ·
 *     n = <classified> of <total> parcels · <limitation>
 *   - Use provenance-footer design tokens from src/index.css
 *   - WCAG AA contrast with focus-ring support
 *   - Min 44px touch target when copyable
 *
 * ARCHITECTURE ROLE:
 *   Shared component consumed by HeadroomTab and any future headroom surfaces.
 *   Single source of truth for provenance footer content and styling.
 *
 * DEPENDENCIES:
 *   - React
 *   - @/lib/utils (cn)
 *   - lucide-react (Copy, CheckCircle2)
 *
 * DATA FLOW:
 *   Input: suburb name, roll, effective date, classified count, total count,
 *          limitation string, copyable value text
 *   Output: Rendered footer element
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial component. Addresses review Blockers B12 (provenance
 *     footer data source contract missing) and Majors M40 (provenance footer
 *     design token missing).
 *   - Non-commercial internal pilot only; no customer contact, no paid surface.
 *
 * AI AGENT NOTES:
 *   - Tokens: --provenance-footer-bg, --provenance-footer-border,
 *     --provenance-footer-text (defined in src/index.css)
 *   - Footer is never hidden or collapsed when a number is displayed
 *   - Copy button appends the provenance line to the copied value
 */

import React from 'react';
import { Copy, CheckCircle2 } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ProvenanceFooterProps {
  className?: string;
  suburb: string;
  roll: string;
  effectiveDate: string;
  classifiedCount: number;
  totalCount: number;
  limitation: string;
  copyableValue?: string; // optional value to copy with provenance attached
  onCopy?: (value: string) => void;
}

export const ProvenanceFooter: React.FC<ProvenanceFooterProps> = ({
  className,
  suburb,
  roll,
  effectiveDate,
  classifiedCount,
  totalCount,
  limitation,
  copyableValue,
  onCopy,
}) => {
  const handleCopy = () => {
    const value = copyableValue ?? '';
    const provenanceLine = `Source · Roll ${roll} (effective ${effectiveDate}) · n = ${classifiedCount} of ${totalCount} parcels · ${limitation}`;
    const fullText = copyableValue ? `${value} — ${provenanceLine}` : provenanceLine;
    if (onCopy) {
      onCopy(fullText);
    } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(fullText);
    }
  };

  return (
    <div
      className={cn(
        'flex items-center justify-between gap-2 p-2 px-3 rounded-md border text-xs leading-relaxed min-h-[44px]',
        'bg-provenance-footer-bg border-provenance-footer-border text-provenance-footer-text',
        className
      )}
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center gap-1.5 min-w-0 flex-1">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-surface-500 dark:text-surface-400" />
        <span className="truncate text-[11px] leading-none font-mono tabular-nums">
          Source · Roll {roll} (effective {effectiveDate}) · n = {classifiedCount} of {totalCount}{' '}
          parcels · {limitation}
        </span>
      </div>
      {copyableValue && (
        <button
          type="button"
          onClick={handleCopy}
          className="min-h-[44px] min-w-[44px] shrink-0 p-1.5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring hover:bg-surface-100/50 dark:hover:bg-surface-800/50 cursor-pointer"
          aria-label={`Copy "${copyableValue}" with provenance`}
          title={`Copy "${copyableValue}" with provenance`}
        >
          <Copy className="h-3.5 w-3.5 shrink-0 text-surface-500 dark:text-surface-400" />
        </button>
      )}
    </div>
  );
};
