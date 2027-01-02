/**
 * ============================================================
 * FILE: src/components/planning/PlanningAgentLauncher.tsx
 * PURPOSE:
 *   Unified GeoAI streaming launcher and live activity panel for Planning
 *   Studio (/app/planning). Connects directly to POST /api/agent/stream
 *   and POST /api/agent/stream/cancel, exposing all 31 registered
 *   agent-core tools via natural-language prompts and town-planning
 *   presets with zero disabled deferred tools.
 *
 * RESPONSIBILITIES:
 *   - Synchronize activeParcelCenter, activeErfLabel, and selectedGeography
 *     props into live request coordinates and parcel context on every change
 *   - Enforce EPSG:4326 [lng, lat] validation and Null Island [0, 0] rejection
 *   - Stream SSE events (run_start, step_start, step_complete,
 *     evidence_captured, done, error, session_status) with in-flight cancel
 *   - Render planner fallback notices, live execution steps, structured
 *     AgentToolCardRenderer cards, real EvidenceItem cards, and Markdown
 *     advisory answers with statutory disclaimers
 *   - Extract GeoJSON features via extractGeoJsonFeaturesFromToolData into
 *     useAgentScratchpadStore and provide a typed /app/map handoff button
 *
 * ARCHITECTURE ROLE:
 *   Embedded in the Observatory Agent Activity section of
 *   src/pages/app/PlanningPage.tsx.
 *
 * KEY ELEMENTS:
 *   - PlanningAgentLauncher (React.FC)
 *   - PlanningAgentLauncherProps
 *   - PLANNING_STUDIO_PRESETS
 *
 * DEPENDENCIES:
 *   - react (useState, useMemo, useEffect, useRef, useCallback)
 *   - react-markdown
 *   - lucide-react
 *   - @/agent-core/tools/toolNames (REGISTERED_TOOL_NAMES)
 *   - @/agent-core/types (AgentPlan, AgentStreamEvent, EvidenceItem)
 *   - @/components/agent/AgentToolCardRegistry
 *   - @/components/agent/agentGeoJsonExtractor
 *   - @/store/agentScratchpadStore (useAgentScratchpadStore)
 *   - @/lib/mapNavigationState
 *   - @/utils/apiConfig (fetchWithAuthRetry)
 *   - @/utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input: implementedTools, activities, selectedGeography, activeParcel,
 *     activeParcelCenter, activeErfLabel, onOpenOnMap, onActivityRecorded
 *   Output: SSE stream to /api/agent/stream, scratchpad GeoJSON features,
 *     typed MapNavigationState handoff, and live activity entries
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation wiring PlanningPage to POST /api/planning/agent/execute.
 *   - 2027-01-01: Unified launcher on POST /api/agent/stream & /cancel,
 *     removed DEFERRED_PLANNING_TOOLS disabled buttons, added prop sync,
 *     AgentToolCardRenderer, real EvidenceItem cards, scratchpad GeoJSON
 *     extraction, and typed map handoff.
 *
 * AI AGENT NOTES:
 *   - Uses semantic Tailwind v4 tokens exclusively.
 *   - Always preserve statutory advisory disclaimers; never imply municipal approval.
 *   - Always validate EPSG:4326 [lng, lat] and reject Null Island [0, 0].
 * ============================================================
 */

import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  Play,
  Square,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Compass,
  ShieldCheck,
  ExternalLink,
  FileCheck,
  MapPin,
  ChevronDown,
  ChevronUp,
  Sparkles,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import type { Components } from 'react-markdown';
import type { Feature } from 'geojson';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import { REGISTERED_TOOL_NAMES } from '@/agent-core/tools/toolNames';
import type { AgentPlan, AgentStreamEvent, EvidenceItem } from '@/agent-core/types';
import type { PlanningAgentActivity } from '@/types/planning';
import type { ParcelRecord } from '@/types/domain';
import { isValidLngLat, NULL_ISLAND_EPSILON_1E4 } from '@/utils/coordinateGuards';
import { useAgentScratchpadStore } from '@/store/agentScratchpadStore';
import { extractGeoJsonFeaturesFromToolData } from '@/components/agent/agentGeoJsonExtractor';
import {
  AgentToolCardRenderer,
  extractToolCardsFromContent,
  mergeToolCards,
  type AgentToolCardEntry,
} from '@/components/agent/AgentToolCardRegistry';
import {
  buildCameraHandoff,
  buildParcelFocusHandoff,
  normalizeErfLookupNumber,
  type MapNavigationState,
} from '@/lib/mapNavigationState';
import { cn } from '@/lib/utils';

const CAPE_TOWN_DEFAULT_LNG = 18.4241;
const CAPE_TOWN_DEFAULT_LAT = -33.9249;

export interface PlanningPresetPrompt {
  id: string;
  label: string;
  buildQuery: (subject: string) => string;
}

export const PLANNING_STUDIO_PRESETS: ReadonlyArray<PlanningPresetPrompt> = [
  {
    id: 'due-diligence',
    label: 'Parcel Due Diligence & Flood Risk',
    buildQuery: (subject) =>
      `Run full planning due diligence, zoning, heritage, and flood risk screening for ${subject}`,
  },
  {
    id: 'prescreen-charges',
    label: 'Development Charges & Prescreen',
    buildQuery: (subject) =>
      `Estimate CoCT development charges and run PermitWise compliance prescreen for ${subject}`,
  },
  {
    id: 'spatial-buffer',
    label: '500m Spatial Buffer & Parcels',
    buildQuery: (subject) =>
      `Compute a 500m spatial buffer and retrieve nearby land parcels around ${subject}`,
  },
  {
    id: 'rates-valuation',
    label: 'Municipal Rates & Valuation',
    buildQuery: (subject) =>
      `Estimate CoCT municipal rates, indicative valuation, and comparable parcels for ${subject}`,
  },
  {
    id: 'grid-pipeline',
    label: 'Grid Capacity & Pipeline',
    buildQuery: (subject) =>
      `Assess electrical grid capacity, 132kV substation MVA, and nearby development pipeline around ${subject}`,
  },
  {
    id: 'bylaw-search',
    label: 'By-Law & Statutory Guidance',
    buildQuery: (subject) =>
      `Search CoCT Municipal Planning By-Law provisions and development rules applicable to ${subject}`,
  },
];

interface UiStep {
  stepId: string;
  toolName: string;
  rationale: string;
  status: 'pending' | 'running' | 'completed' | 'error';
  durationMs?: number;
  error?: string;
}

type RunStatus = 'idle' | 'running' | 'completed' | 'errored' | 'canceled' | 'interrupted';

const ANSWER_MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => (
    <h4 className="text-sm font-bold text-fg-primary mt-2.5 mb-1 first:mt-0">{children}</h4>
  ),
  h2: ({ children }) => (
    <h4 className="text-xs font-bold text-fg-primary mt-2.5 mb-1 first:mt-0">{children}</h4>
  ),
  h3: ({ children }) => (
    <h5 className="text-xs font-semibold text-fg-primary mt-2 mb-1 first:mt-0">{children}</h5>
  ),
  p: ({ children }) => <p className="my-1.5 leading-relaxed">{children}</p>,
  ul: ({ children }) => <ul className="my-1.5 pl-4 list-disc space-y-1">{children}</ul>,
  ol: ({ children }) => <ol className="my-1.5 pl-4 list-decimal space-y-1">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold text-fg-primary">{children}</strong>,
  code: ({ children }) => (
    <code className="font-mono text-[11px] px-1 py-0.5 rounded bg-muted border border-border-default">
      {children}
    </code>
  ),
};

export interface PlanningAgentLauncherProps {
  implementedTools?: ReadonlyArray<string>;
  activities: PlanningAgentActivity[];
  selectedGeography: string;
  activeParcel?: ParcelRecord | null;
  activeParcelCenter?: [number, number] | null;
  activeErfLabel?: string | null;
  onOpenOnMap?: (navigationState: MapNavigationState) => void;
  onActivityRecorded?: (activity: PlanningAgentActivity) => void;
  fetchImpl?: typeof fetch;
}

function createRunId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `plan-run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function extractErfNo(
  activeParcel?: ParcelRecord | null,
  activeErfLabel?: string | null,
): string | undefined {
  if (activeParcel?.erfNumber) {
    const normalized = normalizeErfLookupNumber(activeParcel.erfNumber);
    if (normalized) return normalized;
  }
  if (activeErfLabel) {
    const withoutParen = activeErfLabel.replace(/\s*\([^)]*\)\s*$/, '').trim();
    const normalized = normalizeErfLookupNumber(withoutParen);
    if (normalized) return normalized;
  }
  return undefined;
}

export const PlanningAgentLauncher: React.FC<PlanningAgentLauncherProps> = ({
  implementedTools,
  activities,
  selectedGeography,
  activeParcel,
  activeParcelCenter,
  activeErfLabel,
  onOpenOnMap,
  onActivityRecorded,
  fetchImpl = fetchWithAuthRetry,
}) => {
  const registeredTools = useMemo(
    () =>
      implementedTools && implementedTools.length > 0
        ? Array.from(implementedTools)
        : Array.from(REGISTERED_TOOL_NAMES),
    [implementedTools],
  );

  const activeSubject = useMemo(
    () => activeErfLabel || selectedGeography || 'Cape Town',
    [activeErfLabel, selectedGeography],
  );

  const [coordLng, setCoordLng] = useState<string>(
    activeParcelCenter ? String(activeParcelCenter[0]) : String(CAPE_TOWN_DEFAULT_LNG),
  );
  const [coordLat, setCoordLat] = useState<string>(
    activeParcelCenter ? String(activeParcelCenter[1]) : String(CAPE_TOWN_DEFAULT_LAT),
  );
  const [subjectInput, setSubjectInput] = useState<string>(activeSubject);
  const [query, setQuery] = useState<string>('');
  const [showToolDirectory, setShowToolDirectory] = useState<boolean>(false);

  const [runStatus, setRunStatus] = useState<RunStatus>('idle');
  const [runError, setRunError] = useState<string | null>(null);
  const [connectionNotice, setConnectionNotice] = useState<string | null>(null);
  const [currentPlan, setCurrentPlan] = useState<AgentPlan | null>(null);
  const [steps, setSteps] = useState<UiStep[]>([]);
  const [evidenceList, setEvidenceList] = useState<EvidenceItem[]>([]);
  const [toolCards, setToolCards] = useState<AgentToolCardEntry[]>([]);
  const [finalAnswer, setFinalAnswer] = useState<string | null>(null);
  const [extractedFeatureCount, setExtractedFeatureCount] = useState<number>(0);

  const isRunning = runStatus === 'running';
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeRunIdRef = useRef<string | null>(null);
  const runGenerationRef = useRef<number>(0);
  const collectedFeaturesRef = useRef<Feature[]>([]);

  const setScratchpadFeatures = useAgentScratchpadStore((s) => s.setFeatures);
  const clearScratchpad = useAgentScratchpadStore((s) => s.clearScratchpad);

  // Synchronize coordinates whenever activeParcelCenter changes from PlanningPage
  const propLng = activeParcelCenter?.[0];
  const propLat = activeParcelCenter?.[1];
  useEffect(() => {
    if (propLng !== undefined && propLat !== undefined) {
      setCoordLng(String(propLng));
      setCoordLat(String(propLat));
      setRunError(null);
    }
  }, [propLng, propLat]);

  // Synchronize assessment subject whenever activeErfLabel or selectedGeography changes
  useEffect(() => {
    setSubjectInput(activeSubject);
  }, [activeSubject]);

  // Cleanup any in-flight stream on unmount
  useEffect(() => {
    return () => {
      runGenerationRef.current += 1;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
    };
  }, []);

  const handleStop = useCallback(() => {
    const runIdToCancel = activeRunIdRef.current;
    runGenerationRef.current += 1;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    activeRunIdRef.current = null;
    setConnectionNotice(null);
    setRunStatus('canceled');
    setFinalAnswer('Advisory analysis canceled by planner.');

    const timestamp = new Date().toISOString();
    onActivityRecorded?.({
      id: `ui-cancel-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp,
      action: 'Canceled planning agent run',
      toolInvoked: 'agent_stream',
      inputParamsSummary: query.trim().slice(0, 120),
      status: 'warning',
      message: `Canceled planning workflow for ${selectedGeography}`,
    });

    if (runIdToCancel) {
      void fetchImpl('/api/agent/stream/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId: runIdToCancel }),
      }).catch(() => {
        // Best-effort server cancel notification
      });
    }
  }, [fetchImpl, onActivityRecorded, query, selectedGeography]);

  const executeStreamQuery = useCallback(
    async (rawQuery: string) => {
      const trimmed = rawQuery.trim();
      if (!trimmed || runStatus === 'running') {
        return;
      }

      const lng = Number(coordLng);
      const lat = Number(coordLat);
      if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
        setRunError(
          'Coordinates must be valid WGS84 [longitude, latitude] and cannot be Null Island [0, 0].',
        );
        return;
      }

      const generation = runGenerationRef.current + 1;
      runGenerationRef.current = generation;

      const runId = createRunId();
      activeRunIdRef.current = runId;

      setRunStatus('running');
      setRunError(null);
      setConnectionNotice(null);
      setCurrentPlan(null);
      setSteps([]);
      setEvidenceList([]);
      setToolCards([]);
      setFinalAnswer(null);
      setExtractedFeatureCount(0);
      collectedFeaturesRef.current = [];
      clearScratchpad();

      const controller = new AbortController();
      abortControllerRef.current = controller;

      const erfNo = extractErfNo(activeParcel, activeErfLabel);
      const requestPayload: Record<string, unknown> = {
        mode: 'run',
        runId,
        query: trimmed,
        center: { lng, lat },
        suburb: selectedGeography,
        ...(erfNo ? { erfNo } : {}),
      };

      const toolsUsed = new Set<string>();
      let terminalState: RunStatus | null = null;

      try {
        const response = await fetchImpl('/api/agent/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestPayload),
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          throw new Error(`Planning analysis request failed (HTTP ${response.status}).`);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (runGenerationRef.current !== generation) return;

          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() ?? '';

          for (const block of blocks) {
            if (runGenerationRef.current !== generation) return;
            const rawLines = block.split('\n');
            let dataStr = '';
            for (const line of rawLines) {
              if (line.startsWith('data: ')) {
                dataStr = line.slice(6);
              }
            }
            if (!dataStr) continue;

            try {
              const event = JSON.parse(dataStr) as AgentStreamEvent;

              if (event.type === 'run_start') {
                setCurrentPlan(event.plan);
                setSteps(
                  event.plan.steps.map((s) => {
                    toolsUsed.add(s.toolName);
                    return {
                      stepId: s.stepId,
                      toolName: s.toolName,
                      rationale: s.rationale,
                      status: 'pending',
                    };
                  }),
                );
              } else if (event.type === 'step_start') {
                setSteps((prev) =>
                  prev.map((s) => (s.stepId === event.stepId ? { ...s, status: 'running' } : s)),
                );
              } else if (event.type === 'step_complete') {
                toolsUsed.add(event.toolName);
                setSteps((prev) =>
                  prev.map((s) =>
                    s.stepId === event.stepId
                      ? {
                          ...s,
                          status: event.ok ? 'completed' : 'error',
                          durationMs: event.durationMs,
                          error: event.error,
                        }
                      : s,
                  ),
                );

                if (event.result?.content) {
                  const extractedCards = extractToolCardsFromContent(
                    event.stepId,
                    event.toolName,
                    event.result.content,
                  );
                  if (extractedCards.length > 0) {
                    setToolCards((prev) => mergeToolCards(prev, extractedCards));
                  }

                  for (const contentItem of event.result.content) {
                    if (
                      contentItem.type === 'json' &&
                      contentItem.data &&
                      typeof contentItem.data === 'object'
                    ) {
                      const extractedFeatures = extractGeoJsonFeaturesFromToolData(
                        contentItem.data,
                        {
                          toolName: event.toolName,
                          stepId: event.stepId,
                        },
                      );
                      if (extractedFeatures.length > 0) {
                        collectedFeaturesRef.current.push(...extractedFeatures);
                      }
                    }
                  }

                  if (collectedFeaturesRef.current.length > 0) {
                    setExtractedFeatureCount(collectedFeaturesRef.current.length);
                    setScratchpadFeatures(
                      {
                        type: 'FeatureCollection',
                        features: [...collectedFeaturesRef.current],
                      },
                      trimmed,
                    );
                  }
                }
              } else if (event.type === 'evidence_captured') {
                setEvidenceList((prev) => {
                  if (prev.some((e) => e.id === event.evidence.id)) return prev;
                  return [...prev, event.evidence];
                });
              } else if (event.type === 'done') {
                terminalState = 'completed';
                setFinalAnswer(event.result.answer);

                if (Array.isArray(event.result.evidence) && event.result.evidence.length > 0) {
                  setEvidenceList((prev) => {
                    const seen = new Set(prev.map((e) => e.id));
                    const merged = [...prev];
                    for (const item of event.result.evidence) {
                      if (!seen.has(item.id)) {
                        seen.add(item.id);
                        merged.push(item);
                      }
                    }
                    return merged;
                  });
                }

                if (Array.isArray(event.result.stepResults)) {
                  const doneCards: AgentToolCardEntry[] = [];
                  for (const stepRes of event.result.stepResults) {
                    toolsUsed.add(stepRes.toolName);
                    doneCards.push(
                      ...extractToolCardsFromContent(
                        stepRes.stepId,
                        stepRes.toolName,
                        stepRes.result?.content,
                      ),
                    );
                    if (
                      collectedFeaturesRef.current.length === 0 &&
                      Array.isArray(stepRes.result?.content)
                    ) {
                      for (const contentItem of stepRes.result.content) {
                        if (
                          contentItem.type === 'json' &&
                          contentItem.data &&
                          typeof contentItem.data === 'object'
                        ) {
                          const extractedFeatures = extractGeoJsonFeaturesFromToolData(
                            contentItem.data,
                            {
                              toolName: stepRes.toolName,
                              stepId: stepRes.stepId,
                            },
                          );
                          if (extractedFeatures.length > 0) {
                            collectedFeaturesRef.current.push(...extractedFeatures);
                          }
                        }
                      }
                    }
                  }
                  if (doneCards.length > 0) {
                    setToolCards((prev) => mergeToolCards(prev, doneCards));
                  }
                  if (collectedFeaturesRef.current.length > 0) {
                    setExtractedFeatureCount(collectedFeaturesRef.current.length);
                    setScratchpadFeatures(
                      {
                        type: 'FeatureCollection',
                        features: [...collectedFeaturesRef.current],
                      },
                      trimmed,
                    );
                  }
                }

                activeRunIdRef.current = null;
                setRunStatus('completed');

                const timestamp = new Date().toISOString();
                const toolList = Array.from(toolsUsed);
                onActivityRecorded?.({
                  id: `stream-${runId}`,
                  timestamp,
                  action: 'Completed planning agent stream',
                  toolInvoked: toolList.length > 0 ? toolList.slice(0, 4).join(', ') : 'agent_stream',
                  inputParamsSummary: trimmed.slice(0, 120),
                  status: 'success',
                  message: `Completed analysis for ${subjectInput || selectedGeography}`,
                });
              } else if (event.type === 'error') {
                terminalState = 'errored';
                setRunError(event.message);
                activeRunIdRef.current = null;
                setRunStatus('errored');
              } else if (event.type === 'session_status') {
                if (event.status === 'completed') {
                  terminalState = 'completed';
                  setFinalAnswer((prev) => prev || event.message);
                } else if (event.status === 'canceled') {
                  terminalState = 'canceled';
                  setFinalAnswer(event.message);
                } else {
                  terminalState = 'errored';
                  setRunError(event.message);
                }
                activeRunIdRef.current = null;
                setRunStatus(terminalState);
              }
            } catch {
              // Ignore partial JSON frames on chunk boundaries
            }
          }
        }

        if (runGenerationRef.current !== generation) return;

        if (!terminalState) {
          terminalState = 'interrupted';
          activeRunIdRef.current = null;
          setConnectionNotice(
            'Stream connection closed before analysis completed. Run the prompt again to retry.',
          );
          setRunStatus('interrupted');
        }
      } catch (err: unknown) {
        if (runGenerationRef.current !== generation) return;

        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          terminalState = 'canceled';
          activeRunIdRef.current = null;
          setRunStatus('canceled');
        } else {
          terminalState = 'errored';
          activeRunIdRef.current = null;
          const message =
            err instanceof Error && err.message
              ? err.message
              : 'Unable to complete planning analysis.';
          setRunError(message);
          setRunStatus('errored');
        }
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        if (runGenerationRef.current === generation && !terminalState) {
          setRunStatus('idle');
        }
      }
    },
    [
      activeErfLabel,
      activeParcel,
      clearScratchpad,
      coordLat,
      coordLng,
      fetchImpl,
      onActivityRecorded,
      runStatus,
      selectedGeography,
      setScratchpadFeatures,
      subjectInput,
    ],
  );

  const handleOpenOnMap = useCallback(() => {
    if (!onOpenOnMap) return;
    const lng = Number(coordLng);
    const lat = Number(coordLat);
    const validCenter: [number, number] | null = isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)
      ? [lng, lat]
      : null;

    if (activeParcel) {
      onOpenOnMap(
        buildParcelFocusHandoff({
          parcel: activeParcel,
          isVerifiedDemoFixture: false,
          ...(validCenter ? { targetCoordinates: validCenter, targetZoom: 16 } : {}),
        }),
      );
      return;
    }

    if (validCenter) {
      onOpenOnMap(
        buildCameraHandoff({
          center: validCenter,
          zoom: 15,
        }),
      );
    }
  }, [activeParcel, coordLat, coordLng, onOpenOnMap]);

  return (
    <section
      aria-label="Planning agent activity"
      data-run-status={runStatus}
      className="p-4 rounded-xl border border-border-default bg-elevated space-y-4"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-fg-primary flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-primary-500" aria-hidden />
            <span>Planning Intelligence Launcher (Advisory Only)</span>
          </h3>
          <p className="text-[11px] text-fg-secondary mt-0.5">
            Run multi-step spatial, statutory, and valuation workflows for {activeSubject}. Outputs are advisory and never imply municipal approval.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowToolDirectory((prev) => !prev)}
            aria-expanded={showToolDirectory}
            className="min-h-[28px] text-[10px] font-mono px-2.5 py-1 rounded-md bg-muted text-fg-primary border border-border-control hover:bg-surface-200/70 inline-flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <span>{registeredTools.length} active tools</span>
            {showToolDirectory ? (
              <ChevronUp className="w-3 h-3" aria-hidden />
            ) : (
              <ChevronDown className="w-3 h-3" aria-hidden />
            )}
          </button>
        </div>
      </div>

      {/* Expandable Active Tool Directory (zero disabled buttons) */}
      {showToolDirectory && (
        <div
          aria-label="Registered planning tools"
          className="p-2.5 rounded-lg bg-canvas border border-border-default flex flex-wrap gap-1.5"
        >
          {registeredTools.map((toolName) => (
            <span
              key={toolName}
              className="px-2 py-0.5 rounded bg-muted text-fg-secondary text-[10px] font-mono border border-border-default"
            >
              {toolName}
            </span>
          ))}
        </div>
      )}

      {/* Synchronized Parcel & Coordinate Context */}
      <div className="p-3 rounded-lg bg-canvas border border-border-default space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <label className="space-y-1 text-xs block">
            <span className="text-[11px] font-medium text-fg-secondary">Active Subject</span>
            <input
              aria-label="Active Subject"
              type="text"
              value={subjectInput}
              onChange={(e) => setSubjectInput(e.target.value)}
              className="w-full min-h-[36px] px-2.5 py-1.5 rounded-md border border-border-control bg-elevated text-fg-primary text-xs"
            />
          </label>
          <label className="space-y-1 text-xs block">
            <span className="text-[11px] font-medium text-fg-secondary">Longitude</span>
            <input
              aria-label="Parcel Longitude"
              type="number"
              step="0.0001"
              value={coordLng}
              onChange={(e) => {
                setCoordLng(e.target.value);
                setRunError(null);
              }}
              className="w-full min-h-[36px] px-2.5 py-1.5 rounded-md border border-border-control bg-elevated text-fg-primary text-xs font-mono"
            />
          </label>
          <label className="space-y-1 text-xs block">
            <span className="text-[11px] font-medium text-fg-secondary">Latitude</span>
            <input
              aria-label="Parcel Latitude"
              type="number"
              step="0.0001"
              value={coordLat}
              onChange={(e) => {
                setCoordLat(e.target.value);
                setRunError(null);
              }}
              className="w-full min-h-[36px] px-2.5 py-1.5 rounded-md border border-border-control bg-elevated text-fg-primary text-xs font-mono"
            />
          </label>
        </div>

        {/* Preset Planning Prompts */}
        <div className="space-y-1.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary">
            Planning Workflow Presets
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Planning workflow presets">
            {PLANNING_STUDIO_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                disabled={isRunning}
                onClick={() => {
                  const built = preset.buildQuery(subjectInput.trim() || activeSubject);
                  setQuery(built);
                  void executeStreamQuery(built);
                }}
                className={cn(
                  'min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  'bg-elevated text-fg-primary border-border-control hover:bg-muted disabled:opacity-50',
                )}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        {/* Natural-Language Query Bar + Run / Cancel */}
        <div className="flex flex-wrap items-center gap-2">
          <input
            aria-label="Planning analysis query"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isRunning && query.trim()) {
                void executeStreamQuery(query);
              }
            }}
            disabled={isRunning}
            placeholder={`Ask about zoning, flood risk, development charges, or buffers for ${activeSubject}...`}
            className="flex-1 min-w-[220px] min-h-[36px] px-3 py-1.5 rounded-md border border-border-control bg-elevated text-fg-primary text-xs placeholder:text-fg-placeholder focus:outline-none focus:ring-2 focus:ring-focus-ring"
          />

          {isRunning ? (
            <Button
              type="button"
              size="sm"
              variant="destructive"
              onClick={handleStop}
              className="min-h-[36px] text-xs font-semibold flex items-center gap-1.5"
            >
              <Square className="w-3.5 h-3.5 fill-current" aria-hidden />
              <span>Cancel Run</span>
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                void executeStreamQuery(query);
              }}
              disabled={!query.trim()}
              className="min-h-[36px] text-xs font-semibold flex items-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5" aria-hidden />
              <span>Run Analysis</span>
            </Button>
          )}
        </div>
      </div>

      {/* Notices & Errors */}
      {runError && (
        <div
          role="alert"
          className="p-2.5 rounded-lg bg-state-error/10 border border-state-error/25 text-state-error text-xs flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden />
          <span>{runError}</span>
        </div>
      )}

      {connectionNotice && (
        <InlineAlert variant="warning" title="Connection Interrupted">
          <p>{connectionNotice}</p>
        </InlineAlert>
      )}

      {currentPlan?.plannerFallback && (
        <InlineAlert variant="warning" title="Planner Fallback Active">
          <p>
            Rule-based planning was used because automated plan synthesis could not complete (
            {currentPlan.plannerFallback.code}): {currentPlan.plannerFallback.reason}
          </p>
        </InlineAlert>
      )}

      {/* Live Execution Steps */}
      {steps.length > 0 && (
        <div
          data-testid="planning-agent-steps"
          className="rounded-lg bg-canvas border border-border-default overflow-hidden"
        >
          <div className="px-3 py-2 bg-muted/60 border-b border-border-default flex items-center justify-between text-[11px] font-semibold text-fg-primary">
            <span className="flex items-center gap-1.5">
              <Compass className="w-3.5 h-3.5 text-primary-500" aria-hidden />
              <span>Execution Steps ({steps.length})</span>
              {isRunning && <Loader2 className="w-3.5 h-3.5 animate-spin text-primary-500" aria-hidden />}
            </span>
            {extractedFeatureCount > 0 && onOpenOnMap && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={handleOpenOnMap}
                className="min-h-[28px] px-2.5 text-[11px] font-semibold flex items-center gap-1"
              >
                <MapPin className="w-3.5 h-3.5" aria-hidden />
                <span>Open Overlay on Map ({extractedFeatureCount})</span>
              </Button>
            )}
          </div>
          <div className="divide-y divide-border-default">
            {steps.map((step) => (
              <div key={step.stepId} className="px-3 py-2 flex items-start gap-2 text-xs">
                <div className="mt-0.5 shrink-0">
                  {step.status === 'completed' && (
                    <CheckCircle2 className="w-3.5 h-3.5 text-state-success" aria-hidden />
                  )}
                  {step.status === 'running' && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-primary-500" aria-hidden />
                  )}
                  {step.status === 'error' && (
                    <AlertTriangle className="w-3.5 h-3.5 text-state-warning" aria-hidden />
                  )}
                  {step.status === 'pending' && (
                    <div className="w-3.5 h-3.5 rounded-full border border-border-control" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[11px] text-fg-primary">
                      {step.toolName}
                    </span>
                    {step.durationMs !== undefined && (
                      <span className="text-[10px] font-mono text-fg-secondary">
                        {step.durationMs}ms
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-fg-secondary">{step.rationale}</p>
                  {step.error && (
                    <p className="text-[10px] text-state-error mt-1 bg-state-error/10 p-1.5 rounded">
                      {step.error}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Structured Tool Output Cards */}
      {toolCards.length > 0 && (
        <div data-testid="planning-agent-tool-cards" className="space-y-3">
          {toolCards.map((cardEntry) => (
            <AgentToolCardRenderer key={cardEntry.key} entry={cardEntry} />
          ))}
        </div>
      )}

      {/* Captured Evidence Cards */}
      {evidenceList.length > 0 && (
        <div
          data-testid="planning-agent-evidence"
          className="rounded-lg bg-canvas border border-border-default overflow-hidden"
        >
          <div className="px-3 py-2 bg-muted/60 border-b border-border-default flex items-center gap-1.5 text-[11px] font-semibold text-fg-primary">
            <ShieldCheck className="w-3.5 h-3.5 text-primary-500" aria-hidden />
            <span>Captured Evidence ({evidenceList.length})</span>
          </div>
          <div className="divide-y divide-border-default">
            {evidenceList.map((item) => (
              <div key={item.id} className="p-3 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Badge
                      variant="outline"
                      className={cn(
                        'text-[10px] px-1.5 py-0 uppercase tracking-wider font-semibold',
                        item.tier === 0 && 'border-border-control text-fg-secondary',
                        item.tier === 1 && 'border-primary-500 text-primary-600 dark:text-primary-400',
                        item.tier === 2 && 'border-state-success text-state-success',
                      )}
                    >
                      Tier {item.tier}
                    </Badge>
                    <span className="font-mono font-semibold text-[11px] text-fg-primary">
                      {item.toolName}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-fg-secondary">{item.confidence}</span>
                </div>
                <div className="space-y-0.5">
                  {item.assertions.map((assertion, idx) => (
                    <p key={idx} className="text-[11px] text-fg-secondary">
                      • {assertion}
                    </p>
                  ))}
                </div>
                <div className="flex items-center justify-between pt-1 border-t border-border-default/60 text-[10px] text-fg-secondary">
                  <span className="truncate">Source: {item.source}</span>
                  {item.sourceUrl && (
                    <a
                      href={item.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-0.5 text-primary-600 hover:underline"
                    >
                      <span>Reference</span>
                      <ExternalLink className="w-2.5 h-2.5" aria-hidden />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Synthesized Advisory Answer + Map Handoff */}
      {finalAnswer && (
        <div
          data-testid="planning-agent-output"
          className="rounded-lg bg-canvas border border-border-default overflow-hidden"
        >
          <div className="px-3 py-2 bg-muted/60 border-b border-border-default flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-fg-primary">
            <span className="flex items-center gap-1.5">
              <FileCheck className="w-3.5 h-3.5 text-state-success" aria-hidden />
              <span>Advisory Assessment</span>
            </span>
            {onOpenOnMap && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={handleOpenOnMap}
                className="min-h-[28px] px-2.5 text-[11px] font-semibold flex items-center gap-1"
              >
                <MapPin className="w-3.5 h-3.5" aria-hidden />
                <span>
                  {extractedFeatureCount > 0
                    ? `Inspect ${extractedFeatureCount} Overlay Feature${extractedFeatureCount === 1 ? '' : 's'} on Map`
                    : 'Open Parcel on Map'}
                </span>
              </Button>
            )}
          </div>
          <div className="p-3 text-xs text-fg-primary leading-relaxed font-sans">
            <ReactMarkdown components={ANSWER_MARKDOWN_COMPONENTS}>{finalAnswer}</ReactMarkdown>
            <p className="mt-2 pt-2 border-t border-border-default text-[10px] text-fg-secondary">
              Advisory planning aid only — does not constitute municipal approval or a formal City of Cape Town determination.
            </p>
          </div>
        </div>
      )}

      {/* Durable Tenant Activity Log */}
      <div className="space-y-1.5 pt-2 border-t border-border-default">
        <div className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary">
          Recent Agent Activity ({activities.length})
        </div>
        {activities.length === 0 ? (
          <p role="status" className="text-xs text-fg-secondary">
            No agent runs recorded for this workspace yet.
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
