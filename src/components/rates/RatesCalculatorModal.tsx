/**
 * ============================================================
 * FILE: src/components/rates/RatesCalculatorModal.tsx
 * PURPOSE:
 *   In-app Radix Dialog wrapper mounting RatesCalculatorPanel ('workspace' variant)
 *   from MapWorkspacePanels and RightDetailDrawer / ValuationTab.
 *
 * RESPONSIBILITIES:
 *   - Provide accessible DialogFocus/Escape containment via shared Dialog primitives
 *   - Pass optional parcel valuation, category, erfNumber, and zoning context into calculator
 *   - Strictly obey workspace surface-50..900 tokens (never surface-950 in app modals)
 *
 * ARCHITECTURE ROLE:
 *   Workspace modal mounted in MapPage.tsx.
 *
 * KEY ELEMENTS:
 *   - RatesCalculatorModal
 *
 * DEPENDENCIES:
 *   - @/components/ui/Dialog
 *   - @/components/rates/RatesCalculatorPanel
 *
 * DATA FLOW:
 *   Input: isOpen, onClose, optional parcel context
 *   Output: modal dialog rendering RatesCalculatorPanel
 *
 * CHANGE NOTES:
 *   - 2026-11-11: Created for Slice 1A in-app CoCT FY2026/27 rates calculator.
 *
 * AI AGENT NOTES:
 *   - Never use surface-950 inside workspace modals.
 * ============================================================
 */

import React from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import { RatesCalculatorPanel } from '@/components/rates/RatesCalculatorPanel';
import type { CoctRatesCategory } from '@/services/SpatialComputationService';

export interface RatesCalculatorModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialValuationZar?: number;
  initialCategory?: CoctRatesCategory;
  erfNumber?: string;
  zoning?: string;
}

export const RatesCalculatorModal: React.FC<RatesCalculatorModalProps> = ({
  isOpen,
  onClose,
  initialValuationZar,
  initialCategory,
  erfNumber,
  zoning,
}) => {
  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>CoCT FY2026/27 Rates Calculator</DialogTitle>
          <DialogDescription>
            Estimate City of Cape Town post-SAPOA 2026/27 property rates, residential threshold
            rebates, and Annexure 6 utility availability schedule readiness.
          </DialogDescription>
        </DialogHeader>
        <RatesCalculatorPanel
          variant="workspace"
          initialValuationZar={initialValuationZar}
          initialCategory={initialCategory}
          erfNumber={erfNumber}
          zoning={zoning}
          onClose={onClose}
        />
      </DialogContent>
    </Dialog>
  );
};
