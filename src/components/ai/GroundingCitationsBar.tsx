/**
 * ============================================================
 * FILE: src/components/ai/GroundingCitationsBar.tsx
 * PURPOSE:
 *   Reusable, accessible citation badge bar and deterministic fallback
 *   mode indicator for non-streaming CapeWise AI drafting and analysis
 *   panels. Displays verified statutory bylaw citations (`bylaw`) and
 *   PII-scrubbed tenant workspace references (`workspace`).
 *
 * RESPONSIBILITIES:
 *   - Render clickable statutory and workspace citation badges returned
 *     by `POST /api/gemini` (`groundingCitations`)
 *   - Reveal full citation source, title, and reference ID on click
 *   - Render an explicit semantic indicator whenever deterministic
 *     fallback mode generated the output
 *
 * ARCHITECTURE ROLE:
 *   Shared UI primitive consumed by RezoningWizard, AIZoningPanel,
 *   ValuationAppealsPage, DealDossierDrawer, and AIComparisonSummary.
 *
 * KEY ELEMENTS:
 *   - GroundingCitationsBarProps
 *   - GroundingCitationsBar (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/services/geminiService (GroundingCitation)
 *
 * DATA FLOW:
 *   Input:  citations: GroundingCitation[], isFallback?: boolean
 *   Output: Accessible region displaying verified citation badges and fallback status
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created shared citation badge bar and deterministic fallback indicator.
 *
 * AI AGENT NOTES:
 *   - Use semantic design tokens only (`primary-*`, `surface-*`, `state-*`, `focus-ring`).
 *   - Never use `role="status"` on this container so callers' stale-notice status
 *     regions remain unambiguous.
 * ============================================================
 */

import React, { useState } from 'react';
import { BookOpen, FileText, Info, X } from 'lucide-react';
import type { GroundingCitation } from '@/services/geminiService';

export interface GroundingCitationsBarProps {
  citations: GroundingCitation[];
  isFallback?: boolean;
  fallbackLabel?: string;
  className?: string;
}

function formatWorkspaceSourceLabel(source: string): string {
  const match = /^workspace:([^:]+):erf-(.+)$/i.exec(source.trim());
  if (!match) return source;
  const rawType = match[1].replace(/_/g, ' ');
  const typeLabel = rawType.replace(/\b\w/g, (c) => c.toUpperCase());
  return `${typeLabel} · Erf ${match[2]}`;
}

export const GroundingCitationsBar: React.FC<GroundingCitationsBarProps> = ({
  citations,
  isFallback = false,
  fallbackLabel = 'Deterministic Fallback Mode — Generated from verified statutory rules (live AI unavailable)',
  className = '',
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  if (!isFallback && citations.length === 0) {
    return null;
  }

  const selectedCitation =
    selectedId !== null
      ? citations.find((c) => `${c.type}:${c.id}` === selectedId) ?? null
      : null;

  return (
    <div
      role="region"
      aria-label="Verified grounding sources"
      className={`space-y-2 rounded-xl border border-border-default bg-surface-100/70 p-3 ${className}`.trim()}
    >
      {isFallback && (
        <div
          data-testid="deterministic-fallback-indicator"
          className="flex items-center gap-2 rounded-lg border border-state-warning-border bg-state-warning-bg px-2.5 py-1.5 text-xs font-medium text-state-warning"
        >
          <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{fallbackLabel}</span>
        </div>
      )}

      {citations.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
              Verified Sources ({citations.length})
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5" data-testid="grounding-citations-list">
            {citations.map((citation) => {
              const key = `${citation.type}:${citation.id}`;
              const isSelected = selectedId === key;
              const isBylaw = citation.type === 'bylaw';
              const displaySource = isBylaw
                ? citation.source
                : formatWorkspaceSourceLabel(citation.source);

              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedId((prev) => (prev === key ? null : key))}
                  title={`${displaySource} — ${citation.title}`}
                  className={`inline-flex min-h-6 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer ${
                    isBylaw
                      ? isSelected
                        ? 'border-primary-500 bg-primary-500/20 text-primary-800 dark:text-primary-200'
                        : 'border-primary-500/30 bg-primary-500/10 text-primary-700 hover:bg-primary-500/15 dark:text-primary-300'
                      : isSelected
                        ? 'border-state-success bg-state-success/20 text-state-success'
                        : 'border-state-success/30 bg-state-success/10 text-state-success hover:bg-state-success/15'
                  }`}
                >
                  {isBylaw ? (
                    <BookOpen className="h-3 w-3 shrink-0" aria-hidden="true" />
                  ) : (
                    <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
                  )}
                  <span>{displaySource}</span>
                </button>
              );
            })}
          </div>

          {selectedCitation && (
            <div
              data-testid="grounding-citation-detail"
              className="flex items-start justify-between gap-2 rounded-lg border border-border-default bg-surface-50 p-2.5 text-xs text-fg-primary"
            >
              <div className="space-y-0.5">
                <div className="font-semibold">
                  {selectedCitation.type === 'bylaw'
                    ? selectedCitation.source
                    : formatWorkspaceSourceLabel(selectedCitation.source)}
                </div>
                <p className="text-fg-secondary">{selectedCitation.title}</p>
                <span className="inline-block font-mono text-[10px] text-fg-secondary">
                  Ref: {selectedCitation.id}
                </span>
              </div>
              <button
                type="button"
                aria-label="Close source details"
                onClick={() => setSelectedId(null)}
                className="inline-flex min-h-6 min-w-6 items-center justify-center rounded p-1 text-fg-secondary hover:bg-surface-200/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
