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

import React, { useState, useId, useMemo, useEffect, useContext } from 'react';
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
  Radar,
  CheckCircle2,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import { ObjectorParticularsFieldset } from '@/components/valuation/ObjectorParticularsFieldset';
import { useObjectorParticularsForm } from '@/components/valuation/useObjectorParticularsForm';
import { ComparableSalesManager } from '@/components/valuation/ComparableSalesManager';
import { MpraLifecyclePanel } from '@/components/valuation/MpraLifecyclePanel';
import {
  SAPOA_LITIGATION_DISCLAIMER,
  ValuationAppealService,
} from '@/services/valuationAppealService';
import {
  MAX_SELECTED_COMPARABLES,
  deriveAnnualizedSuburbTrendPct,
} from '@/services/valuationComparablesService';
import { scanParcelEncumbrances } from '@/services/gisEncumbranceService';
import {
  CADASTRE_PARCELS_STORE,
  CADASTRE_PARCELS_STORE_PROVENANCE,
  type ResolvedStatutoryParcel,
} from '@/source_connectors/cctOpenDataClient';
import type {
  ComparableAppealEvidence,
  GisEncumbranceHit,
  GisEncumbranceScanResult,
  MpraAppealPacketStage,
  MpraObjectionFormType,
  MpraObjectionPayload,
  SuburbValuationBenchmark,
  ValuationAnomalyAnalysis,
  ValuationBaselineProvenance,
} from '@/types/valuationAppeal';
import {
  createDefaultMpraLifecycleState,
  type MpraLifecycleState,
} from '@/types/statutoryDossier';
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
  previousRollValuationZar?: number | null;
  previousRollProvenance?: ValuationBaselineProvenance;
  proposedValuationZar: number | null;
  formType: MpraObjectionFormType;
  selectedGrounds: string[];
  motivationText: string;
  verifiedComparables?: ComparableAppealEvidence[];
  encumbranceHits?: GisEncumbranceHit[];
  mpraLifecycle?: MpraLifecycleState;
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
  const gv2022BaselineInputId = useId();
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

  // Selected parcel & roll valuation state (never fabricate R2,500,000 for live parcels)
  const [activeParcel, setActiveParcel] = useState<ResolvedStatutoryParcel>(() => buildDefaultFixtureParcel());
  const [manualRollValuationZar, setManualRollValuationZar] = useState<number | null>(null);

  // Explicit GV2022 baseline state with provenance (never synthesize via / 1.41)
  const [previousRollValuationZar, setPreviousRollValuationZar] = useState<number | null>(null);
  const [previousRollProvenance, setPreviousRollProvenance] = useState<ValuationBaselineProvenance>('missing');

  // Live CoCT suburb valuation benchmark (cct-valuations-2022-2025)
  const [suburbBenchmark, setSuburbBenchmark] = useState<SuburbValuationBenchmark | null>(null);
  const [isBenchmarkLoading, setIsBenchmarkLoading] = useState<boolean>(false);

  // Verified comparable sales (user-imported CSV or manually entered; never synthetic)
  const [verifiedComparables, setVerifiedComparables] = useState<ComparableAppealEvidence[]>([]);

  // Live CoCT GIS encumbrance discovery state
  const [encumbranceScan, setEncumbranceScan] = useState<GisEncumbranceScanResult | null>(null);
  const [isScanningEncumbrances, setIsScanningEncumbrances] = useState<boolean>(false);
  const [encumbranceScanError, setEncumbranceScanError] = useState<string | null>(null);

  // MPRA Section 49 / 53 / 54 VAB / 78 lifecycle state
  const [mpraLifecycle, setMpraLifecycle] = useState<MpraLifecycleState>(() =>
    createDefaultMpraLifecycleState()
  );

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
  const [isDraftingMotivation, setIsDraftingMotivation] = useState(false);

  useEffect(() => {
    if (!urlProjectId && workspace?.activeProject?.id) {
      setSelectedProjectId(workspace.activeProject.id);
    }
  }, [urlProjectId, workspace?.activeProject?.id]);

  // Fetch live CoCT suburb roll benchmark whenever active parcel suburb changes
  useEffect(() => {
    let cancelled = false;
    setIsBenchmarkLoading(true);
    ValuationAppealService.fetchSuburbBenchmark(activeParcel.suburb)
      .then((benchmark) => {
        if (!cancelled) setSuburbBenchmark(benchmark);
      })
      .catch(() => {
        if (!cancelled) setSuburbBenchmark(null);
      })
      .finally(() => {
        if (!cancelled) setIsBenchmarkLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeParcel.suburb]);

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
      setPreviousRollValuationZar(null);
      setPreviousRollProvenance('missing');
      setProposedValuation(null);
      setEncumbranceScan(null);
      setEncumbranceScanError(null);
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
          if (
            typeof record.payload.previousRollValuationZar === 'number' &&
            record.payload.previousRollValuationZar > 0
          ) {
            setPreviousRollValuationZar(record.payload.previousRollValuationZar);
            setPreviousRollProvenance(record.payload.previousRollProvenance ?? 'user-entered-gv2022');
          }
          if (typeof record.payload.proposedValuationZar === 'number') {
            setProposedValuation(record.payload.proposedValuationZar);
          }
          if (record.payload.formType) setFormType(record.payload.formType);
          if (Array.isArray(record.payload.selectedGrounds)) setSelectedGrounds(record.payload.selectedGrounds);
          if (typeof record.payload.motivationText === 'string') setMotivationText(record.payload.motivationText);
          if (Array.isArray(record.payload.verifiedComparables)) {
            setVerifiedComparables(record.payload.verifiedComparables);
          }
          if (Array.isArray(record.payload.encumbranceHits) && record.payload.encumbranceHits.length > 0) {
            setEncumbranceScan({
              coordinates: record.payload.parcel?.coordinates ?? [18.4241, -33.9249],
              scannedAt: record.updatedAt,
              hits: record.payload.encumbranceHits,
              layersChecked: [],
              notices: [],
            });
          }
          if (record.payload.mpraLifecycle) {
            setMpraLifecycle(record.payload.mpraLifecycle);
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
  const encumbranceHits = useMemo(() => encumbranceScan?.hits ?? [], [encumbranceScan]);

  // Calculate anomaly analysis using evidence-backed ValuationAppealService
  const analysis: ValuationAnomalyAnalysis | null = useMemo(() => {
    if (!hasVerifiedRollValuation || effectiveRollValuationZar === null) return null;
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
      previousRollValuationZar ?? undefined,
      proposedValuation ?? undefined,
      {
        previousValuationProvenance:
          previousRollValuationZar !== null && previousRollValuationZar > 0
            ? previousRollProvenance
            : 'missing',
        suburbBenchmark,
        verifiedComparables,
        encumbranceHits,
      }
    );
  }, [
    activeParcel,
    effectiveRollValuationZar,
    hasVerifiedRollValuation,
    previousRollValuationZar,
    previousRollProvenance,
    proposedValuation,
    suburbBenchmark,
    verifiedComparables,
    encumbranceHits,
  ]);

  // Current proposed value fallback
  const effectiveProposedValue = analysis ? (proposedValuation ?? analysis.fairMarketEstimateZar) : 0;

  // Dual-model rates recalculation for proposed value (coctFY2025 + computeCoctRates)
  const proposedRates = useMemo(() => {
    if (!analysis) return null;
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

  const uniformMonthlySavingsZar =
    analysis && proposedRates
      ? Math.max(
          0,
          (analysis.currentRoll.uniformMonthlyRatesZar ?? 0) -
            (proposedRates.uniformMonthlyRatesZar ?? 0)
        )
      : 0;
  const uniformFiveYearSavingsZar = uniformMonthlySavingsZar * 12 * 5;

  const selectedComparables = useMemo(
    () => (analysis?.comparableEvidence ?? verifiedComparables).filter((c) => c.selected).slice(0, MAX_SELECTED_COMPARABLES),
    [analysis, verifiedComparables]
  );

  const requiresMarketComparables = selectedGrounds.includes('OVERSTATED_MARKET_VALUE');
  const missingRequiredComparables = requiresMarketComparables && selectedComparables.length === 0;

  const annualSuburbTrendPct = useMemo(
    () => deriveAnnualizedSuburbTrendPct(analysis?.suburbMedianPercentageChange ?? suburbBenchmark?.valueChangePct ?? null),
    [analysis?.suburbMedianPercentageChange, suburbBenchmark?.valueChangePct]
  );

  const sliderMinZar = useMemo(() => {
    if (!analysis) return 100000;
    if (analysis.previousRoll && analysis.previousRoll.marketValueZar > 0) {
      return Math.max(100000, Math.round(analysis.previousRoll.marketValueZar * 0.85));
    }
    return Math.max(100000, Math.round(analysis.currentRoll.marketValueZar * 0.5));
  }, [analysis]);

  const handleSelectErf = async (erfNumber: string) => {
    await resolveErf(erfNumber);
  };

  const handleSearchSubmit = (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      void handleSelectErf(searchQuery.trim());
    }
  };

  const handleScanEncumbrances = async () => {
    setIsScanningEncumbrances(true);
    setEncumbranceScanError(null);
    try {
      const result = await scanParcelEncumbrances(activeParcel.coordinates);
      setEncumbranceScan(result);
      if (result.hits.length > 0) {
        setSelectedGrounds((prev) =>
          prev.includes('ADVERSE_ENCUMBRANCE') ? prev : [...prev, 'ADVERSE_ENCUMBRANCE']
        );
        toast({
          title: 'GIS Encumbrances Discovered',
          description: `${result.hits.length} City of Cape Town overlay intersection(s) detected and pre-populated for MPRA Section 49(1)(d).`,
        });
      } else {
        toast({
          title: 'GIS Encumbrance Scan Complete',
          description: 'No HPOZ, wetland, floodline, or servitude intersections were returned at these parcel coordinates.',
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'GIS encumbrance scan failed.';
      setEncumbranceScanError(msg);
      toast({
        title: 'GIS Encumbrance Scan Failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsScanningEncumbrances(false);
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
        heritageSource: encumbranceHits.some((h) => h.category === 'HPOZ')
          ? 'cct-odp-split3-live'
          : null,
        datasetId: activeParcel.isDemoFixture ? 'capewise-demo-cadastre' : 'cct-property-featureserver',
        retrievedAt: new Date().toISOString(),
      },
      payload: {
        parcel: activeParcel,
        rollValuationZar: effectiveRollValuationZar,
        previousRollValuationZar,
        previousRollProvenance,
        proposedValuationZar: proposedValuation ?? (analysis?.fairMarketEstimateZar ?? null),
        formType,
        selectedGrounds,
        motivationText,
        verifiedComparables,
        encumbranceHits,
        mpraLifecycle,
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

  const resolvePacketStage = (): MpraAppealPacketStage => {
    if (mpraLifecycle.stage === 'SECTION_54_VAB_APPEAL') return 'SECTION_54_VAB';
    if (mpraLifecycle.stage === 'SECTION_78_SUPPLEMENTARY') return 'SECTION_78';
    return 'SECTION_49';
  };

  const handleDraftMotivation = async () => {
    if (!hasVerifiedRollValuation || !analysis || isDraftingMotivation) return;
    setIsDraftingMotivation(true);
    try {
      const result = await ValuationAppealService.draftMpraObjectionMotivation(analysis, {
        formType,
        proposedValuationOverrideZar: effectiveProposedValue,
        selectedGroundCodes: selectedGrounds,
        selectedComparables,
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
    if (!analysis || !proposedRates) {
      toast({
        title: 'Certified Roll Valuation Required',
        description: 'Enter the certified GV2025 roll valuation for this live parcel before exporting an MPRA objection packet.',
        variant: 'destructive',
      });
      return;
    }

    if (missingRequiredComparables) {
      toast({
        title: 'Verified Comparable Sales Required',
        description:
          'Add or import at least one verified comparable sale (Deeds Office / Lightstone CSV or manual entry) when claiming Overstated Market Value, or deselect that ground if objecting solely on factual/encumbrance grounds.',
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
      const appealStage = resolvePacketStage();
      const payload: MpraObjectionPayload = {
        formType,
        appealStage,
        erfNumber: activeParcel.erfNumber,
        suburb: activeParcel.suburb,
        streetAddress: activeParcel.address,
        objector: objectorForm.sanitized,
        rollValuationZar: analysis.currentRoll.marketValueZar,
        previousRollValuationZar: analysis.previousRoll?.marketValueZar ?? null,
        previousRollProvenance: analysis.previousRollProvenance,
        suburbMedianPercentageChange: analysis.suburbMedianPercentageChange,
        suburbBenchmarkSource: analysis.suburbBenchmark?.provenanceBadge ?? null,
        proposedValuationZar: effectiveProposedValue,
        currentRatesMonthlyZar: analysis.currentRoll.monthlyRatesZar,
        proposedRatesMonthlyZar: proposedRates.monthlyRatesZar,
        selectedGrounds,
        motivationNarrative: motivationText,
        selectedComparables,
        encumbranceEvidence: encumbranceHits,
        coordinates: analysis.coordinates,
        dualModelComparison: analysis.dualModelComparison,
        sapoaLitigationNotice: analysis.sapoaLitigationNotice,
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
      const stagePrefix =
        appealStage === 'SECTION_54_VAB'
          ? 'MPRA-Section54-VAB-Appeal'
          : appealStage === 'SECTION_78'
            ? 'MPRA-Section78-Review'
            : 'MPRA-Section49-Objection';
      ValuationAppealService.downloadObjectionPdf(
        result.pdfBase64,
        `${stagePrefix}-Erf${activeParcel.erfNumber}.pdf`
      );

      toast({
        title: 'Objection Dossier Saved & Ready',
        description: `Persisted appeal metadata and synthesized ${stagePrefix} packet for Erf ${activeParcel.erfNumber}.`,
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
      className="min-h-screen bg-canvas text-fg-primary transition-colors"
    >
      {/* Top Banner & Navigation Header */}
      <header className="border-b border-border-default bg-muted/80 px-4 py-4 backdrop-blur-md sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-500/15 text-primary-600 dark:text-primary-400">
              <Scale className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <nav aria-label="Breadcrumb">
                <ol className="flex items-center gap-2 text-xs text-fg-secondary">
                  <li>
                    <Link
                      to="/app/dashboard"
                      className="hover:text-primary-500 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus-ring"
                    >
                      Workspace
                    </Link>
                  </li>
                  <li aria-hidden="true">/</li>
                  <li className="font-medium text-fg-secondary">
                    Valuation Appeals
                  </li>
                </ol>
              </nav>
              <h1 className="text-xl font-bold tracking-tight text-fg-primary sm:text-2xl">
                MPRA Section 49 Valuation Appeals & Objection Console
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5">
              <FolderOpen className="h-4 w-4 text-fg-secondary" aria-hidden="true" />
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
                className="rounded-lg border border-border-control bg-elevated px-2.5 py-1.5 text-xs text-fg-primary min-h-[36px]"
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
              disabled={isGeneratingPdf || !objectorForm.isValid || !analysis || missingRequiredComparables}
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
          className="mb-6 flex items-start gap-3 rounded-xl border border-primary-500/25 bg-primary-500/5 p-4 text-sm text-fg-secondary dark:border-primary-500/20 dark:bg-primary-500/10"
        >
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />
          <div>
            <p className="font-semibold text-primary-900 dark:text-primary-200">
              Statutory Local Government: Municipal Property Rates Act (MPRA Act 6 of 2004) Notice
            </p>
            <p className="mt-1 text-xs leading-relaxed text-fg-secondary">
              City of Cape Town General Valuation 2025 (GV2025) roll objections under Section 49 must be lodged against certified roll entries. CapeWise provides automated statistical overvaluation detection, comparable sales evidence schedules, and standardized Form A (Residential) and Form B (Commercial) documentation synthesis.
            </p>
          </div>
        </div>

        {/* Dual-Model Tariff Schedule Disclosure */}
        <div
          role="note"
          aria-label="Dual-Model FY2025 and FY2026/27 Rate Schedule Notice"
          data-testid="appeals-fy2025-schedule-notice"
          className="mb-6 flex items-start gap-3 rounded-xl border border-state-warning/40 bg-state-warning/10 p-4 text-sm text-fg-primary"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-state-warning" aria-hidden="true" />
          <div>
            <p className="font-semibold text-fg-primary">
              Dual-Model Rate Schedule: FY2025 Band Math &amp; FY2026/27 Post-SAPOA Factors
            </p>
            <p className="mt-1 text-xs leading-relaxed text-fg-secondary">
              Rate impact simulations on this page display both historical City of Cape Town FY2025
              band math (including the R 300,000 residential exemption for GV2025 MPRA Section 49
              objection packet compatibility) and FY2026/27 post-SAPOA uniform rating factors (with
              the R 620,000 residential exemption threshold). For standalone tariff modelling, use
              the{' '}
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
          className="mb-6 rounded-2xl border border-border-default bg-muted/60 p-4 shadow-sm"
        >
          <h2 id="parcel-search-heading" className="text-sm font-semibold text-fg-primary mb-3">
            Select or Search Cadastre Parcel for Objection Analysis
          </h2>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <form onSubmit={handleSearchSubmit} className="flex max-w-md items-center gap-2">
              <label htmlFor={searchInputId} className="sr-only">
                Search by Erf Number
              </label>
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-secondary" aria-hidden="true" />
                <input
                  id={searchInputId}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Enter Erf number (e.g. 1029, 1423)..."
                  className="w-full rounded-xl border border-border-control bg-elevated py-2 pl-9 pr-3 text-sm text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>
              <Button type="submit" size="sm" variant="primary" disabled={isSearching}>
                {isSearching ? 'Loading...' : 'Search'}
              </Button>
            </form>

            {/* Quick selectors */}
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Quick Select Representative Parcels">
              <span className="text-xs text-fg-secondary mr-1">Quick Select:</span>
              {QUICK_PARCELS.map((p) => (
                <button
                  key={p.erf}
                  type="button"
                  onClick={() => handleSelectErf(p.erf)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring min-h-[36px] ${
                    activeParcel.erfNumber === p.erf
                      ? 'bg-primary-600 text-fg-on-primary'
                      : 'bg-muted text-fg-secondary hover:bg-elevated'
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
          <span className="inline-flex items-center rounded-full bg-muted/70 px-2.5 py-1 font-mono text-fg-secondary">
            EPSG:4326 [{activeParcel.coordinates[0].toFixed(5)}, {activeParcel.coordinates[1].toFixed(5)}]
          </span>
          <span className="inline-flex items-center rounded-full bg-muted/70 px-2.5 py-1 text-fg-secondary">
            {isBenchmarkLoading
              ? 'Suburb Roll Benchmark: Loading CoCT GV2022/2025...'
              : suburbBenchmark
                ? `Suburb Benchmark: ${suburbBenchmark.suburb} (${suburbBenchmark.valueChangePct !== null ? `${suburbBenchmark.valueChangePct >= 0 ? '+' : ''}${suburbBenchmark.valueChangePct}%` : 'n/a'} · ${suburbBenchmark.provenanceBadge})`
                : 'Suburb Benchmark: Unavailable for this precinct'}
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
                <h2 className="text-sm font-bold text-fg-primary">
                  Certified GV2025 Roll Valuation Not Included in Public Cadastre Feed
                </h2>
                <p className="text-xs text-fg-secondary">
                  Erf {activeParcel.erfNumber} ({activeParcel.suburb}) was resolved from the live City of Cape Town Property FeatureServer, which omits municipal valuation roll figures. CapeWise does not fabricate default valuations — enter your certified GV2025 roll value from your City of Cape Town valuation notice to run anomaly scoring and rates savings calculations.
                </p>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-end gap-3 max-w-md">
              <div className="flex-1 space-y-1">
                <label htmlFor={manualRollValuationInputId} className="text-xs font-semibold text-fg-primary">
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
                  className="w-full rounded-xl border border-border-control bg-elevated px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>
            </div>
          </section>
        )}

        {analysis && proposedRates && (
        <>
        {/* Explicit GV2022 Baseline Input & Provenance Strip (never synthesized) */}
        <section
          aria-label="GV2022 Historical Baseline Provenance"
          className="mb-6 rounded-2xl border border-border-default bg-muted/60 p-4 shadow-sm"
        >
          <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
            <div className="space-y-1 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-fg-primary">
                  GV2022 Historical Baseline (Required for Variance &amp; Anomaly Scoring)
                </h2>
                <span
                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                    analysis.previousRollProvenance === 'municipal-roll-verified'
                      ? 'bg-state-success/15 text-state-success'
                      : analysis.previousRollProvenance === 'user-entered-gv2022'
                        ? 'bg-primary-500/15 text-primary-700 dark:text-primary-300'
                        : 'bg-state-warning/15 text-state-warning'
                  }`}
                >
                  {analysis.previousRollProvenance === 'municipal-roll-verified'
                    ? 'Municipal Roll Verified'
                    : analysis.previousRollProvenance === 'user-entered-gv2022'
                      ? 'User-Entered GV2022 Notice'
                      : 'Missing — Enter GV2022 Notice'}
                </span>
              </div>
              <p className="text-xs text-fg-secondary">
                CapeWise never synthesizes a historical baseline by dividing the GV2025 roll. Enter the certified GV2022 valuation from your prior City of Cape Town rates account or valuation roll notice to compute verified cycle variance against the live suburb median.
              </p>
            </div>
            <div className="w-full md:w-72 space-y-1">
              <label htmlFor={gv2022BaselineInputId} className="text-xs font-semibold text-fg-primary block">
                Certified GV2022 Parcel Valuation (ZAR)
              </label>
              <input
                id={gv2022BaselineInputId}
                type="number"
                min={50000}
                step={25000}
                value={previousRollValuationZar ?? ''}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val) && val > 0) {
                    setPreviousRollValuationZar(val);
                    setPreviousRollProvenance('user-entered-gv2022');
                  } else {
                    setPreviousRollValuationZar(null);
                    setPreviousRollProvenance('missing');
                  }
                }}
                placeholder="Enter GV2022 notice value (e.g. 1150000)"
                className="w-full rounded-xl border border-border-control bg-elevated px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          </div>
        </section>

        {/* Top Metric Cards: Anomaly Score, GV2022 vs GV2025, Savings */}
        <section aria-label="Key Valuation Metrics" className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {/* Anomaly Severity Gauge */}
          <div className="rounded-2xl border border-border-default bg-muted/60 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-fg-secondary">
              <span>Anomaly Severity</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  analysis.appealViability === 'HIGH'
                    ? 'bg-state-error/15 text-state-error'
                    : analysis.appealViability === 'MODERATE'
                      ? 'bg-state-warning/15 text-state-warning'
                      : 'bg-muted text-fg-secondary'
                }`}
              >
                {analysis.appealViability} VIABILITY
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-3xl font-extrabold tracking-tight text-fg-primary">
                {analysis.anomalyScore !== null ? analysis.anomalyScore : '—'}
              </span>
              <span className="text-xs text-fg-secondary">
                {analysis.anomalyScore !== null ? '/ 100 Index' : 'Baseline Required'}
              </span>
            </div>
            <p className="mt-2 text-xs text-fg-secondary">
              {analysis.relativeAnomalyDelta !== null && analysis.suburbMedianPercentageChange !== null
                ? `${analysis.relativeAnomalyDelta >= 0 ? '+' : ''}${analysis.relativeAnomalyDelta}% vs suburb median trend (${analysis.suburbMedianPercentageChange >= 0 ? '+' : ''}${analysis.suburbMedianPercentageChange}%).`
                : analysis.suburbMedianPercentageChange !== null
                  ? `Suburb GV2022→GV2025 median: ${analysis.suburbMedianPercentageChange >= 0 ? '+' : ''}${analysis.suburbMedianPercentageChange}%. Enter GV2022 baseline to score.`
                  : 'Enter GV2022 baseline and attach verified comparables to score.'}
            </p>
          </div>

          {/* GV2022 Historical Baseline */}
          <div className="rounded-2xl border border-border-default bg-muted/60 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-fg-secondary">
              <span>GV2022 Certified Roll</span>
              <Calendar className="h-3.5 w-3.5 text-fg-secondary" aria-hidden="true" />
            </div>
            <div className="mt-2 text-2xl font-bold tracking-tight text-fg-primary">
              {analysis.previousRoll
                ? `R ${analysis.previousRoll.marketValueZar.toLocaleString('en-ZA')}`
                : 'Not Supplied'}
            </div>
            <p className="mt-2 text-xs text-fg-secondary">
              {analysis.previousRoll
                ? `Monthly Rates: R ${analysis.previousRoll.monthlyRatesZar.toLocaleString('en-ZA')} / mo`
                : 'Enter GV2022 valuation notice above to enable roll comparison.'}
            </p>
          </div>

          {/* GV2025 Current Roll */}
          <div className="rounded-2xl border border-border-default bg-muted/60 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-fg-secondary">
              <span>GV2025 Current Roll</span>
              {analysis.percentageChange !== null ? (
                <span className="font-semibold text-state-error">
                  {analysis.percentageChange >= 0 ? '+' : ''}{analysis.percentageChange}% vs GV2022
                </span>
              ) : (
                <span className="text-fg-secondary">Baseline Pending</span>
              )}
            </div>
            <div className="mt-2 text-2xl font-bold tracking-tight text-fg-primary">
              R {analysis.currentRoll.marketValueZar.toLocaleString('en-ZA')}
            </div>
            <p className="mt-2 text-xs text-fg-secondary">
              FY2025 Banded: R {analysis.currentRoll.monthlyRatesZar.toLocaleString('en-ZA')} / mo
              {analysis.currentRoll.uniformMonthlyRatesZar !== undefined
                ? ` · Post-SAPOA: R ${analysis.currentRoll.uniformMonthlyRatesZar.toLocaleString('en-ZA')} / mo`
                : ''}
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
            <p className="mt-2 text-xs text-fg-secondary">
              FY2025: R {monthlySavingsZar.toLocaleString('en-ZA')}/mo · Post-SAPOA: R {uniformMonthlySavingsZar.toLocaleString('en-ZA')}/mo
            </p>
          </div>
        </section>

        {/* Two-Column Workspace Layout */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column: Property Facts, Grounds, GIS Encumbrances, Comparables & MPRA Lifecycle (7 cols) */}
          <section aria-labelledby="objection-grounds-heading" className="flex flex-col gap-6 lg:col-span-7">
            {/* Subject Property Profile */}
            <div className="rounded-2xl border border-border-default bg-muted/60 p-5 shadow-sm">
              <h2 className="text-base font-semibold text-fg-primary">
                Subject Property Cadastral Facts
              </h2>
              <div className="mt-4 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                <div>
                  <span className="text-xs text-fg-secondary">Erf Number</span>
                  <p className="font-semibold text-fg-primary">{activeParcel.erfNumber}</p>
                </div>
                <div>
                  <span className="text-xs text-fg-secondary">Suburb / Precinct</span>
                  <p className="font-semibold text-fg-primary">{activeParcel.suburb}</p>
                </div>
                <div>
                  <span className="text-xs text-fg-secondary">Zoning Designation</span>
                  <p className="font-semibold text-fg-primary">
                    {analysis.currentRoll.zoningCode} ({analysis.currentRoll.ratingCategory})
                  </p>
                </div>
                <div>
                  <span className="text-xs text-fg-secondary">Site Extent</span>
                  <p className="font-semibold text-fg-primary">
                    {analysis.currentRoll.extentM2} m²
                  </p>
                </div>
              </div>
            </div>

            {/* MPRA Section 49 Statutory Grounds Checklist + Live GIS Encumbrance Discovery */}
            <div className="rounded-2xl border border-border-default bg-muted/60 p-5 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 id="objection-grounds-heading" className="text-base font-semibold text-fg-primary">
                    Statutory Grounds for Objection (MPRA Section 49)
                  </h2>
                  <p className="mt-1 text-xs text-fg-secondary">
                    Pursuant to Section 49(1)(a) of the Municipal Property Rates Act, objections must be formulated on recognized legal grounds.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleScanEncumbrances}
                  disabled={isScanningEncumbrances}
                  className="flex items-center gap-1.5"
                >
                  <Radar className="h-4 w-4" aria-hidden="true" />
                  <span>{isScanningEncumbrances ? 'Scanning CoCT GIS...' : 'Scan CoCT GIS Overlays'}</span>
                </Button>
              </div>

              <div className="space-y-3">
                {analysis.statutoryGrounds.map((ground) => {
                  const isChecked = selectedGrounds.includes(ground.code);
                  const checkboxId = `appeal-ground-${ground.code}`;
                  return (
                    <label
                      key={ground.code}
                      htmlFor={checkboxId}
                      className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-colors focus-within:ring-2 focus-within:ring-focus-ring ${
                        isChecked
                          ? 'border-primary-500/40 bg-primary-500/5 dark:border-primary-500/30 dark:bg-primary-500/10'
                          : 'border-border-default bg-elevated hover:bg-muted/50'
                      }`}
                    >
                      <input
                        id={checkboxId}
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => handleToggleGround(ground.code)}
                        className="mt-1 h-4 w-4 rounded border-border-control text-primary-600 focus:ring-focus-ring"
                      />
                      <div className="flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-fg-primary">
                            {ground.label}
                          </span>
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-mono text-fg-secondary">
                            {ground.statutoryReference}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-fg-secondary">{ground.description}</p>
                      </div>
                    </label>
                  );
                })}
              </div>

              {/* Live GIS Encumbrance Discovery Results */}
              {(encumbranceScan || encumbranceScanError) && (
                <div className="rounded-xl border border-border-default bg-elevated p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-fg-primary flex items-center gap-1.5">
                      <ShieldAlert className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                      City of Cape Town GIS Encumbrance Discovery
                    </span>
                    {encumbranceScan && (
                      <span className="text-[11px] text-fg-secondary font-mono">
                        {encumbranceScan.hits.length} hit(s)
                      </span>
                    )}
                  </div>

                  {encumbranceScanError && (
                    <p role="alert" className="text-xs text-state-error">
                      {encumbranceScanError}
                    </p>
                  )}

                  {encumbranceScan && encumbranceScan.layersChecked.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {encumbranceScan.layersChecked.map((ls) => (
                        <span
                          key={ls.datasetId}
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            ls.status === 'HIT'
                              ? 'bg-state-warning/15 text-state-warning'
                              : ls.status === 'UNAVAILABLE'
                                ? 'bg-state-error/10 text-state-error'
                                : 'bg-muted text-fg-secondary'
                          }`}
                        >
                          {ls.category}: {ls.status === 'HIT' ? `${ls.hitCount} hit` : ls.status === 'NO_INTERSECTION' ? 'Clear' : 'Unavailable'}
                        </span>
                      ))}
                    </div>
                  )}

                  {encumbranceHits.length > 0 ? (
                    <ul className="space-y-1.5 text-xs">
                      {encumbranceHits.map((hit) => (
                        <li
                          key={hit.id}
                          className="rounded-lg border border-state-warning/30 bg-state-warning/5 p-2.5 text-fg-primary"
                        >
                          <div className="flex items-center justify-between gap-2 font-semibold">
                            <span>[{hit.category}] {hit.layerTitle}</span>
                            <span className="font-mono text-[10px] text-fg-secondary">{hit.datasetId}</span>
                          </div>
                          <p className="mt-0.5 text-fg-secondary">{hit.summary}</p>
                          <p className="mt-0.5 text-[10px] text-fg-secondary">
                            Source: {hit.sourcePortal} · Retrieved {hit.retrievedAt.slice(0, 10)}
                          </p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    !encumbranceScanError && (
                      <p className="text-xs text-fg-secondary flex items-center gap-1.5">
                        <CheckCircle2 className="h-3.5 w-3.5 text-state-success" aria-hidden="true" />
                        No mapped HPOZ, wetland, floodline, or municipal servitude intersections returned at these coordinates.
                      </p>
                    )
                  )}
                </div>
              )}
            </div>

            {/* Verified Comparable Sales Manager (CSV import + manual entry + date-adjusted R/m² + max 12 selection) */}
            <ComparableSalesManager
              comparables={verifiedComparables}
              onChange={setVerifiedComparables}
              defaultSuburb={activeParcel.suburb}
              subjectValuationZar={analysis.currentRoll.marketValueZar}
              subjectExtentM2={analysis.currentRoll.extentM2}
              annualTrendPct={annualSuburbTrendPct}
              density="standard"
              onApplyImpliedValue={(impliedZar) => {
                setProposedValuation(impliedZar);
                toast({
                  title: 'Proposed Valuation Updated',
                  description: `Applied peer-implied fair value of R ${impliedZar.toLocaleString('en-ZA')}.`,
                });
              }}
            />

            {/* MPRA Case Lifecycle Tracker (Section 49 / 53 / 54 VAB 30-day countdown / Section 78) */}
            <MpraLifecyclePanel value={mpraLifecycle} onChange={setMpraLifecycle} />
          </section>

          {/* Right Column: Interactive Proposed Value & Form Synthesis (5 cols) */}
          <section aria-labelledby="rate-simulation-heading" className="flex flex-col gap-6 lg:col-span-5">
            {/* Interactive Proposed Value & Savings Calculator */}
            <div className="rounded-2xl border border-border-default bg-muted/60 p-5 shadow-sm">
              <h2 id="rate-simulation-heading" className="text-base font-semibold text-fg-primary">
                Proposed Valuation &amp; Rate Impact Simulation
              </h2>
              <p className="mt-1 text-xs text-fg-secondary">
                Adjust proposed market valuation to simulate City of Cape Town FY2025 promulgated
                and FY2026/27 post-SAPOA statutory rates (or open the standalone{' '}
                <Link
                  to="/rates"
                  className="font-medium text-primary-700 underline underline-offset-2 hover:text-primary-600 dark:text-primary-300 dark:hover:text-primary-200"
                >
                  /rates
                </Link>{' '}
                calculator).
              </p>

              <div className="mt-4 space-y-4">
                <div>
                  <div className="flex items-center justify-between text-xs text-fg-secondary">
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
                    min={sliderMinZar}
                    max={analysis.currentRoll.marketValueZar}
                    step={25000}
                    value={Math.min(analysis.currentRoll.marketValueZar, Math.max(sliderMinZar, effectiveProposedValue))}
                    onChange={(e) => setProposedValuation(Number(e.target.value))}
                    className="mt-2 w-full accent-primary-500"
                  />
                  <div className="mt-1 flex justify-between text-[10px] text-fg-secondary font-mono">
                    <span>R {sliderMinZar.toLocaleString('en-ZA')}</span>
                    <span>Est: R {analysis.fairMarketEstimateZar.toLocaleString('en-ZA')}</span>
                    <span>Roll: R {analysis.currentRoll.marketValueZar.toLocaleString('en-ZA')}</span>
                  </div>
                </div>

                {/* Dual-Model Savings Breakdown Box */}
                <div className="rounded-xl border border-primary-500/20 bg-primary-500/5 p-4 dark:border-primary-500/20 dark:bg-primary-500/10 space-y-3">
                  <div className="text-xs font-semibold text-primary-900 dark:text-primary-200">
                    Dual-Model Statutory Rates Breakdown
                  </div>

                  {/* Model A: FY2025 Promulgated Banded */}
                  <div className="space-y-1 text-xs text-fg-secondary">
                    <div className="text-[11px] font-semibold text-fg-primary">
                      FY2025 Promulgated Banded Schedule (Rate Factor {analysis.currentRoll.rateFactor})
                    </div>
                    <div className="flex justify-between">
                      <span className="text-fg-secondary">Certified GV2025 Monthly Rates:</span>
                      <span className="font-semibold text-state-error">
                        R {analysis.currentRoll.monthlyRatesZar.toLocaleString('en-ZA')} / mo
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-fg-secondary">Proposed Value Monthly Rates:</span>
                      <span className="font-semibold text-state-success">
                        R {proposedRates.monthlyRatesZar.toLocaleString('en-ZA')} / mo
                      </span>
                    </div>
                    <div className="flex justify-between font-bold text-primary-700 dark:text-primary-300">
                      <span>5-Year Cycle Relief (FY2025):</span>
                      <span>R {fiveYearCycleSavingsZar.toLocaleString('en-ZA')}</span>
                    </div>
                  </div>

                  {/* Model B: FY2026/27 Post-SAPOA Uniform */}
                  <div className="border-t border-border-default/60 pt-2.5 space-y-1 text-xs text-fg-secondary">
                    <div className="text-[11px] font-semibold text-fg-primary">
                      FY2026/27 Post-SAPOA Uniform Model (Rate Factor {analysis.currentRoll.uniformRateFactor})
                    </div>
                    <div className="flex justify-between">
                      <span className="text-fg-secondary">Certified GV2025 Monthly Rates:</span>
                      <span className="font-semibold text-state-error">
                        R {(analysis.currentRoll.uniformMonthlyRatesZar ?? 0).toLocaleString('en-ZA')} / mo
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-fg-secondary">Proposed Value Monthly Rates:</span>
                      <span className="font-semibold text-state-success">
                        R {(proposedRates.uniformMonthlyRatesZar ?? 0).toLocaleString('en-ZA')} / mo
                      </span>
                    </div>
                    <div className="flex justify-between font-bold text-primary-700 dark:text-primary-300">
                      <span>5-Year Cycle Relief (Post-SAPOA):</span>
                      <span>R {uniformFiveYearSavingsZar.toLocaleString('en-ZA')}</span>
                    </div>
                  </div>

                  <p className="border-t border-border-default/60 pt-2 text-[10px] leading-relaxed text-fg-secondary">
                    {SAPOA_LITIGATION_DISCLAIMER}
                  </p>
                </div>
              </div>
            </div>

            {/* MPRA Form Selection & Generation Drawer */}
            <div className="rounded-2xl border border-border-default bg-muted/60 p-5 shadow-sm">
              <h2 className="text-base font-semibold text-fg-primary">
                Objection Dossier Synthesis &amp; Export
              </h2>
              <p className="mt-1 text-xs text-fg-secondary">
                Generates a City of Cape Town {resolvePacketStage() === 'SECTION_54_VAB' ? 'MPRA Section 54 VAB Appeal' : resolvePacketStage() === 'SECTION_78' ? 'MPRA Section 78 Review' : 'MPRA Section 49 Objection'} packet with verified evidence schedules and legal motivations.
              </p>

              <div className="mt-4 space-y-3">
                <div>
                  <span className="text-xs font-medium text-fg-secondary block mb-1.5">
                    Select Statutory Form Category
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setFormType('FORM_A_RESIDENTIAL')}
                      className={`rounded-xl border p-2.5 text-left text-xs font-medium transition-colors ${
                        formType === 'FORM_A_RESIDENTIAL'
                          ? 'border-primary-500 bg-primary-500/10 text-primary-700 dark:text-primary-300 font-bold'
                          : 'border-border-default bg-elevated text-fg-secondary hover:bg-muted/50'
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
                          : 'border-border-default bg-elevated text-fg-secondary hover:bg-muted/50'
                      }`}
                    >
                      Form B: Commercial
                    </button>
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label htmlFor={motivationTextareaId} className="text-xs font-medium text-fg-secondary">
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
                    className="w-full rounded-xl border border-border-control bg-elevated p-2.5 text-xs text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>

                {/* Objector Particulars Form Section */}
                <ObjectorParticularsFieldset form={objectorForm} density="standard" />

                {missingRequiredComparables && (
                  <div
                    role="alert"
                    className="rounded-xl border border-state-warning/40 bg-state-warning/10 p-3 text-xs text-fg-primary space-y-1"
                  >
                    <p className="font-semibold text-state-warning">
                      Verified Comparable Sales Required for Overstated Market Value
                    </p>
                    <p className="text-[11px] text-fg-secondary">
                      Import a Deeds Office / Lightstone CSV or add at least one verified comparable sale in the schedule above before exporting, or deselect Overstated Market Value if objecting solely on factual/encumbrance grounds.
                    </p>
                  </div>
                )}

                {!objectorForm.isValid && (
                  <p className="text-[11px] text-fg-secondary">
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
                    disabled={isGeneratingPdf || !objectorForm.isValid || !analysis || missingRequiredComparables}
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {isGeneratingPdf
                        ? 'Synthesizing Dossier...'
                        : resolvePacketStage() === 'SECTION_54_VAB'
                          ? 'Download MPRA Section 54 VAB Appeal (PDF)'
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
