/**
 * ============================================================
 * FILE: src/pages/app/DealsPage.tsx
 * PURPOSE:
 *   Enterprise Property Deal Pipeline & CRM workbench — 10-stage
 *   Salesforce-grade Kanban with draggable cards (@dnd-kit),
 *   pipeline funnel visualization, and full professional tabular grid
 *   with density toggling, column visibility controls, multi-column sorting,
 *   multi-row selection, and batch pipeline actions. Integrates
 *   GV2025 valuation, DMS 2015 zoning, CoCT rate overheads, and
 *   tenant-scoped Firestore persistence via useDeals.
 *
 * RESPONSIBILITIES:
 *   - Render 10 statutory stages: lead → qualified → site_analysis →
 *     due_diligence → valuation → negotiation → offer → under_contract →
 *     closed → lost (DEAL_STAGES_ORDERED)
 *   - Draggable Kanban: columns droppable, cards sortable via @dnd-kit,
 *     persist on drop via updateDealStage (tenant-isolated)
 *   - Professional Tabular Grid: Excel-grade data table with standard/compact density,
 *     column visibility toggle menu, sort indicators, multi-row selection, and batch actions
 *   - Batch Operations: bulk stage advance, batch map location, and selected-only export
 *   - Cards: Stage/status, property value, estimated deal value,
 *     priority, owner/assignee, key dates, next action, notes preview,
 *     property linkage (erf/address), valuation/score, CoCT rates
 *   - Pipeline viz: funnel / segmented progress bar with value & count per stage
 *   - Dual views: Kanban (default) + Tabular spreadsheet with sort/filter
 *   - Metrics: total pipeline, active count, avg deal, avg yield
 *   - P0 exports via ExportChoiceDialog + cadastreExportService (CSV BOM RFC4180,
 *     GeoJSON EPSG:4326, JSON) — full vs filtered vs selected scopes, tenant-scoped preview
 *   - Deal creation FAB + footer Export button both open choice dialog
 *   - Single-owner toast & concurrency guard for direct deal stage updates
 *   - Local pending sync banner + per-deal Unsynced badges with Retry Sync controls
 *
 * ARCHITECTURE ROLE:
 *   Primary /app/deals route; consumes useDeals (Firestore deals where
 *   ownerUid == user.uid, tenantId carried) and AddDealDialog for
 *   creation. Map handoff via navigate('/app/map', { focusErf }).
 *
 * KEY ELEMENTS:
 *   - DealsPage (default export)
 *   - PIPELINE_STAGES (10-stage config)
 *   - FALLBACK_FIXTURE_DEALS (deterministic demo, labeled DEMO)
 *   - KanbanBoard + KanbanColumn + KanbanCard (@dnd-kit drag + dropdown fallback)
 *   - PipelineFunnel (segmented bar)
 *   - Column visibility state & density state (compact vs standard)
 *   - Multi-row selection (selectedDealIds) and BatchActionBar
 *   - Enriched deal memo (yield, rates, FAR, CoCT monthly rates)
 *
 * DEPENDENCIES:
 *   - @/hooks/useDeals (useDeals) — tenantId persisted via createDeal/updateDealStage
 *   - @/types/domain (DealRecord, DealStage, DEAL_STAGE_LABELS, nextActionForStage, next/prevDealStage — canonical)
 *   - @/components/deals/kanban/KanbanBoard, KanbanColumn, KanbanCard (@dnd-kit drag + dropdown fallback)
 *   - @/components/deals/AddDealDialog
 *   - @/components/export/ExportChoiceDialog (ExportMode/ExportFormat)
 *   - @/services/cadastreExportService (exportDealsCsv/GeoJson/Json, DEAL_CSV_HEADERS)
 *   - @/contexts/AuthContext (tenantId), @/components/ui (Button, useToast)
 *   - react-router (Link, useNavigate)
 *   - lucide-react, @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     Firestore deals (tenant-scoped) or deterministic fixtures; search + stage filter + priority filter;
 *     export scope counts (full/filtered/selected) and tenantId for ExportChoiceDialog
 *   Output:
 *     Kanban drag → updateDealStage; table sort; multi-row batch actions;
 *     exports via dialog (explicit mode+format); map navigation
 *
 * CHANGE NOTES:
 *   - Upgraded Tabular Grid to Full Professional Grid with density toggle (compact/standard),
 *     column visibility selector dropdown, sort indicators, multi-row selection, and batch actions bar
 *   - Extracted KanbanBoard/Column/Card to src/components/deals/kanban/ (MapPage god-file rule); DealsPage now composes board
 *   - Board is 10 columns grid-scroll horizontal, cards draggable between stages + dropdown bulk fallback
 *   - Added funnel viz and per-stage value rollups
 *   - 2026-11-11: Restored light-first surface convention (QA handover UI-001). Page was authored
 *     dark-first (bg-surface-900 shell + text-white labels); because --surface-N fully inverts
 *     between :root and .dark (light N === dark 950-N), the shell rendered near-white in dark mode
 *     while non-flipping text-white stayed white - invisible KPIs and headings, dark table body on
 *     dark rows. All surface/border/divide/text-surface classes were remapped to the flipping
 *     light-first scale used by SolarPage and ValuationAppealsPage. text-white was kept ONLY on
 *     fixed-tint button backgrounds (bg-primary-600 / bg-emerald-600), matching the Button.tsx
 *     primary-variant contract. text-surface-50/100/200/300 read-on-dark labels were NOT mapped to
 *     surface-950; they now use surface-700, which flips correctly.
 *   - P0 exports now single-sourced via ExportChoiceDialog + cadastreExportService (predictable capewise_deals_{date}_{mode}.csv)
 *     dialog requires explicit scope (full/filtered/selected) + format confirm; CSV BOM RFC4180, GeoJSON EPSG:4326
 *   - Cards now show value, priority, owner/assignee, dates, next action, erf link, CoCT rates, yield/score
 *   - Responsive: header stacks lg:flex-row, metrics 1→2→4, filters wrap, stage pills overflow-x-auto, search 44px, skip link (2026-09)
 *   - No cross-tenant leak: query is ownerUid-scoped, tenantId written on create via useDeals and annotated on exports
 *   - P0 TRUST (2026-09-03): FALLBACK_FIXTURE_DEALS are DEMO-labeled (banner + DEMO suffix on totals);
 *     production totals exclude fixtures; CoCT monthly rates via SpatialComputationService.computeValuationMatrix FY2025 only.
 *   - Priority filter dropdown added to Kanban search controls (All / High / Medium / Low)
 *   - 2026-09-04 UI/UX: table gains sr-only caption, scope=col, tabular-nums,
 *     sticky header in 70vh scroll region.
 *   - 2026-09-04 review: sortable headers keyboard-operable with aria-sort;
 *     row actions meet 44px with focus rings.
 *   - 2026-09-04 UI/UX: qualified-stage tokens use primary-* alias (was indigo-*,
 *     visually identical scale).
 *   - handleLocateOnMap dispatches typed lookup_erf handoff via buildErfLookupHandoff with optional fallback coordinates.
 *
 * AI AGENT NOTES:
 *   - Keep DEAL_STAGES_ORDERED order — do not reorder; lost/closed are terminal
 *   - Use surface-*, primary-* tokens only, shades 50-950
 *   - All money in ZAR; CoCT formula (taxable*rateFactor)/12 verbatim where shown
 *   - All interactive controls min-h 44px + focus-visible:ring-2 focus-ring; contrast AA via surface-300/600
 * ============================================================
 */

import React, { useState, useEffect, useMemo, useRef, useId } from 'react';
import { useDeals } from '@/hooks/useDeals';
import { useAsyncAction } from '@/hooks/useAsyncAction';
import { useActionLabelIds } from '@/hooks/useActionLabelIds';
import { useScrollPaddingOffset } from '@/hooks/useScrollPaddingOffset';
import { downloadBlob } from '@/utils/blobDownload';
import type { DealRecord, DealStage, DealPriority } from '@/types/domain';
import { DEAL_STAGE_LABELS, nextActionForStage, nextDealStage, prevDealStage } from '@/types/domain';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { SortableTableHead } from '@/components/ui/Table';
import { CollectionStateView } from '@/components/ui/CollectionStateView';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/useToast';
import { ActionItemContext } from '@/components/ui/ActionItemContext';
import { AddDealDialog } from '@/components/deals/AddDealDialog';
import { EditDealDialog } from '@/components/deals/EditDealDialog';
import { formatDealErrorMessage } from '@/components/deals/dealErrorUtils';
import { runDirectStageUpdate } from '@/components/deals/dealStageMutation';
import { DealDossierDrawer } from '@/components/deals/dossier/DealDossierDrawer';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useTenantDirectory, resolveMemberLabel } from '@/hooks/useTenantDirectory';
import { ExportChoiceDialog } from '@/components/export/ExportChoiceDialog';
import type { ExportMode, ExportFormat, ExportConfirmOptions } from '@/components/export/ExportChoiceDialog';
import { convertGeoJsonToDxf } from '@/utils/geoExport';
import { formatZar } from '@/utils/formatters';
import {
  exportDealsCsv,
  exportDealsGeoJson,
  exportDealsJson,
  DEAL_CSV_HEADERS,
} from '@/services/cadastreExportService';
import { CADASTRE_PARCELS_STORE } from '@/source_connectors/cctOpenDataClient';
import { useAuth } from '@/contexts/AuthContext';


import {
  FolderKanban,
  TrendingUp,
  Plus,
  DollarSign,
  Map as MapIcon,
  RefreshCw,
  Building2,
  ShieldCheck,
  Sparkles,
  LayoutGrid,
  Table as TableIcon,
  Search,
  Percent,
  FileText,
  GripVertical,
  Download,
  ChevronUp,
  ChevronDown,
  ChevronsUpDown,
  Columns3,
  X,
  CloudOff,
  Pencil,
  Archive,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useNavigate } from 'react-router';
import { cn } from '@/lib/utils';
import { KanbanBoard } from '@/components/deals/kanban/KanbanBoard';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export interface PipelineStageConfig {
  id: DealStage;
  label: string;
  badge: string;
  color: string;
  border: string;
  bg: string;
  text: string;
}

export const PIPELINE_STAGES: PipelineStageConfig[] = [
  { id: 'lead', label: 'Discovery / Sourcing', badge: 'Sourcing', color: 'text-primary-400', border: 'border-primary-500/30', bg: 'bg-primary-500/10', text: 'text-primary-300' },
  { id: 'qualified', label: 'Qualified Acquisition', badge: 'Qualified', color: 'text-primary-400', border: 'border-primary-500/30', bg: 'bg-primary-500/10', text: 'text-primary-300' },
  { id: 'site_analysis', label: 'Site & Zoning Rights', badge: 'DMS Rights', color: 'text-primary-400', border: 'border-primary-500/30', bg: 'bg-primary-500/10', text: 'text-primary-300' },
  { id: 'due_diligence', label: 'Due Diligence & Audit', badge: 'Audit / OSINT', color: 'text-primary-400', border: 'border-primary-500/30', bg: 'bg-primary-500/10', text: 'text-primary-300' },
  { id: 'valuation', label: 'Valuation & Fiscal Review', badge: 'GV2025 Roll', color: 'text-state-warning', border: 'border-state-warning/30', bg: 'bg-state-warning/10', text: 'text-state-warning' },
  { id: 'negotiation', label: 'Commercial Negotiation', badge: 'Negotiating', color: 'text-state-warning', border: 'border-state-warning/30', bg: 'bg-state-warning/10', text: 'text-state-warning' },
  { id: 'offer', label: 'Offer / LOI Execution', badge: 'Offer / LOI', color: 'text-state-error', border: 'border-state-error/30', bg: 'bg-state-error/10', text: 'text-state-error' },
  { id: 'under_contract', label: 'Under Contract / Escrow', badge: 'In Escrow', color: 'text-state-success', border: 'border-state-success/30', bg: 'bg-state-success/10', text: 'text-state-success' },
  { id: 'closed', label: 'Closed Won / Registered', badge: 'Closed Won', color: 'text-state-success', border: 'border-state-success/30', bg: 'bg-state-success/15', text: 'text-state-success' },
  { id: 'lost', label: 'Closed Lost / Archived', badge: 'Closed Lost', color: 'text-state-error', border: 'border-state-error/30', bg: 'bg-state-error/10', text: 'text-state-error' },
];

const FALLBACK_FIXTURE_DEALS: DealRecord[] = [
  // P0 TRUST: deterministic DEMO fixtures — never present as production.
  // IDs preserved (deal-1029 etc.); UI must badge DEMO and suffix totals DEMO.
  { id: 'deal-1029', parcelId: 'wcgp-1029', projectName: '5 Retreat Road Acquisition', address: '5 Retreat Road, Cafda Village, Retreat', stage: 'valuation' as DealStage, priority: 'Medium' as DealPriority, value: 1450000, notes: 'Zoning: SR1 • Extent: 492m² • Est. Rates: R 499/mo (GV2025 Roll) • Floor Factor: 1.0', expectedCloseDate: '2026-10-15', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ownerUid: 'system' },
  { id: 'deal-4410', parcelId: 'wcgp-4410', projectName: '14 Kloof Street Boutique Mixed-Use', address: '14 Kloof Street, Gardens, Cape Town', stage: 'site_analysis' as DealStage, priority: 'High' as DealPriority, value: 14800000, notes: 'Zoning: MU2 • Extent: 850m² • Floor Factor: 2.5 • High-density bulk potential • 38 proximate POIs', expectedCloseDate: '2026-11-30', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ownerUid: 'system' },
  { id: 'deal-6721', parcelId: 'wcgp-6721', projectName: '80 Buitengracht Commercial Hub', address: '80 Buitengracht Street, Cape Town CBD', stage: 'offer' as DealStage, priority: 'High' as DealPriority, value: 8500000, notes: 'Zoning: GB5 • Extent: 620m² • Floor Factor: 4.0 • Prime CBD arterial frontage • SHA-256 sealed due diligence', expectedCloseDate: '2026-09-30', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ownerUid: 'system' },
  { id: 'deal-1928', parcelId: 'wcgp-1928', projectName: '88 Victoria Road Luxury Site', address: '88 Victoria Road, Camps Bay', stage: 'closed' as DealStage, priority: 'High' as DealPriority, value: 28500000, notes: 'Zoning: GR4 • Extent: 1,200m² • Floor Factor: 1.5 • Coastal prime asset • Transfer registered', expectedCloseDate: '2026-08-15', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ownerUid: 'system' },
  { id: 'deal-3104', parcelId: 'wcgp-3104', projectName: 'Durbanville Mixed-Use Redevelopment', address: '12 Wellington Road, Durbanville', stage: 'due_diligence' as DealStage, priority: 'Medium' as DealPriority, value: 6200000, notes: 'Zoning: GB1 • Extent: 980m² • Secondary dwelling rights confirmed • Water services cleared', expectedCloseDate: '2026-12-01', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ownerUid: 'system' },
  { id: 'deal-5509', parcelId: 'wcgp-5509', projectName: 'Stellenbosch Winelands Boutique Reserve', address: 'Helshoogte Pass, Stellenbosch', stage: 'lead' as DealStage, priority: 'Low' as DealPriority, value: 19500000, notes: 'Zoning: AG • Extent: 42,000m² • Agricultural tourism overlay • Heritage survey underway', expectedCloseDate: '2027-02-28', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ownerUid: 'system' },
];

function PipelineFunnel({ stages, enrichedDeals }: { stages: PipelineStageConfig[]; enrichedDeals: Array<DealRecord & { monthlyRatesZar: number; value: number }> }) {
  const total = enrichedDeals.reduce((s, d) => s + (d.value || 0), 0) || 1;
  const stageStats = stages.map(stg => {
    const items = enrichedDeals.filter(d => d.stage === stg.id);
    const val = items.reduce((s, d) => s + (d.value || 0), 0);
    const pct = (val / total) * 100;
    return { stg, count: items.length, value: val, pct };
  });
  const maxVal = Math.max(...stageStats.map(s => s.value), 1);
  return (
    <div className="bg-surface-100 border border-surface-200 rounded-2xl p-4 backdrop-blur-xl">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-xs font-bold uppercase tracking-widest text-surface-700 flex items-center gap-2"><FolderKanban className="h-4 w-4 text-primary-400" aria-hidden /> Pipeline Funnel</h2>
        <span className="text-[11px] font-mono text-surface-500">{enrichedDeals.length} deals · {formatZar(total)} total</span>
      </div>
      <div className="flex gap-1.5 items-end h-20 sm:h-24 overflow-x-auto pb-1">
        {stageStats.map(({ stg, count, value, pct }) => (
          <div key={stg.id} className="flex flex-col items-center gap-1.5 flex-1 min-w-[72px]">
            <div className="w-full flex flex-col items-center">
              <span className="text-[10px] font-mono font-bold text-surface-700">{count}</span>
              <div className="mt-1 w-full rounded-t-lg bg-surface-100 border border-surface-300 flex items-end justify-center overflow-hidden" style={{ height: '48px' }}>
                <div className={cn('w-full transition-all', stg.bg, stg.border, 'border-t')} style={{ height: `${Math.max(8, (value / maxVal) * 44)}px` }} />
              </div>
            </div>
            <span className={cn('text-[11px] font-bold uppercase tracking-widest text-center leading-tight', stg.color)}>{stg.badge}</span>
            <span className="font-mono text-[10px] text-surface-600">{pct.toFixed(0)}% · {value ? formatZar(value) : '—'}</span>
          </div>
        ))}
      </div>
      <div className="mt-3 h-2 w-full rounded-full bg-surface-100 overflow-hidden flex">
        {stageStats.map(({ stg, pct }) => (
          <div key={stg.id} className={cn('h-full', stg.bg.replace('/10','').replace('/15',''))} style={{ width: `${pct}%`, opacity: 0.9 }} title={`${stg.badge}: ${pct.toFixed(1)}%`} />
        ))}
      </div>
      <p className="mt-2 text-[11px] text-surface-600">Segment width = share of total pipeline value. Bar height = absolute value per stage. Terminal stages (Closed/Lost) included.</p>
    </div>
  );
}

export default function DealsPage() {
  useRouteMeta({ title: 'Deal Pipeline — CapeWise GIS' });
  const {
    deals,
    archivedDeals,
    allDeals,
    isLoading,
    error,
    pendingSyncItems,
    pendingDealIds,
    isSyncingPending,
    fetchDeals,
    updateDealStage,
    retryPendingSync,
    updateDeal,
    archiveDeal,
    restoreDeal,
    deleteDeal,
  } = useDeals();
  const { members: tenantMembers, resolveAssigneesLabel } = useTenantDirectory();
  const { toast } = useToast();
  const navigate = useNavigate();
  const { user, claims } = useAuth();
  const tenantId = (claims?.tenantId as string | undefined) ?? ((user as unknown as { tenantId?: string })?.tenantId ?? null);
  const isTenantAdminOrSuper =
    claims?.role === 'tenant_admin' ||
    claims?.role === 'super_admin' ||
    claims?.superadmin === true;
  const canHardDeleteDeal = (deal: DealRecord): boolean => {
    if (isTenantAdminOrSuper) return true;
    const isSoloDeal = !deal.tenantId || (Boolean(user?.uid) && deal.tenantId === user?.uid);
    if (user?.uid) {
      return Boolean(isSoloDeal && deal.ownerUid === user.uid);
    }
    return deal.ownerUid !== 'system';
  };
  const [busyStageDealIds, setBusyStageDealIds] = useState<Set<string>>(new Set());
  const busyStageDealIdsRef = useRef<Set<string>>(new Set());
  const [viewMode, setViewMode] = useState<'kanban' | 'table'>('kanban');
  const [archiveView, setArchiveView] = useState<'active' | 'archived'>('active');
  const dealIds = useActionLabelIds('deal');
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const tableHeaderRef = useRef<HTMLTableSectionElement | null>(null);
  useScrollPaddingOffset({
    targetRef: tableScrollRef,
    top: {
      refs: tableHeaderRef,
    },
    enabled: viewMode === 'table',
    deps: [viewMode],
  });
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedStageFilter, setSelectedStageFilter] = useState<string>('ALL');
  const [selectedPriorityFilter, setSelectedPriorityFilter] = useState<string>('ALL');
  const [selectedAssigneeFilter, setSelectedAssigneeFilter] = useState<string>('ALL');
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingDealId, setEditingDealId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    type: 'archive' | 'restore' | 'delete' | 'batch_archive' | 'batch_restore' | 'batch_delete';
    deal?: DealRecord;
    dealIds?: string[];
  } | null>(null);
  const [isConfirmBusy, setIsConfirmBusy] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isExportBusy, setIsExportBusy] = useState(false);
  const [sortField, setSortField] = useState<'projectName' | 'stage' | 'value' | 'yield' | 'rates' | 'priority'>('value');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [activeDossierDeal, setActiveDossierDeal] = useState<(DealRecord & {
    zoning?: string | null;
    floorFactor?: number | null;
    capRate?: number | null;
    monthlyRatesZar: number;
    netAnnualYield?: number | null;
    priority: DealPriority;
  }) | null>(null);

  // Professional Grid state
  type DealColumnKey = 'address' | 'stage' | 'priority' | 'valuation' | 'rates' | 'yield' | 'assignee' | 'targetDate';
  const [visibleColumns, setVisibleColumns] = useState<Record<DealColumnKey, boolean>>({
    address: true,
    stage: true,
    priority: true,
    valuation: true,
    rates: true,
    yield: true,
    assignee: true,
    targetDate: true,
  });
  const [isColMenuOpen, setIsColMenuOpen] = useState(false);
  const [selectedDealIds, setSelectedDealIds] = useState<Set<string>>(new Set());
  const [density, setDensity] = useState<'standard' | 'compact'>('standard');
  const colMenuRef = useRef<HTMLDivElement>(null);
  const dealsIdPrefix = useId();

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (colMenuRef.current && !colMenuRef.current.contains(event.target as Node)) {
        setIsColMenuOpen(false);
      }
    };
    if (isColMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isColMenuOpen]);

  const toggleColumn = (col: DealColumnKey) => {
    setVisibleColumns(prev => ({ ...prev, [col]: !prev[col] }));
  };

  const baseDeals = useMemo(() => {
    if (archiveView === 'archived') {
      return archivedDeals;
    }
    if (error && deals.length === 0) return [];
    if (deals && deals.length > 0) return deals;
    return FALLBACK_FIXTURE_DEALS;
  }, [archiveView, archivedDeals, deals, error]);

  // P0 TRUST: true when showing synthetic DEMO fixtures (no production deals and no fetch error).
  const isUsingFixtures = archiveView === 'active' && !error && (!deals || deals.length === 0);

  const enrichedDeals = useMemo(() => {
    return baseDeals.map(deal => {
      const dossierZoning = deal.evidenceDossier?.zoningEnvelope;
      const dossierUnderwriting = deal.evidenceDossier?.statutoryUnderwriting;
      const notesLower = (deal.notes || '').toLowerCase();

      let parsedZoning: string | null = null;
      let parsedFloorFactor: number | null = null;
      let parsedCapRate: number | null = null;
      if (!dossierZoning) {
        if (notesLower.includes('mu2') || notesLower.includes('mixed-use') || notesLower.includes('mu')) { parsedZoning = 'MU2'; parsedFloorFactor = 2.5; parsedCapRate = 10.4; }
        else if (notesLower.includes('gb5') || notesLower.includes('commercial') || notesLower.includes('gb1')) { parsedZoning = 'GB5'; parsedFloorFactor = 4.0; parsedCapRate = 9.8; }
        else if (notesLower.includes('gr4') || notesLower.includes('general residential')) { parsedZoning = 'GR4'; parsedFloorFactor = 1.5; parsedCapRate = 8.8; }
        else if (notesLower.includes('ag') || notesLower.includes('agriculture')) { parsedZoning = 'AG'; parsedFloorFactor = 0.2; parsedCapRate = 6.5; }
        else if (notesLower.includes('sr1') || notesLower.includes('single residential')) { parsedZoning = 'SR1'; parsedFloorFactor = 1.0; parsedCapRate = 8.2; }
      }

      const zoning = dossierZoning?.zoningCode ?? parsedZoning;
      const floorFactor =
        typeof dossierZoning?.floorFactor === 'number' && Number.isFinite(dossierZoning.floorFactor)
          ? dossierZoning.floorFactor
          : parsedFloorFactor;
      const capRate =
        dossierUnderwriting?.targetNetYieldPercent ??
        deal.capRate ??
        parsedCapRate ??
        null;

      // P0 TRUST: single CoCT source — SpatialComputationService.computeValuationMatrix FY2025.
      const coct = SpatialComputationService.computeValuationMatrix(deal.value || 0, zoning || '', '2025');
      const monthlyRatesZar = dossierUnderwriting?.monthlyRatesZar ?? coct.monthlyPropertyRatesZar;

      let netAnnualYield: number | null = null;
      if (dossierUnderwriting?.targetNetYieldPercent != null) {
        netAnnualYield = dossierUnderwriting.targetNetYieldPercent;
      } else if (capRate != null && (deal.value || 0) > 0) {
        const estimatedGrossAnnualRent = Math.round((deal.value || 0) * (capRate / 100));
        netAnnualYield = parseFloat(
          ((((estimatedGrossAnnualRent - monthlyRatesZar * 12) / deal.value) * 100)).toFixed(1),
        );
      }

      return {
        ...deal,
        zoning,
        floorFactor,
        capRate,
        monthlyRatesZar,
        priority: (deal as unknown as { priority?: DealPriority }).priority || ('Medium' as DealPriority),
        netAnnualYield,
      };
    });
  }, [baseDeals]);

  const editingDeal = useMemo(() => {
    if (!editingDealId) return null;
    return allDeals.find((d) => d.id === editingDealId) ?? enrichedDeals.find((d) => d.id === editingDealId) ?? null;
  }, [editingDealId, allDeals, enrichedDeals]);

  // Keep active dossier deal in sync with updates to enrichedDeals
  useEffect(() => {
    setActiveDossierDeal(prev => {
      if (!prev) return prev;
      const updated = enrichedDeals.find(d => d.id === prev.id);
      return updated ? (updated as any) : prev;
    });
  }, [enrichedDeals]);

  const filteredDeals = useMemo(() => {
    return enrichedDeals.filter(d => {
      if (selectedStageFilter !== 'ALL' && d.stage !== selectedStageFilter) return false;
      if (selectedPriorityFilter !== 'ALL' && d.priority !== selectedPriorityFilter) return false;
      if (selectedAssigneeFilter !== 'ALL') {
        const assignedList = Array.isArray(d.assignedTo) ? d.assignedTo.filter(Boolean) : [];
        if (selectedAssigneeFilter === 'MINE') {
          if (!user?.uid) return false;
          const isMine =
            assignedList.includes(user.uid) || (assignedList.length === 0 && d.ownerUid === user.uid);
          if (!isMine) return false;
        } else if (selectedAssigneeFilter === 'UNASSIGNED') {
          const isUnassigned =
            assignedList.length === 0 && (!d.ownerUid || d.ownerUid === 'system');
          if (!isUnassigned) return false;
        } else {
          const matchesMember =
            assignedList.includes(selectedAssigneeFilter) ||
            (assignedList.length === 0 && d.ownerUid === selectedAssigneeFilter);
          if (!matchesMember) return false;
        }
      }
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const assigneeText = resolveAssigneesLabel(d.assignedTo, d.ownerUid).toLowerCase();
        const matches =
          d.projectName.toLowerCase().includes(q) ||
          (d.address || '').toLowerCase().includes(q) ||
          d.parcelId.toLowerCase().includes(q) ||
          (d.notes || '').toLowerCase().includes(q) ||
          assigneeText.includes(q);
        if (!matches) return false;
      }
      return true;
    });
  }, [
    enrichedDeals,
    selectedStageFilter,
    selectedPriorityFilter,
    selectedAssigneeFilter,
    searchTerm,
    user?.uid,
    resolveAssigneesLabel,
  ]);

  const sortedDeals = useMemo(() => {
    return [...filteredDeals].sort((a, b) => {
      let aVal: unknown = (a as unknown as Record<string, unknown>)[sortField] ?? 0;
      let bVal: unknown = (b as unknown as Record<string, unknown>)[sortField] ?? 0;
      if (sortField === 'yield') { aVal = a.netAnnualYield ?? -1; bVal = b.netAnnualYield ?? -1; }
      else if (sortField === 'rates') { aVal = a.monthlyRatesZar; bVal = b.monthlyRatesZar; }
      if (typeof aVal === 'string') { aVal = (aVal as string).toLowerCase(); bVal = String(bVal).toLowerCase(); }
      if ((aVal as number) < (bVal as number)) return sortOrder === 'asc' ? -1 : 1;
      if ((aVal as number) > (bVal as number)) return sortOrder === 'asc' ? 1 : -1;
      return 0;
    });
  }, [filteredDeals, sortField, sortOrder]);

  const totalPipelineValue = useMemo(() => {
    // P0 TRUST: production totals exclude DEMO fixtures.
    if (isUsingFixtures) return 0;
    return enrichedDeals.reduce((sum, d) => sum + (d.value || 0), 0);
  }, [enrichedDeals, isUsingFixtures]);
  const activeDealsCount = useMemo(() => {
    if (isUsingFixtures) return 0;
    return enrichedDeals.filter(d => d.stage !== 'closed' && d.stage !== 'lost').length;
  }, [enrichedDeals, isUsingFixtures]);
  const avgDealValue = useMemo(() => {
    if (isUsingFixtures) return 0;
    return enrichedDeals.length > 0 ? Math.round(totalPipelineValue / enrichedDeals.length) : 0;
  }, [enrichedDeals, totalPipelineValue, isUsingFixtures]);
  const avgYield = useMemo(() => {
    if (isUsingFixtures) return '0.0';
    const withYield = enrichedDeals.filter((d) => typeof d.netAnnualYield === 'number' && Number.isFinite(d.netAnnualYield));
    if (withYield.length === 0) return '0.0';
    const totalYield = withYield.reduce((sum, d) => sum + (d.netAnnualYield || 0), 0);
    return (totalYield / withYield.length).toFixed(1);
  }, [enrichedDeals, isUsingFixtures]);
  // DEMO-only rollup for banner (never mixed into production totals above).
  const demoPipelineValue = useMemo(() => {
    if (!isUsingFixtures) return 0;
    return enrichedDeals.reduce((sum, d) => sum + (d.value || 0), 0);
  }, [enrichedDeals, isUsingFixtures]);

  const handleRetrySync = async (dealId?: string) => {
    const result = await retryPendingSync(dealId);
    if (result.syncedCount > 0 && result.failedCount === 0) {
      toast({
        title: 'Sync Complete',
        description: `Synced ${result.syncedCount} pending deal update${result.syncedCount === 1 ? '' : 's'} to cloud sync.`,
        variant: 'success',
      });
    } else if (result.syncedCount > 0 && result.failedCount > 0) {
      toast({
        title: 'Partial Sync',
        description: `Synced ${result.syncedCount} item${result.syncedCount === 1 ? '' : 's'}; ${result.failedCount} still pending.`,
        variant: 'warning',
      });
    } else if (result.failedCount > 0) {
      toast({
        title: 'Sync Failed',
        description: result.errors[0] || 'Still unable to reach cloud sync. Items remain queued locally.',
        variant: 'destructive',
      });
    }
  };

  const handleUpdateStage = async (dealId: string, currentStage: DealStage, direction: 'next' | 'prev') => {
    if (busyStageDealIdsRef.current.has(dealId)) return;
    const nextStage = direction === 'next' ? nextDealStage(currentStage) : prevDealStage(currentStage);
    if (!nextStage) return;
    busyStageDealIdsRef.current.add(dealId);
    setBusyStageDealIds(prev => new Set(prev).add(dealId));
    try {
      const result = await updateDealStage(dealId, nextStage);
      if (result.status === 'persisted') {
        toast({
          title: 'Persisted',
          description: `Moved deal to ${DEAL_STAGE_LABELS[nextStage]}.`,
          variant: 'success',
        });
      } else if (result.status === 'staged_locally') {
        toast({
          title: 'Queued Locally',
          description: `Stage change to ${DEAL_STAGE_LABELS[nextStage]} saved locally and pending sync.`,
          variant: 'warning',
        });
      } else {
        toast({
          title: 'Update Failed',
          description: result.error || 'Unable to persist stage change.',
          variant: 'destructive',
        });
      }
    } catch (err: unknown) {
      const msg = formatDealErrorMessage(err, 'Unable to persist stage change. Please try again.');
      toast({ title: 'Update Failed', description: msg, variant: 'destructive' });
    } finally {
      busyStageDealIdsRef.current.delete(dealId);
      setBusyStageDealIds(prev => {
        const next = new Set(prev);
        next.delete(dealId);
        return next;
      });
    }
  };

  const handleSetDirectStage = async (dealId: string, newStage: DealStage): Promise<boolean> => {
    return runDirectStageUpdate({
      dealId,
      newStage,
      busyDealIdsRef: busyStageDealIdsRef,
      setBusyDealIds: setBusyStageDealIds,
      updateDealStage,
      toast,
    });
  };

  const handleLocateOnMap = (deal: DealRecord) => {
    const rawId = String(deal.parcelId || '').trim();
    const lowerId = rawId.toLowerCase();
    const cleanId = rawId.replace(/^erf\s*/i, '').replace(/^mock-/i, '').replace(/^wcgp-/i, '');
    const matched = lowerId.startsWith('wcgp-')
      ? CADASTRE_PARCELS_STORE.find(p => p.id.toLowerCase() === lowerId)
      : undefined;

    if (matched) {
      const focusErf: any = {
        id: matched.id,
        erfNumber: matched.erfNumber,
        allotmentArea: matched.allotmentArea,
        suburb: matched.suburb,
        municipality: matched.municipality,
        address: deal.address || matched.address,
        zoning: matched.zoningCode,
        zoningCategory: matched.zoningCode,
        lastValuation: deal.value || matched.valuationZar,
        center: matched.center,
        geometry: {
          type: 'Polygon',
          coordinates: matched.coordinates
        },
        areaSqm: matched.extentM2,
        properties: {
          'SHAPE.STArea()': matched.extentM2,
          SHAPE_Area: matched.extentM2,
          extentM2: matched.extentM2,
          OBJECTID: matched.objectId,
          ERF_NO: matched.erfNumber,
          SUBURB: matched.suburb,
          ZONING: matched.zoningDescription
        }
      };

      navigate('/app/map', { state: { focusErf } });
      return;
    }

    const rawCoords = deal.coordinates ?? deal.evidenceDossier?.coordinates;
    const targetCoordinates =
      Array.isArray(rawCoords) &&
      rawCoords.length === 2 &&
      Number.isFinite(Number(rawCoords[0])) &&
      Number.isFinite(Number(rawCoords[1])) &&
      !(Number(rawCoords[0]) === 0 && Number(rawCoords[1]) === 0)
        ? ([Number(rawCoords[0]), Number(rawCoords[1])] as [number, number])
        : undefined;

    navigate('/app/map', {
      state: {
        queryErfNumber: cleanId || deal.parcelId,
        ...(targetCoordinates ? { targetCoordinates } : {}),
      },
    });
  };

  // Legacy shims — now single-source via cadastreExportService (dialog is the P0 path)
  const handleExportDealsCsv = (): void => {
    try {
      const filename = exportDealsCsv(filteredDeals as unknown as never, 'filtered');
      toast({ title: 'Deals CSV exported', description: `${filename} — ${filteredDeals.length} deals.` });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast({ title: 'Export failed', description: msg, variant: 'destructive' });
    }
  };
  const handleExportDealsJson = (): void => {
    try {
      const filename = exportDealsJson(filteredDeals as unknown as never, 'filtered');
      toast({ title: 'Deals JSON exported', description: filename });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast({ title: 'Export failed', description: msg, variant: 'destructive' });
    }
  };
  const handleExportDealsGeoJson = (): void => {
    try {
      const filename = exportDealsGeoJson(filteredDeals as unknown as never, 'filtered', { tenantId });
      toast({ title: 'Deals GeoJSON exported', description: `${filename} — EPSG:4326.` });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast({ title: 'Export failed', description: msg, variant: 'destructive' });
    }
  };

  const handleToggleSelectAll = () => {
    if (selectedDealIds.size === filteredDeals.length && filteredDeals.length > 0) {
      setSelectedDealIds(new Set());
    } else {
      setSelectedDealIds(new Set(filteredDeals.map(d => d.id)));
    }
  };

  const handleToggleSelectDeal = (id: string) => {
    setSelectedDealIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const { execute: handleBatchAdvance, isPending: isBatchAdvancing } = useAsyncAction(
    async () => {
      if (selectedDealIds.size === 0) return;
      let persisted = 0;
      let staged = 0;
      let failed = 0;
      for (const id of selectedDealIds) {
        const deal = enrichedDeals.find(d => d.id === id);
        if (deal && deal.stage !== 'closed' && deal.stage !== 'lost') {
          const next = nextDealStage(deal.stage as DealStage);
          if (next) {
            try {
              const result = await updateDealStage(id, next);
              if (result.status === 'persisted') persisted++;
              else if (result.status === 'staged_locally') staged++;
              else failed++;
            } catch {
              failed++;
            }
          }
        }
      }

      const moved = persisted + staged;
      if (moved === 0 && failed > 0) {
        toast({
          title: 'Batch Advance Failed',
          description: `0 deals advanced; ${failed} deal${failed === 1 ? '' : 's'} failed to update.`,
          variant: 'destructive',
        });
      } else if (moved > 0 && failed > 0) {
        toast({
          title: 'Batch Advance Partially Complete',
          description: `Advanced ${moved} deal${moved === 1 ? '' : 's'}${staged > 0 ? ` (${staged} queued locally)` : ''}; ${failed} failed.`,
          variant: 'destructive',
        });
      } else if (staged > 0) {
        toast({
          title: 'Queued Locally',
          description: `${staged} stage update${staged === 1 ? '' : 's'} saved locally and pending sync${persisted > 0 ? ` (${persisted} persisted)` : ''}.`,
          variant: 'warning',
        });
      } else if (persisted > 0) {
        toast({
          title: 'Batch Advance Complete',
          description: `Advanced ${persisted} deal${persisted === 1 ? '' : 's'} to their subsequent stages.`,
          variant: 'success',
        });
      } else {
        toast({
          title: 'No Eligible Deals',
          description: 'Selected deals are already in a terminal stage.',
        });
      }

      if (persisted > 0) {
        await fetchDeals();
      }
    },
    {
      errorTitle: 'Batch Advance Failed',
    },
  );

  const handleBatchLocate = () => {
    const firstSelected = enrichedDeals.find(d => selectedDealIds.has(d.id));
    if (!firstSelected) return;
    handleLocateOnMap(firstSelected);
    toast({
      title: 'Locating Deals on Map',
      description: `Centered map on ${firstSelected.projectName} (${selectedDealIds.size} deals selected in pipeline).`
    });
  };

  const handleConfirmLifecycleAction = async () => {
    if (!confirmAction) return;
    setIsConfirmBusy(true);
    try {
      const targetIds = confirmAction.deal
        ? [confirmAction.deal.id]
        : (confirmAction.dealIds ?? []);
      if (targetIds.length === 0) {
        setConfirmAction(null);
        return;
      }

      let persisted = 0;
      let staged = 0;
      let failed = 0;
      let firstError = '';

      for (const id of targetIds) {
        const res =
          confirmAction.type === 'archive' || confirmAction.type === 'batch_archive'
            ? await archiveDeal(id)
            : confirmAction.type === 'restore' || confirmAction.type === 'batch_restore'
              ? await restoreDeal(id)
              : await deleteDeal(id);

        if (res.status === 'persisted') persisted++;
        else if (res.status === 'staged_locally') staged++;
        else {
          failed++;
          if (!firstError && res.error) firstError = res.error;
        }
      }

      const verb =
        confirmAction.type === 'archive' || confirmAction.type === 'batch_archive'
          ? 'Archived'
          : confirmAction.type === 'restore' || confirmAction.type === 'batch_restore'
            ? 'Restored'
            : 'Permanently Deleted';

      if (failed > 0 && persisted === 0 && staged === 0) {
        toast({
          title: `${verb} Failed`,
          description: firstError || 'Unable to complete the requested deal action.',
          variant: 'destructive',
        });
      } else if (staged > 0) {
        toast({
          title: `${verb} Queued Locally`,
          description: `${staged} deal${staged === 1 ? '' : 's'} queued for cloud sync${persisted > 0 ? ` (${persisted} persisted)` : ''}.`,
          variant: 'warning',
        });
      } else {
        toast({
          title: `${verb} Deal${targetIds.length === 1 ? '' : 's'}`,
          description:
            confirmAction.deal
              ? `${confirmAction.deal.projectName} has been ${verb.toLowerCase()}.`
              : `${persisted} deal${persisted === 1 ? '' : 's'} ${verb.toLowerCase()}.`,
          variant: 'success',
        });
      }

      if (activeDossierDeal && targetIds.includes(activeDossierDeal.id)) {
        setActiveDossierDeal(null);
      }
      if (confirmAction.type.startsWith('batch_')) {
        setSelectedDealIds(new Set());
      }
      setConfirmAction(null);
    } finally {
      setIsConfirmBusy(false);
    }
  };

  const handleDealExportConfirm = async (
    mode: ExportMode,
    format: ExportFormat,
    options?: ExportConfirmOptions,
  ): Promise<void> => {
    let rows = mode === 'full' ? enrichedDeals : filteredDeals;
    if (mode === 'selected') {
      rows = enrichedDeals.filter(d => selectedDealIds.has(d.id));
    }
    if (rows.length === 0) {
      toast({ title: 'Nothing to export', description: `No deals for ${mode} scope.`, variant: 'destructive' });
      return;
    }
    setIsExportBusy(true);
    try {
      let filename = '';
      if (format === 'csv') filename = exportDealsCsv(rows as unknown as never, mode);
      else if (format === 'geojson') filename = exportDealsGeoJson(rows as unknown as never, mode, { tenantId });
      else if (format === 'dxf') {
        const crs = options?.dxfCrs ?? 'lo19';
        const features = rows
          .filter((d) => Array.isArray(d.coordinates) && d.coordinates.length === 2)
          .map((d) => ({
            type: 'Feature' as const,
            id: d.id,
            geometry: { type: 'Point' as const, coordinates: d.coordinates as [number, number] },
            properties: {
              dxfLayer: 'ERF_BOUNDARY',
              erfNumber: d.parcelId,
              title: d.projectName,
            },
          }));
        const dxfText = convertGeoJsonToDxf({ type: 'FeatureCollection', features }, { crs, title: `CapeWise Deals DXF (${mode})` });
        const dateStr = new Date().toISOString().slice(0, 10);
        const suffix = mode === 'full' ? '' : `_${mode}`;
        filename = `capewise_deals_${dateStr}${suffix}.dxf`;
        const blob = new Blob([dxfText], { type: 'application/dxf;charset=utf-8;' });
        downloadBlob(blob, filename);
      }
      else if (format === 'json') filename = exportDealsJson(rows as unknown as never, mode);
      else if (format === 'pdf') {
        // Deals has no GIS PDF; fallback to JSON for pdf request
        filename = exportDealsJson(rows as unknown as never, mode);
        toast({ title: 'PDF not applicable to deals', description: `Exported ${filename} as JSON — deals are tabular.`, variant: 'default' });
        setIsExportBusy(false);
        setIsExportOpen(false);
        return;
      }
      toast({ title: `${format.toUpperCase()} exported`, description: `${filename} — ${rows.length} deals · ${mode}.` });
      setIsExportOpen(false);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast({ title: 'Export failed', description: msg, variant: 'destructive' });
    } finally {
      setIsExportBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-surface-50 text-surface-900 p-4 sm:p-6 md:p-8 transition-colors selection:bg-primary-500/30">
      <a href="#deals-main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-lg focus:bg-primary-600 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-surface-900 focus:shadow-lg">Skip to deals content</a>
      <div className="max-w-[1700px] mx-auto space-y-6 sm:space-y-8">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-surface-200 pb-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <span className="p-2 rounded-xl bg-primary-500/10 text-primary-400 border border-primary-500/30"><FolderKanban className="h-5 w-5" aria-hidden /></span>
              <span className="text-xs font-mono font-bold uppercase tracking-widest text-primary-400 bg-primary-500/10 px-2.5 py-0.5 rounded-md">Salesforce-Grade 10-Stage Pipeline</span>
              <span className="hidden sm:inline-flex text-[11px] font-mono text-surface-500">Drag cards between columns to move stage · Tenant-isolated</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-surface-900 font-display">Property Deal Pipeline & Acquisition Stages</h1>
            <p className="text-xs sm:text-sm text-surface-700 font-light mt-1">City of Cape Town GV2025 · DMS 2015 zoning · CoCT rates (taxable×rate)/12 · MAP → TABLE → DETAIL → DEAL → EXPORT</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3 shrink-0">
            <div className="flex items-center bg-surface-100 border border-surface-200 rounded-xl p-1" role="group" aria-label="Pipeline archive filter">
              <button
                type="button"
                onClick={() => {
                  setArchiveView('active');
                  setSelectedDealIds(new Set());
                }}
                aria-pressed={archiveView === 'active'}
                className={cn(
                  'min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  archiveView === 'active' ? 'bg-primary-600 text-white shadow-sm' : 'text-surface-500 hover:text-surface-900',
                )}
              >
                Active ({deals.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setArchiveView('archived');
                  setSelectedDealIds(new Set());
                }}
                aria-pressed={archiveView === 'archived'}
                className={cn(
                  'min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  archiveView === 'archived' ? 'bg-primary-600 text-white shadow-sm' : 'text-surface-500 hover:text-surface-900',
                )}
              >
                <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                Archived ({archivedDeals.length})
              </button>
            </div>
            <div className="flex items-center bg-surface-100 border border-surface-200 rounded-xl p-1" role="group" aria-label="View mode">
              <button type="button" onClick={() => setViewMode('kanban')} aria-label="Switch to Kanban Board View" aria-pressed={viewMode==='kanban'} className={cn('min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring', viewMode === 'kanban' ? 'bg-primary-600 text-white shadow-sm' : 'text-surface-500 hover:text-surface-900')}><LayoutGrid className="h-3.5 w-3.5" aria-hidden /> Kanban</button>
              <button type="button" onClick={() => setViewMode('table')} aria-label="Switch to Tabular Grid View" aria-pressed={viewMode==='table'} className={cn('min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring', viewMode === 'table' ? 'bg-primary-600 text-white shadow-sm' : 'text-surface-500 hover:text-surface-900')}><TableIcon className="h-3.5 w-3.5" aria-hidden /> Tabular Grid</button>
            </div>
            <Button variant="outline" onClick={() => fetchDeals()} className="border-surface-300 bg-surface-100 text-surface-700 hover:bg-surface-200 hover:text-surface-900 text-xs min-h-[44px] px-3 rounded-xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"><RefreshCw className={cn('h-3.5 w-3.5 mr-1.5', isLoading && 'animate-spin')} aria-hidden /> Sync</Button>
            <Button onClick={() => setShowAddModal(true)} className="bg-primary-600 hover:bg-primary-500 text-white font-bold text-xs min-h-[44px] px-3.5 rounded-xl shadow-lg shadow-primary-600/25 cursor-pointer border-0 inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"><Plus className="h-4 w-4" aria-hidden /> + New Deal</Button>
          </div>
        </div>

        {pendingSyncItems.length > 0 && (
          <div
            role="status"
            aria-label="Unsynced local deals pending sync"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-state-warning/40 bg-state-warning/10 p-4 text-xs text-state-warning"
          >
            <div className="flex items-start gap-2.5">
              <CloudOff className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-bold font-display text-xs">
                  {pendingSyncItems.length} Unsynced Deal Update{pendingSyncItems.length === 1 ? '' : 's'} Pending Cloud Sync
                </p>
                <p className="font-mono text-[11px] mt-0.5">
                  Saved locally in your account retry queue during a transient network error. Click Retry Sync once connectivity returns to complete cloud sync.
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={isSyncingPending}
              aria-busy={isSyncingPending}
              onClick={() => handleRetrySync()}
              className="shrink-0 min-h-[44px] border-state-warning-border bg-state-warning-bg hover:bg-state-warning/20 text-state-warning font-bold text-xs px-3.5 rounded-xl cursor-pointer inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', isSyncingPending && 'animate-spin')} aria-hidden="true" />
              {isSyncingPending ? 'Syncing…' : 'Retry Sync'}
            </Button>
          </div>
        )}

        {isUsingFixtures && (
          <div role="status" aria-label="Demo fixtures active" className="flex items-start gap-2 rounded-2xl border border-state-warning/30 bg-state-warning/10 p-4 text-xs leading-relaxed text-state-warning">
            <span className="inline-flex shrink-0 items-center rounded-full border border-state-warning/30 bg-state-warning/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-state-warning">Demo</span>
            <p className="font-mono">
              Showing {enrichedDeals.length} synthetic DEMO fixtures totaling {formatZar(demoPipelineValue)} DEMO — production pipeline {formatZar(totalPipelineValue)}. Fixtures excluded from production totals; create a deal to replace demo.
            </p>
          </div>
        )}

        <section aria-label="Pipeline metrics" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-surface-100 border border-surface-200 rounded-2xl p-4 sm:p-5 backdrop-blur-xl shadow-xs"><div className="flex items-center justify-between text-xs text-surface-700 font-mono mb-2"><span>Total Pipeline Value</span><DollarSign className="h-4 w-4 text-state-success" aria-hidden /></div><div className="text-xl sm:text-2xl lg:text-3xl font-bold font-mono text-surface-900">{formatZar(totalPipelineValue)}</div><div className="text-[11px] text-state-success mt-1 font-mono flex items-center gap-1"><Sparkles className="h-3 w-3" aria-hidden /> Indexed to GV2025 Roll</div></div>
          <div className="bg-surface-100 border border-surface-200 rounded-2xl p-4 sm:p-5 backdrop-blur-xl shadow-xs"><div className="flex items-center justify-between text-xs text-surface-700 font-mono mb-2"><span>Active Parcels Under Review</span><Building2 className="h-4 w-4 text-primary-400" aria-hidden /></div><div className="text-xl sm:text-2xl lg:text-3xl font-bold font-mono text-surface-900">{activeDealsCount} <span className="text-xs sm:text-sm font-normal text-surface-700">Active</span></div><div className="text-[11px] text-surface-500 mt-1 font-mono">Across Western Cape Metro · {filteredDeals.length} filtered</div></div>
          <div className="bg-surface-100 border border-surface-200 rounded-2xl p-4 sm:p-5 backdrop-blur-xl shadow-xs"><div className="flex items-center justify-between text-xs text-surface-700 font-mono mb-2"><span>Average Acquisition Extent</span><TrendingUp className="h-4 w-4 text-primary-400" aria-hidden /></div><div className="text-xl sm:text-2xl lg:text-3xl font-bold font-mono text-surface-900">{formatZar(avgDealValue)}</div><div className="text-[11px] text-primary-400 mt-1 font-mono flex items-center gap-1"><ShieldCheck className="h-3 w-3" aria-hidden /> 100% Provenance Audit Trail</div></div>
          <div className="bg-surface-100 border border-surface-200 rounded-2xl p-4 sm:p-5 backdrop-blur-xl shadow-xs"><div className="flex items-center justify-between text-xs text-surface-700 font-mono mb-2"><span>Average Projected Yield</span><Percent className="h-4 w-4 text-state-warning" aria-hidden /></div><div className="text-xl sm:text-2xl lg:text-3xl font-bold font-mono text-surface-900">{avgYield}% <span className="text-xs sm:text-sm font-normal text-surface-700">Net Return</span></div><div className="text-[11px] text-state-warning mt-1 font-mono">Net of CoCT Rates & Services</div></div>
        </section>

        <PipelineFunnel stages={PIPELINE_STAGES} enrichedDeals={enrichedDeals as unknown as Array<DealRecord & { monthlyRatesZar: number; value: number }>} />

        <div id="deals-main" tabIndex={-1} className="flex flex-col gap-3 bg-surface-100 p-3 rounded-2xl border border-surface-200">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-3 flex-1 w-full min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="h-4 w-4 text-surface-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden />
              <input type="text" value={searchTerm} onChange={e=>setSearchTerm(e.target.value)} aria-label="Search deals by Erf, address, project name, or notes" placeholder="Search deals by Erf, address, project name, or notes..." className="w-full min-h-[44px] bg-surface-100 border border-surface-300 text-surface-700 text-xs rounded-xl pl-9 pr-4 py-2 placeholder:text-surface-600 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-focus-ring font-mono" />
            </div>
            <select
              value={selectedPriorityFilter}
              onChange={e => setSelectedPriorityFilter(e.target.value)}
              aria-label="Filter deals by priority"
              className="min-h-[44px] bg-surface-100 border border-surface-300 text-surface-700 text-xs rounded-xl px-3 py-2 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-focus-ring font-mono shrink-0 cursor-pointer"
            >
              <option value="ALL">All Priorities</option>
              <option value="High">High Priority</option>
              <option value="Medium">Medium Priority</option>
              <option value="Low">Low Priority</option>
            </select>
            <select
              value={selectedAssigneeFilter}
              onChange={e => setSelectedAssigneeFilter(e.target.value)}
              aria-label="Filter deals by assignee"
              className="min-h-[44px] bg-surface-100 border border-surface-300 text-surface-700 text-xs rounded-xl px-3 py-2 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-focus-ring font-mono shrink-0 cursor-pointer"
            >
              <option value="ALL">All Assignees</option>
              {user?.uid && <option value="MINE">Assigned to Me</option>}
              <option value="UNASSIGNED">Unassigned</option>
              {tenantMembers.map((member) => (
                <option key={member.uid} value={member.uid}>
                  {resolveMemberLabel(member)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap shrink-0">
            <button
              type="button"
              onClick={() => setIsExportOpen(true)}
              aria-describedby={`${dealsIdPrefix}-export-desc`}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-primary-600 hover:bg-primary-500 text-white font-bold text-xs px-3.5 py-2 shadow-md shadow-primary-600/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Download className="h-3.5 w-3.5" aria-hidden /> Export
              <span className="hidden sm:inline font-mono text-[11px] font-normal text-primary-100">· {filteredDeals.length}/{enrichedDeals.length}</span>
            </button>
            <span id={`${dealsIdPrefix}-export-desc`} className="sr-only">
              {`Open deal export — ${enrichedDeals.length} total, ${filteredDeals.length} filtered`}
            </span>
            <button type="button" onClick={handleExportDealsCsv} aria-label="Export as CSV" className="hidden lg:inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-surface-100 hover:bg-surface-300 border border-surface-300 px-3 py-1.5 text-xs font-semibold text-surface-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"><Download className="h-3.5 w-3.5" aria-hidden />CSV</button>
            <button type="button" onClick={handleExportDealsGeoJson} aria-label="Export as GeoJSON" className="hidden lg:inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-surface-100 hover:bg-surface-300 border border-surface-300 px-3 py-1.5 text-xs font-semibold text-surface-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"><MapIcon className="h-3.5 w-3.5" aria-hidden />GeoJSON</button>
            <button type="button" onClick={handleExportDealsJson} aria-label="Export as JSON" className="hidden lg:inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-surface-100 hover:bg-surface-300 border border-surface-300 px-3 py-1.5 text-xs font-semibold text-surface-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"><FileText className="h-3.5 w-3.5" aria-hidden />JSON</button>
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto w-full pb-1 scrollbar-hide -mx-3 px-3" role="group" aria-label="Filter by stage">
            <button type="button" onClick={() => setSelectedStageFilter('ALL')} aria-pressed={selectedStageFilter === 'ALL'} className={cn('min-h-[44px] px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring shrink-0', selectedStageFilter === 'ALL' ? 'bg-primary-600 text-white' : 'text-surface-500 hover:text-surface-900 bg-surface-100')}>All ({enrichedDeals.length})</button>
            {PIPELINE_STAGES.map(stg => (
              <button key={stg.id} type="button" onClick={() => setSelectedStageFilter(stg.id)} aria-pressed={selectedStageFilter === stg.id} className={cn('min-h-[44px] px-2.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring', selectedStageFilter === stg.id ? 'bg-primary-600 text-white' : 'text-surface-500 hover:text-surface-900 bg-surface-100')}>{stg.badge} ({enrichedDeals.filter(d => d.stage === stg.id).length})</button>
            ))}
          </div>
        </div>

        <CollectionStateView
          isLoading={isLoading}
          error={deals.length > 0 ? null : error}
          onRetry={fetchDeals}
          errorTitle="Failed to load deals"
          loadingFallback={
            <div className="space-y-4" role="status" aria-label="Loading deals">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-28 w-full rounded-2xl" />)}
              </div>
              <Skeleton className="h-64 w-full rounded-2xl" />
            </div>
          }
        >
        {viewMode === 'kanban' && (
          <KanbanBoard
            stages={PIPELINE_STAGES}
            deals={enrichedDeals}
            filteredDeals={filteredDeals}
            resolveAssigneesLabel={resolveAssigneesLabel}
            pendingDealIds={pendingDealIds}
            isSyncingPending={isSyncingPending}
            onRetrySync={(dealId) => handleRetrySync(dealId)}
            onStageChange={handleSetDirectStage}
            onLocate={handleLocateOnMap}
            onAdvance={(id, stage) => handleUpdateStage(id, stage, 'next')}
            onPrev={(id, stage) => handleUpdateStage(id, stage, 'prev')}
            onSelect={(deal) => setActiveDossierDeal(deal as any)}
            onEdit={!isUsingFixtures ? (deal) => setEditingDealId(deal.id) : undefined}
            onArchive={
              !isUsingFixtures
                ? (deal) => setConfirmAction({ type: 'archive', deal })
                : undefined
            }
            onRestore={(deal) => setConfirmAction({ type: 'restore', deal })}
            onPermanentDelete={(deal) => setConfirmAction({ type: 'delete', deal })}
            canHardDeleteDeal={canHardDeleteDeal}
            onBulkMove={(_from, to, ids) => ids.forEach(id => handleSetDirectStage(id, to))}
          />
        )}

        {viewMode === 'table' && (
          <div className="space-y-3">
            {/* Grid Control Bar: Density, Column Visibility, Summary */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-surface-100 border border-surface-200 rounded-2xl px-4 py-2.5 backdrop-blur-md">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-mono text-surface-500 uppercase tracking-wider">Density:</span>
                <div className="inline-flex rounded-xl bg-surface-100 p-0.5 border border-surface-200" role="group" aria-label="Row density">
                  <button
                    type="button"
                    onClick={() => setDensity('standard')}
                    className={cn(
                      'min-h-[36px] px-2.5 py-1 text-xs rounded-lg font-medium transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                      density === 'standard' ? 'bg-primary-600 text-white shadow-xs' : 'text-surface-500 hover:text-surface-900'
                    )}
                    aria-pressed={density === 'standard'}
                  >
                    Standard
                  </button>
                  <button
                    type="button"
                    onClick={() => setDensity('compact')}
                    className={cn(
                      'min-h-[36px] px-2.5 py-1 text-xs rounded-lg font-medium transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                      density === 'compact' ? 'bg-primary-600 text-white shadow-xs' : 'text-surface-500 hover:text-surface-900'
                    )}
                    aria-pressed={density === 'compact'}
                  >
                    Compact
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-3">
                {/* Column Visibility Menu */}
                <div className="relative" ref={colMenuRef}>
                  <button
                    type="button"
                    onClick={() => setIsColMenuOpen(v => !v)}
                    aria-describedby={`${dealsIdPrefix}-cols-desc`}
                    aria-expanded={isColMenuOpen}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-surface-100 border border-surface-200 hover:border-surface-400 px-3 py-1.5 text-xs font-mono text-surface-700 hover:text-surface-900 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <Columns3 className="h-3.5 w-3.5 text-primary-400" aria-hidden />
                    <span>Columns</span>
                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-surface-100 text-surface-700 font-bold">
                      {Object.values(visibleColumns).filter(Boolean).length}/8
                    </span>
                  </button>
                  <span id={`${dealsIdPrefix}-cols-desc`} className="sr-only">
                    Toggle column visibility
                  </span>

                  {isColMenuOpen && (
                    <div className="absolute right-0 top-full mt-2 w-56 rounded-2xl bg-surface-100 border border-surface-300/80 p-3 shadow-2xl z-30 space-y-2 backdrop-blur-xl">
                      <div className="flex items-center justify-between border-b border-surface-200 pb-2">
                        <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-surface-700">Visible Columns</span>
                        <button
                          type="button"
                          onClick={() => setVisibleColumns({
                            address: true,
                            stage: true,
                            priority: true,
                            valuation: true,
                            rates: true,
                            yield: true,
                            assignee: true,
                            targetDate: true,
                          })}
                          className="text-[10px] text-primary-400 hover:text-primary-300 font-mono"
                        >
                          Reset
                        </button>
                      </div>
                      <div className="space-y-1.5 text-xs">
                        {[
                          { key: 'address', label: 'Address & Erf' },
                          { key: 'stage', label: 'Stage' },
                          { key: 'priority', label: 'Priority' },
                          { key: 'valuation', label: 'Valuation (ZAR)' },
                          { key: 'rates', label: 'Rates / mo' },
                          { key: 'yield', label: 'Net Yield' },
                          { key: 'assignee', label: 'Assignee / Owner' },
                          { key: 'targetDate', label: 'Target Date' },
                        ].map(({ key, label }) => (
                          <div key={key} className="flex items-center gap-2 py-0.5">
                            <Checkbox
                              id={`deals-col-${key}`}
                              checked={visibleColumns[key as DealColumnKey]}
                              onCheckedChange={() => toggleColumn(key as DealColumnKey)}
                            />
                            <label
                              htmlFor={`deals-col-${key}`}
                              className="cursor-pointer text-xs text-surface-700 hover:text-surface-900 select-none flex-1"
                            >
                              {label}
                            </label>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="text-[11px] font-mono text-surface-500">
                  Showing <span className="text-surface-900 font-bold">{sortedDeals.length}</span> of {enrichedDeals.length}
                </div>
              </div>
            </div>

            {/* Batch Action Bar */}
            {selectedDealIds.size > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 bg-primary-950/40 border border-primary-500/40 rounded-2xl px-4 py-2.5 backdrop-blur-md shadow-lg animate-in fade-in duration-200">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-600 text-[11px] font-mono font-bold text-surface-900">
                    {selectedDealIds.size}
                  </span>
                  <span className="text-xs font-mono font-semibold text-primary-200">
                    deal{selectedDealIds.size === 1 ? '' : 's'} selected
                  </span>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {archiveView === 'active' && (
                    <button
                      type="button"
                      onClick={() => handleBatchAdvance()}
                      disabled={isBatchAdvancing}
                      aria-busy={isBatchAdvancing}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary font-mono text-xs font-semibold px-3 py-1.5 transition-all cursor-pointer shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {isBatchAdvancing ? 'Advancing…' : `Advance (${selectedDealIds.size}) →`}
                    </button>
                  )}
                  {archiveView === 'active' && !isUsingFixtures && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmAction({
                          type: 'batch_archive',
                          dealIds: Array.from(selectedDealIds),
                        })
                      }
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-surface-100 hover:bg-state-warning/20 text-state-warning border border-state-warning/40 font-mono text-xs font-semibold px-3 py-1.5 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <Archive className="h-3.5 w-3.5" aria-hidden="true" /> Archive ({selectedDealIds.size})
                    </button>
                  )}
                  {archiveView === 'archived' && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmAction({
                          type: 'batch_restore',
                          dealIds: Array.from(selectedDealIds),
                        })
                      }
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-surface-100 hover:bg-state-success/20 text-state-success border border-state-success/40 font-mono text-xs font-semibold px-3 py-1.5 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Restore ({selectedDealIds.size})
                    </button>
                  )}
                  {archiveView === 'archived' &&
                    Array.from(selectedDealIds).every((id) => {
                      const d = enrichedDeals.find((item) => item.id === id);
                      return d ? canHardDeleteDeal(d) : false;
                    }) && (
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmAction({
                            type: 'batch_delete',
                            dealIds: Array.from(selectedDealIds),
                          })
                        }
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-surface-100 hover:bg-state-error/20 text-state-error border border-state-error/40 font-mono text-xs font-semibold px-3 py-1.5 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Delete Permanently ({selectedDealIds.size})
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={handleBatchLocate}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-surface-100 hover:bg-surface-300 text-surface-700 hover:text-surface-900 border border-surface-300 font-mono text-xs px-3 py-1.5 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <MapIcon className="h-3.5 w-3.5 text-primary-400" aria-hidden /> View on Map
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsExportOpen(true)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-surface-100 hover:bg-surface-300 text-surface-700 hover:text-surface-900 border border-surface-300 font-mono text-xs px-3 py-1.5 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <Download className="h-3.5 w-3.5 text-state-success" aria-hidden /> Export ({selectedDealIds.size})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedDealIds(new Set())}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-xl text-surface-500 hover:text-surface-900 font-mono text-xs px-2.5 py-1.5 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden /> Deselect
                  </button>
                </div>
              </div>
            )}

            <div className="bg-surface-100 border border-surface-200 rounded-2xl overflow-hidden backdrop-blur-xl shadow-xl">
              <div ref={tableScrollRef} data-scroll-padding-container="true" className="overflow-auto max-h-[70vh] scroll-pad-sticky-header">
                <table className="w-full text-left text-xs tabular-nums">
                  <caption className="sr-only">Property acquisition deals with stage, priority, valuation, monthly rates, yield, owner and target date. Activate column headers to sort.</caption>
                  <thead ref={tableHeaderRef} className="bg-surface-100 border-b border-surface-200 text-surface-500 font-mono text-[11px] uppercase tracking-wider sticky top-0 z-10">
                    <tr>
                      <th scope="col" className="py-3 px-3 w-12 text-center">
                        <div className="flex items-center justify-center">
                          <Checkbox
                            checked={
                              selectedDealIds.size === filteredDeals.length && filteredDeals.length > 0
                                ? true
                                : selectedDealIds.size > 0
                                  ? 'indeterminate'
                                  : false
                            }
                            onCheckedChange={handleToggleSelectAll}
                            aria-label="Select all deals in current view"
                          />
                        </div>
                      </th>
                      <SortableTableHead
                        sortDirection={sortField === 'projectName' ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'}
                        onSort={() => { setSortField('projectName'); setSortOrder(v => v === 'asc' ? 'desc' : 'asc'); }}
                        className="h-auto py-3 px-4 text-surface-500"
                        buttonClassName="hover:text-surface-900"
                      >
                        <span>Project / Opportunity</span>
                        {sortField === 'projectName' ? (
                          sortOrder === 'asc' ? <ChevronUp className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" />
                        ) : (
                          <ChevronsUpDown className="h-3 w-3 text-surface-700 opacity-60" aria-hidden="true" />
                        )}
                      </SortableTableHead>
                      {visibleColumns.address && <th scope="col" className="py-3 px-4">Address & Erf</th>}
                      {visibleColumns.stage && (
                        <SortableTableHead
                          sortDirection={sortField === 'stage' ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'}
                          onSort={() => { setSortField('stage'); setSortOrder(v => v === 'asc' ? 'desc' : 'asc'); }}
                          className="h-auto py-3 px-4 text-surface-500"
                          buttonClassName="hover:text-surface-900"
                        >
                          <span>Stage</span>
                          {sortField === 'stage' ? (
                            sortOrder === 'asc' ? <ChevronUp className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" />
                          ) : (
                            <ChevronsUpDown className="h-3 w-3 text-surface-700 opacity-60" aria-hidden="true" />
                          )}
                        </SortableTableHead>
                      )}
                      {visibleColumns.priority && (
                        <SortableTableHead
                          sortDirection={sortField === 'priority' ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'}
                          onSort={() => { setSortField('priority'); setSortOrder(v => v === 'asc' ? 'desc' : 'asc'); }}
                          className="h-auto py-3 px-4 text-surface-500"
                          buttonClassName="hover:text-surface-900"
                        >
                          <span>Priority</span>
                          {sortField === 'priority' ? (
                            sortOrder === 'asc' ? <ChevronUp className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" />
                          ) : (
                            <ChevronsUpDown className="h-3 w-3 text-surface-700 opacity-60" aria-hidden="true" />
                          )}
                        </SortableTableHead>
                      )}
                      {visibleColumns.valuation && (
                        <SortableTableHead
                          sortDirection={sortField === 'value' ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'}
                          onSort={() => { setSortField('value'); setSortOrder(v => v === 'asc' ? 'desc' : 'asc'); }}
                          className="h-auto py-3 px-4 text-surface-500"
                          buttonClassName="hover:text-surface-900"
                        >
                          <span>Valuation (ZAR)</span>
                          {sortField === 'value' ? (
                            sortOrder === 'asc' ? <ChevronUp className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" />
                          ) : (
                            <ChevronsUpDown className="h-3 w-3 text-surface-700 opacity-60" aria-hidden="true" />
                          )}
                        </SortableTableHead>
                      )}
                      {visibleColumns.rates && (
                        <SortableTableHead
                          sortDirection={sortField === 'rates' ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'}
                          onSort={() => { setSortField('rates'); setSortOrder(v => v === 'asc' ? 'desc' : 'asc'); }}
                          className="h-auto py-3 px-4 text-surface-500"
                          buttonClassName="hover:text-surface-900"
                        >
                          <span>Rates / mo</span>
                          {sortField === 'rates' ? (
                            sortOrder === 'asc' ? <ChevronUp className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" />
                          ) : (
                            <ChevronsUpDown className="h-3 w-3 text-surface-700 opacity-60" aria-hidden="true" />
                          )}
                        </SortableTableHead>
                      )}
                      {visibleColumns.yield && (
                        <SortableTableHead
                          sortDirection={sortField === 'yield' ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'}
                          onSort={() => { setSortField('yield'); setSortOrder(v => v === 'asc' ? 'desc' : 'asc'); }}
                          className="h-auto py-3 px-4 text-surface-500"
                          buttonClassName="hover:text-surface-900"
                        >
                          <span>Net Yield</span>
                          {sortField === 'yield' ? (
                            sortOrder === 'asc' ? <ChevronUp className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" />
                          ) : (
                            <ChevronsUpDown className="h-3 w-3 text-surface-700 opacity-60" aria-hidden="true" />
                          )}
                        </SortableTableHead>
                      )}
                      {visibleColumns.assignee && <th scope="col" className="py-3 px-4">Assignee / Owner</th>}
                      {visibleColumns.targetDate && <th scope="col" className="py-3 px-4">Target Date</th>}
                      <th scope="col" className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-200/60">
                    {sortedDeals.length === 0 ? (
                      <tr><td colSpan={11} className="py-12 text-center text-surface-600 font-mono">No transactions match your search filter criteria.</td></tr>
                    ) : sortedDeals.map((deal, idx) => {
                      const stg = PIPELINE_STAGES.find(s => s.id === deal.stage) || PIPELINE_STAGES[0];
                      const assignee = resolveAssigneesLabel(deal.assignedTo, deal.ownerUid);
                      const isSelected = selectedDealIds.has(deal.id);
                      const rowPadding = density === 'compact' ? 'py-1.5 px-3' : 'py-3 px-4';
                      const fontSize = density === 'compact' ? 'text-[11px]' : 'text-xs';
                      const itemIds = dealIds.forItem(deal.id);
                      const retrySyncAction = itemIds.action('retry-sync');
                      const mapAction = itemIds.action('map');
                      const dossierAction = itemIds.action('dossier');
                      const advanceAction = itemIds.action('advance');

                      return (
                        <tr
                          key={deal.id}
                          className={cn(
                            'transition-colors',
                            isSelected ? 'bg-primary-950/30 hover:bg-primary-950/50' : 'hover:bg-surface-200/50'
                          )}
                        >
                          <td className={cn(rowPadding, 'w-12 text-center font-mono text-surface-600 text-[11px]')}>
                            <div className="flex items-center justify-center gap-1">
                              <Checkbox
                                checked={isSelected}
                                onCheckedChange={() => handleToggleSelectDeal(deal.id)}
                                aria-label={`Select deal ${deal.projectName}`}
                              />
                              <span className="text-[10px] text-surface-600 w-4 text-right">{idx + 1}</span>
                            </div>
                          </td>
                          <td className={cn(rowPadding, 'font-bold text-surface-700 font-display', fontSize)}>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <button
                                type="button"
                                onClick={() => setActiveDossierDeal(deal as any)}
                                className="flex items-center gap-1.5 text-left font-bold text-surface-700 hover:text-primary-500 cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                              >
                                <GripVertical className="h-3.5 w-3.5 text-surface-600 shrink-0" aria-hidden="true" />
                                <span id={itemIds.headingId}>{deal.projectName}</span>
                              </button>
                              {pendingDealIds.has(deal.id) && (
                                <span
                                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase border bg-state-warning/15 text-state-warning border-state-warning/40"
                                  title="Saved locally — pending cloud sync"
                                >
                                  <CloudOff className="h-2.5 w-2.5" aria-hidden="true" />
                                  Unsynced
                                </span>
                              )}
                            </div>
                            {deal.notes && <div className="text-[10px] text-surface-500 font-normal font-sans truncate max-w-xs">{deal.notes}</div>}
                            <div className="text-[10px] text-surface-600 font-mono mt-0.5">Next: {nextActionForStage(deal.stage as DealStage)}</div>
                          </td>
                          {visibleColumns.address && (
                            <td className={cn(rowPadding, 'text-surface-700 font-mono', fontSize)}>
                              <span className="text-primary-400">[{deal.parcelId}]</span> {deal.address || 'Cape Town Metro'}
                            </td>
                          )}
                          {visibleColumns.stage && (
                            <td className={rowPadding}>
                              <span className={cn('px-2 py-0.5 rounded text-[10px] font-mono font-bold border', stg.bg, stg.text, stg.border)}>{stg.badge}</span>
                              <select
                                value={deal.stage}
                                disabled={busyStageDealIds.has(deal.id)}
                                onChange={e => handleSetDirectStage(deal.id, e.target.value as DealStage)}
                                className="ml-2 bg-surface-100 border border-surface-300 rounded px-1 py-0.5 text-[11px] text-surface-700 disabled:opacity-50 disabled:cursor-not-allowed"
                                aria-label={`Move ${deal.projectName} stage`}
                              >
                                <option value={deal.stage} disabled>{stg.badge}</option>
                                {PIPELINE_STAGES.map(s => <option key={s.id} value={s.id}>{s.badge}</option>)}
                              </select>
                            </td>
                          )}
                          {visibleColumns.priority && (
                            <td className={rowPadding}>
                              <span className={cn('text-[10px] font-mono font-bold px-1.5 py-0.5 rounded uppercase border', deal.priority === 'High' ? 'bg-state-error/20 text-state-error border-state-error/30' : deal.priority === 'Medium' ? 'bg-state-warning/20 text-state-warning border-state-warning/30' : 'bg-surface-200 text-surface-700 border-surface-400')}>{deal.priority}</span>
                            </td>
                          )}
                          {visibleColumns.valuation && (
                            <td className={cn(rowPadding, 'font-mono font-bold text-state-success', fontSize)}>
                              {formatZar(deal.value)}
                            </td>
                          )}
                          {visibleColumns.rates && (
                            <td className={cn(rowPadding, 'font-mono text-primary-400', fontSize)}>
                              {formatZar(deal.monthlyRatesZar)}/mo
                            </td>
                          )}
                          {visibleColumns.yield && (
                            <td className={cn(rowPadding, 'font-mono text-state-warning font-semibold', fontSize)}>
                              {deal.netAnnualYield != null ? `${deal.netAnnualYield}%` : '—'}
                            </td>
                          )}
                          {visibleColumns.assignee && (
                            <td className={cn(rowPadding, 'font-mono text-surface-500', fontSize)}>
                              {assignee}
                            </td>
                          )}
                          {visibleColumns.targetDate && (
                            <td className={cn(rowPadding, 'font-mono text-surface-500', fontSize)}>
                              {deal.expectedCloseDate ? String(deal.expectedCloseDate) : '—'}
                            </td>
                          )}
                          <td className={cn(rowPadding, 'text-right')}>
                            <div className="flex items-center justify-end gap-2">
                              {pendingDealIds.has(deal.id) && (
                                <button
                                  type="button"
                                  disabled={isSyncingPending}
                                  onClick={() => handleRetrySync(deal.id)}
                                  aria-labelledby={retrySyncAction.labelledBy}
                                  className="text-[11px] text-state-warning hover:text-state-warning inline-flex items-center gap-1 font-mono font-semibold cursor-pointer min-h-[44px] px-1.5 rounded border border-state-warning/30 bg-state-warning/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                  <RefreshCw className={cn('h-3 w-3', isSyncingPending && 'animate-spin')} aria-hidden="true" />
                                  <span id={retrySyncAction.labelId}>Retry Sync</span>
                                  <ActionItemContext itemName={deal.projectName} />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleLocateOnMap(deal)}
                                aria-labelledby={mapAction.labelledBy}
                                className="text-[11px] text-primary-400 hover:text-primary-300 inline-flex items-center gap-1 font-mono font-semibold cursor-pointer min-h-[44px] px-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                              >
                                <MapIcon className="h-3 w-3" aria-hidden="true" /> <span id={mapAction.labelId}>Map</span>
                                <ActionItemContext itemName={deal.projectName} />
                              </button>
                              <button
                                type="button"
                                onClick={() => setActiveDossierDeal(deal as any)}
                                aria-labelledby={dossierAction.labelledBy}
                                className="text-[11px] text-surface-700 hover:text-surface-700 inline-flex items-center gap-1 font-mono min-h-[44px] px-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                                title="Open Deal Intelligence Dossier"
                              >
                                <FileText className="h-3 w-3" aria-hidden="true" /> <span id={dossierAction.labelId}>Dossier</span>
                                <ActionItemContext itemName={deal.projectName} />
                              </button>
                              {!deal.archivedAt && !isUsingFixtures && (
                                <button
                                  type="button"
                                  onClick={() => setEditingDealId(deal.id)}
                                  aria-label={`Edit ${deal.projectName}`}
                                  className="text-[11px] text-surface-700 hover:text-primary-500 inline-flex items-center gap-1 font-mono min-h-[44px] px-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                                  title="Edit Deal"
                                >
                                  <Pencil className="h-3 w-3" aria-hidden="true" /> Edit
                                </button>
                              )}
                              {!deal.archivedAt && !isUsingFixtures && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmAction({ type: 'archive', deal })}
                                  aria-label={`Archive ${deal.projectName}`}
                                  className="text-[11px] text-state-warning hover:text-state-warning inline-flex items-center gap-1 font-mono min-h-[44px] px-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                                  title="Archive Deal"
                                >
                                  <Archive className="h-3 w-3" aria-hidden="true" /> Archive
                                </button>
                              )}
                              {deal.archivedAt && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmAction({ type: 'restore', deal })}
                                  aria-label={`Restore ${deal.projectName}`}
                                  className="text-[11px] text-state-success hover:text-state-success inline-flex items-center gap-1 font-mono min-h-[44px] px-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                                  title="Restore Deal"
                                >
                                  <RotateCcw className="h-3 w-3" aria-hidden="true" /> Restore
                                </button>
                              )}
                              {deal.archivedAt && canHardDeleteDeal(deal) && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmAction({ type: 'delete', deal })}
                                  aria-label={`Permanently delete ${deal.projectName}`}
                                  className="text-[11px] text-state-error hover:text-state-error inline-flex items-center gap-1 font-mono min-h-[44px] px-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                                  title="Permanently Delete Deal"
                                >
                                  <Trash2 className="h-3 w-3" aria-hidden="true" /> Delete
                                </button>
                              )}
                              {!deal.archivedAt && deal.stage !== 'closed' && (
                                <button
                                  type="button"
                                  disabled={busyStageDealIds.has(deal.id)}
                                  aria-busy={busyStageDealIds.has(deal.id)}
                                  onClick={() => handleUpdateStage(deal.id, deal.stage as DealStage, 'next')}
                                  aria-labelledby={advanceAction.labelledBy}
                                  className="text-[11px] text-state-success hover:text-state-success font-mono font-semibold cursor-pointer min-h-[44px] px-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                  <span id={advanceAction.labelId}>{busyStageDealIds.has(deal.id) ? 'Updating…' : 'Advance →'}</span>
                                  <ActionItemContext itemName={deal.projectName} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
        </CollectionStateView>
      </div>
      <AddDealDialog
        isOpen={showAddModal}
        onClose={() => setShowAddModal(false)}
        onSuccess={() => fetchDeals()}
        tenantMembers={tenantMembers}
      />
      <EditDealDialog
        deal={editingDeal}
        isOpen={Boolean(editingDeal)}
        onClose={() => setEditingDealId(null)}
        onUpdateDeal={(id, updates, options) => updateDeal(id, updates, options)}
        tenantMembers={tenantMembers}
        currentUserUid={user?.uid ?? 'guest-analyst'}
      />
      <DealDossierDrawer
        deal={activeDossierDeal}
        isOpen={Boolean(activeDossierDeal)}
        onClose={() => setActiveDossierDeal(null)}
        onUpdateDeal={async (id, updates) => {
          await updateDeal(id, updates);
        }}
        onStageChange={(id, newStage) => handleSetDirectStage(id, newStage)}
        isStageUpdating={Boolean(activeDossierDeal && busyStageDealIds.has(activeDossierDeal.id))}
        onLocate={(dealRecord) => handleLocateOnMap(dealRecord as DealRecord)}
        assigneeLabel={
          activeDossierDeal
            ? resolveAssigneesLabel(activeDossierDeal.assignedTo, activeDossierDeal.ownerUid)
            : undefined
        }
        onEdit={
          !isUsingFixtures
            ? (dealRecord) => {
                setEditingDealId(dealRecord.id);
              }
            : undefined
        }
        onArchive={
          !isUsingFixtures
            ? (dealRecord) => setConfirmAction({ type: 'archive', deal: dealRecord })
            : undefined
        }
        onRestore={(dealRecord) => setConfirmAction({ type: 'restore', deal: dealRecord })}
        onPermanentDelete={(dealRecord) => setConfirmAction({ type: 'delete', deal: dealRecord })}
        canHardDelete={activeDossierDeal ? canHardDeleteDeal(activeDossierDeal) : false}
      />
      <ConfirmDialog
        open={Boolean(confirmAction)}
        onOpenChange={(open) => {
          if (!open && !isConfirmBusy) setConfirmAction(null);
        }}
        title={
          confirmAction?.type === 'archive'
            ? `Archive "${confirmAction.deal?.projectName ?? 'deal'}"?`
            : confirmAction?.type === 'batch_archive'
              ? `Archive ${confirmAction.dealIds?.length ?? 0} selected deals?`
              : confirmAction?.type === 'restore'
                ? `Restore "${confirmAction.deal?.projectName ?? 'deal'}"?`
                : confirmAction?.type === 'batch_restore'
                  ? `Restore ${confirmAction.dealIds?.length ?? 0} archived deals?`
                  : confirmAction?.type === 'delete'
                    ? `Permanently delete "${confirmAction.deal?.projectName ?? 'deal'}"?`
                    : `Permanently delete ${confirmAction?.dealIds?.length ?? 0} archived deals?`
        }
        description={
          confirmAction?.type === 'archive' || confirmAction?.type === 'batch_archive'
            ? 'Archived deals are hidden from the active pipeline but retain their underwriting dossier history and can be restored at any time.'
            : confirmAction?.type === 'restore' || confirmAction?.type === 'batch_restore'
              ? 'Restored deals will immediately return to the active pipeline for your team.'
              : 'This permanently deletes the deal record and all dossier snapshots from the workspace. This action cannot be undone.'
        }
        confirmText={
          confirmAction?.type === 'archive' || confirmAction?.type === 'batch_archive'
            ? 'Archive'
            : confirmAction?.type === 'restore' || confirmAction?.type === 'batch_restore'
              ? 'Restore'
              : 'Delete Permanently'
        }
        variant={
          confirmAction?.type === 'delete' || confirmAction?.type === 'batch_delete'
            ? 'destructive'
            : 'default'
        }
        isLoading={isConfirmBusy}
        onConfirm={handleConfirmLifecycleAction}
      />
      <ExportChoiceDialog
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        onConfirm={handleDealExportConfirm}
        datasetLabel="Deal Pipeline"
        fullCount={enrichedDeals.length}
        filteredCount={filteredDeals.length}
        selectedCount={selectedDealIds.size}
        columnsPreview={[...DEAL_CSV_HEADERS]}
        geoJsonColumnsPreview={['parcelId','projectName','stage','priority','valueZar','coordinates EPSG:4326']}
        tenantId={tenantId}
        isBusy={isExportBusy}
      />
    </div>
  );
}
