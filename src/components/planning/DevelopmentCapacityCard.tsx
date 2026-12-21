/**
 * ============================================================
 * FILE: src/components/planning/DevelopmentCapacityCard.tsx
 * PURPOSE:
 *   UI card component for Development Capacity Analysis (Part D.16).
 *   Displays per-suburb development capacity metrics with statutory
 *   estimates, provenance badges, and drill-down capability.
 *
 * RESPONSIBILITIES:
 *   - Render suburb-level capacity aggregates as cards
 *   - Display total GFA, coverage, potential units, floor factor
 *   - Show provenance badge (estimated) and statutory disclaimer
 *   - Allow drill-down to parcel-level details
 *
 * ARCHITECTURE ROLE:
 *   Phase 2 (Urban Analysis Foundation). Part D.16 Development Capacity
 *   Analysis. Consumes DevelopmentCapacityAnalysisService results.
 *
 * KEY ELEMENTS:
 *   - DevelopmentCapacityCard (main component)
 *   - SuburbCapacityRow (sub-component for list view)
 *
 * DEPENDENCIES:
 *   - React
 *   - @/components/ui/Card, ConfidenceBadge
 *   - @/services/planning/developmentCapacityAnalysisService
 *   - @/hooks/useGeographicScope
 *
 * DATA FLOW:
 *   Input:
 *     DevelopmentCapacityAnalysisResult from service
 *     activeSuburbs from useGeographicScope
 *   Output:
 *     Interactive card grid with per-suburb metrics
 *
 * CHANGE NOTES:
 *   - 2026-11-12: Created for Phase 2 (Urban Analysis Foundation)
 *   - All values marked as ESTIMATED with statutory disclaimer
 *   - Uses DataProvenance enum from developmentCapacityAnalysisService
 * ============================================================
 */

import React, { useEffect, useState } from 'react';
import { Building, TrendingUp, Layers, AlertTriangle, ChevronDown, ChevronUp, MapPin, Layers as LayersIcon } from 'lucide-react';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/components/ui/Card';
import { ConfidenceBadge } from '@/components/ui/ConfidenceBadge';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { useGeographicScope } from '@/hooks/useGeographicScope';
import { calculateCapacityFromDemoStore } from '@/services/planning/developmentCapacityAnalysisService';

interface SuburbCapacityRowProps {
  suburb: string;
  parcelCount: number;
  totalAreaSqm: number;
  totalMaxGfaSqm: number;
  totalMaxCoverageSqm: number;
  totalPotentialUnits: number | null;
  avgFloorFactor: number;
  isExpanded: boolean;
  onToggle: () => void;
  provenance: string;
}

export const SuburbCapacityRow: React.FC<SuburbCapacityRowProps> = ({
  suburb,
  parcelCount,
  totalAreaSqm,
  totalMaxGfaSqm,
  totalMaxCoverageSqm,
  totalPotentialUnits,
  avgFloorFactor,
  isExpanded,
  onToggle,
  provenance,
}) => {
  return (
    <div className="border border-surface-200 dark:border-surface-700 rounded-xl p-4 hover:bg-surface-50 dark:hover:bg-surface-800/50 transition-colors">
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <MapPin className="h-4 w-4 text-primary-500 shrink-0" />
            <span className="font-semibold text-surface-900 dark:text-surface-100 truncate">{suburb}</span>
            <ConfidenceBadge tier={provenance.toUpperCase() as any} size="sm" />
          </div>
          <div className="flex items-center gap-4 text-sm text-surface-600 dark:text-surface-400 mt-1">
            <span className="flex items-center gap-1"><LayersIcon className="h-3.5 w-3.5" /> {parcelCount} parcels</span>
            <span className="flex items-center gap-1"><MapPin className="h-3.5 w-3.5" /> {totalAreaSqm.toLocaleString()} m²</span>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <IconButton
            type="button"
            variant="ghost"
            size="sm"
            icon={isExpanded ? ChevronDown : ChevronUp}
            label={isExpanded ? `Collapse ${suburb} development capacity details` : `Expand ${suburb} development capacity details`}
            aria-expanded={isExpanded}
            onClick={onToggle}
          />
        </div>
      </div>

      {isExpanded && (
        <div className="mt-4 pt-4 border-t border-surface-200 dark:border-surface-700 animate-fadeIn">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="bg-surface-50 dark:bg-surface-800/50 rounded-lg p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400 mb-1">
                Max GFA
              </div>
              <div className="text-lg font-bold text-surface-900 dark:text-surface-100">
                {totalMaxGfaSqm.toLocaleString()} m²
              </div>
            </div>
            <div className="bg-surface-50 dark:bg-surface-800/50 rounded-lg p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400 mb-1">
                Max Coverage
              </div>
              <div className="text-lg font-bold text-surface-900 dark:text-surface-100">
                {totalMaxCoverageSqm.toLocaleString()} m²
              </div>
            </div>
            <div className="bg-surface-50 dark:bg-surface-800/50 rounded-lg p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400 mb-1">
                Potential Units
              </div>
              <div className="text-lg font-bold text-surface-900 dark:text-surface-100">
                {totalMaxGfaSqm > 0 ? Math.floor(totalMaxGfaSqm / 35).toLocaleString() : '—'}
              </div>
            </div>
            <div className="bg-surface-50 dark:bg-surface-800/50 rounded-lg p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400 mb-1">
                Avg Floor Factor
              </div>
              <div className="text-lg font-bold text-surface-900 dark:text-surface-100">
                {avgFloorFactor.toFixed(2)}
              </div>
            </div>
          </div>
          <p className="mt-3 text-[11px] text-surface-500 dark:text-surface-400 italic">
            All values are statutory estimates per DMS 2015. Formal rights require Section 13 zoning certificate.
          </p>
        </div>
      )}
    </div>
  );
};

interface DevelopmentCapacityCardProps {
  /** Optional scope override; if omitted, uses useGeographicScope hook */
  scope?: { activeSuburbs: ReadonlySet<string>; isCitywide: boolean };
  /** Title override */
  title?: string;
  /** Description override */
  description?: string;
  /** Maximum suburbs to show initially */
  maxInitialSuburbs?: number;
}

export const DevelopmentCapacityCard: React.FC<DevelopmentCapacityCardProps> = ({
  scope,
  title = 'Development Capacity Analysis',
  description = 'Theoretical statutory development capacity per suburb under DMS 2015',
  maxInitialSuburbs = 10,
}) => {
  const [result, setResult] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [expandedSuburbs, setExpandedSuburbs] = useState<Set<string>>(new Set());
  const [displayLimit, setDisplayLimit] = useState(maxInitialSuburbs);
  const { activeSuburbs: hookActiveSuburbs, isCitywide: hookIsCitywide } = useGeographicScope();

  const effectiveActiveSuburbs = scope?.activeSuburbs ?? hookActiveSuburbs;
  const effectiveIsCitywide = scope?.isCitywide ?? hookIsCitywide;

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        // Use demo store for now; production would use live cadastre/address points
        const result = calculateCapacityFromDemoStore({
          activeSuburbs: effectiveActiveSuburbs,
          isCitywide: effectiveIsCitywide,
        });
        setResult(result);
      } catch (err) {
        console.error('[DevelopmentCapacityCard] Failed to load capacity data:', err);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [effectiveActiveSuburbs, effectiveIsCitywide]);

  const toggleSuburb = (suburb: string) => {
    setExpandedSuburbs((prev) => {
      const next = new Set(prev);
      if (next.has(suburb)) {
        next.delete(suburb);
      } else {
        next.add(suburb);
      }
      return next;
    });
  };

  if (loading) {
    return (
      <Card className="animate-pulse">
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-20 bg-surface-200 dark:bg-surface-700 rounded-lg" />
            ))}
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!result || result.suburbs.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="text-center py-8 text-surface-500 dark:text-surface-400">
            <p>No development capacity data available for the current scope.</p>
            {effectiveIsCitywide ? (
              <p className="mt-2 text-sm">Select suburbs from the map to see capacity analysis.</p>
            ) : (
              <p className="mt-2 text-sm">No parcels found in the selected suburbs.</p>
            )}
          </div>
        </CardContent>
      </Card>
    );
  }

  const displaySuburbs = result.suburbs.slice(0, displayLimit);
  const hasMore = result.suburbs.length > displayLimit;

  return (
    <Card>
      <CardHeader className="flex flex-col md:flex-row md:items-end md:justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Building className="h-5 w-5 text-primary-500" />
            {title}
          </CardTitle>
          <CardDescription>{description}</CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <ConfidenceBadge tier="ESTIMATED" size="sm" />
          <span className="text-xs text-surface-500 dark:text-surface-400">
            {result.isCitywide ? 'Citywide scope' : `${result.scopeSize} suburb(s) selected`}
          </span>
        </div>
      </CardHeader>

      <CardContent>
        {/* Summary KPIs */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          <div className="bg-surface-50 dark:bg-surface-800/50 rounded-lg p-4">
            <div className="flex items-center gap-2 mb-1">
              <Building className="h-4 w-4 text-primary-500" />
              <span className="text-xs font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400">
                Total Max GFA
              </span>
            </div>
            <div className="text-2xl font-bold text-surface-900 dark:text-surface-100">
              {result.suburbs.reduce((sum: number, s: any) => sum + s.totalMaxGfaSqm, 0).toLocaleString()} m²
            </div>
          </div>
          <div className="bg-surface-50 dark:bg-surface-800/50 rounded-lg p-4">
            <div className="flex items-center gap-2 mb-1">
              <Layers className="h-4 w-4 text-primary-500" />
              <span className="text-xs font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400">
                Max Coverage
              </span>
            </div>
            <div className="text-2xl font-bold text-surface-900 dark:text-surface-100">
              {result.suburbs.reduce((sum: number, s: any) => sum + s.totalMaxCoverageSqm, 0).toLocaleString()} m²
            </div>
          </div>
          <div className="bg-surface-50 dark:bg-surface-800/50 rounded-lg p-4">
            <div className="flex items-center gap-2 mb-1">
              <TrendingUp className="h-4 w-4 text-primary-500" />
              <span className="text-xs font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400">
                Potential Units
              </span>
            </div>
            <div className="text-2xl font-bold text-surface-900 dark:text-surface-100">
              {result.suburbs.reduce((sum: number, s: any) => sum + (s.totalPotentialUnits ?? 0), 0).toLocaleString()}
            </div>
          </div>
          <div className="bg-surface-50 dark:bg-surface-800/50 rounded-lg p-4">
            <div className="flex items-center gap-2 mb-1">
              <Layers className="h-4 w-4 text-primary-500" />
              <span className="text-xs font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400">
                Suburbs Analyzed
              </span>
            </div>
            <div className="text-2xl font-bold text-surface-900 dark:text-surface-100">
              {result.suburbs.length}
            </div>
          </div>
        </div>

        {/* Suburb detail rows */}
        <div className="space-y-3">
          {displaySuburbs.map((s: any) => (
            <SuburbCapacityRow
              key={s.suburb}
              suburb={s.suburb}
              parcelCount={s.parcelCount}
              totalAreaSqm={s.totalAreaSqm}
              totalMaxGfaSqm={s.totalMaxGfaSqm}
              totalMaxCoverageSqm={s.totalMaxCoverageSqm}
              totalPotentialUnits={s.totalPotentialUnits}
              avgFloorFactor={s.avgFloorFactor}
              isExpanded={expandedSuburbs.has(s.suburb)}
              onToggle={() => toggleSuburb(s.suburb)}
              provenance={s.provenance}
            />
          ))}

          {hasMore && (
            <div className="text-center mt-4">
              <Button variant="outline" size="sm" onClick={() => setDisplayLimit(displayLimit + 10)}>
                Show {result.suburbs.length - displayLimit} more suburbs
              </Button>
            </div>
          )}
        </div>

        {/* Statutory disclaimer */}
        <div className="mt-4 p-3 bg-state-warning-bg border border-state-warning-border rounded-lg">
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 text-state-warning shrink-0 mt-0.5" />
            <div className="text-xs text-state-warning">
              <strong>Statutory Advisory:</strong> All figures are theoretical estimates based on City of Cape Town DMS 2015
              statutory parameters. They represent maximum theoretical capacity under current zoning and do not account
              for existing buildings, title deed restrictions, environmental authorizations, or infrastructure capacity.
              Formal development rights require a Section 13 zoning certificate from the City of Cape Town.
            </div>
          </div>
        </div>
      </CardContent>

      <CardFooter className="border-t border-surface-200 dark:border-surface-700">
        <div className="flex items-center justify-between text-xs text-surface-500 dark:text-surface-400">
          <span>Generated: {new Date().toLocaleString()}</span>
          <span>Data: CADASTRE_PARCELS_STORE (DEMO FIXTURE) — not live cadastre</span>
        </div>
      </CardFooter>
    </Card>
  );
};

export default DevelopmentCapacityCard;