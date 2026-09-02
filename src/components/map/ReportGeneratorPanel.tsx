/**
 * ============================================================
 * FILE: src/components/map/ReportGeneratorPanel.tsx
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
 * FILE: src/components/map/ReportGeneratorPanel.tsx
 * PURPOSE:
 *   AI-powered investment report generator for a selected parcel.
 *   Builds a structured Gemini prompt from the parcel record, calls the
 *   geminiService advanced report endpoint, and renders the markdown
 *   result with an optional PDF download via the pdfGenerator.
 *
 * RESPONSIBILITIES:
 *   - Assemble a property report prompt from feature fields (erf,
 *     zoning, valuation, allotment area, center coordinates)
 *   - Invoke geminiService.generateAdvancedReport with thinking/search
 *     options
 *   - Render markdown output via ReactMarkdown and generate a printable
 *     PDF report on request
 *   - Manage loading/error states for the generation flow
 *
 * ARCHITECTURE ROLE:
 *   Consumed by RightDetailDrawer.tsx inside the report/provenance tab.
 *   Ties the Gemini proxy (server.ts) into a parcel report workflow.
 *
 * KEY ELEMENTS:
 *   - ReportGeneratorPanel (default component)
 *   - Props: feature (Partial<ErfRecord>), className?
 *
 * DEPENDENCIES:
 *   - geminiService (generateAdvancedReport)
 *   - ReactMarkdown for report rendering
 *   - generatePropertyPDFReport from '@/utils/pdfGenerator'
 *   - lucide-react icons (Loader2, Network, Sparkles, Search, FileDown)
 *
 * DATA FLOW:
 *   Input:
 *     Partial ErfRecord with erfNumber, allotmentArea, zoning,
 *     lastValuation, and center lat/lng.
 *   Output:
 *     Gemini markdown report rendered inline; optional PDF export.
 *
 * CHANGE NOTES:
 *   - Prompt fields are optional; missing values get sensible defaults.
 *   - PDF generation uses the hidden PropertyPDFReport print ref.
 *
 * AI AGENT NOTES:
 *   - Sanitize/scrub PoPIA-sensitive data before sending (see utils).
 *   - Keep the prompt construction in one function for testability.
 * ============================================================
 */
import React, { useState } from 'react';
import { Loader2, Network, Sparkles, Search, FileDown } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { geminiService } from '@/services/geminiService';
import { ErfRecord } from '@/hooks/useErfSearch';
import ReactMarkdown from 'react-markdown';
import { cn } from '@/lib/utils';
import { generatePropertyPDFReport } from '@/utils/pdfGenerator';

interface ReportGeneratorPanelProps {
  feature: Partial<ErfRecord>;
  className?: string;
}

export const ReportGeneratorPanel: React.FC<ReportGeneratorPanelProps> = ({ feature, className }) => {
  const [report, setReport] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGenerate = async () => {
    setIsGenerating(true);
    setError(null);
    try {
      const prompt = `Analyze this real estate property located in Cape Town, South Africa (if municipality is missing assume Cape Town surroundings).
        ERF Number: ${feature.erfNumber || feature.id}
        Allotment Area: ${feature.allotmentArea || 'Unknown'}
        Zoning: ${feature.zoning || 'Unknown'}
        Latest Valuation: ZAR ${feature.lastValuation ? feature.lastValuation.toLocaleString() : 'Unknown'}
        Location: Latitude ${feature.center?.lat || 'Unknown'}, Longitude ${feature.center?.lng || 'Unknown'}
        
        Using your spatial intelligence and real-time internet searches for surrounding neighborhood context, recent sales data, and infrastructure developments in the area, please provide:
        1. An executive summary of the property's potential.
        2. Immediate development constraints and zoning rules associated with this zoning code in Cape Town.
        3. Local market trends for this specific neighborhood/area.
        4. Key spatial opportunities and risks.
        
        Keep it professional, highly analytical, and tailored to a property developer or urban planner. Use bullet points and appropriate markdown formatting.`;

      // Use the advanced thinking + search model
      const result = await geminiService.generateAdvancedReport(prompt, true, true);
      if (result) {
        setReport(result);
      } else {
        setError('Failed to generate report. The service may be temporarily unavailable.');
      }
    } catch (e: any) {
      setError(e.message || 'An error occurred during generation.');
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className={cn("bg-surface-950 rounded-xl overflow-hidden border border-surface-800 shadow-xl", className)}>
      <div className="p-4 flex items-start justify-between border-b border-surface-800/80">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-2 font-mono">
            <Network className="w-4 h-4 text-primary-400" />
            AI Investment Strategist
          </h3>
          <p className="text-xs text-surface-400 flex items-center gap-1.5 mt-1 font-sans">
            <Sparkles className="w-3 h-3 text-fynbos-gold" />
            Thinking Model <span className="opacity-50">|</span> <Search className="w-3 h-3 text-emerald-400" /> Live Search Grounded
          </p>
        </div>
        {!report && !isGenerating && (
          <Button 
            size="sm" 
            onClick={handleGenerate}
            className="bg-primary-600 hover:bg-primary-500 text-white font-semibold shadow-lg shadow-primary-900/50 border border-primary-500 cursor-pointer font-mono text-xs"
          >
            Generate Report
          </Button>
        )}
      </div>

      {isGenerating && (
        <div className="p-8 flex flex-col items-center justify-center space-y-4">
          <Loader2 className="w-8 h-8 text-primary-400 animate-spin" />
          <p className="text-sm text-surface-300 font-medium text-center animate-pulse">
            Deep processing & searching the web for context...<br/>
            <span className="text-xs text-surface-500 font-mono">This may take up to 20 seconds.</span>
          </p>
        </div>
      )}

      {error && (
        <div className="p-4 bg-rose-500/10 text-rose-400 text-sm border-t border-rose-500/20 font-mono">
          {error}
        </div>
      )}

      {report && !isGenerating && (
        <div className="p-4">
          <div className="prose prose-invert prose-sm max-w-none 
                        prose-headings:text-primary-200 prose-a:text-primary-400 prose-strong:text-primary-300 
                        bg-surface-900/60 p-4 rounded-lg border border-surface-800 max-h-[400px] overflow-y-auto custom-scrollbar">
            <ReactMarkdown>{report}</ReactMarkdown>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button 
              size="sm" 
              onClick={() => generatePropertyPDFReport({
                erfNumber: String(feature.erfNumber || feature.id || 'N/A'),
                suburb: String(feature.allotmentArea || 'Cape Town Metro'),
                zoningCode: String(feature.zoning || 'N/A'),
                officialValue: feature.lastValuation || null,
                lngLat: [feature.center?.lng || 18.4241, feature.center?.lat || -33.9249],
                properties: feature,
              })}
              className="h-8 text-xs bg-emerald-600 hover:bg-emerald-500 text-white font-semibold flex items-center gap-1.5 cursor-pointer font-mono"
            >
              <FileDown className="w-3.5 h-3.5" /> Export PDF Summary
            </Button>
            <Button size="sm" variant="outline" onClick={() => setReport(null)} className="h-8 text-xs text-surface-300 border-surface-700 hover:bg-surface-800 hover:text-white cursor-pointer font-mono">
              Reset Report
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};
