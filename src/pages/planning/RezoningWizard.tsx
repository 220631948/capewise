/**
 * ============================================================
 * FILE: src/pages/planning/RezoningWizard.tsx
 * PURPOSE:
 *   Statutory Planning & Land Use Departure Wizard for Cape Town parcels.
 *   Evaluates Municipal Planning By-law (MPBL 2015) departures, Development
 *   Management Scheme (DMS) bulk thresholds, SPLUMA principles, and drafts
 *   bounded, evidence-grounded planning motivations.
 *
 * RESPONSIBILITIES:
 *   - Step 1: Baseline Cadastre & Current Zoning (Erf, suburb, extent, zoning code).
 *   - Step 2: Proposed Rights & Departure Assessment (Coverage %, FAR, Height, Setbacks).
 *   - Step 3: Parking & Infrastructure Bay Calculations (DMS Chapter 15 requirements).
 *   - Step 4: SPLUMA 2013 Section 7 Evaluation (5 core planning principles).
 *   - Step 5: Non-Authoritative AI Motivation Drafting (Labeled ADVISORY, cites DMS clauses).
 *   - Step 6: Departure Schedule Export & Review.
 *
 * ARCHITECTURE ROLE:
 *   Experimental statutory pre-screener workflow mounted under /app/planning/wizard
 *   (with legacy redirect at /app/rezoning-wizard) under Lab navigation.
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Switched handleErfLookup to shared resolveParcelByErf parser;
 *     removed no-op save toast; added real "Copy Motivation Brief"
 *     and plain-text .txt summary download (compileRezoningSummaryText) and Lab Preview badge.
 * ============================================================
 */

import React, { useState } from 'react';
import {
  Compass,
  Building,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  Sparkles,
  Scale,
  Copy,
  Download,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ToggleButton } from '@/components/ui/ToggleButton';
import { useToast } from '@/components/ui/useToast';
import { calculateStatutoryBulk, type StatutoryBulkEnvelope } from '@/services/ZoningEnvelopeMassingService';
import { resolveParcelByErf } from '@/source_connectors/cctOpenDataClient';
import { geminiService } from '@/services/geminiService';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export interface WizardState {
  erfNumber: string;
  suburb: string;
  extentM2: number;
  currentZoning: string;
  proposedZoning: string;
  proposedCoveragePercent: number;
  proposedHeightMeters: number;
  proposedFar: number;
  proposedParkingBays: number;
  streetSetbackMeters: number;
  commonBoundarySetbackMeters: number;
  splumaAlignment: {
    spatialJustice: string;
    sustainability: string;
    efficiency: string;
    resilience: string;
    goodAdministration: string;
  };
  aiDraftedMotivation?: string;
}

export const REZONING_STATUTORY_DISCLAIMER =
  'STATUTORY ADVISORY: This tool is an automated spatial planning pre-screening engine. It does NOT constitute a formal Land Use Planning Application under Section 42 of the City of Cape Town Municipal Planning By-law (MPBL 2015). Statutory applications must be compiled and submitted by an accredited SACPLAN Professional Planner.';

const DEFAULT_CURRENT_ZONING_OPTIONS = [
  { value: 'SR1', label: 'Single Residential 1 (SR1)' },
  { value: 'SR2', label: 'Single Residential 2 (SR2)' },
  { value: 'GR1', label: 'General Residential 1 (GR1)' },
  { value: 'GR2', label: 'General Residential 2 (GR2)' },
  { value: 'GR4', label: 'General Residential 4 (GR4)' },
  { value: 'GB1', label: 'General Business 1 (GB1)' },
  { value: 'GB5', label: 'General Business 5 (GB5)' },
  { value: 'MU2', label: 'Mixed Use 2 (MU2)' },
  { value: 'MU3', label: 'Mixed Use 3 (MU3)' },
] as const;

export function compileRezoningSummaryText(
  state: WizardState,
  currentBulk: StatutoryBulkEnvelope,
  proposedBulk: StatutoryBulkEnvelope,
): string {
  const heightDeparture = state.proposedHeightMeters > currentBulk.maxPermissibleHeightMeters;
  const coverageDeparture = state.proposedCoveragePercent > currentBulk.maxCoveragePercent;
  const setbackDeparture = state.commonBoundarySetbackMeters < 3.0;

  const lines = [
    'CAPEWISE LAB PREVIEW — REZONING & STATUTORY DEPARTURE SUMMARY (ADVISORY)',
    '========================================================================',
    '',
    '1. PARCEL BASELINE',
    `   Erf Number:      ${state.erfNumber}`,
    `   Suburb:          ${state.suburb}`,
    `   Site Extent:     ${state.extentM2} m²`,
    `   Current Zoning:  ${state.currentZoning}`,
    `   Current Rights:  Max Height ${currentBulk.maxPermissibleHeightMeters}m | Max Coverage ${currentBulk.maxCoveragePercent}% | Floor Factor ${currentBulk.floorFactor}`,
    '',
    '2. PROPOSED RIGHTS & DEPARTURE SCHEDULE',
    `   Proposed Zoning: ${state.proposedZoning} (Ref Height ${proposedBulk.maxPermissibleHeightMeters}m | Ref Coverage ${proposedBulk.maxCoveragePercent}% | Ref FAR ${proposedBulk.floorFactor})`,
    `   Height:          ${state.proposedHeightMeters}m (${heightDeparture ? `Departure Required: +${(state.proposedHeightMeters - currentBulk.maxPermissibleHeightMeters).toFixed(1)}m` : 'Within Permitted Envelope'})`,
    `   Coverage:        ${state.proposedCoveragePercent}% (${coverageDeparture ? `Departure Required: +${state.proposedCoveragePercent - currentBulk.maxCoveragePercent}%` : 'Within Permitted Envelope'})`,
    `   Common Setback:  ${state.commonBoundarySetbackMeters}m (${setbackDeparture ? 'Departure Required (< 3.0m)' : 'Compliant'})`,
    '',
    '3. SPLUMA ACT 16 OF 2013 SECTION 7 ALIGNMENT',
    `   - Spatial Justice:        ${state.splumaAlignment.spatialJustice}`,
    `   - Spatial Sustainability: ${state.splumaAlignment.sustainability}`,
    `   - Efficiency:             ${state.splumaAlignment.efficiency}`,
    `   - Spatial Resilience:     ${state.splumaAlignment.resilience}`,
    `   - Good Administration:    ${state.splumaAlignment.goodAdministration}`,
    '',
    '4. PLANNING MOTIVATION BRIEF',
    state.aiDraftedMotivation?.trim()
      ? state.aiDraftedMotivation.trim()
      : `Proposed rezoning of Erf ${state.erfNumber}, ${state.suburb} from ${state.currentZoning} to ${state.proposedZoning} with proposed height ${state.proposedHeightMeters}m, coverage ${state.proposedCoveragePercent}%, and common boundary setback ${state.commonBoundarySetbackMeters}m.`,
    '',
    REZONING_STATUTORY_DISCLAIMER,
    '',
  ];

  return lines.join('\n');
}

export const RezoningWizard: React.FC = () => {
  useRouteMeta({ title: 'Rezoning Wizard — CapeWise GIS' });
  const { toast } = useToast();
  const [currentStep, setCurrentStep] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(false);
  const [isLookingUp, setIsLookingUp] = useState<boolean>(false);

  const [state, setState] = useState<WizardState>({
    erfNumber: '2415',
    suburb: 'Claremont',
    extentM2: 650,
    currentZoning: 'SR1',
    proposedZoning: 'GR2',
    proposedCoveragePercent: 60,
    proposedHeightMeters: 12.0,
    proposedFar: 1.0,
    proposedParkingBays: 4,
    streetSetbackMeters: 3.5,
    commonBoundarySetbackMeters: 1.5,
    splumaAlignment: {
      spatialJustice: 'Infill residential units near public transit corridor promote spatial equity.',
      sustainability: 'Higher density reduces urban sprawl onto agricultural fringe land.',
      efficiency: 'Optimizes existing municipal water, sewage, and electrical feeder lines.',
      resilience: 'Compact building envelope incorporates permeable surfaces and solar orientation.',
      goodAdministration: 'Complies with procedural notice requirements under MPBL Section 82.',
    },
  });

  const currentBulk = calculateStatutoryBulk({
    parcelAreaM2: Math.max(state.extentM2, 10),
    zoningCode: state.currentZoning,
  });
  const proposedBulk = calculateStatutoryBulk({
    parcelAreaM2: Math.max(state.extentM2, 10),
    zoningCode: state.proposedZoning,
  });

  // Departures calculation
  const heightDeparture = state.proposedHeightMeters > currentBulk.maxPermissibleHeightMeters;
  const coverageDeparture = state.proposedCoveragePercent > currentBulk.maxCoveragePercent;
  const farDeparture = state.proposedFar > currentBulk.floorFactor;

  const handleErfLookup = async () => {
    const cleanErf = state.erfNumber.trim();
    if (!cleanErf) return;
    setIsLookingUp(true);
    try {
      const parcel = await resolveParcelByErf(cleanErf);
      if (parcel) {
        setState((prev) => ({
          ...prev,
          erfNumber: parcel.erfNumber || prev.erfNumber,
          suburb: parcel.suburb || prev.suburb,
          extentM2: parcel.extentM2 ?? prev.extentM2,
          currentZoning: parcel.zoningCode || prev.currentZoning,
        }));
        toast({
          title: 'Cadastral Erf Resolved',
          description: `Found Erf ${parcel.erfNumber} in ${parcel.suburb}${parcel.extentM2 ? ` (${parcel.extentM2} m²)` : ''}.`,
        });
      } else {
        toast({
          title: 'Erf Not Found',
          description: 'No matching parcel found in Cape Town cadastre. Using entered parameters.',
        });
      }
    } catch {
      toast({
        title: 'Lookup Failed',
        description: 'Could not query Cape Town cadastre. Using entered parameters.',
        variant: 'destructive',
      });
    } finally {
      setIsLookingUp(false);
    }
  };

  const handleCopySummaryBrief = async () => {
    const summaryText = compileRezoningSummaryText(state, currentBulk, proposedBulk);
    try {
      await navigator.clipboard.writeText(summaryText);
      toast({
        title: 'Motivation Brief Copied',
        description: `Copied compiled rezoning and departure brief for Erf ${state.erfNumber} to clipboard.`,
      });
    } catch {
      toast({
        title: 'Clipboard Unavailable',
        description: 'Use Download Summary (.txt) to export your rezoning brief.',
        variant: 'destructive',
      });
    }
  };

  const handleDownloadSummaryTxt = () => {
    const summaryText = compileRezoningSummaryText(state, currentBulk, proposedBulk);
    const safeErf = state.erfNumber.replace(/[^a-zA-Z0-9_-]/g, '') || 'parcel';
    const filename = `rezoning-summary-erf-${safeErf}.txt`;
    const blob = new Blob([summaryText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast({
      title: 'Summary Downloaded',
      description: `Exported ${filename} as a plain-text advisory summary.`,
    });
  };

  const handleGenerateAiMotivation = async () => {
    setLoading(true);
    const deterministicTemplate = `STATUTORY PLANNING MOTIVATION (ADVISORY DRAFT)
PROPOSED APPLICATION IN TERMS OF SECTION 42(A) & 42(B) OF THE CITY OF CAPE TOWN MUNICIPAL PLANNING BY-LAW (2015)
PROPERTY: ERF ${state.erfNumber}, ${state.suburb.toUpperCase()}

1. EXECUTIVE SUMMARY & PROPOSAL
Application is made on behalf of the registered owner of Erf ${state.erfNumber}, ${state.suburb} for:
- Rezoning from ${state.currentZoning} to ${state.proposedZoning} in terms of Section 42(a) of the MPBL.
- Regulation departures in terms of Section 42(b) for:
  * Relaxation of the common boundary setback from ${currentBulk.setbacks?.commonBoundaryMeters ?? 3.0}m to ${state.commonBoundarySetbackMeters}m.
  * Relaxation of maximum height from ${currentBulk.maxPermissibleHeightMeters}m to ${state.proposedHeightMeters}m.
  * Relaxation of coverage to ${state.proposedCoveragePercent}%.

2. SPATIAL PLANNING AND LAND USE MANAGEMENT ACT (SPLUMA ACT 16 OF 2013) ALIGNMENT
The proposal is evaluated against the statutory development principles set out in Section 7 of SPLUMA:
- Spatial Justice: ${state.splumaAlignment.spatialJustice || 'Promotes spatial integration through residential densification.'}
- Spatial Sustainability: ${state.splumaAlignment.sustainability || 'Maximizes existing infrastructure capacity and protects natural resources.'}
- Efficiency: ${state.splumaAlignment.efficiency || 'Optimizes land use within designated urban inner-core zones.'}
- Spatial Resilience: ${state.splumaAlignment.resilience || 'Enhances adaptive socioeconomic and built-environment capacity.'}
- Good Administration: ${state.splumaAlignment.goodAdministration || 'Follows transparent, evidence-based participatory planning procedures.'}

3. MUNICIPAL PLANNING BY-LAW SECTION 99 ADJUDICATION CRITERIA
The proposed land use aligns with the City of Cape Town Municipal Spatial Development Framework (MSDF) and will not place unmitigated burden on municipal engineering services, transport networks, or surrounding amenity.

[STATUTORY ADVISORY: Non-authoritative advisory draft generated by CapeWise decision-support engine. Must be reviewed, amended, and submitted by an accredited SACPLAN Professional Planner.]`;

    try {
      const prompt = `Draft an evidence-based South African statutory planning motivation under Section 42(a) & 42(b) of the City of Cape Town Municipal Planning By-Law (MPBL 2015) for:
Erf: ${state.erfNumber}, Suburb: ${state.suburb}, Extent: ${state.extentM2}m²
Current Zoning: ${state.currentZoning}
Proposed Zoning: ${state.proposedZoning}
Proposed Height: ${state.proposedHeightMeters}m (Current as-of-right: ${currentBulk.maxPermissibleHeightMeters}m)
Proposed Coverage: ${state.proposedCoveragePercent}%
Proposed Common Boundary Setback: ${state.commonBoundarySetbackMeters}m
SPLUMA Section 7 alignment:
- Spatial Justice: ${state.splumaAlignment.spatialJustice}
- Spatial Sustainability: ${state.splumaAlignment.sustainability}
- Efficiency: ${state.splumaAlignment.efficiency}
- Spatial Resilience: ${state.splumaAlignment.resilience}
- Good Administration: ${state.splumaAlignment.goodAdministration}

Ground every point in actual DMS 2015 and MPBL Section 99 criteria. Include explicit disclaimers that CapeWise is a decision-support engine, not a statutory authority or SACPLAN planner.`;

      const aiResult = await geminiService.generateText(prompt);
      if (aiResult && aiResult.trim().length > 50) {
        setState((prev) => ({ ...prev, aiDraftedMotivation: aiResult }));
        toast({
          title: 'Planning Motivation Drafted (Gemini AI)',
          description: 'Server-mediated draft generated with DMS 2015 and SPLUMA citations.',
        });
      } else {
        setState((prev) => ({ ...prev, aiDraftedMotivation: deterministicTemplate }));
        toast({
          title: 'Planning Motivation Drafted (Deterministic Fallback)',
          description: 'Generated using rule-based statutory template (AI unavailable or unauthenticated).',
        });
      }
    } catch {
      setState((prev) => ({ ...prev, aiDraftedMotivation: deterministicTemplate }));
      toast({
        title: 'Planning Motivation Drafted (Fallback)',
        description: 'Generated using rule-based statutory template.',
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      {/* Title */}
      <div className="border-b border-surface-200 dark:border-surface-800 pb-5">
        <div className="flex flex-wrap items-center gap-2 mb-1">
          <Compass className="w-6 h-6 text-primary-600" />
          <h1 className="text-2xl font-bold tracking-tight text-surface-900 dark:text-surface-100 font-display">
            Rezoning & Statutory Departure Wizard
          </h1>
          <span className="rounded-full border border-state-warning/30 bg-state-warning/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-state-warning">
            Lab Preview
          </span>
        </div>
        <p className="text-sm text-surface-600 dark:text-surface-400">
          Guided 5-step advisory departure pre-screener under the City of Cape Town MPBL 2015 and SPLUMA Act 16 of 2013.
        </p>
      </div>

      {/* Stepper Progress */}
      <div className="flex items-center justify-between gap-2 overflow-x-auto pb-2">
        {[
          { num: 1, label: 'Cadastre & Baseline' },
          { num: 2, label: 'Proposed Rights' },
          { num: 3, label: 'Departure Analysis' },
          { num: 4, label: 'SPLUMA Principles' },
          { num: 5, label: 'AI Motivation Draft' },
        ].map((s) => (
          <ToggleButton
            key={s.num}
            variant="unstyled"
            pressed={currentStep === s.num}
            aria-current={currentStep === s.num ? 'step' : undefined}
            onClick={() => setCurrentStep(s.num)}
            className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap min-h-[44px] transition-all cursor-pointer ${
              currentStep === s.num
                ? 'bg-primary-600 text-white shadow-xs'
                : currentStep > s.num
                ? 'bg-primary-50 dark:bg-primary-950/40 text-primary-700 dark:text-primary-300'
                : 'bg-surface-100 dark:bg-surface-800 text-surface-600 dark:text-surface-400'
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-surface-900/10 flex items-center justify-center text-[10px]">
              {s.num}
            </span>
            <span>{s.label}</span>
          </ToggleButton>
        ))}
      </div>

      {/* Step 1: Cadastre & Baseline */}
      {currentStep === 1 && (
        <div className="p-6 rounded-2xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-5">
          <h2 className="text-base font-bold text-surface-900 dark:text-surface-100 flex items-center gap-2">
            <Building className="w-5 h-5 text-primary-600" />
            Step 1: Baseline Cadastre & Current Zoning
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="erf-input" className="text-xs font-semibold text-surface-700 dark:text-surface-300">
                Erf Number
              </label>
              <div className="flex gap-2">
                <input
                  id="erf-input"
                  type="text"
                  value={state.erfNumber}
                  onChange={(e) => setState({ ...state, erfNumber: e.target.value })}
                  className="flex-1 px-3 py-2 text-sm rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100 dark:bg-surface-800 text-surface-900 dark:text-surface-100"
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleErfLookup}
                  disabled={isLookingUp}
                  className="min-h-[44px] text-xs"
                >
                  {isLookingUp ? 'Looking up...' : 'Lookup'}
                </Button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="suburb-input" className="text-xs font-semibold text-surface-700 dark:text-surface-300">
                Suburb / Planning District
              </label>
              <input
                id="suburb-input"
                type="text"
                value={state.suburb}
                onChange={(e) => setState({ ...state, suburb: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100 dark:bg-surface-800 text-surface-900 dark:text-surface-100"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="extent-input" className="text-xs font-semibold text-surface-700 dark:text-surface-300">
                Site Area (Extent m²)
              </label>
              <input
                id="extent-input"
                type="number"
                value={state.extentM2}
                onChange={(e) => setState({ ...state, extentM2: parseFloat(e.target.value) || 0 })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100 dark:bg-surface-800 text-surface-900 dark:text-surface-100"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="zoning-select" className="text-xs font-semibold text-surface-700 dark:text-surface-300">
                Current Zoning (DMS 2015)
              </label>
              <select
                id="zoning-select"
                value={state.currentZoning}
                onChange={(e) => setState({ ...state, currentZoning: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100 dark:bg-surface-800 text-surface-900 dark:text-surface-100"
              >
                {DEFAULT_CURRENT_ZONING_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
                {!DEFAULT_CURRENT_ZONING_OPTIONS.some((opt) => opt.value === state.currentZoning) && (
                  <option value={state.currentZoning}>{state.currentZoning}</option>
                )}
              </select>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-surface-100 dark:bg-surface-800/60 border border-surface-200 dark:border-surface-800 text-xs space-y-1">
            <span className="font-bold text-surface-800 dark:text-surface-200">Current Statutory Rights:</span>
            <p>
              Max Height: {currentBulk.maxPermissibleHeightMeters}m | Max Coverage: {currentBulk.maxCoveragePercent}% | Floor Factor: {currentBulk.floorFactor}
            </p>
          </div>
        </div>
      )}

      {/* Step 2: Proposed Rights */}
      {currentStep === 2 && (
        <div className="p-6 rounded-2xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-5">
          <h2 className="text-base font-bold text-surface-900 dark:text-surface-100 flex items-center gap-2">
            <Building className="w-5 h-5 text-primary-600" />
            Step 2: Proposed Rights & Development Scope
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="proposed-zoning-select" className="text-xs font-semibold text-surface-700 dark:text-surface-300">
                Target / Proposed Zoning
              </label>
              <select
                id="proposed-zoning-select"
                value={state.proposedZoning}
                onChange={(e) => setState({ ...state, proposedZoning: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100 dark:bg-surface-800 text-surface-900 dark:text-surface-100"
              >
                <option value="GR2">General Residential 2 (GR2)</option>
                <option value="GR4">General Residential 4 (GR4)</option>
                <option value="GB1">General Business 1 (GB1)</option>
                <option value="GB4">General Business 4 (GB4)</option>
                <option value="MU2">Mixed Use 2 (MU2)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="proposed-height-input" className="text-xs font-semibold text-surface-700 dark:text-surface-300">
                Proposed Building Height (Meters)
              </label>
              <input
                id="proposed-height-input"
                type="number"
                step="0.5"
                value={state.proposedHeightMeters}
                onChange={(e) => setState({ ...state, proposedHeightMeters: parseFloat(e.target.value) || 0 })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100 dark:bg-surface-800 text-surface-900 dark:text-surface-100"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="proposed-coverage-input" className="text-xs font-semibold text-surface-700 dark:text-surface-300">
                Proposed Ground Coverage (%)
              </label>
              <input
                id="proposed-coverage-input"
                type="number"
                value={state.proposedCoveragePercent}
                onChange={(e) => setState({ ...state, proposedCoveragePercent: parseFloat(e.target.value) || 0 })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100 dark:bg-surface-800 text-surface-900 dark:text-surface-100"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="proposed-setback-input" className="text-xs font-semibold text-surface-700 dark:text-surface-300">
                Proposed Common Boundary Setback (m)
              </label>
              <input
                id="proposed-setback-input"
                type="number"
                step="0.1"
                value={state.commonBoundarySetbackMeters}
                onChange={(e) => setState({ ...state, commonBoundarySetbackMeters: parseFloat(e.target.value) || 0 })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100 dark:bg-surface-800 text-surface-900 dark:text-surface-100"
              />
            </div>
          </div>
        </div>
      )}

      {/* Step 3: Departure Analysis */}
      {currentStep === 3 && (
        <div className="p-6 rounded-2xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-5">
          <h2 className="text-base font-bold text-surface-900 dark:text-surface-100 flex items-center gap-2">
            <Scale className="w-5 h-5 text-primary-600" />
            Step 3: Statutory Departure Gap Analysis
          </h2>

          <div className="space-y-3">
            <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-100/50 dark:bg-surface-800/40 flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-surface-900 dark:text-surface-100 block">Height Departure</span>
                <span className="text-xs text-surface-500">
                  Current allowable: {currentBulk.maxPermissibleHeightMeters}m | Proposed: {state.proposedHeightMeters}m
                </span>
              </div>
              {heightDeparture ? (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-warning">
                  <AlertTriangle className="w-4 h-4" /> Departure Required (+{(state.proposedHeightMeters - currentBulk.maxPermissibleHeightMeters).toFixed(1)}m)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-success">
                  <CheckCircle2 className="w-4 h-4" /> Within Permitted Envelope
                </span>
              )}
            </div>

            <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-100/50 dark:bg-surface-800/40 flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-surface-900 dark:text-surface-100 block">Coverage Departure</span>
                <span className="text-xs text-surface-500">
                  Current allowable: {currentBulk.maxCoveragePercent}% | Proposed: {state.proposedCoveragePercent}%
                </span>
              </div>
              {coverageDeparture ? (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-warning">
                  <AlertTriangle className="w-4 h-4" /> Departure Required (+{(state.proposedCoveragePercent - currentBulk.maxCoveragePercent)}%)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-success">
                  <CheckCircle2 className="w-4 h-4" /> Within Permitted Envelope
                </span>
              )}
            </div>

            <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-100/50 dark:bg-surface-800/40 flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-surface-900 dark:text-surface-100 block">Common Boundary Setback</span>
                <span className="text-xs text-surface-500">
                  Current statutory requirement: 3.0m | Proposed: {state.commonBoundarySetbackMeters}m
                </span>
              </div>
              {state.commonBoundarySetbackMeters < 3.0 ? (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-warning">
                  <AlertTriangle className="w-4 h-4" /> Departure Required (Relaxation to {state.commonBoundarySetbackMeters}m)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-success">
                  <CheckCircle2 className="w-4 h-4" /> Compliant
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Step 4: SPLUMA Principles */}
      {currentStep === 4 && (
        <div className="p-6 rounded-2xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-5">
          <h2 className="text-base font-bold text-surface-900 dark:text-surface-100 flex items-center gap-2">
            <Scale className="w-5 h-5 text-primary-600" />
            Step 4: SPLUMA Act 16 of 2013 Alignment Principles
          </h2>

          <div className="space-y-4">
            {Object.entries(state.splumaAlignment).map(([key, text]) => (
              <div key={key} className="space-y-1">
                <label className="text-xs font-bold uppercase tracking-wider text-surface-700 dark:text-surface-300">
                  {key.replace(/([A-Z])/g, ' $1')}
                </label>
                <textarea
                  rows={2}
                  value={text}
                  onChange={(e) =>
                    setState({
                      ...state,
                      splumaAlignment: { ...state.splumaAlignment, [key]: e.target.value },
                    })
                  }
                  className="w-full px-3 py-2 text-xs rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100 dark:bg-surface-800 text-surface-900 dark:text-surface-100"
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Step 5: AI Motivation Draft */}
      {currentStep === 5 && (
        <div className="p-6 rounded-2xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-surface-900 dark:text-surface-100 flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-primary-600" />
              Step 5: Non-Authoritative Planning Motivation Draft
            </h2>
            <Button
              onClick={handleGenerateAiMotivation}
              disabled={loading}
              className="min-h-[44px] text-xs font-semibold cursor-pointer"
            >
              {loading ? 'Drafting with AI...' : 'Draft Motivation with AI'}
            </Button>
          </div>

          {state.aiDraftedMotivation ? (
            <div className="space-y-3">
              <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-100 dark:bg-surface-800 font-mono text-xs whitespace-pre-wrap max-h-96 overflow-y-auto text-surface-800 dark:text-surface-200">
                {state.aiDraftedMotivation}
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    navigator.clipboard.writeText(state.aiDraftedMotivation || '');
                    toast({ title: 'Copied to Clipboard' });
                  }}
                  className="min-h-[44px] text-xs cursor-pointer"
                >
                  Copy Motivation
                </Button>
              </div>
            </div>
          ) : (
            <div className="p-8 text-center text-xs text-surface-500 border border-dashed border-surface-300 dark:border-surface-700 rounded-xl">
              Click &quot;Draft Motivation with AI&quot; to compile your statutory proposal into a structured SPLUMA & MPBL motivation brief.
            </div>
          )}
        </div>
      )}

      {/* Navigation Buttons */}
      <div className="flex items-center justify-between pt-4 border-t border-surface-200 dark:border-surface-800">
        <Button
          variant="outline"
          disabled={currentStep === 1}
          onClick={() => setCurrentStep((prev) => Math.max(1, prev - 1))}
          className="min-h-[44px] text-xs font-semibold cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 mr-1.5" /> Previous
        </Button>

        {currentStep < 5 ? (
          <Button
            variant="default"
            onClick={() => setCurrentStep((prev) => Math.min(5, prev + 1))}
            className="min-h-[44px] text-xs font-semibold cursor-pointer"
          >
            Next <ArrowRight className="w-4 h-4 ml-1.5" />
          </Button>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              onClick={handleCopySummaryBrief}
              className="min-h-[44px] text-xs font-semibold cursor-pointer"
            >
              <Copy className="w-4 h-4 mr-1.5" aria-hidden="true" />
              Copy Motivation Brief
            </Button>
            <Button
              variant="default"
              onClick={handleDownloadSummaryTxt}
              className="min-h-[44px] text-xs font-semibold cursor-pointer"
            >
              <Download className="w-4 h-4 mr-1.5" aria-hidden="true" />
              Download Summary (.txt)
            </Button>
          </div>
        )}
      </div>

      {/* Statutory Disclaimer */}
      <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-100/60 dark:bg-surface-800/40 text-xs text-surface-600 dark:text-surface-400 space-y-1">
        <span className="font-bold text-surface-800 dark:text-surface-200 block">
          Statutory Planning Disclaimer
        </span>
        <p>{REZONING_STATUTORY_DISCLAIMER}</p>
      </div>
    </div>
  );
};
