/**
 * ============================================================
 * FILE: src/components/agent/UnifiedIntelligenceRail.tsx
 * PURPOSE:
 *   Unified Intelligence Rail sidebar/drawer for the CapeWise GIS platform
 *   (Decision D16 / Slice 10). Connects directly to the streaming agent runtime
 *   via Server-Sent Events (POST /api/agent/stream) to provide real-time step
 *   visualization, live evidence inspection, and bi-directional map highlight
 *   synchronization with the MapLibre canvas.
 *
 * RESPONSIBILITIES:
 *   - Provide natural-language spatial prompt input with one-click presets.
 *   - Stream plan execution steps, tool status indicators, and elapsed latencies.
 *   - Surface live Tier 0/1/2 evidence cards with provenance, ODbL attribution,
 *     and confidence ratings.
 *   - Synchronize spatial tool results into the ephemeral agentScratchpadStore.
 *   - Support bi-directional map feature highlighting on hover/selection.
 *   - Enable "Save to Workspace" persistence for agent-generated feature sets.
 *
 * ARCHITECTURE ROLE:
 *   Docked intelligence drawer on MapPage.tsx coordinated by useOverlayRegistry.
 *   Consumes the /api/agent/stream endpoint and drives agentScratchpadStore.
 *
 * KEY ELEMENTS:
 *   - UnifiedIntelligenceRail (React.FC)
 *   - EvidenceCard (subcomponent for evidence inspection)
 *   - StepProgressBar (subcomponent for live step status)
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/components/ui (Button, Card, Badge)
 *   - @/lib/utils (cn)
 *   - @/store/agentScratchpadStore (useAgentScratchpadStore)
 *   - @/store/overlayRegistryStore (useOverlayRegistry)
 *   - @/agent-core/types (AgentPlan, AgentStreamEvent, EvidenceItem)
 *
 * DATA FLOW:
 *   Input: Natural language user queries, viewport center hints.
 *   Output: SSE stream consumption, real-time UI state updates, GeoJSON
 *     features dispatched to agentScratchpadStore.
 *
 * CHANGE NOTES:
 *   - 2026-09-07: Initial implementation per Decision D16 and approved
 *     architectural plan for streaming intelligence.
 *   - 2026-09-10 (Boost P0): Added initialQuery prop and capewise:gis-agent:query event listener
 *     to enable 1-click parcel due diligence prompt injection from RightDetailDrawer.
 *   - 2026-12-06 (Beyond Limits Cycle 2): Updated preset queries with Town Planner /
 *     Developer due diligence and Heritage HPOZ + Section 34 workflows.
 *   - 2026-12-24: Scoped useAgentScratchpadStore subscriptions to atomic
 *     selectors so unrelated querySummary updates do not re-render the rail.
 *   - 2026-12-25: Added explicit run lifecycle state machine (idle, running,
 *     completed, errored, canceled, interrupted), explicit mode ('run' | 'resume')
 *     submission with fresh runId minting, session_status handling, dedicated
 *     Resume Stream recovery with viewport fallback, and server-side cancel
 *     propagation via POST /api/agent/stream/cancel.
 *
 * AI AGENT NOTES:
 *   - Always use surface-* tokens (surface-50, surface-200, surface-800, etc.)
 *     for automatic dark-mode compliance.
 *   - Never mock evidence; display honest attribution and cloud warnings.
 * ============================================================
 */

import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  Bot,
  Play,
  Square,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Sparkles,
  ShieldCheck,
  ExternalLink,
  Trash2,
  Eye,
  EyeOff,
  ChevronDown,
  ChevronUp,
  X,
  Compass,
  FileCheck,
  BookmarkPlus,
  RotateCcw,
  Download,
  FileText,
  Layers,
  MapPin,
  Pentagon,
  SlidersHorizontal,
  Plus,
  History,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { Badge } from '@/components/ui/Badge';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { cn } from '@/lib/utils';
import { useAgentScratchpadStore } from '@/store/agentScratchpadStore';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import {
  sanitizeActiveLayers,
  validateAoiGeometry,
  validateVisibleBounds,
} from '@/agent-core/validation';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type {
  AgentPlan,
  AgentStreamEvent,
  ConversationTurn,
  EvidenceItem,
  StepOverrides,
  ToolResult,
  VisibleBounds,
} from '@/agent-core/types';
import {
  normalizeParcelCenter,
  type GisAgentQueryDetail,
  type PendingGisAgentQueryPayload,
  type SelectedParcelContext,
} from './agentContextTypes';
import {
  buildAgentGeoJsonBundle,
  buildAgentMarkdownBrief,
  exportSealedAgentDossierPdf,
  scrubExportPii,
  triggerBrowserDownload,
} from './agentExportUtils';

interface UnifiedIntelligenceRailProps {
  isOpen: boolean;
  onClose: () => void;
  viewportCenter?: [number, number]; // [lng, lat]
  visibleBounds?: number[][] | VisibleBounds;
  activeLayers?: string[];
  selectedParcel?: SelectedParcelContext | null;
  aoiGeometry?: Polygon | MultiPolygon | null;
  onSaveToWorkspace?: (features: FeatureCollection, title: string) => void;
  initialQuery?: string;
  initialQueryPayload?: PendingGisAgentQueryPayload | null;
}

interface UiStep {
  stepId: string;
  toolName: string;
  rationale: string;
  status: 'pending' | 'running' | 'completed' | 'error';
  durationMs?: number;
  error?: string;
  evidenceCount?: number;
  input?: Record<string, unknown>;
  result?: ToolResult;
}

interface CompletedTurn {
  id: string;
  query: string;
  plan: AgentPlan | null;
  steps: UiStep[];
  evidence: EvidenceItem[];
  answer: string;
  completedAt: string;
}

function extractEditableScalars(
  input?: Record<string, unknown>
): Array<{ key: string; value: string | number | boolean; type: 'number' | 'string' | 'boolean' }> {
  if (!input || typeof input !== 'object') return [];
  const fields: Array<{
    key: string;
    value: string | number | boolean;
    type: 'number' | 'string' | 'boolean';
  }> = [];
  for (const [key, val] of Object.entries(input)) {
    if (typeof val === 'number' && Number.isFinite(val)) {
      fields.push({ key, value: val, type: 'number' });
    } else if (typeof val === 'string') {
      fields.push({ key, value: val, type: 'string' });
    } else if (typeof val === 'boolean') {
      fields.push({ key, value: val, type: 'boolean' });
    }
  }
  return fields;
}

type RunStatus =
  | 'idle'
  | 'running'
  | 'completed'
  | 'errored'
  | 'canceled'
  | 'interrupted';

class HttpResponseError extends Error {
  readonly status: number;

  constructor(status: number, statusText: string) {
    super(`HTTP error ${status}: ${statusText}`);
    this.name = 'HttpResponseError';
    this.status = status;
  }
}

function viewportCentersMatch(
  a?: [number, number],
  b?: [number, number]
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;
}

const PRESET_QUERIES = [
  'Full planning due diligence & flood risk near current center',
  'Heritage HPOZ & Section 34 check at current center',
  '500m buffer around Cape Town Station with land parcels',
  'Comparable parcels and zoning near 18.4241, -33.9249',
];

export const UnifiedIntelligenceRail: React.FC<UnifiedIntelligenceRailProps> = ({
  isOpen,
  onClose,
  viewportCenter,
  visibleBounds,
  activeLayers,
  selectedParcel,
  aoiGeometry,
  onSaveToWorkspace,
  initialQuery,
  initialQueryPayload,
}) => {
  const [query, setQuery] = useState(initialQueryPayload?.query || initialQuery || '');
  const [runStatus, setRunStatus] = useState<RunStatus>('idle');
  const [currentPlan, setCurrentPlan] = useState<AgentPlan | null>(null);
  const [steps, setSteps] = useState<UiStep[]>([]);
  const [evidenceList, setEvidenceList] = useState<EvidenceItem[]>([]);
  const [finalAnswer, setFinalAnswer] = useState<string | null>(null);
  const [connectionNotice, setConnectionNotice] = useState<string | null>(null);
  const [turnHistory, setTurnHistory] = useState<CompletedTurn[]>([]);
  const [parcelOverride, setParcelOverride] = useState<SelectedParcelContext | null>(null);
  const [expandedStepIds, setExpandedStepIds] = useState<Record<string, boolean>>({});
  const [stepDrafts, setStepDrafts] = useState<
    Record<string, Record<string, string | number | boolean>>
  >({});
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const isRunning = runStatus === 'running';

  const validatedVisibleBounds = useMemo(
    () => validateVisibleBounds(visibleBounds),
    [visibleBounds]
  );
  const sanitizedActiveLayers = useMemo(
    () => sanitizeActiveLayers(activeLayers),
    [activeLayers]
  );
  const aoiValidation = useMemo(
    () => (aoiGeometry ? validateAoiGeometry(aoiGeometry) : null),
    [aoiGeometry]
  );
  const validatedAoiGeometry = aoiValidation && aoiValidation.ok ? aoiValidation.geometry : undefined;
  const activeParcelContext = parcelOverride ?? selectedParcel ?? null;
  const effectiveCenter = activeParcelContext?.center ?? viewportCenter;

  // Replay/resume bookkeeping.
  //
  // The server's ring buffer (/api/agent/stream) is keyed by the runId we supply
  // in the request body, which the server echoes back as its buffer key.
  // Kept in refs, not state: they change on every streamed event and must not
  // re-render the panel.
  const resumeRunIdRef = useRef<string | null>(null);
  const lastEventIdRef = useRef(-1);
  const resumeQueryRef = useRef<string | null>(null);
  const resumeViewportCenterRef = useRef<[number, number] | undefined>(undefined);
  const collectedFeaturesRef = useRef<Feature[]>([]);
  const runGenerationRef = useRef(0);
  const lastExecutedQueryRef = useRef<string>('');
  const lastAutoRunRequestKeyRef = useRef<number | null>(null);
  const lastEventTriggerRef = useRef<{ sig: string; at: number } | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    history: false,
    steps: true,
    evidence: true,
    answer: true,
  });

  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (initialQuery && !initialQueryPayload) {
      setQuery(initialQuery);
    }
  }, [initialQuery, initialQueryPayload]);

  useEffect(() => {
    if (!isExportMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target as Node)) {
        setIsExportMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isExportMenuOpen]);
  const scratchpadFeatures = useAgentScratchpadStore((s) => s.features);
  const activeEvidenceId = useAgentScratchpadStore((s) => s.activeEvidenceId);
  const isScratchpadVisible = useAgentScratchpadStore((s) => s.isVisible);
  const setScratchpadFeatures = useAgentScratchpadStore((s) => s.setFeatures);
  const clearScratchpad = useAgentScratchpadStore((s) => s.clearScratchpad);
  const setActiveEvidenceId = useAgentScratchpadStore((s) => s.setActiveEvidenceId);
  const toggleScratchpadVisibility = useAgentScratchpadStore((s) => s.toggleVisibility);

  const activeMajorOverlay = useOverlayRegistry((s) => s.activeMajorOverlay);
  const setActiveMajorOverlay = useOverlayRegistry((s) => s.setActiveMajorOverlay);

  // Close when the registry dismisses this overlay. The registry's Escape handler
  // sets activeMajorOverlay to 'none' on a single press; without this subscription
  // that write is invisible here and the panel stays open with no ESC-close path.
  // The claim is guarded by a ref set in the effect below, so a first render that
  // still holds the pre-effect 'none' cannot close the panel.
  const hasClaimedRef = useRef(false);

  useEffect(() => {
    if (isOpen) {
      setActiveMajorOverlay('gis-agent');
      hasClaimedRef.current = true;
    } else {
      if (useOverlayRegistry.getState().activeMajorOverlay === 'gis-agent') {
        setActiveMajorOverlay('none');
      }
      hasClaimedRef.current = false;
    }
    return () => {
      if (useOverlayRegistry.getState().activeMajorOverlay === 'gis-agent') {
        setActiveMajorOverlay('none');
      }
      hasClaimedRef.current = false;
    };
  }, [isOpen, setActiveMajorOverlay]);

  useEffect(() => {
    if (isOpen && hasClaimedRef.current && activeMajorOverlay !== 'gis-agent') {
      onClose();
    }
  }, [isOpen, activeMajorOverlay, onClose]);

  useEffect(() => {
    return () => {
      runGenerationRef.current += 1;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
    };
  }, []);

  const clearResumeState = useCallback(() => {
    resumeRunIdRef.current = null;
    lastEventIdRef.current = -1;
    resumeQueryRef.current = null;
    resumeViewportCenterRef.current = undefined;
  }, []);

  const toggleSection = (key: string) => {
    setExpandedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleStop = useCallback(() => {
    const runIdToCancel = resumeRunIdRef.current;
    runGenerationRef.current += 1;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    clearResumeState();
    setConnectionNotice(null);
    setFinalAnswer('Agent run canceled by user.');
    setRunStatus('canceled');

    if (runIdToCancel) {
      void fetch('/api/agent/stream/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId: runIdToCancel }),
      }).catch(() => {
        // Ignore network failure during best-effort server cancel notification
      });
    }
  }, [clearResumeState]);

  const executeQuery = useCallback(
    async (
      queryText: string,
      options?: {
        resume?: boolean;
        parcelOverride?: SelectedParcelContext | null;
        stepOverrides?: StepOverrides;
      }
    ) => {
      const trimmed = queryText.trim();
      if (!trimmed || runStatus === 'running') return;

      const resolvedParcel =
        options?.parcelOverride !== undefined ? options.parcelOverride : activeParcelContext;
      const resolvedCenter = resolvedParcel?.center ?? viewportCenter;

      const canResume =
        Boolean(options?.resume) &&
        !options?.stepOverrides &&
        runStatus === 'interrupted' &&
        resumeRunIdRef.current !== null &&
        resumeQueryRef.current === trimmed &&
        viewportCentersMatch(resumeViewportCenterRef.current, resolvedCenter);

      const generation = runGenerationRef.current + 1;
      runGenerationRef.current = generation;

      setRunStatus('running');
      setConnectionNotice(null);
      setExportNotice(null);

      let nextConversationHistory: ConversationTurn[] = turnHistory.map((t) => ({
        query: t.query,
        answer: t.answer,
        intent: t.plan?.intent,
        timestamp: t.completedAt,
      }));

      if (!canResume) {
        if (
          runStatus === 'completed' &&
          finalAnswer &&
          lastExecutedQueryRef.current &&
          !options?.stepOverrides
        ) {
          const archivedTurn: CompletedTurn = {
            id: crypto.randomUUID(),
            query: lastExecutedQueryRef.current,
            plan: currentPlan,
            steps,
            evidence: evidenceList,
            answer: finalAnswer,
            completedAt: new Date().toISOString(),
          };
          setTurnHistory((prev) => [...prev.slice(-9), archivedTurn]);
          nextConversationHistory = [
            ...nextConversationHistory.slice(-9),
            {
              query: archivedTurn.query,
              answer: archivedTurn.answer,
              intent: archivedTurn.plan?.intent,
              timestamp: archivedTurn.completedAt,
            },
          ];
        }

        lastExecutedQueryRef.current = trimmed;
        setCurrentPlan(null);
        setSteps([]);
        setEvidenceList([]);
        setFinalAnswer(null);
        setExpandedStepIds({});
        setStepDrafts({});
        clearScratchpad();
        collectedFeaturesRef.current = [];
        resumeRunIdRef.current = crypto.randomUUID();
        lastEventIdRef.current = -1;
        resumeQueryRef.current = trimmed;
        resumeViewportCenterRef.current = resolvedCenter
          ? [resolvedCenter[0], resolvedCenter[1]]
          : undefined;
      }

      const controller = new AbortController();
      abortControllerRef.current = controller;
      let terminalState: RunStatus | null = null;

      try {
        const mode: 'run' | 'resume' = canResume ? 'resume' : 'run';
        const requestPayload: Record<string, unknown> = {
          mode,
          query: trimmed,
          center: resolvedCenter
            ? { lng: resolvedCenter[0], lat: resolvedCenter[1] }
            : undefined,
          // Fresh runs always mint a new runId with no lastEventId. Only an
          // explicit Resume after a mid-stream network interruption sends
          // mode: 'resume', the interrupted runId, and lastEventId (in the body,
          // not Last-Event-ID, because CORS allowedHeaders omits that header).
          runId: resumeRunIdRef.current ?? undefined,
        };
        if (resolvedParcel?.erfNo) {
          requestPayload.erfNo = resolvedParcel.erfNo;
        }
        if (resolvedParcel?.suburb) {
          requestPayload.suburb = resolvedParcel.suburb;
        }
        if (validatedVisibleBounds) {
          requestPayload.visibleBounds = validatedVisibleBounds;
        }
        if (sanitizedActiveLayers && sanitizedActiveLayers.length > 0) {
          requestPayload.activeLayers = sanitizedActiveLayers;
        }
        if (validatedAoiGeometry) {
          requestPayload.aoiGeometry = validatedAoiGeometry;
        }
        if (nextConversationHistory.length > 0) {
          requestPayload.conversationHistory = nextConversationHistory;
        }
        if (options?.stepOverrides && Object.keys(options.stepOverrides).length > 0) {
          requestPayload.stepOverrides = options.stepOverrides;
        }
        if (canResume && lastEventIdRef.current >= 0) {
          requestPayload.lastEventId = lastEventIdRef.current;
        }

        const response = await fetch('/api/agent/stream', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(requestPayload),
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          throw new HttpResponseError(response.status, response.statusText);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (runGenerationRef.current !== generation) return;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n\n');
          buffer = lines.pop() ?? '';

          for (const messageBlock of lines) {
            if (runGenerationRef.current !== generation) return;
            const rawLines = messageBlock.split('\n');
            let dataStr = '';

            for (const line of rawLines) {
              if (line.startsWith('id: ')) {
                const parsed = Number(line.slice(4));
                if (Number.isFinite(parsed)) lastEventIdRef.current = parsed;
              } else if (line.startsWith('data: ')) {
                dataStr = line.slice(6);
              }
            }

            if (!dataStr) continue;

            try {
              const event = JSON.parse(dataStr) as AgentStreamEvent;

              if (event.type === 'run_start') {
                setCurrentPlan(event.plan);
                setSteps(
                  event.plan.steps.map((s) => ({
                    stepId: s.stepId,
                    toolName: s.toolName,
                    rationale: s.rationale,
                    status: 'pending',
                    input:
                      s.input && typeof s.input === 'object'
                        ? { ...(s.input as Record<string, unknown>) }
                        : undefined,
                  }))
                );
              } else if (event.type === 'step_start') {
                setSteps((prev) =>
                  prev.map((s) =>
                    s.stepId === event.stepId
                      ? {
                          ...s,
                          status: 'running',
                          input:
                            event.input && typeof event.input === 'object' && !Array.isArray(event.input)
                              ? { ...(event.input as Record<string, unknown>) }
                              : s.input,
                        }
                      : s
                  )
                );
              } else if (event.type === 'step_complete') {
                setSteps((prev) =>
                  prev.map((s) =>
                    s.stepId === event.stepId
                      ? {
                          ...s,
                          status: event.ok ? 'completed' : 'error',
                          durationMs: event.durationMs,
                          error: event.error,
                          evidenceCount: event.evidenceCount,
                          result: event.result,
                        }
                      : s
                  )
                );

                // Extract any GeoJSON features from tool results into scratchpad
                if (event.result?.content) {
                  for (const c of event.result.content) {
                    if (c.type === 'json' && c.data && typeof c.data === 'object') {
                      const data = c.data as Record<string, unknown>;
                      if (data.type === 'FeatureCollection' && Array.isArray(data.features)) {
                        collectedFeaturesRef.current.push(...(data.features as Feature[]));
                      } else if (data.type === 'Feature' && data.geometry) {
                        collectedFeaturesRef.current.push(data as unknown as Feature);
                      } else if (data.geometry && typeof data.geometry === 'object') {
                        collectedFeaturesRef.current.push({
                          type: 'Feature',
                          geometry: data.geometry as Feature['geometry'],
                          properties: {
                            toolName: event.toolName,
                            stepId: event.stepId,
                          },
                        });
                      }
                    }
                  }
                  if (collectedFeaturesRef.current.length > 0) {
                    setScratchpadFeatures({
                      type: 'FeatureCollection',
                      features: [...collectedFeaturesRef.current],
                    });
                  }
                }
              } else if (event.type === 'evidence_captured') {
                setEvidenceList((prev) => {
                  if (prev.find((e) => e.id === event.evidence.id)) return prev;
                  return [...prev, event.evidence];
                });
              } else if (event.type === 'done') {
                terminalState = 'completed';
                setFinalAnswer(event.result.answer);
                clearResumeState();
                setRunStatus('completed');
              } else if (event.type === 'error') {
                terminalState = 'errored';
                setFinalAnswer(`Error: ${event.message}`);
                clearResumeState();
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
                  setFinalAnswer(event.message);
                }
                clearResumeState();
                setRunStatus(terminalState);
              }
            } catch {
              // Ignore partial JSON parse errors on chunk boundaries
            }
          }
        }

        if (runGenerationRef.current !== generation) return;

        // Stream closed cleanly without a terminal done/error/session_status frame:
        // treat as interrupted so the analyst can resume from lastEventId without
        // losing accumulated progress.
        if (!terminalState) {
          terminalState = 'interrupted';
          setConnectionNotice(
            'Stream connection closed before analysis completed. Click Resume Stream to continue or Run to start fresh.'
          );
          setRunStatus('interrupted');
        }
      } catch (err: unknown) {
        if (runGenerationRef.current !== generation) return;

        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          terminalState = 'canceled';
          clearResumeState();
          setFinalAnswer('Agent run canceled by user.');
          setRunStatus('canceled');
        } else if (err instanceof HttpResponseError) {
          terminalState = 'errored';
          clearResumeState();
          setFinalAnswer(`Error: ${err.message}`);
          setRunStatus('errored');
        } else {
          terminalState = 'interrupted';
          const msg = err instanceof Error ? err.message : String(err);
          setConnectionNotice(
            `Connection interrupted (${msg}). Click Resume Stream to continue from the last received step.`
          );
          setRunStatus('interrupted');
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
      runStatus,
      activeParcelContext,
      viewportCenter,
      turnHistory,
      finalAnswer,
      currentPlan,
      steps,
      evidenceList,
      validatedVisibleBounds,
      sanitizedActiveLayers,
      validatedAoiGeometry,
      clearScratchpad,
      setScratchpadFeatures,
      clearResumeState,
    ]
  );

  const applyStructuredQueryDetail = useCallback(
    (detail: Partial<GisAgentQueryDetail>) => {
      if (!detail.query) return;
      const normalizedCenter = normalizeParcelCenter(detail.center);
      const hasParcelFields = Boolean(
        detail.erfNo || detail.suburb || normalizedCenter || detail.sg26Code
      );
      const nextParcel: SelectedParcelContext | null = hasParcelFields
        ? {
            ...(selectedParcel ?? {}),
            erfNo: detail.erfNo ?? selectedParcel?.erfNo,
            suburb: detail.suburb ?? selectedParcel?.suburb,
            center: normalizedCenter ?? selectedParcel?.center,
            sg26Code: detail.sg26Code ?? selectedParcel?.sg26Code,
          }
        : null;

      if (nextParcel) {
        setParcelOverride(nextParcel);
      }
      setQuery(detail.query);

      if (detail.autoRun) {
        void executeQuery(detail.query, {
          parcelOverride: nextParcel ?? activeParcelContext,
        });
      }
    },
    [selectedParcel, activeParcelContext, executeQuery]
  );

  useEffect(() => {
    const handleSetQuery = (e: Event) => {
      const customEvent = e as CustomEvent<Partial<GisAgentQueryDetail>>;
      const detail = customEvent.detail;
      if (!detail?.query) return;
      const sig = `${detail.query}|${detail.erfNo ?? ''}|${detail.suburb ?? ''}`;
      lastEventTriggerRef.current = { sig, at: Date.now() };
      applyStructuredQueryDetail(detail);
    };
    window.addEventListener('capewise:gis-agent:query', handleSetQuery);
    return () => window.removeEventListener('capewise:gis-agent:query', handleSetQuery);
  }, [applyStructuredQueryDetail]);

  useEffect(() => {
    if (!isOpen || !initialQueryPayload) return;
    if (lastAutoRunRequestKeyRef.current === initialQueryPayload.requestKey) return;
    lastAutoRunRequestKeyRef.current = initialQueryPayload.requestKey;

    const sig = `${initialQueryPayload.query}|${initialQueryPayload.erfNo ?? ''}|${initialQueryPayload.suburb ?? ''}`;
    const recent = lastEventTriggerRef.current;
    if (recent && recent.sig === sig && Date.now() - recent.at < 250) {
      return;
    }
    applyStructuredQueryDetail(initialQueryPayload);
  }, [isOpen, initialQueryPayload, applyStructuredQueryDetail]);

  const handleNewSession = useCallback(() => {
    if (isRunning) {
      handleStop();
    }
    clearResumeState();
    setTurnHistory([]);
    setCurrentPlan(null);
    setSteps([]);
    setEvidenceList([]);
    setFinalAnswer(null);
    setConnectionNotice(null);
    setExportNotice(null);
    setParcelOverride(null);
    setExpandedStepIds({});
    setStepDrafts({});
    setQuery('');
    setRunStatus('idle');
    lastExecutedQueryRef.current = '';
    collectedFeaturesRef.current = [];
    clearScratchpad();
  }, [isRunning, handleStop, clearResumeState, clearScratchpad]);

  const toggleStepInspector = useCallback((step: UiStep) => {
    setExpandedStepIds((prev) => {
      const nextOpen = !prev[step.stepId];
      if (nextOpen) {
        setStepDrafts((drafts) => {
          if (drafts[step.stepId]) return drafts;
          const scalars = extractEditableScalars(step.input);
          const initial: Record<string, string | number | boolean> = {};
          for (const field of scalars) {
            initial[field.key] = field.value;
          }
          return { ...drafts, [step.stepId]: initial };
        });
      }
      return { ...prev, [step.stepId]: nextOpen };
    });
  }, []);

  const handleStepDraftChange = useCallback(
    (stepId: string, key: string, value: string | number | boolean) => {
      setStepDrafts((prev) => ({
        ...prev,
        [stepId]: {
          ...(prev[stepId] ?? {}),
          [key]: value,
        },
      }));
    },
    []
  );

  const handleRerunStep = useCallback(
    (step: UiStep) => {
      if (isRunning) return;
      const targetQuery = currentPlan?.query || lastExecutedQueryRef.current || query;
      if (!targetQuery.trim()) return;
      const draft = stepDrafts[step.stepId] ?? {};
      const scalars = extractEditableScalars(step.input);
      const overrideFields: Record<string, unknown> = {};
      for (const field of scalars) {
        const rawVal = Object.prototype.hasOwnProperty.call(draft, field.key)
          ? draft[field.key]
          : field.value;
        if (field.type === 'number') {
          const parsed = Number(rawVal);
          if (Number.isFinite(parsed)) {
            overrideFields[field.key] = parsed;
          }
        } else if (field.type === 'boolean') {
          overrideFields[field.key] = Boolean(rawVal);
        } else {
          overrideFields[field.key] = String(rawVal);
        }
      }
      void executeQuery(targetQuery, {
        stepOverrides: {
          [step.stepId]: overrideFields,
        },
      });
    },
    [isRunning, currentPlan?.query, query, stepDrafts, executeQuery]
  );

  const handleExportMarkdown = useCallback(() => {
    const activeQuery = currentPlan?.query || lastExecutedQueryRef.current || query;
    const markdown = buildAgentMarkdownBrief({
      query: activeQuery,
      steps,
      evidence: evidenceList,
      finalAnswer,
      parcelContext: activeParcelContext,
      center: effectiveCenter,
      visibleBounds: validatedVisibleBounds,
      activeLayers: sanitizedActiveLayers,
      aoiGeometry: validatedAoiGeometry,
    });
    const slug = (activeParcelContext?.erfNo || 'spatial-brief').replace(/[^a-zA-Z0-9_-]/g, '_');
    triggerBrowserDownload(
      new Blob([markdown], { type: 'text/markdown;charset=utf-8' }),
      `CapeWise_Brief_${slug}.md`
    );
    setIsExportMenuOpen(false);
    setExportNotice(null);
  }, [
    currentPlan?.query,
    query,
    steps,
    evidenceList,
    finalAnswer,
    activeParcelContext,
    effectiveCenter,
    validatedVisibleBounds,
    sanitizedActiveLayers,
    validatedAoiGeometry,
  ]);

  const handleExportGeoJson = useCallback(() => {
    if (scratchpadFeatures.features.length === 0) return;
    const activeQuery = currentPlan?.query || lastExecutedQueryRef.current || query;
    const bundle = buildAgentGeoJsonBundle({
      scratchpadFeatures,
      query: activeQuery,
      evidence: evidenceList,
      parcelContext: activeParcelContext,
    });
    const slug = (activeParcelContext?.erfNo || 'spatial-layer').replace(/[^a-zA-Z0-9_-]/g, '_');
    triggerBrowserDownload(
      new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/geo+json;charset=utf-8' }),
      `CapeWise_Layer_${slug}.geojson`
    );
    setIsExportMenuOpen(false);
    setExportNotice(null);
  }, [scratchpadFeatures, currentPlan?.query, query, evidenceList, activeParcelContext]);

  const handleExportSealedPdf = useCallback(async () => {
    if (!activeParcelContext || (!activeParcelContext.erfNo && !activeParcelContext.sg26Code)) {
      return;
    }
    setIsExportingPdf(true);
    setExportNotice(null);
    try {
      const activeQuery = currentPlan?.query || lastExecutedQueryRef.current || query;
      const { bytes, filename } = await exportSealedAgentDossierPdf({
        parcelContext: activeParcelContext,
        center: effectiveCenter,
        query: activeQuery,
        finalAnswer,
        evidence: evidenceList,
      });
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      triggerBrowserDownload(new Blob([copy], { type: 'application/pdf' }), filename);
      setIsExportMenuOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setExportNotice(`Sealed PDF export failed: ${msg}`);
    } finally {
      setIsExportingPdf(false);
    }
  }, [activeParcelContext, currentPlan?.query, query, effectiveCenter, finalAnswer, evidenceList]);

  const handleResume = useCallback(() => {
    const targetQuery = resumeQueryRef.current ?? query;
    if (!targetQuery.trim()) return;
    setQuery(targetQuery);
    void executeQuery(targetQuery, { resume: true });
  }, [executeQuery, query]);

  const handleClearScratchpad = () => {
    collectedFeaturesRef.current = [];
    clearScratchpad();
  };

  const handleSaveToWorkspace = () => {
    if (!onSaveToWorkspace || scratchpadFeatures.features.length === 0) return;
    const title = currentPlan?.query ? `Agent: ${currentPlan.query}` : 'Agent Analysis Layer';
    onSaveToWorkspace(scratchpadFeatures, title);
  };

  if (!isOpen) return null;

  return (
    <aside
      aria-label="Unified Intelligence Rail"
      data-run-status={runStatus}
      className={cn(
        'fixed top-16 right-0 z-40 w-full sm:w-[460px] md:w-[500px] h-[calc(100vh-4rem)]',
        'bg-surface-50/95 backdrop-blur-md border-l border-surface-200',
        'shadow-2xl flex flex-col transition-all duration-300 pointer-events-auto select-text animate-in slide-in-from-right'
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-surface-200 shrink-0 bg-surface-100/70">
        <div className="flex items-center gap-2.5">
          <div className="p-1.5 rounded-lg bg-primary-500/10 text-primary-600 dark:text-primary-400">
            <Bot className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-surface-900 leading-tight">
              Unified Intelligence Rail
            </h2>
            <p className="text-[11px] text-surface-500 dark:text-surface-400">
              Autonomous Spatial GIS & Evidence Guardian
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={handleNewSession}
            aria-label="New Session"
            title="Start a new session and clear history"
            className="h-8 px-2 text-[11px] flex items-center gap-1 text-surface-600 hover:text-surface-900"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>New Session</span>
          </Button>
          <IconButton
            type="button"
            size="compact"
            icon={X}
            label="Close Intelligence Rail"
            title="Close Intelligence Rail"
            onClick={onClose}
            className="text-surface-400 hover:text-surface-700 rounded-lg hover:bg-surface-200/60"
          />
        </div>
      </div>

      {/* Spatial Context Chips */}
      {(activeParcelContext?.erfNo ||
        activeParcelContext?.suburb ||
        validatedAoiGeometry ||
        validatedVisibleBounds ||
        (sanitizedActiveLayers && sanitizedActiveLayers.length > 0)) && (
        <div
          aria-label="Attached spatial context"
          className="px-3 py-2 border-b border-surface-200 bg-surface-100/40 flex flex-wrap items-center gap-1.5 shrink-0"
        >
          {(activeParcelContext?.erfNo || activeParcelContext?.suburb) && (
            <Badge
              variant="outline"
              className="text-[10px] px-2 py-0.5 flex items-center gap-1 border-primary-500/40 bg-primary-500/10 text-primary-600 dark:text-primary-400"
            >
              <MapPin className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>
                {[
                  activeParcelContext.erfNo ? `ERF ${activeParcelContext.erfNo}` : null,
                  activeParcelContext.suburb || null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </Badge>
          )}
          {validatedAoiGeometry && (
            <Badge
              variant="outline"
              className="text-[10px] px-2 py-0.5 flex items-center gap-1 border-state-info/40 bg-state-info-bg text-state-info"
            >
              <Pentagon className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>Drawn AOI ({validatedAoiGeometry.type})</span>
            </Badge>
          )}
          {sanitizedActiveLayers && sanitizedActiveLayers.length > 0 && (
            <Badge
              variant="outline"
              className="text-[10px] px-2 py-0.5 flex items-center gap-1 border-surface-300 text-surface-600"
            >
              <Layers className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>
                {sanitizedActiveLayers.length}{' '}
                {sanitizedActiveLayers.length === 1 ? 'layer' : 'layers'}
              </span>
            </Badge>
          )}
          {validatedVisibleBounds && (
            <Badge
              variant="outline"
              className="text-[10px] px-2 py-0.5 border-surface-300 text-surface-500 font-mono"
            >
              Viewport Bounds
            </Badge>
          )}
        </div>
      )}

      {/* Query Bar */}
      <div className="p-3 border-b border-surface-200 shrink-0 space-y-2.5">
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isRunning) {
                void executeQuery(query);
              }
            }}
            placeholder="Ask a spatial query in Cape Town..."
            aria-label="Spatial analysis query"
            disabled={isRunning}
            className="flex-1 min-w-0 h-10 px-3 text-xs rounded-xl bg-surface-100 border border-border-control text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus:outline-none focus:ring-2 focus:ring-primary-500/30 transition-all"
          />
          <div className="flex items-center gap-1 shrink-0">
            {isRunning ? (
              <Button
                size="sm"
                variant="destructive"
                onClick={handleStop}
                className="h-8 px-2.5 text-xs rounded-lg flex items-center gap-1"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>Stop</span>
              </Button>
            ) : (
              <>
                {runStatus === 'interrupted' && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleResume}
                    className="h-8 px-2.5 text-xs rounded-lg flex items-center gap-1 border-state-warning text-state-warning hover:bg-state-warning-bg"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    <span>Resume Stream</span>
                  </Button>
                )}
                <Button
                  size="sm"
                  onClick={() => void executeQuery(query)}
                  disabled={!query.trim()}
                  className="h-8 px-2.5 text-xs rounded-lg flex items-center gap-1 bg-primary-500 hover:bg-primary-600 text-surface-50"
                >
                  <Play className="w-3 h-3 fill-current" />
                  <span>Run</span>
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Preset Prompt Chips */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
          <span className="text-[10px] uppercase tracking-wider text-surface-400 font-semibold shrink-0">
            Presets:
          </span>
          {PRESET_QUERIES.map((preset, idx) => (
            <button
              key={idx}
              onClick={() => {
                setQuery(preset);
                executeQuery(preset);
              }}
              disabled={isRunning}
              className="min-h-6 text-[11px] whitespace-nowrap px-2.5 py-1 rounded-full bg-surface-200/60 hover:bg-primary-50 dark:hover:bg-primary-950/40 text-surface-700 hover:text-primary-600 dark:hover:text-primary-400 border border-surface-300/40 transition-colors"
            >
              {preset.split(' ').slice(0, 4).join(' ')}...
            </button>
          ))}
        </div>
      </div>

      {/* Main Body: Scrollable Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {connectionNotice && (
          <InlineAlert variant="warning" title="Connection Interrupted">
            <p>{connectionNotice}</p>
          </InlineAlert>
        )}

        {exportNotice && (
          <InlineAlert variant="error" title="Export Failed">
            <p>{exportNotice}</p>
          </InlineAlert>
        )}

        {/* Prior Turn History */}
        {turnHistory.length > 0 && (
          <div className="border border-surface-200 rounded-xl overflow-hidden bg-surface-100/30">
            <button
              type="button"
              onClick={() => toggleSection('history')}
              aria-expanded={expandedSections.history}
              aria-controls="intelligence-rail-history-panel"
              className="w-full flex items-center justify-between px-3.5 py-2.5 bg-surface-100/80 text-surface-900 font-semibold"
            >
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-surface-500" aria-hidden="true" />
                <span>Previous Turns ({turnHistory.length})</span>
              </div>
              {expandedSections.history ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </button>

            {expandedSections.history && (
              <div
                id="intelligence-rail-history-panel"
                className="divide-y divide-surface-200/60"
              >
                {turnHistory.map((turn, idx) => (
                  <div key={turn.id} className="p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-surface-800 text-[11px]">
                        Turn {idx + 1}: {turn.query}
                      </span>
                      <span className="text-[10px] text-surface-400 shrink-0">
                        {turn.steps.length} steps
                      </span>
                    </div>
                    <p className="text-[11px] text-surface-600 line-clamp-3 whitespace-pre-line">
                      {turn.answer}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Execution Plan & Live Steps */}
        {steps.length > 0 && (
          <div className="border border-surface-200 rounded-xl overflow-hidden bg-surface-100/40">
            <button
              type="button"
              onClick={() => toggleSection('steps')}
              aria-expanded={expandedSections.steps}
              aria-controls="intelligence-rail-steps-panel"
              className="w-full flex items-center justify-between px-3.5 py-2.5 bg-surface-100/80 text-surface-900 font-semibold"
            >
              <div className="flex items-center gap-2">
                <Compass className="w-4 h-4 text-primary-500" />
                <span>Plan Execution Steps ({steps.length})</span>
                {isRunning && <Loader2 className="w-3.5 h-3.5 animate-spin text-primary-500" />}
              </div>
              {expandedSections.steps ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {expandedSections.steps && (
              <div id="intelligence-rail-steps-panel" className="divide-y divide-surface-200/60">
                {steps.map((step) => {
                  const isStepExpanded = Boolean(expandedStepIds[step.stepId]);
                  const editableFields = extractEditableScalars(step.input);
                  const stepDraft = stepDrafts[step.stepId] ?? {};
                  return (
                    <div key={step.stepId} className="p-3 space-y-2">
                      <div className="flex items-start gap-2.5">
                        <div className="mt-0.5 shrink-0">
                          {step.status === 'completed' && <CheckCircle2 className="w-4 h-4 text-state-success" />}
                          {step.status === 'running' && <Loader2 className="w-4 h-4 animate-spin text-primary-500" />}
                          {step.status === 'error' && <AlertTriangle className="w-4 h-4 text-state-warning" />}
                          {step.status === 'pending' && <div className="w-4 h-4 rounded-full border border-surface-400" />}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-surface-900 font-mono text-[11px]">
                              {step.toolName}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {step.durationMs !== undefined && (
                                <span className="text-[10px] text-surface-400 font-mono">
                                  {step.durationMs}ms
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => toggleStepInspector(step)}
                                aria-expanded={isStepExpanded}
                                aria-label={`Inspect ${step.toolName} step ${step.stepId}`}
                                className="min-h-6 px-1.5 inline-flex items-center gap-1 rounded text-[10px] font-medium text-surface-600 hover:text-primary-600 hover:bg-surface-200/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                              >
                                <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                                <span>{isStepExpanded ? 'Hide' : 'Inspect'}</span>
                              </button>
                            </div>
                          </div>
                          <p className="text-[11px] text-surface-600 dark:text-surface-400 mt-0.5">
                            {step.rationale}
                          </p>
                          {step.error && (
                            <p className="text-[10px] text-state-error mt-1 bg-state-error-bg p-1.5 rounded">
                              {step.error}
                            </p>
                          )}
                        </div>
                      </div>

                      {isStepExpanded && (
                        <div className="ml-6 p-2.5 rounded-lg border border-surface-200 bg-surface-50 space-y-2.5">
                          {editableFields.length > 0 && (
                            <div className="space-y-2">
                              <div className="text-[10px] font-semibold uppercase tracking-wider text-surface-500">
                                Parameters
                              </div>
                              <div className="grid grid-cols-1 gap-2">
                                {editableFields.map((field) => {
                                  const inputId = `step-${step.stepId}-param-${field.key}`;
                                  const draftValue = Object.prototype.hasOwnProperty.call(
                                    stepDraft,
                                    field.key
                                  )
                                    ? stepDraft[field.key]
                                    : field.value;
                                  return (
                                    <div key={field.key} className="flex items-center justify-between gap-2">
                                      <label
                                        htmlFor={inputId}
                                        className="text-[11px] font-mono text-surface-700 truncate"
                                      >
                                        {field.key}
                                      </label>
                                      {field.type === 'boolean' ? (
                                        <label
                                          htmlFor={inputId}
                                          className="min-h-6 min-w-6 inline-flex items-center justify-center cursor-pointer"
                                        >
                                          <input
                                            id={inputId}
                                            type="checkbox"
                                            checked={Boolean(draftValue)}
                                            disabled={isRunning}
                                            onChange={(e) =>
                                              handleStepDraftChange(
                                                step.stepId,
                                                field.key,
                                                e.target.checked
                                              )
                                            }
                                            className="h-4 w-4 rounded border border-border-control"
                                          />
                                        </label>
                                      ) : (
                                        <input
                                          id={inputId}
                                          type={field.type === 'number' ? 'number' : 'text'}
                                          value={String(draftValue ?? '')}
                                          disabled={isRunning}
                                          placeholder={`Enter ${field.key}`}
                                          onChange={(e) =>
                                            handleStepDraftChange(
                                              step.stepId,
                                              field.key,
                                              field.type === 'number'
                                                ? e.target.value
                                                : e.target.value
                                            )
                                          }
                                          className="w-36 h-7 px-2 text-[11px] font-mono rounded-md bg-surface-100 border border-border-control text-surface-900 placeholder:text-fg-placeholder focus:outline-none focus:ring-2 focus:ring-primary-500/30"
                                        />
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                              <div className="flex justify-end pt-1">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={isRunning}
                                  onClick={() => handleRerunStep(step)}
                                  className="h-7 px-2.5 text-[11px] flex items-center gap-1"
                                >
                                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                                  <span>Rerun Step</span>
                                </Button>
                              </div>
                            </div>
                          )}

                          <div className="space-y-1">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-surface-500">
                              Raw Input
                            </div>
                            <pre className="p-2 rounded bg-surface-100 text-[10px] font-mono text-surface-700 overflow-x-auto max-h-32">
                              {JSON.stringify(scrubExportPii(step.input ?? {}), null, 2)}
                            </pre>
                          </div>

                          {step.result && (
                            <div className="space-y-1">
                              <div className="text-[10px] font-semibold uppercase tracking-wider text-surface-500">
                                Raw Result
                              </div>
                              <pre className="p-2 rounded bg-surface-100 text-[10px] font-mono text-surface-700 overflow-x-auto max-h-40">
                                {JSON.stringify(scrubExportPii(step.result), null, 2)}
                              </pre>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Evidence & Provenance Block */}
        {evidenceList.length > 0 && (
          <div className="border border-surface-200 rounded-xl overflow-hidden bg-surface-100/40">
            <button
              type="button"
              onClick={() => toggleSection('evidence')}
              aria-expanded={expandedSections.evidence}
              aria-controls="intelligence-rail-evidence-panel"
              className="w-full flex items-center justify-between px-3.5 py-2.5 bg-surface-100/80 text-surface-900 font-semibold"
            >
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-primary-500" />
                <span>Captured Evidence ({evidenceList.length})</span>
              </div>
              {expandedSections.evidence ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {expandedSections.evidence && (
              <div id="intelligence-rail-evidence-panel" className="divide-y divide-surface-200/60">
                {evidenceList.map((item) => {
                  const isHighlighted = activeEvidenceId === item.id;
                  return (
                    <div
                      key={item.id}
                      onMouseEnter={() => setActiveEvidenceId(item.id)}
                      onMouseLeave={() => setActiveEvidenceId(null)}
                      className={cn(
                        'p-3 transition-colors',
                        isHighlighted
                          ? 'bg-primary-500/10 dark:bg-primary-500/20 ring-1 ring-primary-500/40'
                          : 'hover:bg-surface-200/40'
                      )}
                    >
                      <button
                        type="button"
                        aria-pressed={isHighlighted}
                        onClick={() => setActiveEvidenceId(isHighlighted ? null : item.id)}
                        className="block w-full text-left cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <div className="flex items-center justify-between gap-1.5 mb-1">
                          <div className="flex items-center gap-1.5">
                            <Badge
                              variant="outline"
                              className={cn(
                                'text-[9px] px-1.5 py-0 uppercase tracking-wider font-semibold',
                                item.tier === 0 && 'border-surface-400 text-surface-600',
                                item.tier === 1 && 'border-primary-500 text-primary-600 dark:text-primary-400',
                                item.tier === 2 && 'border-state-success text-state-success'
                              )}
                            >
                              Tier {item.tier}
                            </Badge>
                            <span className="font-semibold text-surface-800 text-[11px] truncate">
                              {item.toolName}
                            </span>
                          </div>
                          <span className="text-[10px] text-surface-400 font-mono">
                            {item.confidence}
                          </span>
                        </div>

                        <div className="space-y-1">
                          {item.assertions.map((assertion, idx) => (
                            <p key={idx} className="text-[11px] text-surface-600">
                              • {assertion}
                            </p>
                          ))}
                        </div>
                      </button>

                      <div className="flex items-center justify-between mt-2 pt-1.5 border-t border-surface-200/40 text-[10px] text-surface-400">
                        <span className="truncate max-w-[200px]">Source: {item.source}</span>
                        {item.sourceUrl && (
                          <a
                            href={item.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-0.5 text-primary-600 hover:underline rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                          >
                            <span>Link</span>
                            <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Final Synthesized Answer */}
        {finalAnswer && (
          <div className="border border-surface-200 rounded-xl overflow-hidden bg-surface-100/40">
            <button
              type="button"
              onClick={() => toggleSection('answer')}
              aria-expanded={expandedSections.answer}
              aria-controls="intelligence-rail-answer-panel"
              className="w-full flex items-center justify-between px-3.5 py-2.5 bg-surface-100/80 text-surface-900 font-semibold"
            >
              <div className="flex items-center gap-2">
                <FileCheck className="w-4 h-4 text-state-success" />
                <span>Synthesized Spatial Insight</span>
              </div>
              {expandedSections.answer ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {expandedSections.answer && (
              <div id="intelligence-rail-answer-panel" className="p-3.5 text-surface-800 leading-relaxed whitespace-pre-line text-xs font-sans">
                {finalAnswer}
              </div>
            )}
          </div>
        )}

        {/* Empty State */}
        {!isRunning && steps.length === 0 && (
          <div className="text-center py-12 px-4 space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-surface-200/60 flex items-center justify-center mx-auto text-surface-400">
              <Sparkles className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-surface-900">
                Ready for Spatial Inquiry
              </h3>
              <p className="text-xs text-surface-500 dark:text-surface-400 max-w-xs mx-auto mt-1">
                Enter an urban planning question, buffer inquiry, or vegetation index query to stream autonomous analysis.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Footer / Scratchpad & Export Controls */}
      <div className="p-3 border-t border-surface-200 shrink-0 bg-surface-100/50 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="ghost"
            onClick={toggleScratchpadVisibility}
            disabled={scratchpadFeatures.features.length === 0}
            className="h-8 px-2 text-[11px] flex items-center gap-1 text-surface-600"
            title={isScratchpadVisible ? 'Hide map overlay' : 'Show map overlay'}
          >
            {isScratchpadVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span>Overlay ({scratchpadFeatures.features.length})</span>
          </Button>

          <Button
            size="sm"
            variant="ghost"
            onClick={handleClearScratchpad}
            disabled={scratchpadFeatures.features.length === 0}
            className="h-8 px-2 text-[11px] flex items-center gap-1 text-surface-500 hover:text-state-error"
            title="Clear map scratchpad"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear</span>
          </Button>
        </div>

        <div className="flex items-center gap-1.5">
          <div ref={exportMenuRef} className="relative">
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-haspopup="menu"
              aria-expanded={isExportMenuOpen}
              disabled={
                isRunning ||
                (steps.length === 0 &&
                  !finalAnswer &&
                  scratchpadFeatures.features.length === 0)
              }
              onClick={() => setIsExportMenuOpen((prev) => !prev)}
              className="h-8 px-2.5 text-[11px] flex items-center gap-1"
            >
              {isExportingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Export</span>
            </Button>

            {isExportMenuOpen && (
              <div
                role="menu"
                aria-label="Export agent deliverables"
                className="absolute bottom-full right-0 mb-1.5 w-56 rounded-xl border border-surface-200 bg-surface-50 shadow-xl py-1 z-50"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleExportMarkdown}
                  className="w-full min-h-8 px-3 py-1.5 text-left text-[11px] text-surface-800 hover:bg-surface-100 flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <FileText className="w-3.5 h-3.5 text-primary-500 shrink-0" aria-hidden="true" />
                  <span>Markdown Brief (.md)</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={scratchpadFeatures.features.length === 0}
                  onClick={handleExportGeoJson}
                  className="w-full min-h-8 px-3 py-1.5 text-left text-[11px] text-surface-800 hover:bg-surface-100 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <Layers className="w-3.5 h-3.5 text-primary-500 shrink-0" aria-hidden="true" />
                  <span>GeoJSON Layer (.geojson)</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={
                    isExportingPdf ||
                    (!activeParcelContext?.erfNo && !activeParcelContext?.sg26Code)
                  }
                  onClick={() => void handleExportSealedPdf()}
                  title={
                    !activeParcelContext?.erfNo && !activeParcelContext?.sg26Code
                      ? 'Select a parcel to export a sealed PDF dossier'
                      : 'Compile and download cryptographically sealed PDF dossier'
                  }
                  className="w-full min-h-8 px-3 py-1.5 text-left text-[11px] text-surface-800 hover:bg-surface-100 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-state-success shrink-0" aria-hidden="true" />
                  <span>
                    {isExportingPdf ? 'Compiling Sealed PDF...' : 'Sealed PDF Dossier (.pdf)'}
                  </span>
                </button>
              </div>
            )}
          </div>

          {onSaveToWorkspace && (
            <Button
              size="sm"
              onClick={handleSaveToWorkspace}
              disabled={scratchpadFeatures.features.length === 0}
              className="h-8 px-2.5 text-[11px] flex items-center gap-1 bg-state-success-solid hover:bg-state-success-solid/90 text-state-success-on-solid rounded-lg"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              <span>Save to Workspace</span>
            </Button>
          )}
        </div>
      </div>
    </aside>
  );
};
