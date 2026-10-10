/**
 * ============================================================
 * FILE: src/components/planning/SiteAssemblyStudio.tsx
 * PURPOSE:
 *   Interactive studio component for multi-parcel site assembly & cadastral consolidation.
 *   Displays assembled cadastral parcels, combined site bulk metrics (DMS 2015),
 *   comparative scenario controls (As-Is vs Proposed Rezoning), and Gemini AI statutory feasibility report.
 *
 * RESPONSIBILITIES:
 *   - Render assembled parcel pills with Erf numbers, zoning badges, and individual land area
 *   - Display combined metric summary cards (Area, GLA, Residential Yield, Monthly Rates, GDV)
 *   - Provide interactive rezoning scenario dropdowns and FAR slider overrides
 *   - Render AI statutory feasibility score card, recommended land use mix, and MPBL By-Law hurdles
 *   - Enforce WCAG 2.2 AA accessibility (role="region", aria-labels, high contrast pills, keyboard support)
 *
 * ARCHITECTURE ROLE:
 *   Planning studio tab rendered inside RightDetailDrawer or standalone planning workflows.
 *
 * DEPENDENCIES:
 *   - lucide-react (Layers, Building2, TrendingUp, AlertTriangle, CheckCircle2, ShieldAlert, Sparkles, Trash2, Plus)
 *   - @/services/siteAssemblyService (mergeParcelGeometries, calculateScenarioBulk, computeScenarioComparison, generateStatutoryFeasibility)
 *   - @/types/siteAssembly (AssembledParcel, BulkScenario, StatutoryFeasibilityReport)
 *   - @/components/ui/ConfidenceBadge, SourceBadge
 * ============================================================
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  Layers,
  Building2,
  TrendingUp,
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
  Sparkles,
  Trash2,
  Plus,
  RefreshCw,
  FileText,
  DollarSign,
  Maximize2
} from 'lucide-react';
import {
  mergeParcelGeometries,
  calculateScenarioBulk,
  computeScenarioComparison,
  generateStatutoryFeasibility
} from '@/services/siteAssemblyService';
import type {
  AssembledParcel,
  BulkScenario,
  StatutoryFeasibilityReport
} from '@/types/siteAssembly';
import { ConfidenceBadge } from '@/components/ui/ConfidenceBadge';
import { SourceBadge } from '@/components/ui/SourceBadge';

interface SiteAssemblyStudioProps {
  parcels: AssembledParcel[];
  onRemoveParcel?: (id: string) => void;
  onClearAll?: () => void;
  onAddParcelClick?: () => void;
}

const AVAILABLE_ZONING_CODES = [
  { code: 'SR1', label: 'SR1 - Single Residential 1' },
  { code: 'GR2', label: 'GR2 - General Residential 2 (FAR 1.0)' },
  { code: 'GR4', label: 'GR4 - General Residential 4 (FAR 1.5)' },
  { code: 'MU1', label: 'MU1 - Mixed Use 1 (FAR 1.5)' },
  { code: 'MU2', label: 'MU2 - Mixed Use 2 (FAR 2.0)' },
  { code: 'GB1', label: 'GB1 - General Business 1 (FAR 1.5)' },
  { code: 'GB3', label: 'GB3 - General Business 3 (FAR 3.0)' },
];

export const SiteAssemblyStudio: React.FC<SiteAssemblyStudioProps> = ({
  parcels,
  onRemoveParcel,
  onClearAll,
  onAddParcelClick
}) => {
  const [proposedZoning, setProposedZoning] = useState<string>('MU2');
  const [customFar, setCustomFar] = useState<number | undefined>(undefined);
  const [feasibilityReport, setFeasibilityReport] = useState<StatutoryFeasibilityReport | null>(null);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);

  // 1. Compute merged geometry and combined site area
  const mergedResult = useMemo(() => {
    return mergeParcelGeometries(parcels);
  }, [parcels]);

  // 2. Compute As-Is baseline scenario
  const asIsScenario: BulkScenario = useMemo(() => {
    const primaryZoning = parcels[0]?.currentZoning || 'SR1';
    return calculateScenarioBulk(mergedResult.combinedAreaSqm, primaryZoning, {
      name: `As-Is Baseline (${primaryZoning})`
    });
  }, [mergedResult.combinedAreaSqm, parcels]);

  // 3. Compute Proposed Rezoning scenario
  const proposedScenario: BulkScenario = useMemo(() => {
    return calculateScenarioBulk(mergedResult.combinedAreaSqm, proposedZoning, {
      far: customFar,
      name: `Proposed ${proposedZoning} Rezoning`
    });
  }, [mergedResult.combinedAreaSqm, proposedZoning, customFar]);

  // 4. Compute scenario delta lift
  const comparison = useMemo(() => {
    return computeScenarioComparison(asIsScenario, proposedScenario);
  }, [asIsScenario, proposedScenario]);

  // 5. Trigger AI statutory feasibility report generation
  const handleGenerateFeasibility = async () => {
    if (parcels.length === 0) return;
    setIsGenerating(true);
    try {
      const report = await generateStatutoryFeasibility(
        parcels,
        asIsScenario,
        proposedScenario,
        comparison
      );
      setFeasibilityReport(report);
    } catch (err) {
      console.error('[SiteAssemblyStudio] Error generating feasibility report:', err);
    } finally {
      setIsGenerating(false);
    }
  };

  useEffect(() => {
    if (parcels.length > 0) {
      handleGenerateFeasibility();
    } else {
      setFeasibilityReport(null);
    }
  }, [parcels.length, proposedZoning, customFar]);

  if (!parcels || parcels.length === 0) {
    return (
      <div
        role="region"
        aria-label="Multi-Parcel Site Assembly Studio Empty State"
        className="p-6 bg-slate-900/90 rounded-xl border border-slate-800 text-center space-y-4"
      >
        <div className="w-12 h-12 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto">
          <Layers className="w-6 h-6" />
        </div>
        <div>
          <h3 className="text-base font-semibold text-slate-100">Cadastral Consolidation Studio</h3>
          <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
            Select multiple adjacent parcels on the map canvas to assemble land, consolidate statutory development rights, and evaluate rezoning feasibility.
          </p>
        </div>
        {onAddParcelClick && (
          <button
            type="button"
            onClick={onAddParcelClick}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <Plus className="w-4 h-4" />
            Select Parcels on Map
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label="Multi-Parcel Site Assembly Studio"
      className="space-y-6 text-slate-100"
    >
      {/* Header & Controls */}
      <div className="flex items-center justify-between border-b border-slate-800 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Layers className="w-5 h-5 text-emerald-400" />
            <h2 className="text-lg font-bold text-slate-100">Site Assembly & Consolidation</h2>
            <ConfidenceBadge tier="STATUTORY_VERIFIED" size="sm" />
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Consolidated {parcels.length} Erven • {mergedResult.combinedAreaSqm.toLocaleString()} m² Total Extent
          </p>
        </div>

        {onClearAll && (
          <button
            type="button"
            onClick={onClearAll}
            className="px-2.5 py-1 text-xs font-medium text-slate-400 hover:text-red-400 hover:bg-red-500/10 rounded transition-colors"
          >
            Clear All
          </button>
        )}
      </div>

      {/* Assembled Parcels Pill Bar */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold text-slate-300 uppercase tracking-wider">Assembled Parcels ({parcels.length})</span>
          {onAddParcelClick && (
            <button
              type="button"
              onClick={onAddParcelClick}
              className="text-xs text-emerald-400 hover:text-emerald-300 flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Erf
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {parcels.map((p) => (
            <div
              key={p.id}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-800/80 border border-slate-700 text-xs text-slate-200"
            >
              <span className="font-semibold text-emerald-400">ERF {p.erfNumber}</span>
              <span className="text-slate-400">({p.areaSqm} m²)</span>
              <span className="px-1.5 py-0.5 text-[10px] font-medium bg-slate-700 rounded text-slate-300">{p.currentZoning}</span>
              {onRemoveParcel && (
                <button
                  type="button"
                  onClick={() => onRemoveParcel(p.id)}
                  aria-label={`Remove Erf ${p.erfNumber}`}
                  className="text-slate-400 hover:text-red-400 p-0.5 rounded transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Consolidated Bulk Metrics KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3 bg-slate-900/90 rounded-lg border border-slate-800">
          <div className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
            <Maximize2 className="w-3.5 h-3.5 text-emerald-400" />
            Site Extent
          </div>
          <div className="text-lg font-bold text-slate-100 mt-1">
            {mergedResult.combinedAreaSqm.toLocaleString()} <span className="text-xs font-normal text-slate-400">m²</span>
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            Perimeter: {mergedResult.combinedPerimeterMeters}m
          </div>
        </div>

        <div className="p-3 bg-slate-900/90 rounded-lg border border-slate-800">
          <div className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
            <Building2 className="w-3.5 h-3.5 text-blue-400" />
            Permissible GLA
          </div>
          <div className="text-lg font-bold text-slate-100 mt-1">
            {proposedScenario.permissibleGlaSqm.toLocaleString()} <span className="text-xs font-normal text-slate-400">m²</span>
          </div>
          <div className="text-[10px] text-emerald-400 mt-0.5 font-medium">
            +{comparison.glaPercentageLift}% vs As-Is
          </div>
        </div>

        <div className="p-3 bg-slate-900/90 rounded-lg border border-slate-800">
          <div className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5 text-purple-400" />
            Residential Yield
          </div>
          <div className="text-lg font-bold text-slate-100 mt-1">
            {proposedScenario.estimatedResidentialUnits} <span className="text-xs font-normal text-slate-400">units</span>
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            {proposedScenario.requiredParkingBays} bays required
          </div>
        </div>

        <div className="p-3 bg-slate-900/90 rounded-lg border border-slate-800">
          <div className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
            <DollarSign className="w-3.5 h-3.5 text-amber-400" />
            Est. Monthly Rates
          </div>
          <div className="text-lg font-bold text-slate-100 mt-1">
            R{(proposedScenario.monthlyRatesZar / 1000).toFixed(1)}k <span className="text-xs font-normal text-slate-400">/mo</span>
          </div>
          <SourceBadge provider="CoCT FY2025" className="mt-0.5" />
        </div>
      </div>

      {/* Scenario Rezoning Controls */}
      <div className="p-4 bg-slate-900/90 rounded-xl border border-slate-800 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <span className="text-xs font-semibold text-slate-200 uppercase tracking-wider">Comparative Rezoning Scenario</span>
          <span className="text-xs text-slate-400">As-Is: <span className="text-slate-200 font-semibold">{asIsScenario.zoningCode}</span></span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="proposedZoning" className="block text-xs font-medium text-slate-300 mb-1">
              Target Zoning Category
            </label>
            <select
              id="proposedZoning"
              value={proposedZoning}
              onChange={(e) => {
                setProposedZoning(e.target.value);
                setCustomFar(undefined);
              }}
              className="w-full px-3 py-2 text-xs rounded-lg bg-slate-800 border border-slate-700 text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              {AVAILABLE_ZONING_CODES.map((z) => (
                <option key={z.code} value={z.code}>{z.label}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="customFar" className="block text-xs font-medium text-slate-300 mb-1">
              Override FAR (Floor Area Ratio): <span className="text-emerald-400 font-bold">{proposedScenario.far}</span>
            </label>
            <input
              id="customFar"
              type="range"
              min="0.5"
              max="6.0"
              step="0.1"
              value={proposedScenario.far}
              onChange={(e) => setCustomFar(parseFloat(e.target.value))}
              className="w-full accent-emerald-500 bg-slate-800 rounded-lg cursor-pointer"
            />
            <div className="flex justify-between text-[10px] text-slate-400 mt-1">
              <span>0.5 (Low Density)</span>
              <span>3.0 (Mid-Rise)</span>
              <span>6.0 (High-Rise)</span>
            </div>
          </div>
        </div>
      </div>

      {/* AI Statutory Feasibility Report Card */}
      <div className="p-4 bg-slate-900/90 rounded-xl border border-slate-800 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-purple-400" />
            <h3 className="text-sm font-semibold text-slate-100">Gemini AI Statutory Feasibility Review</h3>
          </div>

          <button
            type="button"
            onClick={handleGenerateFeasibility}
            disabled={isGenerating}
            className="text-xs font-medium text-purple-400 hover:text-purple-300 flex items-center gap-1 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isGenerating ? 'animate-spin' : ''}`} />
            {isGenerating ? 'Evaluating...' : 'Re-Evaluate'}
          </button>
        </div>

        {feasibilityReport && (
          <div className="space-y-4">
            {/* Feasibility Score Banner */}
            <div className="flex items-center justify-between p-3 rounded-lg bg-slate-800/80 border border-slate-700">
              <div>
                <div className="text-xs text-slate-400">Statutory Feasibility Index</div>
                <div className="text-xl font-extrabold text-emerald-400 mt-0.5">
                  {feasibilityReport.overallFeasibilityScore} <span className="text-xs text-slate-400 font-normal">/ 100</span>
                </div>
              </div>

              <div className="text-right">
                <span className={`inline-block px-2.5 py-1 rounded text-xs font-bold ${
                  feasibilityReport.recommendationRating === 'HIGHLY_FEASIBLE'
                    ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                    : 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                }`}>
                  {feasibilityReport.recommendationRating.replace(/_/g, ' ')}
                </span>
                {feasibilityReport.isOfflineFallback && (
                  <div className="text-[10px] text-slate-400 mt-1">Deterministic CoCT Local Model</div>
                )}
              </div>
            </div>

            {/* Commentary */}
            <p className="text-xs text-slate-300 leading-relaxed bg-slate-950/50 p-3 rounded-lg border border-slate-800">
              {feasibilityReport.summaryCommentary}
            </p>

            {/* Statutory By-Law Hurdles List */}
            <div>
              <div className="text-xs font-semibold text-slate-300 mb-2 uppercase tracking-wider">
                Statutory By-Law & Infrastructure Hurdles
              </div>
              <div className="space-y-2">
                {feasibilityReport.statutoryHurdles.map((h, i) => (
                  <div key={i} className="p-3 bg-slate-800/60 rounded-lg border border-slate-700/80 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-200">{h.title}</span>
                      <span className={`px-2 py-0.5 text-[10px] font-bold rounded ${
                        h.severity === 'HIGH' ? 'bg-red-500/20 text-red-400' : 'bg-amber-500/20 text-amber-400'
                      }`}>
                        {h.severity} SEVERITY
                      </span>
                    </div>
                    <div className="text-[11px] text-purple-400 font-medium">{h.byLawReference}</div>
                    <div className="text-slate-300">{h.description}</div>
                    <div className="text-slate-400 italic mt-1"><span className="text-emerald-400 font-normal">Mitigation:</span> {h.mitigationStrategy}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
