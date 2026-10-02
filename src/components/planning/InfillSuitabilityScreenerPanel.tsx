/**
 * ============================================================
 * FILE: src/components/planning/InfillSuitabilityScreenerPanel.tsx
 * PURPOSE:
 *   Viewport-Grounded Infill Housing Suitability Screener for CapeWise GIS.
 *   Evaluates multiple parcels within the active map viewport or catchment
 *   buffer using the 8-criteria Multi-Criteria Decision Analysis (MCDA) model,
 *   ranks candidate erven by infill densification potential, streams the
 *   resulting vector footprints to the MapLibre canvas via agentScratchpadStore,
 *   and provides 1-click parcel inspection.
 *
 * RESPONSIBILITIES:
 *   - Screen parcels in the current viewport or 500m buffer
 *   - Execute HousingSuitabilityService.evaluateParcelSuitability across candidates
 *   - Rank parcels by composite feasibility index (0-100) and housing yield
 *   - Stream color-coded choropleth features to agentScratchpadStore for
 *     live rendering in AgentScratchpadLayers on MapLibre
 *   - Allow 1-click selection and camera flying to top-scoring parcels
 *   - Provide minimizable floating HUD for map workspace
 *
 * ARCHITECTURE ROLE:
 *   Spatial intelligence panel mounted on MapPage.tsx and integrated with
 *   agentScratchpadStore.
 *
 * KEY ELEMENTS:
 *   - InfillSuitabilityScreenerPanel component (named export)
 *   - Ranked Candidate Parcel Cards
 *   - Scratchpad sync and map fly-to handlers
 *
 * DEPENDENCIES:
 *   - @/services/planning/HousingSuitabilityService
 *   - @/store/agentScratchpadStore (useAgentScratchpadStore)
 *   - @/types/planning (HousingSuitabilityScore)
 *   - @/types/spatial (ErfRecord)
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     candidateParcels: ErfRecord[], onSelectParcel: (parcel: ErfRecord) => void,
 *     isOpen: boolean, onClose: () => void
 *   Output:
 *     Features dispatched to agentScratchpadStore; parcel selection callbacks
 *
 * CHANGE NOTES:
 *   - 2026-10-01: Created for CapeWise Urban Intelligence Expansion (Feature 4).
 *
 * AI AGENT NOTES:
 *   - Enforce EPSG:4326 coordinates [lng, lat] for all vector features.
 * ============================================================
 */

import React, { useState, useEffect, useMemo } from 'react';
import { motion } from 'motion/react';
import {
  Building,
  ChevronDown,
  ChevronUp,
  X,
  CheckCircle2,
  ExternalLink,
  Filter,
  Download,
} from 'lucide-react';
import { HousingSuitabilityService } from '@/services/planning/HousingSuitabilityService';
import { useAgentScratchpadStore } from '@/store/agentScratchpadStore';
import type { HousingSuitabilityScore } from '@/types/planning';
import type { ErfRecord } from '@/types/spatial';
import type { Feature, FeatureCollection } from 'geojson';

interface EvaluatedCandidate {
  parcel: ErfRecord;
  score: HousingSuitabilityScore;
}

interface InfillSuitabilityScreenerPanelProps {
  candidateParcels: ErfRecord[];
  onSelectParcel: (parcel: ErfRecord) => void;
  isOpen: boolean;
  onClose: () => void;
}

export const InfillSuitabilityScreenerPanel: React.FC<InfillSuitabilityScreenerPanelProps> = ({
  candidateParcels,
  onSelectParcel,
  isOpen,
  onClose,
}) => {
  const [isMinimized, setIsMinimized] = useState<boolean>(false);
  const [minScoreFilter, setMinScoreFilter] = useState<number>(50);

  const { setFeatures, clearScratchpad, isVisible } = useAgentScratchpadStore();

  // Evaluate candidate parcels
  const evaluatedCandidates = useMemo<EvaluatedCandidate[]>(() => {
    if (!candidateParcels || candidateParcels.length === 0) return [];

    return candidateParcels.map(parcel => {
      const score = HousingSuitabilityService.evaluateParcelSuitability(parcel as any);
      return { parcel, score };
    }).sort((a, b) => b.score.compositeScore - a.score.compositeScore);
  }, [candidateParcels]);

  // Filter candidates by score threshold
  const filteredCandidates = useMemo(() => {
    return evaluatedCandidates.filter(c => c.score.compositeScore >= minScoreFilter);
  }, [evaluatedCandidates, minScoreFilter]);

  // Synchronize top candidate parcels to agentScratchpadStore on map
  useEffect(() => {
    if (!isOpen || filteredCandidates.length === 0) return;

    const features: Feature[] = filteredCandidates.slice(0, 20).map(({ parcel, score }) => {
      const lng = parcel.center?.lng ?? (Array.isArray(parcel.center) ? parcel.center[0] : 18.4241);
      const lat = parcel.center?.lat ?? (Array.isArray(parcel.center) ? parcel.center[1] : -33.9249);
      const radiusM = Math.sqrt(Number(parcel.areaSqm || 500) / Math.PI);

      // Create approximate circular polygon for parcel footprint on scratchpad
      const points: [number, number][] = [];
      const steps = 16;
      const latConversion = 111320;
      const lngConversion = 111320 * Math.cos((lat * Math.PI) / 180);

      for (let i = 0; i <= steps; i++) {
        const angle = (i * 2 * Math.PI) / steps;
        const dLng = (radiusM * Math.cos(angle)) / lngConversion;
        const dLat = (radiusM * Math.sin(angle)) / latConversion;
        points.push([Number((lng + dLng).toFixed(6)), Number((lat + dLat).toFixed(6))]);
      }

      const color =
        score.compositeScore >= 75 ? '#10b981' : score.compositeScore >= 50 ? '#f59e0b' : '#ef4444';

      return {
        type: 'Feature',
        properties: {
          erfNumber: parcel.erfNumber || parcel.id,
          suburb: parcel.suburb || 'Cape Town Metro',
          zoning: parcel.zoning || 'SR1',
          suitabilityScore: score.compositeScore,
          suitabilityTier: score.tier,
          housingYieldUnits: score.estimatedHousingYieldUnits,
          color,
          toolName: 'infill_suitability_screener',
        },
        geometry: {
          type: 'Polygon',
          coordinates: [points],
        },
      };
    });

    const fc: FeatureCollection = {
      type: 'FeatureCollection',
      features,
    };

    setFeatures(fc, `Infill Housing Screener (${filteredCandidates.length} candidate erven)`);
  }, [isOpen, filteredCandidates, setFeatures]);

  if (!isOpen) return null;

  const handleClear = () => {
    clearScratchpad();
    onClose();
  };

  return (
    <div className="fixed bottom-6 left-6 z-30 w-96 rounded-2xl border border-surface-700/80 bg-surface-900/95 p-4 text-surface-200 shadow-2xl backdrop-blur-xl transition-all">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-surface-700/60 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
            <Building className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-xs font-bold tracking-wide text-surface-100 flex items-center gap-1.5">
              Infill Housing Screener
              <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-400 ring-1 ring-emerald-500/20">
                MCDA Live
              </span>
            </h3>
            <p className="text-[11px] text-surface-400">
              {filteredCandidates.length} candidates in active catchment
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={() => setIsMinimized(!isMinimized)}
            className="rounded p-1 text-surface-400 hover:bg-surface-800 hover:text-surface-200"
            title={isMinimized ? 'Expand' : 'Minimize'}
          >
            {isMinimized ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          <button
            onClick={handleClear}
            className="rounded p-1 text-surface-400 hover:bg-surface-800 hover:text-surface-200"
            title="Close Screener"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {!isMinimized && (
        <div className="mt-3 space-y-3">
          {/* Controls Bar */}
          <div className="flex items-center justify-between gap-2 rounded-lg bg-surface-800/60 p-2 text-xs">
            <div className="flex items-center gap-1.5">
              <Filter className="h-3.5 w-3.5 text-surface-400" />
              <span className="text-[11px] text-surface-300">Min Score:</span>
              <span className="font-mono text-[11px] font-bold text-emerald-400">
                {minScoreFilter}
              </span>
            </div>
            <input
              type="range"
              min={20}
              max={80}
              step={5}
              value={minScoreFilter}
              onChange={e => setMinScoreFilter(Number(e.target.value))}
              className="h-1.5 w-28 cursor-pointer accent-emerald-500"
            />
          </div>

          {/* Ranked Candidate List */}
          <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
            {filteredCandidates.length === 0 ? (
              <p className="py-4 text-center text-xs text-surface-500 italic">
                No candidate parcels meet score threshold &ge; {minScoreFilter}.
              </p>
            ) : (
              filteredCandidates.map(({ parcel, score }, idx) => {
                const isHigh = score.compositeScore >= 75;
                const isModerate = score.compositeScore >= 50 && score.compositeScore < 75;
                const tierColor = isHigh
                  ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30'
                  : isModerate
                  ? 'text-amber-400 bg-amber-500/10 border-amber-500/30'
                  : 'text-rose-400 bg-rose-500/10 border-rose-500/30';

                return (
                  <div
                    key={parcel.id || idx}
                    className="flex items-center justify-between gap-2 rounded-xl border border-surface-700/60 bg-surface-800/40 p-2.5 transition hover:border-emerald-500/40 hover:bg-surface-800/80"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-surface-400">
                          #{idx + 1}
                        </span>
                        <h4 className="truncate text-xs font-semibold text-surface-100">
                          Erf {parcel.erfNumber || parcel.id}
                        </h4>
                        <span className="rounded bg-surface-700/60 px-1 py-0.5 text-[9px] font-mono text-surface-300">
                          {parcel.zoning || 'SR1'}
                        </span>
                      </div>
                      <p className="text-[10px] text-surface-400 truncate mt-0.5">
                        {parcel.suburb || 'Cape Town Metro'} • {parcel.areaSqm ? `${Math.round(parcel.areaSqm)} m²` : '500 m²'} • Yield: ~{score.estimatedHousingYieldUnits} units
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <div className={`rounded-lg border px-2 py-1 text-center font-mono ${tierColor}`}>
                        <span className="block text-xs font-bold leading-none">
                          {score.compositeScore}
                        </span>
                        <span className="block text-[8px] uppercase tracking-tighter mt-0.5">
                          {isHigh ? 'High' : isModerate ? 'Mod' : 'Low'}
                        </span>
                      </div>

                      <button
                        onClick={() => onSelectParcel(parcel)}
                        className="rounded-lg bg-surface-700/80 p-1.5 text-surface-300 transition hover:bg-emerald-600 hover:text-white"
                        title="Inspect Parcel"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Results Summary Section */}
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="mt-4 border-t border-surface-700/60 pt-3 space-y-3"
          >
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-lg bg-surface-800/40 p-2 text-center">
                <span className="block text-lg font-bold text-emerald-400 font-mono">
                  {filteredCandidates.length}
                </span>
                <span className="block text-[9px] uppercase tracking-wider text-surface-400 mt-0.5">
                  Qualifying
                </span>
              </div>
              <div className="rounded-lg bg-surface-800/40 p-2 text-center">
                <span className="block text-lg font-bold text-cyan-400 font-mono">
                  {Math.round(filteredCandidates.reduce((sum, c) => sum + Number(c.parcel.areaSqm || 500), 0) / 1000)}k
                </span>
                <span className="block text-[9px] uppercase tracking-wider text-surface-400 mt-0.5">
                  Est Area (m²)
                </span>
              </div>
              <div className="rounded-lg bg-surface-800/40 p-2 text-center">
                <span className="block text-lg font-bold text-amber-400 font-mono">
                  {filteredCandidates.length ? Math.round(filteredCandidates.reduce((sum, c) => sum + c.score.compositeScore, 0) / filteredCandidates.length) : 0}
                </span>
                <span className="block text-[9px] uppercase tracking-wider text-surface-400 mt-0.5">
                  Avg Score
                </span>
              </div>
            </div>

            <button
              onClick={() => {
                const reportContent = `# Infill Suitability Screening Report\n\nGenerated: ${new Date().toISOString()}\n\n## Summary\n- Candidates Passing Threshold (${minScoreFilter}+): ${filteredCandidates.length}\n- Total Estimated Area: ${Math.round(filteredCandidates.reduce((sum, c) => sum + Number(c.parcel.areaSqm || 500), 0))} m²\n- Average Suitability Score: ${filteredCandidates.length ? Math.round(filteredCandidates.reduce((sum, c) => sum + c.score.compositeScore, 0) / filteredCandidates.length) : 0}\n\n## Top Candidates\n${filteredCandidates.slice(0, 10).map((c, i) => `${i + 1}. Erf ${c.parcel.erfNumber || c.parcel.id} - Score: ${c.score.compositeScore} - Yield: ~${c.score.estimatedHousingYieldUnits} units`).join('\n')}`;
                const blob = new Blob([reportContent], { type: 'text/markdown' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `infill-screening-report-${new Date().toISOString().split('T')[0]}.md`;
                a.click();
                URL.revokeObjectURL(url);
              }}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-surface-800/80 hover:bg-surface-700 py-2 text-xs font-semibold text-surface-200 transition-colors"
            >
              <Download className="h-4 w-4" />
              Generate Screening Report
            </button>
            
            <div className="flex items-center justify-between border-t border-surface-700/60 pt-2 text-[10px] text-surface-400">
              <span className="flex items-center gap-1 text-emerald-400">
                <CheckCircle2 className="h-3 w-3" />
                Live on MapLibre Canvas
              </span>
              <button
                onClick={handleClear}
                className="text-surface-400 hover:text-surface-200 underline cursor-pointer"
              >
                Clear Overlay
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
};
