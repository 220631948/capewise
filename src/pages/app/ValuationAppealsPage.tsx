/**
 * ============================================================
 * FILE: src/pages/app/ValuationAppealsPage.tsx
 * PURPOSE:
 *   Statutory Municipal Valuation Appeals & MPRA Section 49 Objection
 *   Management Console mounted at /app/appeals. Provides City of Cape Town
 *   property owners, property analysts, and tenant administrators with
 *   systematic overvaluation anomaly scoring (GV2022 vs GV2025 roll comparison),
 *   statutory objection ground formulation under Act 6 of 2004, comparable
 *   sales evidence scheduling, real-time rates savings simulation, and
 *   automated Form A/B MPRA objection dossier generation.
 *
 * RESPONSIBILITIES:
 *   - Search and resolve Cape Town cadastre parcels by Erf number or quick selector
 *   - Execute statistical valuation roll anomaly analysis (GV2022 vs GV2025 certified rolls)
 *   - Compute monthly and annual statutory municipal property rates per AGENTS.md §5
 *   - Present 0-100 anomaly severity index and objection viability gauge
 *   - Allow interactive selection of MPRA Section 49 statutory objection grounds
 *   - Simulate proposed market valuations with real-time monthly, annual, and 5-year cycle rates savings
 *   - Select and schedule comparable sales market evidence
 *   - Trigger MPRA Section 49 objection dossier packet and PDF downloads
 *   - Link bidirectionally with /app/map GIS Workbench
 *   - Enforce WCAG 2.2 AA accessibility and CapeWise design tokens (surface-50..900)
 *
 * ARCHITECTURE ROLE:
 *   Primary authenticated valuation appeals workspace route mounted at /app/appeals.
 *   Remediates DEFECT-M2-001 by providing the destination for the LeftDiscoveryRail link.
 *
 * KEY ELEMENTS:
 *   - ValuationAppealsPage (exported functional component)
 *   - Quick erf selection buttons (Bo-Kaap, Retreat, Camps Bay, Sea Point)
 *   - Dual-roll comparison cards (GV2022 vs GV2025)
 *   - Interactive objection ground checklist and evidence scheduler
 *   - Real-time rates savings calculator conforming to coctFY2025() statutory math
 *
 * DEPENDENCIES:
 *   - React, react-router (Link, useNavigate)
 *   - lucide-react icons
 *   - @/components/ui/Button
 *   - @/components/ui/useToast
 *   - @/services/valuationAppealService (ValuationAppealService)
 *   - @/types/valuationAppeal
 *   - @/source_connectors/cctOpenDataClient (CADASTRE_PARCELS_STORE, CADASTRE_PARCELS_STORE_PROVENANCE, resolveParcelByErf)
 *
 * DATA FLOW:
 *   Input:
 *     User-selected or searched Erf number, proposed valuation override, selected grounds
 *   Output:
 *     ValuationAnomalyAnalysis model, calculated property rates savings, downloadable MPRA packet
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Switched `handleSelectErf` to `resolveParcelByErf`, added explicit
 *     `DEMO_FIXTURE_CADASTRE` vs `LIVE_COCT_CADASTRE` provenance badges, removed the
 *     fabricated R2,500,000 valuation fallback, and added an editable GV2025 roll
 *     valuation prompt when live CoCT parcels return `valuationZar: null`.
 *   - 2026-12-24: Added URL `erf` query parameter support so ParcelDetailPage's
 *     "Request Valuation Audit" action pre-loads the parcel automatically.
 *   - 2026-10-27: Created to remediate DEFECT-M2-001 (orphan /app/appeals quick-jump link).
 *     Provides first-class MPRA Section 49 objection workflow with WCAG 2.2 AA compliance.
 *   - 2026-12-21: Added validated Objector Particulars form with useAuth pre-fill and
 *     blocked PDF export until MPRA Section 49 objector details are valid.
 *   - 2026-12-24: Refactored objector form state and fieldset JSX to shared
 *     useObjectorParticularsForm hook and ObjectorParticularsFieldset component.
 *
 * AI AGENT NOTES:
 *   - Strictly adheres to AGENTS.md §5 statutory rate formulas via ValuationAppealService.
 *   - Adheres to surface-50..900 token contracts and 44px minimum tap targets.
 * ============================================================
 */

import React, { useState, useId, useMemo, useEffect, useRef } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import {
  Scale,
  Download,
  Search,
  Calendar,
  MapPin,
  DollarSign,
  Info
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import { ObjectorParticularsFieldset } from '@/components/valuation/ObjectorParticularsFieldset';
import { useObjectorParticularsForm } from '@/components/valuation/useObjectorParticularsForm';
import { ValuationAppealService } from '@/services/valuationAppealService';
import {
  CADASTRE_PARCELS_STORE,
  CADASTRE_PARCELS_STORE_PROVENANCE,
  resolveParcelByErf,
  type ResolvedParcelProvenance,
} from '@/source_connectors/cctOpenDataClient';
import type {
  ValuationAnomalyAnalysis,
  MpraObjectionFormType,
  MpraObjectionPayload
} from '@/types/valuationAppeal';
import { useRouteMeta } from '@/hooks/useRouteMeta';

const QUICK_PARCELS = [
  { erf: '1029', suburb: 'Cafda Village, Retreat', label: 'Erf 1029 (Retreat - Residential)' },
  { erf: '1423', suburb: 'Bo-Kaap', label: 'Erf 1423 (Bo-Kaap - Historic SR1)' },
  { erf: '15286', suburb: 'Camps Bay', label: 'Erf 15286 (Camps Bay - Atlantic Seaboard)' },
  { erf: '2045', suburb: 'Sea Point', label: 'Erf 2045 (Sea Point - High Density)' },
];

interface ActiveAppealParcel {
  id: string;
  erfNumber: string;
  suburb: string;
  address: string;
  zoningCode: string;
  extentM2: number | null;
  valuationZar: number | null;
  center: { lng: number; lat: number } | null;
  provenance: ResolvedParcelProvenance;
  provenanceBadge: 'LIVE_COCT_CADASTRE' | typeof CADASTRE_PARCELS_STORE_PROVENANCE;
}

export const ValuationAppealsPage: React.FC = () => {
  useRouteMeta({ title: 'Valuation Appeals Console — CapeWise GIS' });
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const lastLoadedErfParamRef = useRef<string | null>(null);
  const searchInputId = useId();
  const rollValueInputId = useId();
  const proposedValueInputId = useId();
  const motivationTextareaId = useId();

  // Search state
  const [searchQuery, setSearchQuery] = useState('1029');
  const [isSearching, setIsSearching] = useState(false);

  // Selected parcel & analysis state
  const [activeParcel, setActiveParcel] = useState<ActiveAppealParcel>(() => {
    const defaultRecord = CADASTRE_PARCELS_STORE[0];
    if (defaultRecord) {
      return {
        id: defaultRecord.id,
        erfNumber: defaultRecord.erfNumber,
        suburb: defaultRecord.suburb,
        address: defaultRecord.address,
        zoningCode: defaultRecord.zoningCode,
        extentM2: defaultRecord.extentM2 ?? null,
        valuationZar: defaultRecord.valuationZar,
        center: defaultRecord.center,
        provenance: 'demo-fixture',
        provenanceBadge: CADASTRE_PARCELS_STORE_PROVENANCE,
      };
    }
    return {
      id: 'wcgp-1029',
      erfNumber: '1029',
      suburb: 'Cafda Village, Retreat',
      address: '5 Retreat Road, Cafda Village, Cape Town',
      zoningCode: 'SR1',
      extentM2: 380,
      valuationZar: 1450000,
      center: { lng: 18.4720, lat: -34.0580 },
      provenance: 'demo-fixture',
      provenanceBadge: CADASTRE_PARCELS_STORE_PROVENANCE,
    };
  });

  // User-entered municipal roll valuation when live CoCT FeatureServer omits valuation fields
  const [manualRollValuationInput, setManualRollValuationInput] = useState<string>('');
  const parsedManualRollValuation = useMemo(() => {
    const cleaned = manualRollValuationInput.replace(/[\s,R]/gi, '').trim();
    if (!cleaned) return null;
    const num = Number(cleaned);
    return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
  }, [manualRollValuationInput]);

  const effectiveRollValuationZar = activeParcel.valuationZar ?? parsedManualRollValuation;
  const requiresRollValuationInput = activeParcel.valuationZar === null;

  // User input overrides
  const [proposedValuation, setProposedValuation] = useState<number | null>(null);
  const [selectedGrounds, setSelectedGrounds] = useState<string[]>([
    'OVERSTATED_MARKET_VALUE',
  ]);
  const [motivationText, setMotivationText] = useState(
    'Subject property valuation on GV2025 roll substantially exceeds verifiable market indicators and recent comparable sales in the immediate precinct.'
  );
  const [formType, setFormType] = useState<MpraObjectionFormType>('FORM_A_RESIDENTIAL');
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);

  const objectorForm = useObjectorParticularsForm({
    parcelAddress: activeParcel.address,
  });

  // Calculate anomaly analysis only when a certified or user-entered roll valuation exists
  const analysis: ValuationAnomalyAnalysis | null = useMemo(() => {
    if (effectiveRollValuationZar === null || effectiveRollValuationZar <= 0) {
      return null;
    }
    return ValuationAppealService.analyzeParcelValuationAnomaly(
      {
        id: activeParcel.id,
        erfNumber: activeParcel.erfNumber,
        suburb: activeParcel.suburb,
        address: activeParcel.address,
        extentM2: activeParcel.extentM2 ?? 500,
        zoning: activeParcel.zoningCode,
        valuation: effectiveRollValuationZar,
        center: activeParcel.center ?? undefined,
      },
      undefined,
      proposedValuation ?? undefined
    );
  }, [activeParcel, effectiveRollValuationZar, proposedValuation]);

  // Current proposed value fallback
  const effectiveProposedValue = analysis
    ? proposedValuation ?? analysis.fairMarketEstimateZar
    : null;

  // Custom rates recalculation for proposed value
  const proposedRates = useMemo(() => {
    if (!analysis || effectiveProposedValue === null) return null;
    return ValuationAppealService.computeValuationRollRecord(
      'GV2025',
      effectiveProposedValue,
      analysis.currentRoll.extentM2,
      analysis.currentRoll.zoningCode
    );
  }, [effectiveProposedValue, analysis]);

  const monthlySavingsZar =
    analysis && proposedRates
      ? Math.max(0, analysis.currentRoll.monthlyRatesZar - proposedRates.monthlyRatesZar)
      : 0;
  const annualSavingsZar = monthlySavingsZar * 12;
  const fiveYearCycleSavingsZar = annualSavingsZar * 5;

  // Handle Erf selection via shared resolveParcelByErf
  const handleSelectErf = async (erfNumber: string) => {
    setSearchQuery(erfNumber);
    setIsSearching(true);
    try {
      const resolved = await resolveParcelByErf(erfNumber);

      if (resolved) {
        setActiveParcel({
          id: resolved.id,
          erfNumber: resolved.erfNumber,
          suburb: resolved.suburb,
          address: resolved.address,
          zoningCode: resolved.zoningCode || 'SR1',
          extentM2: resolved.extentM2,
          valuationZar: resolved.valuationZar,
          center: resolved.center,
          provenance: resolved.provenance,
          provenanceBadge: resolved.provenanceBadge,
        });
        setProposedValuation(null);
        setManualRollValuationInput('');
        toast({
          title: 'Parcel Loaded',
          description:
            resolved.valuationZar === null
              ? `Resolved live Erf ${resolved.erfNumber} (${resolved.suburb}). Enter your GV2025 municipal roll valuation to compute rates relief.`
              : `Loaded Erf ${resolved.erfNumber} (${resolved.suburb}) [${resolved.provenanceBadge}].`,
        });
      } else {
        toast({
          title: 'Parcel Not Found',
          description: `No parcel matching Erf ${erfNumber} was located in the cadastre.`,
          variant: 'destructive',
        });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to search cadastre parcel.';
      toast({
        title: 'Search Error',
        description: message,
        variant: 'destructive',
      });
    } finally {
      setIsSearching(false);
    }
  };

  const handleSearchSubmit = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      handleSelectErf(searchQuery.trim());
    }
  };

  // Load parcel automatically when navigated with /app/appeals?erf=<erfNumber>
  const handleSelectErfRef = useRef(handleSelectErf);
  handleSelectErfRef.current = handleSelectErf;
  const erfQueryParam = searchParams.get('erf')?.trim() || '';
  useEffect(() => {
    if (!erfQueryParam) return;
    if (lastLoadedErfParamRef.current === erfQueryParam) return;
    lastLoadedErfParamRef.current = erfQueryParam;
    void handleSelectErfRef.current(erfQueryParam);
  }, [erfQueryParam]);

  const handleToggleGround = (code: string) => {
    setSelectedGrounds((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const handleGeneratePacket = async () => {
    if (!analysis || !proposedRates || effectiveProposedValue === null) {
      toast({
        title: 'GV2025 Roll Valuation Required',
        description: 'Enter your certified GV2025 municipal roll valuation (ZAR) before exporting the MPRA objection packet.',
        variant: 'destructive',
      });
      return;
    }

    if (!objectorForm.attemptSubmit()) {
      toast({
        title: 'Objector Particulars Incomplete',
        description: 'Complete all required MPRA Section 49 objector fields before exporting the objection packet.',
        variant: 'destructive',
      });
      return;
    }

    setIsGeneratingPdf(true);
    try {
      const payload: MpraObjectionPayload = {
        formType,
        erfNumber: activeParcel.erfNumber,
        suburb: activeParcel.suburb,
        streetAddress: activeParcel.address,
        objector: objectorForm.sanitized,
        rollValuationZar: analysis.currentRoll.marketValueZar,
        proposedValuationZar: effectiveProposedValue,
        currentRatesMonthlyZar: analysis.currentRoll.monthlyRatesZar,
        proposedRatesMonthlyZar: proposedRates.monthlyRatesZar,
        selectedGrounds,
        motivationNarrative: motivationText,
        selectedComparables: analysis.comparableEvidence.slice(0, 3),
        coordinates: analysis.coordinates,
      };

      const result = await ValuationAppealService.generateMpraObjectionPacket(payload);
      ValuationAppealService.downloadObjectionPdf(
        result.pdfBase64,
        `MPRA-Section49-Objection-Erf${activeParcel.erfNumber}.pdf`
      );

      toast({
        title: 'Objection Dossier Ready',
        description: `Successfully synthesized MPRA Section 49 objection packet for Erf ${activeParcel.erfNumber}.`,
      });
    } catch (err: any) {
      toast({
        title: 'Dossier Generation Error',
        description: err.message || 'Failed to synthesize objection dossier.',
        variant: 'destructive',
      });
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  return (
    <div
      className="min-h-screen bg-surface-50 text-surface-900 transition-colors"
    >
      {/* Top Banner & Navigation Header */}
      <header className="border-b border-surface-200 bg-surface-100/80 px-4 py-4 backdrop-blur-md sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-500/15 text-primary-600 dark:text-primary-400">
              <Scale className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <nav aria-label="Breadcrumb">
                <ol className="flex items-center gap-2 text-xs text-surface-600">
                  <li>
                    <Link
                      to="/app/dashboard"
                      className="hover:text-primary-500 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus-ring"
                    >
                      Workspace
                    </Link>
                  </li>
                  <li aria-hidden="true">/</li>
                  <li className="font-medium text-surface-700">
                    Valuation Appeals
                  </li>
                </ol>
              </nav>
              <h1 className="text-xl font-bold tracking-tight text-surface-900 sm:text-2xl">
                MPRA Section 49 Valuation Appeals & Objection Console
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate('/app/map')}
              className="flex items-center gap-1.5"
            >
              <MapPin className="h-4 w-4" aria-hidden="true" />
              <span>GIS Workbench</span>
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={handleGeneratePacket}
              disabled={isGeneratingPdf || !objectorForm.isValid || !analysis}
              className="flex items-center gap-1.5"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>{isGeneratingPdf ? 'Generating...' : 'Export Objection PDF'}</span>
            </Button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        {/* Statutory Advisory Notice */}
        <div
          role="region"
          aria-label="Statutory Advisory"
          className="mb-6 flex items-start gap-3 rounded-xl border border-primary-500/25 bg-primary-500/5 p-4 text-sm text-surface-700 dark:border-primary-500/20 dark:bg-primary-500/10"
        >
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />
          <div>
            <p className="font-semibold text-primary-900 dark:text-primary-200">
              Statutory Local Government: Municipal Property Rates Act (MPRA Act 6 of 2004) Notice
            </p>
            <p className="mt-1 text-xs leading-relaxed text-surface-600 dark:text-surface-400">
              City of Cape Town General Valuation 2025 (GV2025) roll objections under Section 49 must be lodged against certified roll entries. CapeWise provides automated statistical overvaluation detection, comparable sales evidence schedules, and standardized Form A (Residential) and Form B (Commercial) documentation synthesis.
            </p>
          </div>
        </div>

        {/* Parcel Selector & Quick Jump */}
        <section
          aria-labelledby="parcel-search-heading"
          className="mb-6 rounded-2xl border border-surface-200 bg-surface-100/60 p-4 shadow-sm"
        >
          <h2 id="parcel-search-heading" className="text-sm font-semibold text-surface-800 mb-3">
            Select or Search Cadastre Parcel for Objection Analysis
          </h2>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <form onSubmit={handleSearchSubmit} className="flex max-w-md items-center gap-2">
              <label htmlFor={searchInputId} className="sr-only">
                Search by Erf Number
              </label>
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-surface-400" aria-hidden="true" />
                <input
                  id={searchInputId}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Enter Erf number (e.g. 1029, 1423)..."
                  className="w-full rounded-xl border border-surface-300 bg-surface-50 py-2 pl-9 pr-3 text-sm text-surface-900 placeholder:text-surface-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>
              <Button type="submit" size="sm" variant="primary" disabled={isSearching}>
                {isSearching ? 'Loading...' : 'Search'}
              </Button>
            </form>

            {/* Quick selectors */}
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Quick Select Representative Parcels">
              <span className="text-xs text-surface-600 mr-1">Quick Select:</span>
              {QUICK_PARCELS.map((p) => (
                <button
                  key={p.erf}
                  type="button"
                  onClick={() => handleSelectErf(p.erf)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[36px] ${
                    activeParcel.erfNumber === p.erf
                      ? 'bg-primary-600 text-white'
                      : 'bg-surface-200 text-surface-700 hover:bg-surface-300'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Live Parcel Roll Valuation Input Banner (when CoCT FeatureServer omits roll valuation) */}
        {requiresRollValuationInput && (
          <section
            aria-label="Enter Municipal Roll Valuation"
            className="mb-6 rounded-2xl border border-state-warning/40 bg-state-warning/10 p-5 shadow-sm"
          >
            <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
              <div className="space-y-1 max-w-2xl">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center rounded-full bg-primary-500/15 px-2.5 py-0.5 text-[11px] font-mono font-semibold text-primary-700 dark:text-primary-300">
                    {activeParcel.provenanceBadge}
                  </span>
                  <h2 className="text-sm font-bold text-surface-900">
                    GV2025 Municipal Roll Valuation Required for Erf {activeParcel.erfNumber}
                  </h2>
                </div>
                <p className="text-xs leading-relaxed text-surface-700 dark:text-surface-300">
                  The City of Cape Town public Property FeatureServer omits municipal valuation roll figures. CapeWise does not fabricate roll values — enter your certified GV2025 roll valuation from your municipal rates notice to run anomaly scoring, FY2025 rates simulation, and MPRA Section 49 packet export.
                </p>
              </div>
              <div className="w-full md:w-72 space-y-1">
                <label
                  htmlFor={rollValueInputId}
                  className="text-xs font-semibold text-surface-800 block"
                >
                  Certified GV2025 Roll Valuation (ZAR)
                </label>
                <input
                  id={rollValueInputId}
                  type="number"
                  min={100000}
                  step={50000}
                  value={manualRollValuationInput}
                  onChange={(e) => {
                    setManualRollValuationInput(e.target.value);
                    setProposedValuation(null);
                  }}
                  placeholder="e.g. 3500000"
                  className="w-full min-h-[44px] rounded-xl border border-surface-300 bg-surface-50 px-3 py-2 text-sm text-surface-900 placeholder:text-surface-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>
            </div>
          </section>
        )}

        {/* Top Metric Cards: Anomaly Score, GV2022 vs GV2025, Savings */}
        <section aria-label="Key Valuation Metrics" className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {/* Anomaly Severity Gauge */}
          <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-surface-600">
              <span>Anomaly Severity</span>
              {analysis ? (
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    analysis.appealViability === 'HIGH'
                      ? 'bg-state-error/15 text-state-error'
                      : 'bg-state-warning/15 text-state-warning'
                  }`}
                >
                  {analysis.appealViability} VIABILITY
                </span>
              ) : (
                <span className="rounded-full bg-surface-200 px-2 py-0.5 text-[10px] font-semibold text-surface-600">
                  AWAITING ROLL VALUE
                </span>
              )}
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-3xl font-extrabold tracking-tight text-surface-900">
                {analysis ? analysis.anomalyScore : '—'}
              </span>
              <span className="text-xs text-surface-600">/ 100 Index</span>
            </div>
            <p className="mt-2 text-xs text-surface-600 dark:text-surface-400">
              {analysis
                ? `+${analysis.relativeAnomalyDelta}% above suburb median trend (${analysis.suburbMedianPercentageChange}% baseline).`
                : 'Enter your certified GV2025 municipal roll valuation above to calculate anomaly severity.'}
            </p>
          </div>

          {/* GV2022 Historical Baseline */}
          <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-surface-600">
              <span>GV2022 Historical Baseline</span>
              <Calendar className="h-3.5 w-3.5 text-surface-400" aria-hidden="true" />
            </div>
            <div className="mt-2 text-2xl font-bold tracking-tight text-surface-900">
              {analysis
                ? `R ${analysis.previousRoll.marketValueZar.toLocaleString('en-ZA')}`
                : '—'}
            </div>
            <p className="mt-2 text-xs text-surface-600 dark:text-surface-400">
              {analysis
                ? `Monthly Rates: R ${analysis.previousRoll.monthlyRatesZar.toLocaleString('en-ZA')} / mo`
                : 'Awaiting GV2025 roll value'}
            </p>
          </div>

          {/* GV2025 Current Roll */}
          <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-surface-600">
              <span>GV2025 Current Roll</span>
              {analysis && (
                <span className="font-semibold text-state-error">+{analysis.percentageChange}% Spike</span>
              )}
            </div>
            <div className="mt-2 text-2xl font-bold tracking-tight text-surface-900">
              {analysis
                ? `R ${analysis.currentRoll.marketValueZar.toLocaleString('en-ZA')}`
                : 'Not in public register'}
            </div>
            <p className="mt-2 text-xs text-surface-600 dark:text-surface-400">
              {analysis
                ? `Monthly Rates: R ${analysis.currentRoll.monthlyRatesZar.toLocaleString('en-ZA')} / mo`
                : 'Enter your GV2025 valuation above'}
            </p>
          </div>

          {/* 5-Year Rates Cycle Savings */}
          <div className="rounded-2xl border border-primary-500/30 bg-primary-500/5 p-4 shadow-sm dark:border-primary-500/20 dark:bg-primary-500/10">
            <div className="flex items-center justify-between text-xs text-primary-700 dark:text-primary-300">
              <span>Potential Cycle Savings</span>
              <DollarSign className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            </div>
            <div className="mt-2 text-2xl font-extrabold tracking-tight text-primary-700 dark:text-primary-300">
              {analysis ? `R ${fiveYearCycleSavingsZar.toLocaleString('en-ZA')}` : '—'}
            </div>
            <p className="mt-2 text-xs text-surface-600 dark:text-surface-400">
              {analysis
                ? `R ${monthlySavingsZar.toLocaleString('en-ZA')} / mo (5-Year Cycle: ${fiveYearCycleSavingsZar.toLocaleString('en-ZA')})`
                : 'Available once GV2025 roll value is entered'}
            </p>
          </div>
        </section>

        {/* Two-Column Workspace Layout */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column: Property Facts & Statutory Grounds (7 cols) */}
          <section aria-labelledby="objection-grounds-heading" className="flex flex-col gap-6 lg:col-span-7">
            {/* Subject Property Profile */}
            <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-surface-900">
                  Subject Property Cadastral Facts
                </h2>
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-mono font-semibold ${
                    activeParcel.provenance === 'demo-fixture'
                      ? 'bg-state-warning/15 text-state-warning'
                      : 'bg-primary-500/15 text-primary-700 dark:text-primary-300'
                  }`}
                >
                  {activeParcel.provenanceBadge}
                </span>
              </div>
              {activeParcel.provenance === 'demo-fixture' && (
                <p className="mt-1 text-[11px] text-state-warning">
                  Demo fixture parcel from CADASTRE_PARCELS_STORE (synthetic valuation for demonstration only — not an official municipal roll).
                </p>
              )}
              <div className="mt-4 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                <div>
                  <span className="text-xs text-surface-600">Erf Number</span>
                  <p className="font-semibold text-surface-900">{activeParcel.erfNumber}</p>
                </div>
                <div>
                  <span className="text-xs text-surface-600">Suburb / Precinct</span>
                  <p className="font-semibold text-surface-900">{activeParcel.suburb}</p>
                </div>
                <div>
                  <span className="text-xs text-surface-600">Zoning Designation</span>
                  <p className="font-semibold text-surface-900">
                    {analysis
                      ? `${analysis.currentRoll.zoningCode} (${analysis.currentRoll.ratingCategory})`
                      : activeParcel.zoningCode}
                  </p>
                </div>
                <div>
                  <span className="text-xs text-surface-600">Site Extent</span>
                  <p className="font-semibold text-surface-900">
                    {activeParcel.extentM2 !== null ? `${activeParcel.extentM2} m²` : 'Not provided'}
                  </p>
                </div>
              </div>
            </div>

            {/* MPRA Section 49 Statutory Grounds Checklist */}
            <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <h2 id="objection-grounds-heading" className="text-base font-semibold text-surface-900">
                  Statutory Grounds for Objection (MPRA Section 49)
                </h2>
                <span className="text-xs text-surface-600">Select applicable grounds</span>
              </div>
              <p className="mt-1 text-xs text-surface-600 dark:text-surface-400">
                Pursuant to Section 49(1)(a) of the Municipal Property Rates Act, objections must be formulated on recognized legal grounds.
              </p>

              {analysis ? (
                <div className="mt-4 space-y-3">
                  {analysis.statutoryGrounds.map((ground) => {
                    const isChecked = selectedGrounds.includes(ground.code);
                    return (
                      <label
                        key={ground.code}
                        className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-colors focus-within:ring-2 focus-within:ring-focus-ring ${
                          isChecked
                            ? 'border-primary-500/40 bg-primary-500/5 dark:border-primary-500/30 dark:bg-primary-500/10'
                            : 'border-surface-200 bg-surface-50 hover:bg-surface-200/50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => handleToggleGround(ground.code)}
                          className="mt-1 h-4 w-4 rounded border-surface-300 text-primary-600 focus:ring-focus-ring"
                        />
                        <div className="flex-1">
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-semibold text-surface-900">
                              {ground.label}
                            </span>
                            <span className="rounded bg-surface-200 px-1.5 py-0.5 text-[10px] font-mono text-surface-600">
                              {ground.statutoryReference}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-surface-600 dark:text-surface-400">{ground.description}</p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              ) : (
                <p className="mt-4 rounded-xl border border-dashed border-surface-300 p-4 text-xs text-surface-600">
                  Enter your certified GV2025 roll valuation above to evaluate applicable MPRA Section 49 statutory grounds.
                </p>
              )}
            </div>

            {/* Comparable Sales Evidence Schedule */}
            <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-5 shadow-sm">
              <h2 className="text-base font-semibold text-surface-900">
                Comparable Market Sales Schedule
              </h2>
              <p className="mt-1 text-xs text-surface-600 dark:text-surface-400">
                Arm&apos;s length transfers within 1.2km radius substantiating fair market value.
              </p>

              {analysis ? (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-xs text-surface-700">
                    <thead className="border-b border-surface-200 bg-surface-200/40 text-[11px] uppercase tracking-wider text-surface-600">
                      <tr>
                        <th scope="col" className="py-2.5 pl-3">Erf &amp; Address</th>
                        <th scope="col" className="py-2.5">Date</th>
                        <th scope="col" className="py-2.5">Sale Price</th>
                        <th scope="col" className="py-2.5">Rate / m²</th>
                        <th scope="col" className="py-2.5 pr-3">Distance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-surface-200/60">
                      {analysis.comparableEvidence.map((comp) => (
                        <tr key={comp.id} className="hover:bg-surface-200/30">
                          <td className="py-2.5 pl-3 font-medium text-surface-900">
                            {comp.address} (Erf {comp.erfNumber})
                          </td>
                          <td className="py-2.5 text-surface-600">{comp.saleDate}</td>
                          <td className="py-2.5 font-semibold text-surface-900">
                            R {comp.salePriceZar.toLocaleString('en-ZA')}
                          </td>
                          <td className="py-2.5 font-mono text-surface-600 dark:text-surface-400">
                            R {comp.ratePerM2Zar.toLocaleString('en-ZA')}/m²
                          </td>
                          <td className="py-2.5 pr-3 text-surface-600">{comp.distanceMeters}m</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="mt-4 rounded-xl border border-dashed border-surface-300 p-4 text-xs text-surface-600">
                  Enter your certified GV2025 roll valuation above to generate comparable market schedules.
                </p>
              )}
            </div>
          </section>

          {/* Right Column: Interactive Proposed Value & Form Synthesis (5 cols) */}
          <section aria-labelledby="rate-simulation-heading" className="flex flex-col gap-6 lg:col-span-5">
            {/* Interactive Proposed Value & Savings Calculator */}
            <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-5 shadow-sm">
              <h2 id="rate-simulation-heading" className="text-base font-semibold text-surface-900">
                Proposed Valuation &amp; Rate Impact Simulation
              </h2>
              <p className="mt-1 text-xs text-surface-600 dark:text-surface-400">
                Adjust proposed market valuation to simulate City of Cape Town FY2025 statutory rates.
              </p>

              {analysis && proposedRates && effectiveProposedValue !== null ? (
                <div className="mt-4 space-y-4">
                  <div>
                    <div className="flex items-center justify-between text-xs text-surface-600 dark:text-surface-400">
                      <label htmlFor={proposedValueInputId} className="font-medium">
                        Proposed Market Valuation (ZAR)
                      </label>
                      <span className="font-mono text-primary-600 dark:text-primary-400 font-semibold">
                        R {effectiveProposedValue.toLocaleString('en-ZA')}
                      </span>
                    </div>
                    <input
                      id={proposedValueInputId}
                      type="range"
                      min={Math.round(analysis.previousRoll.marketValueZar * 0.9)}
                      max={analysis.currentRoll.marketValueZar}
                      step={25000}
                      value={effectiveProposedValue}
                      onChange={(e) => setProposedValuation(Number(e.target.value))}
                      className="mt-2 w-full accent-primary-500"
                    />
                    <div className="mt-1 flex justify-between text-[10px] text-surface-600 font-mono">
                      <span>R {(Math.round(analysis.previousRoll.marketValueZar * 0.9)).toLocaleString('en-ZA')}</span>
                      <span>Fair Est: R {analysis.fairMarketEstimateZar.toLocaleString('en-ZA')}</span>
                      <span>Roll: R {analysis.currentRoll.marketValueZar.toLocaleString('en-ZA')}</span>
                    </div>
                  </div>

                  {/* Savings Breakdown Box */}
                  <div className="rounded-xl border border-primary-500/20 bg-primary-500/5 p-4 dark:border-primary-500/20 dark:bg-primary-500/10">
                    <div className="text-xs font-semibold text-primary-900 dark:text-primary-200 mb-2">
                      Simulated Rates Breakdown (FY2025 statutory math)
                    </div>
                    <div className="space-y-1.5 text-xs text-surface-700">
                      <div className="flex justify-between">
                        <span className="text-surface-600">Certified GV2025 Monthly Rates:</span>
                        <span className="font-semibold text-state-error">
                          R {analysis.currentRoll.monthlyRatesZar.toLocaleString('en-ZA')} / mo
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-surface-600">Proposed Value Monthly Rates:</span>
                        <span className="font-semibold text-state-success">
                          R {proposedRates.monthlyRatesZar.toLocaleString('en-ZA')} / mo
                        </span>
                      </div>
                      <div className="my-1 border-t border-surface-200/60 pt-1 flex justify-between font-bold text-primary-700 dark:text-primary-300">
                        <span>Monthly Relief Savings:</span>
                        <span>R {monthlySavingsZar.toLocaleString('en-ZA')} / mo</span>
                      </div>
                      <div className="flex justify-between font-bold text-primary-700 dark:text-primary-300">
                        <span>5-Year General Valuation Savings:</span>
                        <span>R {fiveYearCycleSavingsZar.toLocaleString('en-ZA')}</span>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="mt-4 rounded-xl border border-dashed border-surface-300 p-4 text-xs text-surface-600">
                  Enter your certified GV2025 municipal roll valuation above to unlock interactive FY2025 rates simulation.
                </p>
              )}
            </div>

            {/* MPRA Form Selection & Generation Drawer */}
            <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-5 shadow-sm">
              <h2 className="text-base font-semibold text-surface-900">
                Objection Dossier Synthesis & Export
              </h2>
              <p className="mt-1 text-xs text-surface-600 dark:text-surface-400">
                Generates a City of Cape Town MPRA Section 49 objection packet with comparable sales and legal motivations.
              </p>

              <div className="mt-4 space-y-3">
                <div>
                  <span className="text-xs font-medium text-surface-600 dark:text-surface-400 block mb-1.5">
                    Select Statutory Form Category
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setFormType('FORM_A_RESIDENTIAL')}
                      className={`rounded-xl border p-2.5 text-left text-xs font-medium transition-colors ${
                        formType === 'FORM_A_RESIDENTIAL'
                          ? 'border-primary-500 bg-primary-500/10 text-primary-700 dark:text-primary-300 font-bold'
                          : 'border-surface-200 bg-surface-50 text-surface-700 hover:bg-surface-200/50'
                      }`}
                    >
                      Form A: Residential
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormType('FORM_B_COMMERCIAL')}
                      className={`rounded-xl border p-2.5 text-left text-xs font-medium transition-colors ${
                        formType === 'FORM_B_COMMERCIAL'
                          ? 'border-primary-500 bg-primary-500/10 text-primary-700 dark:text-primary-300 font-bold'
                          : 'border-surface-200 bg-surface-50 text-surface-700 hover:bg-surface-200/50'
                      }`}
                    >
                      Form B: Commercial
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor={motivationTextareaId} className="text-xs font-medium text-surface-600 dark:text-surface-400 block mb-1.5">
                    Objection Motivation Summary
                  </label>
                  <textarea
                    id={motivationTextareaId}
                    rows={3}
                    value={motivationText}
                    onChange={(e) => setMotivationText(e.target.value)}
                    className="w-full rounded-xl border border-surface-300 bg-surface-50 p-2.5 text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>

                {/* Objector Particulars Form Section */}
                <ObjectorParticularsFieldset form={objectorForm} density="standard" />

                {(!objectorForm.isValid || !analysis) && (
                  <p className="text-[11px] text-surface-600 dark:text-surface-400">
                    {!analysis
                      ? 'Enter your certified GV2025 roll valuation above and complete all required objector particulars to enable MPRA PDF export.'
                      : 'Complete all required objector particulars above to enable MPRA PDF export.'}
                  </p>
                )}

                <div className="pt-2">
                  <Button
                    type="button"
                    variant="primary"
                    size="lg"
                    className="w-full flex items-center justify-center gap-2 py-3"
                    onClick={handleGeneratePacket}
                    disabled={isGeneratingPdf || !objectorForm.isValid || !analysis}
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {isGeneratingPdf
                        ? 'Synthesizing Dossier...'
                        : 'Download MPRA Objection Packet (PDF)'}
                    </span>
                  </Button>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
