/**
 * ============================================================
 * FILE: src/components/hospitality/HospitalityScenariosPanel.tsx
 * PURPOSE:
 *   Tenant-scoped Saved Workspace Scenarios panel for /app/hospitality.
 *   Allows authenticated agency and investment teams to save named STR
 *   underwriting scenarios, reload them into the studio, compare two saved
 *   scenarios side-by-side, delete scenarios, and export sealed PDF memos.
 *
 * RESPONSIBILITIES:
 *   - Render scenario save form (name + optional notes)
 *   - List tenant-scoped scenarios returned by GET /api/hospitality/scenarios
 *   - Support reload, delete, and side-by-side comparison of any 2 scenarios
 *   - Trigger sealed PDF memo download via POST /api/hospitality/export-pdf
 *
 * ARCHITECTURE ROLE:
 *   View 3 of src/pages/app/HospitalityStudioPage.tsx.
 *
 * KEY ELEMENTS:
 *   - HospitalityScenariosPanel
 *
 * DEPENDENCIES:
 *   - react (useState, useMemo)
 *   - lucide-react
 *   - @/types/hospitality (HospitalityScenarioRecord)
 *
 * DATA FLOW:
 *   Input:  Tenant scenarios list, loading/saving states, callbacks
 *   Output: Scenario save/load/delete/export actions and side-by-side diff table
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation for /app/hospitality saved scenarios view.
 * ============================================================
 */

import React, { useMemo, useState } from 'react';
import {
  Download,
  FolderOpen,
  GitCompareArrows,
  Loader2,
  Save,
  Trash2,
} from 'lucide-react';
import type { HospitalityScenarioRecord } from '@/types/hospitality';

interface HospitalityScenariosPanelProps {
  scenarios: readonly HospitalityScenarioRecord[];
  isLoading: boolean;
  isSaving: boolean;
  isExportingPdf: boolean;
  canSave: boolean;
  onSaveScenario: (name: string, notes: string) => Promise<void>;
  onLoadScenario: (scenario: HospitalityScenarioRecord) => void;
  onDeleteScenario: (id: string) => Promise<void>;
  onExportScenarioPdf: (scenario?: HospitalityScenarioRecord) => Promise<void>;
}

export const HospitalityScenariosPanel: React.FC<HospitalityScenariosPanelProps> = ({
  scenarios,
  isLoading,
  isSaving,
  isExportingPdf,
  canSave,
  onSaveScenario,
  onLoadScenario,
  onDeleteScenario,
  onExportScenarioPdf,
}) => {
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [compareIds, setCompareIds] = useState<[string, string]>(['', '']);

  const comparedScenarios = useMemo(() => {
    const a = scenarios.find((s) => s.id === compareIds[0]) ?? null;
    const b = scenarios.find((s) => s.id === compareIds[1]) ?? null;
    return [a, b] as const;
  }, [scenarios, compareIds]);

  const handleSubmit = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || !canSave) return;
    await onSaveScenario(trimmed, notes.trim());
    setName('');
    setNotes('');
  };

  return (
    <div className="space-y-6">
      {/* Save current portfolio scenario */}
      <section
        aria-labelledby="save-scenario-heading"
        className="rounded-xl border border-border-subtle bg-elevated p-5"
      >
        <h2
          id="save-scenario-heading"
          className="text-base font-semibold text-fg-primary"
        >
          Save Current Portfolio Scenario to Tenant Workspace
        </h2>
        <p className="mt-1 text-xs text-fg-secondary">
          Persists selected erven, WGS84 centroids, guest-room counts, residency flag, and seasonal
          ADR/occupancy assumptions under strict workspace tenant isolation.
        </p>

        <form onSubmit={handleSubmit} className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label
              htmlFor="scenario-name-input"
              className="block text-xs font-medium text-fg-secondary mb-1"
            >
              Scenario Name
            </label>
            <input
              id="scenario-name-input"
              type="text"
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Atlantic Seaboard 6-Room Guest House Pitch"
              className="min-h-[44px] w-full rounded-lg border border-border-control dark:border-surface-600 bg-muted px-3 py-2 text-sm text-fg-primary focus-ring"
            />
          </div>

          <div>
            <label
              htmlFor="scenario-notes-input"
              className="block text-xs font-medium text-fg-secondary mb-1"
            >
              Underwriting Notes (optional)
            </label>
            <input
              id="scenario-notes-input"
              type="text"
              maxLength={400}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Compares SR1 B&B vs GR4 commercial consent"
              className="min-h-[44px] w-full rounded-lg border border-border-control dark:border-surface-600 bg-muted px-3 py-2 text-sm text-fg-primary focus-ring"
            />
          </div>

          <div className="flex items-end gap-2">
            <button
              type="submit"
              disabled={!canSave || isSaving || !name.trim()}
              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-50 px-4 py-2 text-sm font-semibold text-surface-50 focus-ring transition-colors"
            >
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="w-4 h-4" aria-hidden="true" />
              )}
              Save Scenario
            </button>
          </div>
        </form>
      </section>

      {/* Saved scenarios list */}
      <section
        aria-labelledby="saved-scenarios-list-heading"
        className="rounded-xl border border-border-subtle bg-elevated overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-border-subtle flex items-center justify-between gap-2">
          <h2
            id="saved-scenarios-list-heading"
            className="text-sm font-semibold text-fg-primary"
          >
            Saved Workspace Scenarios ({scenarios.length})
          </h2>
          {isLoading && (
            <span className="inline-flex items-center gap-1.5 text-xs text-fg-secondary">
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              Syncing workspace scenarios
            </span>
          )}
        </div>

        {scenarios.length === 0 ? (
          <div className="p-8 text-center text-sm text-fg-secondary">
            No saved STR scenarios in this workspace yet. Save your current shortlist above to
            reload or compare scenarios later.
          </div>
        ) : (
          <ul className="divide-y divide-surface-200 dark:divide-surface-700">
            {scenarios.map((scenario) => (
              <li
                key={scenario.id}
                className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-surface-100/60 hover:bg-muted/60 transition-colors"
              >
                <div className="space-y-1 min-w-[220px]">
                  <h3 className="text-sm font-semibold text-fg-primary">
                    {scenario.name}
                  </h3>
                  <p className="text-xs text-fg-secondary font-mono">
                    {scenario.parcels.length} erven · {scenario.assumptions.guestRooms} rooms ·{' '}
                    {scenario.assumptions.residentOperator ? 'Resident operator' : 'Commercial'} ·{' '}
                    ADR {scenario.assumptions.adrZar ? `R ${scenario.assumptions.adrZar.toLocaleString('en-ZA')}` : 'N/A'} ·{' '}
                    Updated {scenario.updatedAt.slice(0, 10)}
                  </p>
                  {scenario.notes && (
                    <p className="text-xs text-fg-secondary">
                      {scenario.notes}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onLoadScenario(scenario)}
                    className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-border-control dark:border-surface-600 bg-muted hover:bg-muted px-3 py-2 text-xs font-semibold text-fg-primary focus-ring"
                  >
                    <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
                    Load
                  </button>
                  <button
                    type="button"
                    disabled={isExportingPdf}
                    onClick={() => void onExportScenarioPdf(scenario)}
                    className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-primary-500/40 bg-primary-500/10 hover:bg-primary-500/20 px-3 py-2 text-xs font-semibold text-primary-700 dark:text-primary-300 focus-ring"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    Sealed PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDeleteScenario(scenario.id)}
                    aria-label={`Delete scenario ${scenario.name}`}
                    className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-state-error/30 bg-state-error/10 hover:bg-state-error/20 px-3 py-2 text-xs font-semibold text-state-error focus-ring"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Side-by-side scenario comparison */}
      {scenarios.length >= 2 && (
        <section
          aria-labelledby="compare-scenarios-heading"
          className="rounded-xl border border-border-subtle bg-elevated p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <GitCompareArrows className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            <h2
              id="compare-scenarios-heading"
              className="text-sm font-semibold text-fg-primary"
            >
              Side-by-Side Scenario Comparison
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="compare-scenario-a"
                className="block text-xs font-medium text-fg-secondary mb-1"
              >
                Scenario A
              </label>
              <select
                id="compare-scenario-a"
                value={compareIds[0]}
                onChange={(e) => setCompareIds([e.target.value, compareIds[1]])}
                className="min-h-[44px] w-full rounded-lg border border-border-control dark:border-surface-600 bg-muted px-3 py-2 text-sm text-fg-primary focus-ring"
              >
                <option value="">Select Scenario A</option>
                {scenarios.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="compare-scenario-b"
                className="block text-xs font-medium text-fg-secondary mb-1"
              >
                Scenario B
              </label>
              <select
                id="compare-scenario-b"
                value={compareIds[1]}
                onChange={(e) => setCompareIds([compareIds[0], e.target.value])}
                className="min-h-[44px] w-full rounded-lg border border-border-control dark:border-surface-600 bg-muted px-3 py-2 text-sm text-fg-primary focus-ring"
              >
                <option value="">Select Scenario B</option>
                {scenarios.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {comparedScenarios[0] && comparedScenarios[1] && (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <caption className="sr-only">
                  Side-by-side comparison of two saved hospitality scenarios
                </caption>
                <thead className="bg-muted text-xs uppercase text-fg-secondary">
                  <tr>
                    <th scope="col" className="px-4 py-2.5 font-semibold">Metric</th>
                    <th scope="col" className="px-4 py-2.5 font-semibold">{comparedScenarios[0].name}</th>
                    <th scope="col" className="px-4 py-2.5 font-semibold">{comparedScenarios[1].name}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-200 dark:divide-surface-700">
                  <tr>
                    <td className="px-4 py-2.5 text-fg-secondary">Candidate Erven</td>
                    <td className="px-4 py-2.5 font-mono">{comparedScenarios[0].parcels.length}</td>
                    <td className="px-4 py-2.5 font-mono">{comparedScenarios[1].parcels.length}</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 text-fg-secondary">Guest Rooms</td>
                    <td className="px-4 py-2.5 font-mono">{comparedScenarios[0].assumptions.guestRooms}</td>
                    <td className="px-4 py-2.5 font-mono">{comparedScenarios[1].assumptions.guestRooms}</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 text-fg-secondary">Operator Residency</td>
                    <td className="px-4 py-2.5">{comparedScenarios[0].assumptions.residentOperator ? 'Owner-Occupied' : 'Commercial'}</td>
                    <td className="px-4 py-2.5">{comparedScenarios[1].assumptions.residentOperator ? 'Owner-Occupied' : 'Commercial'}</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 text-fg-secondary">Nightly ADR (ZAR)</td>
                    <td className="px-4 py-2.5 font-mono">{comparedScenarios[0].assumptions.adrZar ? `R ${comparedScenarios[0].assumptions.adrZar.toLocaleString('en-ZA')}` : 'N/A'}</td>
                    <td className="px-4 py-2.5 font-mono">{comparedScenarios[1].assumptions.adrZar ? `R ${comparedScenarios[1].assumptions.adrZar.toLocaleString('en-ZA')}` : 'N/A'}</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 text-fg-secondary">Parking Zone</td>
                    <td className="px-4 py-2.5 font-mono">{comparedScenarios[0].assumptions.parkingZone}</td>
                    <td className="px-4 py-2.5 font-mono">{comparedScenarios[1].assumptions.parkingZone}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
