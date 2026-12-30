/**
 * ============================================================
 * FILE: src/components/ai/GisAgentPanel.tsx
 * PURPOSE:
 *   AI agent side panel that accepts a natural-language GIS request,
 *   submits it to the `/api/gisAgent` backend, polls the resulting
 *   Firestore `gis_reports` document, and lets the user apply the
 *   inferred map action (buffer, highlight coordinate, load layers).
 *
 * RESPONSIBILITIES:
 *   - POSTs `{ query, userId: profile?.uid, phase }` to `/api/gisAgent`
 *     and queues a pending report entry.
 *   - Polls `gis_reports/{id}` every 3s for status/result/action metadata.
 *   - Dispatches window CustomEvents `gis:buffer`, `gis:highlight`, and
 *     `gis:layers` so the map layer can execute the action.
 *
 * ARCHITECTURE ROLE:
 *   Consumed as a docked panel in the map workspace; the dispatch side of
 *   the agent↔map contract driven by window events.
 *
 * KEY ELEMENTS:
 *   - `GisReport` (interface) — status, phase, `actionType:
 *     'buffer' | 'highlight_coordinate' | 'data_retrieval' | 'none'`,
 *     coordinates, radiusInMeters, suggestedLayers.
 *   - `GisAgentPanel` — React.FC<GisAgentPanelProps> (named export);
 *     props `className?`, `onClose?`. Internals: `runAgent`,
 *     `executeMapAction`.
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Bot, Play, Loader2, FileText, CheckCircle2,
 *     AlertTriangle, Sparkles, MapPin), Button/Card/Badge, `cn`
 *   - `useProfile` from '@/contexts/useProfile'
 *   - firebase/firestore (collection, getDocs) via dynamic imports
 *
 * DATA FLOW:
 *   Input:
 *     Query text; `profile.uid`; phase string.
 *   Output:
 *     POST /api/gisAgent; Firestore `gis_reports` polling; window
 *     CustomEvents for map actions (coordinates as `{ lat, lng }`).
 *
 * CHANGE NOTES:
 *   - 2026-09-10 (Boost P0): Added capewise:gis-agent:query event listener for 1-click parcel
 *     prompt injection from RightDetailDrawer and map inspection panels.
 *   - A local `X` SVG is defined at the file bottom because `X` is NOT
 *     imported from lucide-react; replacing it with the import is safe.
 *   - Polling interval resets whenever the reports list changes.
 *   - 2026-09-04 UI/UX: phase steppers + overlay CTA meet 44px; status
 *     badges/meta/action copy minimum 11px.
 *   - 2026-12-25: Verified HTTP response status in runAgent with inline error
 *     recovery guidance, stabilized polling interval across report updates,
 *     and added bounded polling timeout and consecutive error limits.
 *
 * AI AGENT NOTES:
 *   - Guard on `actionType`/`coordinates` before dispatching events;
 *     backend results are untrusted.
 *   - Keep lat/lng ordering consistent with the spatial invariants.
 * ============================================================
 */

import React, { useState, useEffect, useRef } from 'react';
import { Bot, Play, Loader2, FileText, CheckCircle2, Sparkles, MapPin, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { ToggleButton, ToggleGroup } from '@/components/ui';
import { cn } from '@/lib/utils';
import { useProfile } from '@/contexts/useProfile';
import {
  isCoctMunicipalRatesPayload,
  type CoctMunicipalRatesPayload,
} from '@/agent-core/tools/coctMunicipalRates';
import { MunicipalRatesCard } from '@/components/agent/MunicipalRatesCard';

export const DEFAULT_GIS_POLL_INTERVAL_MS = 3000;
export const DEFAULT_GIS_POLL_TIMEOUT_MS = 120_000;
export const DEFAULT_GIS_MAX_POLL_ERRORS = 5;

export interface GisAgentPanelProps {
  className?: string;
  onClose?: () => void;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
  maxPollDurationMs?: number;
  maxPollErrors?: number;
  fetchReportStatus?: (reportKey: string) => Promise<Partial<GisReport> | null>;
}

export const GIS_AGENT_POLL_INTERVAL_MS = DEFAULT_GIS_POLL_INTERVAL_MS;
export const GIS_AGENT_MAX_POLL_DURATION_MS = DEFAULT_GIS_POLL_TIMEOUT_MS;
export const GIS_AGENT_MAX_POLL_FAILURES = DEFAULT_GIS_MAX_POLL_ERRORS;

interface GisReport {
  id: string;
  status: 'pending' | 'processing' | 'complete' | 'error';
  query: string;
  phase: number;
  result?: string;
  error?: string;
  actionType?: 'buffer' | 'highlight_coordinate' | 'data_retrieval' | 'none';
  locationName?: string;
  coordinates?: { lat: number; lng: number };
  radiusInMeters?: number;
  suggestedLayers?: string[];
  ratesData?: CoctMunicipalRatesPayload;
}

async function defaultFetchReportStatus(reportKey: string): Promise<Partial<GisReport> | null> {
  const firestore = await import('firebase/firestore');
  const db = firestore.getFirestore();
  const docRef = firestore.doc(db, 'gis_reports', reportKey);
  const snap = await firestore.getDoc(docRef);
  if (!snap.exists()) return null;
  const data = snap.data();
  const reportPatch: Partial<GisReport> = {
    status: data.status,
    result: data.result,
    error: data.error,
    actionType: data.actionType,
    locationName: data.locationName,
    coordinates: data.coordinates,
    radiusInMeters: data.radiusInMeters,
    suggestedLayers: data.suggestedLayers,
  };
  if (isCoctMunicipalRatesPayload(data.ratesData)) {
    reportPatch.ratesData = data.ratesData;
  }
  return reportPatch;
}

export const GisAgentPanel: React.FC<GisAgentPanelProps> = ({
  className,
  onClose,
  pollIntervalMs = DEFAULT_GIS_POLL_INTERVAL_MS,
  pollTimeoutMs = DEFAULT_GIS_POLL_TIMEOUT_MS,
  maxPollDurationMs,
  maxPollErrors = DEFAULT_GIS_MAX_POLL_ERRORS,
  fetchReportStatus = defaultFetchReportStatus,
}) => {
  const effectivePollTimeoutMs = maxPollDurationMs ?? pollTimeoutMs;
  const { profile } = useProfile();
  const [query, setQuery] = useState('');
  const [phase, setPhase] = useState(1);
  const [isProcessing, setIsProcessing] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [reports, setReports] = useState<GisReport[]>([]);
  const reportsRef = useRef<GisReport[]>(reports);
  reportsRef.current = reports;
  const pollMetaRef = useRef<Map<string, { startedAt: number; consecutiveErrors: number }>>(
    new Map()
  );
  const fetchReportStatusRef = useRef(fetchReportStatus);
  fetchReportStatusRef.current = fetchReportStatus;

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

  const runAgent = async () => {
    const trimmed = query.trim();
    if (!trimmed || isProcessing) return;

    setIsProcessing(true);
    setSubmitError(null);
    try {
      const response = await fetch('/api/gisAgent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: trimmed,
          userId: profile?.uid,
          phase,
        }),
      });

      let data: Record<string, unknown> | null = null;
      try {
        data = (await response.json()) as Record<string, unknown>;
      } catch {
        data = null;
      }

      if (!response.ok) {
        const detail =
          (typeof data?.error === 'string' && data.error) ||
          (typeof data?.message === 'string' && data.message) ||
          response.statusText ||
          'Request rejected';
        setSubmitError(
          `Failed to start GIS agent (${response.status}): ${detail}. Please retry or refine your query.`
        );
        return;
      }

      const reportKey = typeof data?.reportId === 'string' ? data.reportId : '';
      if (!reportKey) {
        setSubmitError('GIS agent did not return a report identifier. Please retry your request.');
        return;
      }

      pollMetaRef.current.set(reportKey, {
        startedAt: Date.now(),
        consecutiveErrors: 0,
      });
      setReports((prev) => [
        {
          id: reportKey,
          status: 'pending',
          query: trimmed,
          phase,
        },
        ...prev,
      ]);
      setQuery('');
    } catch (e) {
      console.error('Agent execution failed', e);
      const message = e instanceof Error ? e.message : 'Unable to submit GIS agent request.';
      setSubmitError(
        `Unable to reach the GIS agent service (${message}). Check your connection and retry.`
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const executeMapAction = (report: GisReport) => {
    if (!report.actionType || report.actionType === 'none') return;
    
    if (report.actionType === 'buffer' && report.coordinates) {
      const { lat, lng } = report.coordinates;
      const radius = report.radiusInMeters || 500;
      
      const event = new CustomEvent('gis:buffer', {
        detail: { lat, lng, radius, label: report.locationName || 'Agent Circular Area' }
      });
      window.dispatchEvent(event);
    } else if (report.actionType === 'highlight_coordinate' && report.coordinates) {
      const { lat, lng } = report.coordinates;
      const event = new CustomEvent('gis:highlight', {
        detail: { lat, lng, label: report.locationName || 'Agent Marker' }
      });
      window.dispatchEvent(event);
    } else if (report.actionType === 'data_retrieval') {
      const event = new CustomEvent('gis:layers', {
        detail: { layers: report.suggestedLayers || [] }
      });
      window.dispatchEvent(event);
    }
  };

  const hasPendingReports = reports.some(
    (r) => r.status === 'pending' || r.status === 'processing'
  );

  // Bounded polling for report status without recreating the interval on every state update.
  useEffect(() => {
    if (!hasPendingReports) return;

    let cancelled = false;
    let inFlight = false;

    const pollOnce = async () => {
      if (inFlight || cancelled) return;
      inFlight = true;

      try {
        const snapshot = reportsRef.current.filter(
          (r) => r.status === 'pending' || r.status === 'processing'
        );
        if (snapshot.length === 0) return;

        const updates = new Map<string, Partial<GisReport>>();

        await Promise.all(
          snapshot.map(async (r) => {
            const now = Date.now();
            const meta = pollMetaRef.current.get(r.id) ?? {
              startedAt: now,
              consecutiveErrors: 0,
            };
            pollMetaRef.current.set(r.id, meta);

            if (now - meta.startedAt >= effectivePollTimeoutMs) {
              pollMetaRef.current.delete(r.id);
              updates.set(r.id, {
                status: 'error',
                error: 'Analysis timed out while waiting for results. Please try again.',
              });
              return;
            }

            try {
              const data = await fetchReportStatusRef.current(r.id);
              meta.consecutiveErrors = 0;

              if (data) {
                const nextStatus = data.status ?? r.status;
                if (nextStatus === 'complete' || nextStatus === 'error') {
                  pollMetaRef.current.delete(r.id);
                }
                updates.set(r.id, data);
              } else if (Date.now() - meta.startedAt >= effectivePollTimeoutMs) {
                pollMetaRef.current.delete(r.id);
                updates.set(r.id, {
                  status: 'error',
                  error: 'Analysis timed out while waiting for results. Please try again.',
                });
              }
            } catch (e) {
              console.warn('Poll error', e);
              meta.consecutiveErrors += 1;
              if (meta.consecutiveErrors >= maxPollErrors) {
                pollMetaRef.current.delete(r.id);
                updates.set(r.id, {
                  status: 'error',
                  error: 'Stopped polling after repeated connection errors. Please try again.',
                });
              }
            }
          })
        );

        if (!cancelled && updates.size > 0) {
          reportsRef.current = reportsRef.current.map((item) => {
            const patch = updates.get(item.id);
            return patch ? { ...item, ...patch } : item;
          });
          setReports((prev) =>
            prev.map((item) => {
              const patch = updates.get(item.id);
              return patch ? { ...item, ...patch } : item;
            })
          );
        }
      } finally {
        inFlight = false;
      }
    };

    const interval = setInterval(() => {
      void pollOnce();
    }, pollIntervalMs);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [hasPendingReports, pollIntervalMs, effectivePollTimeoutMs, maxPollErrors]);

  return (
    <div className={cn("flex flex-col h-full bg-surface-50 border-l border-surface-200 z-30 shadow-2xl", className)}>
      <div className="p-4 border-b border-surface-100 flex items-center justify-between bg-surface-50">
        <div className="flex items-center gap-2">
          <Bot className="w-5 h-5 text-primary-600" />
          <h2 className="text-sm font-bold text-surface-900">GIS Agent Studio</h2>
        </div>
        <IconButton
          type="button"
          variant="ghost"
          size="sm"
          icon={X}
          label="Close GIS Agent Studio"
          onClick={onClose}
          className="text-surface-400"
        />
      </div>

      <div className="p-4 space-y-4 border-b border-surface-100">
        <div className="space-y-2">
          <label htmlFor="gis-agent-strategic-query" className="text-[10px] font-bold uppercase tracking-widest text-surface-400">Strategic Query</label>
          <textarea 
            id="gis-agent-strategic-query"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="e.g. Highlight Cape Town Station and perform a 500m buffer suitability analysis..."
            className="w-full text-xs p-3 rounded-lg border border-border-control focus:ring-2 focus:ring-primary-500/50 min-h-[80px] resize-none"
          />
        </div>

        <div className="flex items-center justify-between">
          <ToggleGroup label="Agent phase" className="flex gap-1">
            {[1, 2, 3].map(p => (
              <ToggleButton
                key={p}
                pressed={phase === p}
                onClick={() => setPhase(p)}
                className={cn(
                  "min-h-[44px] min-w-[44px] rounded flex items-center justify-center text-xs font-bold border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                  phase === p ? "bg-primary-600 border-primary-700 text-white" : "bg-surface-50 border-surface-200 text-surface-500 hover:border-surface-300"
                )}
              >
                P{p}
              </ToggleButton>
            ))}
          </ToggleGroup>
          <Button size="sm" onClick={runAgent} disabled={!query.trim() || isProcessing} className="gap-2">
            {isProcessing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
            Execute
          </Button>
        </div>

        {submitError && (
          <InlineAlert variant="error" className="p-2.5 text-xs">
            <p>{submitError}</p>
          </InlineAlert>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-surface-50/50">
        <h3 className="text-[10px] font-bold uppercase tracking-widest text-surface-400 mb-2">Process History</h3>
        
        {reports.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <FileText className="w-10 h-10 text-surface-200 mb-2" />
            <p className="text-xs text-surface-400 text-center max-w-[240px]">
              Type a prompt above (e.g. <i>"Analyze Groote Schuur Hospital with a 1000m radius buffer"</i>) to trigger the AI spatial loop.
            </p>
          </div>
        ) : (
          reports.map(report => (
            <Card key={report.id} className="p-3 border-surface-200 shadow-sm hover:shadow-md transition-shadow">
              <div className="flex items-start justify-between mb-2">
                <Badge variant={
                  report.status === 'complete' ? 'success' : 
                  report.status === 'error' ? 'destructive' : 'secondary'
                } className="text-[11px] h-4">
                  {report.status.toUpperCase()}
                </Badge>
                <span className="text-[11px] font-mono text-surface-400 font-medium">Phase {report.phase} • {report.id.slice(0, 8)}</span>
              </div>
              
              <p className="text-xs font-semibold text-surface-900 mb-2 line-clamp-2">{report.query}</p>
              
              {report.status === 'complete' && (report.result || report.ratesData) && (
                <div className="mt-3 p-3 bg-state-success-bg rounded border border-state-success-border space-y-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-state-success">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Spatial Briefing Synthesized
                  </div>
                  {report.ratesData && (
                    <MunicipalRatesCard payload={report.ratesData} />
                  )}
                  {report.result && (
                    <p className="text-[11px] text-state-success leading-relaxed font-sans whitespace-pre-line">
                      {report.result}
                    </p>
                  )}

                  {/* Dynamic Action Trigger Banner */}
                  {report.actionType && report.actionType !== 'none' && (
                    <div className="pt-2.5 border-t border-state-success-border">
                      <div className="flex items-start gap-1.5 p-2 bg-primary-50 border border-primary-100 rounded-lg">
                        <Sparkles className="w-4 h-4 text-primary-600 mt-0.5 shrink-0" />
                        <div className="space-y-1">
                          <p className="text-[10px] font-bold text-primary-950">Inferred Spatial Action</p>
                          <p className="text-[11px] text-primary-700 leading-snug">
                            {report.actionType === 'buffer' && report.coordinates && (
                              <>Create circular <b>{report.radiusInMeters}m suitability buffer</b> around <b>{report.locationName}</b> [{-report.coordinates.lat.toFixed(4)}, {report.coordinates.lng.toFixed(4)}]</>
                            )}
                            {report.actionType === 'highlight_coordinate' && report.coordinates && (
                              <>Locate and <b>highlight coordinate</b> of <b>{report.locationName}</b> [{-report.coordinates.lat.toFixed(4)}, {report.coordinates.lng.toFixed(4)}]</>
                            )}
                            {report.actionType === 'data_retrieval' && (
                              <>Load spatial layers: <b>{report.suggestedLayers?.join(', ') || 'Map Indicators'}</b></>
                            )}
                          </p>
                          <Button 
                            id={`apply-action-btn-${report.id}`}
                            size="sm" 
                            onClick={() => executeMapAction(report)} 
                            className="bg-primary-600 hover:bg-primary-700 text-white font-semibold text-xs tracking-wide uppercase px-2 py-1 min-h-[44px] rounded flex items-center gap-1 mt-1.5 font-sans"
                          >
                            <MapPin className="w-2.5 h-2.5" /> Overlay On Interactive Map
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {report.status === 'error' && (
                <InlineAlert variant="error" className="mt-3 p-2 rounded items-center gap-2 text-[10px]">
                  <p>{report.error || 'System Failure'}</p>
                </InlineAlert>
              )}

              {report.status === 'processing' && (
                <div className="mt-3 flex items-center gap-2 py-2">
                  <Loader2 className="w-3 h-3 animate-spin text-primary-600" />
                  <p className="text-[10px] text-surface-500 italic font-medium">GIS Intelligent Agent is calculating spatial suitability and coordinate matrix...</p>
                </div>
              )}
            </Card>
          ))
        )}
      </div>
    </div>
  );
};
