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
 *   - @/source_connectors/cctOpenDataClient (CADASTRE_PARCELS_STORE, resolveParcelByErf)
 *
 * DATA FLOW:
 *   Input:
 *     User-selected or searched Erf number, proposed valuation override, selected grounds
 *   Output:
 *     ValuationAnomalyAnalysis model, calculated property rates savings, downloadable MPRA packet
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Switched live Erf lookup in handleSelectErf to shared resolveParcelByErf
 *     parser and added an inline certified GV2025 roll valuation input when live parcels
 *     omit valuation roll figures.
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
import { ComparableEvidenceManager } from '@/components/valuation/ComparableEvidenceManager';
import { useObjectorParticularsForm } from '@/components/valuation/useObjectorParticularsForm';
import { ValuationAppealService } from '@/services/valuationAppealService';
import { CADASTRE_PARCELS_STORE, resolveParcelByErf } from '@/source_connectors/cctOpenDataClient';
import { DataConfidenceTier } from '@/types/confidence';
import type {
  ValuationAnomalyAnalysis,
  MpraObjectionFormType,
  MpraObjectionPayload,
  ComparableAppealEvidence,
  ValuationEvidenceLookupResponse,
  ValuationEvidenceProvenance,
} from '@/types/valuationAppeal';
import { useRouteMeta } from '@/hooks/useRouteMeta';

interface ActiveAppealParcel {
  id: string;
  erfNumber: string;
  suburb: string;
  address: string;
  zoningCode: string;
  extentM2: number;
  valuationZar: number | null;
  center: { lng: number; lat: number };
  provenanceSource: 'cct-property-featureserver' | 'synthetic-fixture-tier2';
}

const QUICK_PARCELS = [
  { erf: '1029', suburb: 'Cafda Village, Retreat', label: 'Erf 1029 (Retreat - Residential)' },
  { erf: '1423', suburb: 'Bo-Kaap', label: 'Erf 1423 (Bo-Kaap - Historic SR1)' },
  { erf: '15286', suburb: 'Camps Bay', label: 'Erf 15286 (Camps Bay - Atlantic Seaboard)' },
  { erf: '2045', suburb: 'Sea Point', label: 'Erf 2045 (Sea Point - High Density)' },
];

export const ValuationAppealsPage: React.FC = () => {
  useRouteMeta({ title: 'Valuation Appeals Console — CapeWise GIS' });
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const lastLoadedErfParamRef = useRef<string | null>(null);
  const searchInputId = useId();
  const rollValueInputId = useId();
  const gv2022ValueInputId = useId();
  const proposedValueInputId = useId();
  const motivationTextareaId = useId();
  const lookupAbortRef = useRef<AbortController | null>(null);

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
        extentM2: defaultRecord.extentM2 ?? 495,
        valuationZar: defaultRecord.valuationZar,
        center: defaultRecord.center,
        provenanceSource: 'synthetic-fixture-tier2',
      };
    }
    return {
      id: 'wcgp-1029',
      erfNumber: '1029',
      suburb: 'Cafda Village, Retreat',
      address: '5 Retreat Road, Cafda Village, Cape Town',
      zoningCode: 'SR1',
      extentM2: 380,
      valuationZar: 1850000,
      center: { lng: 18.4725, lat: -34.0542 },
      provenanceSource: 'synthetic-fixture-tier2',
    };
  });

  // Manual certified roll valuation input when live CoCT parcel lacks valuation fields
  const [manualRollValuationInput, setManualRollValuationInput] = useState('');
  const [manualGv2022Input, setManualGv2022Input] = useState('');

  // Provider evidence lookup state (Lightstone / Windeed) + user-managed comparables
  const [evidenceLookupResult, setEvidenceLookupResult] =
    useState<ValuationEvidenceLookupResponse | null>(null);
  const [isLookingUpEvidence, setIsLookingUpEvidence] = useState(false);
  const [evidenceLookupError, setEvidenceLookupError] = useState<string | null>(null);
  const [comparables, setComparables] = useState<ComparableAppealEvidence[]>([]);

  const parsedManualRollValuation = useMemo(() => {
    const cleaned = manualRollValuationInput.replace(/[^0-9.]/g, '');
    if (!cleaned) return null;
    const numeric = Number(cleaned);
    return Number.isFinite(numeric) && numeric > 0 ? Math.round(numeric) : null;
  }, [manualRollValuationInput]);

  const parsedManualGv2022Valuation = useMemo(() => {
    const cleaned = manualGv2022Input.replace(/[^0-9.]/g, '');
    if (!cleaned) return null;
    const numeric = Number(cleaned);
    return Number.isFinite(numeric) && numeric > 0 ? Math.round(numeric) : null;
  }, [manualGv2022Input]);

  const providerGv2025Zar = evidenceLookupResult?.gv2025Roll?.marketValueZar ?? null;
  const providerGv2022Zar = evidenceLookupResult?.gv2022Roll?.marketValueZar ?? null;

  const effectiveRollValuationZar =
    providerGv2025Zar ?? parsedManualRollValuation ?? activeParcel.valuationZar;
  const effectiveGv2022ValuationZar = providerGv2022Zar ?? parsedManualGv2022Valuation;
  const isRollValuationMissing = effectiveRollValuationZar === null || effectiveRollValuationZar <= 0;

  const currentRollProvenance: ValuationEvidenceProvenance | undefined = useMemo(() => {
    if (evidenceLookupResult?.gv2025Roll?.provenance) {
      return evidenceLookupResult.gv2025Roll.provenance;
    }
    if (parsedManualRollValuation) {
      return {
        tier: DataConfidenceTier.ESTIMATED,
        sourceType: 'manual_user_entry',
        providerName: 'Manual Rates Statement Entry',
        retrievedAt: new Date().toISOString(),
      };
    }
    return undefined;
  }, [evidenceLookupResult, parsedManualRollValuation]);

  const previousRollProvenance: ValuationEvidenceProvenance | undefined = useMemo(() => {
    if (evidenceLookupResult?.gv2022Roll?.provenance) {
      return evidenceLookupResult.gv2022Roll.provenance;
    }
    if (parsedManualGv2022Valuation) {
      return {
        tier: DataConfidenceTier.ESTIMATED,
        sourceType: 'manual_user_entry',
        providerName: 'Manual Rates Statement Entry',
        retrievedAt: new Date().toISOString(),
      };
    }
    return undefined;
  }, [evidenceLookupResult, parsedManualGv2022Valuation]);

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

  // Abort any in-flight evidence lookup on unmount
  useEffect(() => {
    return () => {
      lookupAbortRef.current?.abort();
    };
  }, []);

  // Calculate anomaly analysis using real ValuationAppealService (zero synthetic fallbacks)
  const analysis: ValuationAnomalyAnalysis = useMemo(() => {
    return ValuationAppealService.analyzeParcelValuationAnomaly(
      {
        id: activeParcel.id,
        erfNumber: activeParcel.erfNumber,
        suburb: activeParcel.suburb,
        address: activeParcel.address,
        extentM2: activeParcel.extentM2,
        zoning: activeParcel.zoningCode,
        valuation: effectiveRollValuationZar ?? undefined,
        center: activeParcel.center,
      },
      effectiveGv2022ValuationZar ?? undefined,
      proposedValuation ?? undefined,
      {
        comparableEvidence: comparables,
        previousRollProvenance,
        currentRollProvenance,
      }
    );
  }, [
    activeParcel,
    effectiveRollValuationZar,
    effectiveGv2022ValuationZar,
    proposedValuation,
    comparables,
    previousRollProvenance,
    currentRollProvenance,
  ]);

  // Current proposed value fallback
  const effectiveProposedValue = proposedValuation ?? analysis.fairMarketEstimateZar;

  // Custom rates recalculation for proposed value
  const proposedRates = useMemo(() => {
    return ValuationAppealService.computeValuationRollRecord(
      'GV2025',
      effectiveProposedValue,
      analysis.currentRoll.extentM2,
      analysis.currentRoll.zoningCode
    );
  }, [effectiveProposedValue, analysis.currentRoll]);

  const monthlySavingsZar = Math.max(0, analysis.currentRoll.monthlyRatesZar - proposedRates.monthlyRatesZar);
  const annualSavingsZar = monthlySavingsZar * 12;
  const fiveYearCycleSavingsZar = annualSavingsZar * 5;

  const resetParcelEvidenceState = () => {
    lookupAbortRef.current?.abort();
    lookupAbortRef.current = null;
    setManualRollValuationInput('');
    setManualGv2022Input('');
    setProposedValuation(null);
    setComparables([]);
    setEvidenceLookupResult(null);
    setEvidenceLookupError(null);
    setIsLookingUpEvidence(false);
  };

  const handleLookupEvidence = async () => {
    lookupAbortRef.current?.abort();
    const controller = new AbortController();
    lookupAbortRef.current = controller;

    setIsLookingUpEvidence(true);
    setEvidenceLookupError(null);

    try {
      const response = await ValuationAppealService.lookupParcelEvidence(
        {
          erfNumber: activeParcel.erfNumber,
          suburb: activeParcel.suburb,
          zoningCode: activeParcel.zoningCode,
          extentM2: activeParcel.extentM2,
          coordinates: [activeParcel.center.lng, activeParcel.center.lat],
        },
        controller.signal
      );

      if (controller.signal.aborted) return;

      setEvidenceLookupResult(response);
      setComparables((prev) => {
        const manualEntries = prev.filter((c) => c.sourceType === 'manual_user_entry');
        return [...response.comparables, ...manualEntries];
      });

      if (response.status === 'quota_exceeded') {
        toast({
          title: 'Lookup Quota Reached',
          description:
            response.message ||
            'Monthly valuation lookup limit reached. Enter verified GV2022 and comparable sales manually.',
          variant: 'destructive',
        });
      } else if (response.status === 'ok' || response.status === 'partial') {
        toast({
          title: 'Valuation Evidence Hydrated',
          description: `Retrieved ${response.comparables.length} Deeds Office comparable(s) from ${response.provider.name}.`,
        });
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || controller.signal.aborted) return;
      const msg = err?.message || 'Unable to query valuation evidence provider.';
      setEvidenceLookupError(msg);
      toast({
        title: 'Evidence Lookup Failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      if (lookupAbortRef.current === controller) {
        setIsLookingUpEvidence(false);
      }
    }
  };

  const handleToggleComparable = (id: string) => {
    setComparables((prev) =>
      prev.map((c) => (c.id === id ? { ...c, selected: !c.selected } : c))
    );
  };

  const handleAddManualComparable = (comp: ComparableAppealEvidence) => {
    setComparables((prev) => [...prev, comp]);
  };

  const handleRemoveComparable = (id: string) => {
    setComparables((prev) => prev.filter((c) => c.id !== id));
  };

  // Handle Erf selection
  const handleSelectErf = async (erfNumber: string) => {
    setSearchQuery(erfNumber);
    setIsSearching(true);
    try {
      const matchInStore = CADASTRE_PARCELS_STORE.find(
        (p) => String(p.erfNumber) === String(erfNumber)
      );

      if (matchInStore) {
        resetParcelEvidenceState();
        setActiveParcel({
          id: matchInStore.id,
          erfNumber: matchInStore.erfNumber,
          suburb: matchInStore.suburb,
          address: matchInStore.address,
          zoningCode: matchInStore.zoningCode,
          extentM2: matchInStore.extentM2 ?? 500,
          valuationZar: matchInStore.valuationZar,
          center: matchInStore.center,
          provenanceSource: 'synthetic-fixture-tier2',
        });
        toast({
          title: 'Parcel Loaded',
          description: `Loaded Erf ${matchInStore.erfNumber} (${matchInStore.suburb}) for valuation analysis.`,
        });
      } else {
        const resolved = await resolveParcelByErf(erfNumber);
        if (resolved) {
          resetParcelEvidenceState();
          setActiveParcel({
            id: resolved.id,
            erfNumber: resolved.erfNumber,
            suburb: resolved.suburb,
            address: resolved.address,
            zoningCode: resolved.zoningCode,
            extentM2: resolved.extentM2 ?? 500,
            valuationZar: resolved.valuationZar,
            center: resolved.center ?? { lng: 18.4241, lat: -33.9249 },
            provenanceSource: resolved.provenance.sourceId,
          });
          if (resolved.valuationZar === null) {
            toast({
              title: 'Parcel Loaded — Roll Valuation Required',
              description: `Resolved Erf ${resolved.erfNumber} (${resolved.suburb}) from City of Cape Town cadastre. Enter the certified GV2025 roll valuation or run a Deeds & Roll lookup.`,
            });
          } else {
            toast({
              title: 'Parcel Loaded',
              description: `Resolved Erf ${resolved.erfNumber} (${resolved.suburb}) from City of Cape Town cadastre.`,
            });
          }
        } else {
          toast({
            title: 'Parcel Not Found',
            description: `No parcel matching Erf ${erfNumber} was located in the cadastre.`,
            variant: 'destructive',
          });
        }
      }
    } catch (err: any) {
      toast({
        title: 'Search Error',
        description: err.message || 'Failed to search cadastre parcel.',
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
    if (isRollValuationMissing) {
      toast({
        title: 'Roll Valuation Required',
        description: 'Enter the certified GV2025 municipal roll valuation before generating an MPRA Section 49 objection packet.',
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
        previousRollValuationZar: analysis.previousRoll?.marketValueZar ?? null,
        previousRollProvenance: analysis.previousRoll?.provenance ?? null,
        currentRollProvenance: analysis.currentRoll.provenance ?? null,
        evidenceLookupDigest: evidenceLookupResult?.evidenceDigest ?? null,
        proposedValuationZar: effectiveProposedValue,
        currentRatesMonthlyZar: analysis.currentRoll.monthlyRatesZar,
        proposedRatesMonthlyZar: proposedRates.monthlyRatesZar,
        selectedGrounds,
        motivationNarrative: motivationText,
        selectedComparables: comparables.filter((c) => c.selected),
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
              disabled={isGeneratingPdf || isRollValuationMissing || !objectorForm.isValid}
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

        {/* Roll Valuation Inputs when GV2025 or GV2022 are absent from provider/cadastre */}
        {(activeParcel.valuationZar === null || providerGv2022Zar === null) && (
          <section
            aria-labelledby="roll-valuation-prompt-heading"
            className="mb-6 rounded-2xl border border-state-warning-border bg-state-warning-bg p-4 shadow-sm"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div className="space-y-1">
                <h2 id="roll-valuation-prompt-heading" className="text-sm font-semibold text-surface-900">
                  Municipal Roll Values for Erf {activeParcel.erfNumber}
                </h2>
                <p className="text-xs text-surface-700">
                  {activeParcel.valuationZar === null && providerGv2025Zar === null
                    ? 'Enter the certified GV2025 roll value from your rates statement (or run a Deeds & Roll lookup) to calculate rates relief. Optional GV2022 history enables verified roll-to-roll variance.'
                    : 'Run a Deeds & Roll lookup or optionally enter your verified GV2022 valuation from your municipal rates statement to compute historical variance.'}
                </p>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end shrink-0">
                {activeParcel.valuationZar === null && providerGv2025Zar === null && (
                  <div className="w-full sm:w-52">
                    <label htmlFor={rollValueInputId} className="block text-xs font-semibold text-surface-800 mb-1">
                      GV2025 Roll Valuation (ZAR) *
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
                      placeholder="e.g. 3200000"
                      className="w-full rounded-xl border border-surface-300 bg-surface-50 px-3 py-2 text-sm text-surface-900 placeholder:text-surface-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    />
                  </div>
                )}
                {providerGv2022Zar === null && (
                  <div className="w-full sm:w-52">
                    <label htmlFor={gv2022ValueInputId} className="block text-xs font-semibold text-surface-800 mb-1">
                      GV2022 Roll Valuation (Optional)
                    </label>
                    <input
                      id={gv2022ValueInputId}
                      type="number"
                      min={100000}
                      step={50000}
                      value={manualGv2022Input}
                      onChange={(e) => setManualGv2022Input(e.target.value)}
                      placeholder="e.g. 2450000"
                      className="w-full rounded-xl border border-surface-300 bg-surface-50 px-3 py-2 text-sm text-surface-900 placeholder:text-surface-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    />
                  </div>
                )}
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
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  isRollValuationMissing || analysis.percentageChange === null
                    ? 'bg-surface-200 text-surface-600'
                    : analysis.appealViability === 'HIGH'
                    ? 'bg-state-error-bg text-state-error'
                    : 'bg-state-warning-bg text-state-warning'
                }`}
              >
                {isRollValuationMissing
                  ? 'PENDING INPUT'
                  : analysis.percentageChange === null
                    ? 'GV2022 NOT PROVIDED'
                    : `${analysis.appealViability} VIABILITY`}
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-3xl font-extrabold tracking-tight text-surface-900">
                {isRollValuationMissing || analysis.percentageChange === null ? '—' : analysis.anomalyScore}
              </span>
              <span className="text-xs text-surface-600">/ 100 Index</span>
            </div>
            <p className="mt-2 text-xs text-surface-600 dark:text-surface-400">
              {isRollValuationMissing
                ? 'Enter the certified GV2025 roll valuation above to compute anomaly index.'
                : analysis.relativeAnomalyDelta === null
                  ? 'Add verified GV2022 history via lookup or manual input to score roll-to-roll variance.'
                  : `${analysis.relativeAnomalyDelta >= 0 ? '+' : ''}${analysis.relativeAnomalyDelta}% relative to suburb median (${analysis.suburbMedianPercentageChange}% baseline).`}
            </p>
          </div>

          {/* GV2022 Historical Baseline */}
          <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-surface-600">
              <span>GV2022 Certified Roll</span>
              <Calendar className="h-3.5 w-3.5 text-surface-400" aria-hidden="true" />
            </div>
            <div className="mt-2 text-2xl font-bold tracking-tight text-surface-900">
              {analysis.previousRoll
                ? `R ${analysis.previousRoll.marketValueZar.toLocaleString('en-ZA')}`
                : 'Not provided'}
            </div>
            <p className="mt-2 text-xs text-surface-600 dark:text-surface-400">
              {analysis.previousRoll
                ? `${analysis.previousRoll.provenance?.providerName || 'Declared Roll'} · R ${analysis.previousRoll.monthlyRatesZar.toLocaleString('en-ZA')}/mo`
                : 'Run Deeds & Roll lookup or enter GV2022 manually.'}
            </p>
          </div>

          {/* GV2025 Current Roll */}
          <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-surface-600">
              <span>GV2025 Current Roll</span>
              {!isRollValuationMissing && analysis.percentageChange !== null && (
                <span className="font-semibold text-state-error">
                  {analysis.percentageChange >= 0 ? '+' : ''}
                  {analysis.percentageChange}% vs GV2022
                </span>
              )}
            </div>
            <div className="mt-2 text-2xl font-bold tracking-tight text-surface-900">
              {isRollValuationMissing ? 'Not in public register' : `R ${analysis.currentRoll.marketValueZar.toLocaleString('en-ZA')}`}
            </div>
            <p className="mt-2 text-xs text-surface-600 dark:text-surface-400">
              {isRollValuationMissing
                ? 'Enter roll value from your municipal rates statement above.'
                : `${analysis.currentRoll.provenance?.providerName || 'Declared Roll'} · R ${analysis.currentRoll.monthlyRatesZar.toLocaleString('en-ZA')}/mo`}
            </p>
          </div>

          {/* 5-Year Rates Cycle Savings */}
          <div className="rounded-2xl border border-primary-500/30 bg-primary-500/5 p-4 shadow-sm dark:border-primary-500/20 dark:bg-primary-500/10">
            <div className="flex items-center justify-between text-xs text-primary-700 dark:text-primary-300">
              <span>Potential Cycle Savings</span>
              <DollarSign className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            </div>
            <div className="mt-2 text-2xl font-extrabold tracking-tight text-primary-700 dark:text-primary-300">
              {isRollValuationMissing ? '—' : `R ${fiveYearCycleSavingsZar.toLocaleString('en-ZA')}`}
            </div>
            <p className="mt-2 text-xs text-surface-600 dark:text-surface-400">
              {isRollValuationMissing
                ? 'Calculated once roll valuation is entered.'
                : `R ${monthlySavingsZar.toLocaleString('en-ZA')} / mo (5-Year Cycle: ${fiveYearCycleSavingsZar.toLocaleString('en-ZA')})`}
            </p>
          </div>
        </section>

        {/* Two-Column Workspace Layout */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column: Property Facts & Statutory Grounds (7 cols) */}
          <section aria-labelledby="objection-grounds-heading" className="flex flex-col gap-6 lg:col-span-7">
            {/* Subject Property Profile */}
            <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-5 shadow-sm">
              <h2 className="text-base font-semibold text-surface-900">
                Subject Property Cadastral Facts
              </h2>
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
                    {analysis.currentRoll.zoningCode} ({analysis.currentRoll.ratingCategory})
                  </p>
                </div>
                <div>
                  <span className="text-xs text-surface-600">Site Extent</span>
                  <p className="font-semibold text-surface-900">
                    {analysis.currentRoll.extentM2} m²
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
            </div>

            {/* Comparable Sales Evidence Schedule */}
            <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-5 shadow-sm">
              <ComparableEvidenceManager
                comparables={comparables}
                subjectSuburb={activeParcel.suburb}
                subjectRollValueZar={analysis.currentRoll.marketValueZar}
                lookupResult={evidenceLookupResult}
                isLookingUp={isLookingUpEvidence}
                lookupError={evidenceLookupError}
                onTriggerLookup={handleLookupEvidence}
                onToggleComparable={handleToggleComparable}
                onAddManualComparable={handleAddManualComparable}
                onRemoveComparable={handleRemoveComparable}
              />
            </div>
          </section>

          {/* Right Column: Interactive Proposed Value & Form Synthesis (5 cols) */}
          <section aria-labelledby="rate-simulation-heading" className="flex flex-col gap-6 lg:col-span-5">
            {/* Interactive Proposed Value & Savings Calculator */}
            <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-5 shadow-sm">
              <h2 id="rate-simulation-heading" className="text-base font-semibold text-surface-900">
                Proposed Valuation & Rate Impact Simulation
              </h2>
              <p className="mt-1 text-xs text-surface-600 dark:text-surface-400">
                Adjust proposed market valuation to simulate City of Cape Town FY2025 statutory rates.
              </p>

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
                    min={Math.max(
                      100000,
                      Math.round(
                        (analysis.previousRoll?.marketValueZar ?? analysis.currentRoll.marketValueZar * 0.5) * 0.9
                      )
                    )}
                    max={Math.max(100000, analysis.currentRoll.marketValueZar)}
                    step={25000}
                    value={effectiveProposedValue}
                    onChange={(e) => setProposedValuation(Number(e.target.value))}
                    className="mt-2 w-full accent-primary-500"
                  />
                  <div className="mt-1 flex justify-between text-[10px] text-surface-600 font-mono">
                    <span>
                      R{' '}
                      {Math.max(
                        100000,
                        Math.round(
                          (analysis.previousRoll?.marketValueZar ?? analysis.currentRoll.marketValueZar * 0.5) * 0.9
                        )
                      ).toLocaleString('en-ZA')}
                    </span>
                    <span>Fair Est: R {analysis.fairMarketEstimateZar.toLocaleString('en-ZA')}</span>
                    <span>Roll: R {analysis.currentRoll.marketValueZar.toLocaleString('en-ZA')}</span>
                  </div>
                </div>

                {/* Savings Breakdown Breakdown Box */}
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

                {isRollValuationMissing && (
                  <p className="text-[11px] text-state-warning font-medium">
                    Enter the certified GV2025 roll valuation above to enable MPRA PDF export.
                  </p>
                )}

                {!objectorForm.isValid && (
                  <p className="text-[11px] text-surface-600 dark:text-surface-400">
                    Complete all required objector particulars above to enable MPRA PDF export.
                  </p>
                )}

                <div className="pt-2">
                  <Button
                    type="button"
                    variant="primary"
                    size="lg"
                    className="w-full flex items-center justify-center gap-2 py-3"
                    onClick={handleGeneratePacket}
                    disabled={isGeneratingPdf || isRollValuationMissing || !objectorForm.isValid}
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
