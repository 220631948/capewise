/**
 * ============================================================
 * FILE: src/components/deals/kanban/KanbanBoard.tsx
 * PURPOSE:
 *   10-stage kanban board composition for the property deal
 *   pipeline. Hosts DndContext + per-stage KanbanColumn +
 *   KanbanCard, wiring drag-end to persisted stage updates via
 *   useDeals.updateDealStage (tenantId carried) and providing
 *   dropdown fallbacks for no-drag users. Horizontal scroll
 *   grid, snap, and empty-column placeholders included.
 *
 * RESPONSIBILITIES:
 *   - Create DndContext sensors (Pointer + Keyboard) with 6px threshold
 *   - Resolve drop target stage from over.id (deal id or column id)
 *   - Call onStageChange (parent's updateDealStage) on successful drop
 *   - Render 10 KanbanColumn instances in horizontal overflow
 *   - Render DragOverlay for dragged card feedback
 *   - Keep presentation separate from enrichment/business logic
 *
 * ARCHITECTURE ROLE:
 *   Board-level orchestrator consumed by DealsPage (kanban view).
 *   Receives already-enriched deals (zoning/FAR/capRate/rates/yield)
 *   and stage configs; delegates persistence upward. Uses extracted
 *   KanbanColumn and KanbanCard for leaf rendering.
 *
 * KEY ELEMENTS:
 *   - KanbanBoard (exported React.FC)
 *   - Props: stages (PipelineStageConfig[]), deals (enriched),
 *            onStageChange, onLocate, onAdvance, onPrev, filteredDeals?
 *
 * DEPENDENCIES:
 *   - react, @dnd-kit/core, @dnd-kit/sortable
 *   - @/components/deals/kanban/KanbanColumn, KanbanCard
 *   - @/types/domain (DealStage)
 *   - lucide-react (ArrowRight)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     stages (10), enriched deals (filtered or all), callbacks
 *   Output:
 *     Horizontal kanban JSX + drag-overlay, stage-change events
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Migrated empty-column placeholder and DragOverlay preview card from
 *     legacy bg-surface-800 and text-surface-* to canonical semantic role tokens
 *     (bg-elevated, border-border-default, text-fg-primary, text-fg-secondary).
 *   - Extracted from DealsPage's inline DndContext + DroppableColumn
 *     loop so DealsPage no longer owns drag plumbing directly
 *   - Horizontal scroll uses flex + overflow-x-auto + snap-x
 *
 * AI AGENT NOTES:
 *   - Do not re-sort deals here — parent provides filteredDeals
 *   - Keep stage order exactly PIPELINE_STAGES (lead → lost)
 *   - Use canonical semantic role tokens (bg-canvas/elevated/muted, text-fg-*, border-border-*) and primary-*
 *   - Drag id is deal.id; column id is stage; both strings
 * ============================================================
 */

import React, { useState } from 'react';
import {
  DndContext,
  closestCenter,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
} from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { ArrowRight } from 'lucide-react';
import { KanbanColumn } from './KanbanColumn';
import { KanbanCard } from './KanbanCard';
import type { PipelineStageConfig } from '@/pages/app/DealsPage';
import type { DealPriority, DealRecord, DealStage } from '@/types/domain';
import { formatZar } from '@/utils/formatters';

type EnrichedDeal = DealRecord & {
  zoning: string;
  floorFactor: number;
  capRate: number;
  monthlyRatesZar: number;
  netAnnualYield: number;
  priority: DealPriority;
};

interface KanbanBoardProps {
  stages: PipelineStageConfig[];
  deals: EnrichedDeal[];
  filteredDeals?: EnrichedDeal[];
  onStageChange: (dealId: string, newStage: DealStage) => Promise<boolean | void> | boolean | void;
  onLocate: (deal: DealRecord) => void;
  onAdvance: (dealId: string, stage: DealStage) => void;
  onPrev: (dealId: string, stage: DealStage) => void;
  onSelect?: (deal: DealRecord) => void;
  onBulkMove?: (fromStage: DealStage, toStage: DealStage, dealIds: string[]) => void;
  pendingDealIds?: Set<string>;
  isSyncingPending?: boolean;
  onRetrySync?: (dealId: string) => void;
  className?: string;
}

export const KanbanBoard: React.FC<KanbanBoardProps> = ({ stages, deals, filteredDeals, onStageChange, onLocate, onAdvance, onPrev, onSelect, onBulkMove, pendingDealIds, isSyncingPending = false, onRetrySync }) => {
  const [activeDragId, setActiveDragId] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const visibleDeals = filteredDeals ?? deals;

  const handleDragStart = (event: DragStartEvent) => setActiveDragId(String(event.active.id));

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveDragId(null);
    if (!over) return;
    const activeId = String(active.id);
    const overId = String(over.id);
    const activeDeal = visibleDeals.find(d => d.id === activeId);
    if (!activeDeal) return;
    const overDeal = visibleDeals.find(d => d.id === overId);
    const targetStage = (overDeal ? overDeal.stage : overId) as DealStage;
    if (!stages.some(s => s.id === targetStage)) return;
    if (activeDeal.stage === targetStage) return;
    await onStageChange(activeId, targetStage);
  };

  const activeDragDeal = activeDragId ? visibleDeals.find(d => d.id === activeDragId) : null;

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
      <div className="flex gap-4 items-start overflow-x-auto pb-6 scrollbar-thin snap-x">
        {stages.map(stg => {
          const stageDeals = visibleDeals.filter(d => d.stage === stg.id) as EnrichedDeal[];
          const stageValue = stageDeals.reduce((sum, d) => sum + (d.value || 0), 0);
          return (
            <KanbanColumn
              key={stg.id}
              id={stg.id}
              stageConfig={stg}
              deals={stageDeals}
              stageValueZar={stageValue}
              onBulkMove={
                onBulkMove
                  ? target => onBulkMove(stg.id, target, stageDeals.map(d => d.id))
                  : undefined
              }
            >
              {stageDeals.length === 0 ? (
                <div className="h-36 border border-dashed border-border-default rounded-xl flex flex-col items-center justify-center text-center p-3 text-fg-secondary text-xs font-mono gap-1">
                  <span>No active deals in {stg.badge}</span>
                  <span className="text-[11px] text-fg-secondary">Drag cards here</span>
                </div>
              ) : (
                stageDeals.map(deal => (
                  <KanbanCard
                    key={deal.id}
                    deal={deal}
                    stageConfig={stg}
                    isUnsynced={pendingDealIds?.has(deal.id) ?? false}
                    isSyncing={isSyncingPending}
                    onRetrySync={onRetrySync ? () => onRetrySync(deal.id) : undefined}
                    onLocate={() => onLocate(deal)}
                    onAdvance={() => onAdvance(deal.id, deal.stage as DealStage)}
                    onPrev={() => onPrev(deal.id, deal.stage as DealStage)}
                    onSelect={onSelect ? () => onSelect(deal) : undefined}
                  />
                ))
              )}
            </KanbanColumn>
          );
        })}
      </div>
      <DragOverlay>
        {activeDragDeal ? (
          <div className="w-[320px] rotate-2 shadow-2xl">
            <div className="bg-elevated border border-primary-500/40 rounded-xl p-3.5">
              <p className="text-sm font-bold text-fg-primary line-clamp-1">{activeDragDeal.projectName}</p>
              <p className="text-xs text-fg-secondary">
                {activeDragDeal.parcelId} · {formatZar(activeDragDeal.value)}
              </p>
              <p className="text-[11px] text-fg-secondary mt-1 flex items-center gap-1">
                <ArrowRight className="h-3 w-3" aria-hidden /> Drop on a stage column
              </p>
            </div>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
};

export default KanbanBoard;
