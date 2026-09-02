/**
 * ============================================================
 * FILE: src/components/finding/FindingEditor.tsx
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
 * FILE: src/components/finding/FindingEditor.tsx
 * PURPOSE:
 *   Deterministic findings manager and editor for GeoVerity / CapeWise.
 *   Enforces strict 100% evidence linkage, displays confidence indicators,
 *   calculation parameters, and allows analysts to compile verified findings
 *   directly from spatial math and municipal valuation models.
 *
 * RESPONSIBILITIES:
 *   - Render list of SpatialFinding entities with calculation metrics
 *   - Display linked evidence badges and confidence scores
 *   - Provide deterministic finding synthesis action
 *   - Highlight orphan findings and conflict warnings
 *
 * ARCHITECTURE ROLE:
 *   Bridge component between GIS Analysis (Slice 05) and Report Publication (Slice 07).
 *   Consumes SpatialFinding and VerifiedEvidenceItem from src/types/evidence.ts.
 *
 * KEY ELEMENTS:
 *   - FindingEditor component
 *   - FindingCard, CalculationMetricsBadge
 *
 * DEPENDENCIES:
 *   - @/types/evidence (SpatialFinding, VerifiedEvidenceItem)
 *   - @/services/EvidenceFindingService
 *   - @/services/SpatialComputationService
 *   - @/components/ui (Button, Card)
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     projectId, propertyId, findings list, evidence list, onFindingsUpdated callback
 *   Output:
 *     Rendered findings UI and synthesized SpatialFinding[] updates
 *
 * CHANGE NOTES:
 *   - Initial implementation of the GeoVerity Finding Editor
 *
 * AI AGENT NOTES:
 *   - Follows Tailwind CSS v4 design tokens from src/index.css
 *   - Never allow findings without linked evidence IDs
 * ============================================================
 */

import React from 'react';
import { 
  CheckCircle2, 
  AlertTriangle, 
  Layers, 
  Calculator, 
  Sparkles, 
  ShieldCheck, 
  TrendingUp, 
  Compass
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { SpatialFinding, VerifiedEvidenceItem } from '@/types/evidence';
import { EvidenceFindingService } from '@/services/EvidenceFindingService';
import { SpatialComputationService } from '@/services/SpatialComputationService';

import { useToast } from '@/components/ui/useToast';

interface FindingEditorProps {
  projectId: string;
  propertyId: string;
  findings: SpatialFinding[];
  evidence: VerifiedEvidenceItem[];
  valuationZar?: number;
  zoningCode?: string;
  coordinates?: [number, number];
  onFindingsUpdated?: (findings: SpatialFinding[]) => void;
}

export const FindingEditor: React.FC<FindingEditorProps> = ({
  projectId,
  propertyId,
  findings,
  evidence,
  valuationZar = 1850000,
  zoningCode = 'SR1',
  coordinates = [18.4721, -34.0531],
  onFindingsUpdated
}) => {
  const { toast } = useToast();

  const handleAutoSynthesizeFindings = () => {
    if (evidence.length === 0) {
      toast({
        title: 'Evidence Required',
        description: 'Please add at least one evidence item before compiling findings.',
        variant: 'destructive'
      });
      return;
    }

    const newFindings: SpatialFinding[] = [];

    // 1. Statutory Rates Finding
    const cadastreEv = evidence.find(e => e.type === 'statutory_cadastre') || evidence[0];
    const valMatrix = SpatialComputationService.computeValuationMatrix(valuationZar, zoningCode, '2025');
    const statFinding = EvidenceFindingService.compileStatutoryFinding(projectId, propertyId, valMatrix, cadastreEv);
    newFindings.push(statFinding);

    // 2. Spatial Buffer Finding
    const bufferEv = evidence.find(e => e.type === 'spatial_buffer') || evidence[0];
    const bufFinding = EvidenceFindingService.compileSpatialBufferFinding(projectId, propertyId, coordinates, 500, 5, bufferEv);
    newFindings.push(bufFinding);

    if (onFindingsUpdated) {
      onFindingsUpdated(newFindings);
    }
    toast({
      title: 'Findings Compiled',
      description: 'Successfully synthesized 2 evidence-backed findings.'
    });
  };

  const getImpactBadge = (impact: string) => {
    switch (impact) {
      case 'positive':
        return <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800">Positive Asset</span>;
      case 'high_risk':
        return <span className="text-[11px] font-semibold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 px-2 py-0.5 rounded border border-red-200 dark:border-red-800">High Risk Factor</span>;
      case 'advisory':
        return <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded border border-amber-200 dark:border-amber-800">Advisory Review</span>;
      default:
        return <span className="text-[11px] font-semibold text-surface-600 dark:text-surface-400 bg-surface-100 dark:bg-surface-800 px-2 py-0.5 rounded border border-surface-200 dark:border-surface-700">Neutral Baseline</span>;
    }
  };

  const getCategoryIcon = (category: string) => {
    switch (category) {
      case 'municipal_rates': return <Calculator className="w-4 h-4 text-primary-500" />;
      case 'spatial_suitability': return <Compass className="w-4 h-4 text-cyan-500" />;
      case 'environmental_risk': return <AlertTriangle className="w-4 h-4 text-amber-500" />;
      default: return <Sparkles className="w-4 h-4 text-purple-500" />;
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Controls */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-surface-100 dark:bg-surface-800/60 p-4 rounded-xl border border-surface-200 dark:border-surface-700">
        <div>
          <h3 className="text-sm font-semibold text-surface-900 dark:text-surface-100 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-primary-500" /> Evidence-Backed Spatial Findings
          </h3>
          <p className="text-xs text-surface-500 dark:text-surface-400 mt-0.5">
            Every material finding is verified by linked spatial calculations and empirical evidence.
          </p>
        </div>

        <Button 
          onClick={handleAutoSynthesizeFindings}
          className="bg-primary-500 hover:bg-primary-600 text-white text-xs flex items-center gap-1.5 shrink-0"
        >
          <Sparkles className="w-4 h-4" /> Synthesize Deterministic Findings
        </Button>
      </div>

      {/* Findings List */}
      {findings.length === 0 ? (
        <div className="text-center py-12 border-2 border-dashed border-surface-200 dark:border-surface-700 rounded-xl">
          <Calculator className="w-12 h-12 text-surface-400 mx-auto mb-3 opacity-50" />
          <h3 className="text-sm font-medium text-surface-900 dark:text-surface-100">No findings synthesized yet</h3>
          <p className="text-xs text-surface-500 mt-1 max-w-sm mx-auto">
            Click "Synthesize Deterministic Findings" to generate verified valuation and spatial buffer assessments from registered evidence.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {findings.map((finding) => {
            const hasEvidence = finding.linkedEvidenceIds && finding.linkedEvidenceIds.length > 0;

            return (
              <Card 
                key={finding.id}
                className={`p-5 bg-surface-50 dark:bg-surface-900 border transition-all ${
                  hasEvidence 
                    ? 'border-surface-200 dark:border-surface-800 hover:border-primary-500/40'
                    : 'border-red-300 dark:border-red-800 bg-red-50/20'
                }`}
              >
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
                    <div className="p-1.5 bg-surface-200 dark:bg-surface-800 rounded-lg">
                      {getCategoryIcon(finding.category)}
                    </div>
                    <h4 className="text-sm font-bold text-surface-900 dark:text-surface-100">{finding.title}</h4>
                  </div>
                  <div className="flex items-center gap-2">
                    {getImpactBadge(finding.severityOrImpact)}
                    <span className="text-[11px] font-mono bg-surface-200 dark:bg-surface-800 text-surface-700 dark:text-surface-300 px-2 py-0.5 rounded">
                      Confidence: {(finding.confidenceScore * 100).toFixed(0)}%
                    </span>
                  </div>
                </div>

                <p className="text-xs text-surface-700 dark:text-surface-300 leading-relaxed mb-4">
                  {finding.summary}
                </p>

                {/* Deterministic Calculation Output Panel */}
                {finding.deterministicCalculation && (
                  <div className="p-3 bg-surface-100 dark:bg-surface-800/80 rounded-lg border border-surface-200 dark:border-surface-700 mb-3 text-xs space-y-1.5">
                    <div className="flex items-center justify-between font-semibold text-surface-800 dark:text-surface-200">
                      <span className="flex items-center gap-1.5">
                        <TrendingUp className="w-3.5 h-3.5 text-primary-500" /> {finding.deterministicCalculation.method}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1 font-mono text-[11px] text-surface-600 dark:text-surface-400">
                      {Object.entries(finding.deterministicCalculation.outputMetrics || {}).map(([key, val]) => (
                        <div key={key} className="bg-surface-50 dark:bg-surface-900 p-1.5 rounded border border-surface-200 dark:border-surface-700/60">
                          <span className="text-[10px] text-surface-400 block capitalize">{key.replace(/([A-Z])/g, ' $1')}</span>
                          <span className="font-semibold text-surface-900 dark:text-surface-100">
                            {typeof val === 'number' && val > 1000 ? val.toLocaleString('en-ZA') : String(val)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Linked Evidence Section */}
                <div className="flex items-center justify-between pt-3 border-t border-surface-200 dark:border-surface-800 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="text-surface-500 text-[11px] flex items-center gap-1">
                      <Layers className="w-3 h-3 text-surface-400" /> Backing Evidence:
                    </span>
                    {hasEvidence ? (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {finding.linkedEvidenceIds.map(evId => (
                          <span key={evId} className="inline-flex items-center gap-1 text-[11px] font-mono bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 rounded-full">
                            <CheckCircle2 className="w-3 h-3 text-emerald-500" /> {evId}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] font-mono bg-red-50 text-red-600 px-2 py-0.5 rounded border border-red-200">
                        <AlertTriangle className="w-3 h-3" /> Orphan Finding (No evidence linked)
                      </span>
                    )}
                  </div>

                  {finding.recommendation && (
                    <span className="text-[11px] text-surface-500 italic max-w-xs truncate hidden md:inline">
                      Rec: {finding.recommendation}
                    </span>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};
