/**
 * ============================================================
 * FILE: src/components/suburb/SuburbAcknowledgementBanner.tsx
 * PURPOSE:
 *   Banner shown before the suburb dashboard; persists acknowledgement
 *   in localStorage. Banner gate decision from interview; keeps
 *   unacknowledged users from seeing data without provenance context.
 *
 * RESPONSIBILITIES:
 *   - Show a banner explaining data provenance
 *   - Require explicit user acknowledgement before showing dashboard
 *   - Persist acknowledgement state in localStorage
 *
 * ARCHITECTURE ROLE:
 *   UI gate component used by SuburbIndexPage.
 *   Renders banner when not acknowledged; renders nothing when acknowledged.
 *
 * KEY ELEMENTS:
 *   - SuburbAcknowledgementBanner component
 *   - localStorage key: 'suburb-dashboard-acknowledged'
 *
 * DEPENDENCIES:
 *   - react
 *   - @/components/ui (Button)
 *   - @/components/ui/DataStatusBanner
 *   - lucide-react (AlertCircle, CheckCircle, Info)
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *
 * AI AGENT NOTES:
 *   - Banner gate, not a modal; allows dashboard access after acknowledgement.
 *   - Persists in localStorage (survives browser restarts).
 *   - Uses design tokens (surface-*, primary-*, state-*, focus-ring).
 *   - WCAG AA: visible focus ring, min 44px touch target.
 * ============================================================
 */

import React, { useState, useEffect } from 'react';
import { AlertCircle, CheckCircle, Info } from 'lucide-react';
import { Button } from '@/components/ui';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';

const ACK_KEY = 'suburb-dashboard-acknowledged';

export interface SuburbAcknowledgementBannerProps {
  onAcknowledge: () => void;
  isAcknowledged: boolean;
}

export const SuburbAcknowledgementBanner: React.FC<SuburbAcknowledgementBannerProps> = ({
  onAcknowledge,
  isAcknowledged,
}) => {
  const [showBanner, setShowBanner] = useState(!isAcknowledged);

  useEffect(() => {
    setShowBanner(!isAcknowledged);
  }, [isAcknowledged]);

  if (!showBanner) return null;

  const handleAcknowledge = () => {
    localStorage.setItem(
      'suburb-dashboard-acknowledged',
      JSON.stringify({ acknowledged: true, acknowledgedAt: new Date().toISOString() })
    );
    onAcknowledge();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-surface-900/95 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ack-title"
      aria-describedby="ack-desc"
    >
      <div className="w-full max-w-2xl bg-surface-900 rounded-2xl border border-primary-500/20 p-6 md:p-8 shadow-2xl animate-in fade-in zoom-in-95">
        <div className="flex items-start gap-4">
          <div className="flex-shrink-0 mt-1">
            <AlertCircle className="h-8 w-8 text-state-warning" aria-hidden="true" />
          </div>
          <div className="flex-1 min-w-0">
            <h2
              id="ack-title"
              className="text-lg font-semibold text-surface-100 flex items-center gap-2"
            >
              <Info className="h-5 w-5 text-primary-500" aria-hidden="true" />
              Data Provenance Acknowledgement
            </h2>
            <p id="ack-desc" className="mt-3 text-surface-300 text-sm leading-relaxed">
              The suburb comparison dashboard displays{' '}
              <strong>official municipal valuation data</strong> from the
              <code className="bg-surface-800 px-1.5 py-0.5 rounded text-xs font-mono">
                Valuations_Suburbs_for_2022_and_2025
              </code>
              FeatureServer on the City of Cape Town Open Data Portal.
            </p>

            <DataStatusBanner
              variant="warning"
              title="Data Provenance"
              status="All median values and ZAR/m² are derived from the City of Cape Town General Valuation 2025 (GV2025) roll. Property counts are factual. Data is supplied without any remuneration, accuracy disclaimed, and use is strictly at your own risk per CoCT Open Data Terms of Use. No commercial redistribution permitted."
            />

            <div className="mt-6 pt-4 border-t border-surface-700/50 space-y-3 text-sm text-surface-400">
              <div className="flex items-center gap-2">
                <CheckCircle className="h-4 w-4 text-state-success" aria-hidden="true" />
                <span>
                  Median value & ZAR/m²: <strong>official GV2025 municipal valuation</strong>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle className="h-4 w-4 text-state-success" aria-hidden="true" />
                <span>
                  Property count: <strong>factual</strong> (parcel count from GV2025 roll)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle className="h-4 w-4 text-state-success" aria-hidden="true" />
                <span>
                  Value change: <strong>computed</strong> from GV2022 to GV2025 rolls
                </span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle className="h-4 w-4 text-state-success" aria-hidden="true" />
                <span>Acknowledgement persists across sessions (localStorage)</span>
              </div>
            </div>

            <div className="mt-6 flex justify-end">
              <Button
                onClick={handleAcknowledge}
                className="min-h-[44px] min-w-[44px] bg-primary-600 hover:bg-primary-700 focus-visible:ring-2 focus-visible:ring-focus-ring"
                aria-label="I understand — proceed to dashboard"
              >
                <CheckCircle className="h-4 w-4 mr-2" aria-hidden="true" />I understand — proceed to
                dashboard
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
