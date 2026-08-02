import React, { useState, useEffect, useRef } from 'react';
import { Sparkles, RefreshCw } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { ErfRecord } from '@/hooks/useErfSearch';
import { geminiService } from '@/services/geminiService';
import { AIStreamingText } from './AIStreamingText';

interface InsightPanelProps {
  feature: ErfRecord;
  valuationResult?: any;
  riskAssessment?: any;
}

export const InsightPanel: React.FC<InsightPanelProps> = ({ feature, valuationResult, riskAssessment }) => {
  const [stream, setStream] = useState<AsyncGenerator<string, void, unknown> | null>(null);
  const [loadingContext, setLoadingContext] = useState(false);
  const [engine, setEngine] = useState<'gemini' | 'local'>('gemini');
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
      ? geminiService.streamParcelInsights(feature, context)
      : geminiService.streamLocalParcelInsights(feature, context);
      
    setStream(insightStream);
  };

  useEffect(() => {
    generateInsight();
  }, [feature.id, engine]); // Regenerate when a new parcel is selected or engine changes

  return (
    <Card className="shadow-none border border-surface-200 bg-surface-50 overflow-hidden">
      <div className="p-3 border-b border-surface-200 bg-white flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-700 uppercase tracking-widest">
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            AI Parcel Synthesis
        </div>
        <div className="flex items-center gap-2">
          <select 
            value={engine} 
            onChange={(e) => setEngine(e.target.value as 'gemini' | 'local')}
            className="text-[10px] bg-surface-100 border border-surface-200 rounded px-2 py-1 outline-none focus:border-indigo-400 font-medium"
          >
            <option value="gemini">Gemini API</option>
            <option value="local">Local Deterministic</option>
          </select>
          <Button 
            variant="ghost" 
            size="icon" 
            className="h-6 w-6 text-surface-400 hover:text-indigo-600"
            onClick={generateInsight}
            title="Regenerate Insight"
            disabled={loadingContext}
          >
            <RefreshCw className={`h-3 w-3 ${loadingContext ? 'animate-spin text-indigo-400' : ''}`} />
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
