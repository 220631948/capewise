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
import type { DealMutationResult } from '@/hooks/useDeals';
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

export interface IntersectToastConfig {
  persisted?: { title: string };
  stagedLocally?: { title: string };
  failed?: { title: string };
}

export interface ExecuteIntersectCreateDealParams {
  dealData: IntersectDealPayload;
  createDeal: (dealData: IntersectDealPayload) => Promise<DealMutationResult | string | void>;
  toast: (payload: IntersectToastPayload) => unknown;
  onOpenRecoveryDialog: (dealData: IntersectDealPayload) => void;
  toastConfig?: IntersectToastConfig;
}

export async function executeIntersectCreateDeal({
  dealData,
  createDeal,
  toast,
  onOpenRecoveryDialog,
  toastConfig,
}: ExecuteIntersectCreateDealParams): Promise<boolean> {
  const persistedTitle = toastConfig?.persisted?.title ?? 'Deal Saved to Pipeline';
  const stagedTitle = toastConfig?.stagedLocally?.title ?? 'Saved Locally (Pending Sync)';
  const failedTitle = toastConfig?.failed?.title ?? 'Could Not Save Deal';

  const makeRecoveryAction = () =>
    React.createElement(
      ToastAction,
      {
        altText: 'Open deal form to review and retry',
        onClick: () => onOpenRecoveryDialog(dealData),
      },
      'Review & Retry',
    ) as unknown as ToastActionElement;

  try {
    const result = await createDeal(dealData);
    if (result && typeof result === 'object' && 'status' in result) {
      if (result.status === 'persisted') {
        toast({
          title: persistedTitle,
          description: `Successfully saved "${dealData.projectName}" to your acquisition pipeline.`,
          variant: 'success',
        });
        return true;
      }
      if (result.status === 'staged_locally') {
        toast({
          title: stagedTitle,
          description: `"${dealData.projectName}" was queued locally because cloud sync could not be reached. Open Deals to retry sync.`,
          variant: 'warning',
        });
        return true;
      }
      const reason =
        result.error ||
        `Could not save "${dealData.projectName}". Open the deal form to review and retry.`;
      toast({
        title: failedTitle,
        description: reason,
        variant: 'destructive',
        action: makeRecoveryAction(),
      });
      return false;
    }

    toast({
      title: persistedTitle,
      description: `Successfully registered "${dealData.projectName}" in acquisition CRM.`,
    });
    return true;
  } catch (err: unknown) {
    const reason = formatDealErrorMessage(
      err,
      `Could not save "${dealData.projectName}". Open the deal form to review and retry.`,
    );

    toast({
      title: failedTitle,
      description: reason,
      variant: 'destructive',
      action: makeRecoveryAction(),
    });
    return false;
  }
}
