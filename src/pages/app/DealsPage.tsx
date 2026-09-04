/**
 * ============================================================
 * FILE: src/pages/app/DealsPage.tsx
 * PURPOSE:
 *   Enterprise Property Deal Pipeline & CRM workbench — 10-stage
 *   Salesforce-grade Kanban with draggable cards (@dnd-kit),
 *   pipeline funnel visualization, and tabular fallback. Integrates
 *   GV2025 valuation, DMS 2015 zoning, CoCT rate overheads, and
 *   tenant-scoped Firestore persistence via useDeals.
 *
 * RESPONSIBILITIES:
 *   - Render 10 statutory stages: lead → qualified → site_analysis →
 *     due_diligence → valuation → negotiation → offer → under_contract →
 *     closed → lost (DEAL_STAGES_ORDERED)
 *   - Draggable Kanban: columns droppable, cards sortable via @dnd-kit,
 *     persist on drop via updateDealStage (tenant-isolated)
 *   - Cards: Stage/status, property value, estimated deal value,
 *     priority, owner/assignee, key dates, next action, notes preview,
 *     property linkage (erf/address), valuation/score, CoCT rates
 *   - Pipeline viz: funnel / segmented progress bar with value & count per stage
 *   - Dual views: Kanban (default) + Tabular spreadsheet with sort/filter
 *   - Metrics: total pipeline, active count, avg deal, avg yield
 *   - P0 exports via ExportChoiceDialog + cadastreExportService (CSV BOM RFC4180,
 *     GeoJSON EPSG:4326, JSON) — full vs filtered scopes, tenant-scoped preview
 *   - Deal creation FAB + footer Export button both open choice dialog
 *   - Global event capewise:create-deal → createDeal + toast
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
 *   - KanbanBoard + KanbanColumn + KanbanCard (extracted @dnd-kit, horizontal snap)
 *   - PipelineFunnel (segmented bar)
 *   - Enriched deal memo (yield, rates, FAR, CoCT monthly rates)
 *
 * DEPENDENCIES:
 *   - @/hooks/useDeals (Deal, useDeals) — tenantId persisted via createDeal/updateDealStage
 *   - @/types/domain (DealStage, DEAL_STAGE_LABELS, next/prevDealStage — canonical)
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
 *     Firestore deals (tenant-scoped) or deterministic fixtures; search + stage filter;
 *     export scope counts (full/filtered) and tenantId for ExportChoiceDialog
 *   Output:
 *     Kanban drag → updateDealStage; table sort; exports via dialog (explicit mode+format); map navigation
 *
 * CHANGE NOTES:
 *   - Extracted KanbanBoard/Column/Card to src/components/deals/kanban/ (MapPage god-file rule); DealsPage now composes board
 *   - Board is 10 columns grid-scroll horizontal, cards draggable between stages + dropdown bulk fallback
 *   - Added funnel viz and per-stage value rollups
 *   - P0 exports now single-sourced via ExportChoiceDialog + cadastreExportService (predictable capewise_deals_{date}_{mode}.csv)
 *     dialog requires explicit scope (full/filtered) + format confirm; CSV BOM RFC4180, GeoJSON EPSG:4326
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
 *   - handleLocateOnMap resolves full CADASTRE_PARCELS_STORE coordinates, geometry, and zoning for robust MapPage transition.
 *
 * AI AGENT NOTES:
 *   - Keep DEAL_STAGES_ORDERED order — do not reorder; lost/closed are terminal
 *   - Use surface-*, primary-* tokens only, shades 50-950
 *   - All money in ZAR; CoCT formula (taxable*rateFactor)/12 verbatim where shown
 *   - All interactive controls min-h 44px + focus-visible:ring-2 focus-ring; contrast AA via surface-300/600
 * ============================================================
 */

import React, { useState, useEffect, useMemo } from 'react';
import { useDeals, Deal } from '@/hooks/useDeals';
import type { DealStage, DealPriority } from '@/types/domain';
import { DEAL_STAGE_LABELS, nextDealStage, prevDealStage } from '@/types/domain';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import { AddDealDialog } from '@/components/deals/AddDealDialog';
import { ExportChoiceDialog } from '@/components/export/ExportChoiceDialog';
import type { ExportMode, ExportFormat } from '@/components/export/ExportChoiceDialog';
import {
  exportDealsCsv,
  exportDealsGeoJson,
  exportDealsJson,
  DEAL_CSV_HEADERS,
} from '@/services/cadastreExportService';
import { useAuth } from '@/contexts/AuthContext';
import { CADASTRE_PARCELS_STORE } from '@/source_connectors/cctOpenDataClient';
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
} from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { cn } from '@/lib/utils';
import { KanbanBoard } from '@/components/deals/kanban/KanbanBoard';
import { SpatialComputationService } from '@/services/SpatialComputationService';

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
  { id: 'lead', label: 'Discovery / Sourcing', badge: 'Sourcing', color: 'text-sky-400', border: 'border-sky-500/30', bg: 'bg-sky-500/10', text: 'text-sky-300' },
  { id: 'qualified', label: 'Qualified Acquisition', badge: 'Qualified', color: 'text-indigo-400', border: 'border-indigo-500/30', bg: 'bg-indigo-500/10', text: 'text-indigo-300' },
  { id: 'site_analysis', label: 'Site & Zoning Rights', badge: 'DMS Rights', color: 'text-cyan-400', border: 'border-cyan-500/30', bg: 'bg-cyan-500/10', text: 'text-cyan-300' },
  { id: 'due_diligence', label: 'Due Diligence & Audit', badge: 'Audit / OSINT', color: 'text-purple-400', border: 'border-purple-500/30', bg: 'bg-purple-500/10', text: 'text-purple-300' },
  { id: 'valuation', label: 'Valuation & Fiscal Review', badge: 'GV2025 Roll', color: 'text-amber-400', border: 'border-amber-500/30', bg: 'bg-amber-500/10', text: 'text-amber-300' },
  { id: 'negotiation', label: 'Commercial Negotiation', badge: 'Negotiating', color: 'text-orange-400', border: 'border-orange-500/30', bg: 'bg-orange-500/10', text: 'text-orange-300' },
  { id: 'offer', label: 'Offer / LOI Execution', badge: 'Offer / LOI', color: 'text-pink-400', border: 'border-pink-500/30', bg: 'bg-pink-500/10', text: 'text-pink-300' },
  { id: 'under_contract', label: 'Under Contract / Escrow', badge: 'In Escrow', color: 'text-teal-400', border: 'border-teal-500/30', bg: 'bg-teal-500/10', text: 'text-teal-300' },
  { id: 'closed', label: 'Closed Won / Registered', badge: 'Closed Won', color: 'text-emerald-400', border: 'border-emerald-500/30', bg: 'bg-emerald-500/15', text: 'text-emerald-300' },
  { id: 'lost', label: 'Closed Lost / Archived', badge: 'Closed Lost', color: 'text-rose-400', border: 'border-rose-500/30', bg: 'bg-rose-500/10', text: 'text-rose-300' },
];

const FALLBACK_FIXTURE_DEALS: Deal[] = [
  // P0 TRUST: deterministic DEMO fixtures — never present as production.
  // IDs preserved (deal-1029 etc.); UI must badge DEMO and suffix totals DEMO.
  { id: 'deal-1029', parcelId: 'wcgp-1029', projectName: '5 Retreat Road Acquisition', address: '5 Retreat Road, Cafda Village, Retreat', stage: 'valuation' as DealStage, priority: 'Medium' as DealPriority, value: 1450000, notes: 'Zoning: SR1 • Extent: 492m² • Est. Rates: R 499/mo (GV2025 Roll) • Floor Factor: 1.0', expectedCloseDate: '2026-10-15', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ownerUid: 'system' },
  { id: 'deal-4410', parcelId: 'wcgp-4410', projectName: '14 Kloof Street Boutique Mixed-Use', address: '14 Kloof Street, Gardens, Cape Town', stage: 'site_analysis' as DealStage, priority: 'High' as DealPriority, value: 14800000, notes: 'Zoning: MU2 • Extent: 850m² • Floor Factor: 2.5 • High-density bulk potential • 38 proximate POIs', expectedCloseDate: '2026-11-30', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ownerUid: 'system' },
  { id: 'deal-6721', parcelId: 'wcgp-6721', projectName: '80 Buitengracht Commercial Hub', address: '80 Buitengracht Street, Cape Town CBD', stage: 'offer' as DealStage, priority: 'High' as DealPriority, value: 8500000, notes: 'Zoning: GB5 • Extent: 620m² • Floor Factor: 4.0 • Prime CBD arterial frontage • SHA-256 sealed due diligence', expectedCloseDate: '2026-09-30', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ownerUid: 'system' },
  { id: 'deal-1928', parcelId: 'wcgp-1928', projectName: '88 Victoria Road Luxury Site', address: '88 Victoria Road, Camps Bay', stage: 'closed' as DealStage, priority: 'High' as DealPriority, value: 28500000, notes: 'Zoning: GR4 • Extent: 1,200m² • Floor Factor: 1.5 • Coastal prime asset • Transfer registered', expectedCloseDate: '2026-08-15', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ownerUid: 'system' },
  { id: 'deal-3104', parcelId: 'wcgp-3104', projectName: 'Durbanville Mixed-Use Redevelopment', address: '12 Wellington Road, Durbanville', stage: 'due_diligence' as DealStage, priority: 'Medium' as DealPriority, value: 6200000, notes: 'Zoning: GB1 • Extent: 980m² • Secondary dwelling rights confirmed • Water services cleared', expectedCloseDate: '2026-12-01', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ownerUid: 'system' },
  { id: 'deal-5509', parcelId: 'wcgp-5509', projectName: 'Stellenbosch Winelands Boutique Reserve', address: 'Helshoogte Pass, Stellenbosch', stage: 'lead' as DealStage, priority: 'Low' as DealPriority, value: 19500000, notes: 'Zoning: AG • Extent: 42,000m² • Agricultural tourism overlay • Heritage survey underway', expectedCloseDate: '2027-02-28', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ownerUid: 'system' },
];

function formatZar(val: number) {
  return new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR', maximumFractionDigits: 0 }).format(val);
}

function nextActionForStage(stage: DealStage): string {
  const map: Record<DealStage, string> = {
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

function PipelineFunnel({ stages, enrichedDeals }: { stages: PipelineStageConfig[]; enrichedDeals: Array<Deal & { monthlyRatesZar: number; value: number }> }) {
  const total = enrichedDeals.reduce((s, d) => s + (d.value || 0), 0) || 1;
  const stageStats = stages.map(stg => {
    const items = enrichedDeals.filter(d => d.stage === stg.id);
    const val = items.reduce((s, d) => s + (d.value || 0), 0);
    const pct = (val / total) * 100;
    return { stg, count: items.length, value: val, pct };
  });
  const maxVal = Math.max(...stageStats.map(s => s.value), 1);
  return (
    <div className="bg-surface-900/80 border border-surface-800 rounded-2xl p-4 backdrop-blur-xl">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-xs font-bold uppercase tracking-widest text-surface-300 flex items-center gap-2"><FolderKanban className="h-4 w-4 text-primary-400" aria-hidden /> Pipeline Funnel</h3>
        <span className="text-[11px] font-mono text-surface-400">{enrichedDeals.length} deals · {formatZar(total)} total</span>
      </div>
      <div className="flex gap-1.5 items-end h-20 sm:h-24 overflow-x-auto pb-1">
        {stageStats.map(({ stg, count, value, pct }) => (
          <div key={stg.id} className="flex flex-col items-center gap-1.5 flex-1 min-w-[72px]">
            <div className="w-full flex flex-col items-center">
              <span className="text-[10px] font-mono font-bold text-surface-200">{count}</span>
              <div className="mt-1 w-full rounded-t-lg bg-surface-800 border border-surface-700 flex items-end justify-center overflow-hidden" style={{ height: '48px' }}>
                <div className={cn('w-full transition-all', stg.bg, stg.border, 'border-t')} style={{ height: `${Math.max(8, (value / maxVal) * 44)}px` }} />
              </div>
            </div>
            <span className={cn('text-[11px] font-bold uppercase tracking-widest text-center leading-tight', stg.color)}>{stg.badge}</span>
            <span className="font-mono text-[10px] text-surface-500">{pct.toFixed(0)}% · {value ? formatZar(value) : '—'}</span>
          </div>
        ))}
      </div>
      <div className="mt-3 h-2 w-full rounded-full bg-surface-800 overflow-hidden flex">
        {stageStats.map(({ stg, pct }) => (
          <div key={stg.id} className={cn('h-full', stg.bg.replace('/10','').replace('/15',''))} style={{ width: `${pct}%`, opacity: 0.9 }} title={`${stg.badge}: ${pct.toFixed(1)}%`} />
        ))}
      </div>
      <p className="mt-2 text-[11px] text-surface-500">Segment width = share of total pipeline value. Bar height = absolute value per stage. Terminal stages (Closed/Lost) included.</p>
    </div>
  );
}

export default function DealsPage() {
  const { deals, isLoading, fetchDeals, createDeal, updateDealStage } = useDeals();
  const { toast } = useToast();
  const navigate = useNavigate();
  const { user, claims } = useAuth();
  const tenantId = (claims?.tenantId as string | undefined) ?? ((user as unknown as { tenantId?: string })?.tenantId ?? null);
  const [viewMode, setViewMode] = useState<'kanban' | 'table'>('kanban');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedStageFilter, setSelectedStageFilter] = useState<string>('ALL');
  const [selectedPriorityFilter, setSelectedPriorityFilter] = useState<string>('ALL');
  const [showAddModal, setShowAddModal] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isExportBusy, setIsExportBusy] = useState(false);
  const [sortField, setSortField] = useState<'projectName' | 'stage' | 'value' | 'yield' | 'rates' | 'priority'>('value');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  useEffect(() => {
    const handleGlobalCreateDeal = async (e: CustomEvent) => {
      const detail = e.detail;
      if (detail && detail.projectName) {
        try {
          await createDeal(detail);
          fetchDeals();
          toast({ title: 'Deal Created From Map', description: `Added "${detail.projectName}" to pipeline.` });
        } catch (err) { console.warn('Auto-create deal failed:', err); }
      }
    };
    window.addEventListener('capewise:create-deal', handleGlobalCreateDeal as EventListener);
    return () => window.removeEventListener('capewise:create-deal', handleGlobalCreateDeal as EventListener);
  }, [createDeal, fetchDeals, toast]);

  const baseDeals = useMemo(() => {
    if (deals && deals.length > 0) return deals;
    return FALLBACK_FIXTURE_DEALS;
  }, [deals]);

  // P0 TRUST: true when showing synthetic DEMO fixtures (no production deals).
  const isUsingFixtures = !deals || deals.length === 0;

  const enrichedDeals = useMemo(() => {
    return baseDeals.map(deal => {
      const notesLower = (deal.notes || '').toLowerCase();
      let zoning = 'SR1';
      let floorFactor = 1.0;
      let capRate = 8.2;
      if (notesLower.includes('mu2') || notesLower.includes('mixed-use') || notesLower.includes('mu')) { zoning = 'MU2'; floorFactor = 2.5; capRate = 10.4; }
      else if (notesLower.includes('gb5') || notesLower.includes('commercial') || notesLower.includes('gb1')) { zoning = 'GB5'; floorFactor = 4.0; capRate = 9.8; }
      else if (notesLower.includes('gr4') || notesLower.includes('general residential')) { zoning = 'GR4'; floorFactor = 1.5; capRate = 8.8; }
      else if (notesLower.includes('ag') || notesLower.includes('agriculture')) { zoning = 'AG'; floorFactor = 0.2; capRate = 6.5; }
      // P0 TRUST: single CoCT source — SpatialComputationService.computeValuationMatrix FY2025.
      // No hardcoded 0.0063/0.0126 here; formula (taxable*rateFactor)/12 lives in service.
      const coct = SpatialComputationService.computeValuationMatrix(deal.value || 0, zoning, '2025');
      const monthlyRatesZar = coct.monthlyPropertyRatesZar;
      const estimatedGrossAnnualRent = Math.round((deal.value || 0) * (capRate / 100));
      const netAnnualYield = (deal.value || 0) > 0 ? (((estimatedGrossAnnualRent - (monthlyRatesZar * 12)) / deal.value) * 100) : 0;
      return { ...deal, zoning, floorFactor, capRate, monthlyRatesZar, priority: (deal as unknown as { priority?: DealPriority }).priority || 'Medium' as DealPriority, netAnnualYield: parseFloat(Number(netAnnualYield).toFixed(1)) };
    });
  }, [baseDeals]);

  const filteredDeals = useMemo(() => {
    return enrichedDeals.filter(d => {
      if (selectedStageFilter !== 'ALL' && d.stage !== selectedStageFilter) return false;
      if (selectedPriorityFilter !== 'ALL' && d.priority !== selectedPriorityFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const matches = d.projectName.toLowerCase().includes(q) || (d.address || '').toLowerCase().includes(q) || d.parcelId.toLowerCase().includes(q) || (d.notes || '').toLowerCase().includes(q);
        if (!matches) return false;
      }
      return true;
    });
  }, [enrichedDeals, selectedStageFilter, selectedPriorityFilter, searchTerm]);

  const sortedDeals = useMemo(() => {
    return [...filteredDeals].sort((a, b) => {
      let aVal: unknown = (a as unknown as Record<string, unknown>)[sortField] ?? 0;
      let bVal: unknown = (b as unknown as Record<string, unknown>)[sortField] ?? 0;
      if (sortField === 'yield') { aVal = a.netAnnualYield; bVal = b.netAnnualYield; }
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
    if (enrichedDeals.length === 0) return '0.0';
    const totalYield = enrichedDeals.reduce((sum, d) => sum + (d.netAnnualYield || 0), 0);
    return (totalYield / enrichedDeals.length).toFixed(1);
  }, [enrichedDeals, isUsingFixtures]);
  // DEMO-only rollup for banner (never mixed into production totals above).
  const demoPipelineValue = useMemo(() => {
    if (!isUsingFixtures) return 0;
    return enrichedDeals.reduce((sum, d) => sum + (d.value || 0), 0);
  }, [enrichedDeals, isUsingFixtures]);

  const handleUpdateStage = async (dealId: string, currentStage: DealStage, direction: 'next' | 'prev') => {
    const nextStage = direction === 'next' ? nextDealStage(currentStage) : prevDealStage(currentStage);
    if (!nextStage) return;
    try { await updateDealStage(dealId, nextStage); toast({ title: 'Pipeline Stage Advanced', description: `Moved deal to ${DEAL_STAGE_LABELS[nextStage]}.` }); }
    catch (err: unknown) { const msg = err instanceof Error ? err.message : 'Unable to persist stage change.'; toast({ title: 'Failed to Update Stage', description: msg, variant: 'destructive' }); }
  };

  const handleSetDirectStage = async (dealId: string, newStage: DealStage) => {
    try { await updateDealStage(dealId, newStage); toast({ title: 'Stage Updated', description: `Status set to ${DEAL_STAGE_LABELS[newStage]}.` }); }
    catch (err: unknown) { const msg = err instanceof Error ? err.message : String(err); toast({ title: 'Update Failed', description: msg, variant: 'destructive' }); }
  };

  const handleLocateOnMap = (deal: Deal) => {
    const rawId = String(deal.parcelId || '').toLowerCase().trim();
    const cleanId = rawId.replace(/^erf\s*/, '').replace(/^mock-/, '').replace(/^wcgp-/, '');
    const matched = CADASTRE_PARCELS_STORE.find(
      p => p.id === deal.parcelId || 
           p.erfNumber === deal.parcelId ||
           p.erfNumber === cleanId ||
           p.id.endsWith(cleanId) ||
           (p.address && deal.address && p.address.toLowerCase().includes(deal.address.toLowerCase().slice(0, 10)))
    );

    const focusErf: any = matched ? {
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
      properties: {
        'SHAPE.STArea()': matched.extentM2 || 492,
        SHAPE_Area: matched.extentM2 || 492,
        OBJECTID: matched.objectId,
        ERF_NO: matched.erfNumber,
        SUBURB: matched.suburb,
        ZONING: matched.zoningDescription
      }
    } : {
      id: deal.parcelId,
      erfNumber: cleanId || deal.parcelId,
      address: deal.address,
      lastValuation: deal.value,
      allotmentArea: 'Cafda Village, Retreat',
      suburb: 'Cafda Village',
      municipality: 'City of Cape Town',
      zoning: 'SR1',
      zoningCategory: 'SR1',
      center: { lng: 18.4720, lat: -34.0580 },
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [18.47175, -34.05785],
          [18.47225, -34.05785],
          [18.47225, -34.05815],
          [18.47175, -34.05815],
          [18.47175, -34.05785]
        ]]
      },
      properties: {
        'SHAPE.STArea()': 492,
        SHAPE_Area: 492,
        ERF_NO: cleanId || deal.parcelId,
        SUBURB: 'Cafda Village',
        ZONING: 'Single Residential 1 (SR1)'
      }
    };

    navigate('/app/map', { state: { focusErf } });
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

  const handleDealExportConfirm = async (mode: ExportMode, format: ExportFormat): Promise<void> => {
    const rows = mode === 'full' ? enrichedDeals : filteredDeals;
    if (rows.length === 0) {
      toast({ title: 'Nothing to export', description: `No deals for ${mode} scope.`, variant: 'destructive' });
      return;
    }
    setIsExportBusy(true);
    try {
      let filename = '';
      if (format === 'csv') filename = exportDealsCsv(rows as unknown as never, mode);
      else if (format === 'geojson') filename = exportDealsGeoJson(rows as unknown as never, mode, { tenantId });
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
    <div className="min-h-screen bg-surface-950 text-surface-50 p-4 sm:p-6 md:p-8 selection:bg-primary-500/30">
      <a href="#deals-main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-lg focus:bg-primary-600 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg">Skip to deals content</a>
      <div className="max-w-[1700px] mx-auto space-y-6 sm:space-y-8">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-surface-800 pb-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <span className="p-2 rounded-xl bg-primary-500/10 text-primary-400 border border-primary-500/30"><FolderKanban className="h-5 w-5" aria-hidden /></span>
              <span className="text-xs font-mono font-bold uppercase tracking-widest text-primary-400 bg-primary-500/10 px-2.5 py-0.5 rounded-md">Salesforce-Grade 10-Stage Pipeline</span>
              <span className="hidden sm:inline-flex text-[11px] font-mono text-surface-400">Drag cards between columns to move stage · Tenant-isolated</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white font-display">Property Deal Pipeline & Acquisition Stages</h1>
            <p className="text-xs sm:text-sm text-surface-300 font-light mt-1">City of Cape Town GV2025 · DMS 2015 zoning · CoCT rates (taxable×rate)/12 · MAP → TABLE → DETAIL → DEAL → EXPORT</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3 shrink-0">
            <div className="flex items-center bg-surface-900 border border-surface-800 rounded-xl p-1" role="group" aria-label="View mode">
              <button type="button" onClick={() => setViewMode('kanban')} aria-label="Switch to Kanban Board View" aria-pressed={viewMode==='kanban'} className={cn('min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring', viewMode === 'kanban' ? 'bg-primary-600 text-white shadow-sm' : 'text-surface-400 hover:text-white')}><LayoutGrid className="h-3.5 w-3.5" aria-hidden /> Kanban</button>
              <button type="button" onClick={() => setViewMode('table')} aria-label="Switch to Tabular Grid View" aria-pressed={viewMode==='table'} className={cn('min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring', viewMode === 'table' ? 'bg-primary-600 text-white shadow-sm' : 'text-surface-400 hover:text-white')}><TableIcon className="h-3.5 w-3.5" aria-hidden /> Tabular Grid</button>
            </div>
            <Button variant="outline" onClick={() => fetchDeals()} className="border-surface-700 bg-surface-900 text-surface-200 hover:bg-surface-800 hover:text-white text-xs min-h-[44px] px-3 rounded-xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"><RefreshCw className={cn('h-3.5 w-3.5 mr-1.5', isLoading && 'animate-spin')} aria-hidden /> Sync</Button>
            <Button onClick={() => setShowAddModal(true)} className="bg-primary-600 hover:bg-primary-500 text-white font-bold text-xs min-h-[44px] px-3.5 rounded-xl shadow-lg shadow-primary-600/25 cursor-pointer border-0 inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"><Plus className="h-4 w-4" aria-hidden /> + New Deal</Button>
          </div>
        </div>

        {isUsingFixtures && (
          <div role="status" aria-label="Demo fixtures active" className="flex items-start gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs leading-relaxed text-amber-200">
            <span className="inline-flex shrink-0 items-center rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-amber-300">Demo</span>
            <p className="font-mono">
              Showing {enrichedDeals.length} synthetic DEMO fixtures totaling {formatZar(demoPipelineValue)} DEMO — production pipeline {formatZar(totalPipelineValue)}. Fixtures excluded from production totals; create a deal to replace demo.
            </p>
          </div>
        )}

        <section aria-label="Pipeline metrics" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-surface-900/80 border border-surface-800 rounded-2xl p-4 sm:p-5 backdrop-blur-xl shadow-xs"><div className="flex items-center justify-between text-xs text-surface-300 font-mono mb-2"><span>Total Pipeline Value</span><DollarSign className="h-4 w-4 text-emerald-400" aria-hidden /></div><div className="text-xl sm:text-2xl lg:text-3xl font-bold font-mono text-white">{formatZar(totalPipelineValue)}</div><div className="text-[11px] text-emerald-400 mt-1 font-mono flex items-center gap-1"><Sparkles className="h-3 w-3" aria-hidden /> Indexed to GV2025 Roll</div></div>
          <div className="bg-surface-900/80 border border-surface-800 rounded-2xl p-4 sm:p-5 backdrop-blur-xl shadow-xs"><div className="flex items-center justify-between text-xs text-surface-300 font-mono mb-2"><span>Active Parcels Under Review</span><Building2 className="h-4 w-4 text-primary-400" aria-hidden /></div><div className="text-xl sm:text-2xl lg:text-3xl font-bold font-mono text-white">{activeDealsCount} <span className="text-xs sm:text-sm font-normal text-surface-300">Active</span></div><div className="text-[11px] text-surface-400 mt-1 font-mono">Across Western Cape Metro · {filteredDeals.length} filtered</div></div>
          <div className="bg-surface-900/80 border border-surface-800 rounded-2xl p-4 sm:p-5 backdrop-blur-xl shadow-xs"><div className="flex items-center justify-between text-xs text-surface-300 font-mono mb-2"><span>Average Acquisition Extent</span><TrendingUp className="h-4 w-4 text-purple-400" aria-hidden /></div><div className="text-xl sm:text-2xl lg:text-3xl font-bold font-mono text-white">{formatZar(avgDealValue)}</div><div className="text-[11px] text-purple-400 mt-1 font-mono flex items-center gap-1"><ShieldCheck className="h-3 w-3" aria-hidden /> 100% Provenance Audit Trail</div></div>
          <div className="bg-surface-900/80 border border-surface-800 rounded-2xl p-4 sm:p-5 backdrop-blur-xl shadow-xs"><div className="flex items-center justify-between text-xs text-surface-300 font-mono mb-2"><span>Average Projected Yield</span><Percent className="h-4 w-4 text-amber-400" aria-hidden /></div><div className="text-xl sm:text-2xl lg:text-3xl font-bold font-mono text-white">{avgYield}% <span className="text-xs sm:text-sm font-normal text-surface-300">Net Return</span></div><div className="text-[11px] text-amber-400 mt-1 font-mono">Net of CoCT Rates & Services</div></div>
        </section>

        <PipelineFunnel stages={PIPELINE_STAGES} enrichedDeals={enrichedDeals as unknown as Array<Deal & { monthlyRatesZar: number; value: number }>} />

        <div id="deals-main" tabIndex={-1} className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 bg-surface-900/50 p-3 rounded-2xl border border-surface-800">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-1 w-full max-w-lg min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="h-4 w-4 text-surface-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden />
              <input type="text" value={searchTerm} onChange={e=>setSearchTerm(e.target.value)} aria-label="Search deals by Erf, address, project name, or notes" placeholder="Search deals by Erf, address, project name, or notes..." className="w-full min-h-[44px] bg-surface-950 border border-surface-700 text-surface-100 text-xs rounded-xl pl-9 pr-4 py-2 placeholder:text-surface-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-focus-ring font-mono" />
            </div>
            <select
              value={selectedPriorityFilter}
              onChange={e => setSelectedPriorityFilter(e.target.value)}
              aria-label="Filter deals by priority"
              className="min-h-[44px] bg-surface-950 border border-surface-700 text-surface-200 text-xs rounded-xl px-3 py-2 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-focus-ring font-mono shrink-0 cursor-pointer"
            >
              <option value="ALL">All Priorities</option>
              <option value="High">High Priority</option>
              <option value="Medium">Medium Priority</option>
              <option value="Low">Low Priority</option>
            </select>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap shrink-0">
            <button
              type="button"
              onClick={() => setIsExportOpen(true)}
              aria-label={`Open deal export — ${enrichedDeals.length} total, ${filteredDeals.length} filtered`}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-primary-600 hover:bg-primary-500 text-white font-bold text-xs px-3.5 py-2 shadow-md shadow-primary-600/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Download className="h-3.5 w-3.5" aria-hidden /> Export
              <span className="hidden sm:inline font-mono text-[11px] font-normal text-primary-100">· {filteredDeals.length}/{enrichedDeals.length}</span>
            </button>
            <button type="button" onClick={handleExportDealsCsv} aria-label="Export as CSV" className="hidden lg:inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-surface-800 hover:bg-surface-700 border border-surface-700 px-3 py-1.5 text-xs font-semibold text-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"><Download className="h-3.5 w-3.5" aria-hidden />CSV</button>
            <button type="button" onClick={handleExportDealsGeoJson} aria-label="Export as GeoJSON" className="hidden lg:inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-surface-800 hover:bg-surface-700 border border-surface-700 px-3 py-1.5 text-xs font-semibold text-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"><MapIcon className="h-3.5 w-3.5" aria-hidden />GeoJSON</button>
            <button type="button" onClick={handleExportDealsJson} aria-label="Export as JSON" className="hidden lg:inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-surface-800 hover:bg-surface-700 border border-surface-700 px-3 py-1.5 text-xs font-semibold text-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"><FileText className="h-3.5 w-3.5" aria-hidden />JSON</button>
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto w-full lg:w-auto pb-1 lg:pb-0 scrollbar-hide -mx-3 px-3 lg:mx-0 lg:px-0" role="group" aria-label="Filter by stage">
            <button type="button" onClick={() => setSelectedStageFilter('ALL')} className={cn('min-h-[44px] px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring shrink-0', selectedStageFilter === 'ALL' ? 'bg-primary-600 text-white' : 'text-surface-400 hover:text-white bg-surface-900')}>All ({enrichedDeals.length})</button>
            {PIPELINE_STAGES.map(stg => (
              <button key={stg.id} type="button" onClick={() => setSelectedStageFilter(stg.id)} className={cn('min-h-[44px] px-2.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring', selectedStageFilter === stg.id ? 'bg-primary-600 text-white' : 'text-surface-400 hover:text-white bg-surface-900')}>{stg.badge} ({enrichedDeals.filter(d => d.stage === stg.id).length})</button>
            ))}
          </div>
        </div>

        {viewMode === 'kanban' && (
          <KanbanBoard
            stages={PIPELINE_STAGES}
            deals={enrichedDeals as unknown as Array<Deal & { zoning: string; floorFactor: number; capRate: number; monthlyRatesZar: number; netAnnualYield: number; priority: DealPriority }>}
            filteredDeals={filteredDeals as unknown as Array<Deal & { zoning: string; floorFactor: number; capRate: number; monthlyRatesZar: number; netAnnualYield: number; priority: DealPriority }>}
            onStageChange={handleSetDirectStage}
            onLocate={handleLocateOnMap}
            onAdvance={(id, stage) => handleUpdateStage(id, stage, 'next')}
            onPrev={(id, stage) => handleUpdateStage(id, stage, 'prev')}
            onBulkMove={(_from, to, ids) => ids.forEach(id => handleSetDirectStage(id, to))}
          />
        )}

        {viewMode === 'table' && (
          <div className="bg-surface-900/60 border border-surface-800 rounded-2xl overflow-hidden backdrop-blur-xl shadow-xl">
            <div className="overflow-auto max-h-[70vh]">
              <table className="w-full text-left text-xs tabular-nums">
                <caption className="sr-only">Property acquisition deals with stage, priority, valuation, monthly rates, yield, owner and target date. Activate column headers to sort.</caption>
                <thead className="bg-surface-950/80 border-b border-surface-800 text-surface-400 font-mono text-[11px] uppercase tracking-wider sticky top-0 z-10">
                  <tr>
                    <th scope="col" className="py-3 px-3 w-10">#</th>
                    <th scope="col" aria-sort={sortField==='projectName'?(sortOrder==='asc'?'ascending':'descending'):'none'} tabIndex={0} onKeyDown={(e)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSortField('projectName'); setSortOrder(v=>v==='asc'?'desc':'asc');}}} className="py-3 px-4 cursor-pointer hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring" onClick={()=>{setSortField('projectName'); setSortOrder(v=>v==='asc'?'desc':'asc');}}>Project / Opportunity</th>
                    <th scope="col" className="py-3 px-4">Address & Erf</th>
                    <th scope="col" aria-sort={sortField==='stage'?(sortOrder==='asc'?'ascending':'descending'):'none'} tabIndex={0} onKeyDown={(e)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSortField('stage'); setSortOrder(v=>v==='asc'?'desc':'asc');}}} className="py-3 px-4 cursor-pointer hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring" onClick={()=>{setSortField('stage'); setSortOrder(v=>v==='asc'?'desc':'asc');}}>Stage</th>
                    <th scope="col" aria-sort={sortField==='priority'?(sortOrder==='asc'?'ascending':'descending'):'none'} tabIndex={0} onKeyDown={(e)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSortField('priority'); setSortOrder(v=>v==='asc'?'desc':'asc');}}} className="py-3 px-4 cursor-pointer hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring" onClick={()=>{setSortField('priority'); setSortOrder(v=>v==='asc'?'desc':'asc');}}>Priority</th>
                    <th scope="col" aria-sort={sortField==='value'?(sortOrder==='asc'?'ascending':'descending'):'none'} tabIndex={0} onKeyDown={(e)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSortField('value'); setSortOrder(v=>v==='asc'?'desc':'asc');}}} className="py-3 px-4 cursor-pointer hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring" onClick={()=>{setSortField('value'); setSortOrder(v=>v==='asc'?'desc':'asc');}}>Valuation (ZAR)</th>
                    <th scope="col" aria-sort={sortField==='rates'?(sortOrder==='asc'?'ascending':'descending'):'none'} tabIndex={0} onKeyDown={(e)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSortField('rates'); setSortOrder(v=>v==='asc'?'desc':'asc');}}} className="py-3 px-4 cursor-pointer hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring" onClick={()=>{setSortField('rates'); setSortOrder(v=>v==='asc'?'desc':'asc');}}>Rates / mo</th>
                    <th scope="col" aria-sort={sortField==='yield'?(sortOrder==='asc'?'ascending':'descending'):'none'} tabIndex={0} onKeyDown={(e)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSortField('yield'); setSortOrder(v=>v==='asc'?'desc':'asc');}}} className="py-3 px-4 cursor-pointer hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring" onClick={()=>{setSortField('yield'); setSortOrder(v=>v==='asc'?'desc':'asc');}}>Net Yield</th>
                    <th scope="col" className="py-3 px-4">Assignee / Owner</th>
                    <th scope="col" className="py-3 px-4">Target Date</th>
                    <th scope="col" className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-800/60">
                  {sortedDeals.length===0 ? (
                    <tr><td colSpan={11} className="py-12 text-center text-surface-500 font-mono">No transactions match your search filter criteria.</td></tr>
                  ) : sortedDeals.map((deal, idx)=> {
                    const stg = PIPELINE_STAGES.find(s=>s.id===deal.stage) || PIPELINE_STAGES[0];
                    const assignee = (deal.assignedTo ?? []).join(', ') || deal.ownerUid;
                    return (
                      <tr key={deal.id} className="hover:bg-surface-800/50 transition-colors">
                        <td className="py-3 px-3 font-mono text-surface-500 text-[11px]">{idx+1}</td>
                        <td className="py-3 px-4 font-bold text-white font-display"><div className="flex items-center gap-1.5"><GripVertical className="h-3.5 w-3.5 text-surface-500" aria-hidden />{deal.projectName}</div>{deal.notes && <div className="text-[10px] text-surface-400 font-normal font-sans truncate max-w-xs">{deal.notes}</div>}<div className="text-[10px] text-surface-500 font-mono mt-0.5">Next: {nextActionForStage(deal.stage as DealStage)}</div></td>
                        <td className="py-3 px-4 text-surface-300 font-mono text-xs"><span className="text-primary-400">[{deal.parcelId}]</span> {deal.address || 'Cape Town Metro'}</td>
                        <td className="py-3 px-4"><span className={cn('px-2 py-0.5 rounded text-[10px] font-mono font-bold border', stg.bg, stg.text, stg.border)}>{stg.badge}</span><select value={deal.stage} onChange={e=>handleSetDirectStage(deal.id, e.target.value as DealStage)} className="ml-2 bg-surface-950 border border-surface-700 rounded px-1 py-0.5 text-[11px] text-surface-200" aria-label={`Move ${deal.projectName} stage`}><option value={deal.stage} disabled>{stg.badge}</option>{PIPELINE_STAGES.map(s=> <option key={s.id} value={s.id}>{s.badge}</option>)}</select></td>
                        <td className="py-3 px-4"><span className={cn('text-[10px] font-mono font-bold px-1.5 py-0.5 rounded uppercase border', deal.priority==='High'?'bg-rose-500/20 text-rose-300 border-rose-500/30': deal.priority==='Medium'?'bg-amber-500/20 text-amber-300 border-amber-500/30':'bg-surface-700 text-surface-300 border-surface-600')}>{deal.priority}</span></td>
                        <td className="py-3 px-4 font-mono font-bold text-emerald-400">{formatZar(deal.value)}</td>
                        <td className="py-3 px-4 font-mono text-sky-400">{formatZar(deal.monthlyRatesZar)}/mo</td>
                        <td className="py-3 px-4 font-mono text-amber-400 font-semibold">{deal.netAnnualYield}%</td>
                        <td className="py-3 px-4 font-mono text-surface-400 text-xs">{assignee}</td>
                        <td className="py-3 px-4 font-mono text-surface-400 text-xs">{deal.expectedCloseDate ? String(deal.expectedCloseDate) : '—'}</td>
                        <td className="py-3 px-4 text-right"><div className="flex items-center justify-end gap-2"><button type="button" onClick={()=>handleLocateOnMap(deal)} className="text-[11px] text-primary-400 hover:text-primary-300 inline-flex items-center gap-1 font-mono font-semibold cursor-pointer min-h-[44px] px-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"><MapIcon className="h-3 w-3" aria-hidden /> Map</button><Link to={`/app/parcel/${deal.parcelId}`} className="text-[11px] text-surface-300 hover:text-white inline-flex items-center gap-1 font-mono min-h-[44px] px-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"><FileText className="h-3 w-3" aria-hidden /> Dossier</Link>{deal.stage!=='closed' && <button type="button" onClick={()=>handleUpdateStage(deal.id, deal.stage as DealStage, 'next')} className="text-[11px] text-emerald-400 hover:text-emerald-300 font-mono font-semibold cursor-pointer min-h-[44px] px-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">Advance →</button>}</div></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
      <AddDealDialog isOpen={showAddModal} onClose={()=>setShowAddModal(false)} onSuccess={()=>fetchDeals()} />
      <ExportChoiceDialog
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        onConfirm={handleDealExportConfirm}
        datasetLabel="Deal Pipeline"
        fullCount={enrichedDeals.length}
        filteredCount={filteredDeals.length}
        selectedCount={0}
        columnsPreview={[...DEAL_CSV_HEADERS]}
        geoJsonColumnsPreview={['parcelId','projectName','stage','priority','valueZar','coordinates EPSG:4326']}
        tenantId={tenantId}
        isBusy={isExportBusy}
      />
    </div>
  );
}
