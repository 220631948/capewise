/**
 * ============================================================
 * FILE: src/components/planning/PlanningAgentLauncher.tsx
 * PURPOSE:
 *   Bounded tool launcher and live activity panel for Planning Studio
 *   (/app/planning). Displays implemented tools from
 *   agentToolCapabilities.implemented, disables deferred tools with an
 *   explicit unavailable label, submits authenticated runs to
 *   POST /api/planning/agent/execute, renders structured output, and
 *   prepends new activity entries immediately without page reload.
 *
 * RESPONSIBILITIES:
 *   - Render selectable implemented planning tools and disabled deferred tools
 *   - Validate bounded parameters (including EPSG:4326 Null-Island [0,0] guard)
 *   - Dispatch authenticated POST /api/planning/agent/execute requests
 *   - Display advisory-only tool results and live Agent Activity audit entries
 *
 * ARCHITECTURE ROLE:
 *   Embedded in the Observatory Agent Activity section of
 *   src/pages/app/PlanningPage.tsx.
 *
 * KEY ELEMENTS:
 *   - PlanningAgentLauncher (React.FC)
 *   - PlanningAgentLauncherProps
 *
 * DEPENDENCIES:
 *   - react (useState, useMemo)
 *   - lucide-react (Play, Lock, AlertTriangle, CheckCircle2)
 *   - @/components/ui/Button
 *   - @/utils/apiConfig (fetchWithAuthRetry)
 *   - @/types/dataset-registry (datasets)
 *   - @/types/planning (PlanningAgentActivity)
 *   - @/utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input: implementedTools, deferredTools, activities, active geography/parcel context
 *   Output: POST /api/planning/agent/execute response rendered inline + prepended activity
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation wiring PlanningPage to POST /api/planning/agent/execute.
 *
 * AI AGENT NOTES:
 *   - Uses semantic Tailwind v4 tokens exclusively (zero legacy surface-* classes).
 *   - Never enables deferred tools so the UI cannot trigger NOT_IMPLEMENTED errors.
 * ============================================================
 */

import React, { useState, useMemo } from 'react';
import { Play, Lock, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import { datasets } from '@/types/dataset-registry';
import type { PlanningAgentActivity } from '@/types/planning';
import { isValidLngLat, NULL_ISLAND_EPSILON_1E4 } from '@/utils/coordinateGuards';
import { cn } from '@/lib/utils';

const DEFAULT_IMPLEMENTED_TOOLS: ReadonlyArray<string> = [
  'retrieve_dataset_metadata',
  'query_registered_layer',
  'calculate_spatial_buffer',
  'synthesize_planning_explanation',
];

const DEFAULT_DEFERRED_TOOLS: ReadonlyArray<string> = [
  'retrieve_parcel',
  'calculate_accessibility_isochrones',
  'run_development_prescreen',
  'calculate_hotspot_statistics',
  'evaluate_housing_suitability',
  'simulate_infrastructure_demand',
  'assess_climate_resilience',
  'save_planning_evidence',
];

const TOOL_LABELS: Record<string, { title: string; description: string }> = {
  retrieve_dataset_metadata: {
    title: 'Dataset Metadata',
    description: 'Inspect registered dataset version, custodian, and licence.',
  },
  query_registered_layer: {
    title: 'Query Registered Layer',
    description: 'Run a bounded feature query (max 100 rows) against a registered layer.',
  },
  calculate_spatial_buffer: {
    title: 'Spatial Buffer',
    description: 'Compute an EPSG:4326 GeoJSON buffer polygon (max 5,000m).',
  },
  synthesize_planning_explanation: {
    title: 'Advisory Explanation',
    description: 'Generate an evidence-labeled advisory planning summary.',
  },
};

export interface PlanningAgentLauncherProps {
  implementedTools?: ReadonlyArray<string>;
  deferredTools?: ReadonlyArray<string>;
  activities: PlanningAgentActivity[];
  selectedGeography: string;
  activeParcelCenter?: [number, number] | null;
  activeErfLabel?: string | null;
  onActivityRecorded?: (activity: PlanningAgentActivity) => void;
  fetchImpl?: typeof fetch;
}

interface ToolRunOutput {
  toolName: string;
  timestamp: string;
  result: unknown;
}

function formatToolName(toolName: string): string {
  return TOOL_LABELS[toolName]?.title ?? toolName.replace(/_/g, ' ');
}

export const PlanningAgentLauncher: React.FC<PlanningAgentLauncherProps> = ({
  implementedTools,
  deferredTools,
  activities,
  selectedGeography,
  activeParcelCenter,
  activeErfLabel,
  onActivityRecorded,
  fetchImpl = fetchWithAuthRetry,
}) => {
  const availableTools = useMemo(
    () => (implementedTools && implementedTools.length > 0 ? implementedTools : DEFAULT_IMPLEMENTED_TOOLS),
    [implementedTools],
  );
  const unavailableTools = useMemo(
    () => (deferredTools && deferredTools.length > 0 ? deferredTools : DEFAULT_DEFERRED_TOOLS),
    [deferredTools],
  );

  const datasetOptions = useMemo(() => Object.values(datasets), []);
  const defaultDatasetId = datasetOptions[0]?.id ?? 'capetown_urban_extent';

  const [selectedTool, setSelectedTool] = useState<string>(availableTools[0] ?? 'retrieve_dataset_metadata');
  const [datasetId, setDatasetId] = useState<string>(defaultDatasetId);
  const [queryLimit, setQueryLimit] = useState<number>(25);
  const [bufferLng, setBufferLng] = useState<string>(
    activeParcelCenter ? String(activeParcelCenter[0]) : '18.4241',
  );
  const [bufferLat, setBufferLat] = useState<string>(
    activeParcelCenter ? String(activeParcelCenter[1]) : '-33.9249',
  );
  const [bufferRadiusM, setBufferRadiusM] = useState<number>(500);
  const [explanationSubject, setExplanationSubject] = useState<string>(
    activeErfLabel || selectedGeography || 'Cape Town Development Assessment',
  );

  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [lastOutput, setLastOutput] = useState<ToolRunOutput | null>(null);

  const effectiveSelectedTool = availableTools.includes(selectedTool)
    ? selectedTool
    : (availableTools[0] ?? 'retrieve_dataset_metadata');

  const handleRunTool = async () => {
    if (!availableTools.includes(effectiveSelectedTool)) {
      setRunError('Selected tool is not available.');
      return;
    }

    let params: Record<string, unknown> = {};
    if (effectiveSelectedTool === 'retrieve_dataset_metadata') {
      params = { datasetId };
    } else if (effectiveSelectedTool === 'query_registered_layer') {
      const clampedLimit = Math.min(100, Math.max(1, Math.round(Number(queryLimit) || 25)));
      params = { datasetId, limit: clampedLimit };
    } else if (effectiveSelectedTool === 'calculate_spatial_buffer') {
      const lng = Number(bufferLng);
      const lat = Number(bufferLat);
      if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
        setRunError('Coordinates must be valid EPSG:4326 [lng, lat] and cannot be Null Island [0, 0].');
        return;
      }
      const radiusMeters = Math.min(5000, Math.max(1, Math.round(Number(bufferRadiusM) || 500)));
      params = { coordinates: [lng, lat], radiusMeters };
    } else if (effectiveSelectedTool === 'synthesize_planning_explanation') {
      const subject = explanationSubject.trim() || selectedGeography || 'Development Assessment';
      params = {
        subject,
        evidenceItems: [
          {
            source: selectedGeography,
            confidenceRating: 'Derived',
          },
        ],
      };
    }

    setIsRunning(true);
    setRunError(null);

    try {
      const response = await fetchImpl('/api/planning/agent/execute', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          toolName: effectiveSelectedTool,
          params,
        }),
      });

      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        result?: unknown;
        error?: string;
        code?: string;
      } | null;

      if (!response.ok || !payload?.success) {
        throw new Error(
          payload?.error || `Planning agent request failed (HTTP ${response.status}).`,
        );
      }

      const timestamp = new Date().toISOString();
      setLastOutput({
        toolName: effectiveSelectedTool,
        timestamp,
        result: payload.result,
      });

      const newEntry: PlanningAgentActivity = {
        id: `ui-act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp,
        action: `Executed planning tool ${effectiveSelectedTool}`,
        toolInvoked: effectiveSelectedTool,
        inputParamsSummary: JSON.stringify(params).slice(0, 100),
        status: 'success',
        message: `Completed ${effectiveSelectedTool} for ${selectedGeography}`,
      };
      onActivityRecorded?.(newEntry);
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Unable to execute planning tool.';
      setRunError(message);
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <section
      aria-label="Planning agent activity"
      className="p-4 rounded-xl border border-border-default bg-elevated space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
            Agent Activity (bounded allowlist, advisory only)
          </h3>
          <p className="text-[11px] text-fg-secondary mt-0.5">
            Run implemented Planning Studio tools for {selectedGeography}. Outputs are advisory and never imply municipal approval.
          </p>
        </div>
        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-muted text-fg-secondary border border-border-default">
          {availableTools.length} implemented · {unavailableTools.length} unavailable
        </span>
      </div>

      {/* Implemented tool selector */}
      <div className="space-y-2">
        <div className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary">
          Implemented Tools
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Implemented planning tools">
          {availableTools.map((toolName) => {
            const isSelected = effectiveSelectedTool === toolName;
            return (
              <button
                key={toolName}
                type="button"
                onClick={() => {
                  setSelectedTool(toolName);
                  setRunError(null);
                }}
                aria-pressed={isSelected}
                className={cn(
                  'min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors text-left',
                  isSelected
                    ? 'bg-primary-fill text-fg-on-primary border-primary-600'
                    : 'bg-canvas text-fg-primary border-border-control hover:bg-muted',
                )}
              >
                {formatToolName(toolName)}
              </button>
            );
          })}
        </div>
        {TOOL_LABELS[effectiveSelectedTool] && (
          <p className="text-[11px] text-fg-secondary">
            {TOOL_LABELS[effectiveSelectedTool].description}
          </p>
        )}
      </div>

      {/* Parameter inputs for selected implemented tool */}
      <div className="p-3 rounded-lg bg-canvas border border-border-default space-y-3">
        {(effectiveSelectedTool === 'retrieve_dataset_metadata' ||
          effectiveSelectedTool === 'query_registered_layer') && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="space-y-1 text-xs block">
              <span className="text-[11px] font-medium text-fg-secondary">Registered Dataset</span>
              <select
                aria-label="Registered Dataset"
                value={datasetId}
                onChange={(e) => setDatasetId(e.target.value)}
                className="w-full min-h-[36px] px-2.5 py-1.5 rounded-md border border-border-control bg-elevated text-fg-primary text-xs"
              >
                {datasetOptions.map((ds) => (
                  <option key={ds.id} value={ds.id}>
                    {ds.name} ({ds.id})
                  </option>
                ))}
              </select>
            </label>

            {effectiveSelectedTool === 'query_registered_layer' && (
              <label className="space-y-1 text-xs block">
                <span className="text-[11px] font-medium text-fg-secondary">Row Limit (1–100)</span>
                <input
                  aria-label="Row Limit"
                  type="number"
                  min={1}
                  max={100}
                  value={queryLimit}
                  onChange={(e) => setQueryLimit(Number(e.target.value))}
                  className="w-full min-h-[36px] px-2.5 py-1.5 rounded-md border border-border-control bg-elevated text-fg-primary text-xs font-mono"
                />
              </label>
            )}
          </div>
        )}

        {effectiveSelectedTool === 'calculate_spatial_buffer' && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="space-y-1 text-xs block">
              <span className="text-[11px] font-medium text-fg-secondary">Longitude (EPSG:4326)</span>
              <input
                aria-label="Buffer Longitude"
                type="number"
                step="0.0001"
                value={bufferLng}
                onChange={(e) => setBufferLng(e.target.value)}
                className="w-full min-h-[36px] px-2.5 py-1.5 rounded-md border border-border-control bg-elevated text-fg-primary text-xs font-mono"
              />
            </label>
            <label className="space-y-1 text-xs block">
              <span className="text-[11px] font-medium text-fg-secondary">Latitude (EPSG:4326)</span>
              <input
                aria-label="Buffer Latitude"
                type="number"
                step="0.0001"
                value={bufferLat}
                onChange={(e) => setBufferLat(e.target.value)}
                className="w-full min-h-[36px] px-2.5 py-1.5 rounded-md border border-border-control bg-elevated text-fg-primary text-xs font-mono"
              />
            </label>
            <label className="space-y-1 text-xs block">
              <span className="text-[11px] font-medium text-fg-secondary">Radius (m, max 5000)</span>
              <input
                aria-label="Buffer Radius Metres"
                type="number"
                min={1}
                max={5000}
                value={bufferRadiusM}
                onChange={(e) => setBufferRadiusM(Number(e.target.value))}
                className="w-full min-h-[36px] px-2.5 py-1.5 rounded-md border border-border-control bg-elevated text-fg-primary text-xs font-mono"
              />
            </label>
          </div>
        )}

        {effectiveSelectedTool === 'synthesize_planning_explanation' && (
          <label className="space-y-1 text-xs block">
            <span className="text-[11px] font-medium text-fg-secondary">Assessment Subject</span>
            <input
              aria-label="Assessment Subject"
              type="text"
              value={explanationSubject}
              onChange={(e) => setExplanationSubject(e.target.value)}
              placeholder={`e.g. ${selectedGeography} Development Assessment`}
              className="w-full min-h-[36px] px-2.5 py-1.5 rounded-md border border-border-control bg-elevated text-fg-primary text-xs"
            />
          </label>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            size="sm"
            onClick={() => {
              void handleRunTool();
            }}
            disabled={isRunning}
            className="min-h-[36px] text-xs font-semibold flex items-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5" aria-hidden />
            <span>{isRunning ? 'Running tool…' : `Run ${formatToolName(effectiveSelectedTool)}`}</span>
          </Button>
          <span className="text-[10px] text-fg-secondary font-mono">
            POST /api/planning/agent/execute
          </span>
        </div>
      </div>

      {/* Error feedback */}
      {runError && (
        <div
          role="alert"
          className="p-2.5 rounded-lg bg-state-error/10 border border-state-error/25 text-state-error text-xs flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden />
          <span>{runError}</span>
        </div>
      )}

      {/* Latest run output */}
      {lastOutput && (
        <div
          data-testid="planning-agent-output"
          className="p-3 rounded-lg bg-canvas border border-border-default space-y-1.5"
        >
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-fg-primary flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-state-success" aria-hidden />
              Result: {lastOutput.toolName}
            </span>
            <span className="font-mono text-[10px] text-fg-secondary">{lastOutput.timestamp}</span>
          </div>
          {typeof lastOutput.result === 'string' ? (
            <pre className="text-[11px] text-fg-primary whitespace-pre-wrap break-words font-sans bg-elevated p-2 rounded border border-border-default">
              {lastOutput.result}
            </pre>
          ) : (
            <pre className="text-[10px] text-fg-secondary whitespace-pre-wrap break-words font-mono max-h-48 overflow-y-auto bg-elevated p-2 rounded border border-border-default">
              {JSON.stringify(lastOutput.result, null, 2)}
            </pre>
          )}
        </div>
      )}

      {/* Deferred / unavailable tools */}
      {unavailableTools.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-border-default">
          <div className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary">
            Deferred Tools (Unavailable)
          </div>
          <div className="flex flex-wrap gap-1.5" aria-label="Deferred planning tools">
            {unavailableTools.map((toolName) => (
              <button
                key={toolName}
                type="button"
                disabled
                aria-disabled="true"
                title={`${toolName} is deferred and currently unavailable`}
                className="min-h-[28px] px-2 py-1 rounded-md text-[10px] font-mono border border-border-default bg-muted text-fg-secondary opacity-70 cursor-not-allowed inline-flex items-center gap-1"
              >
                <Lock className="w-3 h-3 shrink-0" aria-hidden />
                <span>{toolName}</span>
                <span className="uppercase font-sans font-semibold">· Unavailable</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Activity log */}
      <div className="space-y-1.5 pt-2 border-t border-border-default">
        <div className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary">
          Recent Agent Activity ({activities.length})
        </div>
        {activities.length === 0 ? (
          <p role="status" className="text-xs text-fg-secondary">
            No agent runs yet in this session.
          </p>
        ) : (
          <ul className="space-y-1.5 text-xs max-h-48 overflow-y-auto">
            {activities.slice(0, 10).map((a) => (
              <li
                key={a.id}
                className="flex flex-wrap items-center gap-2 text-[11px] text-fg-secondary"
              >
                <span className="font-mono text-fg-secondary">{a.timestamp}</span>
                <span className="font-semibold text-fg-primary">{a.toolInvoked}</span>
                <span className="px-1.5 py-0.5 rounded bg-muted font-mono">{a.status}</span>
                <span className="truncate max-w-full">{a.message}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};
