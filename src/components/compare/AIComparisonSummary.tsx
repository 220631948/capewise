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
import { InlineAlert } from '../ui/InlineAlert';
import { geminiService } from '@/services/geminiService';
import {
  normalizeCompareParcelRecord,
  stripCompareParcelPrefix,
} from '@/utils/compareParcelData';

export const AIComparisonSummary = ({ items }: { items: CompareItem[] }) => {
  const [insight, setInsight] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchInsights = async () => {
    if (items.length < 2) return;
    setLoading(true);
    setError(null);
    try {
      // Reuse hydrated compare item data before falling back to live ODP lookup
      const dataPromises = items.map(async (item) => {
        if (item.type === 'parcel') {
          try {
             let normalized = normalizeCompareParcelRecord(item.data);
             const hasHydratedMetrics =
               normalized !== null &&
               (normalized.areaSqm !== null ||
                 normalized.valuationZar !== null ||
                 (normalized.zoning !== null && normalized.zoning.toLowerCase() !== 'unknown'));

             if (!hasHydratedMetrics) {
               const record = await getLiveErfRecordById(stripCompareParcelPrefix(item.id));
               normalized = normalizeCompareParcelRecord(record);
             }

             const scrubbed = normalized
               ? geminiService.scrubParcelData(normalized as unknown as Record<string, unknown>)
               : null;
             const area = normalized?.areaSqm ?? normalized?.extentM2 ?? null;
             const zoning = (scrubbed as Record<string, unknown> | null)?.zoning ?? normalized?.zoning ?? null;
             const valuation = normalized?.valuationZar ?? normalized?.marketValuation ?? null;

             return `${item.title}: Area ${area != null ? `${area} sqm` : 'unknown'}, Zoning ${zoning || 'unknown'}, Value ${valuation != null ? `R${valuation}` : 'unknown'}.`;
          } catch {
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
         <InlineAlert variant="error" className="my-2 text-sm">
           Error: {error}
         </InlineAlert>
       )}

       {insight && !loading && (
         <div className="prose prose-sm prose-indigo max-w-none text-primary-800 bg-surface-50 p-4 rounded border border-primary-100 shadow-sm mt-3">
           {insight}
         </div>
       )}
    </div>
  );
};
