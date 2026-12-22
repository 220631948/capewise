/**
 * ============================================================
 * FILE: src/components/ai/InsightPanel.tsx
 * PURPOSE:
 *   Parcel-level AI insight card. Gathers Google Maps context (solar,
 *   nearby places, elevation) for the selected erf and streams a
 *   synthesized valuation/risk narrative through the shared streaming
 *   renderer, with an engine/provider switcher.
 *
 * RESPONSIBILITIES:
 *   - On feature/engine change, fetches `/api/maps/solar`,
 *     `/api/maps/placesNearby`, and `/api/maps/elevation` (guarded by a
 *     valid feature center).
 *   - Composes context and streams insight via
 *     `geminiService.streamParcelInsights` (Gemini) or
 *     `streamLocalParcelInsights` (heuristic fallback).
 *   - Renders through `AIStreamingText` with `AiProviderBadge`, plus a
 *     regenerate control that restarts the stream.
 *
 * ARCHITECTURE ROLE:
 *   Consumed in the parcel inspector / side panel when a `ParcelRecord` is
 *   selected, feeding valuation and risk context into the narrative.
 *
 * KEY ELEMENTS:
 *   - `InsightPanel` — React.FC<InsightPanelProps> (named export);
 *     props `feature: ParcelRecord`, `valuationResult?`, `riskAssessment?`.
 *   - Uses `AIStreamingText`, `AiProviderBadge`, and the `AiProvider`
 *     type from '@/lib/firebaseAi' (engine `'gemini' | 'local'`).
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Sparkles, RefreshCw), Card/Button
 *   - `ParcelRecord` from '@/types/domain'
 *   - `geminiService` from '@/services/geminiService'
 *   - `AiProviderBadge`, `AIStreamingText`; type `AiProvider`
 *
 * DATA FLOW:
 *   Input:
 *     `feature.center` (lat/lng); optional valuation and risk props.
 *   Output:
 *     Three map-API fetches; streamed insight text; engine/provider state.
 *
 * CHANGE NOTES:
 *   - Insight regeneration is keyed on `[feature.id, engine]`.
 *   - Nearby places are capped to the top 5 to bound prompt context.
 *   - 2026-10-04 (app-map QA F2): engine `<select>` carries
 *     `id="insight-engine-select"` + `name="engine"` (a11y form-field gate).
 *
 * AI AGENT NOTES:
 *   - Validate `feature.center` before making network calls.
 *   - All Google Maps data must flow through the server proxies; never
 *     call Google Maps APIs directly from the client.
 * ============================================================
 */

import React, { useState, useEffect, useRef } from 'react';
import { Sparkles, RefreshCw } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import type { ParcelRecord } from '@/types/domain';
import { geminiService } from '@/services/geminiService';
import { AIStreamingText } from './AIStreamingText';
import { AiProviderBadge } from './AiProviderBadge';
import type { AiProvider } from '@/lib/firebaseAi';

interface InsightPanelProps {
  feature: ParcelRecord;
  valuationResult?: any;
  riskAssessment?: any;
}

export const InsightPanel: React.FC<InsightPanelProps> = ({ feature, valuationResult, riskAssessment }) => {
  const [stream, setStream] = useState<AsyncGenerator<string, void, unknown> | null>(null);
  const [loadingContext, setLoadingContext] = useState(false);
  const [engine, setEngine] = useState<'gemini' | 'local'>('gemini');
  const [aiProvider, setAiProvider] = useState<AiProvider>('proxy');
  const isMounted = useRef(true);

  useEffect(() => {
    isMounted.current = true;
    return () => { isMounted.current = false; };
  }, []);

  const generateInsight = async () => {
    setStream(null); // Reset
    setLoadingContext(true);

    let solarData = null;
    let placesData = null;
    let elevationData = null;

    if (feature.center && typeof feature.center.lat === 'number' && typeof feature.center.lng === 'number' && !isNaN(feature.center.lat) && !isNaN(feature.center.lng)) {
      try {
        const [solarRes, placesRes, eleRes] = await Promise.all([
          fetch('/api/maps/solar', {
            method: 'POST',
             headers: { 'Content-Type': 'application/json' },
             body: JSON.stringify(feature.center)
          }).catch(() => null),
          fetch('/api/maps/placesNearby', {
            method: 'POST',
             headers: { 'Content-Type': 'application/json' },
             body: JSON.stringify({
                 locationRestriction: {
                     circle: {
                         center: { latitude: feature.center.lat, longitude: feature.center.lng },
                         radius: 500
                     }
                 }
             })
          }).catch(() => null),
          fetch('/api/maps/elevation', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(feature.center)
          }).catch(() => null)
        ]);

        if (solarRes?.ok) solarData = await solarRes.json();
        if (placesRes?.ok) placesData = await placesRes.json();
        if (eleRes?.ok) elevationData = await eleRes.json();
      } catch (e) {
        console.error("Failed to gather Google Maps context", e);
      }
    }

    if (!isMounted.current) return;
    setLoadingContext(false);
    
    // We only need basic overview
    const context = {
       valuationResult,
       riskAssessment,
       elevation: elevationData?.results?.[0]?.elevation || null,
       solarPotential: solarData?.solarPotential ? {
          maxArrayPanelsCount: solarData.solarPotential.maxArrayPanelsCount,
          maxArrayAreaMeters2: solarData.solarPotential.maxArrayAreaMeters2,
       } : null,
       nearbyPlaces: (placesData?.places || []).slice(0, 5).map((p: any) => ({
           displayName: p.displayName?.text,
           type: p.primaryType
       }))
    };

    const insightStream = engine === 'gemini'
      ? geminiService.streamParcelInsights(feature, context, { provider: aiProvider })
      : geminiService.streamLocalParcelInsights(feature, context);

    setStream(insightStream);
  };

  const generateInsightRef = React.useRef(generateInsight);
  generateInsightRef.current = generateInsight;

  useEffect(() => {
    generateInsightRef.current();
  }, [feature.id, engine]); // Regenerate when a new parcel is selected or engine changes

  return (
    <Card className="shadow-none border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 overflow-hidden">
      <div className="p-3 border-b border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 flex items-center justify-between">
        <h2 className="flex items-center gap-1.5 text-xs font-semibold text-primary-700 uppercase tracking-widest">
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            AI Parcel Synthesis
        </h2>
        <div className="flex items-center gap-2">
          {engine === 'gemini' && (
            <AiProviderBadge
              provider={aiProvider}
              onChange={setAiProvider}
              interactive
            />
          )}
          <select
            id="insight-engine-select"
            name="engine"
            value={engine}
            onChange={(e) => setEngine(e.target.value as 'gemini' | 'local')}
            aria-label="Select AI synthesis engine"
            className="text-[10px] bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded px-2 py-1 outline-none focus:border-primary-400 font-medium"
          >
            <option value="gemini">Gemini AI</option>
            <option value="local">Local Heuristic</option>
          </select>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Regenerate Insight"
            className="h-6 w-6 text-surface-400 hover:text-primary-600"
            onClick={generateInsight}
            title="Regenerate Insight"
            disabled={loadingContext}
          >
            <RefreshCw className={`h-3 w-3 ${loadingContext ? 'animate-spin text-primary-400' : ''}`} />
          </Button>
        </div>
      </div>
      <div className="p-4">
        {stream ? (
          <AIStreamingText streamGenerator={stream} />
        ) : (
          <div className="text-xs text-surface-400 italic">
            {loadingContext ? "Gathering Google Maps API context (Solar, Places)..." : "Initializing AI synthesis..."}
          </div>
        )}
      </div>
    </Card>
  );
};
