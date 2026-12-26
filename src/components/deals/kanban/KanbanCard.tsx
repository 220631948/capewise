/**
 * ============================================================
 * FILE: src/components/deals/kanban/KanbanCard.tsx
 * PURPOSE:
 *   Draggable kanban card for the 10-stage property deal pipeline.
 *   Renders value, priority, owner/assignee, dates, next action,
 *   erf linkage, and valuation-derived yield/score. Draggable via
 *   @dnd-kit sortable and also operable via dropdown/button fallback
 *   so the board is usable without drag. Persists stage moves via
 *   useDeals.updateDealStage (tenantId carried by hook).
 *
 * RESPONSIBILITIES:
 *   - Render deal metadata: projectName, parcelId/address, value,
 *     monthlyRatesZar, netAnnualYield/score, priority badge,
 *     assignedTo/ownerUid, createdAt/updatedAt, target date,
 *     nextAction, notes preview, erf link, zoning/FAR, evidence snapshot
 *   - Provide grip handle via useSortable listeners/attributes
 *   - Emit onLocate, onAdvance, onPrev, onSelect callbacks
 *   - Keep touch targets ≥44px and keyboard operable
 *
 * ARCHITECTURE ROLE:
 *   Leaf component of src/components/deals/kanban/KanbanBoard.
 *   Consumes enriched DealRecord (zoning, floorFactor, capRate,
 *   monthlyRatesZar, netAnnualYield) derived in DealsPage;
 *   does not fetch itself. Stateless presentation + drag harness.
 *
 * KEY ELEMENTS:
 *   - KanbanCard (exported React.FC)
 *   - Props: deal (enriched), stageConfig, onLocate, onAdvance, onPrev, onSelect
 *
 * DEPENDENCIES:
 *   - react
 *   - @dnd-kit/sortable (useSortable)
 *   - @dnd-kit/utilities (CSS)
 *   - react-router (Link)
 *   - @/types/domain (DealPriority, DealRecord)
 *   - @/lib/utils (cn)
 *   - lucide-react (GripVertical, MapPin, Calendar, Clock3, User, Building2, Map, FileText, ChevronLeft, ChevronRight, FileCheck, ShieldCheck)
 *
 * DATA FLOW:
 *   Input:
 *     deal (DealRecord & enriched fields), stageConfig (badge/color)
 *     callbacks for locate/advance/prev/select
 *   Output:
 *     Card JSX with drag transform/style and action buttons
 *
 * CHANGE NOTES:
 *   - Extracted from DealsPage DraggableDealCard inline definition
 *     into dedicated file per AGENTS.md §10 and MapPage god-file rule
 *   - Retains exact visual contract so existing exports/tests still pass
 *   - 2026-09-25: Added onSelect callback to open slide-over DealDossierDrawer,
 *     visual evidence dossier snapshot indicator, and surface-token compliance.
 *
 * AI AGENT NOTES:
 *   - Do not re-implement yield or CoCT math here — consume enriched deal
 *   - Tokens: surface-*, primary-* only, valid shades 50-950
 *   - All money in ZAR; nextActionForStage mirrors DealsPage for consistency
 * ============================================================
 */

import React from 'react';
import { Link } from 'react-router';
import {
  GripVertical,
  MapPin,
  Calendar,
  Clock3,
  User,
  Building2,
  Map as MapIcon,
  FileText,
  ChevronLeft,
  ChevronRight,
  FileCheck,
  RefreshCw,
  CloudOff,
  Pencil,
  Archive,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { cn } from '@/lib/utils';
import type { DealPriority, DealRecord } from '@/types/domain';
import type { PipelineStageConfig } from '@/pages/app/DealsPage';
import { formatZar } from '@/utils/formatters';

function nextActionForStage(stage: string): string {
  const map: Record<string, string> = {
    lead: 'Qualify & assign — confirm owner & mandate',
    qualified: 'Run site & zoning feasibility (DMS 2015)',
    site_analysis: 'Complete due diligence checklist & OSINT',
    due_diligence: 'Order valuation & GV2025 rates audit',
    valuation: 'Prepare offer terms & negotiation deck',
    negotiation: 'Issue LOI / offer and track acceptance',
    offer: 'Move to conveyancing — conditions precedent',
    under_contract: 'Lodge transfer & monitor registration',
    closed: 'Archive & hand over — no action',
    lost: 'Post-mortem & archive — no action',
  };
  return map[stage] ?? 'Update stage';
}

interface KanbanCardProps {
  deal: DealRecord & {
    zoning?: string | null;
    floorFactor?: number | null;
    capRate?: number | null;
    monthlyRatesZar: number;
    netAnnualYield?: number | null;
    priority: DealPriority;
  };
  stageConfig: PipelineStageConfig;
  assigneeLabel?: string;
  isUnsynced?: boolean;
  isSyncing?: boolean;
  onRetrySync?: () => void;
  onLocate: () => void;
  onAdvance: () => void;
  onPrev: () => void;
  onSelect?: () => void;
  onEdit?: () => void;
  onArchive?: () => void;
  onRestore?: () => void;
  onPermanentDelete?: () => void;
  canHardDelete?: boolean;
}

export const KanbanCard: React.FC<KanbanCardProps> = ({
  deal,
  stageConfig,
  assigneeLabel,
  isUnsynced = false,
  isSyncing = false,
  onRetrySync,
  onLocate,
  onAdvance,
  onPrev,
  onSelect,
  onEdit,
  onArchive,
  onRestore,
  onPermanentDelete,
  canHardDelete = false,
}) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: deal.id, data: { stage: deal.stage } });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };
  const assigned =
    assigneeLabel ||
    (deal.ownerUid === 'system' ? 'CapeWise Demo' : deal.ownerUid ? 'Team Member' : 'Unassigned');
  const updatedAt = typeof deal.updatedAt === 'string' ? deal.updatedAt.slice(0, 10) : '—';
  const createdAt = typeof deal.createdAt === 'string' ? deal.createdAt.slice(0, 10) : '—';
  const isArchived = Boolean(deal.archivedAt);
  const priorSnapshotsCount = Array.isArray(deal.dossierHistory) ? deal.dossierHistory.length : 0;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "relative bg-surface-800 hover:bg-surface-700 border border-surface-700/80 hover:border-primary-500/50 rounded-xl p-3.5 transition-all shadow-md group flex flex-col justify-between gap-2.5 text-left"
      )}
      role="article"
      aria-label={`${deal.projectName} — ${stageConfig.badge}`}
    >
      <div>
        <div className="flex items-start justify-between gap-2 mb-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              {...attributes}
              {...listeners}
              aria-label={`Drag ${deal.projectName}`}
              className="relative z-10 shrink-0 rounded p-0.5 text-surface-500 hover:text-surface-200 hover:bg-surface-700 cursor-grab active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[44px] min-w-[44px] flex items-center justify-center"
            >
              <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <h3 className="font-bold text-xs text-surface-100 group-hover:text-primary-400 transition-colors font-display line-clamp-1 min-w-0">
              {onSelect ? (
                <button
                  type="button"
                  onClick={onSelect}
                  className="text-left hover:underline cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  {deal.projectName}
                </button>
              ) : (
                deal.projectName
              )}
            </h3>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {isArchived && (
              <span className="inline-flex items-center gap-1 text-[9px] font-mono font-bold px-1.5 py-0.5 rounded uppercase border bg-surface-700 text-surface-300 border-surface-600 min-h-[20px]">
                Archived
              </span>
            )}
            {isUnsynced && (
              <span
                className="inline-flex items-center gap-1 text-[9px] font-mono font-bold px-1.5 py-0.5 rounded uppercase border bg-state-warning/20 text-state-warning border-state-warning/40 min-h-[20px]"
                title="Saved locally — pending cloud sync"
              >
                <CloudOff className="h-2.5 w-2.5" aria-hidden="true" />
                Unsynced
              </span>
            )}
            <span
              className={cn(
                'text-[9px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 uppercase border min-h-[20px] flex items-center',
                deal.priority === 'High'
                  ? 'bg-state-error/20 text-state-error border-state-error/30'
                  : deal.priority === 'Medium'
                    ? 'bg-state-warning/20 text-state-warning border-state-warning/30'
                    : 'bg-surface-700 text-surface-300 border-surface-600'
              )}
            >
              {deal.priority}
            </span>
          </div>
        </div>
        {isUnsynced && onRetrySync && (
          <div className="flex items-center justify-between gap-2 mb-2 px-2 py-1.5 rounded-lg bg-state-warning/10 border border-state-warning/30 text-[10px] font-mono text-state-warning">
            <span>Pending cloud sync</span>
            <button
              type="button"
              disabled={isSyncing}
              onClick={onRetrySync}
              className="inline-flex items-center gap-1 rounded px-2 py-1 font-bold bg-state-warning-bg hover:bg-state-warning/20 text-state-warning cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <RefreshCw className={cn('h-3 w-3', isSyncing && 'animate-spin')} aria-hidden="true" />
              Retry Sync
            </button>
          </div>
        )}
        <div className="text-[11px] text-surface-300 font-sans flex items-center gap-1 mb-2 line-clamp-1">
          <MapPin className="h-3 w-3 text-surface-500 shrink-0" aria-hidden />
          <span className="font-mono text-surface-400">[{deal.parcelId}]</span>
          <span className="truncate">{deal.address || 'Cape Town Metro'}</span>
        </div>
        <div className="flex items-baseline justify-between mb-2 gap-2">
          <div className="font-mono text-sm font-bold text-state-success">{formatZar(deal.value)}</div>
          <div className="text-[10px] font-mono text-state-warning font-bold bg-state-warning/10 px-1.5 py-0.5 rounded shrink-0">
            {deal.netAnnualYield != null ? `${deal.netAnnualYield}% Yield` : 'Yield —'}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-1 text-[10px] font-mono text-surface-400 bg-surface-900/80 p-2 rounded-lg border border-surface-800 mb-2">
          <div>
            <span className="text-surface-500 block">Est. Rates (CoCT):</span>
            <span className="text-surface-200 font-semibold">{formatZar(deal.monthlyRatesZar)}/mo</span>
            <span className="block text-[9px] text-surface-500">(taxable×rate)/12</span>
          </div>
          <div>
            <span className="text-surface-500 block">FAR / Zoning:</span>
            <span className="text-primary-300 font-semibold">
              {deal.floorFactor != null ? `${deal.floorFactor} FAR` : '—'} ({deal.zoning || 'Not recorded'})
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5 text-[10px] font-mono text-surface-400 mb-2">
          <span className="inline-flex items-center gap-1 bg-surface-900 px-2 py-1 rounded-full border border-surface-800">
            <User className="h-3 w-3" aria-hidden />
            {assigned}
          </span>
          <span className="inline-flex items-center gap-1 bg-surface-900 px-2 py-1 rounded-full border border-surface-800">
            <Clock3 className="h-3 w-3" aria-hidden />
            {createdAt} → {updatedAt}
          </span>
          {deal.expectedCloseDate && (
            <span className="inline-flex items-center gap-1 bg-surface-900 px-2 py-1 rounded-full border border-surface-800">
              <Calendar className="h-3 w-3" aria-hidden />
              Target {String(deal.expectedCloseDate)}
            </span>
          )}
        </div>

        {deal.evidenceDossier && (
          <div className="flex items-center gap-1.5 text-[9px] font-mono mb-2 flex-wrap">
            <span className="inline-flex items-center gap-1 bg-primary-500/10 text-primary-400 border border-primary-500/20 px-2 py-0.5 rounded-full">
              <FileCheck className="h-3 w-3" />
              v{deal.evidenceDossier.snapshotVersion} Snapshot
              {priorSnapshotsCount > 0 ? ` (${priorSnapshotsCount} prior)` : ''}
            </span>
            {deal.evidenceDossier.dueDiligenceChecklist && deal.evidenceDossier.dueDiligenceChecklist.length > 0 && (
              <span className={cn(
                "px-1.5 py-0.5 rounded-full border text-[9px]",
                deal.evidenceDossier.dueDiligenceChecklist.filter(i => i.status === 'verified').length === deal.evidenceDossier.dueDiligenceChecklist.length
                  ? "bg-state-success/10 text-state-success border-state-success/20"
                  : "bg-state-warning/10 text-state-warning border-state-warning/20"
              )}>
                DD: {deal.evidenceDossier.dueDiligenceChecklist.filter(i => i.status === 'verified').length}/{deal.evidenceDossier.dueDiligenceChecklist.length}
              </span>
            )}
          </div>
        )}

        <p className="text-[10px] text-surface-300 bg-surface-900/60 p-2 rounded-lg border border-surface-800 mb-1 leading-relaxed">
          <span className="font-semibold text-surface-200">Next:</span> {nextActionForStage(deal.stage as string)}
        </p>
        {deal.notes && <p className="text-[10px] text-surface-400 font-light line-clamp-2 bg-surface-900/60 p-2 rounded-lg border border-surface-800">{deal.notes}</p>}
      </div>
      <div className="flex items-center justify-between pt-2 border-t border-surface-700/80 text-xs gap-1">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={onLocate}
            className="min-h-[44px] text-[11px] text-primary-400 hover:text-primary-300 flex items-center gap-1 font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded px-1"
            title="Inspect on Map"
          >
            <MapIcon className="h-3 w-3" aria-hidden /> Map
          </button>
          {onSelect ? (
            <button
              type="button"
              onClick={onSelect}
              className="min-h-[44px] text-[11px] text-surface-400 hover:text-surface-100 flex items-center gap-1 font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus-ring rounded px-1"
              title="Open In-Pipeline Intelligence Dossier"
            >
              <FileText className="h-3 w-3" aria-hidden /> Dossier
            </button>
          ) : (
            <Link to={`/app/parcel/${deal.parcelId}`} className="min-h-[44px] text-[11px] text-surface-400 hover:text-surface-100 flex items-center gap-1 font-medium" title="View Parcel Dossier">
              <FileText className="h-3 w-3" aria-hidden /> Dossier
            </Link>
          )}
          <Link to={`/app/parcel/${deal.parcelId}`} className="hidden sm:inline-flex min-h-[44px] text-[11px] text-surface-500 hover:text-surface-100 items-center gap-1">
            <Building2 className="h-3 w-3" aria-hidden /> ERF
          </Link>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {!isArchived && onEdit && (
            <button
              type="button"
              onClick={onEdit}
              aria-label={`Edit ${deal.projectName}`}
              className="p-1 rounded bg-surface-700 hover:bg-surface-600 text-surface-300 hover:text-surface-100 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[44px] min-w-[44px] flex items-center justify-center"
              title="Edit Deal"
            >
              <Pencil className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
          {!isArchived && onArchive && (
            <button
              type="button"
              onClick={onArchive}
              aria-label={`Archive ${deal.projectName}`}
              className="p-1 rounded bg-surface-700 hover:bg-state-warning/20 text-surface-300 hover:text-state-warning transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[44px] min-w-[44px] flex items-center justify-center"
              title="Archive Deal"
            >
              <Archive className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
          {isArchived && onRestore && (
            <button
              type="button"
              onClick={onRestore}
              aria-label={`Restore ${deal.projectName}`}
              className="p-1 rounded bg-surface-700 hover:bg-state-success/20 text-surface-300 hover:text-state-success transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[44px] min-w-[44px] flex items-center justify-center"
              title="Restore Deal"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
          {isArchived && canHardDelete && onPermanentDelete && (
            <button
              type="button"
              onClick={onPermanentDelete}
              aria-label={`Permanently delete ${deal.projectName}`}
              className="p-1 rounded bg-surface-700 hover:bg-state-error/20 text-surface-300 hover:text-state-error transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[44px] min-w-[44px] flex items-center justify-center"
              title="Permanently Delete Deal"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
          {!isArchived && deal.stage !== 'lead' && (
            <button
              type="button"
              onClick={onPrev}
              aria-label={`Move ${deal.projectName} to previous stage`}
              className="p-1 rounded bg-surface-700 hover:bg-surface-600 text-surface-300 hover:text-surface-100 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[44px] min-w-[44px] flex items-center justify-center"
              title="Previous Stage"
            >
              <ChevronLeft className="h-3 w-3" aria-hidden />
            </button>
          )}
          {!isArchived && deal.stage !== 'closed' && deal.stage !== 'lost' && (
            <button
              type="button"
              onClick={onAdvance}
              aria-label={`Advance ${deal.projectName} to next stage`}
              className="p-1 rounded bg-primary-600 hover:bg-primary-500 text-surface-50 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[44px] min-w-[44px] flex items-center justify-center"
              title="Advance Stage"
            >
              <ChevronRight className="h-3 w-3" aria-hidden />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default KanbanCard;
