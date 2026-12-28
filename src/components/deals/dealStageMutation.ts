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
 *   - runBulkStageUpdate (async function for Kanban bulk stage moves)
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
import type {
  DealBatchStageUpdateResult,
  DealMutationResult,
  DealStageBatchItem,
} from '@/hooks/useDeals';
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

export interface RunBulkStageUpdateParams {
  dealIds: ReadonlyArray<string>;
  newStage: DealStage;
  busyDealIdsRef: { current: Set<string> };
  setBusyDealIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  updateDealStagesBatch: (
    updates: ReadonlyArray<DealStageBatchItem>,
  ) => Promise<DealBatchStageUpdateResult>;
  toast: (payload: StageToastPayload) => unknown;
}

export async function runBulkStageUpdate({
  dealIds,
  newStage,
  busyDealIdsRef,
  setBusyDealIds,
  updateDealStagesBatch,
  toast,
}: RunBulkStageUpdateParams): Promise<DealBatchStageUpdateResult> {
  const eligibleIds = Array.from(new Set(dealIds)).filter((id) => !busyDealIdsRef.current.has(id));
  if (eligibleIds.length === 0) {
    return { persistedIds: [], stagedIds: [], failedIds: [], errors: [] };
  }

  for (const id of eligibleIds) {
    busyDealIdsRef.current.add(id);
  }
  setBusyDealIds((prev) => {
    const next = new Set(prev);
    for (const id of eligibleIds) {
      next.add(id);
    }
    return next;
  });

  try {
    const result = await updateDealStagesBatch(
      eligibleIds.map((id) => ({ id, stage: newStage })),
    );
    const persisted = result.persistedIds.length;
    const staged = result.stagedIds.length;
    const failed = result.failedIds.length;
    const moved = persisted + staged;
    const stageLabel = DEAL_STAGE_LABELS[newStage];

    if (moved === 0 && failed > 0) {
      toast({
        title: 'Bulk Move Failed',
        description:
          result.errors[0] ||
          `0 deals moved; ${failed} deal${failed === 1 ? '' : 's'} failed to update.`,
        variant: 'destructive',
      });
    } else if (moved > 0 && failed > 0) {
      toast({
        title: 'Bulk Move Partially Complete',
        description: `Moved ${moved} deal${moved === 1 ? '' : 's'} to ${stageLabel}${staged > 0 ? ` (${staged} queued locally)` : ''}; ${failed} failed.`,
        variant: 'destructive',
      });
    } else if (staged > 0) {
      toast({
        title: 'Queued Locally',
        description: `${staged} deal${staged === 1 ? '' : 's'} moved to ${stageLabel} locally and pending sync${persisted > 0 ? ` (${persisted} persisted)` : ''}.`,
        variant: 'warning',
      });
    } else if (persisted > 0) {
      toast({
        title: 'Bulk Move Complete',
        description: `Moved ${persisted} deal${persisted === 1 ? '' : 's'} to ${stageLabel}.`,
        variant: 'success',
      });
    }

    return result;
  } catch (err: unknown) {
    const msg = formatDealErrorMessage(err, 'Unable to update deal stages. Please try again.');
    toast({
      title: 'Bulk Move Failed',
      description: msg,
      variant: 'destructive',
    });
    return {
      persistedIds: [],
      stagedIds: [],
      failedIds: eligibleIds,
      errors: [msg],
    };
  } finally {
    for (const id of eligibleIds) {
      busyDealIdsRef.current.delete(id);
    }
    setBusyDealIds((prev) => {
      const next = new Set(prev);
      for (const id of eligibleIds) {
        next.delete(id);
      }
      return next;
    });
  }
}
