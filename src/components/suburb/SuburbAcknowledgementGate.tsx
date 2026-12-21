/**
 * ============================================================
 * FILE: src/components/suburb/SuburbAcknowledgementGate.tsx
 * PURPOSE:
 *   Full-page acknowledgement gate shown before the suburb dashboard.
 *   Persists acknowledgement in localStorage (one-time per user).
 *
 * RESPONSIBILITIES:
 *   - Show a full-page overlay explaining data provenance
 *   - Require explicit user acknowledgement before showing dashboard
 *   - Persist acknowledgement state in localStorage
 *
 * ARCHITECTURE ROLE:
 *   UI gate component used by SuburbIndexPage.
 *   Renders nothing when acknowledged; blocks dashboard when not.
 *
 * KEY ELEMENTS:
 *   - SuburbAcknowledgementGate component
 *   - localStorage key: 'suburb-dashboard-acknowledged'
 *
 * DEPENDENCIES:
 *   - react
 *   - @/components/ui (Button, DataStatusBanner)
 *   - lucide-react (AlertCircle, CheckCircle, Info)
 *   - @/lib/utils (cn)
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *
 * AI AGENT NOTES:
 *   - Full-page gate, not a modal; prevents any dashboard access until clicked.
 *   - Persists in localStorage (survives browser restarts).
 *   - Uses design tokens (surface-*, primary-*, state-*, focus-ring).
 *   - WCAG AA: visible focus ring, min 44px touch target.
 * ============================================================
 */

import React, { useState, useEffect } from 'react';
import { AlertCircle, CheckCircle, Info } from 'lucide-react';
import { Button } from '@/components/ui';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';

const ACK_KEY = 'suburb-dashboard-acknowledged';

export interface SuburbAcknowledgementGateProps {
  onAcknowledge: () => void;
  isAcknowledged: boolean;
}

export const SuburbAcknowledgementGate: React.FC<SuburbAcknowledgementGateProps> = ({
  onAcknowledge,
  isAcknowledged,
}) => {
  const [showGate, setShowGate] = useState(!isAcknowledged);

  useEffect(() => {
    setShowGate(!isAcknowledged);
  }, [isAcknowledged]);

  if (!showGate) return null;

  const handleAcknowledge = () => {
    localStorage.setItem(ACK_KEY, JSON.stringify({ acknowledged: true, acknowledgedAt: new Date().toISOString() }));
    onAcknowledge();
  };

  return (
    <Dialog open={showGate}>
      <DialogContent
        hideCloseButton
        onEscapeKeyDown={(e) => e.preventDefault()}
        onPointerDownOutside={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
        overlayClassName="bg-surface-900/95"
        className="w-[calc(100%-2rem)] max-w-2xl bg-surface-900 rounded-2xl border border-primary-500/20 p-6 md:p-8 shadow-2xl gap-0 block"
      >
        <div className="flex items-start gap-4">
          <div className="flex-shrink-0 mt-1">
            <AlertCircle className="h-8 w-8 text-state-warning" aria-hidden="true" />
          </div>
          <div className="flex-1 min-w-0">
            <DialogTitle id="ack-title" className="text-lg font-semibold text-surface-100 flex items-center gap-2">
              <Info className="h-5 w-5 text-primary-500" aria-hidden="true" />
              Data Provenance Acknowledgement
            </DialogTitle>
            <DialogDescription id="ack-desc" className="mt-3 text-surface-300 text-sm leading-relaxed">
              The suburb comparison dashboard displays <strong>indicative estimated values</strong> computed from a synthetic demo fixture
              (<code className="bg-surface-800 px-1.5 py-0.5 rounded text-xs font-mono">CADASTRE_PARCELS_STORE</code>), not authoritative municipal valuation rolls.
              The City of Cape Town parcels endpoint carries no valuation fields.
            </DialogDescription>

            <DataStatusBanner
              variant="warning"
              title="Estimated data — not for pricing decisions"
              status="Median values and ZAR/m² are derived from a 6-parcel demo fixture. Property counts are factual. Do not use for financial decisions."
            />

            <div className="mt-6 pt-4 border-t border-surface-700/50 space-y-3 text-sm text-surface-400">
              <div className="flex items-center gap-2">
                <CheckCircle className="h-4 w-4 text-state-success" aria-hidden="true" />
                <span>Median value & ZAR/m²: <strong>estimated</strong> (DEMO badge)</span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle className="h-4 w-4 text-state-success" aria-hidden="true" />
                <span>Property count: <strong>factual</strong> (parcel count)</span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle className="h-4 w-4 text-state-success" aria-hidden="true" />
                <span>Data source: synthetic demo fixture (6 parcels across 6 suburbs)</span>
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
                <CheckCircle className="h-4 w-4 mr-2" aria-hidden="true" />
                I understand — proceed to dashboard
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};