/**
 * ============================================================
 * FILE: src/components/ai/SpatialCommandBar.tsx
 * PURPOSE:
 *   Floating command bar that converts a natural-language spatial query
 *   into structured map filters via Gemini and applies them to the active
 *   map, with an optional toggle to mask results to the active project.
 *
 * RESPONSIBILITIES:
 *   - On submit, calls `geminiService.parseSpatialQuery(query)` to produce
 *     a `SpatialQueryFilters` object.
 *   - Merges the parsed filters with the `withinProject` mask (derived
 *     from the workspace's active project) and calls `onFiltersApplied`.
 *   - On parse failure, shows an error state with a shake animation.
 *
 * ARCHITECTURE ROLE:
 *   Consumed at the top of map views as the primary natural-language
 *   spatial-filtering entry point, feeding the map's filter state.
 *
 * KEY ELEMENTS:
 *   - `SpatialCommandBar` — React.FC<SpatialCommandBarProps> (named
 *     export); props `onFiltersApplied(filters: SpatialQueryFilters)`,
 *     `className?`.
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Sparkles, Loader2, AlertCircle, Target)
 *   - `geminiService` + `SpatialQueryFilters` type from
 *     '@/services/geminiService'
 *   - `useWorkspace` from '@/contexts/WorkspaceContext'
 *   - Input/Button from '@/components/ui/...', `cn`
 *
 * DATA FLOW:
 *   Input:
 *     Query text; `activeProject` from WorkspaceContext.
 *   Output:
 *     `onFiltersApplied(parsedFilters)`; error/shake UI on failure.
 *
 * CHANGE NOTES:
 *   - Inline `@keyframes shake` and `.animate-shake` styles are defined
 *     within the component.
 *   - `withinProject` defaults to false and is merged only on submit.
 *   - 2026-12-28: Added `onEscalateToAgent` for routing analytical/multi-step
 *     GIS queries directly into UnifiedIntelligenceRail over /api/agent/stream.
 *
 * AI AGENT NOTES:
 *   - `parseSpatialQuery` output is applied to the map's filter state by
 *     the host; do not mutate filter state locally.
 * ============================================================
 */

import React, { useState } from 'react';
import { Sparkles, Loader2, AlertCircle, Target, X, Bot } from 'lucide-react';
import { geminiService, SpatialQueryFilters } from '@/services/geminiService';
import { Input } from '@/components/ui/Input';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { isAnalyticalSpatialQuery } from '@/pages/app/map/spatialQueryBridge';

interface SpatialCommandBarProps {
  onFiltersApplied: (filters: SpatialQueryFilters) => void;
  onEscalateToAgent?: (query: string) => void;
  onClose?: () => void;
  className?: string;
}

export const SpatialCommandBar: React.FC<SpatialCommandBarProps> = ({
  onFiltersApplied,
  onEscalateToAgent,
  onClose,
  className
}) => {
  const [query, setQuery] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(false);
  
  const { activeProject } = useWorkspace();
  const [maskToProject, setMaskToProject] = useState(false);

  const handleToggleMask = () => {
    const nextVal = !maskToProject;
    setMaskToProject(nextVal);
    onFiltersApplied({ withinProject: nextVal });
  };

  const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed || isProcessing) return;

    // Route analytical or multi-step GIS queries directly into UnifiedIntelligenceRail
    // over /api/agent/stream instead of trying to coerce them into simple parcel filters.
    if (onEscalateToAgent && isAnalyticalSpatialQuery(trimmed)) {
      onEscalateToAgent(trimmed);
      setQuery('');
      setError(null);
      return;
    }

    setIsProcessing(true);
    setError(null);
    try {
      const filters = await geminiService.parseSpatialQuery(trimmed);
      if (filters && Object.keys(filters).length > 0) {
        onFiltersApplied({ ...filters, withinProject: maskToProject });
        setQuery('');
      } else if (onEscalateToAgent) {
        onEscalateToAgent(trimmed);
        setQuery('');
      } else {
        setError("Could not extract mapping filters from query.");
        triggerShake();
      }
    } catch {
      if (onEscalateToAgent) {
        onEscalateToAgent(trimmed);
        setQuery('');
      } else {
        setError("Failed to parse spatial query.");
        triggerShake();
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const triggerShake = () => {
    setShake(true);
    setTimeout(() => setShake(false), 500);
  };

  return (
    <div data-overlay-id="spatial-command-bar" className="w-full flex flex-col gap-2">
      <div className={cn(
        "relative z-30 shadow-2xl rounded-full overflow-hidden border bg-surface-50/90 backdrop-blur-xl w-full max-w-2xl mx-auto flex items-center p-1.5 transition-all focus-within:ring-2 focus-within:ring-primary-500/50", 
        error ? "border-state-error-border ring-state-error" : "border-surface-200/50",
        shake && "animate-shake",
        className
      )}>
         <div className="pl-3 pr-2 flex items-center gap-2 pointer-events-none text-primary-500">
           {isProcessing ? <Loader2 className="w-5 h-5 animate-spin" /> : 
            error ? <AlertCircle className="w-5 h-5 text-state-error" /> : <Sparkles className="w-5 h-5" />}
         </div>
         <form onSubmit={handleSubmit} className="flex-1 flex gap-2">
           <Input 
             value={query}
             onChange={(e) => { setQuery(e.target.value); setError(null); }}
             placeholder="e.g. Show me commercial properties under R 5,000,000 in Cape Town..."
             className="border-0 bg-transparent shadow-none focus-visible:ring-0 text-surface-900 flex-1 px-1 h-10 w-full placeholder:text-surface-400"
             disabled={isProcessing}
           />
           <Button 
             type="submit" 
             size="sm" 
             disabled={!query.trim() || isProcessing}
             className="rounded-full bg-primary-600 hover:bg-primary-700 text-surface-50 font-semibold transition-all px-5 h-10 shrink-0"
           >
             Query AI
           </Button>
           {onEscalateToAgent && (
             <Button
               type="button"
               size="sm"
               variant="outline"
               disabled={!query.trim() || isProcessing}
               onClick={() => {
                 const trimmed = query.trim();
                 if (!trimmed) return;
                 onEscalateToAgent(trimmed);
                 setQuery('');
                 setError(null);
               }}
               title="Run multi-step spatial analysis in GIS Agent"
               className="rounded-full border-primary-500/30 bg-primary-500/10 hover:bg-primary-500/20 text-primary-700 dark:text-primary-300 font-semibold px-3.5 h-10 shrink-0 flex items-center gap-1.5"
             >
               <Bot className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
               <span className="hidden sm:inline">GIS Agent</span>
             </Button>
           )}
           {onClose && (
             <button
               type="button"
               onClick={onClose}
               className="min-h-[40px] min-w-[40px] p-2 rounded-full text-surface-400 hover:text-fg-secondary transition-colors flex items-center justify-center cursor-pointer"
               aria-label="Close spatial command bar"
               title="Close spatial command bar"
             >
               <X className="w-4 h-4" />
             </button>
           )}
         </form>
         <style>{`
           @keyframes shake {
             0%, 100% { transform: translateX(0); }
             25% { transform: translateX(-4px); }
             75% { transform: translateX(4px); }
           }
           .animate-shake {
             animation: shake 0.2s ease-in-out 0s 2;
           }
         `}</style>
      </div>

      {activeProject && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={handleToggleMask}
            className={cn(
              "flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border shadow-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50",
              maskToProject 
                ? "bg-primary-50 border-primary-200 text-primary-700 font-bold hover:bg-primary-100" 
                : "bg-surface-50 border-surface-200 text-surface-600 hover:bg-surface-50"
            )}
          >
            <Target className={cn("w-3.5 h-3.5", maskToProject ? "text-primary-600 animate-pulse" : "text-surface-400")} />
            <span>Project Mask: {maskToProject ? `Active (${activeProject.title})` : `Offline (${activeProject.title})`}</span>
          </button>
        </div>
      )}
    </div>
  );
};
