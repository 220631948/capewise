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
 *
 * AI AGENT NOTES:
 *   - Must maintain advisory disclaimer: pre-screening aid, NOT municipal approval.
 * ============================================================
 */

import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { ErfRecord } from '@/types/spatial';
import { PlanningScreeningService } from '@/services/planning/PlanningScreeningService';
import { ParcelPotentialService } from '@/services/planning/ParcelPotentialService';
import { DevelopmentProposalInput, ScreeningAssessment, ParcelPotentialProfile } from '@/types/planning';
import { Button } from '@/components/ui/Button';
import { DevelopmentRightsCard } from './DevelopmentRightsCard';
import { PermitRightsMatrixView } from './permitwise/PermitRightsMatrixView';
import {
  Building2,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Waves,
  Sparkles,
  ArrowRight,
  HelpCircle,
  FileCheck,
  RefreshCw,
  ShieldCheck
} from 'lucide-react';

export interface ParcelPlanningTabProps {
  feature: ErfRecord;
}

export const ParcelPlanningTab: React.FC<ParcelPlanningTabProps> = ({ feature }) => {
  const navigate = useNavigate();

  // Segmented Sub-View State (PBI-026 / FEAT-PERM-001)
  const [activeSubView, setActiveSubView] = useState<'rights_matrix' | 'departure_deltas' | 'feasibility_dossier'>('rights_matrix');

  // Potential Profile State
  const [potentialProfile, setPotentialProfile] = useState<ParcelPotentialProfile | null>(null);
  const [isLoadingPotential, setIsLoadingPotential] = useState(true);
  const [potentialError, setPotentialError] = useState<string | null>(null);

  // Proposal Pre-Screening State
  const [landUse, setLandUse] = useState<string>('Residential Multi-Unit');
  const [floorArea, setFloorArea] = useState<number>(() => {
    const area = Number(feature.areaSqm || (feature.properties as any)?.['SHAPE.STArea()'] || 500);
    return Math.round(area * 0.8);
  });
  const [units, setUnits] = useState<number>(3);
  const [height, setHeight] = useState<number>(8.5);
  const [parkingBays, setParkingBays] = useState<number>(3);

  const [screeningResult, setScreeningResult] = useState<ScreeningAssessment | null>(null);
  const [isScreening, setIsScreening] = useState(false);

  // Load baseline potential score on mount or feature change
  useEffect(() => {
    let isMounted = true;
    setIsLoadingPotential(true);
    setPotentialError(null);

    ParcelPotentialService.evaluateParcelPotential(feature)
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

  // Initial screening evaluation
  useEffect(() => {
    handleRunScreening();
  }, [feature.id]);

  const handleRunScreening = () => {
    setIsScreening(true);
    const proposal: DevelopmentProposalInput = {
      proposedLandUse: landUse,
      estimatedFloorAreaM2: Number(floorArea) || 300,
      estimatedUnits: Number(units) || 1,
      proposedHeightM: Number(height) || 8.0,
      parkingBaysProvided: Number(parkingBays) || 2
    };

    const assessment = PlanningScreeningService.evaluateProposal(feature, proposal);
    setScreeningResult(assessment);
    setIsScreening(false);
  };

  const statusBadge = (status: string) => {
    switch (status) {
      case 'clear':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
            <CheckCircle2 className="w-3 h-3" /> CLEAR RIGHTS
          </span>
        );
      case 'review_required':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
            <AlertTriangle className="w-3 h-3" /> REVIEW REQUIRED
          </span>
        );
      case 'constraint_identified':
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
            <AlertTriangle className="w-3 h-3" /> DEPARTURE REQUIRED
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-surface-500/10 text-surface-600 border border-surface-500/20">
            <HelpCircle className="w-3 h-3" /> INSUFFICIENT DATA
          </span>
        );
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Statutory Development Rights & HPOZ Clearance Card */}
      <DevelopmentRightsCard feature={feature} />

      {/* Segmented Sub-Navigation Control (DEC-PERM026-03) */}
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
          className={`flex-1 py-2 px-2 text-xs font-bold rounded-lg transition-all cursor-pointer min-h-[40px] text-center ${
            activeSubView === 'rights_matrix'
              ? 'bg-primary-500 text-white shadow-sm'
              : 'text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100'
          }`}
        >
          Rights Matrix (DMS 2015)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeSubView === 'departure_deltas'}
          onClick={() => setActiveSubView('departure_deltas')}
          className={`flex-1 py-2 px-2 text-xs font-bold rounded-lg transition-all cursor-pointer min-h-[40px] text-center ${
            activeSubView === 'departure_deltas'
              ? 'bg-primary-500 text-white shadow-sm'
              : 'text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100'
          }`}
        >
          Departure Deltas
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeSubView === 'feasibility_dossier'}
          onClick={() => setActiveSubView('feasibility_dossier')}
          className={`flex-1 py-2 px-2 text-xs font-bold rounded-lg transition-all cursor-pointer min-h-[40px] text-center ${
            activeSubView === 'feasibility_dossier'
              ? 'bg-primary-500 text-white shadow-sm'
              : 'text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100'
          }`}
        >
          Feasibility Dossier
        </button>
      </div>

      {/* Sub-View 1: Rights Matrix (DMS 2015) */}
      {activeSubView === 'rights_matrix' && (
        <PermitRightsMatrixView feature={feature} />
      )}

      {/* Sub-View 2: Departure Deltas (Pre-Screening Assessment) */}
      {activeSubView === 'departure_deltas' && (
        <div className="space-y-4">
          <div className="bg-surface-50 dark:bg-surface-900 rounded-xl border border-surface-200 dark:border-surface-800 p-4 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-primary-500" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100">
                  Statutory Pre-Screening
                </h4>
              </div>
              {screeningResult && statusBadge(screeningResult.overallStatus)}
            </div>

            {/* Input Parameters */}
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label htmlFor="parcel-land-use" className="block text-[10px] font-semibold text-surface-500 mb-1">Proposed Land Use</label>
                <select
                  id="parcel-land-use"
                  value={landUse}
                  onChange={(e) => setLandUse(e.target.value)}
                  className="w-full px-2.5 py-1.5 min-h-[44px] rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-950 text-surface-900 dark:text-surface-100 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <option value="Residential Multi-Unit">Residential Multi-Unit</option>
                  <option value="Second Dwelling / ADU">Second Dwelling / ADU</option>
                  <option value="Mixed Commercial / Retail">Mixed Commercial / Retail</option>
                  <option value="Home Occupation / Office">Home Occupation / Office</option>
                </select>
              </div>

              <div>
                <label htmlFor="parcel-floor-area" className="block text-[10px] font-semibold text-surface-500 mb-1">Floor Area (m²)</label>
                <input
                  id="parcel-floor-area"
                  type="number"
                  value={floorArea}
                  onChange={(e) => setFloorArea(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 min-h-[44px] rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-950 text-surface-900 dark:text-surface-100 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>

              <div>
                <label htmlFor="parcel-height" className="block text-[10px] font-semibold text-surface-500 mb-1">Building Height (m)</label>
                <input
                  id="parcel-height"
                  type="number"
                  step="0.5"
                  value={height}
                  onChange={(e) => setHeight(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 min-h-[44px] rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-950 text-surface-900 dark:text-surface-100 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>

              <div>
                <label htmlFor="parcel-parking" className="block text-[10px] font-semibold text-surface-500 mb-1">Parking Bays (count)</label>
                <input
                  id="parcel-parking"
                  type="number"
                  value={parkingBays}
                  onChange={(e) => setParkingBays(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 min-h-[44px] rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-950 text-surface-900 dark:text-surface-100 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>
            </div>

            <Button
              size="sm"
              onClick={handleRunScreening}
              disabled={isScreening}
              className="w-full text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <FileCheck className="w-3.5 h-3.5" aria-hidden />
              <span>{isScreening ? 'Evaluating Rules...' : 'Re-run Advisory By-Law Check'}</span>
            </Button>

            {/* Rule Evaluations List */}
            {screeningResult && (
              <div className="mt-3 pt-3 border-t border-surface-200 dark:border-surface-800 space-y-2">
                {screeningResult.ruleEvaluations.map((rule) => (
                  <div 
                    key={rule.ruleId}
                    className="p-2.5 rounded-lg bg-surface-50 dark:bg-surface-950 border border-surface-200 dark:border-surface-800 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-surface-800 dark:text-surface-200">
                        {rule.ruleName}
                      </span>
                      {statusBadge(rule.status)}
                    </div>
                    <p className="text-[11px] text-surface-600 dark:text-surface-400 mt-1">
                      {rule.message}
                    </p>
                    <div className="mt-1.5 flex items-center justify-between text-[10px] text-surface-400 font-mono">
                      <span>Threshold: {rule.thresholdValue}</span>
                      <span>Proposed: {rule.proposedValue}</span>
                    </div>
                    {rule.recommendedFollowUp && (
                      <p className="mt-1 text-[10px] font-medium text-primary-600 dark:text-primary-400">
                        Action: {rule.recommendedFollowUp}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Statutory Disclaimer Notice */}
          <div className="p-3 rounded-lg bg-surface-100 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 text-[10px] text-surface-400 leading-relaxed italic">
            {screeningResult?.advisoryDisclaimer || 'Advisory Planning Aid: Does not constitute formal municipal approval or statutory authorization under the City of Cape Town Municipal Planning By-Law.'}
          </div>
        </div>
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
                  {feature.zoning || 'SR1'} • {feature.areaSqm || (feature.properties as any)?.['SHAPE.STArea()'] || 492}m²
                </p>
              </div>

              <div className="text-right">
                <div className="text-3xl font-extrabold text-primary-600 dark:text-primary-400 font-mono" role="status" aria-live="polite">
                  {isLoadingPotential ? '…' : potentialProfile ? `${potentialProfile.developmentPotentialScore}` : '—'}
                  <span className="text-xs font-normal text-surface-400">/100</span>
                </div>
                <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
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
                      className="h-full bg-emerald-500 rounded-full" 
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
                      className="h-full bg-cyan-500 rounded-full" 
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
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-4">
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
                <span>Suitability & Dossier</span>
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
                <Clock className="w-4 h-4 text-emerald-500" aria-hidden />
                15-Minute Urban Access (estimate)
              </span>
              <span className="text-xs font-bold font-mono text-emerald-600">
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
                <Waves className="w-4 h-4 text-cyan-500" aria-hidden />
                Catchment & Climate Hazards (estimate)
              </span>
              <span className="text-xs font-bold text-cyan-600">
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
    </div>
  );
};
