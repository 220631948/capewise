/**
 * ============================================================
 * FILE: src/components/deals/dealStageMutation.ts
 * PURPOSE:
 *   Single-owner direct stage update mutation helper for DealsPage.
 *   Guards per-deal concurrency, persists via updateDealStage, emits
 *   exactly one outcome toast (success or destructive failure), and
 *   returns a boolean persistence result.
 *
 * RESPONSIBILITIES:
 *   - Block duplicate concurrent stage updates for the same dealId
 *   - Persist stage transitions via updateDealStage
 *   - Emit a single accurate toast ("Stage Updated" or destructive "Update Failed")
 *   - Return true on persisted success, false on rejection or in-flight skip
 *
 * ARCHITECTURE ROLE:
 *   Called by DealsPage.handleSetDirectStage so KanbanBoard, table row
 *   selects, and DealDossierDrawer share one mutation guard and toast owner.
 *
 * KEY ELEMENTS:
 *   - runDirectStageUpdate (async function)
 *
 * DEPENDENCIES:
 *   - @/types/domain (DealStage, DEAL_STAGE_LABELS)
 *   - ./dealErrorUtils (formatDealErrorMessage)
 *
 * DATA FLOW:
 *   Input: dealId, newStage, busyRef, setBusyIds, updateDealStage, toast
 *   Output: Promise<boolean>
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Extracted from DealsPage.handleSetDirectStage to return a
 *     boolean persistence status and guarantee single-owner toast feedback.
 *
 * AI AGENT NOTES:
 *   - Callers (DealDossierDrawer, KanbanBoard) must not emit their own stage toasts.
 * ============================================================
 */

import type React from 'react';
import type { DealStage } from '@/types/domain';
import { DEAL_STAGE_LABELS } from '@/types/domain';
import type { DealMutationResult } from '@/hooks/useDeals';
import { formatDealErrorMessage } from './dealErrorUtils';

export interface StageToastPayload {
  title?: React.ReactNode;
  description?: React.ReactNode;
  variant?: 'default' | 'success' | 'destructive' | 'warning' | 'info';
}

export interface RunDirectStageUpdateParams {
  dealId: string;
  newStage: DealStage;
  busyDealIdsRef: { current: Set<string> };
  setBusyDealIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  updateDealStage: (id: string, stage: DealStage | string) => Promise<DealMutationResult | void>;
  toast: (payload: StageToastPayload) => unknown;
}

export async function runDirectStageUpdate({
  dealId,
  newStage,
  busyDealIdsRef,
  setBusyDealIds,
  updateDealStage,
  toast,
}: RunDirectStageUpdateParams): Promise<boolean> {
  if (busyDealIdsRef.current.has(dealId)) {
    return false;
  }

  busyDealIdsRef.current.add(dealId);
  setBusyDealIds((prev) => new Set(prev).add(dealId));

  try {
    const result = await updateDealStage(dealId, newStage);
    if (result && typeof result === 'object' && 'status' in result) {
      if (result.status === 'persisted') {
        toast({
          title: 'Persisted',
          description: `Status set to ${DEAL_STAGE_LABELS[newStage]}.`,
          variant: 'success',
        });
        return true;
      }
      if (result.status === 'staged_locally') {
        toast({
          title: 'Queued Locally',
          description: `Stage change to ${DEAL_STAGE_LABELS[newStage]} saved locally and pending sync.`,
          variant: 'warning',
        });
        return true;
      }
      toast({
        title: 'Update Failed',
        description: result.error || 'Unable to update deal stage.',
        variant: 'destructive',
      });
      return false;
    }

    toast({
      title: 'Stage Updated',
      description: `Status set to ${DEAL_STAGE_LABELS[newStage]}.`,
    });
    return true;
  } catch (err: unknown) {
    const msg = formatDealErrorMessage(err, 'Unable to update deal stage. Please try again.');
    toast({
      title: 'Update Failed',
      description: msg,
      variant: 'destructive',
    });
    return false;
  } finally {
    busyDealIdsRef.current.delete(dealId);
    setBusyDealIds((prev) => {
      const next = new Set(prev);
      next.delete(dealId);
      return next;
    });
  }
}
