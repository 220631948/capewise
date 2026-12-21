/**
 * ============================================================
 * FILE: src/components/planning/ParcelPlanningTab.tsx
 * PURPOSE:
 *   Parcel-level Planning Intelligence tab integrated into the
 *   RightDetailDrawer on /app/map. Provides real-time statutory
 *   development pre-screening, development potential scoring (0-100),
 *   15-minute accessibility isochrone indicators, and climate resilience
 *   auditing for any selected Cape Town parcel.
 *
 * RESPONSIBILITIES:
 *   - Display composite Urban Development Potential Score with sub-score breakdowns
 *   - Allow analyst to configure development proposals (land use, floor area, height, parking)
 *   - Execute deterministic pre-screening against CoCT MPBL bylaws with visual status badges
 *   - Display 15-minute accessibility metrics and walking time to social amenities
 *   - Display multi-hazard climate exposure (Keysers River flood buffer, WUI fire, heat)
 *   - Provide 1-click navigation to the city-scale /app/planning workspace
 *
 * ARCHITECTURE ROLE:
 *   Embedded planning intelligence component consumed by RightDetailDrawer.tsx.
 *
 * KEY ELEMENTS:
 *   - ParcelPlanningTab (exported React.FC)
 *   - DevelopmentRightsCard integration (statutory DMS 2015 rights & HPOZ)
 *   - Development proposal form state and pre-screen evaluation
 *   - Development potential breakdown bars
 *   - Statutory disclaimer card
 *
 * DEPENDENCIES:
 *   - @/types/spatial (ErfRecord)
 *   - @/types/planning (ScreeningAssessment, ParcelPotentialProfile)
 *   - @/services/planning/PlanningScreeningService
 *   - @/services/planning/ParcelPotentialService
 *   - ./DevelopmentRightsCard
 *   - lucide-react, @/components/ui/Button
 *
 * DATA FLOW:
 *   Input:
 *     feature: ErfRecord (selected property)
 *   Output:
 *     Interactive statutory screening results, potential scores, and navigation events
 *
 * CHANGE NOTES:
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *   - Uses surface-* and primary-* tokens matching src/index.css.
 *   - 2026-09-04: Removed hardcoded access/climate snapshots and score
 *     fallbacks; derived summaries come from ParcelPotentialService with
 *     explicit fact/estimate/assumption/missing/action labels, units,
 *     timestamps, confidence, and sources. Fixed nested interactive
 *     Link-greater-Button and added labeled inputs with 44px targets.
 *   - 2026-09-04: Added Suitability & Cryptographic Dossier trigger button
 *     linking to SpatialSuitabilityStudioDrawer.
 *   - 2026-09-10: Added 1-click Link to /app/planning workspace passing focusErf state.
 *   - 2026-09-14: Mounted DevelopmentRightsCard at top of planning tab (Task 4).
 *   - 2026-10-14 (PBI-026 / FEAT-PERM-001): Added segmented sub-navigation
 *     (Rights Matrix DMS 2015, Departure Deltas, Feasibility Dossier) and mounted PermitRightsMatrixView.
 *   - 2026-10-14 (PBI-027 / FEAT-PERM-002): Mounted interactive DepartureDeltaSimulator
 *     under departure_deltas sub-view replacing legacy mock pre-screening form.
 *   - 2026-10-15 (PBI-028 / FEAT-PERM-003): Mounted OpportunityScoreCard
 *     under opportunity_matrix sub-view for statutory envelope and ADR-0025 MCDA scoring.
 *   - 2026-12-11: Mounted StatutoryBlockerSection (StatutoryBlockerAlertCard) wired to
 *     authenticated POST /api/permitwise/parcels/:sg26/blockers.
 *
 * AI AGENT NOTES:
 *   - Must maintain advisory disclaimer: pre-screening aid, NOT municipal approval.
 * ============================================================
 */

import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { ErfRecord } from '@/types/spatial';
import { ParcelPotentialService } from '@/services/planning/ParcelPotentialService';
import { ParcelPotentialProfile } from '@/types/planning';
import { Button } from '@/components/ui/Button';
import { DevelopmentRightsCard } from './DevelopmentRightsCard';
import { DevelopmentPrecedentSection } from './DevelopmentPrecedentSection';
import { StatutoryBlockerSection } from './permitwise/StatutoryBlockerSection';
import type { StatutoryBlockerClientDeps } from '@/services/permitwise/statutoryBlockerClient';
import { PermitRightsMatrixView } from './permitwise/PermitRightsMatrixView';
import { DepartureDeltaSimulator } from './permitwise/DepartureDeltaSimulator';
import { OpportunityScoreCard } from './permitwise/OpportunityScoreCard';
import { Planning3DMassingView } from './permitwise/Planning3DMassingView';
import { FeasibilityDossierExportModal } from './permitwise/FeasibilityDossierExportModal';
import { EnvironmentalHazardCard } from './EnvironmentalHazardCard';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
import {
  Clock,
  Waves,
  Sparkles,
  ArrowRight,
  RefreshCw,
  ShieldCheck,
  FileText
} from 'lucide-react';

export interface ParcelPlanningTabProps {
  feature: ErfRecord;
  constructionYear?: number | null;
  onConstructionYearChange?: (year: number | null) => void;
  blockerClientDeps?: StatutoryBlockerClientDeps;
  blockerDebounceMs?: number;
}

export const ParcelPlanningTab: React.FC<ParcelPlanningTabProps> = ({
  feature,
  constructionYear: propConstructionYear,
  onConstructionYearChange,
  blockerClientDeps,
  blockerDebounceMs,
}) => {
  const navigate = useNavigate();

  // Segmented Sub-View State (PBI-026 / PBI-027 / PBI-028 / PBI-029)
  const [activeSubView, setActiveSubView] = useState<'rights_matrix' | 'departure_deltas' | 'opportunity_matrix' | 'massing_3d' | 'feasibility_dossier'>('rights_matrix');
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);

  // Construction Year state for Section 34 NHRA Screener
  const initialYear = React.useMemo(() => {
    const raw =
      propConstructionYear !== undefined
        ? propConstructionYear
        : (feature as any).yearBuilt ??
          (feature.properties as any)?.yearBuilt ??
          (feature.properties as any)?.constructionYear;
    const num =
      typeof raw === 'number'
        ? raw
        : typeof raw === 'string' && raw.trim() !== ''
        ? Number(raw)
        : null;
    return typeof num === 'number' && Number.isFinite(num) && num > 0 ? Math.round(num) : null;
  }, [feature, propConstructionYear]);

  const [constructionYear, setConstructionYear] = useState<number | null>(initialYear);

  useEffect(() => {
    setConstructionYear(initialYear);
  }, [initialYear]);

  const handleConstructionYearChange = (year: number | null) => {
    setConstructionYear(year);
    onConstructionYearChange?.(year);
  };

  // Potential Profile State
  const [potentialProfile, setPotentialProfile] = useState<ParcelPotentialProfile | null>(null);
  const [isLoadingPotential, setIsLoadingPotential] = useState(true);
  const [potentialError, setPotentialError] = useState<string | null>(null);

  // Environmental Hazard Assessment (PBI-016 / QDR-088)
  const envHazardAssessment = React.useMemo(() => {
    const featAny = feature as unknown as Record<string, any>;
    const lng = feature.center?.lng ?? (featAny.centroidLng as number | undefined) ?? (Array.isArray(featAny.lngLat) ? (featAny.lngLat[0] as number) : undefined);
    const lat = feature.center?.lat ?? (featAny.centroidLat as number | undefined) ?? (Array.isArray(featAny.lngLat) ? (featAny.lngLat[1] as number) : undefined);
    if (lng == null || lat == null || !Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    try {
      if (featAny.geometry && (featAny.geometry.type === 'Polygon' || featAny.geometry.type === 'MultiPolygon')) {
        return EnvironmentalHazardService.evaluateParcelGeometry(featAny as any);
      }
      return EnvironmentalHazardService.evaluateCoordinate([lng, lat]);
    } catch {
      return null;
    }
  }, [feature]);


  const featureRef = React.useRef(feature);
  featureRef.current = feature;

  // Load baseline potential score on mount or feature change
  useEffect(() => {
    let isMounted = true;
    setIsLoadingPotential(true);
    setPotentialError(null);

    ParcelPotentialService.evaluateParcelPotential(featureRef.current)
      .then(profile => {
        if (isMounted) {
          setPotentialProfile(profile);
          setIsLoadingPotential(false);
        }
      })
      .catch(err => {
        console.warn('Failed to compute parcel potential profile:', err);
        if (isMounted) {
          setPotentialError(err instanceof Error ? err.message : 'Potential evaluation failed.');
          setIsLoadingPotential(false);
        }
      });

    return () => { isMounted = false; };
  }, [feature.id, feature.erfNumber]);

  const handleRetryPotential = () => {
    setIsLoadingPotential(true);
    setPotentialError(null);
    ParcelPotentialService.evaluateParcelPotential(feature)
      .then(profile => {
        setPotentialProfile(profile);
        setIsLoadingPotential(false);
      })
      .catch(err => {
        setPotentialError(err instanceof Error ? err.message : 'Potential evaluation failed.');
        setIsLoadingPotential(false);
      });
  };

  const feasibilityTier = !potentialProfile
    ? 'Insufficient data'
    : potentialProfile.developmentPotentialScore >= 75
      ? 'High Feasibility (estimate)'
      : potentialProfile.developmentPotentialScore >= 50
        ? 'Moderate Feasibility (estimate)'
        : 'Constrained (estimate)';


  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Statutory Development Rights & HPOZ Clearance Card */}
      <DevelopmentRightsCard
        feature={feature}
        constructionYear={constructionYear}
        onConstructionYearChange={handleConstructionYearChange}
      />

      {/* Statutory Development Precedent — official building-plan approval history */}
      <DevelopmentPrecedentSection feature={feature} />

      {/* Statutory Hard Blocker & Conditional Gate Screening */}
      <StatutoryBlockerSection
        feature={feature}
        constructionYear={constructionYear}
        clientDeps={blockerClientDeps}
        debounceMs={blockerDebounceMs}
        onSignIn={() => navigate('/signin')}
      />

      {/* Segmented Sub-Navigation Control (PBI-026 / PBI-027 / PBI-028) */}
      <div
        role="tablist"
        aria-label="Planning intelligence sub-views"
        className="flex items-center p-1 bg-surface-100 dark:bg-surface-800 rounded-xl border border-surface-200 dark:border-surface-700 gap-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeSubView === 'rights_matrix'}
          onClick={() => setActiveSubView('rights_matrix')}
          className={`flex-1 py-2 px-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer min-h-[40px] text-center ${
            activeSubView === 'rights_matrix'
              ? 'bg-primary-500 text-white shadow-sm'
              : 'text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100'
          }`}
        >
          Rights Matrix
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeSubView === 'departure_deltas'}
          onClick={() => setActiveSubView('departure_deltas')}
          className={`flex-1 py-2 px-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer min-h-[40px] text-center ${
            activeSubView === 'departure_deltas'
              ? 'bg-primary-500 text-white shadow-sm'
              : 'text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100'
          }`}
        >
          Departures
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeSubView === 'opportunity_matrix'}
          onClick={() => setActiveSubView('opportunity_matrix')}
          className={`flex-1 py-2 px-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer min-h-[40px] text-center ${
            activeSubView === 'opportunity_matrix'
              ? 'bg-primary-500 text-white shadow-sm'
              : 'text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100'
          }`}
        >
          Opportunity
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeSubView === 'massing_3d'}
          onClick={() => setActiveSubView('massing_3d')}
          className={`flex-1 py-2 px-1 text-xs font-bold rounded-lg transition-all cursor-pointer min-h-[40px] text-center ${
            activeSubView === 'massing_3d'
              ? 'bg-primary-500 text-white shadow-sm'
              : 'text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100'
          }`}
        >
          3D Massing
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeSubView === 'feasibility_dossier'}
          onClick={() => setActiveSubView('feasibility_dossier')}
          className={`flex-1 py-2 px-1 text-xs font-bold rounded-lg transition-all cursor-pointer min-h-[40px] text-center ${
            activeSubView === 'feasibility_dossier'
              ? 'bg-primary-500 text-white shadow-sm'
              : 'text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100'
          }`}
        >
          Dossier
        </button>
      </div>

      {/* Sub-View 1: Rights Matrix (DMS 2015) */}
      {activeSubView === 'rights_matrix' && (
        <PermitRightsMatrixView feature={feature} />
      )}

      {/* Sub-View 2: Departure Deltas (Section 42 Simulator) */}
      {activeSubView === 'departure_deltas' && (
        <DepartureDeltaSimulator parcel={feature} />
      )}

      {/* Sub-View 3: Opportunity Matrix (PBI-028 / FEAT-PERM-003) */}
      {activeSubView === 'opportunity_matrix' && (
        <OpportunityScoreCard parcel={feature} />
      )}

      {/* Sub-View 4: 3D Massing Building Envelope (PBI-029 / FEAT-PLAN-001) */}
      {activeSubView === 'massing_3d' && (
        <Planning3DMassingView
          feature={feature}
          onNavigateToDepartures={() => setActiveSubView('departure_deltas')}
          onNavigateToDossier={() => setIsExportModalOpen(true)}
        />
      )}

      {/* Sub-View 3: Feasibility Dossier */}
      {activeSubView === 'feasibility_dossier' && (
        <div className="space-y-4">
          {/* 1. Development Potential Score Hero Card */}
          <div className="p-4 rounded-xl border border-primary-500/30 bg-gradient-to-br from-primary-500/10 via-surface-50 to-surface-100 dark:from-primary-900/40 dark:via-surface-900 dark:to-surface-900 shadow-sm relative overflow-hidden">
            <div className="flex items-start justify-between">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-widest text-primary-600 dark:text-primary-400 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  Urban Development Potential
                </span>
                <h3 className="text-base font-bold text-surface-900 dark:text-surface-100 mt-1">
                  ERF {feature.erfNumber || feature.id}
                </h3>
                <p className="text-xs text-surface-500 mt-0.5">
                  {feature.zoning || 'SR1'} • {feature.areaSqm || (feature.properties as any)?.['SHAPE.STArea()'] || (feature.properties as any)?.extentM2 || 0}m²
                </p>
              </div>

              <div className="text-right">
                <div className="text-3xl font-extrabold text-primary-600 dark:text-primary-400 font-mono" role="status" aria-live="polite">
                  {isLoadingPotential ? '…' : potentialProfile ? `${potentialProfile.developmentPotentialScore}` : '—'}
                  <span className="text-xs font-normal text-surface-400">/100</span>
                </div>
                <span className="text-[10px] font-semibold text-state-success">
                  {isLoadingPotential ? 'Evaluating…' : feasibilityTier}
                </span>
              </div>
            </div>

            {/* Sub-Score Bars */}
            {potentialProfile && (
              <div className="mt-4 pt-3 border-t border-surface-200 dark:border-surface-800 space-y-2 text-xs">
                <div>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-surface-500">Zoning Envelope Capacity</span>
                    <span className="font-semibold text-surface-800 dark:text-surface-200 font-mono">
                      {potentialProfile.scoreBreakdown.zoningCapacityScore}%
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-surface-200 dark:bg-surface-800 rounded-full overflow-hidden">
                    <div 
                      className="h-full bg-primary-500 rounded-full" 
                      style={{ width: `${potentialProfile.scoreBreakdown.zoningCapacityScore}%` }} 
                    />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-surface-500">15-Min Transit & Amenities</span>
                    <span className="font-semibold text-surface-800 dark:text-surface-200 font-mono">
                      {potentialProfile.scoreBreakdown.accessibilityScore}%
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-surface-200 dark:bg-surface-800 rounded-full overflow-hidden">
                    <div 
                      className="h-full bg-state-success rounded-full" 
                      style={{ width: `${potentialProfile.scoreBreakdown.accessibilityScore}%` }} 
                    />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-surface-500">Climate & Catchment Resilience</span>
                    <span className="font-semibold text-surface-800 dark:text-surface-200 font-mono">
                      {potentialProfile.scoreBreakdown.climateResilienceScore}%
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-surface-200 dark:bg-surface-800 rounded-full overflow-hidden">
                    <div 
                      className="h-full bg-primary-500 rounded-full" 
                      style={{ width: `${potentialProfile.scoreBreakdown.climateResilienceScore}%` }} 
                    />
                  </div>
                </div>
              </div>
            )}

            {potentialError && !isLoadingPotential && (
              <div role="alert" className="mt-4 p-3 rounded-lg border border-state-error/30 text-[11px] space-y-2">
                <p className="font-semibold">Potential evaluation unavailable: {potentialError}</p>
                <Button size="sm" variant="secondary" onClick={handleRetryPotential} className="min-h-[44px] text-xs font-semibold cursor-pointer">
                  <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden /> Retry evaluation
                </Button>
              </div>
            )}
            {!potentialProfile && !isLoadingPotential && !potentialError && (
              <p role="status" className="mt-4 p-3 rounded-lg border border-dashed border-surface-200 dark:border-surface-800 text-[11px] text-surface-500">
                [missing] Insufficient verified data to score this parcel. Scores are modeled estimates, not municipal determinations.
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-4">
              <Button
                size="sm"
                variant="primary"
                onClick={() => setIsExportModalOpen(true)}
                className="text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] bg-primary-600 hover:bg-primary-500 text-white shadow-sm"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Export Dossier</span>
              </Button>

              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  window.dispatchEvent(new CustomEvent('capewise:open-suitability-studio', {
                    detail: {
                      selectedParcel: {
                        erfNumber: feature.erfNumber || feature.id,
                        suburb: feature.suburb || feature.allotmentArea || 'Cape Town Metro',
                        zoningCode: feature.zoning || 'GB1',
                        extentM2: Number(feature.areaSqm || 1250),
                        valuationZar: Number(feature.lastValuation || (feature.properties as any)?.currentValuationZar || 4200000),
                        address: feature.address
                      },
                      coordinates: feature.center ? [feature.center.lng, feature.center.lat] : null
                    }
                  }));
                }}
                className="text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] bg-primary-500/10 hover:bg-primary-500/20 text-primary-600 dark:text-primary-400 border-primary-500/30"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-primary-500" />
                <span>Suitability Studio</span>
              </Button>

              <Button
                size="sm"
                variant="secondary"
                onClick={() => navigate('/app/planning', { state: { selectedErf: feature } })}
                className="text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <span>District Studio</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden />
              </Button>
            </div>
            {potentialProfile && (
              <p className="mt-2 text-[10px] text-surface-400 font-mono">Evaluated: {potentialProfile.dataFreshnessTimestamp} • {potentialProfile.licenseAttribution}</p>
            )}
          </div>

          {/* 3. 15-Minute City Snapshot */}
          <div className="bg-surface-50 dark:bg-surface-900 rounded-xl border border-surface-200 dark:border-surface-800 p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100 flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-state-success" aria-hidden />
                15-Minute Urban Access (estimate)
              </span>
              <span className="text-xs font-bold font-mono text-state-success">
                {isLoadingPotential ? '…' : potentialProfile ? `${potentialProfile.scoreBreakdown.accessibilityScore}/100` : '—'}
              </span>
            </div>

            {potentialProfile ? (
              <p className="text-[11px] text-surface-600 dark:text-surface-400 leading-relaxed">
                <span className="font-mono text-surface-400">[estimate]</span> {potentialProfile.fifteenMinuteAccessSummary}
              </p>
            ) : (
              <p role="status" className="text-[11px] text-surface-500 italic">[missing] Accessibility snapshot unavailable until potential evaluation completes.</p>
            )}
            <p className="text-[10px] text-surface-400 font-mono">Units: index 0–100, walking minutes, metres (m). Derived model — advisory only.</p>
          </div>

          {/* 4. Climate Resilience Snapshot */}
          <div className="bg-surface-50 dark:bg-surface-900 rounded-xl border border-surface-200 dark:border-surface-800 p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100 flex items-center gap-1.5">
                <Waves className="w-4 h-4 text-primary-500" aria-hidden />
                Catchment & Climate Hazards (estimate)
              </span>
              <span className="text-xs font-bold text-primary-600">
                {isLoadingPotential ? '…' : potentialProfile ? `${potentialProfile.scoreBreakdown.climateResilienceScore}/100 resilience` : '—'}
              </span>
            </div>

            {potentialProfile ? (
              <p className="text-[11px] text-surface-500 leading-relaxed">
                <span className="font-mono text-surface-400">[estimate]</span> {potentialProfile.climateExposureSummary} Statutory constraints: {potentialProfile.statutoryConstraints.join(' ')}
              </p>
            ) : (
              <p role="status" className="text-[11px] text-surface-500 italic">[missing] Climate snapshot unavailable until potential evaluation completes.</p>
            )}
            <p className="text-[10px] text-surface-400 font-mono">Units: metres (m), return period years. Verify against CoCT catchment registers.</p>
          </div>

          {/* 4b. Statutory Environmental Floodlines & Coastal Setback Screener (PBI-016 / QDR-088) */}
          {envHazardAssessment && (
            <EnvironmentalHazardCard
              assessment={envHazardAssessment}
              parcelSg26={typeof feature.id === 'string' ? feature.id : undefined}
            />
          )}

          {/* 5. 1-Click Navigation to Full District Planning Studio */}
          <div className="pt-2">
            <button
              type="button"
              onClick={() => navigate('/app/planning', { state: { focusErf: feature } })}
              className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl bg-primary-600 hover:bg-primary-500 text-white font-semibold text-xs transition-colors shadow-md shadow-primary-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden />
              <span>Open Full District Planning Studio</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden />
            </button>
          </div>
        </div>
      )}

      {/* Feasibility Dossier Export Modal (PBI-029 / FEAT-PERM-004) */}
      <FeasibilityDossierExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        feature={feature}
        opportunityScore={potentialProfile?.developmentPotentialScore}
      />
    </div>
  );
};

export const PropertyPlanningTab = ParcelPlanningTab;
export type PropertyPlanningTabProps = ParcelPlanningTabProps;
