/**
 * ============================================================
 * FILE: src/components/map/assembly/ScenarioComparisonPanel.tsx
 * PURPOSE:
 *   Save-scenario controls and side-by-side scenario comparison view for
 *   SiteAssemblyStudio. Allows authenticated users to persist named scenarios
 *   to tenant-scoped Firestore and compare 2 or 3 saved scenarios across
 *   bulk, cost, profit, residual land value, and statutory advisory counts.
 *
 * RESPONSIBILITIES:
 *   - Render Save Current Scenario form with name input
 *   - List saved tenant-scoped scenarios with selection checkboxes (max 3),
 *     load-into-editor action, and delete action
 *   - Render accessible side-by-side comparison table for 2-3 selected scenarios
 *
 * ARCHITECTURE ROLE:
 *   Subcomponent mounted in the Compare tab of SiteAssemblyStudio.
 *
 * KEY ELEMENTS:
 *   - ScenarioComparisonPanel
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react
 *   - @/components/ui/IconButton
 *   - @/types/siteAssembly
 *
 * DATA FLOW:
 *   Input:  savedScenarios, isAuthenticated, isLoading, isSaving, onSaveCurrent,
 *           onDeleteScenario, onLoadScenario
 *   Output: Save/delete/load callbacks and side-by-side comparison table
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for Site Assembly Studio multi-scenario comparison.
 * ============================================================
 */

import React, { useState, useMemo, useEffect } from 'react';
import { BookmarkPlus, CheckSquare, Square, Trash2, Upload, RefreshCw } from 'lucide-react';
import { IconButton } from '@/components/ui/IconButton';
import type { SiteAssemblyProject } from '@/types/siteAssembly';

export interface ScenarioComparisonPanelProps {
  savedScenarios: SiteAssemblyProject[];
  isAuthenticated: boolean;
  isLoading: boolean;
  isSaving: boolean;
  defaultTitle: string;
  onSaveCurrent: (title: string) => Promise<void>;
  onDeleteScenario: (id: string) => Promise<void>;
  onLoadScenario: (scenario: SiteAssemblyProject) => void;
}

function formatMillions(valueZar: number | undefined): string {
  if (typeof valueZar !== 'number' || !Number.isFinite(valueZar)) return '—';
  const sign = valueZar < 0 ? '-' : '';
  return `${sign}R${(Math.abs(valueZar) / 1_000_000).toFixed(2)}M`;
}

export const ScenarioComparisonPanel: React.FC<ScenarioComparisonPanelProps> = ({
  savedScenarios,
  isAuthenticated,
  isLoading,
  isSaving,
  defaultTitle,
  onSaveCurrent,
  onDeleteScenario,
  onLoadScenario,
}) => {
  const [scenarioTitle, setScenarioTitle] = useState<string>(defaultTitle);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  useEffect(() => {
    setScenarioTitle(defaultTitle);
  }, [defaultTitle]);

  // Keep selectedIds synced with available savedScenarios; auto-select first 2 when available.
  useEffect(() => {
    setSelectedIds((prev) => {
      const validSet = new Set(savedScenarios.map((s) => s.id));
      const kept = prev.filter((id) => validSet.has(id));
      if (kept.length >= 2) return kept.slice(0, 3);
      if (savedScenarios.length >= 2 && kept.length === 0) {
        return savedScenarios.slice(0, Math.min(3, savedScenarios.length)).map((s) => s.id);
      }
      return kept;
    });
  }, [savedScenarios]);

  const comparedScenarios = useMemo(
    () =>
      selectedIds
        .map((id) => savedScenarios.find((s) => s.id === id))
        .filter((s): s is SiteAssemblyProject => Boolean(s)),
    [selectedIds, savedScenarios],
  );

  const toggleSelection = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((item) => item !== id);
      }
      if (prev.length >= 3) {
        return [...prev.slice(1), id];
      }
      return [...prev, id];
    });
  };

  const handleSave = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    const trimmed = scenarioTitle.trim() || defaultTitle;
    await onSaveCurrent(trimmed);
  };

  return (
    <div className="space-y-4">
      {/* Save Current Scenario Card */}
      <form
        onSubmit={handleSave}
        className="p-3.5 bg-surface-100/70 rounded-xl border border-surface-200 space-y-2.5"
      >
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold text-surface-900">Save Current Scenario</h4>
          {!isAuthenticated && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-state-warning/15 text-state-warning font-semibold">
              Sign in required
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="assembly-scenario-name" className="sr-only">
            Scenario name
          </label>
          <input
            id="assembly-scenario-name"
            type="text"
            value={scenarioTitle}
            onChange={(e) => setScenarioTitle(e.target.value)}
            placeholder="e.g. MU2 Mixed-Use Scheme"
            disabled={!isAuthenticated || isSaving}
            className="flex-1 text-xs py-1.5 px-2.5 rounded-lg bg-surface-50 border border-border-control text-surface-900 placeholder:text-fg-placeholder focus-ring disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!isAuthenticated || isSaving}
            className="inline-flex items-center gap-1.5 py-1.5 px-3 min-h-[30px] rounded-lg text-xs font-semibold bg-primary-600 hover:bg-primary-500 text-surface-50 transition-colors disabled:opacity-50 shrink-0"
          >
            {isSaving ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <BookmarkPlus className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{isSaving ? 'Saving...' : 'Save'}</span>
          </button>
        </div>
      </form>

      {/* Saved Scenarios List */}
      <section aria-label="Saved scenarios list" className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-surface-500">
            Saved Scenarios ({savedScenarios.length})
          </h4>
          <span className="text-[10px] text-surface-500">Select 2–3 to compare</span>
        </div>

        {isLoading ? (
          <div className="p-4 text-center text-xs text-surface-500 bg-surface-100/50 rounded-xl border border-surface-200">
            Loading saved scenarios...
          </div>
        ) : savedScenarios.length === 0 ? (
          <div className="p-4 text-center text-xs text-surface-500 bg-surface-100/50 rounded-xl border border-surface-200">
            {isAuthenticated
              ? 'Save two or more scenarios (e.g. GR4 vs MU2) to compare bulk, costs, and returns side by side.'
              : 'Sign in to save and compare site assembly scenarios across sessions.'}
          </div>
        ) : (
          <div className="space-y-1.5">
            {savedScenarios.map((scenario) => {
              const isSelected = selectedIds.includes(scenario.id);
              const advisoryCount = scenario.contiguityEvaluation?.advisories?.length ?? 0;
              return (
                <div
                  key={scenario.id}
                  className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 transition-colors ${
                    isSelected
                      ? 'bg-primary-50/70 dark:bg-primary-950/30 border-primary-300 dark:border-primary-700'
                      : 'bg-surface-100/60 border-surface-200'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleSelection(scenario.id)}
                    aria-pressed={isSelected}
                    className="flex items-center gap-2 min-w-0 text-left flex-1 min-h-[28px]"
                  >
                    {isSelected ? (
                      <CheckSquare className="w-4 h-4 text-primary-500 shrink-0" aria-hidden="true" />
                    ) : (
                      <Square className="w-4 h-4 text-surface-400 shrink-0" aria-hidden="true" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-surface-900 truncate">
                        {scenario.title}
                      </div>
                      <div className="text-[10px] text-surface-500 truncate">
                        {scenario.proposedScenario.zoningCode} •{' '}
                        {scenario.proposedScenario.permissibleGlaSqm.toLocaleString()} m² GLA •{' '}
                        {advisoryCount} advisor{advisoryCount === 1 ? 'y' : 'ies'}
                      </div>
                    </div>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <IconButton
                      type="button"
                      size="sm"
                      variant="ghost"
                      icon={Upload}
                      label={`Load scenario ${scenario.title}`}
                      title="Load scenario inputs"
                      onClick={() => onLoadScenario(scenario)}
                      className="text-surface-500 hover:text-primary-600 hover:bg-surface-200"
                    />
                    <IconButton
                      type="button"
                      size="sm"
                      variant="ghost"
                      icon={Trash2}
                      label={`Delete scenario ${scenario.title}`}
                      title="Delete scenario"
                      onClick={() => void onDeleteScenario(scenario.id)}
                      className="text-surface-400 hover:text-state-error hover:bg-surface-200"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Side-by-Side Comparison Table */}
      {comparedScenarios.length >= 2 && (
        <section
          aria-label="Side-by-side scenario comparison"
          className="rounded-xl border border-surface-200 bg-surface-50 overflow-hidden"
        >
          <div className="px-3 py-2 bg-surface-100 border-b border-surface-200">
            <h4 className="text-xs font-bold text-surface-900">
              Side-by-Side Comparison ({comparedScenarios.length} Scenarios)
            </h4>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[11px]">
              <caption className="sr-only">
                Side-by-side comparison of saved site assembly scenarios across bulk, cost, profit, and statutory advisories
              </caption>
              <thead>
                <tr className="border-b border-surface-200 bg-surface-100/60">
                  <th scope="col" className="py-2 px-2.5 font-semibold text-surface-600">
                    Metric
                  </th>
                  {comparedScenarios.map((sc) => (
                    <th
                      key={sc.id}
                      scope="col"
                      className="py-2 px-2.5 font-bold text-surface-900 whitespace-nowrap"
                    >
                      {sc.title}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-200">
                <tr>
                  <th scope="row" className="py-1.5 px-2.5 font-medium text-surface-600">
                    Target Zoning
                  </th>
                  {comparedScenarios.map((sc) => (
                    <td key={sc.id} className="py-1.5 px-2.5 font-semibold text-surface-900">
                      {sc.proposedScenario.zoningCode} (FAR {sc.proposedScenario.far.toFixed(1)})
                    </td>
                  ))}
                </tr>
                <tr>
                  <th scope="row" className="py-1.5 px-2.5 font-medium text-surface-600">
                    Permissible GLA
                  </th>
                  {comparedScenarios.map((sc) => (
                    <td key={sc.id} className="py-1.5 px-2.5 text-surface-900">
                      {sc.proposedScenario.permissibleGlaSqm.toLocaleString()} m²
                    </td>
                  ))}
                </tr>
                <tr>
                  <th scope="row" className="py-1.5 px-2.5 font-medium text-surface-600">
                    Gross Dev Value
                  </th>
                  {comparedScenarios.map((sc) => (
                    <td key={sc.id} className="py-1.5 px-2.5 text-surface-900">
                      {formatMillions(
                        sc.proformaSummary?.grossDevelopmentValueZar ??
                          sc.proposedScenario.estimatedGdvZar,
                      )}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th scope="row" className="py-1.5 px-2.5 font-medium text-surface-600">
                    Total Dev Cost
                  </th>
                  {comparedScenarios.map((sc) => (
                    <td key={sc.id} className="py-1.5 px-2.5 text-surface-900">
                      {formatMillions(sc.proformaSummary?.totalDevelopmentCostZar)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th scope="row" className="py-1.5 px-2.5 font-medium text-surface-600">
                    Net Profit
                  </th>
                  {comparedScenarios.map((sc) => {
                    const np = sc.proformaSummary?.netProfitZar;
                    return (
                      <td
                        key={sc.id}
                        className={`py-1.5 px-2.5 font-bold ${
                          typeof np === 'number' && np < 0
                            ? 'text-state-error'
                            : 'text-state-success'
                        }`}
                      >
                        {formatMillions(np)}
                      </td>
                    );
                  })}
                </tr>
                <tr>
                  <th scope="row" className="py-1.5 px-2.5 font-medium text-surface-600">
                    Profit on Cost
                  </th>
                  {comparedScenarios.map((sc) => (
                    <td key={sc.id} className="py-1.5 px-2.5 text-surface-900">
                      {sc.proformaSummary
                        ? `${sc.proformaSummary.profitOnCostPercent.toFixed(1)}%`
                        : '—'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th scope="row" className="py-1.5 px-2.5 font-medium text-surface-600">
                    Residual Land Value
                  </th>
                  {comparedScenarios.map((sc) => (
                    <td key={sc.id} className="py-1.5 px-2.5 font-semibold text-primary-600 dark:text-primary-400">
                      {formatMillions(sc.proformaSummary?.residualLandValueZar)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th scope="row" className="py-1.5 px-2.5 font-medium text-surface-600">
                    Statutory Advisories
                  </th>
                  {comparedScenarios.map((sc) => {
                    const count = sc.contiguityEvaluation?.advisories?.length ?? 0;
                    const contiguous =
                      sc.contiguityEvaluation?.isContiguous ?? sc.asIsScenario.isContiguous;
                    return (
                      <td key={sc.id} className="py-1.5 px-2.5 text-surface-700">
                        {count} ({contiguous ? 'Contiguous' : 'Split'})
                      </td>
                    );
                  })}
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
