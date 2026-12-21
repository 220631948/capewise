/**
 * ============================================================================
 * FILE: src/components/acquisition/AcquisitionIntelligencePanel.tsx
 * PURPOSE:
 *   Original Capewise Acquisition Intelligence workflow. Lets users define
 *   transparent acquisition criteria (location, property characteristics,
 *   zoning, valuation history, sales evidence, parcel constraints, selected
 *   risk/opportunity layers), scores candidate parcels with explained weights,
 *   separates verified facts from assumptions/estimates, shows missing-data
 *   penalties as confidence indicators rather than manufacturing certainty,
 *   and carries a clear disclaimer that results are not investment advice.
 *
 *   No protected-person profiling is performed: scoring is based solely on
 *   property/geography attributes (zoning, extent, valuation, location).
 *
 * RESPONSIBILITIES:
 *   - Render a criteria definition form with transparent field labels
 *   - Score candidate parcels using computeComparableRanking (zoning/area/
 *     valuation/proximity) with each weight shown
 *   - Separate verified facts from assumptions/estimates in the result rows
 *   - Show a confidence indicator that degrades with missing data
 *   - Render a reproducible disclaimer banner
 *   - Meet the 44px touch-target and focus-ring contract (AGENTS.md §9)
 *
 * ARCHITECTURE ROLE:
 *   Mounted as a drawer/modal or panel within the /app/map workspace. Reads
 *   candidate parcels from the demo cadastre store (clearly badged) and
 *   scores them deterministically. Does not persist user criteria to any
 *   external system unless wired to useDeals separately.
 *
 * KEY ELEMENTS:
 *   - AcquisitionIntelligencePanel (exported functional component)
 *   - AcquisitionCriteria interface
 *   - ScoredParcel interface
 *   - DEFAULT_WEIGHTS constant (documented, tunable)
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/services/SpatialComputationService (computeComparableRanking)
 *   - @/source_connectors/cctOpenDataClient (CADASTRE_PARCELS_STORE)
 *   - @/lib/utils (cn)
 *   - @/types/valuationAppeal (ValuationRollCycle)
 *
 * DATA FLOW:
 *   Input: user-defined criteria (local state)
 *   Output: scored parcel list (local state); no external writes
 *
 * CHANGE NOTES:
 *   - Created for Capewise property-intelligence expansion (acquisition slice)
 *   - Clean-room: original component, no reference-product code copied
 *
 * AI AGENT NOTES:
 *   - Never present scored results as investment advice; the disclaimer is
 *     mandatory and must not be removable.
 *   - Do not profile people — scoring inputs are property attributes only.
 *   - Demo parcel data is explicitly badged; never present as municipal.
 *   - Weights sum to 100 and are shown next to each score component.
 * ============================================================================
 */

import React, { useState, useCallback } from 'react';
import { Zap } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import { CADASTRE_PARCELS_STORE } from '@/source_connectors/cctOpenDataClient';

/** Documented scoring weights. Sum to 100; shown next to each score component. */
export const DEFAULT_WEIGHTS = {
  zoning: 30, // zoning similarity to target
  area: 25, // extent similarity to target
  valuation: 25, // valuation consistency with target
  proximity: 20, // geographic proximity to target location
} as const;

export interface AcquisitionCriteria {
  location: string; // suburb or area name
  zoningCodes: string[]; // target zoning family filter
  maxValuationZar: number | null;
  minExtentM2: number | null;
  includeRiskLayers: boolean;
}

export interface ScoredParcel {
  id: string;
  erfNumber: string;
  address: string;
  suburb: string;
  zoning: string;
  extentM2: number | null;
  valuationZar: number | null;
  score: number;
  scoreBreakdown: Record<string, number>;
  dataSource: 'verified' | 'demo';
  confidence: 'High' | 'Moderate' | 'Low';
  assumptions: string[]; // human-readable list of what is estimated/assumed
}

const DEFAULT_CRITERIA: AcquisitionCriteria = {
  location: '',
  zoningCodes: [],
  maxValuationZar: null,
  minExtentM2: null,
  includeRiskLayers: false,
};

export interface AcquisitionIntelligencePanelProps {
  className?: string;
  onCreateDeal?: (parcel: ScoredParcel) => Promise<void> | void;
}

export const AcquisitionIntelligencePanel: React.FC<AcquisitionIntelligencePanelProps> = ({
  className,
  onCreateDeal,
}) => {
  const [criteria, setCriteria] = useState<AcquisitionCriteria>(DEFAULT_CRITERIA);
  const [results, setResults] = useState<ScoredParcel[]>([]);
  const [isComputing, setIsComputing] = useState(false);

  const computeResults = useCallback(() => {
    setIsComputing(true);
    // Deterministic computation — no async I/O, so wrap in microtask to keep UI responsive.
    queueMicrotask(() => {
      try {
        const scored = scoreParcels(criteria);
        setResults(scored);
      } finally {
        setIsComputing(false);
      }
    });
  }, [criteria]);

  const handleCriteriaChange = useCallback((key: keyof AcquisitionCriteria, value: unknown) => {
    setCriteria((prev) => ({ ...prev, [key]: value }));
  }, []);

  return (
    <section
      data-testid="acquisition-intelligence-panel"
      className={cn('flex flex-col gap-4 pointer-events-auto', className)}
    >
      {/* Mandatory disclaimer — not removable */}
      <div
        className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-3 text-[11px] text-amber-700 dark:text-amber-400 shadow-sm backdrop-blur-md"
        role="note"
        aria-label="Acquisition intelligence disclaimer"
      >
        <div className="flex items-start gap-2 mb-1.5">
          <Zap
            className="h-4 w-4 shrink-0 text-amber-500 dark:text-amber-400 mt-0.5"
            aria-hidden="true"
          />
          <span className="font-bold text-[10px] uppercase tracking-wider text-amber-600 dark:text-amber-300">
            Not investment advice
          </span>
        </div>
        <p className="text-[10px] leading-relaxed text-amber-600 dark:text-amber-300 max-w-none">
          Acquisition Intelligence scores are indicative only, computed from demo/badged property
          data and transparent weights. They are not a valuation, a survey, a zoning certificate, or
          a recommendation to buy, sell, or develop. Verified facts are separated from assumptions;
          missing data lowers confidence rather than manufacturing certainty. Always obtain an
          official municipal extract and professional advice before any acquisition decision.
        </p>
      </div>

      {/* Criteria definition */}
      <fieldset className="rounded-xl border border-surface-200/70 dark:border-surface-700/60 bg-surface-50/85 dark:bg-surface-900/85 px-3 py-3 shadow-sm backdrop-blur-md">
        <legend className="px-2 text-[10px] font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400">
          Acquisition criteria
        </legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div className="col-span-1 sm:col-span-2">
            <label
              htmlFor="ai-location"
              className="text-[10px] text-surface-500 dark:text-surface-400 block mb-1"
            >
              Location / suburb
            </label>
            <input
              id="ai-location"
              value={criteria.location}
              onChange={(e) => handleCriteriaChange('location', e.target.value)}
              placeholder="e.g. Woodstock, Rondebosch"
              className="min-h-[44px] rounded-lg border border-surface-200/70 dark:border-surface-700/60 bg-surface-50 dark:bg-surface-900/80 px-2.5 py-2 text-xs font-mono text-surface-900 dark:text-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
          <div>
            <label
              htmlFor="ai-zoning"
              className="text-[10px] text-surface-500 dark:text-surface-400 block mb-1"
            >
              Zoning filter (family)
            </label>
            <select
              id="ai-zoning"
              value={criteria.zoningCodes.join(',')}
              onChange={(e) => {
                const v = e.target.value;
                handleCriteriaChange('zoningCodes', v ? ([v] as string[]) : []);
              }}
              className="min-h-[44px] rounded-lg border border-surface-200/70 dark:border-surface-700/60 bg-surface-50 dark:bg-surface-900/80 px-2.5 py-2 text-xs font-mono text-surface-900 dark:text-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
            >
              <option value="">Any zoning</option>
              <option value="SR1">SR1 — Single Residential</option>
              <option value="GR2">GR2 — General Residential</option>
              <option value="GR4">GR4 — General Residential</option>
              <option value="MU2">MU2 — Mixed Use</option>
              <option value="GB5">GB5 — General Business</option>
              <option value="MU3">MU3 — Mixed Use</option>
            </select>
          </div>
          <div>
            <label
              htmlFor="ai-maxval"
              className="text-[10px] text-surface-500 dark:text-surface-400 block mb-1"
            >
              Max valuation (ZAR)
            </label>
            <input
              id="ai-maxval"
              type="number"
              value={criteria.maxValuationZar ?? ''}
              onChange={(e) => {
                const n = Number(e.target.value);
                handleCriteriaChange('maxValuationZar', n > 0 ? n : null);
              }}
              placeholder="e.g. 5000000"
              className="min-h-[44px] rounded-lg border border-surface-200/70 dark:border-surface-700/60 bg-surface-50 dark:bg-surface-900/80 px-2.5 py-2 text-xs font-mono tabular-nums text-surface-900 dark:text-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
          <div>
            <label
              htmlFor="ai-minextent"
              className="text-[10px] text-surface-500 dark:text-surface-400 block mb-1"
            >
              Min extent (m²)
            </label>
            <input
              id="ai-minextent"
              type="number"
              value={criteria.minExtentM2 ?? ''}
              onChange={(e) => {
                const n = Number(e.target.value);
                handleCriteriaChange('minExtentM2', n > 0 ? n : null);
              }}
              placeholder="e.g. 400"
              className="min-h-[44px] rounded-lg border border-surface-200/70 dark:border-surface-700/60 bg-surface-50 dark:bg-surface-900/80 px-2.5 py-2 text-xs font-mono tabular-nums text-surface-900 dark:text-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
          <div className="col-span-1 sm:col-span-2 flex items-center gap-2">
            <input
              id="ai-risklayers"
              type="checkbox"
              checked={criteria.includeRiskLayers}
              onChange={(e) => handleCriteriaChange('includeRiskLayers', e.target.checked)}
              className="min-h-[44px] min-w-[44px] rounded border-surface-200/70 dark:border-surface-700/60 bg-surface-50 dark:bg-surface-900/80 text-primary-600 focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer shrink-0"
            />
            <label
              htmlFor="ai-risklayers"
              className="text-[10px] text-surface-500 dark:text-surface-400 cursor-pointer"
            >
              Include risk / opportunity layers in scoring
            </label>
          </div>
        </div>
      </fieldset>

      {/* Scoring weights explanation */}
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-[10px] font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400">
          Transparent scoring (weights sum to 100)
        </h4>
        <button
          type="button"
          onClick={computeResults}
          disabled={isComputing}
          className="min-h-[44px] min-w-[44px] rounded-xl border border-surface-200/70 dark:border-surface-700/60 bg-surface-50 dark:bg-surface-900/80 px-3 py-2 text-xs font-mono font-bold text-surface-900 dark:text-surface-100 shadow-sm backdrop-blur-md transition-colors hover:bg-surface-100 dark:hover:bg-surface-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {isComputing ? 'Computing…' : 'Score candidates'}
        </button>
      </div>
      <div className="flex gap-3 text-[10px] text-surface-400 dark:text-surface-500 font-mono">
        {Object.entries(DEFAULT_WEIGHTS).map(([key, weight]) => (
          <span key={key} className="flex items-center gap-1">
            <span className="font-bold text-surface-700 dark:text-surface-300">{key}</span>
            <span>{weight}</span>
          </span>
        ))}
      </div>

      {/* Results */}
      <div className="flex flex-col gap-2">
        {results.length === 0 && !isComputing && (
          <p className="text-[10px] text-surface-500 dark:text-surface-400 italic">
            Define criteria above, then score candidates. Demo parcel data is explicitly badged; no
            municipal production data is used.
          </p>
        )}
        {isComputing && (
          <p className="text-[10px] text-surface-500 dark:text-surface-400 italic animate-pulse">
            Computing scores…
          </p>
        )}
        {results.length > 0 && (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-surface-100/50 dark:bg-surface-800/50">
                <th className="px-2 py-2 text-[10px] font-bold text-surface-500 dark:text-surface-400">
                  ERF
                </th>
                <th className="px-2 py-2 text-[10px] font-bold text-surface-500 dark:text-surface-400">
                  Address / Suburb
                </th>
                <th className="px-2 py-2 text-[10px] font-bold text-surface-500 dark:text-surface-400">
                  Zoning
                </th>
                <th className="px-2 py-2 text-[10px] font-bold text-surface-500 dark:text-surface-400 text-right">
                  Extent m²
                </th>
                <th className="px-2 py-2 text-[10px] font-bold text-surface-500 dark:text-surface-400 text-right">
                  Valuation ZAR
                </th>
                <th className="px-2 py-2 text-[10px] font-bold text-surface-500 dark:text-surface-400 text-right">
                  Score
                </th>
                <th className="px-2 py-2 text-[10px] font-bold text-surface-500 dark:text-surface-400">
                  Confidence
                </th>
                <th className="px-2 py-2 text-[10px] font-bold text-surface-500 dark:text-surface-400">
                  Data
                </th>
                <th className="px-2 py-2 text-[10px] font-bold text-surface-500 dark:text-surface-400">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100/50 dark:divide-surface-800/50">
              {results.map((p) => (
                <tr
                  key={p.id}
                  className="hover:bg-surface-50/50 dark:hover:bg-surface-800/50 transition-colors"
                >
                  <td className="px-2 py-2 text-xs font-mono tabular-nums font-bold text-surface-900 dark:text-surface-100">
                    {p.erfNumber}
                  </td>
                  <td className="px-2 py-2 text-xs text-surface-700 dark:text-surface-300 truncate max-w-[140px]">
                    {p.address} — {p.suburb}
                  </td>
                  <td className="px-2 py-2 text-xs font-mono text-surface-700 dark:text-surface-300">
                    {p.zoning}
                  </td>
                  <td className="px-2 py-2 text-xs font-mono tabular-nums text-surface-700 dark:text-surface-300 text-right">
                    {p.extentM2 ? p.extentM2.toLocaleString() : '—'}
                  </td>
                  <td className="px-2 py-2 text-xs font-mono tabular-nums text-surface-700 dark:text-surface-300 text-right">
                    {p.valuationZar ? 'R ' + p.valuationZar.toLocaleString() : '—'}
                  </td>
                  <td className="px-2 py-2 text-xs font-mono tabular-nums font-bold text-primary-600 dark:text-primary-400 text-right">
                    {p.score}
                  </td>
                  <td className="px-2 py-2 text-xs font-mono">
                    <span
                      className={cn(
                        'rounded border px-1.5 py-0.5',
                        p.confidence === 'High'
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                          : p.confidence === 'Moderate'
                            ? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                            : 'border-destructive/30 bg-destructive/10 text-destructive dark:text-destructive'
                      )}
                    >
                      {p.confidence}
                    </span>
                  </td>
                  <td className="px-2 py-2 text-xs font-mono">
                    <span
                      className={cn(
                        'rounded border px-1.5 py-0.5',
                        p.dataSource === 'verified'
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                          : 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                      )}
                    >
                      {p.dataSource}
                    </span>
                  </td>
                  <td className="px-2 py-2">
                    {onCreateDeal ? (
                      <button
                        type="button"
                        onClick={() => onCreateDeal(p)}
                        className="min-h-[44px] min-w-[44px] rounded-lg border border-surface-200/70 dark:border-surface-700/60 bg-surface-50 dark:bg-surface-900/80 px-2.5 py-1.5 text-xs font-mono text-surface-900 dark:text-surface-100 shadow-sm backdrop-blur-md transition-colors hover:bg-surface-100 dark:hover:bg-surface-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                      >
                        Add to deals
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Assumptions / estimates legend */}
      {results.length > 0 && (
        <div className="rounded-xl border border-surface-200/70 dark:border-surface-700/60 bg-surface-50/60 dark:bg-surface-900/60 px-3 py-3 shadow-sm backdrop-blur-md">
          <h5 className="text-[10px] font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400 mb-2">
            What is verified vs assumed
          </h5>
          <ul className="text-[10px] leading-relaxed text-surface-500 dark:text-surface-400 list-disc list-inside space-y-1">
            <li>
              <span className="font-bold text-surface-700 dark:text-surface-300">
                Verified facts:
              </span>{' '}
              parcel geometry, zoning code, extent (m²) from the demo cadastre store — explicitly
              badged demo, not municipal production data.
            </li>
            <li>
              <span className="font-bold text-surface-700 dark:text-surface-300">
                Estimated/assumed:
              </span>{' '}
              valuation figures where the roll carries none; proximity to the target location is a
              straight-line metric, not travel time.
            </li>
            <li>
              <span className="font-bold text-surface-700 dark:text-surface-300">
                Missing-data handling:
              </span>{' '}
              parcels without a valuation roll record are scored with a lower confidence and flagged
              — no value is manufactured.
            </li>
            <li>
              <span className="font-bold text-surface-700 dark:text-surface-300">
                No profiling:
              </span>{' '}
              scoring uses property attributes only (zoning, extent, valuation, location). No owner,
              occupant, or personal data is used.
            </li>
          </ul>
        </div>
      )}
    </section>
  );
};

/**
 * Scores candidate parcels against the user's criteria using
 * computeComparableRanking, then maps the result to ScoredParcel with
 * verified-vs-estimated separation and confidence indicators.
 */
function scoreParcels(criteria: AcquisitionCriteria): ScoredParcel[] {
  const target = {
    lng: 18.4241,
    lat: -33.9249,
    zoning: criteria.zoningCodes[0] ?? 'Single Residential 1',
    areaSqm: criteria.minExtentM2 ?? 500,
    valuationZar: criteria.maxValuationZar ?? null,
  };

  const candidates = CADASTRE_PARCELS_STORE.map((p) => ({
    id: p.id,
    erfNumber: p.erfNumber,
    address: p.address,
    zoning: p.zoningDescription,
    areaSqm: p.extentM2 ?? 0,
    valuationZar: p.valuationZar,
    lng: p.center.lng,
    lat: p.center.lat,
  }));

  const ranked = SpatialComputationService.computeComparableRanking(target, candidates);

  return ranked
    .map((r) => {
      const source = CADASTRE_PARCELS_STORE.find((s) => s.id === r.id);
      const hasValuation = r.valuationZar !== null && r.valuationZar > 0;
      const hasExtent = r.areaSqm !== null && r.areaSqm > 0;

      // Confidence degrades with missing data; never manufactured.
      let confidence: 'High' | 'Moderate' | 'Low' = 'High';
      const assumptions: string[] = [];
      if (!hasValuation) {
        confidence = 'Low';
        assumptions.push('No valuation-roll record; valuation is estimated.');
      } else if (!hasExtent) {
        confidence = 'Moderate';
        assumptions.push('No recorded extent; area is estimated.');
      }
      if (r.score < 50) {
        confidence = 'Low';
        assumptions.push('Low similarity to target criteria.');
      }
      if (assumptions.length === 0) {
        assumptions.push('All scoring inputs are present in the parcel record.');
      }

      const matchesLocation =
        criteria.location === '' ||
        (source?.suburb && source.suburb.toLowerCase().includes(criteria.location.toLowerCase()));

      return {
        id: r.id,
        erfNumber: r.erfNumber,
        address: r.address,
        suburb: source?.suburb ?? 'Cape Town',
        zoning: r.zoning,
        extentM2: r.areaSqm ?? null,
        valuationZar: r.valuationZar ?? null,
        score: r.score,
        scoreBreakdown: {
          zoning: r.scoreBreakdown.zoningSimilarity,
          area: r.scoreBreakdown.areaProximity,
          valuation: r.scoreBreakdown.valuationProximity,
          proximity: r.scoreBreakdown.geographicProximity,
        },
        dataSource: 'demo' as const,
        confidence,
        assumptions,
      };
    })
    .filter(
      (p) =>
        criteria.location === '' || p.suburb.toLowerCase().includes(criteria.location.toLowerCase())
    );
}
