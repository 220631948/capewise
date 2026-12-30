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
 *   - @/source_connectors/cctOpenDataClient (CADASTRE_PARCELS_STORE, searchCCTParcels)
 *
 * DATA FLOW:
 *   Input:
 *     User-selected or searched Erf number, proposed valuation override, selected grounds
 *   Output:
 *     ValuationAnomalyAnalysis model, calculated property rates savings, downloadable MPRA packet
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Added "Draft with AI" MPRA Section 49 motivation button backed
 *     by ValuationAppealService.draftMpraObjectionMotivation with deterministic
 *     fallback and toast feedback.
 *   - 2026-12-29: Added explicit historical-schedule notice explaining that appeal
 *     simulations still use FY2025 band math (R 300,000 exemption) for GV2025 objection
 *     packet compatibility while /rates models FY2026/27 post-SAPOA uniform factors.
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

import React, { useState, useId, useMemo, useEffect, useContext, useCallback } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import {
  Scale,
  Download,
  Search,
  Calendar,
  MapPin,
  DollarSign,
  Info,
  Save,
  FolderOpen,
  AlertTriangle,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import { ObjectorParticularsFieldset } from '@/components/valuation/ObjectorParticularsFieldset';
import { useObjectorParticularsForm } from '@/components/valuation/useObjectorParticularsForm';
import { VerifiedComparablesEditor } from '@/components/valuation/VerifiedComparablesEditor';
import { validateSection49EvidenceGate } from '@/lib/comparableEvidenceValidation';
import { ValuationAppealService } from '@/services/valuationAppealService';
import {
  CADASTRE_PARCELS_STORE,
  CADASTRE_PARCELS_STORE_PROVENANCE,
  type ResolvedStatutoryParcel,
} from '@/source_connectors/cctOpenDataClient';
import type {
  ValuationAnomalyAnalysis,
  MpraObjectionFormType,
  MpraObjectionPayload,
  ComparableAppealEvidence,
  SuburbRollBenchmark,
} from '@/types/valuationAppeal';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useResolvedStatutoryParcel } from '@/hooks/useResolvedStatutoryParcel';
import { useProjects } from '@/hooks/useProjects';
import { WorkspaceContext } from '@/contexts/WorkspaceContext';
import {
  getStatutoryDossier,
  saveStatutoryDossier,
} from '@/services/statutoryDossierClient';

const QUICK_PARCELS = [
  { erf: '1029', suburb: 'Cafda Village, Retreat', label: 'Erf 1029 (Retreat - Residential)' },
  { erf: '1423', suburb: 'Bo-Kaap', label: 'Erf 1423 (Bo-Kaap - Historic SR1)' },
  { erf: '15286', suburb: 'Camps Bay', label: 'Erf 15286 (Camps Bay - Atlantic Seaboard)' },
  { erf: '2045', suburb: 'Sea Point', label: 'Erf 2045 (Sea Point - High Density)' },
];

interface ValuationAppealDossierPayload {
  parcel: ResolvedStatutoryParcel;
  rollValuationZar: number | null;
  gv2022BaselineZar?: number | null;
  proposedValuationZar: number | null;
  formType: MpraObjectionFormType;
  selectedGrounds: string[];
  motivationText: string;
  comparableEvidence?: ComparableAppealEvidence[];
}

function buildDefaultFixtureParcel(): ResolvedStatutoryParcel {
  const defaultRecord = CADASTRE_PARCELS_STORE[0] || {
    id: 'wcgp-1029',
    erfNumber: '1029',
    suburb: 'Cafda Village, Retreat',
    municipality: 'City of Cape Town',
    address: '5 Retreat Road, Cafda Village, Cape Town',
    zoningCode: 'SR1',
    zoningDescription: 'Single Residential 1 (SR1)',
    extentM2: 495,
    valuationZar: 1450000,
    center: { lng: 18.4720, lat: -34.0580 },
  };
  return {
    parcelId: defaultRecord.id,
    erfNumber: defaultRecord.erfNumber,
    sg26Code: null,
    suburb: defaultRecord.suburb,
    municipality: defaultRecord.municipality || 'City of Cape Town',
    address: defaultRecord.address,
    zoningCode: defaultRecord.zoningCode || 'SR1',
    zoningDescription: defaultRecord.zoningDescription || null,
    extentM2: defaultRecord.extentM2 ?? 495,
    municipalValuationZar: defaultRecord.valuationZar ?? 1450000,
    coordinates: [defaultRecord.center.lng, defaultRecord.center.lat],
    center: defaultRecord.center,
    provenance: CADASTRE_PARCELS_STORE_PROVENANCE,
    isDemoFixture: true,
    sourceLabel: 'CapeWise Demo Fixture Cadastre (Non-Authoritative)',
  };
}

export const ValuationAppealsPage: React.FC = () => {
  useRouteMeta({ title: 'Valuation Appeals Console — CapeWise GIS' });
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const workspace = useContext(WorkspaceContext);
  const { projects } = useProjects();

  const searchInputId = useId();
  const proposedValueInputId = useId();
  const motivationTextareaId = useId();
  const manualRollValuationInputId = useId();
  const manualGv2022BaselineInputId = useId();
  const projectSelectId = useId();

  const urlProjectId = searchParams.get('projectId')?.trim() || '';
  const urlDossierId = searchParams.get('dossierId')?.trim() || '';

  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    urlProjectId || workspace?.activeProject?.id || 'proj-default-workspace'
  );
  const [savedDossierId, setSavedDossierId] = useState<string | null>(urlDossierId || null);
  const [savedVersion, setSavedVersion] = useState<number>(1);
  const [isPersisting, setIsPersisting] = useState<boolean>(false);
  const [persistenceError, setPersistenceError] = useState<string | null>(null);

  // Selected parcel, roll valuations, and user-entered verified comparables
  const [activeParcel, setActiveParcel] = useState<ResolvedStatutoryParcel>(() => buildDefaultFixtureParcel());
  const [manualRollValuationZar, setManualRollValuationZar] = useState<number | null>(null);
  const [manualGv2022BaselineZar, setManualGv2022BaselineZar] = useState<number | null>(null);
  const [verifiedComparables, setVerifiedComparables] = useState<ComparableAppealEvidence[]>([]);

  // Live suburb benchmark state from GET /api/suburbs (suburbRegistryService.ts)
  const [suburbBenchmark, setSuburbBenchmark] = useState<SuburbRollBenchmark | null>(null);
  const [suburbBenchmarkStatus, setSuburbBenchmarkStatus] = useState<'loading' | 'ready' | 'unavailable' | 'error'>('loading');
  const [suburbBenchmarkNotice, setSuburbBenchmarkNotice] = useState<string | null>(null);
  const [suburbLookupNonce, setSuburbLookupNonce] = useState<number>(0);

  // User input overrides
  const [proposedValuation, setProposedValuation] = useState<number | null>(null);
  const [selectedGrounds, setSelectedGrounds] = useState<string[]>([
    'OVERSTATED_MARKET_VALUE',
  ]);
  const [motivationText, setMotivationText] = useState(
    'Subject property valuation on GV2025 roll substantially exceeds verifiable market indicators and user-supplied comparable sales in the immediate precinct.'
  );
  const [formType, setFormType] = useState<MpraObjectionFormType>('FORM_A_RESIDENTIAL');
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [isDraftingMotivation, setIsDraftingMotivation] = useState(false);

  const loadSuburbBenchmark = useCallback(async (suburbName: string, signal: AbortSignal) => {
    setSuburbBenchmarkStatus('loading');
    setSuburbBenchmarkNotice(null);
    try {
      const result = await ValuationAppealService.fetchSuburbBenchmark(suburbName, { signal });
      if (signal.aborted) return;
      setSuburbBenchmark(result.matched);
      if (result.matched && result.matched.valueChangePct !== null) {
        setSuburbBenchmarkStatus('ready');
        setSuburbBenchmarkNotice(null);
      } else {
        setSuburbBenchmarkStatus('unavailable');
        setSuburbBenchmarkNotice(
          result.unavailableReason ||
            `Live City of Cape Town suburb benchmark is unavailable for ${suburbName}.`
        );
      }
    } catch (err: unknown) {
      if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) return;
      setSuburbBenchmark(null);
      setSuburbBenchmarkStatus('error');
      setSuburbBenchmarkNotice(
        err instanceof Error
          ? err.message
          : 'Unable to load live City of Cape Town suburb roll benchmarks.'
      );
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadSuburbBenchmark(activeParcel.suburb, controller.signal);
    return () => controller.abort();
  }, [activeParcel.suburb, suburbLookupNonce, loadSuburbBenchmark]);

  useEffect(() => {
    if (!urlProjectId && workspace?.activeProject?.id) {
      setSelectedProjectId(workspace.activeProject.id);
    }
  }, [urlProjectId, workspace?.activeProject?.id]);

  const {
    erfInput: searchQuery,
    setErfInput: setSearchQuery,
    isLoading: isSearching,
    error: parcelError,
    resolveErf,
  } = useResolvedStatutoryParcel({
    defaultErf: '1029',
    autoResolveDefault: false,
    onResolved: (resolved) => {
      setActiveParcel(resolved);
      setManualRollValuationZar(null);
      setManualGv2022BaselineZar(null);
      setProposedValuation(null);
      setVerifiedComparables([]);
      setPersistenceError(null);
    },
    toasts: {
      success: (resolved) => ({
        title: 'Parcel Loaded',
        description: `Resolved Erf ${resolved.erfNumber} (${resolved.suburb}) from ${resolved.provenance}.`,
      }),
      notFound: (erfNumber) => ({
        title: 'Parcel Not Found',
        description: `No parcel matching Erf ${erfNumber} with valid EPSG:4326 geometry was located.`,
      }),
      error: (msg) => ({
        title: 'Parcel Lookup Failed',
        description: msg,
      }),
    },
  });

  // Hydrate saved valuation appeal dossier when navigated with ?projectId=...&dossierId=...
  useEffect(() => {
    if (!urlProjectId || !urlDossierId) return;
    let cancelled = false;
    (async () => {
      try {
        const record = await getStatutoryDossier<ValuationAppealDossierPayload>(urlProjectId, urlDossierId);
        if (cancelled) return;
        setSelectedProjectId(record.projectId);
        setSavedDossierId(record.id);
        setSavedVersion(record.version);
        if (record.payload) {
          if (record.payload.parcel) {
            setActiveParcel(record.payload.parcel);
            setSearchQuery(record.payload.parcel.erfNumber);
          }
          if (typeof record.payload.rollValuationZar === 'number' && record.payload.rollValuationZar > 0) {
            setManualRollValuationZar(record.payload.rollValuationZar);
          }
          if (typeof record.payload.gv2022BaselineZar === 'number' && record.payload.gv2022BaselineZar > 0) {
            setManualGv2022BaselineZar(record.payload.gv2022BaselineZar);
          }
          if (typeof record.payload.proposedValuationZar === 'number') {
            setProposedValuation(record.payload.proposedValuationZar);
          }
          if (record.payload.formType) setFormType(record.payload.formType);
          if (Array.isArray(record.payload.selectedGrounds)) setSelectedGrounds(record.payload.selectedGrounds);
          if (typeof record.payload.motivationText === 'string') setMotivationText(record.payload.motivationText);
          if (Array.isArray(record.payload.comparableEvidence)) {
            setVerifiedComparables(record.payload.comparableEvidence);
          }
        }
      } catch (err: unknown) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Unable to load saved valuation appeal.';
        setPersistenceError(msg);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [urlProjectId, urlDossierId, setSearchQuery]);

  const objectorForm = useObjectorParticularsForm({
    parcelAddress: activeParcel.address,
  });

  const effectiveRollValuationZar =
    activeParcel.municipalValuationZar !== null
      ? activeParcel.municipalValuationZar
      : manualRollValuationZar !== null && manualRollValuationZar > 0
        ? manualRollValuationZar
        : null;

  const hasVerifiedRollValuation = effectiveRollValuationZar !== null && effectiveRollValuationZar > 0;
  const hasVerifiedGv2022Baseline =
    manualGv2022BaselineZar !== null && Number.isFinite(manualGv2022BaselineZar) && manualGv2022BaselineZar > 0;

  // Always compute current GV2025 roll record when GV2025 roll value is present
  const currentRollRecord = useMemo(() => {
    if (!hasVerifiedRollValuation || effectiveRollValuationZar === null) return null;
    return ValuationAppealService.computeValuationRollRecord(
      'GV2025',
      effectiveRollValuationZar,
      activeParcel.extentM2 ?? 500,
      activeParcel.zoningCode
    );
  }, [activeParcel.extentM2, activeParcel.zoningCode, effectiveRollValuationZar, hasVerifiedRollValuation]);

  // Calculate anomaly analysis only when both GV2025 roll valuation and verified GV2022 baseline are supplied
  const analysis: ValuationAnomalyAnalysis | null = useMemo(() => {
    if (
      !hasVerifiedRollValuation ||
      effectiveRollValuationZar === null ||
      !hasVerifiedGv2022Baseline ||
      manualGv2022BaselineZar === null
    ) {
      return null;
    }
    return ValuationAppealService.analyzeParcelValuationAnomaly(
      {
        id: activeParcel.parcelId,
        erfNumber: activeParcel.erfNumber,
        suburb: activeParcel.suburb,
        address: activeParcel.address,
        extentM2: activeParcel.extentM2 ?? 500,
        zoning: activeParcel.zoningCode,
        valuation: effectiveRollValuationZar,
        center: activeParcel.center,
      },
      manualGv2022BaselineZar,
      proposedValuation ?? undefined,
      {
        suburbMedianPercentageChange: suburbBenchmark?.valueChangePct ?? null,
        suburbBenchmarkSource: suburbBenchmark?.provenanceBadge ?? null,
        verifiedComparables,
      }
    );
  }, [
    activeParcel,
    effectiveRollValuationZar,
    hasVerifiedRollValuation,
    hasVerifiedGv2022Baseline,
    manualGv2022BaselineZar,
    proposedValuation,
    suburbBenchmark,
    verifiedComparables,
  ]);

  const evidenceGate = useMemo(
    () =>
      validateSection49EvidenceGate({
        selectedGrounds,
        comparables: verifiedComparables,
        gv2022BaselineZar: manualGv2022BaselineZar,
      }),
    [selectedGrounds, verifiedComparables, manualGv2022BaselineZar]
  );

  // Current proposed value
  const effectiveProposedValue = currentRollRecord
    ? (proposedValuation ?? analysis?.fairMarketEstimateZar ?? currentRollRecord.marketValueZar)
    : 0;

  // Custom rates recalculation for proposed value
  const proposedRates = useMemo(() => {
    if (!currentRollRecord) return null;
    return ValuationAppealService.computeValuationRollRecord(
      'GV2025',
      effectiveProposedValue,
      currentRollRecord.extentM2,
      currentRollRecord.zoningCode
    );
  }, [effectiveProposedValue, currentRollRecord]);

  const monthlySavingsZar =
    currentRollRecord && proposedRates
      ? Math.max(0, currentRollRecord.monthlyRatesZar - proposedRates.monthlyRatesZar)
      : 0;
  const annualSavingsZar = monthlySavingsZar * 12;
  const fiveYearCycleSavingsZar = annualSavingsZar * 5;

  const canExportPacket =
    Boolean(currentRollRecord && proposedRates) &&
    objectorForm.isValid &&
    evidenceGate.isComplete &&
    !isGeneratingPdf;

  const handleSelectErf = async (erfNumber: string) => {
    await resolveErf(erfNumber);
  };

  const handleSearchSubmit = (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      void handleSelectErf(searchQuery.trim());
    }
  };

  const persistAppealDossier = async () => {
    const saved = await saveStatutoryDossier<ValuationAppealDossierPayload>(selectedProjectId, {
      dossierId: savedDossierId,
      dossierType: 'valuation_appeal',
      erfNumber: activeParcel.erfNumber,
      parcelId: activeParcel.parcelId,
      suburb: activeParcel.suburb,
      title: `MPRA Valuation Appeal — Erf ${activeParcel.erfNumber} (${activeParcel.suburb})`,
      provenance: {
        parcelSource: activeParcel.provenance,
        heritageSource: null,
        datasetId: activeParcel.isDemoFixture ? 'capewise-demo-cadastre' : 'cct-property-featureserver',
        retrievedAt: new Date().toISOString(),
      },
      payload: {
        parcel: activeParcel,
        rollValuationZar: effectiveRollValuationZar,
        gv2022BaselineZar: manualGv2022BaselineZar,
        proposedValuationZar: proposedValuation ?? (analysis?.fairMarketEstimateZar ?? null),
        formType,
        selectedGrounds,
        motivationText,
        comparableEvidence: verifiedComparables,
      },
    });
    setSavedDossierId(saved.id);
    setSavedVersion(saved.version);
    return saved;
  };

  const handleSaveAppeal = async () => {
    setIsPersisting(true);
    setPersistenceError(null);
    try {
      const saved = await persistAppealDossier();
      toast({
        title: 'Valuation Appeal Saved',
        description: `Saved v${saved.version} for Erf ${saved.erfNumber} to project.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save valuation appeal to project.';
      setPersistenceError(msg);
      toast({
        title: 'Save Failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsPersisting(false);
    }
  };

  const handleToggleGround = (code: string) => {
    setSelectedGrounds((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const handleDraftMotivation = async () => {
    if (!hasVerifiedRollValuation || !analysis || isDraftingMotivation) return;
    setIsDraftingMotivation(true);
    try {
      const result = await ValuationAppealService.draftMpraObjectionMotivation(analysis, {
        formType,
        proposedValuationOverrideZar: effectiveProposedValue,
        selectedGroundCodes: selectedGrounds,
        selectedComparables: verifiedComparables.filter((c) => c.selected),
      });
      setMotivationText(result.text);
      if (result.source === 'gemini') {
        toast({
          title: 'Objection Motivation Drafted (Gemini AI)',
          description: 'Server-mediated MPRA Section 49 draft generated from verified anomaly evidence.',
        });
      } else if (result.source === 'fallback') {
        toast({
          title: 'Objection Motivation Drafted (Deterministic Fallback)',
          description: 'Generated using rule-based MPRA Section 49 template (AI unavailable or unauthenticated).',
        });
      } else {
        toast({
          title: 'Objection Motivation Drafted (Fallback)',
          description: 'Generated using rule-based MPRA Section 49 template.',
        });
      }
    } finally {
      setIsDraftingMotivation(false);
    }
  };

  const handleGeneratePacket = async () => {
    if (!currentRollRecord || !proposedRates) {
      toast({
        title: 'Certified Roll Valuation Required',
        description: 'Enter the certified GV2025 roll valuation for this parcel before exporting an MPRA objection packet.',
        variant: 'destructive',
      });
      return;
    }

    if (!evidenceGate.isComplete) {
      toast({
        title: 'Supporting Evidence Incomplete',
        description: evidenceGate.missingReasons[0],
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
    setPersistenceError(null);
    try {
      const payload: MpraObjectionPayload = {
        formType,
        erfNumber: activeParcel.erfNumber,
        suburb: activeParcel.suburb,
        streetAddress: activeParcel.address,
        objector: objectorForm.sanitized,
        previousValuationZar: manualGv2022BaselineZar,
        rollValuationZar: currentRollRecord.marketValueZar,
        proposedValuationZar: effectiveProposedValue,
        currentRatesMonthlyZar: currentRollRecord.monthlyRatesZar,
        proposedRatesMonthlyZar: proposedRates.monthlyRatesZar,
        suburbMedianPercentageChange: suburbBenchmark?.valueChangePct ?? null,
        suburbBenchmarkSource: suburbBenchmark?.provenanceBadge ?? null,
        selectedGrounds,
        motivationNarrative: motivationText,
        selectedComparables: evidenceGate.validSelectedComparables,
        coordinates: activeParcel.coordinates,
      };

      // Persist objection metadata to the linked project before downloading
      try {
        await persistAppealDossier();
      } catch (persistErr: unknown) {
        const msg =
          persistErr instanceof Error
            ? persistErr.message
            : 'Unable to persist appeal metadata to project.';
        setPersistenceError(msg);
        toast({
          title: 'Project Persistence Failed',
          description: msg,
          variant: 'destructive',
        });
        return;
      }

      const result = await ValuationAppealService.generateMpraObjectionPacket(payload);
      ValuationAppealService.downloadObjectionPdf(
        result.pdfBase64,
        `MPRA-Section49-Objection-Erf${activeParcel.erfNumber}.pdf`
      );

      toast({
        title: 'Objection Dossier Saved & Ready',
        description: `Persisted appeal metadata and synthesized MPRA Section 49 packet for Erf ${activeParcel.erfNumber}.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to synthesize objection dossier.';
      toast({
        title: 'Dossier Generation Error',
        description: msg,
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

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5">
              <FolderOpen className="h-4 w-4 text-surface-500" aria-hidden="true" />
              <label htmlFor={projectSelectId} className="sr-only">
                Target Project
              </label>
              <select
                id={projectSelectId}
                value={selectedProjectId}
                onChange={(e) => {
                  setSelectedProjectId(e.target.value);
                  setSavedDossierId(null);
                }}
                className="rounded-lg border border-border-control bg-surface-50 px-2.5 py-1.5 text-xs text-surface-800 min-h-[36px]"
              >
                {projects.length === 0 && (
                  <option value={selectedProjectId}>Default Workspace</option>
                )}
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={handleSaveAppeal}
              disabled={isPersisting}
              className="flex items-center gap-1.5"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              <span>{isPersisting ? 'Saving...' : savedDossierId ? `Save v${savedVersion + 1}` : 'Save Appeal'}</span>
            </Button>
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
              disabled={!canExportPacket}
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

        {/* Historical Tariff Schedule Disclosure */}
        <div
          role="note"
          aria-label="Historical FY2025 Rate Schedule Notice"
          data-testid="appeals-fy2025-schedule-notice"
          className="mb-6 flex items-start gap-3 rounded-xl border border-state-warning/40 bg-state-warning/10 p-4 text-sm text-surface-800"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-state-warning" aria-hidden="true" />
          <div>
            <p className="font-semibold text-surface-900">
              Historical FY2025 Band Math Active for GV2025 Objection Packets
            </p>
            <p className="mt-1 text-xs leading-relaxed text-surface-700">
              Rate impact simulations on this page intentionally use historical City of Cape Town
              FY2025 band math (including the R 300,000 residential exemption) to preserve
              compatibility with existing GV2025 MPRA Section 49 objection packets. To model current
              FY2026/27 post-SAPOA uniform rating factors (with the R 620,000 residential exemption
              threshold), use the{' '}
              <Link
                to="/rates"
                className="font-semibold text-primary-700 underline underline-offset-2 hover:text-primary-600 dark:text-primary-300 dark:hover:text-primary-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                FY2026/27 Rates Calculator (/rates)
              </Link>
              .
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
                  className="w-full rounded-xl border border-border-control bg-surface-50 py-2 pl-9 pr-3 text-sm text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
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
                      ? 'bg-primary-600 text-surface-50'
                      : 'bg-surface-200 text-surface-700 hover:bg-surface-300'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Parcel Provenance & Persistence Status */}
        <div className="mb-4 flex flex-wrap items-center gap-2 text-xs">
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-1 font-semibold ${
              activeParcel.isDemoFixture
                ? 'bg-state-warning/15 text-state-warning'
                : 'bg-primary-500/15 text-primary-700 dark:text-primary-300'
            }`}
          >
            Parcel Source: {activeParcel.provenance}
          </span>
          <span className="inline-flex items-center rounded-full bg-surface-200/70 px-2.5 py-1 font-mono text-surface-700">
            EPSG:4326 [{activeParcel.coordinates[0].toFixed(5)}, {activeParcel.coordinates[1].toFixed(5)}]
          </span>
          {savedDossierId && (
            <span className="inline-flex items-center rounded-full bg-state-success/15 px-2.5 py-1 font-semibold text-state-success">
              Saved Appeal v{savedVersion}
            </span>
          )}
        </div>

        {(parcelError || persistenceError) && (
          <div
            role="alert"
            className="mb-6 rounded-xl border border-state-error/30 bg-state-error/10 p-4 text-xs text-state-error space-y-1"
          >
            <span className="font-bold block">Error</span>
            {parcelError && <p>{parcelError}</p>}
            {persistenceError && <p>{persistenceError}</p>}
          </div>
        )}

        {/* Live Parcel Roll Valuation Input Gate (never fabricate R2,500,000) */}
        {activeParcel.municipalValuationZar === null && (
          <section
            aria-label="Certified GV2025 Roll Valuation Entry"
            className="mb-6 rounded-2xl border border-state-warning/40 bg-state-warning/10 p-5 space-y-3"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-state-warning" aria-hidden="true" />
              <div className="space-y-1">
                <h2 className="text-sm font-bold text-surface-900">
                  Certified GV2025 Roll Valuation Not Included in Public Cadastre Feed
                </h2>
                <p className="text-xs text-surface-700">
                  Erf {activeParcel.erfNumber} ({activeParcel.suburb}) was resolved from the live City of Cape Town Property FeatureServer, which omits municipal valuation roll figures. CapeWise does not fabricate default valuations — enter your certified GV2025 roll value from your City of Cape Town valuation notice to run anomaly scoring and rates savings calculations.
                </p>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-end gap-3 max-w-md">
              <div className="flex-1 space-y-1">
                <label htmlFor={manualRollValuationInputId} className="text-xs font-semibold text-surface-800">
                  Certified GV2025 Roll Valuation (ZAR)
                </label>
                <input
                  id={manualRollValuationInputId}
                  type="number"
                  min={100000}
                  step={50000}
                  value={manualRollValuationZar ?? ''}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setManualRollValuationZar(Number.isFinite(val) && val > 0 ? val : null);
                    setProposedValuation(null);
                  }}
                  placeholder="e.g. 3200000"
                  className="w-full rounded-xl border border-border-control bg-surface-50 px-3 py-2 text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>
            </div>
          </section>
        )}

        {/* Live Suburb Roll Benchmark (GV2022 -> GV2025) & Manual GV2022 Baseline Entry */}
        <section
          aria-label="Live Suburb Roll Benchmark and GV2022 Baseline"
          className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-12"
        >
          {/* Live CoCT Suburb Benchmark */}
          <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-4 shadow-sm lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-surface-900">
                Live City of Cape Town Suburb Roll Benchmark ({activeParcel.suburb})
              </h2>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setSuburbLookupNonce((n) => n + 1)}
                disabled={suburbBenchmarkStatus === 'loading'}
                className="flex items-center gap-1 text-xs"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${suburbBenchmarkStatus === 'loading' ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>Refresh</span>
              </Button>
            </div>

            {suburbBenchmarkStatus === 'loading' && (
              <p className="mt-2 text-xs text-surface-600">
                Querying live City of Cape Town GV2022/GV2025 suburb valuation roll...
              </p>
            )}

            {suburbBenchmarkStatus === 'ready' && suburbBenchmark && (
              <div className="mt-3 space-y-2">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
                  <div>
                    <span className="text-surface-600 block">Matched Suburb</span>
                    <span className="font-semibold text-surface-900">{suburbBenchmark.suburb}</span>
                  </div>
                  <div>
                    <span className="text-surface-600 block">GV2022 → GV2025 Growth</span>
                    <span className="font-bold text-primary-700 dark:text-primary-300">
                      {suburbBenchmark.valueChangePct !== null
                        ? `${suburbBenchmark.valueChangePct >= 0 ? '+' : ''}${suburbBenchmark.valueChangePct}%`
                        : 'Unavailable'}
                    </span>
                  </div>
                  <div>
                    <span className="text-surface-600 block">GV2025 Median Value</span>
                    <span className="font-semibold text-surface-900">
                      {suburbBenchmark.medianValueZar !== null
                        ? `R ${suburbBenchmark.medianValueZar.toLocaleString('en-ZA')}`
                        : 'Unavailable'}
                    </span>
                  </div>
                  <div>
                    <span className="text-surface-600 block">Residential Properties</span>
                    <span className="font-semibold text-surface-900">
                      {suburbBenchmark.propertyCount.toLocaleString('en-ZA')}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-surface-600">
                  Source: {suburbBenchmark.provenanceBadge}
                </p>
              </div>
            )}

            {(suburbBenchmarkStatus === 'unavailable' || suburbBenchmarkStatus === 'error') && (
              <div
                role="status"
                className="mt-2 flex items-start gap-2 rounded-xl border border-state-warning/40 bg-state-warning/10 p-3 text-xs text-surface-800"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-state-warning" aria-hidden="true" />
                <div>
                  <p className="font-semibold text-surface-900">
                    Suburb Roll Benchmark Unavailable
                  </p>
                  <p className="mt-0.5 text-surface-700">
                    {suburbBenchmarkNotice || `No live City of Cape Town suburb roll record matched "${activeParcel.suburb}". CapeWise does not substitute estimated suburb medians.`}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Manual GV2022 Baseline Valuation Input */}
          <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-4 shadow-sm lg:col-span-5">
            <label
              htmlFor={manualGv2022BaselineInputId}
              className="text-sm font-semibold text-surface-900 block"
            >
              Certified GV2022 Baseline Valuation (ZAR)
            </label>
            <p className="mt-1 text-xs text-surface-600">
              Enter your parcel&apos;s prior GV2022 roll value from your municipal notice to compute exact GV2022 → GV2025 variance.
            </p>
            <div className="mt-3">
              <input
                id={manualGv2022BaselineInputId}
                type="number"
                min={50000}
                step={25000}
                value={manualGv2022BaselineZar ?? ''}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setManualGv2022BaselineZar(Number.isFinite(val) && val > 0 ? val : null);
                }}
                placeholder="e.g. 2400000"
                className="w-full rounded-xl border border-border-control bg-surface-50 px-3 py-2 text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            {!hasVerifiedGv2022Baseline && selectedGrounds.includes('OVERSTATED_MARKET_VALUE') && (
              <p className="mt-2 text-[11px] text-state-warning font-medium">
                Required before exporting an Overstated Market Value (Section 49(1)(a)) objection.
              </p>
            )}
          </div>
        </section>

        {currentRollRecord && proposedRates && (
        <>
        {/* Top Metric Cards: Anomaly Score, GV2022 vs GV2025, Savings */}
        <section aria-label="Key Valuation Metrics" className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {/* Anomaly Severity Gauge */}
          <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-surface-600">
              <span>Anomaly Severity</span>
              {analysis && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    analysis.appealViability === 'HIGH'
                      ? 'bg-state-error/15 text-state-error'
                      : 'bg-state-warning/15 text-state-warning'
                  }`}
                >
                  {analysis.appealViability} VIABILITY
                </span>
              )}
            </div>
            {analysis ? (
              <>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-3xl font-extrabold tracking-tight text-surface-900">
                    {analysis.anomalyScore}
                  </span>
                  <span className="text-xs text-surface-600">/ 100 Index</span>
                </div>
                <p className="mt-2 text-xs text-surface-600 dark:text-surface-400">
                  {analysis.relativeAnomalyDelta !== null && analysis.suburbMedianPercentageChange !== null
                    ? `${analysis.relativeAnomalyDelta >= 0 ? '+' : ''}${analysis.relativeAnomalyDelta}% vs live suburb median (${analysis.suburbMedianPercentageChange >= 0 ? '+' : ''}${analysis.suburbMedianPercentageChange}%).`
                    : `${analysis.percentageChange >= 0 ? '+' : ''}${analysis.percentageChange}% vs GV2022 baseline (suburb median unavailable).`}
                </p>
              </>
            ) : (
              <p className="mt-3 text-xs text-surface-600">
                Enter your certified GV2022 baseline valuation above to score GV2022 → GV2025 variance.
              </p>
            )}
          </div>

          {/* GV2022 Historical Baseline */}
          <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-surface-600">
              <span>GV2022 Certified Roll</span>
              <Calendar className="h-3.5 w-3.5 text-surface-400" aria-hidden="true" />
            </div>
            {analysis ? (
              <>
                <div className="mt-2 text-2xl font-bold tracking-tight text-surface-900">
                  R {analysis.previousRoll.marketValueZar.toLocaleString('en-ZA')}
                </div>
                <p className="mt-2 text-xs text-surface-600 dark:text-surface-400">
                  Monthly Rates: R {analysis.previousRoll.monthlyRatesZar.toLocaleString('en-ZA')} / mo
                </p>
              </>
            ) : (
              <>
                <div className="mt-2 text-lg font-semibold text-surface-500">
                  Awaiting GV2022 Entry
                </div>
                <p className="mt-2 text-xs text-surface-600">
                  Not pre-filled from estimates
                </p>
              </>
            )}
          </div>

          {/* GV2025 Current Roll */}
          <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-surface-600">
              <span>GV2025 Current Roll</span>
              {analysis && (
                <span className="font-semibold text-state-error">
                  {analysis.percentageChange >= 0 ? '+' : ''}{analysis.percentageChange}% vs GV2022
                </span>
              )}
            </div>
            <div className="mt-2 text-2xl font-bold tracking-tight text-surface-900">
              R {currentRollRecord.marketValueZar.toLocaleString('en-ZA')}
            </div>
            <p className="mt-2 text-xs text-surface-600 dark:text-surface-400">
              Monthly Rates: R {currentRollRecord.monthlyRatesZar.toLocaleString('en-ZA')} / mo
            </p>
          </div>

          {/* 5-Year Rates Cycle Savings */}
          <div className="rounded-2xl border border-primary-500/30 bg-primary-500/5 p-4 shadow-sm dark:border-primary-500/20 dark:bg-primary-500/10">
            <div className="flex items-center justify-between text-xs text-primary-700 dark:text-primary-300">
              <span>Potential Cycle Savings</span>
              <DollarSign className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            </div>
            <div className="mt-2 text-2xl font-extrabold tracking-tight text-primary-700 dark:text-primary-300">
              R {fiveYearCycleSavingsZar.toLocaleString('en-ZA')}
            </div>
            <p className="mt-2 text-xs text-surface-600 dark:text-surface-400">
              R {monthlySavingsZar.toLocaleString('en-ZA')} / mo (5-Year Cycle: {fiveYearCycleSavingsZar.toLocaleString('en-ZA')})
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
                    {currentRollRecord.zoningCode} ({currentRollRecord.ratingCategory})
                  </p>
                </div>
                <div>
                  <span className="text-xs text-surface-600">Site Extent</span>
                  <p className="font-semibold text-surface-900">
                    {currentRollRecord.extentM2} m²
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
                {(analysis?.statutoryGrounds ?? [
                  {
                    code: 'OVERSTATED_MARKET_VALUE',
                    label: 'Overstated Market Value (Section 49(1)(a))',
                    statutoryReference: 'MPRA Act 6 of 2004 Section 49(1)(a)',
                    description: 'Object to the certified GV2025 market valuation using your GV2022 baseline and verified comparable sales.',
                  },
                  {
                    code: 'INCORRECT_CATEGORY',
                    label: 'Rating Category Misclassification (Section 49(1)(b))',
                    statutoryReference: 'MPRA Act 6 of 2004 Section 49(1)(b)',
                    description: 'Verify that the rating category correctly reflects permitted primary use without an inappropriate commercial surcharge.',
                  },
                  {
                    code: 'EXTENT_MISMATCH',
                    label: 'Extent / Cadastral Boundary Discrepancy (Section 49(1)(c))',
                    statutoryReference: 'MPRA Act 6 of 2004 Section 49(1)(c)',
                    description: `Ensure municipal roll extent of ${currentRollRecord.extentM2.toLocaleString()} m² mirrors the approved Surveyor-General diagram.`,
                  },
                  {
                    code: 'ADVERSE_ENCUMBRANCE',
                    label: 'Adverse Physical Encumbrances & Overlays (Section 49(1)(d))',
                    statutoryReference: 'MPRA Act 6 of 2004 Section 49(1)(d)',
                    description: 'Document site-specific constraints such as registered servitudes, heritage protection overlays, or flood lines.',
                  },
                ]).map((ground) => {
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
                        className="mt-1 h-4 w-4 rounded border-border-control text-primary-600 focus:ring-focus-ring"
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

            {/* Manual Verified Comparable Sales Editor */}
            <VerifiedComparablesEditor
              comparables={verifiedComparables}
              onChange={setVerifiedComparables}
              defaultSuburb={activeParcel.suburb}
              subjectRollValuationZar={currentRollRecord.marketValueZar}
              requiresMarketEvidence={selectedGrounds.includes('OVERSTATED_MARKET_VALUE')}
              density="standard"
            />
          </section>

          {/* Right Column: Interactive Proposed Value & Form Synthesis (5 cols) */}
          <section aria-labelledby="rate-simulation-heading" className="flex flex-col gap-6 lg:col-span-5">
            {/* Interactive Proposed Value & Savings Calculator */}
            <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-5 shadow-sm">
              <h2 id="rate-simulation-heading" className="text-base font-semibold text-surface-900">
                Proposed Valuation & Rate Impact Simulation
              </h2>
              <p className="mt-1 text-xs text-surface-600 dark:text-surface-400">
                Adjust proposed market valuation to simulate City of Cape Town historical FY2025
                band rates (for FY2026/27 post-SAPOA uniform factors, use{' '}
                <Link
                  to="/rates"
                  className="font-medium text-primary-700 underline underline-offset-2 hover:text-primary-600 dark:text-primary-300 dark:hover:text-primary-200"
                >
                  /rates
                </Link>
                ).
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
                    min={Math.round((analysis?.previousRoll.marketValueZar ?? currentRollRecord.marketValueZar * 0.5) * 0.9)}
                    max={currentRollRecord.marketValueZar}
                    step={25000}
                    value={effectiveProposedValue}
                    onChange={(e) => setProposedValuation(Number(e.target.value))}
                    className="mt-2 w-full accent-primary-500"
                  />
                  <div className="mt-1 flex justify-between text-[10px] text-surface-600 font-mono">
                    <span>
                      R {Math.round((analysis?.previousRoll.marketValueZar ?? currentRollRecord.marketValueZar * 0.5) * 0.9).toLocaleString('en-ZA')}
                    </span>
                    {analysis && (
                      <span>Ref Est: R {analysis.fairMarketEstimateZar.toLocaleString('en-ZA')}</span>
                    )}
                    <span>Roll: R {currentRollRecord.marketValueZar.toLocaleString('en-ZA')}</span>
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
                        R {currentRollRecord.monthlyRatesZar.toLocaleString('en-ZA')} / mo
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
                Generates a City of Cape Town MPRA Section 49 objection packet with verified user-supplied evidence and legal motivations.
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
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label htmlFor={motivationTextareaId} className="text-xs font-medium text-surface-600 dark:text-surface-400">
                      Objection Motivation Summary
                    </label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleDraftMotivation()}
                      disabled={!hasVerifiedRollValuation || !analysis || isDraftingMotivation}
                      aria-busy={isDraftingMotivation}
                      className="min-h-[36px] text-xs font-semibold gap-1.5"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                      <span>{isDraftingMotivation ? 'Drafting…' : 'Draft with AI'}</span>
                    </Button>
                  </div>
                  <textarea
                    id={motivationTextareaId}
                    rows={6}
                    value={motivationText}
                    onChange={(e) => setMotivationText(e.target.value)}
                    placeholder="Draft or enter MPRA Section 49 objection motivation..."
                    className="w-full rounded-xl border border-border-control bg-surface-50 p-2.5 text-xs text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>

                {/* Objector Particulars Form Section */}
                <ObjectorParticularsFieldset form={objectorForm} density="standard" />

                {(!objectorForm.isValid || !evidenceGate.isComplete) && (
                  <div
                    role="status"
                    className="rounded-xl border border-state-warning/40 bg-state-warning/10 p-3 text-[11px] text-surface-800 space-y-1"
                  >
                    <p className="font-semibold text-surface-900">Complete before exporting PDF:</p>
                    <ul className="list-disc pl-4 space-y-0.5">
                      {evidenceGate.missingReasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                      {!objectorForm.isValid && (
                        <li>Complete all required objector particulars above.</li>
                      )}
                    </ul>
                  </div>
                )}

                <div className="pt-2">
                  <Button
                    type="button"
                    variant="primary"
                    size="lg"
                    className="w-full flex items-center justify-center gap-2 py-3"
                    onClick={handleGeneratePacket}
                    disabled={!canExportPacket}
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
        </>
        )}
      </div>
    </div>
  );
};
