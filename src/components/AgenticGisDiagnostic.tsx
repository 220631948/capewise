import React, { useState, useEffect } from 'react';
import { CheckCircle, AlertTriangle, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface MapDiagnosticState {
  hasScaleBar: boolean;
  hasNorthArrow: boolean;
  projectionValid: boolean;
  clearVisualHierarchy: boolean;
  accessibleContrast: boolean;
  legendPresent: boolean;
  titlePresent: boolean;
  dataAttribution: boolean;
  decluttered: boolean;
  appropriateZoom: boolean;
  interactivityEnabled: boolean;
  contextualBasemap: boolean;
}

interface AgenticGisDiagnosticProps {
  mapState?: Partial<MapDiagnosticState>;
  className?: string;
}

export const AgenticGisDiagnostic: React.FC<AgenticGisDiagnosticProps> = ({ 
  mapState = {}, 
  className 
}) => {
  const [diagnostics, setDiagnostics] = useState<MapDiagnosticState>({
    hasScaleBar: false,
    hasNorthArrow: false,
    projectionValid: true, // Default to true as EPSG:3857/4326 is standard here
    clearVisualHierarchy: true,
    accessibleContrast: true,
    legendPresent: false,
    titlePresent: false,
    dataAttribution: true,
    decluttered: true,
    appropriateZoom: true,
    interactivityEnabled: true,
    contextualBasemap: true,
    ...mapState
  });

  useEffect(() => {
    setDiagnostics(prev => ({ ...prev, ...mapState }));
  }, [mapState]);

  const criteriaList = [
    { id: 'hasScaleBar', label: '1. Scale Bar & Accuracy', desc: 'Ensures spatial distances can be accurately estimated.' },
    { id: 'hasNorthArrow', label: '2. North Arrow / Orientation', desc: 'Crucial for spatial orientation unless universally understood (Web Mercator).' },
    { id: 'projectionValid', label: '3. EPSG Projection Check', desc: 'Validates EPSG:3857 for web view, EPSG:4326 for storage.' },
    { id: 'legendPresent', label: '4. Comprehensive Legend', desc: 'All thematic layers must be clearly explained.' },
    { id: 'titlePresent', label: '5. Clear Map Title', desc: 'Contextualizes the spatial analysis being presented.' },
    { id: 'dataAttribution', label: '6. Data Provenance & Attribution', desc: 'Citations for cadastral or satellite data sources.' },
    { id: 'clearVisualHierarchy', label: '7. Visual Hierarchy', desc: 'Primary analysis layers stand out against the basemap.' },
    { id: 'accessibleContrast', label: '8. Accessible Contrast (WCAG)', desc: 'Colors must be distinguishable for all users.' },
    { id: 'contextualBasemap', label: '9. Contextual Basemap', desc: 'Basemap should support, not overwhelm, the data.' },
    { id: 'decluttered', label: '10. Minimalist Decluttering', desc: 'Avoids label overlap and excessive noise.' },
    { id: 'appropriateZoom', label: '11. Zoom / Bounds Constraints', desc: 'Map extent should frame the relevant data tightly.' },
    { id: 'interactivityEnabled', label: '12. Agentic Interactivity', desc: 'Supports tooltips, popups, and spatial querying.' }
  ];

  const score = Object.values(diagnostics).filter(Boolean).length;
  const percentage = Math.round((score / 12) * 100);

  return (
    <div className={cn("bg-white border border-slate-200 rounded-xl shadow-sm p-5", className)}>
      <div className="flex items-center justify-between mb-4 pb-4 border-b border-slate-100">
        <div className="flex items-center gap-2">
          <div className="p-2 bg-indigo-50 text-indigo-600 rounded-lg">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-bold text-slate-900">Agentic GIS Diagnostic</h3>
            <p className="text-xs text-slate-500">12 Characteristics of a Great Map</p>
          </div>
        </div>
        <div className="text-right">
          <div className="text-2xl font-black text-indigo-600">{percentage}%</div>
          <div className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">Compliance Score</div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {criteriaList.map((crit) => {
          const isPass = diagnostics[crit.id as keyof MapDiagnosticState];
          return (
            <div 
              key={crit.id} 
              className={cn(
                "flex items-start gap-3 p-3 rounded-lg border transition-colors",
                isPass ? "bg-emerald-50/50 border-emerald-100" : "bg-rose-50/50 border-rose-100"
              )}
            >
              <div className="mt-0.5 shrink-0">
                {isPass ? (
                  <CheckCircle className="w-4 h-4 text-emerald-500" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-rose-500" />
                )}
              </div>
              <div>
                <h4 className={cn("text-sm font-semibold", isPass ? "text-emerald-900" : "text-rose-900")}>
                  {crit.label}
                </h4>
                <p className={cn("text-[11px] mt-0.5 leading-snug", isPass ? "text-emerald-700/80" : "text-rose-700/80")}>
                  {crit.desc}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
