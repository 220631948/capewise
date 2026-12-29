/**
 * ============================================================
 * FILE: src/components/planning/permitwise/DepartureDeltaSimulator.tsx
 * PURPOSE:
 *   Frontend component for PermitWise Planning Departure Delta Calculator
 *   and Statutory Hard Blocker Rules Engine (FEAT-PERM-002 / PBI-027).
 *   Provides an interactive architectural massing simulator comparing proposed
 *   building heights, bulk (FAR), coverage, and boundary setbacks against CoCT
 *   DMS 2015 limits, with live risk scoring and statutory hard blocker gating.
 *
 * RESPONSIBILITIES:
 *   - Provide interactive sliders and numeric inputs for proposed building envelope parameters
 *   - Execute real-time mathematical departure calculations (deltas in abs & percentage)
 *   - Detect and render prominent fatal blocker alerts (capping feasibility at <= 25/100)
 *   - Display Section 42(b) permanent departure trigger badges and statutory policy items
 *   - Render weighted departure risk score (0-100) and MPT approval pathway recommendations
 *   - Allow toggle simulation of environmental and heritage statutory overlays
 *
 * ARCHITECTURE ROLE:
 *   Sub-view component mounted inside ParcelPlanningTab.tsx under the 'Departure Deltas' segment.
 *
 * KEY ELEMENTS:
 *   - DepartureDeltaSimulator (exported React.FC)
 *   - Fatal blocker alert banner with statutory legal citations
 *   - Live risk score gauge and MPT approval pathway indicator
 *   - Parameter adjustment controls with real-time statutory limit markers
 *   - Dimension delta summary cards with variance indicators
 *
 * DEPENDENCIES:
 *   - @/types/spatial (ErfRecord)
 *   - @/services/permitwise/DepartureDeltaService (DepartureDeltaService, DepartureEvaluationResult, ProposedBuildingEnvelope, ParcelSpatialContext)
 *   - @/services/permitwise/dms2015RulesMatrix (getDmsZoningRules)
 *   - lucide-react (Sliders, AlertTriangle, ShieldAlert, CheckCircle2, Building2, Scale, Info, RefreshCw)
 *
 * DATA FLOW:
 *   Input: ErfRecord (selected cadastral property)
 *   Output: Real-time calculated departure variances, MPT risk profile, and blocker evaluations
 *
 * CHANGE NOTES:
 *   - 2026-10-14: Created for PBI-027 / FEAT-PERM-002 Departure Delta Engine.
 *
 * AI AGENT NOTES:
 *   - Strict adherence to surface-* (50-900) tokens; no surface-950 in authenticated views.
 *   - Ensure all input fields have explicit accessible labels and focus-ring states.
 * ============================================================
 */

import React, { useState, useMemo } from 'react';
import { Checkbox } from '@/components/ui/Checkbox';
import { ErfRecord } from '@/types/spatial';
import {
  DepartureDeltaService,
  DepartureEvaluationResult,
  ProposedBuildingEnvelope,
  ParcelSpatialContext,
  type ParkingZone,
  type ProposedLandUseClass,
} from '@/services/permitwise/DepartureDeltaService';
import {
  getDmsZoningRules,
  GLA_BASED_LAND_USE_CLASSES,
} from '@/services/permitwise/dms2015RulesMatrix';
import {
  Sliders,
  AlertTriangle,
  ShieldAlert,
  CheckCircle2,
  Building2,
  Scale,
  Info,
  RefreshCw,
} from 'lucide-react';

interface DepartureDeltaSimulatorProps {
  parcel: ErfRecord;
}

export const DepartureDeltaSimulator: React.FC<DepartureDeltaSimulatorProps> = ({
  parcel,
}) => {
  const sg26 = String(
    parcel.id || parcel.properties?.['SG26'] || parcel.properties?.['sg26Code'] || ''
  );
  const rawZoning = String(parcel.zoning || parcel.zoningCategory || 'SR1').toUpperCase();
  const zoningRules = useMemo(() => getDmsZoningRules(rawZoning), [rawZoning]);
  const parcelAreaSqm = Number(parcel.areaSqm) > 0 ? Number(parcel.areaSqm) : 500;
  const hasCompleteZoneRules = Boolean(
    zoningRules.category !== 'OTHER' &&
      zoningRules.heightItemReference &&
      zoningRules.parkingRules &&
      zoningRules.maxHeightM !== undefined &&
      zoningRules.maxFloorFactor !== undefined &&
      zoningRules.maxCoveragePct !== undefined
  );

  // Initial proposal values initialized to statutory limits
  const [proposedHeightM, setProposedHeightM] = useState<number>(() => zoningRules.maxHeightM ?? 10.0);
  const [proposedFloorFactor, setProposedFloorFactor] = useState<number>(() => zoningRules.maxFloorFactor ?? 1.0);
  const [proposedCoveragePct, setProposedCoveragePct] = useState<number>(() => zoningRules.maxCoveragePct ?? 50);
  const [proposedStreetSetbackM, setProposedStreetSetbackM] = useState<number>(
    () => zoningRules.streetSetbackM ?? 3.5
  );
  const [proposedCommonSetbackM, setProposedCommonSetbackM] = useState<number>(
    () => zoningRules.commonSetbackM ?? 3.0
  );
  const [expectedUnits, setExpectedUnits] = useState<number>(2);
  const [proposedLandUseClass, setProposedLandUseClass] = useState<ProposedLandUseClass>(
    () => zoningRules.parkingRules?.defaultLandUseClass ?? 'dwelling_house'
  );
  const [parkingZone, setParkingZone] = useState<ParkingZone>('STANDARD');
  const [proposedGlaSqm, setProposedGlaSqm] = useState<number>(() =>
    Math.round(parcelAreaSqm * (zoningRules.maxFloorFactor ?? 1.0))
  );
  const [proposedParkingBays, setProposedParkingBays] = useState<number>(4);

  // Hard blocker override toggles for simulation
  const [simHeritage, setSimHeritage] = useState<boolean>(Boolean((parcel as any)?.isHeritage));
  const [simCoastal, setSimCoastal] = useState<boolean>(false);
  const [simFlood, setSimFlood] = useState<boolean>(false);
  const [simRoad, setSimRoad] = useState<boolean>(false);

  const isGlaBasedUse = GLA_BASED_LAND_USE_CLASSES.includes(proposedLandUseClass);

  // Reset to statutory defaults
  const handleResetToLimits = () => {
    setProposedHeightM(zoningRules.maxHeightM ?? 10.0);
    setProposedFloorFactor(zoningRules.maxFloorFactor ?? 1.0);
    setProposedCoveragePct(zoningRules.maxCoveragePct ?? 50);
    setProposedStreetSetbackM(zoningRules.streetSetbackM ?? 3.5);
    setProposedCommonSetbackM(zoningRules.commonSetbackM ?? 3.0);
    setExpectedUnits(2);
    setProposedLandUseClass(zoningRules.parkingRules?.defaultLandUseClass ?? 'dwelling_house');
    setParkingZone('STANDARD');
    setProposedGlaSqm(Math.round(parcelAreaSqm * (zoningRules.maxFloorFactor ?? 1.0)));
    setProposedParkingBays(4);
    setSimCoastal(false);
    setSimFlood(false);
    setSimRoad(false);
    setSimHeritage(Boolean((parcel as any)?.isHeritage));
  };

  // Evaluate departures in real-time
  const evaluation: DepartureEvaluationResult | null = useMemo(() => {
    if (!hasCompleteZoneRules) return null;
    const proposal: ProposedBuildingEnvelope = {
      proposedHeightM,
      proposedFloorFactor,
      proposedCoveragePct,
      proposedStreetSetbackM,
      proposedCommonSetbackM,
      expectedUnits,
      proposedParkingBays,
      proposedLandUseClass,
      parkingZone,
      ...(isGlaBasedUse ? { proposedGlaSqm } : {}),
    };

    const spatialContext: ParcelSpatialContext = {
      areaSqm: parcelAreaSqm,
      parkingZone,
      parkingZoneProvenance: 'CALLER_SUPPLIED',
      isHeritage: simHeritage,
      heritageGrade: simHeritage ? 'Grade 2' : null,
      isCoastalSetback: simCoastal,
      isFloodline100Yr: simFlood,
      hasRoadReservation: simRoad,
    };

    return DepartureDeltaService.evaluateDepartures(
      sg26,
      zoningRules.code,
      proposal,
      spatialContext
    );
  }, [
    hasCompleteZoneRules,
    sg26,
    zoningRules,
    proposedHeightM,
    proposedFloorFactor,
    proposedCoveragePct,
    proposedStreetSetbackM,
    proposedCommonSetbackM,
    expectedUnits,
    proposedParkingBays,
    proposedLandUseClass,
    parkingZone,
    isGlaBasedUse,
    proposedGlaSqm,
    simHeritage,
    simCoastal,
    simFlood,
    simRoad,
    parcelAreaSqm,
  ]);

  if (!evaluation) {
    return (
      <div className="rounded-xl border border-border-default bg-elevated p-4 text-xs text-fg-secondary">
        Departure evaluation is unavailable because zoning code &ldquo;{zoningRules.code}&rdquo; lacks explicit DMS 2015 height or parking rules.
      </div>
    );
  }

  const parkingDelta = evaluation.deltas.find((d) => d.dimension === 'PARKING');
  const requiredParkingBays = parkingDelta?.statutoryLimit ?? 0;
  const maxParkingSlider = Math.max(30, requiredParkingBays + 20);
  const provenanceLabel =
    evaluation.parkingZoneProvenance === 'AUTHORITATIVE_OVERLAY'
      ? 'Authoritative Overlay'
      : evaluation.parkingZoneProvenance === 'DEMO_FIXTURE'
        ? 'Demo Fixture (Unverified)'
        : 'Caller-Supplied (Unverified)';

  // Color mappings for risk score
  const getScoreBadgeColor = (score: number, fatal: boolean) => {
    if (fatal) return 'bg-state-error/10 text-state-error border-state-error/30';
    if (score >= 75) return 'bg-state-success/10 text-state-success border-state-success/30';
    if (score >= 45) return 'bg-state-warning/10 text-state-warning border-state-warning/30';
    return 'bg-state-error/10 text-state-error border-state-error/30';
  };

  return (
    <div className="space-y-6">
      {/* 1. Header Banner */}
      <div className="rounded-xl border border-border-default bg-elevated p-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-lg bg-primary-500/10 text-primary-500 border border-primary-500/20">
              <Sliders className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-bold text-fg-primary">
                  Section 42(b) Departure Simulator
                </h4>
                <span className="text-xs px-2 py-0.5 rounded-full font-semibold bg-primary-500/10 text-primary-600 dark:text-primary-400 border border-primary-500/20">
                  {zoningRules.code}
                </span>
              </div>
              <p className="text-xs text-fg-secondary mt-0.5">
                Simulate building massing departures against City of Cape Town DMS 2015 limits.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleResetToLimits}
            className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border border-border-default bg-muted text-fg-secondary hover:bg-surface-200 dark:hover:bg-surface-600 transition-colors focus-ring"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Reset to Limits
          </button>
        </div>
      </div>

      {/* 2. Fatal Blocker Alert Banner (if triggered) */}
      {evaluation.fatalBlockerDetected && (
        <div className="rounded-xl border border-state-error/40 bg-state-error/10 p-4 text-state-error">
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-6 h-6 shrink-0 text-state-error mt-0.5" />
            <div className="space-y-2">
              <div>
                <h5 className="text-sm font-bold tracking-tight">
                  STATUTORY FATAL BLOCKER DETECTED
                </h5>
                <p className="text-xs mt-0.5 opacity-90 leading-relaxed">
                  A non-negotiable statutory constraint impedes development approval on this erf.
                  Overall feasibility score is hard-capped at{' '}
                  <span className="font-bold underline">25/100</span> per statutory planning safety rules.
                </p>
              </div>

              <div className="space-y-1.5 pt-1">
                {evaluation.hardBlockers
                  .filter((b) => b.active)
                  .map((blocker) => (
                    <div
                      key={blocker.key}
                      className="text-xs p-2.5 rounded-lg bg-elevated/80 border border-state-error/20 text-fg-primary"
                    >
                      <div className="font-semibold text-state-error">
                        {blocker.name}
                      </div>
                      <div className="text-[11px] text-fg-secondary mt-0.5">
                        Statute: {blocker.statute}
                      </div>
                      <p className="text-xs text-fg-secondary mt-1 leading-snug">
                        {blocker.reason}
                      </p>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 3. Feasibility Score & Approval Pathway Card */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Score Dial */}
        <div className="rounded-xl border border-border-default bg-elevated p-4 flex flex-col items-center justify-center text-center">
          <span className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
            Feasibility Score
          </span>
          <div
            className={`mt-2 text-4xl font-extrabold px-4 py-2 rounded-xl border ${getScoreBadgeColor(
              evaluation.feasibilityScore,
              evaluation.fatalBlockerDetected
            )}`}
          >
            {evaluation.feasibilityScore}
            <span className="text-lg font-normal opacity-70">/100</span>
          </div>
          <div className="mt-2 flex items-center gap-1.5">
            <span
              className={`text-xs px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider ${
                evaluation.riskCategory === 'LOW'
                  ? 'bg-state-success/10 text-state-success'
                  : evaluation.riskCategory === 'MODERATE'
                  ? 'bg-state-warning/10 text-state-warning'
                  : 'bg-state-error/10 text-state-error'
              }`}
            >
              {evaluation.riskCategory.replace('_', ' ')}
            </span>
          </div>
        </div>

        {/* Departure Summary Stats */}
        <div className="rounded-xl border border-border-default bg-elevated p-4 flex flex-col justify-between">
          <div>
            <span className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
              Departures Required
            </span>
            <div className="mt-2 text-3xl font-extrabold text-fg-primary">
              {evaluation.departuresRequiredCount}{' '}
              <span className="text-sm font-normal text-surface-500">
                of {evaluation.deltas.length} dimensions
              </span>
            </div>
          </div>
          <p className="text-xs text-fg-secondary mt-2 leading-relaxed">
            {evaluation.departuresRequiredCount === 0
              ? 'All proposed dimensions conform strictly within base DMS 2015 statutory rights.'
              : `${evaluation.departuresRequiredCount} building envelope parameter(s) exceed statutory limits under Section 42(b).`}
          </p>
        </div>

        {/* Approval Pathway */}
        <div className="rounded-xl border border-border-default bg-elevated p-4 flex flex-col justify-between">
          <div>
            <span className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
              MPT Approval Pathway
            </span>
            <div className="mt-2 text-sm font-bold text-fg-primary leading-snug">
              {evaluation.approvalPathway}
            </div>
          </div>
          <div className="mt-3 flex items-center gap-1 text-[11px] text-fg-secondary">
            <Scale className="w-3.5 h-3.5 shrink-0" />
            <span>CoCT Municipal Planning By-Law (2015)</span>
          </div>
        </div>
      </div>

      {/* 4. Interactive Simulation Sliders */}
      <div className="rounded-xl border border-border-default bg-elevated p-5 space-y-5">
        <div className="flex items-center justify-between border-b border-border-default pb-3">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-primary-500" />
            <h5 className="text-sm font-bold text-fg-primary">
              Proposed Massing Parameters
            </h5>
          </div>
          <span className="text-xs text-fg-secondary">
            Base zone: {zoningRules.name}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Slider 1: Building Height */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold">
              <label htmlFor="input-height" className="text-fg-primary">
                Building Height Ceiling
              </label>
              <div className="flex items-center gap-2">
                <span className="text-surface-500 text-[11px]">
                  Limit: {zoningRules.maxHeightM}m
                </span>
                <span
                  className={`font-mono font-bold px-2 py-0.5 rounded ${
                    proposedHeightM > zoningRules.maxHeightM
                      ? 'bg-state-error/10 text-state-error'
                      : 'bg-state-success/10 text-state-success'
                  }`}
                >
                  {proposedHeightM.toFixed(1)}m
                </span>
              </div>
            </div>
            <input
              id="input-height"
              type="range"
              min="3"
              max="60"
              step="0.5"
              value={proposedHeightM}
              onChange={(e) => setProposedHeightM(parseFloat(e.target.value))}
              className="w-full accent-primary-500 cursor-pointer"
            />
          </div>

          {/* Slider 2: Floor Space Ratio (FAR) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold">
              <label htmlFor="input-far" className="text-fg-primary">
                Floor Space Ratio (FAR)
              </label>
              <div className="flex items-center gap-2">
                <span className="text-surface-500 text-[11px]">
                  Limit: {zoningRules.maxFloorFactor}
                </span>
                <span
                  className={`font-mono font-bold px-2 py-0.5 rounded ${
                    proposedFloorFactor > zoningRules.maxFloorFactor
                      ? 'bg-state-error/10 text-state-error'
                      : 'bg-state-success/10 text-state-success'
                  }`}
                >
                  {proposedFloorFactor.toFixed(2)}
                </span>
              </div>
            </div>
            <input
              id="input-far"
              type="range"
              min="0.2"
              max="12.0"
              step="0.1"
              value={proposedFloorFactor}
              onChange={(e) => setProposedFloorFactor(parseFloat(e.target.value))}
              className="w-full accent-primary-500 cursor-pointer"
            />
          </div>

          {/* Slider 3: Ground Coverage */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold">
              <label htmlFor="input-coverage" className="text-fg-primary">
                Maximum Ground Coverage
              </label>
              <div className="flex items-center gap-2">
                <span className="text-surface-500 text-[11px]">
                  Limit: {zoningRules.maxCoveragePct}%
                </span>
                <span
                  className={`font-mono font-bold px-2 py-0.5 rounded ${
                    proposedCoveragePct > zoningRules.maxCoveragePct
                      ? 'bg-state-error/10 text-state-error'
                      : 'bg-state-success/10 text-state-success'
                  }`}
                >
                  {proposedCoveragePct}%
                </span>
              </div>
            </div>
            <input
              id="input-coverage"
              type="range"
              min="10"
              max="100"
              step="1"
              value={proposedCoveragePct}
              onChange={(e) => setProposedCoveragePct(parseInt(e.target.value, 10))}
              className="w-full accent-primary-500 cursor-pointer"
            />
          </div>

          {/* Slider 4: Street Setback */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold">
              <label htmlFor="input-street-setback" className="text-fg-primary">
                Street Boundary Setback
              </label>
              <div className="flex items-center gap-2">
                <span className="text-surface-500 text-[11px]">
                  Limit: {zoningRules.streetSetbackM ?? 3.5}m
                </span>
                <span
                  className={`font-mono font-bold px-2 py-0.5 rounded ${
                    proposedStreetSetbackM < (zoningRules.streetSetbackM ?? 3.5)
                      ? 'bg-state-error/10 text-state-error'
                      : 'bg-state-success/10 text-state-success'
                  }`}
                >
                  {proposedStreetSetbackM.toFixed(1)}m
                </span>
              </div>
            </div>
            <input
              id="input-street-setback"
              type="range"
              min="0"
              max="15"
              step="0.5"
              value={proposedStreetSetbackM}
              onChange={(e) => setProposedStreetSetbackM(parseFloat(e.target.value))}
              className="w-full accent-primary-500 cursor-pointer"
            />
          </div>

          {/* Slider 5: Common Boundary Setback */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold">
              <label htmlFor="input-common-setback" className="text-fg-primary">
                Common Boundary Setback (Side/Rear)
              </label>
              <div className="flex items-center gap-2">
                <span className="text-surface-500 text-[11px]">
                  Limit: {zoningRules.commonSetbackM ?? 3.0}m
                </span>
                <span
                  className={`font-mono font-bold px-2 py-0.5 rounded ${
                    proposedCommonSetbackM < (zoningRules.commonSetbackM ?? 3.0)
                      ? 'bg-state-error/10 text-state-error'
                      : 'bg-state-success/10 text-state-success'
                  }`}
                >
                  {proposedCommonSetbackM.toFixed(1)}m
                </span>
              </div>
            </div>
            <input
              id="input-common-setback"
              type="range"
              min="0"
              max="15"
              step="0.5"
              value={proposedCommonSetbackM}
              onChange={(e) => setProposedCommonSetbackM(parseFloat(e.target.value))}
              className="w-full accent-primary-500 cursor-pointer"
            />
          </div>

          {/* Slider 6: Parking Bays & DMS Item 137 Regime */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold">
              <label htmlFor="input-parking" className="text-fg-primary">
                On-Site Parking Bays ({isGlaBasedUse ? `${proposedGlaSqm} m² GLA` : `${expectedUnits} units`})
              </label>
              <div className="flex items-center gap-2">
                <span className="text-surface-500 text-[11px]">
                  Min: {requiredParkingBays}
                </span>
                <span
                  className={`font-mono font-bold px-2 py-0.5 rounded ${
                    proposedParkingBays < requiredParkingBays
                      ? 'bg-state-error/10 text-state-error'
                      : 'bg-state-success/10 text-state-success'
                  }`}
                >
                  {proposedParkingBays} bays
                </span>
              </div>
            </div>
            <input
              id="input-parking"
              type="range"
              min="0"
              max={maxParkingSlider}
              step="1"
              value={proposedParkingBays}
              onChange={(e) => setProposedParkingBays(parseInt(e.target.value, 10))}
              className="w-full accent-primary-500 cursor-pointer"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              <div>
                <label htmlFor="select-parking-zone" className="block text-[11px] font-medium text-fg-secondary mb-1">
                  Parking Regime (PT Overlay)
                </label>
                <select
                  id="select-parking-zone"
                  value={parkingZone}
                  onChange={(e) => setParkingZone(e.target.value as ParkingZone)}
                  className="w-full rounded-lg border border-border-control bg-muted px-2.5 py-1.5 text-xs text-fg-primary focus-ring"
                >
                  <option value="STANDARD">STANDARD</option>
                  <option value="PT1">PT1 (Reduced)</option>
                  <option value="PT2">PT2 (Zero Min)</option>
                </select>
              </div>
              <div>
                <label htmlFor="select-land-use" className="block text-[11px] font-medium text-fg-secondary mb-1">
                  DMS Item 137 Land Use
                </label>
                <select
                  id="select-land-use"
                  value={proposedLandUseClass}
                  onChange={(e) => setProposedLandUseClass(e.target.value as ProposedLandUseClass)}
                  className="w-full rounded-lg border border-border-control bg-muted px-2.5 py-1.5 text-xs text-fg-primary focus-ring"
                >
                  <option value="dwelling_house">Dwelling House</option>
                  <option value="second_dwelling">Second Dwelling</option>
                  <option value="flats">Flats</option>
                  <option value="office">Office</option>
                  <option value="retail">Retail</option>
                  <option value="restaurant">Restaurant</option>
                  <option value="industry">Industry</option>
                </select>
              </div>
            </div>
            {isGlaBasedUse && (
              <div className="pt-1">
                <label htmlFor="input-proposed-gla" className="block text-[11px] font-medium text-fg-secondary mb-1">
                  Proposed GLA (m²)
                </label>
                <input
                  id="input-proposed-gla"
                  type="number"
                  min={25}
                  step={25}
                  value={proposedGlaSqm}
                  onChange={(e) => setProposedGlaSqm(Math.max(25, Number(e.target.value) || 25))}
                  className="w-full rounded-lg border border-border-control bg-muted px-2.5 py-1.5 text-xs text-fg-primary focus-ring"
                />
              </div>
            )}
            <div className="rounded-lg border border-border-default bg-muted/60 px-2.5 py-2 text-[11px] text-fg-secondary space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-fg-primary">
                  Regime: {evaluation.parkingZone}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-state-warning/10 text-state-warning border border-state-warning/20 font-semibold">
                  {provenanceLabel}
                </span>
              </div>
              <div>
                <span className="font-medium text-fg-primary">Formula:</span>{' '}
                {evaluation.parkingRatioFormula}
              </div>
            </div>
          </div>
        </div>

        {/* Blocker Simulation Toggles */}
        <div className="pt-4 border-t border-border-default">
          <span className="text-xs font-semibold text-fg-secondary block mb-2">
            Simulate Spatial Overlay Fatal Blockers (ADR-0025 Pre-Flight Gate):
          </span>
          <div className="flex flex-wrap gap-3">
            <div className="flex min-h-6 items-center gap-2 text-xs font-medium text-fg-secondary">
              <Checkbox
                id="departure-sim-heritage"
                checked={simHeritage}
                onCheckedChange={(checked) => setSimHeritage(checked === true)}
              />
              <label htmlFor="departure-sim-heritage" className="min-h-6 inline-flex items-center cursor-pointer">
                Grade 1/2 Heritage Site
              </label>
            </div>

            <div className="flex min-h-6 items-center gap-2 text-xs font-medium text-fg-secondary">
              <Checkbox
                id="departure-sim-coastal"
                checked={simCoastal}
                onCheckedChange={(checked) => setSimCoastal(checked === true)}
              />
              <label htmlFor="departure-sim-coastal" className="min-h-6 inline-flex items-center cursor-pointer">
                Coastal Hazard Setback
              </label>
            </div>

            <div className="flex min-h-6 items-center gap-2 text-xs font-medium text-fg-secondary">
              <Checkbox
                id="departure-sim-flood"
                checked={simFlood}
                onCheckedChange={(checked) => setSimFlood(checked === true)}
              />
              <label htmlFor="departure-sim-flood" className="min-h-6 inline-flex items-center cursor-pointer">
                1:100yr Floodline Corridor
              </label>
            </div>

            <div className="flex min-h-6 items-center gap-2 text-xs font-medium text-fg-secondary">
              <Checkbox
                id="departure-sim-road"
                checked={simRoad}
                onCheckedChange={(checked) => setSimRoad(checked === true)}
              />
              <label htmlFor="departure-sim-road" className="min-h-6 inline-flex items-center cursor-pointer">
                Transport Road Reserve
              </label>
            </div>
          </div>
        </div>
      </div>

      {/* 5. Dimension Departure Breakdown Table / Cards */}
      <div className="space-y-3">
        <h5 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
          Section 42(b) Dimension Variances
        </h5>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {evaluation.deltas.map((item) => (
            <div
              key={item.dimension}
              className={`p-3.5 rounded-xl border transition-all ${
                item.departureRequired
                  ? 'border-state-error/30 bg-state-error/5 dark:bg-state-error/10'
                  : 'border-border-default bg-elevated'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h6 className="text-xs font-bold text-fg-primary">
                    {item.label}
                  </h6>
                  <span className="text-[11px] text-fg-secondary block mt-0.5">
                    Statutory limit: {item.statutoryLimit} {item.unit}
                  </span>
                </div>

                {item.departureRequired ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-state-error/10 text-state-error border border-state-error/20">
                    <AlertTriangle className="w-3 h-3" />
                    +{item.deltaPct}% variance
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-state-success/10 text-state-success border border-state-success/20">
                    <CheckCircle2 className="w-3 h-3" />
                    Compliant
                  </span>
                )}
              </div>

              <p className="text-xs text-fg-secondary mt-2 leading-relaxed">
                {item.recommendation}
              </p>

              {item.dimension === 'PARKING' && item.ratioFormula && (
                <div className="mt-2 rounded-lg bg-muted/60 px-2.5 py-1.5 text-[11px] text-fg-secondary space-y-0.5">
                  <div className="font-medium text-fg-primary">
                    {item.policyItem}
                  </div>
                  <div>
                    Ratio: {item.ratioFormula} • {item.parkingZone} ({item.parkingZoneProvenance})
                  </div>
                </div>
              )}

              {item.departureRequired && (
                <div className="mt-2.5 pt-2 border-t border-border-default/50 flex items-center justify-between text-[11px] text-fg-secondary">
                  <span>{item.policyItem}</span>
                  <span className="font-semibold text-primary-600 dark:text-primary-400">
                    Section 42(b)
                  </span>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* 6. Statutory Disclaimer Box */}
      <div className="rounded-xl border border-border-default bg-muted/50 p-3.5 flex items-start gap-2.5 text-xs text-fg-secondary leading-relaxed">
        <Info className="w-4 h-4 shrink-0 text-surface-500 mt-0.5" />
        <p>
          <span className="font-bold text-fg-primary">
            Statutory Notice:{' '}
          </span>
          {evaluation.statutoryDisclaimer}
        </p>
      </div>
    </div>
  );
};
