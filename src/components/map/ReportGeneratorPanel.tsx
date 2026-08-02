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
    <div className={cn("bg-indigo-950 rounded-xl overflow-hidden border border-indigo-900", className)}>
      <div className="p-4 flex items-start justify-between border-b border-indigo-800/50">
        <div>
          <h4 className="text-sm font-bold text-white flex items-center gap-2">
            <Network className="w-4 h-4 text-indigo-400" />
            AI Investment Strategist
          </h4>
          <p className="text-xs text-indigo-300 flex items-center gap-1.5 mt-1">
            <Sparkles className="w-3 h-3 text-amber-400" />
            Thinking Model <span className="opacity-50">|</span> <Search className="w-3 h-3 text-emerald-400" /> Live Search Grounded
          </p>
        </div>
        {!report && !isGenerating && (
          <Button 
            size="sm" 
            onClick={handleGenerate}
            className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold shadow-lg shadow-indigo-900/50 border border-indigo-500"
          >
            Generate Report
          </Button>
        )}
      </div>

      {isGenerating && (
        <div className="p-8 flex flex-col items-center justify-center space-y-4">
          <Loader2 className="w-8 h-8 text-indigo-400 animate-spin" />
          <p className="text-sm text-indigo-300 font-medium text-center animate-pulse">
            Deep processing & searching the web for context...<br/>
            <span className="text-xs text-indigo-400/50">This may take up to 20 seconds.</span>
          </p>
        </div>
      )}

      {error && (
        <div className="p-4 bg-rose-500/10 text-rose-400 text-sm border-t border-rose-500/20">
          {error}
        </div>
      )}

      {report && !isGenerating && (
        <div className="p-4">
          <div className="prose prose-invert prose-indigo prose-sm max-w-none 
                        prose-headings:text-indigo-200 prose-a:text-indigo-400 prose-strong:text-indigo-300 
                        bg-indigo-900/30 p-4 rounded-lg border border-indigo-800/50 max-h-[400px] overflow-y-auto custom-scrollbar">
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
              className="h-8 text-xs bg-emerald-600 hover:bg-emerald-500 text-white font-semibold flex items-center gap-1.5"
            >
              <FileDown className="w-3.5 h-3.5" /> Export PDF Summary
            </Button>
            <Button size="sm" variant="outline" onClick={() => setReport(null)} className="h-8 text-xs text-indigo-300 border-indigo-700 hover:bg-indigo-800 hover:text-white">
              Reset Report
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};
