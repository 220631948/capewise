/**
 * ============================================================
 * FILE: src/components/area/AreaSpatialSummaryPanel.tsx
 * PURPOSE:
 *   Opt-in spatial summary panel for AreaDetailPage's Planning & Policy and
 *   Infrastructure & Services tabs. Calls POST /api/analytics/area-summary
 *   strictly on explicit user click using a validated EPSG:4326 suburb
 *   bounding box and renders BigQuery OpenStreetMap feature context, Gemini
 *   synthesis, provenance, and actionable error states.
 *
 * RESPONSIBILITIES:
 *   - Gate POST /api/analytics/area-summary behind an explicit user button
 *   - Disable generation and explain when suburb spatial bounds are unavailable
 *   - Render loading, success (summary + OSM counts + bbox + provenance), and
 *     actionable HTTP 400 / 401 / 403 / 429 / 503 / network error states
 *
 * ARCHITECTURE ROLE:
 *   Presentational + controlled panel rendered inside AreaDetailPage tabs;
 *   summary fetch state is owned by AreaDetailPage so Planning & Policy and
 *   Infrastructure & Services share one generated result per suburb.
 *
 * KEY ELEMENTS:
 *   - AreaSummaryResponseData
 *   - AreaSpatialSummaryState
 *   - AreaSpatialSummaryPanelProps
 *   - AreaSpatialSummaryPanel (named export)
 *   - mapAreaSummaryHttpError (exported helper for unit tests)
 *
 * DEPENDENCIES:
 *   - lucide-react (Sparkles, Loader2, RefreshCw, MapPin, BookOpen, Layers)
 *   - @/components/ui (Button)
 *   - @/components/ui/InlineAlert (InlineAlert)
 *   - @/utils/suburbLookup (SuburbBboxValidation)
 *
 * DATA FLOW:
 *   Input: areaName, tabContext, bboxValidation, state, onGenerate
 *   Output: Explicit Generate/Regenerate trigger and rendered spatial synthesis
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added guest-aware sign-in prompt gating for POST
 *     /api/analytics/area-summary with return-URL state preservation.
 *   - 2026-12-27: Created to replace static placeholders in Planning & Policy
 *     and Infrastructure & Services on AreaDetailPage.
 *
 * AI AGENT NOTES:
 *   - Never auto-trigger POST /api/analytics/area-summary on mount or tab change.
 *   - Use semantic surface-*, primary-*, and state-* tokens only.
 * ============================================================
 */

import React from 'react';
import { Link } from 'react-router';
import { BookOpen, Layers, Loader2, LogIn, MapPin, RefreshCw, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui';
import { InlineAlert } from '@/components/ui/InlineAlert';
import type { SuburbBboxValidation } from '@/utils/suburbLookup';

export interface AreaSummaryResponseData {
  summary: string;
  data: {
    bbox: [number, number, number, number];
    terrainStats?: {
      avgElevation?: number | string | null;
      maxSlope?: number | string | null;
      unitElevation?: string;
      unitSlope?: string;
      sampleCount?: number;
      provenance?: string;
    };
    bigquery?: string;
  };
  generatedAt: string;
}

export interface AreaSpatialSummaryState {
  isLoading: boolean;
  error: string | null;
  errorStatus: number | null;
  result: AreaSummaryResponseData | null;
}

export interface AreaSpatialSummaryPanelProps {
  areaName: string;
  tabContext: 'planning' | 'infrastructure';
  bboxValidation: SuburbBboxValidation;
  state: AreaSpatialSummaryState;
  onGenerate: () => void;
  isGuest?: boolean;
  signInState?: { from: unknown };
}

/**
 * Maps HTTP error responses from POST /api/analytics/area-summary into clear,
 * actionable user messages.
 */
export function mapAreaSummaryHttpError(
  status: number,
  payload: Record<string, unknown> | null,
): string {
  const serverMessage = typeof payload?.error === 'string' ? payload.error.trim() : '';

  if (status === 400) {
    return (
      serverMessage ||
      'The spatial bounding box for this suburb is invalid or too large for area summary analysis.'
    );
  }
  if (status === 401) {
    return 'Sign in to your workspace account to generate an on-demand spatial summary.';
  }
  if (status === 403) {
    return (
      serverMessage ||
      'An active workspace membership is required to generate an AI spatial summary.'
    );
  }
  if (status === 429) {
    return (
      serverMessage ||
      'Daily AI area summary quota has been reached for your workspace. Try again tomorrow or contact your workspace administrator.'
    );
  }
  if (status === 503) {
    return (
      serverMessage ||
      'The spatial summary service or quota check is temporarily unavailable. Please try again shortly.'
    );
  }
  return serverMessage || `Unable to generate area summary right now (HTTP ${status}).`;
}

export const AreaSpatialSummaryPanel: React.FC<AreaSpatialSummaryPanelProps> = ({
  areaName,
  tabContext,
  bboxValidation,
  state,
  onGenerate,
  isGuest = false,
  signInState,
}) => {
  const isPlanning = tabContext === 'planning';
  const heading = isPlanning ? 'Planning & Policy' : 'Infrastructure & Services';
  const subtitle = isPlanning
    ? `Request an on-demand spatial synthesis of OpenStreetMap land-use features and development context within ${areaName}'s verified boundary.`
    : `Request an on-demand summary of OpenStreetMap transport, civic, and infrastructure features within ${areaName}'s verified boundary.`;

  const canGenerate = !isGuest && bboxValidation.ok && !state.isLoading;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <h2 className="text-lg font-semibold text-surface-900 flex items-center gap-2">
            {isPlanning ? (
              <BookOpen className="w-5 h-5 text-primary-600" aria-hidden="true" />
            ) : (
              <Layers className="w-5 h-5 text-primary-600" aria-hidden="true" />
            )}
            <span>{heading}</span>
          </h2>
          <p className="text-sm text-surface-600">{subtitle}</p>
        </div>

        {isGuest ? (
          <Link
            to="/sign-in"
            state={signInState}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-primary-fill hover:bg-primary-fill-hover text-sm font-semibold text-fg-on-primary transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
          >
            <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Sign in to generate summary</span>
          </Link>
        ) : (
          <Button
            type="button"
            variant={state.result ? 'outline' : 'primary'}
            size="sm"
            className="min-h-[44px] shrink-0"
            onClick={onGenerate}
            disabled={!canGenerate}
          >
            {state.isLoading ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />
                Generating Summary...
              </>
            ) : state.result ? (
              <>
                <RefreshCw className="w-4 h-4 mr-2" aria-hidden="true" />
                Regenerate Area Summary
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4 mr-2" aria-hidden="true" />
                Generate Area Summary
              </>
            )}
          </Button>
        )}
      </div>

      {isGuest ? (
        <div
          role="region"
          aria-label="Sign in required for area summary"
          className="rounded-lg border border-primary-tint bg-primary-tint p-5 text-sm text-surface-700 space-y-3"
        >
          <p className="font-semibold text-surface-900">
            Sign in to run on-demand AI area summaries
          </p>
          <p className="text-surface-600">
            Public valuation roll statistics for {areaName} are open to view right now. Sign in or
            create an account to generate an AI spatial synthesis of nearby land-use and
            infrastructure features, and you will return directly to this suburb.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link
              to="/sign-in"
              state={signInState}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-primary-fill hover:bg-primary-fill-hover text-xs font-semibold text-fg-on-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
            >
              <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Sign in</span>
            </Link>
            <Link
              to="/sign-up"
              state={signInState}
              className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-lg border border-surface-300 bg-surface-50 hover:bg-surface-100 text-xs font-semibold text-surface-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
            >
              Create account
            </Link>
          </div>
        </div>
      ) : (
        <>
          {'reason' in bboxValidation && (
            <InlineAlert variant="warning" title="Spatial bounds unavailable">
              <p>{bboxValidation.reason}</p>
            </InlineAlert>
          )}

          {state.error && (
            <InlineAlert
              variant={state.errorStatus === 429 ? 'warning' : 'error'}
              title={
                state.errorStatus === 429
                  ? 'Workspace AI quota reached'
                  : state.errorStatus === 403 || state.errorStatus === 401
                    ? 'Workspace access required'
                    : 'Unable to generate area summary'
              }
            >
              <p>{state.error}</p>
            </InlineAlert>
          )}

          {state.result ? (
            <div className="space-y-4">
              <div className="rounded-lg border border-surface-200 bg-surface-100/60 p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-surface-900 flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-primary-600" aria-hidden="true" />
                    Geospatial Synthesis
                  </h3>
                  <span className="text-[11px] font-mono text-surface-500">
                    Generated {state.result.generatedAt.slice(0, 19).replace('T', ' ')} UTC
                  </span>
                </div>
                <p className="text-sm text-surface-800 whitespace-pre-line leading-relaxed">
                  {state.result.summary}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="rounded-lg border border-surface-200 bg-surface-50 p-4 space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-surface-500 block">
                    OpenStreetMap Features (BigQuery)
                  </span>
                  <p className="text-sm text-surface-900">
                    {state.result.data.bigquery || 'No OpenStreetMap feature summary returned.'}
                  </p>
                </div>

                <div className="rounded-lg border border-surface-200 bg-surface-50 p-4 space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-surface-500 flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-surface-400" aria-hidden="true" />
                    Analysis Bounding Box (EPSG:4326)
                  </span>
                  <p className="text-xs font-mono text-surface-800">
                    [{state.result.data.bbox.map((n) => Number(n).toFixed(4)).join(', ')}]
                  </p>
                  {state.result.data.terrainStats &&
                    state.result.data.terrainStats.avgElevation != null && (
                      <p className="text-xs text-surface-600 pt-1 font-mono">
                        Terrain:{' '}
                        {typeof state.result.data.terrainStats.avgElevation === 'number'
                          ? `${state.result.data.terrainStats.avgElevation.toFixed(1)} ${state.result.data.terrainStats.unitElevation ?? 'm'} avg elevation`
                          : state.result.data.terrainStats.avgElevation}
                        {typeof state.result.data.terrainStats.maxSlope === 'number'
                          ? ` · ${state.result.data.terrainStats.maxSlope.toFixed(1)}° max slope`
                          : ''}
                      </p>
                    )}
                </div>
              </div>

              <p className="text-xs text-surface-500 border-t border-surface-200 pt-3">
                Provenance: On-demand BigQuery OpenStreetMap public dataset query and Gemini synthesis
                scoped to the verified suburb bounding box. Verify formal zoning overlays with the City
                of Cape Town Land Use Management office.
              </p>
            </div>
          ) : (
            bboxValidation.ok &&
            !state.isLoading && (
              <div className="rounded-lg border border-dashed border-surface-300 bg-surface-100/40 p-5 text-sm text-surface-600 space-y-1.5">
                <p className="font-medium text-surface-800">On-demand spatial summary ready</p>
                <p>
                  Click <strong>Generate Area Summary</strong> to query OpenStreetMap infrastructure
                  counts and generate an AI geospatial summary for {areaName}. Summaries run only when
                  requested so page loads never consume workspace AI quota automatically.
                </p>
                <p className="text-xs font-mono text-surface-500 pt-1">
                  Bounds (EPSG:4326): [{bboxValidation.bbox.map((n) => n.toFixed(4)).join(', ')}]
                </p>
              </div>
            )
          )}
        </>
      )}
    </div>
  );
};
