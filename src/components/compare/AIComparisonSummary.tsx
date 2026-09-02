/**
 * ============================================================
 * FILE: src/components/compare/AIComparisonSummary.tsx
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
 * FILE: src/components/compare/AIComparisonSummary.tsx
 * PURPOSE:
 *   Generates an AI-authored comparison summary of two or more selected
 *   compare items. Fetches live parcel data via the CCT open-data client,
 *   builds a prompt, and calls the Gemini service for a written insight.
 *
 * RESPONSIBILITIES:
 *   - Gather parcel details (area, zoning, last valuation) for each compare item.
 *   - Compose a comparison prompt and request Gemini text via geminiService.generateText.
 *   - Render loading, error, and final insight states.
 *
 * ARCHITECTURE ROLE:
 *   Optional AI enhancement panel in the property comparison workflow.
 *
 * KEY ELEMENTS:
 *   - AIComparisonSummary (exported React.FC) taking items: CompareItem[].
 *   - fetchInsights(): data gathering + Gemini invocation.
 *
 * DEPENDENCIES:
 *   - @/contexts/CompareContext (CompareItem type).
 *   - @/source_connectors/cctOpenDataClient (getLiveErfRecordById).
 *   - @/services/geminiService; lucide-react; ../ui/Button.
 *
 * DATA FLOW:
 *   Input:
 *     items array from the compare tray/context.
 *   Output:
 *     Rendered insight card; hidden when fewer than 2 items.
 *
 * CHANGE NOTES:
 *   - Returns null when items.length < 2.
 *   - Per-parcel lookup failures degrade to "Basic details unavailable" rather than aborting.
 *
 * AI AGENT NOTES:
 *   - Uses client-side Gemini calls; check service for key handling.
 * ============================================================
 */
import React, { useState } from 'react';
import { Sparkles, Loader2 } from 'lucide-react';
import { CompareItem } from '@/contexts/CompareContext';
import { getLiveErfRecordById } from '@/source_connectors/cctOpenDataClient';
import { Button } from '../ui/Button';
import { geminiService } from '@/services/geminiService';

export const AIComparisonSummary = ({ items }: { items: CompareItem[] }) => {
  const [insight, setInsight] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchInsights = async () => {
    if (items.length < 2) return;
    setLoading(true);
    setError(null);
    try {
      // First, gather property data for the items
      const dataPromises = items.map(async (item) => {
        if (item.type === 'parcel') {
          try {
             const record = await getLiveErfRecordById(item.id);
             return `${item.title}: Area ${record?.allotmentArea || 'unknown'} sqm, Zoning ${record?.zoning || 'unknown'}, Value R${record?.lastValuation || 'unknown'}.`;
          } catch(e) {
             return `${item.title}: Basic details unavailable.`;
          }
        }
        return `${item.title} (${item.type})`;
      });

      const summaries = await Promise.all(dataPromises);
      const prompt = `Compare these properties and provide a concise summary of their key differences and similarities, highlighting which might be better for commercial vs residential use based on the data points provided: \n\n${summaries.join('\n')}`;

      const text = await geminiService.generateText(prompt, "You are an expert real estate spatial analyst.");
      if (!text) throw new Error("Failed to generate insight from Gemini");
      setInsight(text);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  if (items.length < 2) {
     return null;
  }

  return (
    <div className="bg-primary-50 border border-primary-200 rounded-lg p-5 mb-6 shadow-sm">
       <div className="flex items-center justify-between mb-2">
         <h3 className="text-sm font-semibold text-primary-900 flex items-center gap-2">
           <Sparkles className="w-4 h-4 text-primary-500" />
           AI Comparison Insights
         </h3>
         {!insight && !loading && (
           <Button size="sm" onClick={fetchInsights} className="bg-primary-600 hover:bg-primary-700">
             Generate Insight
           </Button>
         )}
       </div>
       
       {loading && (
         <div className="flex items-center gap-2 text-primary-600 text-sm py-4">
           <Loader2 className="w-4 h-4 animate-spin" /> Analyzing property data...
         </div>
       )}

       {error && (
         <p className="text-red-600 text-sm py-2">Error: {error}</p>
       )}

       {insight && !loading && (
         <div className="prose prose-sm prose-indigo max-w-none text-primary-800 bg-surface-50 p-4 rounded border border-primary-100 shadow-sm mt-3">
           {insight}
         </div>
       )}
    </div>
  );
};
