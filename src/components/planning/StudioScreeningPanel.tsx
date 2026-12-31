/**
 * ============================================================
 * FILE: src/components/planning/StudioScreeningPanel.tsx
 * PURPOSE:
 *   Interactive Studio 9 Advisory Development Pre-Screening panel
 *   for /app/planning. Allows planners to configure custom proposal
 *   inputs, validate numeric bounds, submit against
 *   POST /api/planning/parcel/:id/pre-screen, and review updated
 *   rule verdicts, provenance metadata, and statutory disclaimers.
 *
 * RESPONSIBILITIES:
 *   - Render an editable proposal form seeded from the active parcel baseline
 *   - Validate floor area, units, height, and parking bounds prior to submission
 *   - Submit custom proposals via fetchWithAuthRetry with AbortController cancellation
 *   - Reset custom state and abort pending requests when the active parcel changes or clears
 *   - Display overall verdict, rule evaluations, provenance status, and advisory disclaimer
 *
 * ARCHITECTURE ROLE:
 *   Studio 9 sub-panel mounted inside src/pages/app/PlanningPage.tsx.
 *
 * KEY ELEMENTS:
 *   - PRE_SCREEN_BOUNDS, PRE_SCREEN_LAND_USE_OPTIONS
 *   - buildDefaultPreScreenFormValues, validatePreScreenProposal
 *   - StudioScreeningPanel (exported React.FC)
 *
 * DEPENDENCIES:
 *   - @/components/ui/Button
 *   - @/utils/apiConfig (fetchWithAuthRetry)
 *   - @/types/domain (ParcelRecord)
 *   - @/types/planning (DevelopmentProposalInput, ScreeningAssessment, ScreeningStatus, StudioProvenance)
 *   - @/lib/utils (cn)
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input: activeParcel, selectedGeography, baselineAssessment, baselineProvenance
 *   Output: Custom ScreeningAssessment from POST /api/planning/parcel/:id/pre-screen
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created Studio 9 editable pre-screen proposal form and live
 *     custom pre-screen submission flow.
 *
 * AI AGENT NOTES:
 *   - Maintain strict advisory framing and keep advisoryDisclaimer visible on all results.
 *   - Enforce server numeric bounds before submitting (floor area 1-100000, units 1-5000,
 *     height 1-150, parking 0-10000).
 * ============================================================
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import type { ParcelRecord } from '@/types/domain';
import type {
  DevelopmentProposalInput,
  ScreeningAssessment,
  ScreeningStatus,
  StudioProvenance,
} from '@/types/planning';
import { cn } from '@/lib/utils';
import {
  AlertTriangle,
  CheckCircle2,
  Map as MapIcon,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';

export const PRE_SCREEN_BOUNDS = {
  estimatedFloorAreaM2: { min: 1, max: 100000, defaultValue: 350 },
  estimatedUnits: { min: 1, max: 5000, defaultValue: 3 },
  proposedHeightM: { min: 1, max: 150, defaultValue: 8.5 },
  parkingBaysProvided: { min: 0, max: 10000, defaultValue: 3 },
} as const;

export const PRE_SCREEN_LAND_USE_OPTIONS: readonly string[] = [
  'Residential Multi-Unit',
  'Single Residential',
  'Mixed-Use',
  'Commercial Office',
  'Commercial Retail',
  'Industrial',
  'Community Facility',
];

export interface PreScreenFormValues {
  proposedLandUse: string;
  estimatedFloorAreaM2: string;
  estimatedUnits: string;
  proposedHeightM: string;
  parkingBaysProvided: string;
  hasHeritageStructure: boolean;
}

export interface PreScreenValidationResult {
  valid: boolean;
  proposal?: DevelopmentProposalInput;
  errors: string[];
}

export function buildDefaultPreScreenFormValues(
  parcel: ParcelRecord | null,
  baselineAssessment?: ScreeningAssessment | null,
): PreScreenFormValues {
  const parcelId = parcel ? String(parcel.id || parcel.erfNumber || '') : '';
  const matchesParcel =
    Boolean(baselineAssessment) &&
    Boolean(parcelId) &&
    (baselineAssessment?.parcelId === parcelId || baselineAssessment?.erfNumber === String(parcel?.erfNumber || ''));

  const seedProposal = matchesParcel ? baselineAssessment?.proposal : undefined;
  const parcelIsHeritage = Boolean((parcel as { isHeritage?: boolean } | null)?.isHeritage);

  return {
    proposedLandUse: seedProposal?.proposedLandUse || 'Residential Multi-Unit',
    estimatedFloorAreaM2: String(
      seedProposal?.estimatedFloorAreaM2 ?? PRE_SCREEN_BOUNDS.estimatedFloorAreaM2.defaultValue,
    ),
    estimatedUnits: String(
      seedProposal?.estimatedUnits ?? PRE_SCREEN_BOUNDS.estimatedUnits.defaultValue,
    ),
    proposedHeightM: String(
      seedProposal?.proposedHeightM ?? PRE_SCREEN_BOUNDS.proposedHeightM.defaultValue,
    ),
    parkingBaysProvided: String(
      seedProposal?.parkingBaysProvided ?? PRE_SCREEN_BOUNDS.parkingBaysProvided.defaultValue,
    ),
    hasHeritageStructure: Boolean(seedProposal?.hasHeritageStructure ?? parcelIsHeritage),
  };
}

export function validatePreScreenProposal(values: PreScreenFormValues): PreScreenValidationResult {
  const errors: string[] = [];

  const proposedLandUse = values.proposedLandUse.trim();
  if (!proposedLandUse) {
    errors.push('Select or enter a proposed land use.');
  }

  const floorArea = Number(values.estimatedFloorAreaM2);
  if (
    values.estimatedFloorAreaM2.trim() === '' ||
    !Number.isFinite(floorArea) ||
    floorArea < PRE_SCREEN_BOUNDS.estimatedFloorAreaM2.min ||
    floorArea > PRE_SCREEN_BOUNDS.estimatedFloorAreaM2.max
  ) {
    errors.push('Estimated floor area must be between 1 and 100,000 m².');
  }

  const units = Number(values.estimatedUnits);
  if (
    values.estimatedUnits.trim() === '' ||
    !Number.isFinite(units) ||
    units < PRE_SCREEN_BOUNDS.estimatedUnits.min ||
    units > PRE_SCREEN_BOUNDS.estimatedUnits.max
  ) {
    errors.push('Estimated units must be between 1 and 5,000.');
  }

  const height = Number(values.proposedHeightM);
  if (
    values.proposedHeightM.trim() === '' ||
    !Number.isFinite(height) ||
    height < PRE_SCREEN_BOUNDS.proposedHeightM.min ||
    height > PRE_SCREEN_BOUNDS.proposedHeightM.max
  ) {
    errors.push('Proposed height must be between 1 and 150 m.');
  }

  const parking = Number(values.parkingBaysProvided);
  if (
    values.parkingBaysProvided.trim() === '' ||
    !Number.isFinite(parking) ||
    parking < PRE_SCREEN_BOUNDS.parkingBaysProvided.min ||
    parking > PRE_SCREEN_BOUNDS.parkingBaysProvided.max
  ) {
    errors.push('Parking bays provided must be between 0 and 10,000.');
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    proposal: {
      proposedLandUse: proposedLandUse.slice(0, 120),
      estimatedFloorAreaM2: Math.round(floorArea),
      estimatedUnits: Math.round(units),
      proposedHeightM: Number(height.toFixed(2)),
      parkingBaysProvided: Math.round(parking),
      hasHeritageStructure: Boolean(values.hasHeritageStructure),
    },
  };
}

function getStatusBadgeClass(status: ScreeningStatus): string {
  switch (status) {
    case 'clear':
      return 'bg-state-success/10 text-state-success border-state-success/20';
    case 'constraint_identified':
      return 'bg-state-error/10 text-state-error border-state-error/20';
    case 'review_required':
      return 'bg-state-warning/10 text-state-warning border-state-warning/20';
    default:
      return 'bg-muted text-fg-secondary border-border-default';
  }
}

function formatStatusLabel(status: ScreeningStatus): string {
  return status.replace(/_/g, ' ').toUpperCase();
}

export interface StudioScreeningPanelProps {
  activeParcel: ParcelRecord | null;
  selectedGeography: string;
  baselineAssessment: ScreeningAssessment | null;
  baselineProvenance?: StudioProvenance;
  onInspectZoningOnMap: () => void;
  onNotify?: (opts: { title: string; description: string; variant?: 'default' | 'destructive' }) => void;
  renderProvenanceBar: (provenance?: StudioProvenance) => React.ReactNode;
  fetchFn?: typeof fetchWithAuthRetry;
}

export const StudioScreeningPanel: React.FC<StudioScreeningPanelProps> = ({
  activeParcel,
  selectedGeography,
  baselineAssessment,
  baselineProvenance,
  onInspectZoningOnMap,
  onNotify,
  renderProvenanceBar,
  fetchFn = fetchWithAuthRetry,
}) => {
  const activeParcelKey = activeParcel ? String(activeParcel.id || activeParcel.erfNumber || '') : '';

  const [formValues, setFormValues] = useState<PreScreenFormValues>(() =>
    buildDefaultPreScreenFormValues(activeParcel, baselineAssessment),
  );
  const [isFormDirty, setIsFormDirty] = useState<boolean>(false);
  const [liveScreeningResult, setLiveScreeningResult] = useState<ScreeningAssessment | null>(null);
  const [isRunningScreening, setIsRunningScreening] = useState<boolean>(false);
  const [screeningError, setScreeningError] = useState<string | null>(null);

  const screeningAbortRef = useRef<AbortController | null>(null);
  const prevParcelKeyRef = useRef<string>(activeParcelKey);

  // Abort in-flight requests, clear custom override, and reset form when active parcel changes or clears
  useEffect(() => {
    if (prevParcelKeyRef.current !== activeParcelKey) {
      prevParcelKeyRef.current = activeParcelKey;
      screeningAbortRef.current?.abort();
      screeningAbortRef.current = null;
      setLiveScreeningResult(null);
      setScreeningError(null);
      setIsRunningScreening(false);
      setIsFormDirty(false);
      setFormValues(buildDefaultPreScreenFormValues(activeParcel, baselineAssessment));
    }
  }, [activeParcelKey, activeParcel, baselineAssessment]);

  // If baseline assessment arrives asynchronously for the same parcel while form is untouched, sync defaults
  useEffect(() => {
    if (!isFormDirty && activeParcelKey) {
      setFormValues(buildDefaultPreScreenFormValues(activeParcel, baselineAssessment));
    }
  }, [activeParcelKey, activeParcel, baselineAssessment, isFormDirty]);

  // Abort any in-flight request on unmount
  useEffect(() => {
    return () => {
      screeningAbortRef.current?.abort();
      screeningAbortRef.current = null;
    };
  }, []);

  const landUseOptions = useMemo(() => {
    if (
      formValues.proposedLandUse &&
      !PRE_SCREEN_LAND_USE_OPTIONS.includes(formValues.proposedLandUse)
    ) {
      return [formValues.proposedLandUse, ...PRE_SCREEN_LAND_USE_OPTIONS];
    }
    return [...PRE_SCREEN_LAND_USE_OPTIONS];
  }, [formValues.proposedLandUse]);

  const screeningResult = liveScreeningResult ?? baselineAssessment ?? null;

  const effectiveProvenance: StudioProvenance | undefined = useMemo(() => {
    if (!liveScreeningResult) {
      return baselineProvenance;
    }
    return {
      source: baselineProvenance?.source || 'CoCT Municipal Planning By-Law (2015) Rule Engine',
      custodian: baselineProvenance?.custodian || 'CapeWise Advisory Screening Engine',
      lastUpdated: liveScreeningResult.evaluatedAt
        ? liveScreeningResult.evaluatedAt.slice(0, 10)
        : baselineProvenance?.lastUpdated || new Date().toISOString().slice(0, 10),
      version:
        liveScreeningResult.datasetVersions?.zoning_scheme ||
        baselineProvenance?.version ||
        'CoCT-MPBL-2024.1',
      availability: 'live',
      note: `Custom proposal pre-screen evaluated for ${liveScreeningResult.proposal.proposedLandUse} (${liveScreeningResult.proposal.estimatedFloorAreaM2} m², ${liveScreeningResult.proposal.proposedHeightM} m).`,
    };
  }, [liveScreeningResult, baselineProvenance]);

  const handleFieldChange = <K extends keyof PreScreenFormValues>(
    field: K,
    value: PreScreenFormValues[K],
  ) => {
    setIsFormDirty(true);
    setScreeningError(null);
    setFormValues((prev) => ({ ...prev, [field]: value }));
  };

  const handleResetDefaults = () => {
    screeningAbortRef.current?.abort();
    screeningAbortRef.current = null;
    setIsRunningScreening(false);
    setScreeningError(null);
    setLiveScreeningResult(null);
    setIsFormDirty(false);
    setFormValues(buildDefaultPreScreenFormValues(activeParcel, baselineAssessment));
  };

  const executePreScreen = async () => {
    if (!activeParcel || !activeParcelKey) {
      return;
    }

    const validation = validatePreScreenProposal(formValues);
    if (!validation.valid || !validation.proposal) {
      setScreeningError(validation.errors.join(' '));
      return;
    }

    screeningAbortRef.current?.abort();
    const controller = new AbortController();
    screeningAbortRef.current = controller;

    setIsRunningScreening(true);
    setScreeningError(null);

    try {
      const response = await fetchFn(
        `/api/planning/parcel/${encodeURIComponent(activeParcelKey)}/pre-screen`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ proposal: validation.proposal }),
          signal: controller.signal,
        },
      );

      if (controller.signal.aborted) {
        return;
      }

      if (!response.ok) {
        const errPayload = await response.json().catch(() => null);
        throw new Error(
          errPayload?.error || `Pre-screen request failed (HTTP ${response.status}).`,
        );
      }

      const data = await response.json();
      if (controller.signal.aborted) {
        return;
      }

      if (!data?.assessment) {
        throw new Error('Pre-screen response did not include an assessment.');
      }

      setLiveScreeningResult(data.assessment as ScreeningAssessment);
      onNotify?.({
        title: 'Pre-Screen Updated',
        description: `Evaluated ${validation.proposal.proposedLandUse} proposal for Erf ${activeParcel.erfNumber || activeParcel.id}.`,
      });
    } catch (err: unknown) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        return;
      }
      const message =
        err instanceof Error
          ? err.message
          : 'Unable to run pre-screen right now. Please try again.';
      setScreeningError(message);
      onNotify?.({
        title: 'Pre-Screen Failed',
        description: message,
        variant: 'destructive',
      });
    } finally {
      if (screeningAbortRef.current === controller) {
        screeningAbortRef.current = null;
        setIsRunningScreening(false);
      }
    }
  };

  const handleSubmit = (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    void executePreScreen();
  };

  return (
    <div
      id="studio-panel-screening"
      role="tabpanel"
      aria-labelledby="studio-tab-screening"
      className="space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-fg-primary">
            Advisory Development Pre-Screening (Not Approval)
          </h2>
          <p className="text-xs text-fg-secondary">
            {activeParcel
              ? `Rule check for Erf ${activeParcel.erfNumber || activeParcel.id} (${selectedGeography}) against CoCT Municipal Planning By-Law parameters.`
              : `Select a live Cape Town Erf in the header search box to run advisory MPBL pre-screening for ${selectedGeography}.`}
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={onInspectZoningOnMap}
          className="text-xs font-semibold flex items-center gap-1.5 min-h-[44px] border-primary-500/30 hover:bg-primary-500/10 text-primary-600 dark:text-primary-400 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <MapIcon className="w-3.5 h-3.5" aria-hidden />
          <span>Inspect Zoning on Map</span>
        </Button>
      </div>

      {renderProvenanceBar(effectiveProvenance)}

      {!activeParcel ? (
        <p
          role="status"
          className="p-4 rounded-xl border border-dashed border-border-default text-xs text-fg-secondary"
        >
          No parcel selected for pre-screening. Search and select a Cape Town Erf in the workspace header.
        </p>
      ) : (
        <>
          <form
            onSubmit={handleSubmit}
            noValidate
            aria-label="Custom development proposal pre-screening form"
            className="p-4 rounded-xl border border-border-default bg-elevated space-y-4 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-default pb-3">
              <div>
                <h3 className="text-sm font-bold text-fg-primary">
                  Custom Development Proposal
                </h3>
                <p className="text-xs text-fg-secondary">
                  Adjust land use, bulk, height, parking, and heritage assumptions for Erf{' '}
                  {activeParcel.erfNumber || activeParcel.id}.
                </p>
              </div>
              {liveScreeningResult && (
                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded border border-primary-500/30 bg-primary-500/10 text-primary-600 dark:text-primary-400">
                  Custom Evaluation Active
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="prescreen-land-use-select"
                  className="block text-xs font-semibold text-fg-secondary mb-1"
                >
                  Proposed Land Use
                </label>
                <select
                  id="prescreen-land-use-select"
                  value={formValues.proposedLandUse}
                  onChange={(e) => handleFieldChange('proposedLandUse', e.target.value)}
                  className="w-full px-3 py-1.5 min-h-[44px] rounded-lg border border-border-control bg-elevated text-fg-primary text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  {landUseOptions.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="prescreen-floor-area-input"
                  className="block text-xs font-semibold text-fg-secondary mb-1"
                >
                  Estimated Floor Area (m²)
                </label>
                <input
                  id="prescreen-floor-area-input"
                  type="number"
                  min={PRE_SCREEN_BOUNDS.estimatedFloorAreaM2.min}
                  max={PRE_SCREEN_BOUNDS.estimatedFloorAreaM2.max}
                  step={1}
                  value={formValues.estimatedFloorAreaM2}
                  onChange={(e) => handleFieldChange('estimatedFloorAreaM2', e.target.value)}
                  className="w-full px-3 py-1.5 min-h-[44px] rounded-lg border border-border-control bg-elevated text-fg-primary font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>

              <div>
                <label
                  htmlFor="prescreen-units-input"
                  className="block text-xs font-semibold text-fg-secondary mb-1"
                >
                  Estimated Units
                </label>
                <input
                  id="prescreen-units-input"
                  type="number"
                  min={PRE_SCREEN_BOUNDS.estimatedUnits.min}
                  max={PRE_SCREEN_BOUNDS.estimatedUnits.max}
                  step={1}
                  value={formValues.estimatedUnits}
                  onChange={(e) => handleFieldChange('estimatedUnits', e.target.value)}
                  className="w-full px-3 py-1.5 min-h-[44px] rounded-lg border border-border-control bg-elevated text-fg-primary font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>

              <div>
                <label
                  htmlFor="prescreen-height-input"
                  className="block text-xs font-semibold text-fg-secondary mb-1"
                >
                  Proposed Height (m)
                </label>
                <input
                  id="prescreen-height-input"
                  type="number"
                  min={PRE_SCREEN_BOUNDS.proposedHeightM.min}
                  max={PRE_SCREEN_BOUNDS.proposedHeightM.max}
                  step={0.5}
                  value={formValues.proposedHeightM}
                  onChange={(e) => handleFieldChange('proposedHeightM', e.target.value)}
                  className="w-full px-3 py-1.5 min-h-[44px] rounded-lg border border-border-control bg-elevated text-fg-primary font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>

              <div>
                <label
                  htmlFor="prescreen-parking-input"
                  className="block text-xs font-semibold text-fg-secondary mb-1"
                >
                  Parking Bays Provided
                </label>
                <input
                  id="prescreen-parking-input"
                  type="number"
                  min={PRE_SCREEN_BOUNDS.parkingBaysProvided.min}
                  max={PRE_SCREEN_BOUNDS.parkingBaysProvided.max}
                  step={1}
                  value={formValues.parkingBaysProvided}
                  onChange={(e) => handleFieldChange('parkingBaysProvided', e.target.value)}
                  className="w-full px-3 py-1.5 min-h-[44px] rounded-lg border border-border-control bg-elevated text-fg-primary font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>

              <div className="flex items-end">
                <label
                  htmlFor="prescreen-heritage-checkbox"
                  className="flex items-center gap-2 min-h-[44px] px-3 py-1.5 rounded-lg border border-border-control bg-elevated text-fg-primary cursor-pointer w-full"
                >
                  <input
                    id="prescreen-heritage-checkbox"
                    type="checkbox"
                    checked={formValues.hasHeritageStructure}
                    onChange={(e) => handleFieldChange('hasHeritageStructure', e.target.checked)}
                    className="w-4 h-4 rounded border-border-control text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                  <span className="font-medium leading-tight">Heritage Structure on Erf</span>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-border-default">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="submit"
                  size="sm"
                  disabled={isRunningScreening}
                  className="text-xs font-semibold min-h-[44px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <RefreshCw
                    className={cn('w-3.5 h-3.5 mr-1.5', isRunningScreening && 'animate-spin')}
                    aria-hidden
                  />
                  <span>{isRunningScreening ? 'Running Pre-Screen...' : 'Run Pre-Screen'}</span>
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleResetDefaults}
                  className="text-xs font-semibold min-h-[44px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <RotateCcw className="w-3.5 h-3.5 mr-1.5" aria-hidden />
                  <span>Reset Defaults</span>
                </Button>
              </div>

              <span className="text-[11px] text-fg-secondary">
                Bounds: 1–100,000 m² • 1–5,000 units • 1–150 m • 0–10,000 bays
              </span>
            </div>
          </form>

          {screeningError && (
            <div
              role="alert"
              className="p-3 rounded-xl border border-state-error-border bg-state-error-bg text-state-error text-xs flex flex-wrap items-center justify-between gap-3"
            >
              <span>{screeningError}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void executePreScreen()}
                className="min-h-[44px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                Retry
              </Button>
            </div>
          )}

          {!screeningResult ? (
            <p
              role="status"
              className="p-4 rounded-xl border border-dashed border-border-default text-xs text-fg-secondary"
            >
              Configure your proposal above and click Run Pre-Screen to evaluate CoCT Municipal Planning By-Law compliance.
            </p>
          ) : (
            <div className="space-y-3">
              {/* Summary Verdict Banner */}
              <div
                role="status"
                aria-live="polite"
                className="p-4 rounded-xl border border-border-default bg-elevated flex flex-wrap items-start justify-between gap-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    {screeningResult.overallStatus === 'clear' ? (
                      <CheckCircle2 className="w-4 h-4 text-state-success shrink-0" aria-hidden />
                    ) : screeningResult.overallStatus === 'constraint_identified' ? (
                      <ShieldAlert className="w-4 h-4 text-state-error shrink-0" aria-hidden />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-state-warning shrink-0" aria-hidden />
                    )}
                    <span className="font-bold text-fg-primary">
                      Overall Advisory Verdict
                    </span>
                    <span
                      className={cn(
                        'text-[10px] font-bold px-2 py-0.5 rounded border',
                        getStatusBadgeClass(screeningResult.overallStatus),
                      )}
                    >
                      {formatStatusLabel(screeningResult.overallStatus)}
                    </span>
                  </div>
                  <p className="text-xs text-fg-secondary">{screeningResult.summaryNarrative}</p>
                </div>
                <div className="text-[11px] font-mono text-fg-secondary">
                  {screeningResult.proposal.estimatedFloorAreaM2} m² •{' '}
                  {screeningResult.proposal.estimatedUnits ?? 0} units •{' '}
                  {screeningResult.proposal.proposedHeightM} m
                </div>
              </div>

              {screeningResult.ruleEvaluations.map((rule) => (
                <div
                  key={rule.ruleId}
                  className="p-4 rounded-xl border border-border-default bg-elevated space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-fg-primary">{rule.ruleName}</span>
                    <span
                      className={cn(
                        'text-[10px] font-bold px-2 py-0.5 rounded border',
                        getStatusBadgeClass(rule.status),
                      )}
                    >
                      {formatStatusLabel(rule.status)}
                    </span>
                  </div>
                  <p className="text-[11px] text-fg-secondary">{rule.message}</p>
                  <p className="text-[10px] text-fg-secondary font-mono">
                    Threshold: {String(rule.thresholdValue)} • Proposed: {String(rule.proposedValue)} • Policy:{' '}
                    {rule.policyReference}
                  </p>
                  <p className="text-[10px] font-semibold text-primary-600">
                    {rule.recommendedFollowUp}
                  </p>
                </div>
              ))}

              <p className="p-3 rounded-lg bg-muted/60 border border-border-default text-[10px] text-fg-secondary italic">
                {screeningResult.advisoryDisclaimer}
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
};
