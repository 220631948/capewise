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
 *
 * AI AGENT NOTES:
 *   - Always use surface-* tokens (surface-50, surface-200, surface-800, etc.)
 *     for automatic dark-mode compliance.
 *   - Never mock evidence; display honest attribution and cloud warnings.
 * ============================================================
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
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
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/lib/utils';
import { useAgentScratchpadStore } from '@/store/agentScratchpadStore';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import type { Feature, FeatureCollection } from 'geojson';
import type { AgentPlan, AgentStreamEvent, EvidenceItem } from '@/agent-core/types';

interface UnifiedIntelligenceRailProps {
  isOpen: boolean;
  onClose: () => void;
  viewportCenter?: [number, number]; // [lng, lat]
  onSaveToWorkspace?: (features: FeatureCollection, title: string) => void;
  initialQuery?: string;
}

interface UiStep {
  stepId: string;
  toolName: string;
  rationale: string;
  status: 'pending' | 'running' | 'completed' | 'error';
  durationMs?: number;
  error?: string;
  evidenceCount?: number;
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
  onSaveToWorkspace,
  initialQuery,
}) => {
  const [query, setQuery] = useState(initialQuery || '');
  const [isRunning, setIsRunning] = useState(false);
  const [currentPlan, setCurrentPlan] = useState<AgentPlan | null>(null);
  const [steps, setSteps] = useState<UiStep[]>([]);
  const [evidenceList, setEvidenceList] = useState<EvidenceItem[]>([]);
  const [finalAnswer, setFinalAnswer] = useState<string | null>(null);
  // Replay/resume bookkeeping.
  //
  // The server's ring buffer (server.ts /api/agent/stream) is keyed by the runId
  // IT minted for the session, but the runId it broadcasts inside every event is
  // that value suffixed with "-<8 hex>" (agent-core/loop.ts builds it as
  // `${sessionId}-${traceId.slice(0,8)}`). The two are never equal, so the wire
  // runId cannot be used as a resume key. The only reliable key is the runId we
  // supply in the request body, which the server echoes back as its buffer key.
  //
  // Kept in refs, not state: they change on every streamed event and must not
  // re-render the panel.
  const resumeRunIdRef = useRef<string | null>(null);
  const lastEventIdRef = useRef(-1);
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    steps: true,
    evidence: true,
    answer: true,
  });

  const abortControllerRef = useRef<AbortController | null>(null);
  const lastQueryRef = useRef<string | null>(null);

  useEffect(() => {
    if (initialQuery) {
      setQuery(initialQuery);
    }
  }, [initialQuery]);

  useEffect(() => {
    const handleSetQuery = (e: Event) => {
      const customEvent = e as CustomEvent<{ query?: string }>;
      if (customEvent.detail?.query) {
        setQuery(customEvent.detail.query);
      }
    };
    window.addEventListener('capewise:gis-agent:query', handleSetQuery);
    return () => window.removeEventListener('capewise:gis-agent:query', handleSetQuery);
  }, []);
  const {
    features: scratchpadFeatures,
    activeEvidenceId,
    isVisible: isScratchpadVisible,
    setFeatures: setScratchpadFeatures,
    clearScratchpad,
    setActiveEvidenceId,
    toggleVisibility: toggleScratchpadVisibility,
  } = useAgentScratchpadStore();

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

  const toggleSection = (key: string) => {
    setExpandedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleStop = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsRunning(false);
  };

  const executeQuery = useCallback(
    async (queryText: string) => {
      const trimmed = queryText.trim();
      if (!trimmed || isRunning) return;

      setIsRunning(true);
      setCurrentPlan(null);
      setSteps([]);
      setEvidenceList([]);
      setFinalAnswer(null);
      clearScratchpad();

      const controller = new AbortController();
      abortControllerRef.current = controller;

      // A new query must not resume the previous run's buffer: mint a fresh id
      // and reset the cursor. A resubmission of the same query keeps both so the
      // server replays what it already computed.
      if (lastQueryRef.current !== trimmed) {
        lastQueryRef.current = trimmed;
        resumeRunIdRef.current = crypto.randomUUID();
        lastEventIdRef.current = -1;
      }

      try {
        const response = await fetch('/api/agent/stream', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            query: trimmed,
            center: viewportCenter
              ? { lng: viewportCenter[0], lat: viewportCenter[1] }
              : undefined,
            // Same runId + lastEventId on resubmission => the server replays
            // the buffered events instead of re-running the plan (no second
            // Gemini call). Sent in the body, not the Last-Event-ID header,
            // because that header is absent from the server's CORS
            // allowedHeaders list and would be dropped cross-origin.
            runId: resumeRunIdRef.current ?? undefined,
            lastEventId: lastEventIdRef.current >= 0 ? lastEventIdRef.current : undefined,
          }),
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          throw new Error(`HTTP error ${response.status}: ${response.statusText}`);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        const collectedFeatures: Feature[] = [];

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n\n');
          buffer = lines.pop() ?? '';

          for (const messageBlock of lines) {
            const rawLines = messageBlock.split('\n');
            let dataStr = '';

            for (const line of rawLines) {
              // 'id:' drives resume; 'event:' carries the same value as
              // event.type so it is not needed separately; ': keep-alive'
              // comment frames have no field and fall through harmlessly.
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
                  }))
                );
              } else if (event.type === 'step_start') {
                setSteps((prev) =>
                  prev.map((s) =>
                    s.stepId === event.stepId ? { ...s, status: 'running' } : s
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
                        collectedFeatures.push(...(data.features as Feature[]));
                      } else if (data.type === 'Feature' && data.geometry) {
                        collectedFeatures.push(data as unknown as Feature);
                      } else if (data.geometry && typeof data.geometry === 'object') {
                        collectedFeatures.push({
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
                  if (collectedFeatures.length > 0) {
                    setScratchpadFeatures({
                      type: 'FeatureCollection',
                      features: [...collectedFeatures],
                    });
                  }
                }
              } else if (event.type === 'evidence_captured') {
                setEvidenceList((prev) => {
                  if (prev.find((e) => e.id === event.evidence.id)) return prev;
                  return [...prev, event.evidence];
                });
              } else if (event.type === 'done') {
                setFinalAnswer(event.result.answer);
                setIsRunning(false);
              } else if (event.type === 'error') {
                setFinalAnswer(`Error: ${event.message}`);
                setIsRunning(false);
              }
            } catch {
              // Ignore partial JSON parse errors on chunk boundaries
            }
          }
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') {
          setFinalAnswer('Agent run canceled by user.');
        } else {
          const msg = err instanceof Error ? err.message : String(err);
          setFinalAnswer(`Connection error: ${msg}`);
        }
      } finally {
        setIsRunning(false);
        abortControllerRef.current = null;
      }
    },
    [isRunning, viewportCenter, clearScratchpad, setScratchpadFeatures]
  );

  const handleSaveToWorkspace = () => {
    if (!onSaveToWorkspace || scratchpadFeatures.features.length === 0) return;
    const title = currentPlan?.query ? `Agent: ${currentPlan.query}` : 'Agent Analysis Layer';
    onSaveToWorkspace(scratchpadFeatures, title);
  };

  if (!isOpen) return null;

  return (
    <aside
      aria-label="Unified Intelligence Rail"
      className={cn(
        'fixed top-16 right-0 z-40 w-full sm:w-[460px] md:w-[500px] h-[calc(100vh-4rem)]',
        'bg-surface-50/95 dark:bg-surface-900/95 backdrop-blur-md border-l border-surface-200 dark:border-surface-700',
        'shadow-2xl flex flex-col transition-all duration-300 pointer-events-auto select-text animate-in slide-in-from-right'
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-surface-200 dark:border-surface-700 shrink-0 bg-surface-100/70 dark:bg-surface-800/70">
        <div className="flex items-center gap-2.5">
          <div className="p-1.5 rounded-lg bg-primary-500/10 text-primary-600 dark:text-primary-400">
            <Bot className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-surface-900 dark:text-surface-50 leading-tight">
              Unified Intelligence Rail
            </h2>
            <p className="text-[11px] text-surface-500 dark:text-surface-400">
              Autonomous Spatial GIS & Evidence Guardian
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={onClose}
            className="p-1.5 text-surface-400 hover:text-surface-700 dark:hover:text-surface-200 rounded-lg hover:bg-surface-200/60 dark:hover:bg-surface-700/60 transition-colors"
            title="Close Intelligence Rail"
            aria-label="Close Intelligence Rail"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Query Bar */}
      <div className="p-3 border-b border-surface-200 dark:border-surface-700 shrink-0 space-y-2.5">
        <div className="relative flex items-center">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isRunning) {
                executeQuery(query);
              }
            }}
            placeholder="Ask a spatial query in Cape Town..."
            disabled={isRunning}
            className="w-full h-10 pl-3 pr-20 text-xs rounded-xl bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 text-surface-900 dark:text-surface-50 placeholder:text-surface-400 focus:outline-none focus:ring-2 focus:ring-primary-500/30 transition-all"
          />
          <div className="absolute right-1.5 flex items-center gap-1">
            {isRunning ? (
              <Button
                size="sm"
                variant="destructive"
                onClick={handleStop}
                className="h-7 px-2 text-xs rounded-lg flex items-center gap-1"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>Stop</span>
              </Button>
            ) : (
              <Button
                size="sm"
                onClick={() => executeQuery(query)}
                disabled={!query.trim()}
                className="h-7 px-2.5 text-xs rounded-lg flex items-center gap-1 bg-primary-500 hover:bg-primary-600 text-surface-50"
              >
                <Play className="w-3 h-3 fill-current" />
                <span>Run</span>
              </Button>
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
              className="text-[11px] whitespace-nowrap px-2.5 py-1 rounded-full bg-surface-200/60 dark:bg-surface-700/60 hover:bg-primary-50 dark:hover:bg-primary-950/40 text-surface-700 dark:text-surface-200 hover:text-primary-600 dark:hover:text-primary-400 border border-surface-300/40 dark:border-surface-600/40 transition-colors"
            >
              {preset.split(' ').slice(0, 4).join(' ')}...
            </button>
          ))}
        </div>
      </div>

      {/* Main Body: Scrollable Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {/* Execution Plan & Live Steps */}
        {steps.length > 0 && (
          <div className="border border-surface-200 dark:border-surface-700 rounded-xl overflow-hidden bg-surface-100/40 dark:bg-surface-800/40">
            <button
              onClick={() => toggleSection('steps')}
              className="w-full flex items-center justify-between px-3.5 py-2.5 bg-surface-100/80 dark:bg-surface-800/80 text-surface-900 dark:text-surface-50 font-semibold"
            >
              <div className="flex items-center gap-2">
                <Compass className="w-4 h-4 text-primary-500" />
                <span>Plan Execution Steps ({steps.length})</span>
                {isRunning && <Loader2 className="w-3.5 h-3.5 animate-spin text-primary-500" />}
              </div>
              {expandedSections.steps ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {expandedSections.steps && (
              <div className="divide-y divide-surface-200/60 dark:divide-surface-700/60">
                {steps.map((step) => (
                  <div key={step.stepId} className="p-3 flex items-start gap-2.5">
                    <div className="mt-0.5 shrink-0">
                      {step.status === 'completed' && <CheckCircle2 className="w-4 h-4 text-state-success" />}
                      {step.status === 'running' && <Loader2 className="w-4 h-4 animate-spin text-primary-500" />}
                      {step.status === 'error' && <AlertTriangle className="w-4 h-4 text-state-warning" />}
                      {step.status === 'pending' && <div className="w-4 h-4 rounded-full border border-surface-400" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-surface-900 dark:text-surface-50 font-mono text-[11px]">
                          {step.toolName}
                        </span>
                        {step.durationMs !== undefined && (
                          <span className="text-[10px] text-surface-400 font-mono">
                            {step.durationMs}ms
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-surface-600 dark:text-surface-400 mt-0.5">
                        {step.rationale}
                      </p>
                      {step.error && (
                        <p className="text-[10px] text-state-error mt-1 bg-state-error/10 p-1.5 rounded">
                          {step.error}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Evidence & Provenance Block */}
        {evidenceList.length > 0 && (
          <div className="border border-surface-200 dark:border-surface-700 rounded-xl overflow-hidden bg-surface-100/40 dark:bg-surface-800/40">
            <button
              onClick={() => toggleSection('evidence')}
              className="w-full flex items-center justify-between px-3.5 py-2.5 bg-surface-100/80 dark:bg-surface-800/80 text-surface-900 dark:text-surface-50 font-semibold"
            >
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-primary-500" />
                <span>Captured Evidence ({evidenceList.length})</span>
              </div>
              {expandedSections.evidence ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {expandedSections.evidence && (
              <div className="divide-y divide-surface-200/60 dark:divide-surface-700/60">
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
                          : 'hover:bg-surface-200/40 dark:hover:bg-surface-700/40'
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
                                item.tier === 0 && 'border-surface-400 text-surface-600 dark:text-surface-300',
                                item.tier === 1 && 'border-primary-500 text-primary-600 dark:text-primary-400',
                                item.tier === 2 && 'border-state-success text-state-success'
                              )}
                            >
                              Tier {item.tier}
                            </Badge>
                            <span className="font-semibold text-surface-800 dark:text-surface-100 text-[11px] truncate">
                              {item.toolName}
                            </span>
                          </div>
                          <span className="text-[10px] text-surface-400 font-mono">
                            {item.confidence}
                          </span>
                        </div>

                        <div className="space-y-1">
                          {item.assertions.map((assertion, idx) => (
                            <p key={idx} className="text-[11px] text-surface-600 dark:text-surface-300">
                              • {assertion}
                            </p>
                          ))}
                        </div>
                      </button>

                      <div className="flex items-center justify-between mt-2 pt-1.5 border-t border-surface-200/40 dark:border-surface-700/40 text-[10px] text-surface-400">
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
          <div className="border border-surface-200 dark:border-surface-700 rounded-xl overflow-hidden bg-surface-100/40 dark:bg-surface-800/40">
            <button
              onClick={() => toggleSection('answer')}
              className="w-full flex items-center justify-between px-3.5 py-2.5 bg-surface-100/80 dark:bg-surface-800/80 text-surface-900 dark:text-surface-50 font-semibold"
            >
              <div className="flex items-center gap-2">
                <FileCheck className="w-4 h-4 text-state-success" />
                <span>Synthesized Spatial Insight</span>
              </div>
              {expandedSections.answer ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {expandedSections.answer && (
              <div className="p-3.5 text-surface-800 dark:text-surface-100 leading-relaxed whitespace-pre-line text-xs font-sans">
                {finalAnswer}
              </div>
            )}
          </div>
        )}

        {/* Empty State */}
        {!isRunning && steps.length === 0 && (
          <div className="text-center py-12 px-4 space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-surface-200/60 dark:bg-surface-700/60 flex items-center justify-center mx-auto text-surface-400">
              <Sparkles className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-surface-900 dark:text-surface-50">
                Ready for Spatial Inquiry
              </h3>
              <p className="text-xs text-surface-500 dark:text-surface-400 max-w-xs mx-auto mt-1">
                Enter an urban planning question, buffer inquiry, or vegetation index query to stream autonomous analysis.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Footer / Scratchpad Controls */}
      <div className="p-3 border-t border-surface-200 dark:border-surface-700 shrink-0 bg-surface-100/50 dark:bg-surface-800/50 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="ghost"
            onClick={toggleScratchpadVisibility}
            disabled={scratchpadFeatures.features.length === 0}
            className="h-8 px-2 text-[11px] flex items-center gap-1 text-surface-600 dark:text-surface-300"
            title={isScratchpadVisible ? 'Hide map overlay' : 'Show map overlay'}
          >
            {isScratchpadVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span>Overlay ({scratchpadFeatures.features.length})</span>
          </Button>

          <Button
            size="sm"
            variant="ghost"
            onClick={clearScratchpad}
            disabled={scratchpadFeatures.features.length === 0}
            className="h-8 px-2 text-[11px] flex items-center gap-1 text-surface-500 hover:text-state-error"
            title="Clear map scratchpad"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear</span>
          </Button>
        </div>

        {onSaveToWorkspace && (
          <Button
            size="sm"
            onClick={handleSaveToWorkspace}
            disabled={scratchpadFeatures.features.length === 0}
            className="h-8 px-2.5 text-[11px] flex items-center gap-1 bg-state-success hover:bg-state-success/90 text-surface-50 dark:text-surface-900 rounded-lg"
          >
            <BookmarkPlus className="w-3.5 h-3.5" />
            <span>Save to Workspace</span>
          </Button>
        )}
      </div>
    </aside>
  );
};
