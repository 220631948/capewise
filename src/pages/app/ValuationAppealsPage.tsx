/**
 * ============================================================
 * FILE: src/pages/app/ValuationAppealsPage.tsx
 * PURPOSE:
 *   Statutory Municipal Valuation Appeals & MPRA Sections 50, 52, 54 & 78
 *   Management Console mounted at /app/appeals. Provides City of Cape Town
 *   property owners, property analysts, and tenant administrators with
 *   systematic overvaluation anomaly scoring (GV2022 vs GV2025 roll comparison),
 *   statutory objection and review formulation under Act 6 of 2004, comparable
 *   sales evidence scheduling, real-time 3-year cycle rates savings simulation,
 *   and automated Form A/B MPRA dossier generation.
 *
 * RESPONSIBILITIES:
 *   - Search and resolve Cape Town cadastre parcels by Erf number or quick selector
 *   - Execute statistical valuation roll anomaly analysis (GV2022 vs GV2025 certified rolls)
 *   - Compute monthly and annual statutory municipal property rates per AGENTS.md §5
 *   - Present 0-100 anomaly severity index and objection viability gauge
 *   - Enforce GV2025 closed general objection window gating (closed 2026-04-30) and guide users to s78 (SV01/GV2025) or s54
 *   - Surface MPRA Section 52 compulsory Valuation Appeal Board review notice when adjustment exceeds 10%
 *   - Support MPRA Section 50(1)(c) grounds, Section 78(1) triggers + valuations@capetown.gov.za handoff, and Section 54 30-day deadline
 *   - Simulate proposed market valuations with real-time monthly, annual, and 3-year CoCT cycle rates savings (4-year MPRA s32(1)(b)(i) cap)
 *   - Select and schedule comparable sales market evidence
 *   - Trigger MPRA statutory dossier packet and PDF downloads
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
 *   - 2026-12-24: Added URL `erf` query parameter support so ParcelDetailPage's
 *     "Request Valuation Audit" action pre-loads the parcel automatically.
 *   - 2026-10-27: Created to remediate DEFECT-M2-001 (orphan /app/appeals quick-jump link).
 *     Provides first-class MPRA valuation appeal workflow with WCAG 2.2 AA compliance.
 *   - 2026-12-21: Added validated Objector Particulars form with useAuth pre-fill and
 *     blocked PDF export until MPRA Section 50 objector details are valid.
 *   - 2026-12-24: Refactored objector form state and fieldset JSX to shared
 *     useObjectorParticularsForm hook and ObjectorParticularsFieldset component.
 *   - 2026-12-28: Aligned with MPRA Sections 50(1)(c), 52, 54, 78, roll-window
 *     gating, and 3-year CoCT valuation cycle (4-year MPRA s32(1)(b)(i) cap).
 *
 * AI AGENT NOTES:
 *   - Strictly adheres to AGENTS.md §5 statutory rate formulas via ValuationAppealService.
 *   - Adheres to surface-50..900 token contracts and 44px minimum tap targets.
 * ============================================================
 */

import React, { useState, useId, useMemo, useEffect, useContext } from 'react';
import { Table, TableHead } from '@/components/ui/Table';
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
  Clock,
  Mail,
  ShieldAlert,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import { ObjectorParticularsFieldset } from '@/components/valuation/ObjectorParticularsFieldset';
import { useObjectorParticularsForm } from '@/components/valuation/useObjectorParticularsForm';
import { ValuationAppealService } from '@/services/valuationAppealService';
import {
  CADASTRE_PARCELS_STORE,
  CADASTRE_PARCELS_STORE_PROVENANCE,
  type ResolvedStatutoryParcel,
} from '@/source_connectors/cctOpenDataClient';
import {
  COCT_DEFAULT_CYCLE_YEARS,
  COCT_REVALUATION_REGISTER_EMAIL,
  MPRA_MAX_METRO_CYCLE_YEARS,
  MPRA_SECTION_78_TRIGGERS,
  clampCycleYears,
  evaluateSection52Review,
  evaluateSection54Deadline,
  isGeneralRollWindowOpen,
  type ValuationAnomalyAnalysis,
  type MpraAppealPathway,
  type MpraObjectionFormType,
  type MpraObjectionPayload,
  type Section78TriggerCode,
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
  proposedValuationZar: number | null;
  formType: MpraObjectionFormType;
  selectedGrounds: string[];
  motivationText: string;
  pathway?: MpraAppealPathway;
  cycleYears?: number;
  section78Triggers?: Section78TriggerCode[];
  decisionNoticeDate?: string;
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
  const projectSelectId = useId();
  const decisionNoticeDateInputId = useId();

  const rollWindow = useMemo(() => isGeneralRollWindowOpen('GV2025'), []);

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

  // User input overrides
  const [pathway, setPathway] = useState<MpraAppealPathway>(() =>
    rollWindow.isOpen ? 's50_general' : 's78_supplementary'
  );
  const [cycleYears, setCycleYears] = useState<number>(COCT_DEFAULT_CYCLE_YEARS);
  const [section78Triggers, setSection78Triggers] = useState<Section78TriggerCode[]>([
    'MATERIAL_VALUE_CHANGE',
  ]);
  const [decisionNoticeDate, setDecisionNoticeDate] = useState<string>('');
  const [proposedValuation, setProposedValuation] = useState<number | null>(null);
  const [selectedGrounds, setSelectedGrounds] = useState<string[]>([
    'OVERSTATED_MARKET_VALUE',
  ]);
  const [motivationText, setMotivationText] = useState(
    'Subject property valuation on the GV2025 roll substantially exceeds verifiable market indicators and recent comparable sales in the immediate precinct.'
  );
  const [formType, setFormType] = useState<MpraObjectionFormType>('FORM_A_RESIDENTIAL');
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);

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
      setProposedValuation(null);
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
          if (typeof record.payload.proposedValuationZar === 'number') {
            setProposedValuation(record.payload.proposedValuationZar);
          }
          if (record.payload.formType) setFormType(record.payload.formType);
          if (Array.isArray(record.payload.selectedGrounds)) setSelectedGrounds(record.payload.selectedGrounds);
          if (typeof record.payload.motivationText === 'string') setMotivationText(record.payload.motivationText);
          if (record.payload.pathway) setPathway(record.payload.pathway);
          if (typeof record.payload.cycleYears === 'number') setCycleYears(clampCycleYears(record.payload.cycleYears));
          if (Array.isArray(record.payload.section78Triggers)) setSection78Triggers(record.payload.section78Triggers);
          if (typeof record.payload.decisionNoticeDate === 'string') setDecisionNoticeDate(record.payload.decisionNoticeDate);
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

  const effectiveCycleYears = clampCycleYears(cycleYears);

  // Calculate anomaly analysis using real ValuationAppealService when roll valuation is available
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
      undefined,
      proposedValuation ?? undefined,
      effectiveCycleYears
    );
  }, [activeParcel, effectiveRollValuationZar, hasVerifiedRollValuation, proposedValuation, effectiveCycleYears]);

  // Current proposed value fallback
  const effectiveProposedValue = analysis ? (proposedValuation ?? analysis.fairMarketEstimateZar) : 0;

  // Custom rates recalculation for proposed value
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
  const cycleSavingsZar = annualSavingsZar * effectiveCycleYears;

  const section52Review = useMemo(() => {
    if (!analysis) return null;
    return evaluateSection52Review(analysis.currentRoll.marketValueZar, effectiveProposedValue);
  }, [analysis, effectiveProposedValue]);

  const section54Deadline = useMemo(
    () => evaluateSection54Deadline(decisionNoticeDate),
    [decisionNoticeDate]
  );

  const isGeneralWindowBlocked = pathway === 's50_general' && !rollWindow.isOpen;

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
        proposedValuationZar: proposedValuation ?? (analysis?.fairMarketEstimateZar ?? null),
        formType,
        selectedGrounds,
        motivationText,
        pathway,
        cycleYears: effectiveCycleYears,
        section78Triggers,
        decisionNoticeDate,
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

  const handleToggleS78Trigger = (code: Section78TriggerCode) => {
    setSection78Triggers((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const handleGeneratePacket = async () => {
    if (!analysis || !proposedRates) {
      toast({
        title: 'Certified Roll Valuation Required',
        description: 'Enter the certified GV2025 roll valuation for this live parcel before exporting an MPRA dossier.',
        variant: 'destructive',
      });
      return;
    }

    if (isGeneralWindowBlocked) {
      toast({
        title: 'GV2025 General Objection Window Closed',
        description: `General objections closed on ${rollWindow.roll.objectionCloseDate}. Switch to Section 78 (${rollWindow.roll.activeSupplementaryBatch}) or Section 54 Appeal Board.`,
        variant: 'destructive',
      });
      return;
    }

    if (!objectorForm.attemptSubmit()) {
      toast({
        title: 'Objector Particulars Incomplete',
        description: 'Complete all required MPRA Section 50 objector fields before exporting the statutory dossier.',
        variant: 'destructive',
      });
      return;
    }

    setIsGeneratingPdf(true);
    setPersistenceError(null);
    try {
      const payload: MpraObjectionPayload = {
        pathway,
        rollId: rollWindow.roll.rollId,
        cycleYears: effectiveCycleYears,
        section78Triggers: pathway === 's78_supplementary' ? section78Triggers : undefined,
        supplementaryRollBatch: pathway === 's78_supplementary' ? rollWindow.roll.activeSupplementaryBatch : undefined,
        decisionNoticeDate: pathway === 's54_appeal_board' && decisionNoticeDate ? decisionNoticeDate : undefined,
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
      const pathwayTag =
        pathway === 's78_supplementary'
          ? 'Section78-Review'
          : pathway === 's54_appeal_board'
            ? 'Section54-Appeal'
            : 'Section50-Objection';
      ValuationAppealService.downloadObjectionPdf(
        result.pdfBase64,
        result.filename || `MPRA-${pathwayTag}-Erf${activeParcel.erfNumber}.pdf`
      );

      toast({
        title: 'Statutory Dossier Saved & Ready',
        description: `Ref ${result.objectionNumber} synthesized for Erf ${activeParcel.erfNumber} (${result.summary.cycleYears}-year CoCT cycle).`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to synthesize statutory dossier.';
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
                MPRA Sections 50, 52, 54 &amp; 78 Valuation Appeals Console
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
              disabled={isGeneratingPdf || !objectorForm.isValid || !analysis || isGeneralWindowBlocked}
              className="flex items-center gap-1.5"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>{isGeneratingPdf ? 'Generating...' : 'Export Statutory PDF'}</span>
            </Button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        {/* Statutory Advisory & Roll Window Notice */}
        <div
          role="region"
          aria-label="Statutory Advisory"
          className="mb-6 flex items-start gap-3 rounded-xl border border-primary-500/25 bg-primary-500/5 p-4 text-sm text-surface-700 dark:border-primary-500/20 dark:bg-primary-500/10"
        >
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold text-primary-900 dark:text-primary-200">
              Statutory Local Government: Municipal Property Rates Act (MPRA Act 6 of 2004) — CoCT GV2025 Roll Registry
            </p>
            <p className="text-xs leading-relaxed text-surface-600 dark:text-surface-400">
              City of Cape Town GV2025 (valuation date {rollWindow.roll.valuationDate}, billing start {rollWindow.roll.billingStartDate}) general objections under Section 50(1)(c) closed on{' '}
              <strong className="font-semibold text-surface-900">{rollWindow.roll.objectionCloseDate}</strong>.
              {!rollWindow.isOpen
                ? ` Post-deadline owners are routed to Section 78 Supplementary Valuation Reviews (${rollWindow.roll.activeSupplementaryBatch} via ${COCT_REVALUATION_REGISTER_EMAIL}) or Section 54 Valuation Appeal Board appeals within 30 days of a Municipal Valuer decision notice.`
                : ' General roll objection window is currently open for Section 50(1)(c) Form A and Form B filings.'}
            </p>
          </div>
        </div>

        {/* Statutory Pathway Selector */}
        <section
          aria-labelledby="pathway-selector-heading"
          className="mb-6 rounded-2xl border border-surface-200 bg-surface-100/60 p-4 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 id="pathway-selector-heading" className="text-sm font-semibold text-surface-800">
              Select Active MPRA Statutory Pathway
            </h2>
            <span className="text-xs font-mono text-surface-600">
              Active Supplementary Batch: {rollWindow.roll.activeSupplementaryBatch}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
            <button
              type="button"
              onClick={() => setPathway('s78_supplementary')}
              className={`rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                pathway === 's78_supplementary'
                  ? 'border-primary-500 bg-primary-500/10 text-primary-700 dark:text-primary-300'
                  : 'border-surface-200 bg-surface-50 text-surface-700 hover:bg-surface-200/50'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-bold">
                <span>Section 78 Supplementary Review</span>
                <span className="rounded-full bg-state-success-bg px-2 py-0.5 text-[10px] text-state-success">
                  OPEN
                </span>
              </div>
              <p className="mt-1 text-[11px] text-surface-600 dark:text-surface-400">
                Active post-deadline remedy ({rollWindow.roll.activeSupplementaryBatch}) via CoCT Revaluation Register.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setPathway('s54_appeal_board')}
              className={`rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                pathway === 's54_appeal_board'
                  ? 'border-primary-500 bg-primary-500/10 text-primary-700 dark:text-primary-300'
                  : 'border-surface-200 bg-surface-50 text-surface-700 hover:bg-surface-200/50'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-bold">
                <span>Section 54 Valuation Appeal Board</span>
                <span className="rounded-full bg-primary-500/15 px-2 py-0.5 text-[10px] text-primary-700 dark:text-primary-300">
                  30-DAY WINDOW
                </span>
              </div>
              <p className="mt-1 text-[11px] text-surface-600 dark:text-surface-400">
                Appeal an unsatisfactory Municipal Valuer objection decision within 30 days.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setPathway('s50_general')}
              className={`rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                pathway === 's50_general'
                  ? 'border-primary-500 bg-primary-500/10 text-primary-700 dark:text-primary-300'
                  : 'border-surface-200 bg-surface-50 text-surface-700 hover:bg-surface-200/50'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-bold">
                <span>Section 50(1)(c) General Roll</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] ${
                    rollWindow.isOpen
                      ? 'bg-state-success-bg text-state-success'
                      : 'bg-state-error-bg text-state-error'
                  }`}
                >
                  {rollWindow.isOpen ? 'OPEN' : `CLOSED ${rollWindow.roll.objectionCloseDate}`}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-surface-600 dark:text-surface-400">
                General valuation roll inspection window Form A / Form B objections.
              </p>
            </button>
          </div>
        </section>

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

        {analysis && proposedRates && (
        <>
        {/* Top Metric Cards: Anomaly Score, GV2022 vs GV2025, Savings */}
        <section aria-label="Key Valuation Metrics" className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {/* Anomaly Severity Gauge */}
          <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-surface-600">
              <span>Anomaly Severity</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  analysis.appealViability === 'HIGH'
                    ? 'bg-state-error/15 text-state-error'
                    : 'bg-state-warning/15 text-state-warning'
                }`}
              >
                {analysis.appealViability} VIABILITY
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-3xl font-extrabold tracking-tight text-surface-900">
                {analysis.anomalyScore}
              </span>
              <span className="text-xs text-surface-600">/ 100 Index</span>
            </div>
            <p className="mt-2 text-xs text-surface-600 dark:text-surface-400">
              +{analysis.relativeAnomalyDelta}% above suburb median trend ({analysis.suburbMedianPercentageChange}% baseline).
            </p>
          </div>

          {/* GV2022 Historical Baseline */}
          <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-surface-600">
              <span>GV2022 Certified Roll</span>
              <Calendar className="h-3.5 w-3.5 text-surface-400" aria-hidden="true" />
            </div>
            <div className="mt-2 text-2xl font-bold tracking-tight text-surface-900">
              R {analysis.previousRoll.marketValueZar.toLocaleString('en-ZA')}
            </div>
            <p className="mt-2 text-xs text-surface-600 dark:text-surface-400">
              Monthly Rates: R {analysis.previousRoll.monthlyRatesZar.toLocaleString('en-ZA')} / mo
            </p>
          </div>

          {/* GV2025 Current Roll */}
          <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-surface-600">
              <span>GV2025 Current Roll</span>
              <span className="font-semibold text-state-error">+{analysis.percentageChange}% Spike</span>
            </div>
            <div className="mt-2 text-2xl font-bold tracking-tight text-surface-900">
              R {analysis.currentRoll.marketValueZar.toLocaleString('en-ZA')}
            </div>
            <p className="mt-2 text-xs text-surface-600 dark:text-surface-400">
              Monthly Rates: R {analysis.currentRoll.monthlyRatesZar.toLocaleString('en-ZA')} / mo
            </p>
          </div>

          {/* CoCT 3-Year Valuation Cycle Savings (4-Year MPRA Cap) */}
          <div className="rounded-2xl border border-primary-500/30 bg-primary-500/5 p-4 shadow-sm dark:border-primary-500/20 dark:bg-primary-500/10">
            <div className="flex items-center justify-between text-xs text-primary-700 dark:text-primary-300">
              <span>{effectiveCycleYears}-Year Cycle Relief</span>
              <DollarSign className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            </div>
            <div className="mt-2 text-2xl font-extrabold tracking-tight text-primary-700 dark:text-primary-300">
              R {cycleSavingsZar.toLocaleString('en-ZA')}
            </div>
            <p className="mt-2 text-xs text-surface-600 dark:text-surface-400">
              R {monthlySavingsZar.toLocaleString('en-ZA')} / mo ({effectiveCycleYears}-Yr CoCT Cycle; max 4 yrs per MPRA s32(1)(b)(i))
            </p>
          </div>
        </section>

        {/* Section 52 Compulsory Valuation Appeal Board Review Alert (>10% adjustment) */}
        {section52Review?.triggered && (
          <section
            role="status"
            aria-label="MPRA Section 52 Compulsory Valuation Appeal Board Review"
            className="mb-6 rounded-2xl border border-state-warning-border bg-state-warning-bg p-5 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-state-warning">
                <ShieldAlert className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>MPRA Section 52 Compulsory Valuation Appeal Board Review Triggered</span>
              </div>
              <span className="rounded-full border border-state-warning-border px-2.5 py-0.5 font-mono text-xs font-bold text-state-warning">
                {section52Review.adjustmentPercent.toFixed(1)}% Adjustment (&gt;10% Threshold)
              </span>
            </div>
            <p className="text-xs leading-relaxed text-surface-700">
              {section52Review.summary}
            </p>
            <ol className="list-decimal pl-5 space-y-1 text-xs text-surface-700">
              {section52Review.checklist.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </section>
        )}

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

            {/* Pathway-Specific Statutory Grounds / Triggers */}
            {pathway === 's78_supplementary' ? (
              <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-5 shadow-sm space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 id="objection-grounds-heading" className="text-base font-semibold text-surface-900">
                    MPRA Section 78(1) Supplementary Valuation Triggers ({rollWindow.roll.activeSupplementaryBatch})
                  </h2>
                  <span className="text-xs text-surface-600">Select applicable s78(1) triggers</span>
                </div>
                <p className="text-xs text-surface-600 dark:text-surface-400">
                  Under MPRA Section 78(1), a property owner may request a supplementary valuation outside the general roll objection period when a statutory trigger applies.
                </p>

                <div className="space-y-3">
                  {MPRA_SECTION_78_TRIGGERS.map((trigger) => {
                    const isChecked = section78Triggers.includes(trigger.code);
                    const inputId = `${decisionNoticeDateInputId}-s78-${trigger.code}`;
                    return (
                      <label
                        key={trigger.code}
                        htmlFor={inputId}
                        className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-colors focus-within:ring-2 focus-within:ring-focus-ring ${
                          isChecked
                            ? 'border-primary-500/40 bg-primary-500/5 dark:border-primary-500/30 dark:bg-primary-500/10'
                            : 'border-surface-200 bg-surface-50 hover:bg-surface-200/50'
                        }`}
                      >
                        <input
                          id={inputId}
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => handleToggleS78Trigger(trigger.code)}
                          className="mt-1 h-4 w-4 rounded border-border-control text-primary-600 focus:ring-focus-ring"
                        />
                        <div className="flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-surface-900">
                              {trigger.label}
                            </span>
                            <span className="rounded bg-surface-200 px-1.5 py-0.5 text-[10px] font-mono text-surface-600">
                              {trigger.statutoryRef}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-surface-600 dark:text-surface-400">
                            {trigger.description}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>

                <div className="rounded-xl border border-primary-500/30 bg-primary-500/5 p-3.5 text-xs space-y-1">
                  <div className="flex items-center gap-1.5 font-semibold text-primary-800 dark:text-primary-200">
                    <Mail className="h-4 w-4" aria-hidden="true" />
                    <span>CoCT Revaluation Register Handoff ({rollWindow.roll.activeSupplementaryBatch})</span>
                  </div>
                  <p className="text-surface-700">
                    Submit your generated Section 78 dossier and deeds evidence directly to the City of Cape Town Valuations Directorate at{' '}
                    <a
                      href={`mailto:${COCT_REVALUATION_REGISTER_EMAIL}`}
                      className="font-mono font-semibold text-primary-600 dark:text-primary-400 underline"
                    >
                      {COCT_REVALUATION_REGISTER_EMAIL}
                    </a>.
                  </p>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-5 shadow-sm">
                <div className="flex items-center justify-between">
                  <h2 id="objection-grounds-heading" className="text-base font-semibold text-surface-900">
                    {pathway === 's54_appeal_board'
                      ? 'MPRA Section 54 Valuation Appeal Board Grounds (Read with Section 50(1)(c))'
                      : 'Statutory Grounds for Objection (MPRA Section 50(1)(c))'}
                  </h2>
                  <span className="text-xs text-surface-600">Select applicable grounds</span>
                </div>
                <p className="mt-1 text-xs text-surface-600 dark:text-surface-400">
                  Pursuant to Section 50(1)(c) of the Municipal Property Rates Act (Act 6 of 2004), objections and appeals must be formulated on recognized legal grounds.
                </p>

                {pathway === 's54_appeal_board' && (
                  <div className="mt-4 rounded-xl border border-surface-200 bg-surface-50 p-4 space-y-2.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-surface-900">
                      <Clock className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                      <span>Section 54 Statutory 30-Day Appeal Window</span>
                    </div>
                    <div className="max-w-xs">
                      <label htmlFor={decisionNoticeDateInputId} className="block text-xs font-medium text-surface-700 mb-1">
                        Municipal Valuer Decision Notice Date
                      </label>
                      <input
                        id={decisionNoticeDateInputId}
                        type="date"
                        value={decisionNoticeDate}
                        onChange={(e) => setDecisionNoticeDate(e.target.value)}
                        className="w-full rounded-xl border border-border-control bg-elevated px-3 py-2 text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      />
                    </div>
                    <div
                      role={section54Deadline.isExpired ? 'alert' : 'status'}
                      className={`rounded-lg border p-2.5 text-xs ${
                        section54Deadline.isExpired
                          ? 'border-state-error-border bg-state-error-bg text-state-error'
                          : section54Deadline.isValidDate
                            ? 'border-state-success-border bg-state-success-bg text-state-success'
                            : 'border-surface-200 bg-surface-100/60 text-surface-600'
                      }`}
                    >
                      {section54Deadline.statusMessage}
                    </div>
                  </div>
                )}

                <div className="mt-4 space-y-3">
                  {analysis.statutoryGrounds.map((ground) => {
                    const isChecked = selectedGrounds.includes(ground.code);
                    const inputId = `${decisionNoticeDateInputId}-ground-${ground.code}`;
                    return (
                      <label
                        key={ground.code}
                        htmlFor={inputId}
                        className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-colors focus-within:ring-2 focus-within:ring-focus-ring ${
                          isChecked
                            ? 'border-primary-500/40 bg-primary-500/5 dark:border-primary-500/30 dark:bg-primary-500/10'
                            : 'border-surface-200 bg-surface-50 hover:bg-surface-200/50'
                        }`}
                      >
                        <input
                          id={inputId}
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => handleToggleGround(ground.code)}
                          className="mt-1 h-4 w-4 rounded border-border-control text-primary-600 focus:ring-focus-ring"
                        />
                        <div className="flex-1">
                          <div className="flex items-center justify-between gap-2">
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
            )}

            {/* Comparable Sales Evidence Schedule */}
            <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-5 shadow-sm">
              <h2 id="verified-comparable-sales-heading" className="text-base font-semibold text-surface-900">
                Verified Comparable Market Sales Schedule
              </h2>
              <p className="mt-1 text-xs text-surface-600 dark:text-surface-400">
                Arm&apos;s length deeds registry transfers within 1.2km radius substantiating fair market value.
              </p>

              <Table
                aria-labelledby="verified-comparable-sales-heading"
                wrapperClassName="mt-4"
                className="w-full text-left text-xs text-surface-700"
              >
                <thead className="border-b border-surface-200 bg-surface-200/40 text-[11px] uppercase tracking-wider text-surface-600">
                  <tr>
                    <TableHead className="h-auto px-0 py-2.5 pl-3 font-bold text-inherit">Erf & Address</TableHead>
                    <TableHead className="h-auto px-0 py-2.5 font-bold text-inherit">Date</TableHead>
                    <TableHead className="h-auto px-0 py-2.5 font-bold text-inherit">Sale Price</TableHead>
                    <TableHead className="h-auto px-0 py-2.5 font-bold text-inherit">Rate / m²</TableHead>
                    <TableHead className="h-auto px-0 py-2.5 pr-3 font-bold text-inherit">Distance</TableHead>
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
              </Table>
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
                      <span>{effectiveCycleYears}-Year CoCT Valuation Cycle Savings:</span>
                      <span>R {cycleSavingsZar.toLocaleString('en-ZA')}</span>
                    </div>
                    <div className="pt-2 flex flex-wrap gap-1.5">
                      {[COCT_DEFAULT_CYCLE_YEARS, MPRA_MAX_METRO_CYCLE_YEARS].map((yrs) => (
                        <button
                          key={yrs}
                          type="button"
                          onClick={() => setCycleYears(yrs)}
                          className={`min-h-6 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors ${
                            effectiveCycleYears === yrs
                              ? 'border-primary-500 bg-primary-600 text-surface-50'
                              : 'border-surface-200 bg-surface-50 text-surface-700 hover:bg-surface-200/50'
                          }`}
                        >
                          {yrs === 3 ? '3-Year CoCT Cycle (Default)' : '4-Year Cap (MPRA s32(1)(b)(i))'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* MPRA Form Selection & Generation Drawer */}
            <div className="rounded-2xl border border-surface-200 bg-surface-100/60 p-5 shadow-sm">
              <h2 className="text-base font-semibold text-surface-900">
                Statutory Dossier Synthesis &amp; Export
              </h2>
              <p className="mt-1 text-xs text-surface-600 dark:text-surface-400">
                Generates a City of Cape Town MPRA Section 50(1)(c), Section 78, or Section 54 dossier with comparable sales and plain objector/agent declaration.
              </p>

              <div className="mt-4 space-y-3">
                {isGeneralWindowBlocked && (
                  <div
                    role="alert"
                    className="rounded-xl border border-state-error-border bg-state-error-bg p-3.5 text-xs space-y-2"
                  >
                    <p className="font-bold text-state-error">
                      GV2025 General Roll Objection Blocked (Window Closed {rollWindow.roll.objectionCloseDate})
                    </p>
                    <p className="text-surface-700">
                      General Form A and Form B objection exports are disabled after 30 April 2026. Switch to Section 78 ({rollWindow.roll.activeSupplementaryBatch}) or Section 54 Valuation Appeal Board.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="primary"
                        onClick={() => setPathway('s78_supplementary')}
                      >
                        Use Section 78 ({rollWindow.roll.activeSupplementaryBatch})
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setPathway('s54_appeal_board')}
                      >
                        Use Section 54 Appeal Board
                      </Button>
                    </div>
                  </div>
                )}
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
                    className="w-full rounded-xl border border-border-control bg-surface-50 p-2.5 text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>

                {/* Objector Particulars Form Section */}
                <ObjectorParticularsFieldset form={objectorForm} density="standard" />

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
                    disabled={isGeneratingPdf || !objectorForm.isValid || !analysis || isGeneralWindowBlocked}
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {isGeneratingPdf
                        ? 'Synthesizing Dossier...'
                        : pathway === 's78_supplementary'
                          ? `Download Section 78 Review Packet (${rollWindow.roll.activeSupplementaryBatch})`
                          : pathway === 's54_appeal_board'
                            ? 'Download Section 54 Appeal Board Packet (PDF)'
                            : 'Download Section 50 Objection Packet (PDF)'}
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
