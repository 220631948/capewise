/**
 * ============================================================
 * FILE: src/components/deals/kanban/KanbanColumn.tsx
 * PURPOSE:
 *   Droppable column shell for the 10-stage kanban board.
 *   Wraps a SortableContext vertical list and renders the
 *   column header (stage label, count, value, drop hint) with
 *   a bulk stage-move dropdown fallback for keyboard/no-drag
 *   users. Reflects tenant-scoped persistence via parent board's
 *   updateDealStage handler.
 *
 * RESPONSIBILITIES:
 *   - Provide droppable ref via useDroppable (id = stage)
 *   - Render header: label, badge, count, stage value, drop hint
 *   - Host bulk-move <select> that moves all cards in column at once
 *   - Host SortableContext for cards (verticalListSortingStrategy)
 *   - Apply isOver ring when a dragged card hovers
 *
 * ARCHITECTURE ROLE:
 *   Container used by KanbanBoard for each of the 10 canonical
 *   stages (DEAL_STAGES_ORDERED). Receives filtered deals for
 *   its stage, stageConfig (color/border/bg), and callbacks.
 *   Presentation + droppable harness only.
 *
 * KEY ELEMENTS:
 *   - KanbanColumn (exported React.FC)
 *   - Props: id (DealStage), stageConfig, deals, children (cards)
 *            onBulkMove? (stage => void)
 *
 * DEPENDENCIES:
 *   - react
 *   - @dnd-kit/core (useDroppable)
 *   - @dnd-kit/sortable (SortableContext, verticalListSortingStrategy)
 *   - @/lib/utils (cn)
 *   - lucide-react (Tag)
 *   - @/types/domain (DealStage)
 *
 * DATA FLOW:
 *   Input:
 *     stage id, stageConfig, deals[] for header stats, bulk handler
 *   Output:
 *     Droppable column JSX with SortableContext and header UI
 *
 * CHANGE NOTES:
 *   - Extracted from DealsPage DroppableColumn inline definition
 *     to satisfy god-file and extraction constraints
 *   - Bulk dropdown retained as accessibility fallback for drag
 *
 * AI AGENT NOTES:
 *   - Keep id exactly DEAL_STAGE value — Droppable id is stage identity
 *   - Use surface-* primary-* tokens only, valid shades 50-950
 *   - Do not mutate deals here; parent board owns stage persistence
 * ============================================================
 */

import React from 'react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { cn } from '@/lib/utils';
import { Tag } from 'lucide-react';
import type { PipelineStageConfig } from '@/pages/app/DealsPage';
import type { DealStage } from '@/types/domain';
import { PIPELINE_STAGES } from '@/pages/app/DealsPage';

interface KanbanColumnProps {
  id: DealStage;
  stageConfig: PipelineStageConfig;
  deals: Array<{ id: string }>;
  children: React.ReactNode;
  stageValueZar?: number;
  onBulkMove?: (target: DealStage) => void;
  className?: string;
}

function formatZar(val: number) {
  return new Intl.NumberFormat('en-ZA', {
    style: 'currency',
    currency: 'ZAR',
    maximumFractionDigits: 0,
  }).format(val);
}

export const KanbanColumn: React.FC<KanbanColumnProps> = ({
  id,
  stageConfig,
  deals,
  children,
  stageValueZar = 0,
  onBulkMove,
  className,
}) => {
  const { setNodeRef, isOver } = useDroppable({ id });
  const dealIds = deals.map((d) => d.id);
  return (
    <div
      ref={setNodeRef}
      className={cn(
        'bg-surface-900/60 border border-surface-800/80 rounded-2xl p-3.5 flex flex-col min-h-[600px] w-[320px] shrink-0 backdrop-blur-xl snap-start',
        isOver && 'ring-2 ring-primary-500/30 bg-primary-500/5',
        className
      )}
    >
      <div className="border-b border-surface-800 pb-3 mb-3">
        <div className="flex items-center justify-between mb-1">
          <span
            className={cn(
              'text-xs font-bold font-display uppercase tracking-wider',
              stageConfig.color
            )}
          >
            {stageConfig.label}
          </span>
          <span className="text-xs font-mono font-bold bg-surface-800 px-2 py-0.5 rounded-full text-surface-300">
            {deals.length}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-mono text-surface-400">{formatZar(stageValueZar)}</span>
          <span className="text-[10px] font-mono text-surface-500">
            Drop to move · use grip to drag
          </span>
        </div>
        {onBulkMove && (
          <label className="mt-2 flex items-center gap-1.5 text-[11px] text-surface-400">
            <span className="inline-flex items-center gap-1">
              <Tag className="h-3 w-3" aria-hidden />
              Stage
            </span>
            <select
              value={id}
              onChange={(e) => onBulkMove(e.target.value as DealStage)}
              className="ml-auto bg-surface-900 border border-surface-700 rounded-lg px-2 py-1 text-xs text-surface-200 min-h-[44px]"
              aria-label={`Bulk move ${stageConfig.label} deals`}
            >
              {PIPELINE_STAGES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.badge}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <SortableContext id={id} items={dealIds} strategy={verticalListSortingStrategy}>
        <div className="space-y-3 flex-1 overflow-y-auto pr-1">{children}</div>
      </SortableContext>
    </div>
  );
};

export default KanbanColumn;
