import React, { useEffect, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { Sun, Battery, Zap, AlertCircle } from 'lucide-react';

interface SolarPotentialPanelProps {
  center: { lat: number; lng: number };
}

export const SolarPotentialPanel: React.FC<SolarPotentialPanelProps> = ({ center }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!center || typeof center.lat !== 'number' || typeof center.lng !== 'number' || isNaN(center.lat) || isNaN(center.lng)) return;
    
    const fetchSolar = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/maps/solar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(center)
        });
        
        const text = await res.text();
        let json: any = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          // Keep null
        }

        if (!res.ok) {
           throw new Error(json?.error?.message || json?.error || 'Failed to fetch solar data');
        }

        setData(json);
      } catch (err: any) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };

    fetchSolar();
  }, [center]);

  if (loading) {
     return (
       <Card className="p-4 bg-surface-50 border border-surface-200 shadow-none animate-pulse">
          <div className="h-4 w-32 bg-surface-200 rounded mb-4" />
          <div className="h-10 w-full bg-surface-200 rounded" />
       </Card>
     );
  }

  if (error) {
     return (
       <Card className="p-3 bg-rose-50 border border-rose-200 flex items-start gap-2 text-rose-700">
         <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
         <div className="flex-1">
           <h4 className="text-xs font-semibold mb-1">Solar Insight Unavailable</h4>
           <span className="text-[10px] leading-tight flex">{error}</span>
         </div>
       </Card>
     );
  }

  if (!data?.solarPotential) {
     return null;
  }

  const { solarPotential } = data;
  const panelsCount = solarPotential.maxArrayPanelsCount || 0;
  const kw = panelsCount * 0.4; // rough estimate 400W per panel
  const mwhPerYear = solarPotential.maxArrayAreaMeters2 ? (solarPotential.maxArrayAreaMeters2 * 0.2 * 1500) / 1000 : 0; // rough mwh

  return (
    <Card className="p-4 bg-gradient-to-br from-amber-50 to-orange-50 border border-amber-200/50 shadow-sm">
      <div className="flex items-center justify-between mb-4">
         <div className="flex items-center gap-2 text-amber-700">
           <Sun className="h-4 w-4" />
           <h4 className="text-[11px] font-bold uppercase tracking-wider">Solar Potential</h4>
         </div>
         <span className="text-[9px] uppercase font-bold text-amber-600 bg-amber-100 px-1.5 py-0.5 rounded border border-amber-200">Google Maps API</span>
      </div>

      <div className="grid grid-cols-2 gap-3 mb-3">
         <div className="bg-white/60 p-2.5 rounded border border-amber-100 flex flex-col items-center text-center">
            <Zap className="h-4 w-4 text-amber-500 mb-1" />
            <span className="text-sm font-bold text-surface-900">{kw.toFixed(1)} kW</span>
            <span className="text-[9px] uppercase text-surface-500 font-medium">Est. Max Capacity</span>
         </div>
         <div className="bg-white/60 p-2.5 rounded border border-amber-100 flex flex-col items-center text-center">
            <Battery className="h-4 w-4 text-emerald-500 mb-1" />
            <span className="text-sm font-bold text-surface-900">{Math.round(mwhPerYear)} MWh</span>
            <span className="text-[9px] uppercase text-surface-500 font-medium">Annual Generaton</span>
         </div>
      </div>
      
      <p className="text-[10px] text-amber-800/80 leading-relaxed text-center px-2">
        Based on {panelsCount} viable solar panels on clear roof space ({Math.round(solarPotential.maxArrayAreaMeters2 || 0)}m²).
      </p>
    </Card>
  );
};
