/**
 * ============================================================
 * FILE: src/components/ai/SpatialCommandBar.tsx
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
 *
 * AI AGENT NOTES:
 *   - `parseSpatialQuery` output is applied to the map's filter state by
 *     the host; do not mutate filter state locally.
 * ============================================================
 */

import React, { useState } from 'react';
import { Sparkles, Loader2, AlertCircle, Target } from 'lucide-react';
import { geminiService, SpatialQueryFilters } from '@/services/geminiService';
import { Input } from '@/components/ui/Input';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { useWorkspace } from '@/contexts/WorkspaceContext';

interface SpatialCommandBarProps {
  onFiltersApplied: (filters: SpatialQueryFilters) => void;
  className?: string;
}

export const SpatialCommandBar: React.FC<SpatialCommandBarProps> = ({
  onFiltersApplied,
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim() || isProcessing) return;

    setIsProcessing(true);
    setError(null);
    try {
      const filters = await geminiService.parseSpatialQuery(query);
      if (filters && Object.keys(filters).length > 0) {
        onFiltersApplied({ ...filters, withinProject: maskToProject });
        setQuery('');
      } else {
        setError("Could not extract mapping filters from query.");
        triggerShake();
      }
    } catch (e) {
      setError("Failed to parse spatial query.");
      triggerShake();
    } finally {
      setIsProcessing(false);
    }
  };

  const triggerShake = () => {
    setShake(true);
    setTimeout(() => setShake(false), 500);
  };

  return (
    <div className="w-full flex flex-col gap-2">
      <div className={cn(
        "relative z-30 shadow-2xl rounded-full overflow-hidden border bg-surface-50/90 backdrop-blur-xl w-full max-w-2xl mx-auto flex items-center p-1.5 transition-all focus-within:ring-2 focus-within:ring-primary-500/50", 
        error ? "border-rose-300 ring-rose-100" : "border-surface-200/50",
        shake && "animate-shake",
        className
      )}>
         <div className="pl-3 pr-2 flex items-center gap-2 pointer-events-none text-primary-500">
           {isProcessing ? <Loader2 className="w-5 h-5 animate-spin" /> : 
            error ? <AlertCircle className="w-5 h-5 text-rose-500" /> : <Sparkles className="w-5 h-5" />}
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
             className="rounded-full bg-primary-600 hover:bg-primary-700 text-white font-semibold transition-all px-6 h-10"
           >
             Query AI
           </Button>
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
              "flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border shadow-sm transition-all focus:outline-none",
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
