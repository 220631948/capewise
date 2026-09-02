/**
 * ============================================================
 * FILE: src/components/ai/InsightPanel.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
 *   Consumed in the parcel inspector / side panel when an `ErfRecord` is
 *   selected, feeding valuation and risk context into the narrative.
 *
 * KEY ELEMENTS:
 *   - `InsightPanel` — React.FC<InsightPanelProps> (named export);
 *     props `feature: ErfRecord`, `valuationResult?`, `riskAssessment?`.
 *   - Uses `AIStreamingText`, `AiProviderBadge`, and the `AiProvider`
 *     type from '@/lib/firebaseAi' (engine `'gemini' | 'local'`).
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Sparkles, RefreshCw), Card/Button
 *   - `ErfRecord` from '@/hooks/useErfSearch'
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
import { ErfRecord } from '@/hooks/useErfSearch';
import { geminiService } from '@/services/geminiService';
import { AIStreamingText } from './AIStreamingText';
import { AiProviderBadge } from './AiProviderBadge';
import type { AiProvider } from '@/lib/firebaseAi';

interface InsightPanelProps {
  feature: ErfRecord;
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

  useEffect(() => {
    generateInsight();
  }, [feature.id, engine]); // Regenerate when a new parcel is selected or engine changes

  return (
    <Card className="shadow-none border border-surface-200 bg-surface-50 overflow-hidden">
      <div className="p-3 border-b border-surface-200 bg-surface-50 flex items-center justify-between">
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
            value={engine}
            onChange={(e) => setEngine(e.target.value as 'gemini' | 'local')}
            aria-label="Select AI synthesis engine"
            className="text-[10px] bg-surface-100 border border-surface-200 rounded px-2 py-1 outline-none focus:border-primary-400 font-medium"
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
