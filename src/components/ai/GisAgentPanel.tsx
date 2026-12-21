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
 *
 * AI AGENT NOTES:
 *   - Guard on `actionType`/`coordinates` before dispatching events;
 *     backend results are untrusted.
 *   - Keep lat/lng ordering consistent with the spatial invariants.
 * ============================================================
 */

import React, { useState, useEffect } from 'react';
import {
  Bot,
  Play,
  Loader2,
  FileText,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  MapPin,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/lib/utils';
import { useProfile } from '@/contexts/useProfile';

interface GisAgentPanelProps {
  className?: string;
  onClose?: () => void;
}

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
}

export const GisAgentPanel: React.FC<GisAgentPanelProps> = ({ className, onClose }) => {
  const { profile } = useProfile();
  const [query, setQuery] = useState('');
  const [phase, setPhase] = useState(1);
  const [isProcessing, setIsProcessing] = useState(false);
  const [reports, setReports] = useState<GisReport[]>([]);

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
    if (!query.trim() || isProcessing) return;

    setIsProcessing(true);
    try {
      const response = await fetch('/api/gisAgent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query,
          userId: profile?.uid,
          phase,
        }),
      });
      const data = await response.json();
      if (data.reportId) {
        setReports((prev) => [
          {
            id: data.reportId,
            status: 'pending',
            query,
            phase,
          },
          ...prev,
        ]);
        setQuery('');
      }
    } catch (e) {
      console.error('Agent execution failed', e);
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
        detail: { lat, lng, radius, label: report.locationName || 'Agent Circular Area' },
      });
      window.dispatchEvent(event);
    } else if (report.actionType === 'highlight_coordinate' && report.coordinates) {
      const { lat, lng } = report.coordinates;
      const event = new CustomEvent('gis:highlight', {
        detail: { lat, lng, label: report.locationName || 'Agent Marker' },
      });
      window.dispatchEvent(event);
    } else if (report.actionType === 'data_retrieval') {
      const event = new CustomEvent('gis:layers', {
        detail: { layers: report.suggestedLayers || [] },
      });
      window.dispatchEvent(event);
    }
  };

  // Poll for report status (simulated real-time)
  useEffect(() => {
    const pendingReports = reports.filter(
      (r) => r.status === 'pending' || r.status === 'processing'
    );
    if (pendingReports.length === 0) return;

    const interval = setInterval(async () => {
      const db = (await import('firebase/firestore')).getFirestore();
      const { doc, getDoc } = await import('firebase/firestore');

      const updatedReports = await Promise.all(
        reports.map(async (r) => {
          if (r.status === 'complete' || r.status === 'error') return r;

          try {
            const docRef = doc(db, 'gis_reports', r.id);
            const snap = await getDoc(docRef);
            if (snap.exists()) {
              const data = snap.data();
              return {
                ...r,
                status: data.status,
                result: data.result,
                error: data.error,
                actionType: data.actionType,
                locationName: data.locationName,
                coordinates: data.coordinates,
                radiusInMeters: data.radiusInMeters,
                suggestedLayers: data.suggestedLayers,
              } as GisReport;
            }
          } catch (e) {
            console.warn('Poll error', e);
          }
          return r;
        })
      );

      setReports(updatedReports);
    }, 3000);

    return () => clearInterval(interval);
  }, [reports]);

  return (
    <div
      className={cn(
        'flex flex-col h-full bg-surface-50 border-l border-surface-200 z-30 shadow-2xl',
        className
      )}
    >
      <div className="p-4 border-b border-surface-100 flex items-center justify-between bg-surface-50">
        <div className="flex items-center gap-2">
          <Bot className="w-5 h-5 text-primary-600" />
          <h2 className="text-sm font-bold text-surface-900">GIS Agent Studio</h2>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={onClose}
          className="h-6 w-6 p-0 text-surface-400"
        >
          <X className="w-4 h-4" />
        </Button>
      </div>

      <div className="p-4 space-y-4 border-b border-surface-100">
        <div className="space-y-2">
          <label className="text-[10px] font-bold uppercase tracking-widest text-surface-400">
            Strategic Query
          </label>
          <textarea
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="e.g. Highlight Cape Town Station and perform a 500m buffer suitability analysis..."
            className="w-full text-xs p-3 rounded-lg border border-surface-200 focus:ring-2 focus:ring-primary-500/50 min-h-[80px] resize-none"
          />
        </div>

        <div className="flex items-center justify-between">
          <div className="flex gap-1">
            {[1, 2, 3].map((p) => (
              <button
                key={p}
                onClick={() => setPhase(p)}
                className={cn(
                  'min-h-[44px] min-w-[44px] rounded flex items-center justify-center text-xs font-bold border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  phase === p
                    ? 'bg-primary-600 border-primary-700 text-white'
                    : 'bg-surface-50 border-surface-200 text-surface-500 hover:border-surface-300'
                )}
              >
                P{p}
              </button>
            ))}
          </div>
          <Button
            size="sm"
            onClick={runAgent}
            disabled={!query.trim() || isProcessing}
            className="gap-2"
          >
            {isProcessing ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Play className="w-3 h-3" />
            )}
            Execute
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-surface-50/50">
        <h3 className="text-[10px] font-bold uppercase tracking-widest text-surface-400 mb-2">
          Process History
        </h3>

        {reports.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <FileText className="w-10 h-10 text-surface-200 mb-2" />
            <p className="text-xs text-surface-400 text-center max-w-[240px]">
              Type a prompt above (e.g.{' '}
              <i>"Analyze Groote Schuur Hospital with a 1000m radius buffer"</i>) to trigger the AI
              spatial loop.
            </p>
          </div>
        ) : (
          reports.map((report) => (
            <Card
              key={report.id}
              className="p-3 border-surface-200 shadow-sm hover:shadow-md transition-shadow"
            >
              <div className="flex items-start justify-between mb-2">
                <Badge
                  variant={
                    report.status === 'complete'
                      ? 'success'
                      : report.status === 'error'
                        ? 'destructive'
                        : 'secondary'
                  }
                  className="text-[11px] h-4"
                >
                  {report.status.toUpperCase()}
                </Badge>
                <span className="text-[11px] font-mono text-surface-400 font-medium">
                  Phase {report.phase} • {report.id.slice(0, 8)}
                </span>
              </div>

              <p className="text-xs font-semibold text-surface-900 mb-2 line-clamp-2">
                {report.query}
              </p>

              {report.status === 'complete' && report.result && (
                <div className="mt-3 p-3 bg-state-success-bg rounded border border-state-success-border space-y-3">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold text-state-success">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Spatial Briefing Synthesized
                  </div>
                  <p className="text-[11px] text-state-success leading-relaxed font-sans whitespace-pre-line">
                    {report.result}
                  </p>

                  {/* Dynamic Action Trigger Banner */}
                  {report.actionType && report.actionType !== 'none' && (
                    <div className="pt-2.5 border-t border-state-success-border">
                      <div className="flex items-start gap-1.5 p-2 bg-primary-50 border border-primary-100 rounded-lg">
                        <Sparkles className="w-4 h-4 text-primary-600 mt-0.5 shrink-0" />
                        <div className="space-y-1">
                          <p className="text-[10px] font-bold text-primary-950">
                            Inferred Spatial Action
                          </p>
                          <p className="text-[11px] text-primary-700 leading-snug">
                            {report.actionType === 'buffer' && report.coordinates && (
                              <>
                                Create circular <b>{report.radiusInMeters}m suitability buffer</b>{' '}
                                around <b>{report.locationName}</b> [
                                {-report.coordinates.lat.toFixed(4)},{' '}
                                {report.coordinates.lng.toFixed(4)}]
                              </>
                            )}
                            {report.actionType === 'highlight_coordinate' && report.coordinates && (
                              <>
                                Locate and <b>highlight coordinate</b> of{' '}
                                <b>{report.locationName}</b> [{-report.coordinates.lat.toFixed(4)},{' '}
                                {report.coordinates.lng.toFixed(4)}]
                              </>
                            )}
                            {report.actionType === 'data_retrieval' && (
                              <>
                                Load spatial layers:{' '}
                                <b>{report.suggestedLayers?.join(', ') || 'Map Indicators'}</b>
                              </>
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
                <div className="mt-3 p-2 bg-state-error-bg rounded border border-state-error-border flex items-center gap-2">
                  <AlertTriangle className="w-3 h-3 text-state-error" />
                  <p className="text-[10px] text-state-error">{report.error || 'System Failure'}</p>
                </div>
              )}

              {report.status === 'processing' && (
                <div className="mt-3 flex items-center gap-2 py-2">
                  <Loader2 className="w-3 h-3 animate-spin text-primary-600" />
                  <p className="text-[10px] text-surface-500 italic font-medium">
                    GIS Intelligent Agent is calculating spatial suitability and coordinate
                    matrix...
                  </p>
                </div>
              )}
            </Card>
          ))
        )}
      </div>
    </div>
  );
};

const X = ({ className }: { className?: string }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
  >
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </svg>
);
