/**
 * ============================================================
 * FILE: src/components/suburb/SuburbTermsOfUseModal.tsx
 * PURPOSE:
 *   Modal dialog presented on first visit to the Suburb Comparison Dashboard,
 *   informing users of data provenance and usage terms for City of Cape Town
 *   Open Data Portal content.
 *
 * RESPONSIBILITIES:
 *   - Present terms of use modal on first visit (localStorage-gated)
 *   - Disclose data provenance (CoCT Open Data Portal, GV2025 valuation roll)
 *   - Require explicit user acknowledgement before dashboard access
 *   - Persist acknowledgement in localStorage (single display per device)
 *
 * ARCHITECTURE ROLE:
 *   UI gate component consumed by SuburbIndexPage.
 *   Complements SuburbAcknowledgementBanner (which covers statutory/valuation
 *   provenance) with full terms-of-use coverage.
 *
 * KEY ELEMENTS:
 *   - SuburbTermsOfUseModal component
 *   - Props: isOpen, onAcknowledge, onClose
 *
 * DEPENDENCIES:
 *   - react
 *   - @/components/ui (AlertDialog, Button)
 *   - lucide-react (Info, ExternalLink)
 *
 * CHANGE NOTES:
 *   - 2026-11-11: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *
 * AI AGENT NOTES:
 *   - Full-page modal (blocks dashboard until acknowledged)
 *   - Persists acknowledgement in localStorage (single display per device)
 *   - References CoCT Open Data Terms of Use URL
 *   - Uses design tokens (surface-*, primary-*, state-*, focus-ring)
 *   - WCAG AA: visible focus ring, min 44px touch target, accessible dialog
 * ============================================================
 */

import * as React from "react";
import { Info } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  AlertDialogFooter,
} from "@/components/ui/AlertDialog";
import { Button } from "@/components/ui/Button";

export interface SuburbTermsOfUseBannerProps {
  isOpen: boolean;
  onAcknowledge: () => void;
  onClose?: () => void;
}

export const SuburbTermsOfUseBanner: React.FC<SuburbTermsOfUseBannerProps> = ({
  isOpen,
  onAcknowledge,
  onClose,
}) => {
  const handleAccept = () => {
    try {
      localStorage.setItem(
        "suburb-terms-acknowledged",
        JSON.stringify({ acknowledged: true, acknowledgedAt: new Date().toISOString() }),
      );
    } catch {
      // Storage blocked/unavailable — treat persistence as best-effort and still proceed
    }
    onAcknowledge();
  };

  return (
    // Terms gate: dismissible only via the acknowledgement (or the explicit
    // "Not now" refusal that navigates away). Escape / backdrop taps cannot
    // strand a first-time visitor with the modal hidden and no reopen action.
    <AlertDialog
      open={isOpen}
      onOpenChange={(next) => {
        if (next) return; // already gated by `isOpen`
        onClose?.();
      }}
    >
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm" disabled>
          {/* Placeholder trigger - modal is controlled by isOpen prop */}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent onEscapeKeyDown={(event) => event.preventDefault()}>
        <AlertDialogHeader>
          <AlertDialogTitle>Data Provenance &amp; Terms of Use</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogDescription>
          <div className="flex flex-col gap-4 text-sm text-surface-700 dark:text-surface-300">
            <p>
              CapeWise displays property valuation data sourced from the{" "}
              <a
                href="https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Valuations_Suburbs_for_2022_and_2025/FeatureServer"
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary-600 dark:text-primary-400 underline hover:text-primary-500 dark:hover:text-primary-400"
              >
                City of Cape Town Open Data Portal
              </a>
              . All statistics are derived from the official General Valuation 2025 (GV2025)
              roll published by the City of Cape Town. Indicative value density is CapeWise's
              calculation — median value ÷ median land extent, a ratio of two medians rather
              than a median of per-parcel rates.
            </p>
            <div className="bg-surface-50 dark:bg-surface-800 rounded-lg p-4 space-y-3 text-sm text-surface-600 dark:text-surface-400">
              <div className="flex items-start gap-3">
                <Info className="h-4 w-4 text-primary-600 dark:text-primary-400 shrink-0" />
                <span>
                  Data is provided "as-is" without warranty of any kind. The City of Cape Town
                  does not guarantee the accuracy or completeness of the data, and CapeWise
                  does not independently verify each parcel record.
                </span>
              </div>
              <div className="flex items-start gap-3">
                <Info className="h-4 w-4 text-primary-600 dark:text-primary-400 shrink-0" />
                <span>
                  Data is updated according to the municipal valuation roll publication schedule.
                  Values reflect the most recent published roll and may not reflect current
                  market conditions or recent transactions.
                </span>
              </div>
              <div className="flex items-start gap-3">
                <Info className="h-4 w-4 text-primary-600 dark:text-primary-400 shrink-0" />
                <span>
                  CapeWise is not the custodian of this data. Please refer to the original source
                  for official property records and statutory valuation purposes.
                </span>
              </div>
              <div className="flex items-start gap-3">
                <Info className="h-4 w-4 text-primary-600 dark:text-primary-400 shrink-0" />
                <span className="font-medium">
                  No commercial redistribution permitted. Use of this data is subject to the City
                  of Cape Town Open Data Terms of Use.
                </span>
              </div>
              <div className="flex items-start gap-2">
                <span className="text-surface-500 dark:text-surface-400">
                  View full terms:
                </span>{" "}
                <a
                  href="https://www.capetown.gov.za/General/Terms-of-use-open-data"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary-600 dark:text-primary-400 underline hover:text-primary-500 dark:hover:text-primary-400 text-sm"
                >
                  City of Cape Town Open Data Terms of Use
                </a>
              </div>
            </div>
          </div>
        </AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onClose}>
            Not now
          </AlertDialogCancel>
          <AlertDialogAction onClick={handleAccept}>
            I understand &amp; accept
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default SuburbTermsOfUseBanner;