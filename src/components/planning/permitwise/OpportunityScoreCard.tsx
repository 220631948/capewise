/**
 * ============================================================
 * FILE: src/components/planning/permitwise/OpportunityScoreCard.tsx
 * PURPOSE:
 *   Frontend component for PermitWise Development Potential & Opportunity
 *   Scoring Engine (PBI-028 / FEAT-PERM-003). Renders unverified scenario
 *   envelopes, zoning headroom, parking information and five-factor scores.
 *
 * RESPONSIBILITIES:
 *   - Render overall Development Opportunity Score (0-100) with color-coded verdict badges
 *   - Render unverified constraint alerts and the scenario score cap
 *   - Display scenario envelope metrics, parking availability and estimated storeys
 *   - Display 5-factor weighted MCDA breakdown bars with individual factor points
 *   - Provide interactive scenario controls to simulate what-if adjustments
 *
 * ARCHITECTURE ROLE:
 *   Sub-view component mounted inside ParcelPlanningTab.tsx under the
 *   'Opportunity Matrix' segment.
 *
 * KEY ELEMENTS:
 *   - OpportunityScoreCard (exported React.FC)
 *   - Blocker alert banner
 *   - Envelope & Headroom card
 *   - MCDA sub-score progress bars
 *   - What-if scenario controls
 *
 * DEPENDENCIES:
 *   - @/types/spatial (ErfRecord)
 *   - @/services/permitwise/OpportunityScoringService
 *   - lucide-react, @/components/ui/Button
 *
 * CHANGE NOTES:
 *   - 2026-10-28: Missing parcel facts are unavailable, and scenario constraints
 *     are labelled as unverified rather than statutory findings.
 *   - 2026-10-15: Created for PBI-028 / FEAT-PERM-003. Strict adherence to
 *     surface-* (50-900) tokens; no surface-950 in authenticated views.
 *
 * AI AGENT NOTES:
 *   - Never uncap or bypass the <=25 score ceiling when fatal blockers are active.
 *   - All input fields must have accessible labels and focus-ring states.
 * ============================================================
 */

import React, { useState, useMemo } from 'react';
import { Checkbox } from '@/components/ui/Checkbox';
import { ErfRecord } from '@/types/spatial';
import {
  OpportunityScoringService,
  OpportunityEvaluationResult,
  ParkingZone,
  InfrastructureTier,
  SynergyTier,
} from '@/services/permitwise/OpportunityScoringService';
import { DMS_2015_RULES_MATRIX } from '@/services/permitwise/dms2015RulesMatrix';
import {
  Sparkles,
  ShieldAlert,
  Sliders,
  Car,
  Layers,
  Activity,
  Info,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { DisclosureButton } from '@/components/ui/DisclosureButton';
import { ToggleButton } from '@/components/ui/ToggleButton';

export interface OpportunityScoreCardProps {
  parcel: ErfRecord;
}

export const OpportunityScoreCard: React.FC<OpportunityScoreCardProps> = ({ parcel }) => {
  // Extract parcel baseline parameters
  const siteAreaSqm =
    typeof parcel.areaSqm === 'number' && parcel.areaSqm > 0
      ? parcel.areaSqm
      : typeof (parcel as any).extentM2 === 'number' && (parcel as any).extentM2 > 0
      ? (parcel as any).extentM2
      : typeof (parcel as any).siteArea === 'number' && (parcel as any).siteArea > 0
      ? (parcel as any).siteArea
      : undefined;

  const rawZoning = parcel.zoning || (parcel as any).zoningCode;
  const baseZoningCode = typeof rawZoning === 'string' ? rawZoning.trim().toUpperCase() : '';

  const sg26Code =
    parcel.id && parcel.id.length === 26
      ? parcel.id
      : (parcel as any).sg26 || parcel.id || '';

  // Scenario Configuration State
  const [existingBuiltGfaSqm, setExistingBuiltGfaSqm] = useState<number>(0);
  const [parkingZone, setParkingZone] = useState<ParkingZone>('STANDARD');
  const [transitDistanceM, setTransitDistanceM] = useState<number>(350);
  const [infrastructureTier, setInfrastructureTier] = useState<InfrastructureTier>('ADEQUATE');
  const [slopePct, setSlopePct] = useState<number>(4.0);
  const [synergyTier, setSynergyTier] = useState<SynergyTier>('MODERATE');

  // Simulated Overlay Blocker Toggles
  const [isHeritageProtected, setIsHeritageProtected] = useState<boolean>(false);
  const [isCoastalSetbackZone, setIsCoastalSetbackZone] = useState<boolean>(false);
  const [isFloodLineHazard, setIsFloodLineHazard] = useState<boolean>(false);
  const [hasSewerMoratorium, setHasSewerMoratorium] = useState<boolean>(false);

  // Accordion state for what-if scenario controls
  const [isScenarioOpen, setIsScenarioOpen] = useState<boolean>(false);

  // Dynamic real-time evaluation
  const evaluation: OpportunityEvaluationResult | null = useMemo(() => {
    const rules = DMS_2015_RULES_MATRIX[baseZoningCode];
    if (!siteAreaSqm || !Number.isFinite(siteAreaSqm) || !rules ||
        rules.maxCoveragePct === undefined || rules.maxFloorFactor === undefined || rules.maxHeightM === undefined) {
      return null;
    }
    return OpportunityScoringService.evaluateOpportunity({
      sg26: sg26Code,
      siteAreaSqm,
      baseZoningCode,
      existingBuiltGfaSqm: existingBuiltGfaSqm > 0 ? existingBuiltGfaSqm : undefined,
      parkingZone,
      transitDistanceM,
      infrastructureTier: hasSewerMoratorium ? 'CRITICAL_MORATORIUM' : infrastructureTier,
      slopePct,
      synergyTier,
      spatialContext: {
        isHeritageProtected,
        isCoastalSetbackZone,
        isFloodLineHazard,
        hasCriticalInfrastructureMoratorium: hasSewerMoratorium,
      },
    });
  }, [
    sg26Code,
    siteAreaSqm,
    baseZoningCode,
    existingBuiltGfaSqm,
    parkingZone,
    transitDistanceM,
    infrastructureTier,
    slopePct,
    synergyTier,
    isHeritageProtected,
    isCoastalSetbackZone,
    isFloodLineHazard,
    hasSewerMoratorium,
  ]);

  if (!evaluation) {
    return (
      <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-700 text-sm text-surface-700 dark:text-surface-300">
        Opportunity analysis is unavailable without a valid parcel area and supported zoning code.
      </div>
    );
  }

  // Score Badge Color & Styling
  const getScoreTheme = () => {
    if (evaluation.hasPotentialBlocker) {
      return {
        badgeBg: 'bg-state-error/10 text-state-error border-state-error/30',
        barBg: 'bg-state-error',
        label: 'Potential constraint — review needed',
      };
    }
    if (evaluation.opportunityScore >= 75) {
      return {
        badgeBg: 'bg-state-success/10 text-state-success border-state-success/30',
        barBg: 'bg-state-success',
        label: 'High Development Opportunity',
      };
    }
    if (evaluation.opportunityScore >= 50) {
      return {
        badgeBg: 'bg-state-warning/10 text-state-warning border-state-warning/30',
        barBg: 'bg-state-warning',
        label: 'Moderate Opportunity',
      };
    }
    return {
      badgeBg: 'bg-surface-500/10 text-surface-600 dark:text-surface-400 border-surface-500/30',
      barBg: 'bg-surface-500',
      label: 'Constrained Opportunity',
    };
  };

  const theme = getScoreTheme();

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      {/* 1. Opportunity Score Hero Card */}
      <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800/80 shadow-xs relative overflow-hidden">
        <div className="flex items-start justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                Development Opportunity Score
              </span>
              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-state-warning/10 text-state-warning border border-state-warning/20">
                Unverified Scenario Analysis
              </span>
            </div>
            <h3 className="text-sm font-bold text-surface-900 dark:text-surface-100 mt-1">
              ERF {parcel.erfNumber || parcel.id} • {baseZoningCode}
            </h3>
            <p className="text-xs text-surface-500 dark:text-surface-400 mt-0.5">
              Site Extent: {evaluation.siteAreaSqm.toLocaleString()} m² • CoCT DMS 2015 Schedule
            </p>
            <p className="text-[10px] text-state-warning/90 dark:text-state-warning/90 mt-1 flex items-center gap-1">
              <Info className="w-3 h-3 shrink-0" />
              Caller/user scenario evaluation; not certified by City of Cape Town.
            </p>
          </div>

          <div className="flex flex-col items-end">
            <div className="flex items-baseline gap-1">
              <span className="text-3xl font-extrabold text-surface-900 dark:text-surface-50 tracking-tight">
                {evaluation.opportunityScore}
              </span>
              <span className="text-xs font-semibold text-surface-500 dark:text-surface-400">
                /100
              </span>
            </div>
            <span
              className={`inline-flex items-center px-2 py-0.5 mt-1 rounded-md text-[10px] font-bold border ${theme.badgeBg}`}
            >
              {theme.label}
            </span>
          </div>
        </div>

        {/* Progress bar */}
        <div className="w-full bg-surface-200 dark:bg-surface-700 h-2 rounded-full overflow-hidden mt-3">
          <div
            className={`h-full transition-all duration-300 rounded-full ${theme.barBg}`}
            style={{ width: `${Math.min(100, evaluation.opportunityScore)}%` }}
          />
        </div>
      </div>

      {/* 2. Fatal Blocker Alert Banner (ADR-0025) */}
      {evaluation.hasPotentialBlocker && (
        <div className="p-3.5 rounded-xl border border-state-error/40 bg-state-error/10 dark:bg-state-error-bg space-y-2">
          <div className="flex items-center gap-2 text-state-error font-bold text-xs">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>Potential constraint reported — score capped at 25</span>
          </div>
          <p className="text-[11px] text-surface-700 dark:text-surface-300 leading-relaxed">
            This scenario includes a possible constraint. Verify its applicability with the
            responsible authority before relying on the score.
          </p>
          <ul className="space-y-1 mt-1 text-[11px] text-state-error font-medium">
            {evaluation.reportedPotentialBlockers.map((blocker, idx) => (
              <li key={idx} className="flex items-start gap-1.5">
                <span className="text-state-error font-bold">•</span>
                <span>{blocker}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 3. Statutory Building Envelope & Unutilized Headroom */}
      <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800/60 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-surface-900 dark:text-surface-100 flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-primary-500" />
            Scenario Building Envelope & Bulk Headroom
          </span>
          <span className="text-[10px] font-semibold text-surface-500 dark:text-surface-400">
            DMS 2015 Table B
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="p-2.5 bg-surface-100 dark:bg-surface-700/50 rounded-lg">
            <span className="text-[10px] text-surface-500 dark:text-surface-400 block font-medium">
              Scenario Ground Coverage
            </span>
            <span className="text-sm font-bold text-surface-900 dark:text-surface-100">
              {evaluation.envelope.maxCoverageAreaSqm.toLocaleString()} m²
            </span>
            <span className="text-[10px] text-surface-500 dark:text-surface-400 block mt-0.5">
              {evaluation.envelope.maxCoveragePct}% of erf extent
            </span>
          </div>

          <div className="p-2.5 bg-surface-100 dark:bg-surface-700/50 rounded-lg">
            <span className="text-[10px] text-surface-500 dark:text-surface-400 block font-medium">
              Scenario Bulk (GFA)
            </span>
            <span className="text-sm font-bold text-surface-900 dark:text-surface-100">
              {evaluation.envelope.maxPermissibleGfaSqm.toLocaleString()} m²
            </span>
            <span className="text-[10px] text-surface-500 dark:text-surface-400 block mt-0.5">
              Floor Factor (FAR): {evaluation.envelope.floorFactor}
            </span>
          </div>

          <div className="p-2.5 bg-surface-100 dark:bg-surface-700/50 rounded-lg">
            <span className="text-[10px] text-surface-500 dark:text-surface-400 block font-medium">
              Height & Storeys
            </span>
            <span className="text-sm font-bold text-surface-900 dark:text-surface-100">
              {evaluation.envelope.maxHeightM} m
            </span>
            <span className="text-[10px] text-surface-500 dark:text-surface-400 block mt-0.5">
              About {evaluation.envelope.maxStoreys} estimated storeys
            </span>
          </div>

          <div className="p-2.5 bg-surface-100 dark:bg-surface-700/50 rounded-lg border border-primary-500/20">
            <span className="text-[10px] text-primary-600 dark:text-primary-400 block font-bold">
              Unutilized Zoning Headroom
            </span>
            <span className="text-sm font-extrabold text-primary-600 dark:text-primary-400">
              {evaluation.headroom.zoningHeadroomSqm.toLocaleString()} m²
            </span>
            <span className="text-[10px] text-surface-500 dark:text-surface-400 block mt-0.5">
              {Math.round(evaluation.headroom.headroomRatio * 100)}% unbuilt capacity
            </span>
          </div>
        </div>
      </div>

      {/* 4. PT1 / PT2 Parking Relief (DMS 2015 Chapter 15) */}
      <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800/60 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-surface-900 dark:text-surface-100 flex items-center gap-1.5">
            <Car className="w-3.5 h-3.5 text-primary-500" />
            Parking Overlay Relief (DMS 2015 Ch. 15)
          </span>
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-primary-500/10 text-primary-600 dark:text-primary-400 border border-primary-500/20">
            {evaluation.parking.parkingZone} Zone
          </span>
        </div>

        <div className="flex items-center justify-between p-2.5 bg-surface-100 dark:bg-surface-700/50 rounded-lg text-xs">
          <div>
            <span className="text-surface-500 dark:text-surface-400 block text-[10px]">
              Standard DMS Ratio
            </span>
            <span className="font-semibold text-surface-800 dark:text-surface-200">
              {evaluation.parking.standardBayRequirement === null ? 'Unavailable' : `${evaluation.parking.standardBayRequirement} bays`}
            </span>
          </div>
          <div className="text-right">
            <span className="text-surface-500 dark:text-surface-400 block text-[10px]">
              Effective Requirement
            </span>
            <span className="font-bold text-primary-600 dark:text-primary-400 text-sm">
              {evaluation.parking.effectiveBayRequirement === null ? 'Unavailable' : `${evaluation.parking.effectiveBayRequirement} bays`}
            </span>
          </div>
        </div>

        <p className="text-[11px] text-surface-600 dark:text-surface-400 leading-normal">
          {evaluation.parking.citation}
        </p>
      </div>

      {/* 5. Explainable 5-Factor MCDA Sub-Score Breakdown (ADR-0025) */}
      <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800/60 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-surface-900 dark:text-surface-100 flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-primary-500" />
            5-Factor Scenario Evaluation
          </span>
          <span className="text-[10px] font-medium text-surface-500 dark:text-surface-400">
            Total: {evaluation.rawCompositeScore} pts
          </span>
        </div>

        <div className="space-y-2.5">
          {/* Factor 1: Zoning Bulk Headroom (30%) */}
          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-surface-600 dark:text-surface-400 font-medium">
                Zoning Bulk Headroom (30% weight)
              </span>
              <span className="font-bold text-surface-900 dark:text-surface-100">
                {evaluation.subScores.zoningHeadroom} / 100
                <span className="text-surface-500 text-[10px] ml-1">
                  (+{(evaluation.subScores.zoningHeadroom * 0.3).toFixed(1)} pts)
                </span>
              </span>
            </div>
            <div className="w-full bg-surface-200 dark:bg-surface-700 h-1.5 rounded-full overflow-hidden">
              <div
                className="bg-primary-500 h-full rounded-full"
                style={{ width: `${evaluation.subScores.zoningHeadroom}%` }}
              />
            </div>
          </div>

          {/* Factor 2: Infrastructure Capacity (25%) */}
          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-surface-600 dark:text-surface-400 font-medium">
                Infrastructure Servicing (25% weight)
              </span>
              <span className="font-bold text-surface-900 dark:text-surface-100">
                {evaluation.subScores.infrastructureCapacity} / 100
                <span className="text-surface-500 text-[10px] ml-1">
                  (+{(evaluation.subScores.infrastructureCapacity * 0.25).toFixed(1)} pts)
                </span>
              </span>
            </div>
            <div className="w-full bg-surface-200 dark:bg-surface-700 h-1.5 rounded-full overflow-hidden">
              <div
                className="bg-primary-500 h-full rounded-full"
                style={{ width: `${evaluation.subScores.infrastructureCapacity}%` }}
              />
            </div>
          </div>

          {/* Factor 3: Transit & PT Parking Relief (20%) */}
          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-surface-600 dark:text-surface-400 font-medium">
                Transit Accessibility & PT Relief (20% weight)
              </span>
              <span className="font-bold text-surface-900 dark:text-surface-100">
                {evaluation.subScores.transitAccessibility} / 100
                <span className="text-surface-500 text-[10px] ml-1">
                  (+{(evaluation.subScores.transitAccessibility * 0.2).toFixed(1)} pts)
                </span>
              </span>
            </div>
            <div className="w-full bg-surface-200 dark:bg-surface-700 h-1.5 rounded-full overflow-hidden">
              <div
                className="bg-primary-500 h-full rounded-full"
                style={{ width: `${evaluation.subScores.transitAccessibility}%` }}
              />
            </div>
          </div>

          {/* Factor 4: Topography & Slope (15%) */}
          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-surface-600 dark:text-surface-400 font-medium">
                Topography & Slope Buildability (15% weight)
              </span>
              <span className="font-bold text-surface-900 dark:text-surface-100">
                {evaluation.subScores.slopeBuildability} / 100
                <span className="text-surface-500 text-[10px] ml-1">
                  (+{(evaluation.subScores.slopeBuildability * 0.15).toFixed(1)} pts)
                </span>
              </span>
            </div>
            <div className="w-full bg-surface-200 dark:bg-surface-700 h-1.5 rounded-full overflow-hidden">
              <div
                className="bg-primary-500 h-full rounded-full"
                style={{ width: `${evaluation.subScores.slopeBuildability}%` }}
              />
            </div>
          </div>

          {/* Factor 5: Land Use Synergy (10%) */}
          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-surface-600 dark:text-surface-400 font-medium">
                Surrounding Land Use Synergy (10% weight)
              </span>
              <span className="font-bold text-surface-900 dark:text-surface-100">
                {evaluation.subScores.neighborhoodSynergy} / 100
                <span className="text-surface-500 text-[10px] ml-1">
                  (+{(evaluation.subScores.neighborhoodSynergy * 0.1).toFixed(1)} pts)
                </span>
              </span>
            </div>
            <div className="w-full bg-surface-200 dark:bg-surface-700 h-1.5 rounded-full overflow-hidden">
              <div
                className="bg-primary-500 h-full rounded-full"
                style={{ width: `${evaluation.subScores.neighborhoodSynergy}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* 6. Interactive What-If Scenario Simulator (Collapsible) */}
      <div className="border border-surface-200 dark:border-surface-700 rounded-xl overflow-hidden bg-surface-50 dark:bg-surface-800/40">
        <DisclosureButton
          expanded={isScenarioOpen}
          controlsId="opportunity-scenario-simulator"
          onClick={() => setIsScenarioOpen(!isScenarioOpen)}
          className="w-full p-3.5 flex items-center justify-between text-left cursor-pointer hover:bg-surface-100 dark:hover:bg-surface-700/30 transition-colors"
        >
          <span className="text-xs font-bold text-surface-900 dark:text-surface-100 flex items-center gap-2">
            <Sliders className="w-3.5 h-3.5 text-primary-500" />
            Interactive Scenario Simulator (What-If Analysis)
          </span>
          {isScenarioOpen ? (
            <ChevronUp className="w-4 h-4 text-surface-500" />
          ) : (
            <ChevronDown className="w-4 h-4 text-surface-500" />
          )}
        </DisclosureButton>

        {isScenarioOpen && (
          <div id="opportunity-scenario-simulator" className="p-4 pt-1 border-t border-surface-200 dark:border-surface-700 space-y-4">
            {/* Existing Built GFA slider */}
            <div>
              <div className="flex justify-between text-xs font-medium text-surface-700 dark:text-surface-300 mb-1.5">
                <span>Existing Built Floor Space</span>
                <span className="font-bold text-primary-600 dark:text-primary-400">
                  {existingBuiltGfaSqm} m²
                </span>
              </div>
              <input
                type="range"
                min="0"
                max={Math.max(500, evaluation.envelope.maxPermissibleGfaSqm * 1.2)}
                step="25"
                value={existingBuiltGfaSqm}
                onChange={(e) => setExistingBuiltGfaSqm(Number(e.target.value))}
                className="w-full accent-primary-500"
              />
            </div>

            {/* Parking Zone select */}
            <div>
              <label className="text-xs font-medium text-surface-700 dark:text-surface-300 block mb-1.5">
                Public Transport Parking Overlay Zone
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(['STANDARD', 'PT1', 'PT2'] as ParkingZone[]).map((zone) => (
                  <ToggleButton
                    key={zone}
                    variant="unstyled"
                    pressed={parkingZone === zone}
                    onClick={() => setParkingZone(zone)}
                    className={`py-1.5 px-2 text-xs font-bold rounded-lg border transition-all cursor-pointer ${
                      parkingZone === zone
                        ? 'bg-primary-500 text-white border-primary-500'
                        : 'bg-surface-100 dark:bg-surface-700 text-surface-700 dark:text-surface-300 border-surface-200 dark:border-surface-600'
                    }`}
                  >
                    {zone}
                  </ToggleButton>
                ))}
              </div>
            </div>

            {/* Infrastructure Tier select */}
            <div>
              <label className="text-xs font-medium text-surface-700 dark:text-surface-300 block mb-1.5">
                Infrastructure Servicing Capacity
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(['OPTIMAL', 'ADEQUATE', 'CONSTRAINED'] as InfrastructureTier[]).map((tier) => (
                  <ToggleButton
                    key={tier}
                    variant="unstyled"
                    pressed={infrastructureTier === tier}
                    onClick={() => setInfrastructureTier(tier)}
                    className={`py-1.5 px-2 text-xs font-bold rounded-lg border transition-all cursor-pointer ${
                      infrastructureTier === tier
                        ? 'bg-primary-500 text-white border-primary-500'
                        : 'bg-surface-100 dark:bg-surface-700 text-surface-700 dark:text-surface-300 border-surface-200 dark:border-surface-600'
                    }`}
                  >
                    {tier}
                  </ToggleButton>
                ))}
              </div>
            </div>

            {/* Blocker simulation toggles */}
            <div className="pt-2 border-t border-surface-200 dark:border-surface-700 space-y-2">
              <span className="text-[11px] font-bold text-surface-700 dark:text-surface-300 block">
                Simulate potential constraints
              </span>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="flex items-center gap-2 text-surface-700 dark:text-surface-300">
                  <Checkbox
                    id="opp-sim-heritage"
                    checked={isHeritageProtected}
                    onCheckedChange={(checked) => setIsHeritageProtected(checked === true)}
                  />
                  <label htmlFor="opp-sim-heritage" className="cursor-pointer">
                    Heritage HPOZ
                  </label>
                </div>
                <div className="flex items-center gap-2 text-surface-700 dark:text-surface-300">
                  <Checkbox
                    id="opp-sim-coastal"
                    checked={isCoastalSetbackZone}
                    onCheckedChange={(checked) => setIsCoastalSetbackZone(checked === true)}
                  />
                  <label htmlFor="opp-sim-coastal" className="cursor-pointer">
                    Coastal Setback
                  </label>
                </div>
                <div className="flex items-center gap-2 text-surface-700 dark:text-surface-300">
                  <Checkbox
                    id="opp-sim-flood"
                    checked={isFloodLineHazard}
                    onCheckedChange={(checked) => setIsFloodLineHazard(checked === true)}
                  />
                  <label htmlFor="opp-sim-flood" className="cursor-pointer">
                    1:50yr Floodline
                  </label>
                </div>
                <div className="flex items-center gap-2 text-surface-700 dark:text-surface-300">
                  <Checkbox
                    id="opp-sim-sewer"
                    checked={hasSewerMoratorium}
                    onCheckedChange={(checked) => setHasSewerMoratorium(checked === true)}
                  />
                  <label htmlFor="opp-sim-sewer" className="cursor-pointer">
                    Sewer Moratorium
                  </label>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 7. Legal Disclaimer Banner */}
      <div className="p-3 bg-surface-100/60 dark:bg-surface-800/40 rounded-xl border border-surface-200 dark:border-surface-700 flex items-start gap-2.5">
        <Info className="w-4 h-4 text-surface-400 mt-0.5 shrink-0" />
        <p className="text-[11px] text-surface-500 dark:text-surface-400 leading-normal">
          Indicative scenarios use a DMS 2015 rule table and unverified inputs. Unspecified built
          area is assumed to be zero; other controls are scenario settings. Confirm applicable
          rules and parcel facts before relying on these estimates.
        </p>
      </div>
    </div>
  );
};
