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
 *   - 2026-12-31: Forwarded drawn corridorCoordinates and corridorHalfWidthMeters
 *     to /api/agent/stream and surfaced visible planner fallback notices.
 *   - 2027-01-01: Embedded rail layout (w-full h-full, removed fixed z-40 viewport
 *     overlay and duplicate close button when hosted in MapRightRail), added
 *     ProgressiveAuthGateCard guest gating with route-preserving sign-in/sign-up
 *     actions and HTTP 401/403 fallback, and separated runError/cancelNotice
 *     InlineAlert rendering from the green Synthesized Spatial Insight card.
 *   - 2026-12-31: Replaced single MunicipalRatesCard state with typed
 *     AgentToolCardRegistry cards (underwriting + due-diligence), normalized
 *     GeoJSON extraction (cct_parcels features and site_assembly_evaluate
 *     mergedGeometry), safe ReactMarkdown answer rendering, and underwriting
 *     preset queries.
 *
 * AI AGENT NOTES:
 *   - Always use surface-* tokens (surface-50, surface-200, surface-800, etc.)
 *     for automatic dark-mode compliance.
 *   - Never mock evidence; display honest attribution and cloud warnings.
 * ============================================================
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useInRouterContext, useLocation, useNavigate } from 'react-router';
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
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { Badge } from '@/components/ui/Badge';
import { InlineAlert } from '@/components/ui/InlineAlert';
import {
  ProgressiveAuthGateCard,
  type ProgressiveAuthGateMetric,
} from '@/components/auth/ProgressiveAuthGateCard';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { buildAuthRouteUrl } from '@/utils/returnPath';
import { cn } from '@/lib/utils';
import { useAgentScratchpadStore } from '@/store/agentScratchpadStore';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import type { Feature, FeatureCollection } from 'geojson';
import ReactMarkdown from 'react-markdown';
import type { Components } from 'react-markdown';
import type { AgentPlan, AgentStreamEvent, EvidenceItem } from '@/agent-core/types';
import { extractGeoJsonFeaturesFromToolData } from '@/components/agent/agentGeoJsonExtractor';
import {
  AgentToolCardRenderer,
  extractToolCardsFromContent,
  mergeToolCards,
  type AgentToolCardEntry,
} from '@/components/agent/AgentToolCardRegistry';

interface UnifiedIntelligenceRailProps {
  isOpen: boolean;
  onClose: () => void;
  viewportCenter?: [number, number]; // [lng, lat]
  corridorCoordinates?: readonly (readonly [number, number])[] | null;
  corridorHalfWidthMeters?: number;
  onSaveToWorkspace?: (features: FeatureCollection, title: string) => void;
  initialQuery?: string;
  /** When true (default inside MapRightRail), omits the duplicate close button. */
  embedded?: boolean;
  /** Optional sign-in override for non-router test harnesses. */
  onSignIn?: () => void;
  /** Optional sign-up override for non-router test harnesses. */
  onSignUp?: () => void;
}

type AuthGateReason = 'guest' | 'session_expired' | 'forbidden';

const GUEST_CAPABILITY_HIGHLIGHTS = [
  'Planning due diligence, zoning, and statutory flood risk screening',
  'Active building & land-use development pipeline and grid capacity checks',
  'Sentinel-2 vegetation health, heritage HPOZ, and underwriting comparisons',
];

const RouterWiredGisAgentAuthGate: React.FC<{
  reason: AuthGateReason;
  onSignInOverride?: () => void;
  onSignUpOverride?: () => void;
}> = ({ reason, onSignInOverride, onSignUpOverride }) => {
  const navigate = useNavigate();
  const location = useLocation();

  const handleSignIn = useCallback(() => {
    if (onSignInOverride) {
      onSignInOverride();
      return;
    }
    navigate(buildAuthRouteUrl('/sign-in', { returnTo: location }), {
      state: { from: location },
    });
  }, [location, navigate, onSignInOverride]);

  const handleSignUp = useCallback(() => {
    if (onSignUpOverride) {
      onSignUpOverride();
      return;
    }
    navigate(buildAuthRouteUrl('/sign-up', { returnTo: location }), {
      state: { from: location },
    });
  }, [location, navigate, onSignUpOverride]);

  return (
    <GisAgentAuthGateView
      reason={reason}
      onSignIn={handleSignIn}
      onSignUp={handleSignUp}
    />
  );
};

const GisAgentAuthGateView: React.FC<{
  reason: AuthGateReason;
  onSignIn: () => void;
  onSignUp: () => void;
}> = ({ reason, onSignIn, onSignUp }) => {
  const title =
    reason === 'session_expired'
      ? 'Sign in again to continue'
      : reason === 'forbidden'
        ? 'GIS Agent access required'
        : 'GIS Spatial Agent';

  const description =
    reason === 'session_expired'
      ? 'Your session has expired. Sign in to run autonomous spatial analysis and return to your current map view.'
      : reason === 'forbidden'
        ? 'Your current session does not have permission to run spatial agent queries. Sign in with an authorized account to continue.'
        : 'Sign in to run autonomous Cape Town spatial due diligence, flood screening, and underwriting workflows directly on this map.';

  return (
    <div className="space-y-3 min-w-0">
      <ProgressiveAuthGateCard
        title={title}
        description={description}
        teaserMetrics={GUEST_PREVIEW_METRICS}
        onSignIn={onSignIn}
        onSignUp={onSignUp}
        compact
        testId="gis-agent-auth-gate"
      />
      <div className="rounded-xl border border-surface-200 bg-surface-100/50 p-3 space-y-2">
        <p className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary">
          What GIS Agent unlocks
        </p>
        <ul className="space-y-1.5 text-[11px] text-fg-secondary leading-relaxed">
          {GUEST_CAPABILITY_HIGHLIGHTS.map((item) => (
            <li key={item} className="flex items-start gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-primary-500 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};

function formatErrorMessage(message: string): string {
  const trimmed = message.trim();
  if (!trimmed) return 'Error: Spatial analysis failed.';
  return /^error:/i.test(trimmed) ? trimmed : `Error: ${trimmed}`;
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
  'Active BDM & LUM development pipeline within 250m',
  'Electrical grid capacity & 132kV substation MVA here',
  'Sentinel-2 NDVI & burn scar NBR vegetation health check',
  'Heritage HPOZ & Section 34 check at current center',
  '500m buffer around Cape Town Station with land parcels',
  'Comparable parcels and zoning near 18.4241, -33.9249',
  'Estimate indicative property valuation at current center',
  'Evaluate site assembly bulk lift for GR4 rezoning here',
  'Compare nearby parcels with MCDA underwriting ranking',
  'Simulate SARS Section 13quad UDZ tax savings for R15m refurbishment',
];

const GUEST_PREVIEW_METRICS: ProgressiveAuthGateMetric[] = [
  { label: 'Presets', value: `${PRESET_QUERIES.length} workflows`, tone: 'info' },
  { label: 'Evidence', value: 'Tier 0–2', tone: 'success' },
];

interface MdastNode {
  type: string;
  value?: string;
  children?: MdastNode[];
  align?: Array<'left' | 'right' | 'center' | null>;
}

function collectNodePlainText(node: MdastNode): string {
  if (typeof node.value === 'string') return node.value;
  if (Array.isArray(node.children)) {
    return node.children.map(collectNodePlainText).join('');
  }
  return '';
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function parseTableDelimiterRow(
  line: string
): Array<'left' | 'right' | 'center' | null> | null {
  if (!line.includes('|')) return null;
  const cells = splitTableRow(line);
  if (cells.length === 0) return null;
  const align: Array<'left' | 'right' | 'center' | null> = [];
  for (const cell of cells) {
    if (!/^:?-{3,}:?$/.test(cell)) return null;
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) align.push('center');
    else if (right) align.push('right');
    else if (left) align.push('left');
    else align.push(null);
  }
  return align;
}

/**
 * Lightweight, zero-dependency remark plugin that converts GFM pipe-table
 * paragraphs into standard mdast table nodes without enabling raw HTML.
 */
function remarkSafePipeTables() {
  return (tree: MdastNode) => {
    if (!Array.isArray(tree.children)) return;
    tree.children = tree.children.map((node) => {
      if (node.type !== 'paragraph') return node;
      const rawText = collectNodePlainText(node);
      const lines = rawText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      if (lines.length < 2) return node;
      if (!lines[0].includes('|')) return node;

      const align = parseTableDelimiterRow(lines[1]);
      if (!align) return node;

      const headerCells = splitTableRow(lines[0]);
      if (headerCells.length !== align.length) return node;

      const bodyLines = lines.slice(2);
      if (bodyLines.some((line) => !line.includes('|'))) return node;

      const makeRow = (cells: string[]): MdastNode => ({
        type: 'tableRow',
        children: align.map((_, idx) => ({
          type: 'tableCell',
          children: [{ type: 'text', value: cells[idx] ?? '' }],
        })),
      });

      return {
        type: 'table',
        align,
        children: [
          makeRow(headerCells),
          ...bodyLines.map((line) => makeRow(splitTableRow(line))),
        ],
      };
    });
  };
}

const ANSWER_MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => (
    <h3 className="text-sm font-bold text-fg-primary mt-2.5 mb-1 first:mt-0">
      {children}
    </h3>
  ),
  h2: ({ children }) => (
    <h3 className="text-xs font-bold text-fg-primary mt-2.5 mb-1 first:mt-0">
      {children}
    </h3>
  ),
  h3: ({ children }) => (
    <h4 className="text-xs font-semibold text-fg-primary mt-2 mb-1 first:mt-0">
      {children}
    </h4>
  ),
  p: ({ children }) => <p className="my-1.5 leading-relaxed">{children}</p>,
  ul: ({ children }) => (
    <ul className="my-1.5 pl-4 list-disc space-y-1">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="my-1.5 pl-4 list-decimal space-y-1">{children}</ol>
  ),
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  strong: ({ children }) => (
    <strong className="font-semibold text-fg-primary">{children}</strong>
  ),
  code: ({ children }) => (
    <code className="font-mono text-[11px] px-1 py-0.5 rounded bg-muted border border-border-default">
      {children}
    </code>
  ),
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto rounded-lg border border-border-default bg-canvas">
      <table
        aria-label="Synthesized analysis table"
        className="w-full border-collapse text-[11px]"
      >
        {children}
      </table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="bg-muted text-fg-secondary border-b border-border-default">
      {children}
    </thead>
  ),
  tbody: ({ children }) => (
    <tbody className="divide-y divide-border-default">{children}</tbody>
  ),
  th: ({ children }) => (
    <th scope="col" className="text-left font-semibold px-2 py-1.5">
      {children}
    </th>
  ),
  td: ({ children }) => <td className="px-2 py-1.5">{children}</td>,
};

export const UnifiedIntelligenceRail: React.FC<UnifiedIntelligenceRailProps> = ({
  isOpen,
  onClose,
  viewportCenter,
  corridorCoordinates,
  corridorHalfWidthMeters,
  onSaveToWorkspace,
  initialQuery,
  embedded = true,
  onSignIn,
  onSignUp,
}) => {
  const authCtx = useOptionalAuth();
  const inRouter = useInRouterContext();
  const isGuest = authCtx !== null && !authCtx.user;
  const authUid = authCtx?.user?.uid ?? null;

  const [query, setQuery] = useState(initialQuery || '');
  const [runStatus, setRunStatus] = useState<RunStatus>('idle');
  const [currentPlan, setCurrentPlan] = useState<AgentPlan | null>(null);
  const [steps, setSteps] = useState<UiStep[]>([]);
  const [evidenceList, setEvidenceList] = useState<EvidenceItem[]>([]);
  const [toolCards, setToolCards] = useState<AgentToolCardEntry[]>([]);
  const [finalAnswer, setFinalAnswer] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [cancelNotice, setCancelNotice] = useState<string | null>(null);
  const [authGateOverride, setAuthGateOverride] = useState<'session_expired' | 'forbidden' | null>(null);
  const [connectionNotice, setConnectionNotice] = useState<string | null>(null);
  const isRunning = runStatus === 'running';
  const activeAuthGateReason: AuthGateReason | null = isGuest
    ? 'guest'
    : authGateOverride;
  // Replay/resume bookkeeping.
  //
  // The server's ring buffer (/api/agent/stream) is keyed by the runId we supply
  // in the request body, which the server echoes back as its buffer key.
  // Kept in refs, not state: they change on every streamed event and must not
  // re-render the panel.
  const resumeRunIdRef = useRef<string | null>(null);
  const lastEventIdRef = useRef(-1);
  const resumeQueryRef = useRef<string | null>(null);
  const lastSubmittedQueryRef = useRef<string>('');
  const resumeViewportCenterRef = useRef<[number, number] | undefined>(undefined);
  const collectedFeaturesRef = useRef<Feature[]>([]);
  const runGenerationRef = useRef(0);
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    steps: true,
    evidence: true,
    answer: true,
  });

  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (authUid) {
      setAuthGateOverride(null);
    }
  }, [authUid]);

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
    setRunError(null);
    setFinalAnswer(null);
    setCancelNotice('Agent run canceled by user.');
    setRunStatus('canceled');

    if (runIdToCancel && !isGuest) {
      void fetch('/api/agent/stream/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId: runIdToCancel }),
      }).catch(() => {
        // Ignore network failure during best-effort server cancel notification
      });
    }
  }, [clearResumeState, isGuest]);

  const executeQuery = useCallback(
    async (queryText: string, options?: { resume?: boolean }) => {
      if (isGuest || authGateOverride !== null) {
        return;
      }
      const trimmed = queryText.trim();
      if (!trimmed || runStatus === 'running') return;

      lastSubmittedQueryRef.current = trimmed;

      const canResume =
        Boolean(options?.resume) &&
        runStatus === 'interrupted' &&
        resumeRunIdRef.current !== null &&
        resumeQueryRef.current === trimmed &&
        viewportCentersMatch(resumeViewportCenterRef.current, viewportCenter);

      const generation = runGenerationRef.current + 1;
      runGenerationRef.current = generation;

      setRunStatus('running');
      setConnectionNotice(null);
      setRunError(null);
      setCancelNotice(null);

      if (!canResume) {
        setCurrentPlan(null);
        setSteps([]);
        setEvidenceList([]);
        setToolCards([]);
        setFinalAnswer(null);
        clearScratchpad();
        collectedFeaturesRef.current = [];
        resumeRunIdRef.current = crypto.randomUUID();
        lastEventIdRef.current = -1;
        resumeQueryRef.current = trimmed;
        resumeViewportCenterRef.current = viewportCenter
          ? [viewportCenter[0], viewportCenter[1]]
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
          center: viewportCenter
            ? { lng: viewportCenter[0], lat: viewportCenter[1] }
            : undefined,
          // Fresh runs always mint a new runId with no lastEventId. Only an
          // explicit Resume after a mid-stream network interruption sends
          // mode: 'resume', the interrupted runId, and lastEventId (in the body,
          // not Last-Event-ID, because CORS allowedHeaders omits that header).
          runId: resumeRunIdRef.current ?? undefined,
        };
        if (Array.isArray(corridorCoordinates) && corridorCoordinates.length >= 2) {
          requestPayload.corridorCoordinates = corridorCoordinates;
          if (
            typeof corridorHalfWidthMeters === 'number' &&
            Number.isFinite(corridorHalfWidthMeters) &&
            corridorHalfWidthMeters > 0
          ) {
            requestPayload.corridorHalfWidthMeters = corridorHalfWidthMeters;
          }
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

                // Extract normalized GeoJSON features and typed tool summary cards
                if (event.result?.content) {
                  const extractedCards = extractToolCardsFromContent(
                    event.stepId,
                    event.toolName,
                    event.result.content
                  );
                  for (const c of event.result.content) {
                    if (c.type === 'json' && c.data && typeof c.data === 'object') {
                      const extractedFeatures = extractGeoJsonFeaturesFromToolData(c.data, {
                        toolName: event.toolName,
                        stepId: event.stepId,
                      });
                      if (extractedFeatures.length > 0) {
                        collectedFeaturesRef.current.push(...extractedFeatures);
                      }
                    }
                  }
                  if (extractedCards.length > 0) {
                    setToolCards((prev) => mergeToolCards(prev, extractedCards));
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
                if (Array.isArray(event.result.stepResults)) {
                  const doneCards: AgentToolCardEntry[] = [];
                  for (const stepRes of event.result.stepResults) {
                    doneCards.push(
                      ...extractToolCardsFromContent(
                        stepRes.stepId,
                        stepRes.toolName,
                        stepRes.result?.content
                      )
                    );
                  }
                  if (doneCards.length > 0) {
                    setToolCards((prev) => mergeToolCards(prev, doneCards));
                  }
                }
                clearResumeState();
                setRunStatus('completed');
              } else if (event.type === 'error') {
                terminalState = 'errored';
                setFinalAnswer(null);
                setRunError(formatErrorMessage(event.message));
                clearResumeState();
                setRunStatus('errored');
              } else if (event.type === 'session_status') {
                if (event.status === 'completed') {
                  terminalState = 'completed';
                  setFinalAnswer((prev) => prev || event.message);
                } else if (event.status === 'canceled') {
                  terminalState = 'canceled';
                  setFinalAnswer(null);
                  setCancelNotice(event.message || 'Agent run canceled.');
                } else {
                  terminalState = 'errored';
                  setFinalAnswer(null);
                  setRunError(formatErrorMessage(event.message));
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
          setFinalAnswer(null);
          setRunError(null);
          setCancelNotice('Agent run canceled by user.');
          setRunStatus('canceled');
        } else if (err instanceof HttpResponseError) {
          terminalState = 'errored';
          clearResumeState();
          setFinalAnswer(null);
          if (err.status === 401 || err.status === 403) {
            setRunError(null);
            setAuthGateOverride(err.status === 401 ? 'session_expired' : 'forbidden');
          } else {
            setRunError(formatErrorMessage(err.message));
          }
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
      isGuest,
      authGateOverride,
      runStatus,
      viewportCenter,
      corridorCoordinates,
      corridorHalfWidthMeters,
      clearScratchpad,
      setScratchpadFeatures,
      clearResumeState,
    ]
  );

  const handleRetry = useCallback(() => {
    const targetQuery = lastSubmittedQueryRef.current || query;
    if (!targetQuery.trim()) return;
    setQuery(targetQuery);
    void executeQuery(targetQuery);
  }, [executeQuery, query]);

  const handleFallbackSignIn = useCallback(() => {
    if (onSignIn) {
      onSignIn();
      return;
    }
    const target = buildAuthRouteUrl('/sign-in', {
      returnTo:
        typeof window !== 'undefined'
          ? `${window.location.pathname}${window.location.search}${window.location.hash}`
          : '/app/map',
    });
    if (typeof window !== 'undefined') {
      window.location.assign(target);
    }
  }, [onSignIn]);

  const handleFallbackSignUp = useCallback(() => {
    if (onSignUp) {
      onSignUp();
      return;
    }
    const target = buildAuthRouteUrl('/sign-up', {
      returnTo:
        typeof window !== 'undefined'
          ? `${window.location.pathname}${window.location.search}${window.location.hash}`
          : '/app/map',
    });
    if (typeof window !== 'undefined') {
      window.location.assign(target);
    }
  }, [onSignUp]);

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

  const hasCompletedAnswer = runStatus === 'completed' && Boolean(finalAnswer && finalAnswer.trim());

  return (
    <aside
      aria-label="Unified Intelligence Rail"
      data-run-status={runStatus}
      className={cn(
        'w-full h-full min-w-0 bg-surface-50 flex flex-col overflow-hidden pointer-events-auto select-text'
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-b border-surface-200 shrink-0 bg-surface-100/70">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1.5 rounded-lg bg-primary-500/10 text-primary-600 dark:text-primary-400 shrink-0">
            <Bot className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xs font-bold text-surface-900 leading-tight truncate">
              Unified Intelligence Rail
            </h2>
            <p className="text-[11px] text-fg-secondary truncate">
              Autonomous Spatial GIS & Evidence Guardian
            </p>
          </div>
        </div>
        {!embedded && (
          <div className="flex items-center gap-1 shrink-0">
            <IconButton
              type="button"
              size="compact"
              icon={X}
              label="Close Intelligence Rail"
              title="Close Intelligence Rail"
              onClick={onClose}
              className="text-fg-secondary hover:text-surface-700 rounded-lg hover:bg-surface-200/60"
            />
          </div>
        )}
      </div>

      {/* Query Bar (hidden when guest or auth-gated) */}
      {!activeAuthGateReason && (
        <div className="p-3 border-b border-surface-200 shrink-0 space-y-2.5">
          <div className="flex items-center gap-1.5 min-w-0">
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
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar min-w-0">
            <span className="text-[10px] uppercase tracking-wider text-fg-secondary font-semibold shrink-0">
              Presets:
            </span>
            {PRESET_QUERIES.map((preset, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setQuery(preset);
                  void executeQuery(preset);
                }}
                disabled={isRunning}
                className="min-h-6 text-[11px] whitespace-nowrap px-2.5 py-1 rounded-full bg-surface-200/60 hover:bg-primary-50 dark:hover:bg-primary-950/40 text-surface-700 hover:text-primary-600 dark:hover:text-primary-400 border border-surface-300/40 transition-colors shrink-0 cursor-pointer"
              >
                {preset.split(' ').slice(0, 4).join(' ')}...
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Main Body: Scrollable Content */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-3 space-y-3 text-xs">
        {activeAuthGateReason ? (
          inRouter ? (
            <RouterWiredGisAgentAuthGate
              reason={activeAuthGateReason}
              onSignInOverride={onSignIn}
              onSignUpOverride={onSignUp}
            />
          ) : (
            <GisAgentAuthGateView
              reason={activeAuthGateReason}
              onSignIn={handleFallbackSignIn}
              onSignUp={handleFallbackSignUp}
            />
          )
        ) : (
          <>
            {runError && (
              <InlineAlert
                variant="error"
                title="Analysis Error"
                data-testid="gis-agent-error-alert"
              >
                <p className="break-words">{runError}</p>
                {(lastSubmittedQueryRef.current || query.trim()) && (
                  <div className="pt-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleRetry}
                      data-testid="gis-agent-retry-button"
                      className="min-h-[36px] text-xs font-semibold cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                      Retry
                    </Button>
                  </div>
                )}
              </InlineAlert>
            )}

            {runStatus === 'canceled' && cancelNotice && (
              <InlineAlert
                variant="info"
                title="Analysis Canceled"
                data-testid="gis-agent-canceled-alert"
              >
                <p>{cancelNotice}</p>
              </InlineAlert>
            )}

            {connectionNotice && (
              <InlineAlert variant="warning" title="Connection Interrupted">
                <p>{connectionNotice}</p>
              </InlineAlert>
            )}

        {currentPlan?.plannerFallback && (
          <InlineAlert variant="warning" title="Planner Fallback Active">
            <p>
              Standard rule-based planning was used because AI planning could not complete (
              {currentPlan.plannerFallback.code}): {currentPlan.plannerFallback.reason}
            </p>
          </InlineAlert>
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
                        <span className="font-semibold text-surface-900 font-mono text-[11px]">
                          {step.toolName}
                        </span>
                        {step.durationMs !== undefined && (
                          <span className="text-[10px] text-fg-secondary font-mono">
                            {step.durationMs}ms
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-fg-secondary mt-0.5">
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
                                'text-caption px-1.5 py-0 uppercase tracking-wider font-semibold',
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
                          <span className="text-[10px] text-fg-secondary font-mono">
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

                      <div className="flex items-center justify-between mt-2 pt-1.5 border-t border-surface-200/40 text-[10px] text-fg-secondary">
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

        {/* Structured Underwriting & Due-Diligence Tool Cards */}
        {toolCards.length > 0 && (
          <div data-testid="agent-tool-cards" className="space-y-3">
            {toolCards.map((cardEntry) => (
              <AgentToolCardRenderer key={cardEntry.key} entry={cardEntry} />
            ))}
          </div>
        )}

        {/* Final Synthesized Answer */}
        {hasCompletedAnswer && finalAnswer && (
          <div
            data-testid="gis-agent-synthesized-insight"
            className="border border-surface-200 rounded-xl overflow-hidden bg-surface-100/40"
          >
            <button
              type="button"
              onClick={() => toggleSection('answer')}
              aria-expanded={expandedSections.answer}
              aria-controls="intelligence-rail-answer-panel"
              className="w-full flex items-center justify-between px-3.5 py-2.5 bg-surface-100/80 text-surface-900 font-semibold"
            >
              <div className="flex items-center gap-2 min-w-0">
                <FileCheck className="w-4 h-4 text-state-success shrink-0" />
                <span className="truncate">Synthesized Spatial Insight</span>
              </div>
              {expandedSections.answer ? <ChevronUp className="w-4 h-4 shrink-0" /> : <ChevronDown className="w-4 h-4 shrink-0" />}
            </button>

            {expandedSections.answer && (
              <div
                id="intelligence-rail-answer-panel"
                className="p-3.5 text-fg-primary leading-relaxed text-xs font-sans markdown-body break-words"
              >
                <ReactMarkdown
                  remarkPlugins={[remarkSafePipeTables]}
                  components={ANSWER_MARKDOWN_COMPONENTS}
                >
                  {finalAnswer}
                </ReactMarkdown>
              </div>
            )}
          </div>
        )}

        {/* Empty State */}
        {!isRunning && steps.length === 0 && !runError && !cancelNotice && !hasCompletedAnswer && (
          <div className="text-center py-10 px-3 space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-surface-200/60 flex items-center justify-center mx-auto text-surface-400">
              <Sparkles className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-surface-900">
                Ready for Spatial Inquiry
              </h3>
              <p className="text-xs text-fg-secondary max-w-xs mx-auto mt-1">
                Enter an urban planning question, buffer inquiry, or vegetation index query to stream autonomous analysis.
              </p>
            </div>
          </div>
        )}
          </>
        )}
      </div>

      {/* Footer / Scratchpad Controls */}
      {!activeAuthGateReason && (
        <div className="p-2.5 border-t border-surface-200 shrink-0 bg-surface-100/50 flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1">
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
      )}
    </aside>
  );
};
