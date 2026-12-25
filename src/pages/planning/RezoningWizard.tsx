/**
 * ============================================================
 * FILE: src/pages/planning/RezoningWizard.tsx
 * PURPOSE:
 *   Statutory Planning & Land Use Departure Wizard for Cape Town parcels.
 *   Evaluates Municipal Planning By-law (MPBL 2015) departures, Development
 *   Management Scheme (DMS) bulk thresholds, SPLUMA principles, drafts
 *   bounded, evidence-grounded planning motivations, persists drafts locally,
 *   and exports a complete 5-step rezoning pre-screening summary.
 *
 * RESPONSIBILITIES:
 *   - Step 1: Baseline Cadastre & Current Zoning via `resolveParcelByErf`.
 *   - Step 2: Proposed Rights & Departure Assessment (Coverage %, FAR, Height, Setbacks).
 *   - Step 3: Statutory Departure Gap Analysis (DMS 2015 thresholds).
 *   - Step 4: SPLUMA 2013 Section 7 Evaluation (5 core planning principles).
 *   - Step 5: Non-Authoritative AI Motivation Drafting & real downloadable summary export.
 *   - Local draft persistence in `localStorage` with an explicit Reset Draft control.
 *
 * ARCHITECTURE ROLE:
 *   Dedicated statutory workflow mounted under /app/rezoning-wizard or /app/planning/wizard.
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Switched `handleErfLookup` from broken `searchCCTParcels` array check to
 *     `resolveParcelByErf`, added `localStorage` draft persistence + Reset Draft control,
 *     and replaced the no-op completion toast with a real client-side Markdown summary download.
 * ============================================================
 */

import React, { useEffect, useState } from 'react';
import {
  Compass,
  Building,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  Sparkles,
  Scale,
  Download,
  RotateCcw,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import { calculateStatutoryBulk } from '@/services/ZoningEnvelopeMassingService';
import {
  resolveParcelByErf,
  type ResolvedParcelProvenance,
} from '@/source_connectors/cctOpenDataClient';
import { geminiService } from '@/services/geminiService';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export const REZONING_DRAFT_STORAGE_KEY = 'capewise.rezoningWizard.draft.v1';

const DEFAULT_CURRENT_ZONING_OPTIONS = [
  { code: 'SR1', label: 'Single Residential 1 (SR1)' },
  { code: 'SR2', label: 'Single Residential 2 (SR2)' },
  { code: 'GR1', label: 'General Residential 1 (GR1)' },
  { code: 'GR2', label: 'General Residential 2 (GR2)' },
  { code: 'GB1', label: 'General Business 1 (GB1)' },
  { code: 'MU2', label: 'Mixed Use 2 (MU2)' },
];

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
  parcelProvenance?: ResolvedParcelProvenance | null;
  parcelProvenanceBadge?: string | null;
  parcelAddress?: string | null;
}

export const REZONING_STATUTORY_DISCLAIMER =
  'STATUTORY ADVISORY: This tool is an automated spatial planning pre-screening engine. It does NOT constitute a formal Land Use Planning Application under Section 42 of the City of Cape Town Municipal Planning By-law (MPBL 2015). Statutory applications must be compiled and submitted by an accredited SACPLAN Professional Planner.';

export function createDefaultWizardState(): WizardState {
  return {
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
    parcelProvenance: null,
    parcelProvenanceBadge: null,
    parcelAddress: null,
  };
}

interface PersistedRezoningDraft {
  state: WizardState;
  currentStep: number;
  updatedAt: string;
}

function loadPersistedDraft(): { state: WizardState; currentStep: number } {
  const defaults = createDefaultWizardState();
  if (typeof window === 'undefined') {
    return { state: defaults, currentStep: 1 };
  }
  try {
    const raw = window.localStorage.getItem(REZONING_DRAFT_STORAGE_KEY);
    if (!raw) return { state: defaults, currentStep: 1 };
    const parsed = JSON.parse(raw) as Partial<PersistedRezoningDraft>;
    if (!parsed || typeof parsed !== 'object' || !parsed.state) {
      return { state: defaults, currentStep: 1 };
    }
    const s = parsed.state;
    const step =
      typeof parsed.currentStep === 'number' &&
      parsed.currentStep >= 1 &&
      parsed.currentStep <= 5
        ? Math.trunc(parsed.currentStep)
        : 1;
    return {
      currentStep: step,
      state: {
        ...defaults,
        ...s,
        splumaAlignment: {
          ...defaults.splumaAlignment,
          ...(s.splumaAlignment ?? {}),
        },
      },
    };
  } catch {
    return { state: defaults, currentStep: 1 };
  }
}

type StatutoryBulkSnapshot = ReturnType<typeof calculateStatutoryBulk>;

export function buildRezoningSummaryMarkdown(
  state: WizardState,
  currentBulk: StatutoryBulkSnapshot,
  proposedBulk: StatutoryBulkSnapshot,
  exportedAtIso: string = new Date().toISOString()
): string {
  const heightDeparture = state.proposedHeightMeters > currentBulk.maxPermissibleHeightMeters;
  const coverageDeparture = state.proposedCoveragePercent > currentBulk.maxCoveragePercent;
  const farDeparture = state.proposedFar > currentBulk.floorFactor;
  const requiredCommonSetback = currentBulk.setbacks?.commonBoundaryMeters ?? 3.0;
  const setbackDeparture = state.commonBoundarySetbackMeters < requiredCommonSetback;

  const lines = [
    `# CapeWise Rezoning & Statutory Departure Pre-Screening Summary`,
    ``,
    `- **Generated At:** ${exportedAtIso}`,
    `- **Property:** Erf ${state.erfNumber}, ${state.suburb}`,
    ...(state.parcelAddress ? [`- **Address:** ${state.parcelAddress}`] : []),
    `- **Cadastre Provenance:** ${state.parcelProvenanceBadge ?? 'User-entered parameters (not resolved from cadastre)'}`,
    ``,
    `## Step 1: Cadastre & Baseline Rights`,
    `- **Erf Number:** ${state.erfNumber}`,
    `- **Suburb / Planning District:** ${state.suburb}`,
    `- **Site Extent:** ${state.extentM2} m²`,
    `- **Current Zoning (DMS 2015):** ${state.currentZoning}`,
    `- **Current Allowable Max Height:** ${currentBulk.maxPermissibleHeightMeters} m`,
    `- **Current Allowable Max Coverage:** ${currentBulk.maxCoveragePercent}%`,
    `- **Current Allowable Floor Factor (FAR):** ${currentBulk.floorFactor}`,
    ``,
    `## Step 2: Proposed Rights & Development Scope`,
    `- **Target / Proposed Zoning:** ${state.proposedZoning}`,
    `- **Proposed Building Height:** ${state.proposedHeightMeters} m (target zone max: ${proposedBulk.maxPermissibleHeightMeters} m)`,
    `- **Proposed Ground Coverage:** ${state.proposedCoveragePercent}% (target zone max: ${proposedBulk.maxCoveragePercent}%)`,
    `- **Proposed Floor Factor (FAR):** ${state.proposedFar} (target zone max: ${proposedBulk.floorFactor})`,
    `- **Proposed Parking Bays:** ${state.proposedParkingBays}`,
    `- **Proposed Street Setback:** ${state.streetSetbackMeters} m`,
    `- **Proposed Common Boundary Setback:** ${state.commonBoundarySetbackMeters} m`,
    ``,
    `## Step 3: Statutory Departure Gap Analysis`,
    `- **Height:** ${heightDeparture ? `Departure Required (+${(state.proposedHeightMeters - currentBulk.maxPermissibleHeightMeters).toFixed(1)} m)` : 'Within Permitted Envelope'}`,
    `- **Coverage:** ${coverageDeparture ? `Departure Required (+${state.proposedCoveragePercent - currentBulk.maxCoveragePercent}%)` : 'Within Permitted Envelope'}`,
    `- **Floor Factor (FAR):** ${farDeparture ? `Departure Required (+${(state.proposedFar - currentBulk.floorFactor).toFixed(2)})` : 'Within Permitted Envelope'}`,
    `- **Common Boundary Setback:** ${setbackDeparture ? `Departure Required (Relaxation from ${requiredCommonSetback} m to ${state.commonBoundarySetbackMeters} m)` : 'Compliant'}`,
    ``,
    `## Step 4: SPLUMA Act 16 of 2013 Section 7 Alignment`,
    `- **Spatial Justice:** ${state.splumaAlignment.spatialJustice}`,
    `- **Spatial Sustainability:** ${state.splumaAlignment.sustainability}`,
    `- **Efficiency:** ${state.splumaAlignment.efficiency}`,
    `- **Spatial Resilience:** ${state.splumaAlignment.resilience}`,
    `- **Good Administration:** ${state.splumaAlignment.goodAdministration}`,
    ``,
    `## Step 5: Non-Authoritative Planning Motivation Draft`,
    state.aiDraftedMotivation?.trim()
      ? state.aiDraftedMotivation.trim()
      : '_No AI/template motivation drafted prior to export._',
    ``,
    `---`,
    `${REZONING_STATUTORY_DISCLAIMER}`,
    ``,
  ];

  return lines.join('\n');
}

function triggerSummaryDownload(markdownContent: string, erfNumber: string): string {
  const safeErf = erfNumber.replace(/[^A-Za-z0-9_-]/g, '') || 'draft';
  const filename = `capewise-rezoning-summary-erf-${safeErf}.md`;
  const blob = new Blob([markdownContent], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

export const RezoningWizard: React.FC = () => {
  useRouteMeta({ title: 'Rezoning Wizard — CapeWise GIS' });
  const { toast } = useToast();
  const initialDraft = loadPersistedDraft();
  const [currentStep, setCurrentStep] = useState<number>(initialDraft.currentStep);
  const [loading, setLoading] = useState<boolean>(false);
  const [isLookingUp, setIsLookingUp] = useState<boolean>(false);
  const [state, setState] = useState<WizardState>(initialDraft.state);

  // Persist wizard draft locally across reloads
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const payload: PersistedRezoningDraft = {
        state,
        currentStep,
        updatedAt: new Date().toISOString(),
      };
      window.localStorage.setItem(REZONING_DRAFT_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota or privacy-mode errors gracefully
    }
  }, [state, currentStep]);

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

  const zoningOptions = DEFAULT_CURRENT_ZONING_OPTIONS.some(
    (opt) => opt.code === state.currentZoning
  )
    ? DEFAULT_CURRENT_ZONING_OPTIONS
    : [
        ...DEFAULT_CURRENT_ZONING_OPTIONS,
        { code: state.currentZoning, label: `${state.currentZoning} (Resolved from Cadastre)` },
      ];

  const handleErfLookup = async () => {
    const query = state.erfNumber.trim();
    if (!query) return;

    setIsLookingUp(true);
    try {
      const parcel = await resolveParcelByErf(query);
      if (parcel) {
        setState((prev) => ({
          ...prev,
          erfNumber: parcel.erfNumber || prev.erfNumber,
          suburb: parcel.suburb || prev.suburb,
          extentM2: parcel.extentM2 ?? prev.extentM2,
          currentZoning: parcel.zoningCode || prev.currentZoning,
          parcelProvenance: parcel.provenance,
          parcelProvenanceBadge: parcel.provenanceBadge,
          parcelAddress: parcel.address,
        }));
        toast({
          title: 'Cadastral Erf Resolved',
          description: `Found Erf ${parcel.erfNumber} in ${parcel.suburb}${parcel.extentM2 ? ` (${parcel.extentM2} m²)` : ''} [${parcel.provenanceBadge}].`,
        });
      } else {
        toast({
          title: 'Erf Not Found',
          description: `No parcel matching Erf '${query}' was found. Using entered parameters.`,
          variant: 'destructive',
        });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to query cadastre.';
      toast({
        title: 'Cadastre Lookup Error',
        description: message,
        variant: 'destructive',
      });
    } finally {
      setIsLookingUp(false);
    }
  };

  const handleResetDraft = () => {
    const defaults = createDefaultWizardState();
    setState(defaults);
    setCurrentStep(1);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(REZONING_DRAFT_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
    }
    toast({
      title: 'Draft Reset',
      description: 'Cleared saved rezoning draft and restored default parameters.',
    });
  };

  const handleExportSummary = () => {
    const markdown = buildRezoningSummaryMarkdown(state, currentBulk, proposedBulk);
    const filename = triggerSummaryDownload(markdown, state.erfNumber);
    toast({
      title: 'Rezoning Summary Exported',
      description: `Downloaded ${filename} and saved draft locally.`,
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
      {/* Title & Draft Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-surface-200 dark:border-surface-800 pb-5">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Compass className="w-6 h-6 text-primary-600" aria-hidden="true" />
            <h1 className="text-2xl font-bold tracking-tight text-surface-900 dark:text-surface-100 font-display">
              Rezoning &amp; Statutory Departure Wizard
            </h1>
          </div>
          <p className="text-sm text-surface-600 dark:text-surface-400">
            Guided 5-step departure evaluation under the City of Cape Town MPBL 2015 and SPLUMA Act 16 of 2013. Drafts auto-save in your browser.
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleResetDraft}
          className="min-h-[44px] text-xs font-semibold cursor-pointer self-start sm:self-auto"
        >
          <RotateCcw className="w-4 h-4 mr-1.5" aria-hidden="true" />
          Reset Draft
        </Button>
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
          <button
            key={s.num}
            type="button"
            onClick={() => setCurrentStep(s.num)}
            className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap min-h-[44px] transition-all cursor-pointer ${
              currentStep === s.num
                ? 'bg-primary-600 text-surface-50 shadow-xs'
                : currentStep > s.num
                ? 'bg-primary-50 dark:bg-primary-900/40 text-primary-700 dark:text-primary-300'
                : 'bg-surface-100 dark:bg-surface-800 text-surface-600 dark:text-surface-400'
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-surface-900/10 flex items-center justify-center text-[10px]">
              {s.num}
            </span>
            <span>{s.label}</span>
          </button>
        ))}
      </div>

      {/* Step 1: Cadastre & Baseline */}
      {currentStep === 1 && (
        <div className="p-6 rounded-2xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-surface-900 dark:text-surface-100 flex items-center gap-2">
              <Building className="w-5 h-5 text-primary-600" aria-hidden="true" />
              Step 1: Baseline Cadastre &amp; Current Zoning
            </h2>
            {state.parcelProvenanceBadge && (
              <span
                className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-mono font-semibold ${
                  state.parcelProvenance === 'demo-fixture'
                    ? 'bg-state-warning/15 text-state-warning'
                    : 'bg-primary-500/15 text-primary-700 dark:text-primary-300'
                }`}
              >
                {state.parcelProvenanceBadge}
              </span>
            )}
          </div>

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
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleErfLookup}
                  disabled={isLookingUp || !state.erfNumber.trim()}
                  className="min-h-[44px] text-xs cursor-pointer"
                >
                  {isLookingUp ? 'Looking up...' : 'Lookup Erf'}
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
                {zoningOptions.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.label}
                  </option>
                ))}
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
            <Building className="w-5 h-5 text-primary-600" aria-hidden="true" />
            Step 2: Proposed Rights &amp; Development Scope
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
            <Scale className="w-5 h-5 text-primary-600" aria-hidden="true" />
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
                  <AlertTriangle className="w-4 h-4" aria-hidden="true" /> Departure Required (+{(state.proposedHeightMeters - currentBulk.maxPermissibleHeightMeters).toFixed(1)}m)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-success">
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Within Permitted Envelope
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
                  <AlertTriangle className="w-4 h-4" aria-hidden="true" /> Departure Required (+{(state.proposedCoveragePercent - currentBulk.maxCoveragePercent)}%)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-success">
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Within Permitted Envelope
                </span>
              )}
            </div>

            <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-100/50 dark:bg-surface-800/40 flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-surface-900 dark:text-surface-100 block">Floor Factor (FAR)</span>
                <span className="text-xs text-surface-500">
                  Current allowable: {currentBulk.floorFactor} | Proposed: {state.proposedFar}
                </span>
              </div>
              {farDeparture ? (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-warning">
                  <AlertTriangle className="w-4 h-4" aria-hidden="true" /> Departure Required (+{(state.proposedFar - currentBulk.floorFactor).toFixed(2)})
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-success">
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Within Permitted Envelope
                </span>
              )}
            </div>

            <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-100/50 dark:bg-surface-800/40 flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-surface-900 dark:text-surface-100 block">Common Boundary Setback</span>
                <span className="text-xs text-surface-500">
                  Current statutory requirement: {currentBulk.setbacks?.commonBoundaryMeters ?? 3.0}m | Proposed: {state.commonBoundarySetbackMeters}m
                </span>
              </div>
              {state.commonBoundarySetbackMeters < (currentBulk.setbacks?.commonBoundaryMeters ?? 3.0) ? (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-warning">
                  <AlertTriangle className="w-4 h-4" aria-hidden="true" /> Departure Required (Relaxation to {state.commonBoundarySetbackMeters}m)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-success">
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Compliant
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
            <Scale className="w-5 h-5 text-primary-600" aria-hidden="true" />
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-surface-900 dark:text-surface-100 flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-primary-600" aria-hidden="true" />
              Step 5: Non-Authoritative Planning Motivation Draft
            </h2>
            <Button
              type="button"
              onClick={handleGenerateAiMotivation}
              disabled={loading}
              className="min-h-[44px] text-xs font-semibold cursor-pointer"
            >
              {loading ? 'Drafting with AI...' : 'Draft Motivation with AI'}
            </Button>
          </div>

          {state.aiDraftedMotivation ? (
            <div className="space-y-3">
              <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-100 dark:bg-surface-900 font-mono text-xs whitespace-pre-wrap max-h-96 overflow-y-auto text-surface-800 dark:text-surface-200">
                {state.aiDraftedMotivation}
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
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
              Click &quot;Draft Motivation with AI&quot; to compile your statutory proposal into a structured SPLUMA &amp; MPBL motivation brief, then export your complete 5-step summary below.
            </div>
          )}
        </div>
      )}

      {/* Navigation Buttons */}
      <div className="flex items-center justify-between pt-4 border-t border-surface-200 dark:border-surface-800">
        <Button
          type="button"
          variant="outline"
          disabled={currentStep === 1}
          onClick={() => setCurrentStep((prev) => Math.max(1, prev - 1))}
          className="min-h-[44px] text-xs font-semibold cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 mr-1.5" aria-hidden="true" /> Previous
        </Button>

        {currentStep < 5 ? (
          <Button
            type="button"
            variant="default"
            onClick={() => setCurrentStep((prev) => Math.min(5, prev + 1))}
            className="min-h-[44px] text-xs font-semibold cursor-pointer"
          >
            Next <ArrowRight className="w-4 h-4 ml-1.5" aria-hidden="true" />
          </Button>
        ) : (
          <Button
            type="button"
            variant="default"
            onClick={handleExportSummary}
            className="min-h-[44px] text-xs font-semibold cursor-pointer"
          >
            <Download className="w-4 h-4 mr-1.5" aria-hidden="true" />
            Complete &amp; Export Summary
          </Button>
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
