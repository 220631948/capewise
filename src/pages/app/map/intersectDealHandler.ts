/**
 * ============================================================
 * FILE: src/pages/app/map/intersectDealHandler.ts
 * PURPOSE:
 *   Handles deal creation triggered from /app/map spatial intersection
 *   results. Surfaces real persistence errors with a destructive toast
 *   and offers direct recovery via a pre-filled AddDealDialog instead
 *   of firing an unhandled capewise:create-deal window event.
 *
 * RESPONSIBILITIES:
 *   - Persist intersect deal payloads via createDeal
 *   - Emit a single success toast on confirmed persistence
 *   - Emit a destructive error toast with a Review & Retry action on failure
 *   - Invoke onOpenRecoveryDialog with the failed payload when recovery is chosen
 *
 * ARCHITECTURE ROLE:
 *   Extracted handler module imported by MapPage.tsx and covered directly
 *   by unit tests without requiring a WebGL map context.
 *
 * KEY ELEMENTS:
 *   - IntersectDealPayload (interface)
 *   - executeIntersectCreateDeal (async function)
 *
 * DEPENDENCIES:
 *   - react (createElement)
 *   - @/components/ui/Toast (ToastAction)
 *   - @/components/deals/dealErrorUtils (formatDealErrorMessage)
 *
 * DATA FLOW:
 *   Input: intersect deal payload, createDeal mutator, toast dispatcher, recovery callback
 *   Output: boolean indicating whether persistence succeeded
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Created to replace the silent capewise:create-deal fallback
 *     and false "Deal Created From Intersect" toast in MapPage.tsx.
 *
 * AI AGENT NOTES:
 *   - Never emit a success toast or window event when createDeal rejects.
 * ============================================================
 */

import React from 'react';
import { ToastAction } from '@/components/ui/Toast';
import type { ToastActionElement } from '@/components/ui/Toast';
import { formatDealErrorMessage } from '@/components/deals/dealErrorUtils';

export interface IntersectDealPayload {
  parcelId: string;
  projectName: string;
  address: string;
  value: number;
  notes: string;
  [key: string]: unknown;
}

export interface IntersectToastPayload {
  title?: React.ReactNode;
  description?: React.ReactNode;
  variant?: 'default' | 'success' | 'destructive' | 'warning' | 'info';
  action?: ToastActionElement;
}

export interface ExecuteIntersectCreateDealParams {
  dealData: IntersectDealPayload;
  createDeal: (dealData: IntersectDealPayload) => Promise<string | void>;
  toast: (payload: IntersectToastPayload) => unknown;
  onOpenRecoveryDialog: (dealData: IntersectDealPayload) => void;
}

export async function executeIntersectCreateDeal({
  dealData,
  createDeal,
  toast,
  onOpenRecoveryDialog,
}: ExecuteIntersectCreateDealParams): Promise<boolean> {
  try {
    await createDeal(dealData);
    toast({
      title: 'Deal Saved to Pipeline',
      description: `Successfully registered "${dealData.projectName}" in acquisition CRM.`,
    });
    return true;
  } catch (err: unknown) {
    const reason = formatDealErrorMessage(
      err,
      `Could not save "${dealData.projectName}". Open the deal form to review and retry.`,
    );

    toast({
      title: 'Could Not Save Deal',
      description: reason,
      variant: 'destructive',
      action: React.createElement(
        ToastAction,
        {
          altText: 'Open deal form to review and retry',
          onClick: () => onOpenRecoveryDialog(dealData),
        },
        'Review & Retry',
      ) as unknown as ToastActionElement,
    });
    return false;
  }
}
