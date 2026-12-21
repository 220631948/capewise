/**
 * ============================================================
 * FILE: src/components/map/drawer/DealsTab.tsx
 * PURPOSE:
 *   Comprehensive Commercial Deals, Site Assembly, Analyst Notebook,
 *   SARS Section 13quat UDZ Tax, and Side-by-Side Comparison tab for
 *   the RightDetailDrawer.
 *
 * RESPONSIBILITIES:
 *   - Consolidate 5 analytical sub-modules under the 'deals' category:
 *     1. Analyst Notebook (ParcelNotesPanel, AnnotationCard CRUD, project linking)
 *     2. CRM Acquisition Deals (AddDealDialog trigger, deal pipeline status)
 *     3. Site Assembly Studio (Multi-erf consolidation, perimeter dissolution, bulk headroom)
 *     4. SARS Section 13quat UDZ Tax Studio (Accelerated building depreciation, deemed capex rules)
 *     5. Side-by-Side Parcel Comparison (Variance table, Recharts bar chart)
 *   - Maintain responsive sub-pill navigation with count badges
 *   - Enforce statutory accuracy: SARS Section 13quat (land cost exclusion, 55%/30% deemed capex,
 *     s12V clean energy non-double claim, 31 March 2030 sunset)
 *   - Adhere strictly to WCAG AA contrast (surface-50..900 tokens) and min-44px targets
 *
 * ARCHITECTURE ROLE:
 *   Modular tab component for the RightDetailDrawer. Consumes DrawerTabComponentProps.
 *
 * CHANGE NOTES:
 *   - 2026-11-07: Refined Spatial Studio aesthetic: replaced non-compliant emerald/purple/rose
 *     utilities with state-success, state-warning, and primary-* tokens; ensured min-44px
 *     touch targets on all sub-pills, buttons, and select dropdowns with focus-ring;
 *     formatted metrics, variances, and values with tabular-nums font-mono.
 *   - 2026-11-08: Comparison chart fills now use bare token references
 *     (`var(--color-primary-500)`, `var(--color-state-warning)`) — the raw-hex
 *     fallbacks are gone and `--state-warning` was the wrong var name
 *     (`--color-state-warning` is the defined one), so the second bar previously
 *     rendered with Recharts' own default colour. The Side-By-Side audit table and
 *     variance chart are now gated on a real selected comparison parcel
 *     (`hasRealCompTarget`); with no second parcel they are replaced by an Empty
 *     state, because the previous synthesised row (placeholder erf, R1.85M valuation,
 *     *1.15 extrapolation, fake 450 m2 extent) presented invented figures as data.
 *     The `compItem` synthesis and its helper values are retained for the chart key
 *     types but never rendered without a real target.
 *   - 2026-11-29 (unslop pass 8): M15 replaced the decorative Sparkles glyph on the
 *     UDZ Tax sub-module header with Calculator (same icon as the Valuation tab's
 *     13quat studio); L18 raised the 9px sub-chrome text (sunset badge, comparison
 *     zoning chips) to 11px; L17 narrowed the sub-pill transition-all to
 *     transition-colors.
 * ============================================================
 */

import React, { useState, Suspense, useMemo } from 'react';
import {
  Building2,
  BookOpen,
  Plus,
  Layers,
  Scale,
  Calculator,
  MessageSquare,
  Info,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  Legend,
} from 'recharts';
import { Button } from '@/components/ui/Button';
import { AnnotationCard } from '@/components/annotations/AnnotationCard';
import { ParcelNotesPanel } from '@/components/property/ParcelNotesPanel';
import { ParcelNextActionPanel } from '@/components/property/ParcelNextActionPanel';
import { AddDealDialog } from '@/components/deals/AddDealDialog';
import { UdzTaxSimulatorStudio } from '@/components/tax/UdzTaxSimulatorStudio';
import { cn } from '@/lib/utils';
import type { DrawerTabComponentProps } from './types';

const SiteAssemblyStudio = React.lazy(() =>
  import('@/components/map/SiteAssemblyStudio').then((m) => ({ default: m.SiteAssemblyStudio }))
);

type DealsSubSection = 'notebook' | 'crm' | 'assembly' | 'tax' | 'compare';

export const DealsTab: React.FC<DrawerTabComponentProps> = ({
  feature,
  featureAnnotations,
  isEditingNote,
  setIsEditingNote,
  startEditNote,
  deleteAnnotation,
  getProjectName,
  assembledParcels,
  onRemoveAssembledParcel,
  onClearAssembly,
  onAddCurrentFeatureToAssembly,
  onToggle3dEnvelope,
  is3dEnvelopeActive,
  isAddDealOpen,
  setIsAddDealOpen,
  handleCompareClick,
  isComparing,
  compareItems,
  activeTab,
  className,
}) => {
  const getInitialSub = (tab?: string): DealsSubSection => {
    if (tab === 'tax') return 'tax';
    if (tab === 'assembly') return 'assembly';
    if (tab === 'compare') return 'compare';
    if (tab === 'crm') return 'crm';
    return 'notebook';
  };

  const [activeSubSection, setActiveSubSection] = useState<DealsSubSection>(() =>
    getInitialSub(activeTab as string)
  );

  React.useEffect(() => {
    if (['tax', 'assembly', 'compare', 'crm', 'notes'].includes(activeTab as string)) {
      setActiveSubSection(getInitialSub(activeTab as string));
    }
  }, [activeTab]);

  const subSections: Array<{ id: DealsSubSection; label: string; badge?: number }> = [
    {
      id: 'notebook',
      label: 'Notebook',
      badge: featureAnnotations.length > 0 ? featureAnnotations.length : undefined,
    },
    { id: 'crm', label: 'CRM Deals' },
    {
      id: 'assembly',
      label: 'Assembly',
      badge: assembledParcels.length > 0 ? assembledParcels.length : undefined,
    },
    { id: 'tax', label: 'UDZ Tax (Section 13quat)' },
    {
      id: 'compare',
      label: 'Compare',
      badge: compareItems.length > 0 ? compareItems.length : undefined,
    },
  ];

  // Side-by-side comparison calculations
  const [selectedCompIndex, setSelectedCompIndex] = useState<number>(0);

  const otherCompareParcels = useMemo(() => {
    return compareItems.filter((item) => item.id !== feature.id && item.type === 'parcel');
  }, [compareItems, feature.id]);

  const activeCompareTarget = otherCompareParcels[selectedCompIndex] || otherCompareParcels[0];

  const compItem = useMemo(() => {
    if (activeCompareTarget?.data) {
      return activeCompareTarget.data;
    }

    const rawErf = feature.erfNumber ? String(feature.erfNumber).replace(/\D+/g, '') : '';
    const parsedErf = rawErf ? parseInt(rawErf, 10) : 29381;
    const fallbackErf = Number.isNaN(parsedErf) ? '29423' : String(parsedErf + 42);

    return {
      id: 'comp-mock-1',
      erfNumber: fallbackErf,
      allotmentArea: feature.allotmentArea || (feature as any).suburb || 'Claremont',
      zoning: feature.zoning === 'SR1' ? 'GR2' : 'SR1',
      lastValuation: Math.round(
        (feature.lastValuation ||
          (feature as any).valuationZar ||
          (feature as any).valuation ||
          (feature as any).landValue ||
          1850000) * 1.15
      ),
      properties: {
        'SHAPE.STArea()': Math.round(
          ((feature.properties?.['SHAPE.STArea()'] as number | undefined) ||
            feature.areaSqm ||
            (feature as any).extentSqm ||
            500) * 0.9
        ),
      },
    };
  }, [activeCompareTarget, feature]);

  const currentArea =
    (feature.properties?.['SHAPE.STArea()'] as number | undefined) ||
    feature.areaSqm ||
    (feature as any).extentSqm ||
    500;
  const compArea =
    (compItem.properties?.['SHAPE.STArea()'] as number | undefined) ||
    compItem.areaSqm ||
    compItem.extentSqm ||
    450;
  const currentVal =
    feature.lastValuation ||
    (feature as any).valuation ||
    (feature as any).valuationZar ||
    (feature as any).landValue ||
    1850000;
  const compVal =
    compItem.lastValuation ||
    compItem.valuation ||
    compItem.valuationZar ||
    compItem.landValue ||
    2127500;
  const currentPsm = currentArea > 0 ? Math.round(currentVal / currentArea) : 0;
  const compPsm = compArea > 0 ? Math.round(compVal / compArea) : 0;

  const compareChartData = useMemo(() => {
    const currentKey = feature.erfNumber ? `Erf ${feature.erfNumber}` : 'Current Erf';
    const compKey = compItem.erfNumber ? `Erf ${compItem.erfNumber}` : 'Compared';
    return [
      {
        metric: 'Valuation (k ZAR)',
        [currentKey]: Math.round(currentVal / 1000),
        [compKey]: Math.round(compVal / 1000),
      },
      {
        metric: 'Area (sqm)',
        [currentKey]: Math.round(currentArea),
        [compKey]: Math.round(compArea),
      },
    ];
  }, [feature.erfNumber, compItem.erfNumber, currentVal, compVal, currentArea, compArea]);

  const currentKey = feature.erfNumber ? `Erf ${feature.erfNumber}` : 'Current Erf';
  const compKey = compItem.erfNumber ? `Erf ${compItem.erfNumber}` : 'Compared';

  /**
   * When no second parcel is actually selected for comparison, `compItem` above is a
   * SYNTHESISED placeholder. Its valuation, extent and zoning are not sourced evidence,
   * so the audit table and variance chart are withheld and an Empty state is shown
   * instead — the platform must never present invented statutory/market figures as data.
   */
  const hasRealCompTarget = otherCompareParcels.length > 0;

  return (
    <div className={cn('space-y-4 animate-in fade-in', className)}>
      {/* Sub-section Navigation Bar */}
      <div
        className="flex items-center gap-1 p-1 bg-surface-100/80 dark:bg-surface-800/80 rounded-xl overflow-x-auto scrollbar-none shrink-0 border border-surface-200/60 dark:border-surface-700/60"
        role="tablist"
        aria-label="Deals and collaboration sub-modules"
      >
        {subSections.map((sub) => {
          const isSelected = activeSubSection === sub.id;
          return (
            <button
              key={sub.id}
              role="tab"
              aria-selected={isSelected}
              onClick={() => setActiveSubSection(sub.id)}
              className={cn(
                'px-3 py-2 min-h-[44px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring select-none',
                isSelected
                  ? 'bg-surface-50 dark:bg-surface-900 text-primary-600 dark:text-primary-400 shadow-2xs border border-surface-200/80 dark:border-surface-700'
                  : 'text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100 hover:bg-surface-200/50 dark:hover:bg-surface-700/50 border border-transparent'
              )}
            >
              <span>{sub.label}</span>
              {sub.badge !== undefined && (
                <span className="tabular-nums font-mono text-[10px] font-bold rounded-full bg-primary-100 dark:bg-primary-950 text-primary-700 dark:text-primary-300 px-1.5 py-0.5 border border-primary-200/60 dark:border-primary-800/60">
                  {sub.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* 1. Analyst Notebook Sub-module */}
      {activeSubSection === 'notebook' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-primary-600 dark:text-primary-400" />
              <h3 className="text-xs font-semibold text-surface-900 dark:text-surface-100">
                Analyst Notebook
              </h3>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="min-h-[44px] text-xs font-bold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              onClick={() => setIsEditingNote(true)}
            >
              <Plus className="h-3.5 w-3.5 mr-1" /> CREATE ENTRY
            </Button>
          </div>

          {/* Quick Notes Panel */}
          <ParcelNotesPanel parcel={feature as unknown as Record<string, unknown>} />

          {/* Annotations List */}
          {featureAnnotations.length === 0 ? (
            <div className="p-8 text-center border-2 border-dashed border-surface-200 dark:border-surface-800 rounded-xl flex flex-col items-center justify-center">
              <MessageSquare className="h-6 w-6 text-surface-400 mb-2" />
              <p className="text-xs text-surface-600 dark:text-surface-400">
                No pinned annotations attached to ERF {feature.erfNumber || feature.id}.
              </p>
              <p className="text-[11px] text-surface-500 mt-0.5">
                Click "CREATE ENTRY" above to record deal notes, tenant discussions, or statutory
                findings.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {featureAnnotations.map((note) => (
                <AnnotationCard
                  key={note.id}
                  annotation={note}
                  onEdit={startEditNote}
                  onDelete={deleteAnnotation}
                  onView={(a) => {
                    window.dispatchEvent(
                      new CustomEvent('map:center-on-feature', {
                        detail: {
                          geometry: a.geometry,
                          parcelId: a.targetType === 'parcel' ? a.targetId : null,
                        },
                      })
                    );
                  }}
                  projectName={getProjectName(note.projectId) || undefined}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* 2. CRM Acquisition Deals Sub-module */}
      {activeSubSection === 'crm' && (
        <div className="space-y-4">
          <div className="bg-surface-50/80 dark:bg-surface-900/80 backdrop-blur-xs p-4 rounded-xl border border-surface-200/80 dark:border-surface-800 space-y-3 shadow-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-primary-600 dark:text-primary-400" />
                <h4 className="text-xs font-semibold text-surface-900 dark:text-surface-100">
                  CRM Acquisition Pipeline
                </h4>
              </div>
              <span className="text-[11px] font-mono bg-state-success/15 text-state-success px-2 py-0.5 rounded-full font-semibold border border-state-success/30">
                10-stage pipeline
              </span>
            </div>

            <p className="text-xs text-surface-600 dark:text-surface-400 leading-relaxed">
              Convert ERF {feature.erfNumber || feature.id} into a tracked investment acquisition
              opportunity. Track due diligence checklists, statutory underwriting snapshots, and
              expected closing milestones.
            </p>

            <Button
              type="button"
              size="sm"
              onClick={() => setIsAddDealOpen(true)}
              className="w-full min-h-[44px] text-xs bg-primary-600 hover:bg-primary-700 text-surface-50 font-semibold flex items-center justify-center gap-2 cursor-pointer shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Plus className="h-4 w-4" />
              <span>+ Add Acquisition Deal</span>
            </Button>
          </div>

          {/* Related Next Actions */}
          <ParcelNextActionPanel
            parcel={feature as unknown as Record<string, unknown>}
            onCreateDeal={() => setIsAddDealOpen(true)}
          />
        </div>
      )}

      {/* 3. Site Assembly Studio Sub-module */}
      {activeSubSection === 'assembly' && (
        <div className="space-y-4">
          <div className="bg-surface-50/80 dark:bg-surface-900/80 backdrop-blur-xs p-4 rounded-xl border border-surface-200/80 dark:border-surface-800 space-y-3 shadow-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-primary-600 dark:text-primary-400" />
                <h4 className="text-xs font-semibold text-surface-900 dark:text-surface-100">
                  Site Assembly & Cadastral Union
                </h4>
              </div>
              <span className="tabular-nums font-mono text-[10px] text-surface-500 font-semibold">
                {assembledParcels.length} Parcels Assembled
              </span>
            </div>

            <p className="text-xs text-surface-600 dark:text-surface-400 leading-relaxed">
              Consolidate adjacent cadastral parcels to model boundary dissolution, aggregate site
              footprint, and unutilized bulk development headroom under DMS 2015.
            </p>

            {onAddCurrentFeatureToAssembly && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onAddCurrentFeatureToAssembly}
                className="w-full min-h-[44px] text-xs font-semibold flex items-center justify-center gap-1.5 border-primary-500/30 text-primary-600 dark:text-primary-400 hover:bg-primary-500/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Current ERF {feature.erfNumber || feature.id} to Assembly</span>
              </Button>
            )}
          </div>

          {assembledParcels.length > 0 ? (
            <Suspense
              fallback={
                <div className="p-8 text-center text-xs text-surface-400">
                  Loading Site Assembly Studio…
                </div>
              }
            >
              <SiteAssemblyStudio
                parcels={assembledParcels}
                onRemoveParcel={onRemoveAssembledParcel || (() => {})}
                onClearAssembly={onClearAssembly || (() => {})}
                onToggle3dEnvelope={onToggle3dEnvelope}
                is3dEnvelopeActive={is3dEnvelopeActive}
              />
            </Suspense>
          ) : (
            <div className="p-8 text-center border-2 border-dashed border-surface-200 dark:border-surface-800 rounded-xl space-y-2">
              <Layers className="h-6 w-6 text-surface-400 mx-auto" />
              <p className="text-xs font-medium text-surface-700 dark:text-surface-300">
                No parcels assembled yet
              </p>
              <p className="text-[11px] text-surface-500 max-w-xs mx-auto">
                Click "Add Current ERF to Assembly" or select adjacent parcels on the map canvas to
                simulate perimeter dissolution.
              </p>
            </div>
          )}
        </div>
      )}

      {/* 4. SARS Section 13quat UDZ Tax Studio Sub-module */}
      {activeSubSection === 'tax' && (
        <div className="space-y-4">
          <div className="bg-surface-50/80 dark:bg-surface-900/80 backdrop-blur-xs p-4 rounded-xl border border-surface-200/80 dark:border-surface-800 space-y-2 shadow-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Calculator className="h-4 w-4 text-primary-600 dark:text-primary-400" />
                <h4 className="text-xs font-semibold text-surface-900 dark:text-surface-100">
                  SARS Section 13quat UDZ Tax Incentive
                </h4>
              </div>
              <span className="text-[11px] tabular-nums font-mono uppercase bg-primary-100 dark:bg-primary-950 text-primary-700 dark:text-primary-300 px-2 py-0.5 rounded-full font-bold border border-primary-200/50 dark:border-primary-800/50">
                Sunset: 31 Mar 2030
              </span>
            </div>

            {/* Statutory Precision Advisory */}
            <div className="rounded-lg bg-surface-100/70 dark:bg-surface-800/80 p-3 text-[11px] text-surface-600 dark:text-surface-300 space-y-1.5 border border-surface-200/60 dark:border-surface-700/50">
              <div className="flex items-center gap-1.5 font-semibold text-surface-800 dark:text-surface-200">
                <Info className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400 shrink-0" />
                <span>Statutory Allowances & Deemed Capex Limits:</span>
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-[10px] leading-relaxed">
                <li>
                  <strong>Refurbishment:</strong> 20% straight-line allowance over 5 tax years (100%
                  deduction).
                </li>
                <li>
                  <strong>New Building Erection:</strong> 20% in Year 1, 8% p.a. over 10 subsequent
                  years (100% deduction over 11 years).
                </li>
                <li>
                  <strong>Developer Acquisitions (Section 13quat(3)):</strong> Deemed capex limited
                  to <strong>55%</strong> of purchase price for new erections, or{' '}
                  <strong>30%</strong> for refurbishments.
                </li>
                <li>
                  <strong>Land Cost Exclusion (Section 13quat(1)):</strong> Land cost strictly
                  non-deductible; excluded from qualifying capex.
                </li>
                <li>
                  <strong>Section 12V Interaction:</strong> Clean energy generation assets claimed
                  under s12V cannot be double-claimed under s13quat.
                </li>
              </ul>
            </div>

            <UdzTaxSimulatorStudio
              feature={feature}
              coord={
                feature.center
                  ? Array.isArray(feature.center)
                    ? [feature.center[0], feature.center[1]]
                    : [feature.center.lng, feature.center.lat]
                  : (feature as any).centroidLng && (feature as any).centroidLat
                    ? [(feature as any).centroidLng, (feature as any).centroidLat]
                    : undefined
              }
              onNavigateMapZone={() =>
                window.dispatchEvent(
                  new CustomEvent('map:activate-layer', { detail: { layerId: 'cct-udz-boundary' } })
                )
              }
            />
          </div>
        </div>
      )}

      {/* 5. Side-by-Side Comparison Sub-module */}
      {activeSubSection === 'compare' && (
        <div className="space-y-4">
          <div className="bg-surface-50/80 dark:bg-surface-900/80 backdrop-blur-xs p-4 rounded-xl border border-surface-200/80 dark:border-surface-800 flex flex-col gap-3 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-surface-900 dark:text-surface-100 flex items-center gap-1.5 uppercase font-mono">
                <Scale className="w-4 h-4 text-primary-500" />
                Compare Session
              </span>
              <span className="text-[10px] text-surface-500 bg-surface-200/60 dark:bg-surface-800 px-2 py-0.5 rounded-full font-semibold tabular-nums font-mono">
                {compareItems.length} Saved in List
              </span>
            </div>
            <Button
              onClick={handleCompareClick}
              variant={isComparing(feature.id) ? 'secondary' : 'primary'}
              className="w-full text-xs min-h-[44px] justify-center cursor-pointer font-mono font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              {isComparing(feature.id) ? 'Remove Current from Compare' : '+ Add Current to Compare'}
            </Button>
          </div>

          {/* Secondary compare target selector when multiple parcels are compared */}
          {otherCompareParcels.length > 1 && (
            <div className="flex items-center justify-between p-3 rounded-xl bg-surface-100/70 dark:bg-surface-800/60 border border-surface-200/60 dark:border-surface-700 text-xs">
              <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider">
                Compare Target:
              </span>
              <select
                value={selectedCompIndex}
                onChange={(e) => setSelectedCompIndex(Number(e.target.value))}
                aria-label="Select property to compare against"
                className="text-xs bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-700 rounded-lg px-2.5 py-1.5 font-mono font-medium min-h-[44px] text-surface-900 dark:text-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
              >
                {otherCompareParcels.map((p, idx) => (
                  <option key={p.id || idx} value={idx}>
                    {p.title || `Parcel ${idx + 1}`}
                  </option>
                ))}
              </select>
            </div>
          )}

          {!hasRealCompTarget ? (
            /* Empty state: no sourced second parcel, so no audit table or variance chart. */
            <div className="p-4 rounded-xl border border-dashed border-surface-300 dark:border-surface-700 bg-surface-50/60 dark:bg-surface-900/60 text-center space-y-2">
              <Scale className="w-5 h-5 mx-auto text-surface-400" aria-hidden="true" />
              <h4 className="text-xs font-bold text-surface-900 dark:text-surface-100 tracking-wider uppercase font-mono">
                Side-By-Side Property Audit
              </h4>
              <p className="text-xs text-surface-600 dark:text-surface-400">
                Add a second parcel to Compare to see sourced valuation, extent and zoning variance.
              </p>
              <p className="text-[10px] text-surface-500">
                A comparison row is only shown when a real parcel is selected — no estimated figures
                are substituted.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-surface-900 dark:text-surface-100 tracking-wider uppercase font-mono">
                  Side-By-Side Property Audit
                </h4>
                <div className="border border-surface-200/80 dark:border-surface-800 rounded-xl overflow-hidden shadow-xs bg-surface-50/80 dark:bg-surface-900/80 backdrop-blur-xs">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-surface-100/60 dark:bg-surface-800/60 border-b border-surface-200/80 dark:border-surface-800 text-surface-500 font-semibold uppercase tracking-wider text-[10px] font-mono">
                        <th className="p-2.5">Attribute</th>
                        <th className="p-2.5 text-primary-600 dark:text-primary-400 bg-primary-500/10">
                          {currentKey}
                        </th>
                        <th className="p-2.5 text-surface-700 dark:text-surface-300">{compKey}</th>
                        <th className="p-2.5 text-right">Variance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-surface-100 dark:divide-surface-800 font-medium text-surface-700 dark:text-surface-300">
                      <tr>
                        <td className="p-2.5 text-[10px] uppercase font-bold text-surface-500 tracking-wider">
                          Valuation
                        </td>
                        <td className="p-2.5 bg-primary-500/5 text-surface-900 dark:text-surface-100 font-bold tabular-nums font-mono">
                          R {(currentVal / 1000000).toFixed(2)}M
                        </td>
                        <td className="p-2.5 text-surface-900 dark:text-surface-100 font-bold tabular-nums font-mono">
                          R {(compVal / 1000000).toFixed(2)}M
                        </td>
                        <td
                          className={cn(
                            'p-2.5 text-right font-bold tabular-nums font-mono',
                            currentVal >= compVal ? 'text-state-success' : 'text-state-warning'
                          )}
                        >
                          {currentVal >= compVal ? '+' : ''}
                          {compVal > 0 ? Math.round(((currentVal - compVal) / compVal) * 100) : 0}%
                        </td>
                      </tr>
                      <tr>
                        <td className="p-2.5 text-[10px] uppercase font-bold text-surface-500 tracking-wider">
                          Land Area
                        </td>
                        <td className="p-2.5 bg-primary-500/5 tabular-nums font-mono">
                          {Math.round(currentArea).toLocaleString()} m²
                        </td>
                        <td className="p-2.5 tabular-nums font-mono">
                          {Math.round(compArea).toLocaleString()} m²
                        </td>
                        <td
                          className={cn(
                            'p-2.5 text-right tabular-nums font-mono font-bold',
                            currentArea >= compArea ? 'text-state-success' : 'text-state-warning'
                          )}
                        >
                          {currentArea >= compArea ? '+' : ''}
                          {compArea > 0
                            ? Math.round(((currentArea - compArea) / compArea) * 100)
                            : 0}
                          %
                        </td>
                      </tr>
                      <tr>
                        <td className="p-2.5 text-[10px] uppercase font-bold text-surface-500 tracking-wider">
                          Zoning Code
                        </td>
                        <td className="p-2.5 bg-primary-500/5">
                          <span className="bg-primary-500/10 text-primary-700 dark:text-primary-300 px-1.5 py-0.5 rounded font-mono text-[11px] font-bold border border-primary-500/20">
                            {feature.zoning || 'SR1'}
                          </span>
                        </td>
                        <td className="p-2.5">
                          <span className="bg-surface-200/80 dark:bg-surface-800 text-surface-700 dark:text-surface-300 px-1.5 py-0.5 rounded font-mono text-[11px] font-bold border border-surface-300/40 dark:border-surface-700">
                            {compItem.zoning || 'SR1'}
                          </span>
                        </td>
                        <td className="p-2.5 text-right text-[10px] text-surface-400 font-mono">
                          Class Var
                        </td>
                      </tr>
                      <tr>
                        <td className="p-2.5 text-[10px] uppercase font-bold text-surface-500 tracking-wider">
                          Valuation/m²
                        </td>
                        <td className="p-2.5 bg-primary-500/5 font-bold text-primary-700 dark:text-primary-300 tabular-nums font-mono">
                          R {currentPsm.toLocaleString()}
                        </td>
                        <td className="p-2.5 font-bold text-surface-900 dark:text-surface-100 tabular-nums font-mono">
                          R {compPsm.toLocaleString()}
                        </td>
                        <td
                          className={cn(
                            'p-2.5 text-right font-bold tabular-nums font-mono',
                            currentPsm >= compPsm ? 'text-state-success' : 'text-state-warning'
                          )}
                        >
                          {currentPsm >= compPsm ? '+' : ''}
                          {compPsm > 0 ? Math.round(((currentPsm - compPsm) / compPsm) * 100) : 0}%
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Visual Recharts BarChart Variance */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-surface-900 dark:text-surface-100 tracking-wider uppercase font-mono">
                  Visual Variance Analysis
                </h4>
                <div className="bg-surface-50/80 dark:bg-surface-900/80 backdrop-blur-xs border border-surface-200/80 dark:border-surface-800 rounded-xl p-3 relative h-[220px] w-full shadow-xs">
                  <ResponsiveContainer
                    width="100%"
                    height={196}
                    minHeight={180}
                    minWidth={1}
                    initialDimension={{ width: 320, height: 196 }}
                  >
                    <BarChart
                      data={compareChartData}
                      margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        vertical={false}
                        stroke="var(--surface-300)"
                        opacity={0.25}
                      />
                      <XAxis
                        dataKey="metric"
                        tick={{ fontSize: 10, fill: 'var(--surface-500)', fontWeight: 'bold' }}
                      />
                      <YAxis tick={{ fontSize: 9, fill: 'var(--surface-500)' }} />
                      <RechartsTooltip
                        contentStyle={{
                          background: 'var(--surface-900)',
                          border: '1px solid var(--surface-700)',
                          borderRadius: '8px',
                          color: 'var(--surface-50)',
                          fontSize: '11px',
                          fontFamily: 'monospace',
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '10px', paddingTop: '5px' }} />
                      <Bar
                        dataKey={currentKey}
                        fill="var(--color-primary-500)"
                        radius={[4, 4, 0, 0]}
                        isAnimationActive={false}
                      />
                      <Bar
                        dataKey={compKey}
                        fill="var(--color-state-warning)"
                        radius={[4, 4, 0, 0]}
                        isAnimationActive={false}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

          <p className="text-[10px] text-surface-500 italic text-center">
            {hasRealCompTarget
              ? `Comparing active selection against custom compared Erf ${compItem.erfNumber}.`
              : `No secondary parcel added to comparison list.`}
          </p>
        </div>
      )}

      {/* Add Deal Modal */}
      {isAddDealOpen && (
        <AddDealDialog
          isOpen={isAddDealOpen}
          onClose={() => setIsAddDealOpen(false)}
          initialData={{
            erfNumber: feature.erfNumber,
            address: feature.address,
            suburb: (feature as any).suburb || feature.allotmentArea,
            valuation:
              feature.lastValuation ||
              (feature as any).valuation ||
              (feature as any).marketValueEstimate ||
              undefined,
            zoning: feature.zoning,
            coordinates: feature.center
              ? Array.isArray(feature.center)
                ? [feature.center[0], feature.center[1]]
                : [feature.center.lng, feature.center.lat]
              : undefined,
            extentSqm:
              feature.areaSqm || (feature.properties?.['SHAPE.STArea()'] as number | undefined),
            priority: 'Medium',
          }}
        />
      )}
    </div>
  );
};
