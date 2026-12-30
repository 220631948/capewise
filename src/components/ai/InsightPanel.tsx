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
 *   - 2026-12-25: Adopted shared useParcelAsyncFetch hook for abortable
 *     `/api/maps/*` context fetches, included `aiProvider` in regeneration
 *     dependencies, guarded `setStream` with abort and request-sequence checks,
 *     and wired `onRetry` to `AIStreamingText`.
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

import React, { useState, useRef, useCallback } from 'react';
import { Sparkles, RefreshCw } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import type { ParcelRecord } from '@/types/domain';
import { geminiService } from '@/services/geminiService';
import { useParcelAsyncFetch } from '@/hooks/useParcelAsyncFetch';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import { AIStreamingText } from './AIStreamingText';
import { AiProviderBadge } from './AiProviderBadge';
import type { AiProvider } from '@/lib/firebaseAi';
import {
  normalizeSolarSummary,
  type GoogleSolarBuildingInsightsPayload,
} from '@/services/solar/googleSolarAdapter';
import type { SolarImageryQuality } from '@/services/solar/solarProviderKey';

interface InsightPanelProps {
  feature: ParcelRecord;
  valuationResult?: unknown;
  riskAssessment?: unknown;
}

interface MapsInsightContext {
  elevation: number | null;
  solarPotential: {
    maxArrayPanelsCount: number | null;
    maxArrayAreaMeters2: number | null;
    maxSunshineHoursPerYear: number | null;
    carbonOffsetFactorKgPerMwh: number | null;
    panelCapacityWatts: number | null;
    yearlyEnergyDcKwh: number | null;
    estimatedCapacityKw: number | null;
    imageryQuality: SolarImageryQuality | null;
  } | null;
  nearbyPlaces: Array<{
    displayName: string | undefined;
    type: string | undefined;
  }>;
}

export const InsightPanel: React.FC<InsightPanelProps> = ({ feature, valuationResult, riskAssessment }) => {
  const [stream, setStream] = useState<AsyncGenerator<string, void, unknown> | null>(null);
  const [engine, setEngine] = useState<'gemini' | 'local'>('gemini');
  const [aiProvider, setAiProvider] = useState<AiProvider>('proxy');
  const activeRequestIdRef = useRef(0);
  const featureRef = useRef(feature);
  const valuationRef = useRef(valuationResult);
  const riskRef = useRef(riskAssessment);
  const engineRef = useRef(engine);
  const aiProviderRef = useRef(aiProvider);

  featureRef.current = feature;
  valuationRef.current = valuationResult;
  riskRef.current = riskAssessment;
  engineRef.current = engine;
  aiProviderRef.current = aiProvider;

  const centerLat = feature?.center
    ? (Array.isArray(feature.center) ? feature.center[1] : feature.center.lat)
    : undefined;
  const centerLng = feature?.center
    ? (Array.isArray(feature.center) ? feature.center[0] : feature.center.lng)
    : undefined;
  const hasValidCenter =
    typeof centerLat === 'number' &&
    typeof centerLng === 'number' &&
    Number.isFinite(centerLat) &&
    Number.isFinite(centerLng) &&
    !(centerLat === 0 && centerLng === 0);

  const parcelKey = String(feature?.id ?? feature?.erfNumber ?? '');

  const { isLoading: loadingContext, refetch } = useParcelAsyncFetch<MapsInsightContext>({
    parcelKey,
    enabled: Boolean(parcelKey),
    deps: [engine, aiProvider, centerLat, centerLng],
    onStart: (requestId) => {
      activeRequestIdRef.current = requestId;
      setStream(null);
    },
    fetcher: async (signal) => {
      let solarData: GoogleSolarBuildingInsightsPayload | null = null;
      let placesData: {
        places?: Array<{
          displayName?: { text?: string };
          primaryType?: string;
        }>;
      } | null = null;
      let elevationData: {
        results?: Array<{ elevation?: number }>;
      } | null = null;

      if (hasValidCenter && centerLat !== undefined && centerLng !== undefined) {
        const centerPayload = { lat: centerLat, lng: centerLng };
        const safeFetch = async (url: string, body: unknown) => {
          try {
            return await fetchWithAuthRetry(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
              signal,
            });
          } catch (err) {
            if (signal.aborted) throw err;
            return null;
          }
        };

        const [solarRes, placesRes, eleRes] = await Promise.all([
          safeFetch('/api/maps/solar', centerPayload),
          safeFetch('/api/maps/placesNearby', {
            locationRestriction: {
              circle: {
                center: { latitude: centerLat, longitude: centerLng },
                radius: 500,
              },
            },
          }),
          safeFetch('/api/maps/elevation', centerPayload),
        ]);

        if (signal.aborted) return null;

        if (solarRes?.ok) {
          solarData = await solarRes.json().catch(() => null);
        }
        if (placesRes?.ok) {
          placesData = await placesRes.json().catch(() => null);
        }
        if (eleRes?.ok) {
          elevationData = await eleRes.json().catch(() => null);
        }
      }

      if (signal.aborted) return null;

      const normalizedSolar = solarData?.solarPotential
        ? normalizeSolarSummary(solarData)
        : null;

      return {
        elevation: elevationData?.results?.[0]?.elevation ?? null,
        solarPotential: normalizedSolar
          ? {
              maxArrayPanelsCount: normalizedSolar.maxArrayPanelsCount,
              maxArrayAreaMeters2: normalizedSolar.maxArrayAreaMeters2,
              maxSunshineHoursPerYear: normalizedSolar.maxSunshineHoursPerYear,
              carbonOffsetFactorKgPerMwh: normalizedSolar.carbonOffsetFactorKgPerMwh,
              panelCapacityWatts: normalizedSolar.panelCapacityWatts,
              yearlyEnergyDcKwh: normalizedSolar.yearlyEnergyDcKwh,
              estimatedCapacityKw: normalizedSolar.estimatedCapacityKw,
              imageryQuality: normalizedSolar.imageryQuality,
            }
          : null,
        nearbyPlaces: (placesData?.places || []).slice(0, 5).map((p) => ({
          displayName: p.displayName?.text,
          type: p.primaryType,
        })),
      };
    },
    onSettled: ({ data, requestId, signal }) => {
      if (signal.aborted || requestId !== activeRequestIdRef.current) {
        return;
      }

      const context = {
        valuationResult: valuationRef.current,
        riskAssessment: riskRef.current,
        elevation: data?.elevation ?? null,
        solarPotential: data?.solarPotential ?? null,
        nearbyPlaces: data?.nearbyPlaces ?? [],
      };

      const insightStream =
        engineRef.current === 'gemini'
          ? geminiService.streamParcelInsights(featureRef.current, context, {
              provider: aiProviderRef.current,
            })
          : geminiService.streamLocalParcelInsights(featureRef.current, context);

      setStream(insightStream);
    },
  });

  const generateInsight = useCallback(() => {
    setStream(null);
    refetch();
  }, [refetch]);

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
            id="insight-engine-select"
            name="engine"
            value={engine}
            onChange={(e) => setEngine(e.target.value as 'gemini' | 'local')}
            aria-label="Select AI synthesis engine"
            className="text-[10px] bg-surface-100 border border-border-control rounded px-2 py-1 outline-none focus:border-primary-400 font-medium"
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
          <AIStreamingText streamGenerator={stream} onRetry={generateInsight} />
        ) : (
          <div className="text-xs text-surface-400 italic">
            {loadingContext ? "Gathering Google Maps API context (Solar, Places)..." : "Initializing AI synthesis..."}
          </div>
        )}
      </div>
    </Card>
  );
};
