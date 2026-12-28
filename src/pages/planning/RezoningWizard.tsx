/**
 * ============================================================
 * FILE: src/pages/planning/RezoningWizard.tsx
 * PURPOSE:
 *   Statutory Planning & Land Use Pre-Application Wizard for Cape Town parcels.
 *   Resolves live and fixture parcels via `useResolvedStatutoryParcel`, runs live
 *   HPOZ heritage and environmental hazard overlay screening, evaluates all 12
 *   DMS 2015 zones and 6 envelope dimensions through PermitWise domain engines
 *   (`DepartureDeltaService`, `ConsentPrerequisiteService`, `StatutoryHardBlockerService`),
 *   persists versioned dossiers with verified provenance, drafts PII-scrubbed
 *   Section 99 motivations, and exports structured LUM01 Pre-Application Packs.
 *
 * RESPONSIBILITIES:
 *   - Step 1: Baseline Cadastre, 12-Zone DMS 2015 Selector & Live Overlay Screening.
 *   - Step 2: MPBL Section 42 Pathway Selector & 6-Dimension Envelope Inputs.
 *   - Step 3: 6-Dimension Departure Deltas, Prerequisite Checklists & Hard Blocker Gate.
 *   - Step 4: SPLUMA 2013 Section 7 Evaluation (5 core planning principles).
 *   - Step 5: PII-Scrubbed AI Section 99 Motivation Drafting & LUM01 Pack Export.
 *   - Persistence: Save/resume versioned `WizardState` via `/api/projects/:projectId/statutory-dossiers`
 *     with verified `heritageSource` and `environmentalSource` provenance.
 *
 * ARCHITECTURE ROLE:
 *   Dedicated statutory workflow mounted under /app/planning/wizard.
 * ============================================================
 */

import React, { useState, useEffect, useContext, useId, useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router';
import {
  Compass,
  Building,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  Sparkles,
  Scale,
  Save,
  Download,
  FolderOpen,
  ShieldAlert,
  FileCheck2,
  RefreshCw,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import {
  calculateStatutoryBulk,
  type StatutoryBulkEnvelope,
} from '@/services/ZoningEnvelopeMassingService';
import { geminiService } from '@/services/geminiService';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useResolvedStatutoryParcel } from '@/hooks/useResolvedStatutoryParcel';
import { useProjects } from '@/hooks/useProjects';
import { WorkspaceContext } from '@/contexts/WorkspaceContext';
import {
  getStatutoryDossier,
  listStatutoryDossiers,
  saveStatutoryDossier,
} from '@/services/statutoryDossierClient';
import type {
  StatutoryDossierRecord,
  StatutoryHeritageSource,
  StatutoryParcelSource,
} from '@/types/statutoryDossier';
import type { HeritageStatusResult } from '@/services/planning/HeritageService';
import type { EnvironmentalHazardResult } from '@/types/environmentalHazard';
import { downloadPdfBytes } from '@/utils/blobDownload';
import {
  MPBL_APPLICATION_PATHWAYS,
  WIZARD_STATUTORY_SAFE_HARBOR_DISCLAIMER,
  buildDeterministicMotivationDraft,
  buildLum01PdfOptions,
  buildScrubbedMotivationPrompt,
  evaluateWizardPermitWise,
  formatSelectedPathwaysSummary,
  getDmsZoneOptions,
  runWizardOverlayScreening,
  type MpblApplicationPathway,
} from './rezoningWizardEngine';

export type { MpblApplicationPathway };

export interface WizardState {
  erfNumber: string;
  parcelId: string;
  suburb: string;
  extentM2: number;
  currentZoning: string;
  proposedZoning: string;
  applicationPathways?: MpblApplicationPathway[];
  proposedLandUseIntent?: string;
  expectedUnits?: number;
  proposedCoveragePercent: number;
  proposedHeightMeters: number;
  proposedFar: number;
  proposedParkingBays: number;
  streetSetbackMeters: number;
  commonBoundarySetbackMeters: number;
  coordinates: [number, number];
  parcelProvenance: StatutoryParcelSource;
  heritageSource?: StatutoryHeritageSource | null;
  environmentalSource?: string | null;
  heritageScreening?: HeritageStatusResult | null;
  environmentalScreening?: EnvironmentalHazardResult | null;
  splumaAlignment: {
    spatialJustice: string;
    sustainability: string;
    efficiency: string;
    resilience: string;
    goodAdministration: string;
  };
  aiDraftedMotivation?: string;
}

export const REZONING_STATUTORY_DISCLAIMER = WIZARD_STATUTORY_SAFE_HARBOR_DISCLAIMER;

const DEFAULT_PATHWAYS: MpblApplicationPathway[] = ['rezoning', 'permanent_departure'];

export function compileRezoningSummaryText(
  state: Pick<
    WizardState,
    | 'erfNumber'
    | 'suburb'
    | 'extentM2'
    | 'currentZoning'
    | 'proposedZoning'
    | 'proposedCoveragePercent'
    | 'proposedHeightMeters'
    | 'commonBoundarySetbackMeters'
    | 'splumaAlignment'
    | 'aiDraftedMotivation'
  > &
    Partial<
      Pick<
        WizardState,
        | 'applicationPathways'
        | 'proposedFar'
        | 'proposedParkingBays'
        | 'streetSetbackMeters'
      >
    >,
  currentBulk: StatutoryBulkEnvelope,
  proposedBulk: StatutoryBulkEnvelope,
): string {
  const heightDeparture = state.proposedHeightMeters > currentBulk.maxPermissibleHeightMeters;
  const coverageDeparture = state.proposedCoveragePercent > currentBulk.maxCoveragePercent;
  const setbackDeparture = state.commonBoundarySetbackMeters < 3.0;
  const pathwaySummary = formatSelectedPathwaysSummary(
    state.applicationPathways?.length ? state.applicationPathways : DEFAULT_PATHWAYS
  );

  const lines = [
    'CAPEWISE STATUTORY PLANNING — LUM01 PRE-APPLICATION & DEPARTURE SUMMARY (ADVISORY)',
    '==================================================================================',
    '',
    '1. PARCEL BASELINE',
    `   Erf Number:      ${state.erfNumber}`,
    `   Suburb:          ${state.suburb}`,
    `   Site Extent:     ${state.extentM2} m²`,
    `   Current Zoning:  ${state.currentZoning}`,
    `   Current Rights:  Max Height ${currentBulk.maxPermissibleHeightMeters}m | Max Coverage ${currentBulk.maxCoveragePercent}% | Floor Factor ${currentBulk.floorFactor}`,
    `   MPBL Pathways:   ${pathwaySummary}`,
    '',
    '2. PROPOSED RIGHTS & 6-DIMENSION DEPARTURE SCHEDULE',
    `   Proposed Zoning: ${state.proposedZoning} (Ref Height ${proposedBulk.maxPermissibleHeightMeters}m | Ref Coverage ${proposedBulk.maxCoveragePercent}% | Ref FAR ${proposedBulk.floorFactor})`,
    `   Height:          ${state.proposedHeightMeters}m (${heightDeparture ? `Departure Required: +${(state.proposedHeightMeters - currentBulk.maxPermissibleHeightMeters).toFixed(1)}m` : 'Within Permitted Envelope'})`,
    `   Floor Factor:    ${state.proposedFar ?? currentBulk.floorFactor}`,
    `   Coverage:        ${state.proposedCoveragePercent}% (${coverageDeparture ? `Departure Required: +${state.proposedCoveragePercent - currentBulk.maxCoveragePercent}%` : 'Within Permitted Envelope'})`,
    `   Street Setback:  ${state.streetSetbackMeters ?? 3.5}m`,
    `   Common Setback:  ${state.commonBoundarySetbackMeters}m (${setbackDeparture ? 'Departure Required (< 3.0m)' : 'Compliant'})`,
    `   Parking Bays:    ${state.proposedParkingBays ?? 0}`,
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
      : `Proposed MPBL Section 42 application for Erf ${state.erfNumber}, ${state.suburb} (${state.currentZoning} to ${state.proposedZoning}) with proposed height ${state.proposedHeightMeters}m, coverage ${state.proposedCoveragePercent}%, and common boundary setback ${state.commonBoundarySetbackMeters}m.`,
    '',
    REZONING_STATUTORY_DISCLAIMER,
    '',
  ];

  return lines.join('\n');
}

function normalizeHydratedPayload(
  prev: WizardState,
  payload: Partial<WizardState>,
  fallbackRecord: {
    parcelId: string;
    erfNumber: string;
    provenance?: {
      parcelSource?: StatutoryParcelSource;
      heritageSource?: StatutoryHeritageSource | null;
      environmentalSource?: string | null;
    };
  }
): WizardState {
  const pathways =
    Array.isArray(payload.applicationPathways) && payload.applicationPathways.length > 0
      ? payload.applicationPathways
      : prev.applicationPathways;

  return {
    ...prev,
    ...payload,
    parcelId: payload.parcelId || fallbackRecord.parcelId,
    erfNumber: payload.erfNumber || fallbackRecord.erfNumber,
    applicationPathways: pathways,
    proposedLandUseIntent: payload.proposedLandUseIntent ?? prev.proposedLandUseIntent,
    expectedUnits:
      typeof payload.expectedUnits === 'number' && Number.isFinite(payload.expectedUnits)
        ? payload.expectedUnits
        : prev.expectedUnits,
    parcelProvenance: fallbackRecord.provenance?.parcelSource ?? payload.parcelProvenance ?? prev.parcelProvenance,
    heritageSource:
      fallbackRecord.provenance?.heritageSource ?? payload.heritageSource ?? prev.heritageSource,
    environmentalSource:
      fallbackRecord.provenance?.environmentalSource ??
      payload.environmentalSource ??
      prev.environmentalSource,
  };
}

export const RezoningWizard: React.FC = () => {
  useRouteMeta({ title: 'Rezoning & LUM01 Wizard — CapeWise GIS' });
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const workspace = useContext(WorkspaceContext);
  const { projects } = useProjects();

  const projectSelectId = useId();
  const savedDraftSelectId = useId();
  const dmsZoneOptions = useMemo(() => getDmsZoneOptions(), []);

  const urlProjectId = searchParams.get('projectId')?.trim() || '';
  const urlDossierId = searchParams.get('dossierId')?.trim() || '';

  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    urlProjectId || workspace?.activeProject?.id || 'proj-default-workspace'
  );
  const [savedDossierId, setSavedDossierId] = useState<string | null>(urlDossierId || null);
  const [savedVersion, setSavedVersion] = useState<number>(1);
  const [savedDrafts, setSavedDrafts] = useState<StatutoryDossierRecord<WizardState>[]>([]);
  const [currentStep, setCurrentStep] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(false);
  const [isScreeningOverlays, setIsScreeningOverlays] = useState<boolean>(false);
  const [overlayError, setOverlayError] = useState<string | null>(null);
  const [isPersisting, setIsPersisting] = useState<boolean>(false);
  const [persistenceError, setPersistenceError] = useState<string | null>(null);

  const [state, setState] = useState<WizardState>({
    erfNumber: '2415',
    parcelId: 'erf-2415',
    suburb: 'Claremont',
    extentM2: 650,
    currentZoning: 'SR1',
    proposedZoning: 'GR2',
    applicationPathways: DEFAULT_PATHWAYS,
    proposedLandUseIntent: 'Flats',
    expectedUnits: 4,
    proposedCoveragePercent: 60,
    proposedHeightMeters: 12.0,
    proposedFar: 1.0,
    proposedParkingBays: 4,
    streetSetbackMeters: 3.5,
    commonBoundarySetbackMeters: 1.5,
    coordinates: [18.4654, -33.9806],
    parcelProvenance: 'DEMO_FIXTURE_CADASTRE',
    heritageSource: null,
    environmentalSource: null,
    heritageScreening: null,
    environmentalScreening: null,
    splumaAlignment: {
      spatialJustice: 'Infill residential units near public transit corridor promote spatial equity.',
      sustainability: 'Higher density reduces urban sprawl onto agricultural fringe land.',
      efficiency: 'Optimizes existing municipal water, sewage, and electrical feeder lines.',
      resilience: 'Compact building envelope incorporates permeable surfaces and solar orientation.',
      goodAdministration: 'Complies with procedural notice requirements under MPBL Section 82.',
    },
  });

  useEffect(() => {
    if (!urlProjectId && workspace?.activeProject?.id) {
      setSelectedProjectId(workspace.activeProject.id);
    }
  }, [urlProjectId, workspace?.activeProject?.id]);

  const executeOverlayScreening = useCallback(
    async (parcelId: string, coordinates: [number, number]) => {
      setIsScreeningOverlays(true);
      setOverlayError(null);
      try {
        const screening = await runWizardOverlayScreening(parcelId, coordinates);
        if (!screening.coordinatesValid) {
          setOverlayError(screening.coordinateError);
        }
        setState((prev) => ({
          ...prev,
          heritageScreening: screening.heritage,
          environmentalScreening: screening.environmental,
          heritageSource: screening.heritageSource,
          environmentalSource: screening.environmentalSource,
        }));
      } catch (err: unknown) {
        const msg =
          err instanceof Error ? err.message : 'Unable to complete live overlay screening.';
        setOverlayError(msg);
      } finally {
        setIsScreeningOverlays(false);
      }
    },
    []
  );

  // Run initial overlay screening for the default parcel when no saved dossier is being hydrated
  useEffect(() => {
    if (urlProjectId && urlDossierId) return;
    void executeOverlayScreening('erf-2415', [18.4654, -33.9806]);
  }, [executeOverlayScreening, urlProjectId, urlDossierId]);

  const {
    isLoading: isLookingUpErf,
    error: parcelError,
    resolveErf,
  } = useResolvedStatutoryParcel({
    defaultErf: '2415',
    autoResolveDefault: false,
    onResolved: async (resolved) => {
      const normalizedZone = dmsZoneOptions.some((z) => z.code === resolved.zoningCode)
        ? resolved.zoningCode
        : null;
      setState((prev) => ({
        ...prev,
        erfNumber: resolved.erfNumber,
        parcelId: resolved.parcelId,
        suburb: resolved.suburb || prev.suburb,
        extentM2: resolved.extentM2 ?? prev.extentM2,
        currentZoning: normalizedZone || prev.currentZoning,
        coordinates: resolved.coordinates,
        parcelProvenance: resolved.provenance,
      }));
      await executeOverlayScreening(resolved.parcelId, resolved.coordinates);
    },
    toasts: {
      success: (resolved) => ({
        title: 'Cadastral Erf Resolved & Screened',
        description: `Resolved Erf ${resolved.erfNumber} in ${resolved.suburb} and executed HPOZ and environmental overlay checks.`,
      }),
      notFound: (query) => ({
        title: 'Erf Not Found',
        description: `No parcel matching Erf '${query}' with valid EPSG:4326 geometry was found.`,
      }),
      error: (msg) => ({
        title: 'Erf Lookup Failed',
        description: msg,
      }),
    },
  });

  // Load saved rezoning drafts for the selected project
  useEffect(() => {
    if (!selectedProjectId) return;
    let cancelled = false;
    (async () => {
      try {
        const list = await listStatutoryDossiers(selectedProjectId, { dossierType: 'rezoning' });
        if (!cancelled) {
          setSavedDrafts(list as unknown as StatutoryDossierRecord<WizardState>[]);
        }
      } catch {
        if (!cancelled) setSavedDrafts([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedProjectId]);

  // Hydrate saved rezoning dossier from ?projectId=...&dossierId=...
  useEffect(() => {
    if (!urlProjectId || !urlDossierId) return;
    let cancelled = false;
    (async () => {
      try {
        const record = await getStatutoryDossier<WizardState>(urlProjectId, urlDossierId);
        if (cancelled) return;
        setSelectedProjectId(record.projectId);
        setSavedDossierId(record.id);
        setSavedVersion(record.version);
        if (record.payload) {
          setState((prev) => normalizeHydratedPayload(prev, record.payload, record));
        }
      } catch (err: unknown) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Unable to hydrate saved rezoning dossier.';
        setPersistenceError(msg);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [urlProjectId, urlDossierId]);

  const currentBulk = useMemo(
    () =>
      calculateStatutoryBulk({
        parcelAreaM2: Math.max(state.extentM2, 10),
        zoningCode: state.currentZoning,
      }),
    [state.extentM2, state.currentZoning]
  );

  const activePathways = state.applicationPathways?.length
    ? state.applicationPathways
    : DEFAULT_PATHWAYS;
  const activeUseIntent = state.proposedLandUseIntent ?? 'Flats';
  const activeExpectedUnits = state.expectedUnits ?? 4;

  const permitWiseEval = useMemo(
    () =>
      evaluateWizardPermitWise({
        erfNumber: state.erfNumber,
        parcelId: state.parcelId,
        suburb: state.suburb,
        extentM2: state.extentM2,
        currentZoning: state.currentZoning,
        proposedZoning: state.proposedZoning,
        applicationPathways: activePathways,
        proposedLandUseIntent: activeUseIntent,
        expectedUnits: activeExpectedUnits,
        proposedCoveragePercent: state.proposedCoveragePercent,
        proposedHeightMeters: state.proposedHeightMeters,
        proposedFar: state.proposedFar,
        proposedParkingBays: state.proposedParkingBays,
        streetSetbackMeters: state.streetSetbackMeters,
        commonBoundarySetbackMeters: state.commonBoundarySetbackMeters,
        coordinates: state.coordinates,
        parcelProvenance: state.parcelProvenance,
        heritageScreening: state.heritageScreening,
        environmentalScreening: state.environmentalScreening,
      }),
    [state, activePathways, activeUseIntent, activeExpectedUnits]
  );

  const handleErfLookup = async () => {
    if (!state.erfNumber.trim()) return;
    await resolveErf(state.erfNumber.trim());
  };

  const toggleApplicationPathway = (pathwayId: MpblApplicationPathway) => {
    setState((prev) => {
      const current = prev.applicationPathways?.length ? prev.applicationPathways : DEFAULT_PATHWAYS;
      const exists = current.includes(pathwayId);
      if (exists && current.length === 1) {
        return prev; // Retain at least one active MPBL Section 42 pathway
      }
      const next = exists
        ? current.filter((id) => id !== pathwayId)
        : [...current, pathwayId];
      return { ...prev, applicationPathways: next };
    });
  };

  const handleResumeDraft = (dossierId: string) => {
    const match = savedDrafts.find((d) => d.id === dossierId);
    if (!match) return;
    setSavedDossierId(match.id);
    setSavedVersion(match.version);
    setPersistenceError(null);
    if (match.payload) {
      setState((prev) => normalizeHydratedPayload(prev, match.payload, match));
    }
    toast({
      title: 'Planning Draft Restored',
      description: `Loaded "${match.title}" (v${match.version}).`,
    });
  };

  const persistWizardState = async (): Promise<StatutoryDossierRecord<WizardState>> => {
    let activeHeritageSource: StatutoryHeritageSource | null =
      state.heritageSource ??
      (state.heritageScreening
        ? state.heritageScreening.dataSource === 'cct-odp-split3-live'
          ? 'cct-odp-split3-live'
          : 'cct-hpoz-static-seed'
        : null);
    let activeEnvironmentalSource: string | null = state.environmentalSource;
    let payloadToSave: WizardState = state;

    // Ensure overlay screening has run before persisting if coordinates are valid
    if (!activeHeritageSource || !activeEnvironmentalSource) {
      const screening = await runWizardOverlayScreening(state.parcelId, state.coordinates);
      if (screening.coordinatesValid) {
        activeHeritageSource = screening.heritageSource;
        activeEnvironmentalSource = screening.environmentalSource;
        payloadToSave = {
          ...state,
          heritageScreening: screening.heritage,
          environmentalScreening: screening.environmental,
          heritageSource: activeHeritageSource,
          environmentalSource: activeEnvironmentalSource,
        };
        setState(payloadToSave);
      }
    }

    const retrievedAt =
      payloadToSave.heritageScreening?.retrievedAt ||
      payloadToSave.environmentalScreening?.evaluatedAt ||
      new Date().toISOString();

    const saved = await saveStatutoryDossier<WizardState>(selectedProjectId, {
      dossierId: savedDossierId,
      dossierType: 'rezoning',
      erfNumber: payloadToSave.erfNumber.trim() || 'Unknown',
      parcelId: payloadToSave.parcelId || `erf-${payloadToSave.erfNumber.trim()}`,
      suburb: payloadToSave.suburb.trim() || 'Cape Town',
      title: `LUM01 ${payloadToSave.currentZoning} to ${payloadToSave.proposedZoning} — Erf ${payloadToSave.erfNumber}`,
      provenance: {
        parcelSource: payloadToSave.parcelProvenance,
        heritageSource: activeHeritageSource,
        environmentalSource: activeEnvironmentalSource,
        datasetId:
          payloadToSave.heritageScreening?.datasetId ||
          (payloadToSave.parcelProvenance === 'live-cadastre'
            ? 'cct-property-featureserver'
            : 'capewise-demo-cadastre'),
        retrievedAt,
      },
      payload: payloadToSave,
    });
    setSavedDossierId(saved.id);
    setSavedVersion(saved.version);
    setSavedDrafts((prev) => [saved, ...prev.filter((d) => d.id !== saved.id)]);
    return saved;
  };

  const handleSaveDraft = async () => {
    setIsPersisting(true);
    setPersistenceError(null);
    try {
      const saved = await persistWizardState();
      toast({
        title: 'LUM01 Planning Draft Persisted',
        description: `Saved v${saved.version} to project ${selectedProjectId}.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save planning dossier to server.';
      setPersistenceError(msg);
      toast({
        title: 'Persistence Failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsPersisting(false);
    }
  };

  const handleCompleteAndExport = async () => {
    setIsPersisting(true);
    setPersistenceError(null);
    try {
      // 1. Persist to server FIRST — fail honestly if backend save fails
      const saved = await persistWizardState();

      // 2. Build structured LUM01 Pre-Application & Section 99 Motivation Pack PDF
      const { buildStatutorySummaryPdf } = await import('@/services/dossierPdfService');
      const exportPayload = saved.payload ?? state;
      const pdfOptions = buildLum01PdfOptions({
        state: {
          ...exportPayload,
          applicationPathways: exportPayload.applicationPathways?.length
            ? exportPayload.applicationPathways
            : DEFAULT_PATHWAYS,
          proposedLandUseIntent: exportPayload.proposedLandUseIntent ?? 'Flats',
          expectedUnits: exportPayload.expectedUnits ?? 4,
        },
        evaluation: permitWiseEval,
        provenance: saved.provenance,
        projectId: saved.projectId,
        dossierId: saved.id,
        version: saved.version,
      });

      const pdfBytes = await buildStatutorySummaryPdf(pdfOptions);

      downloadPdfBytes(
        pdfBytes,
        `capewise-lum01-pack-erf-${saved.erfNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}-v${saved.version}.pdf`
      );

      toast({
        title: 'LUM01 Pre-Application Pack Exported',
        description: `Persisted v${saved.version} to project and downloaded LUM01 & Section 99 PDF pack.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to persist planning dossier.';
      setPersistenceError(msg);
      toast({
        title: 'Save & Export Failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsPersisting(false);
    }
  };

  const handleGenerateAiMotivation = async () => {
    setLoading(true);
    const motivationState = {
      ...state,
      applicationPathways: activePathways,
      proposedLandUseIntent: activeUseIntent,
      expectedUnits: activeExpectedUnits,
    };
    const deterministicTemplate = buildDeterministicMotivationDraft(motivationState, permitWiseEval);

    try {
      const scrubbedPrompt = buildScrubbedMotivationPrompt(motivationState, permitWiseEval);
      const aiResult = await geminiService.generateText(scrubbedPrompt);
      if (aiResult && aiResult.trim().length > 50) {
        setState((prev) => ({ ...prev, aiDraftedMotivation: aiResult }));
        toast({
          title: 'Section 99 Motivation Drafted (Gemini AI)',
          description: 'PII-scrubbed draft generated with DMS 2015, blocker notices, and SPLUMA citations.',
        });
      } else {
        setState((prev) => ({ ...prev, aiDraftedMotivation: deterministicTemplate }));
        toast({
          title: 'Section 99 Motivation Drafted (Template Fallback)',
          description: 'Generated using rule-based statutory template (AI unavailable or unauthenticated).',
        });
      }
    } catch {
      setState((prev) => ({ ...prev, aiDraftedMotivation: deterministicTemplate }));
      toast({
        title: 'Section 99 Motivation Drafted (Fallback)',
        description: 'Generated using rule-based statutory template.',
      });
    } finally {
      setLoading(false);
    }
  };

  const activeBlockerFindings = permitWiseEval.blockerAssessment.findings.filter((f) => f.active);

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      {/* Title & Project Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border-default pb-5">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Compass className="w-6 h-6 text-primary-600" aria-hidden="true" />
            <h1 className="text-2xl font-bold tracking-tight text-fg-primary font-display">
              MPBL Pre-Application &amp; LUM01 Wizard
            </h1>
          </div>
          <p className="text-sm text-fg-secondary">
            Guided 5-step PermitWise evaluation across all 12 DMS 2015 zones, 6 MPBL Section 42 pathways, live overlays, and SPLUMA Section 7.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <FolderOpen className="w-4 h-4 text-surface-500" aria-hidden="true" />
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
              className="rounded-lg border border-border-control bg-elevated px-2.5 py-2 text-xs text-fg-primary min-h-[44px] focus-ring"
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

          {savedDrafts.length > 0 && (
            <div>
              <label htmlFor={savedDraftSelectId} className="sr-only">
                Resume Saved Planning Draft
              </label>
              <select
                id={savedDraftSelectId}
                value={savedDossierId || ''}
                onChange={(e) => handleResumeDraft(e.target.value)}
                className="rounded-lg border border-border-control bg-elevated px-2.5 py-2 text-xs text-fg-primary min-h-[44px] focus-ring"
              >
                <option value="">Resume Saved Draft ({savedDrafts.length})</option>
                {savedDrafts.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title} (v{d.version})
                  </option>
                ))}
              </select>
            </div>
          )}

          <Button
            type="button"
            variant="outline"
            disabled={isPersisting}
            onClick={handleSaveDraft}
            className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
          >
            <Save className="w-4 h-4" aria-hidden="true" />
            <span>{isPersisting ? 'Saving...' : savedDossierId ? `Save v${savedVersion + 1}` : 'Save Draft'}</span>
          </Button>
        </div>
      </div>

      {/* Provenance & Screening Status Badges */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span
          className={`inline-flex items-center rounded-full px-2.5 py-1 font-semibold ${
            state.parcelProvenance === 'DEMO_FIXTURE_CADASTRE'
              ? 'bg-state-warning/15 text-state-warning'
              : 'bg-primary-500/15 text-primary-700 dark:text-primary-300'
          }`}
        >
          Parcel Source: {state.parcelProvenance === 'live-cadastre' ? 'Live Cadastre' : 'Reference Sample'}
        </span>
        <span
          className={`inline-flex items-center rounded-full px-2.5 py-1 font-semibold ${
            state.heritageSource
              ? 'bg-primary-500/15 text-primary-700 dark:text-primary-300'
              : 'bg-muted text-fg-secondary'
          }`}
        >
          Heritage Source: {state.heritageSource ?? (isScreeningOverlays ? 'Screening...' : 'Pending')}
        </span>
        <span
          className={`inline-flex items-center rounded-full px-2.5 py-1 font-semibold ${
            state.environmentalSource
              ? 'bg-primary-500/15 text-primary-700 dark:text-primary-300'
              : 'bg-muted text-fg-secondary'
          }`}
        >
          Environmental Overlay: {state.environmentalScreening?.verdict ?? (isScreeningOverlays ? 'Screening...' : 'Pending')}
        </span>
        {savedDossierId && (
          <span className="inline-flex items-center rounded-full px-2.5 py-1 font-semibold bg-state-success/15 text-state-success">
            Persisted Dossier v{savedVersion}
          </span>
        )}
      </div>

      {(parcelError || persistenceError || overlayError) && (
        <div
          role="alert"
          className="p-4 rounded-xl border border-state-error/30 bg-state-error/10 text-xs text-state-error space-y-1"
        >
          <span className="font-bold block">Attention Required</span>
          {parcelError && <p>{parcelError}</p>}
          {overlayError && <p>{overlayError}</p>}
          {persistenceError && <p>{persistenceError}</p>}
        </div>
      )}

      {/* Stepper Progress */}
      <div className="flex items-center justify-between gap-2 overflow-x-auto pb-2">
        {[
          { num: 1, label: 'Cadastre & Overlays' },
          { num: 2, label: 'Pathways & Envelope' },
          { num: 3, label: 'PermitWise Analysis' },
          { num: 4, label: 'SPLUMA Principles' },
          { num: 5, label: 'Motivation & LUM01' },
        ].map((s) => (
          <button
            key={s.num}
            type="button"
            onClick={() => setCurrentStep(s.num)}
            className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap min-h-[44px] transition-all cursor-pointer focus-ring ${
              currentStep === s.num
                ? 'bg-primary-600 text-surface-50 shadow-xs'
                : currentStep > s.num
                ? 'bg-primary-50 dark:bg-primary-950/40 text-primary-700 dark:text-primary-300'
                : 'bg-muted text-fg-secondary'
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-surface-900/15 flex items-center justify-center text-[10px]">
              {s.num}
            </span>
            <span>{s.label}</span>
          </button>
        ))}
      </div>

      {/* Step 1: Cadastre, 12-Zone DMS 2015 & Live Overlay Screening */}
      {currentStep === 1 && (
        <div className="p-6 rounded-2xl border border-border-default bg-elevated space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-fg-primary flex items-center gap-2">
              <Building className="w-5 h-5 text-primary-600" aria-hidden="true" />
              Step 1: Baseline Cadastre, DMS 2015 Zoning &amp; Live Overlay Screening
            </h2>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isScreeningOverlays}
              onClick={() => void executeOverlayScreening(state.parcelId, state.coordinates)}
              className="min-h-[44px] text-xs cursor-pointer flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isScreeningOverlays ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{isScreeningOverlays ? 'Screening Overlays...' : 'Re-run Overlay Checks'}</span>
            </Button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="erf-input" className="text-xs font-semibold text-fg-secondary">
                Erf Number
              </label>
              <div className="flex gap-2">
                <input
                  id="erf-input"
                  type="text"
                  value={state.erfNumber}
                  onChange={(e) => setState({ ...state, erfNumber: e.target.value })}
                  className="flex-1 px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary min-h-[44px] focus-ring"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isLookingUpErf}
                  onClick={handleErfLookup}
                  className="min-h-[44px] text-xs cursor-pointer"
                >
                  {isLookingUpErf ? 'Resolving...' : 'Lookup'}
                </Button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="suburb-input" className="text-xs font-semibold text-fg-secondary">
                Suburb / Planning District
              </label>
              <input
                id="suburb-input"
                type="text"
                value={state.suburb}
                onChange={(e) => setState({ ...state, suburb: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary min-h-[44px] focus-ring"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="extent-input" className="text-xs font-semibold text-fg-secondary">
                Site Area (Extent m²)
              </label>
              <input
                id="extent-input"
                type="number"
                min={1}
                value={state.extentM2}
                onChange={(e) => setState({ ...state, extentM2: Math.max(0, parseFloat(e.target.value) || 0) })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary min-h-[44px] focus-ring"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="zoning-select" className="text-xs font-semibold text-fg-secondary">
                Current Zoning (12 Verified DMS 2015 Zones)
              </label>
              <select
                id="zoning-select"
                value={state.currentZoning}
                onChange={(e) => setState({ ...state, currentZoning: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary min-h-[44px] focus-ring"
              >
                {dmsZoneOptions.map((zone) => (
                  <option key={zone.code} value={zone.code}>
                    {zone.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-muted/60 border border-border-default text-xs space-y-1">
            <span className="font-bold text-fg-primary">Current DMS 2015 Statutory Rights ({state.currentZoning}):</span>
            <p className="text-fg-secondary">
              Max Height: {currentBulk.maxPermissibleHeightMeters}m | Max Coverage: {currentBulk.maxCoveragePercent}% | Floor Factor: {currentBulk.floorFactor} | Street Setback: {currentBulk.setbacks?.streetMeters ?? 3.5}m | Common Setback: {currentBulk.setbacks?.commonBoundaryMeters ?? 3.0}m
            </p>
          </div>

          {/* Live Heritage & Environmental Overlay Results */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl border border-border-default bg-muted/40 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-fg-primary">Heritage Overlay (HPOZ &amp; NHRA §34)</span>
                <span className="font-semibold text-primary-700 dark:text-primary-300">
                  {state.heritageScreening?.verdict ?? (isScreeningOverlays ? 'Running...' : 'Not Run')}
                </span>
              </div>
              {state.heritageScreening ? (
                <>
                  <p className="text-fg-secondary">
                    {state.heritageScreening.zoneName
                      ? `Zone: ${state.heritageScreening.zoneName} (${state.heritageScreening.grade || 'Protected'})`
                      : state.heritageScreening.provenanceNote}
                  </p>
                  <p className="text-[11px] text-surface-500">
                    Source: {state.heritageSource ?? 'cct-hpoz-static-seed'}
                  </p>
                </>
              ) : (
                <p className="text-fg-secondary">Resolve an erf or click Re-run Overlay Checks to evaluate HPOZ status.</p>
              )}
            </div>

            <div className="p-4 rounded-xl border border-border-default bg-muted/40 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-fg-primary">Environmental Hazard (Flood &amp; Coastal)</span>
                <span className="font-semibold text-primary-700 dark:text-primary-300">
                  {state.environmentalScreening?.verdict ?? (isScreeningOverlays ? 'Running...' : 'Not Run')}
                </span>
              </div>
              {state.environmentalScreening ? (
                <>
                  <p className="text-fg-secondary">
                    {state.environmentalScreening.primaryHazard
                      ? `${state.environmentalScreening.primaryHazard.watercourseOrReach} (${state.environmentalScreening.primaryHazard.hazardType})`
                      : state.environmentalScreening.statutoryNotice}
                  </p>
                  <p className="text-[11px] text-surface-500">
                    Coordinates (EPSG:4326): [{state.coordinates[0].toFixed(5)}, {state.coordinates[1].toFixed(5)}]
                  </p>
                </>
              ) : (
                <p className="text-fg-secondary">Resolve an erf to evaluate 1:50/1:100 floodlines and coastal setback lines.</p>
              )}
            </div>
          </div>

          {permitWiseEval.safeHarborNotices.length > 0 && (
            <div className="p-3.5 rounded-xl border border-state-warning/30 bg-state-warning/10 text-xs text-fg-primary space-y-1">
              <span className="font-bold text-state-warning flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                Unmapped Overlay Safe-Harbor Notice
              </span>
              {permitWiseEval.safeHarborNotices.map((notice) => (
                <p key={notice} className="text-fg-secondary">
                  {notice}
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Step 2: MPBL Section 42 Pathways & 6-Dimension Envelope Inputs */}
      {currentStep === 2 && (
        <div className="p-6 rounded-2xl border border-border-default bg-elevated space-y-6">
          <h2 className="text-base font-bold text-fg-primary flex items-center gap-2">
            <Building className="w-5 h-5 text-primary-600" aria-hidden="true" />
            Step 2: MPBL Section 42 Application Pathways &amp; 6-Dimension Envelope
          </h2>

          {/* MPBL Section 42 Pathway Selector */}
          <div className="space-y-2.5">
            <span className="text-xs font-bold text-fg-primary block">
              Select Active MPBL Section 42 Application Pathways
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {MPBL_APPLICATION_PATHWAYS.map((pathway) => {
                const selected = activePathways.includes(pathway.id);
                return (
                  <button
                    key={pathway.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleApplicationPathway(pathway.id)}
                    className={`text-left p-3.5 rounded-xl border min-h-[44px] transition-colors cursor-pointer focus-ring space-y-1 ${
                      selected
                        ? 'border-primary-600 bg-primary-50 dark:bg-primary-950/40'
                        : 'border-border-control bg-muted/50 hover:bg-muted'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-fg-primary">{pathway.label}</span>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                          selected
                            ? 'bg-primary-600 text-surface-50'
                            : 'bg-elevated text-fg-secondary border border-border-default'
                        }`}
                      >
                        {pathway.section}
                      </span>
                    </div>
                    <p className="text-[11px] text-fg-secondary leading-snug">{pathway.description}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Target Zoning, Use Intent & Expected Units */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="proposed-zoning-select" className="text-xs font-semibold text-fg-secondary">
                Target / Proposed Zoning (12 DMS Zones)
              </label>
              <select
                id="proposed-zoning-select"
                value={state.proposedZoning}
                onChange={(e) => setState({ ...state, proposedZoning: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary min-h-[44px] focus-ring"
              >
                {dmsZoneOptions.map((zone) => (
                  <option key={zone.code} value={zone.code}>
                    {zone.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="proposed-use-intent-input" className="text-xs font-semibold text-fg-secondary">
                Proposed Land Use Intent (Consent / Use Screening)
              </label>
              <input
                id="proposed-use-intent-input"
                type="text"
                placeholder="e.g. Flats, Guest house, Place of instruction"
                value={activeUseIntent}
                onChange={(e) => setState({ ...state, proposedLandUseIntent: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary min-h-[44px] focus-ring"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="expected-units-input" className="text-xs font-semibold text-fg-secondary">
                Proposed Dwelling / Commercial Units
              </label>
              <input
                id="expected-units-input"
                type="number"
                min={1}
                step={1}
                value={activeExpectedUnits}
                onChange={(e) =>
                  setState({ ...state, expectedUnits: Math.max(1, parseInt(e.target.value, 10) || 1) })
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary min-h-[44px] focus-ring"
              />
            </div>
          </div>

          {/* 6 Envelope Departure Dimension Inputs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="proposed-height-input" className="text-xs font-semibold text-fg-secondary">
                Proposed Building Height (m)
              </label>
              <input
                id="proposed-height-input"
                type="number"
                min={0}
                step="0.5"
                value={state.proposedHeightMeters}
                onChange={(e) =>
                  setState({
                    ...state,
                    proposedHeightMeters: Math.max(0, parseFloat(e.target.value) || 0),
                  })
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary min-h-[44px] focus-ring"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="proposed-far-input" className="text-xs font-semibold text-fg-secondary">
                Proposed Floor Factor (FAR)
              </label>
              <input
                id="proposed-far-input"
                type="number"
                min={0}
                step="0.1"
                value={state.proposedFar}
                onChange={(e) =>
                  setState({
                    ...state,
                    proposedFar: Math.max(0, parseFloat(e.target.value) || 0),
                  })
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary min-h-[44px] focus-ring"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="proposed-coverage-input" className="text-xs font-semibold text-fg-secondary">
                Proposed Ground Coverage (%)
              </label>
              <input
                id="proposed-coverage-input"
                type="number"
                min={0}
                max={100}
                step={1}
                value={state.proposedCoveragePercent}
                onChange={(e) =>
                  setState({
                    ...state,
                    proposedCoveragePercent: Math.min(100, Math.max(0, parseFloat(e.target.value) || 0)),
                  })
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary min-h-[44px] focus-ring"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="proposed-street-setback-input" className="text-xs font-semibold text-fg-secondary">
                Proposed Street Boundary Setback (m)
              </label>
              <input
                id="proposed-street-setback-input"
                type="number"
                min={0}
                step="0.1"
                value={state.streetSetbackMeters}
                onChange={(e) =>
                  setState({
                    ...state,
                    streetSetbackMeters: Math.max(0, parseFloat(e.target.value) || 0),
                  })
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary min-h-[44px] focus-ring"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="proposed-setback-input" className="text-xs font-semibold text-fg-secondary">
                Proposed Common Boundary Setback (m)
              </label>
              <input
                id="proposed-setback-input"
                type="number"
                min={0}
                step="0.1"
                value={state.commonBoundarySetbackMeters}
                onChange={(e) =>
                  setState({
                    ...state,
                    commonBoundarySetbackMeters: Math.max(0, parseFloat(e.target.value) || 0),
                  })
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary min-h-[44px] focus-ring"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="proposed-parking-input" className="text-xs font-semibold text-fg-secondary">
                Proposed On-Site Parking Bays
              </label>
              <input
                id="proposed-parking-input"
                type="number"
                min={0}
                step={1}
                value={state.proposedParkingBays}
                onChange={(e) =>
                  setState({
                    ...state,
                    proposedParkingBays: Math.max(0, parseInt(e.target.value, 10) || 0),
                  })
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary min-h-[44px] focus-ring"
              />
            </div>
          </div>
        </div>
      )}

      {/* Step 3: PermitWise Departure Analysis, Hard Blockers & Prerequisites */}
      {currentStep === 3 && (
        <div className="p-6 rounded-2xl border border-border-default bg-elevated space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-fg-primary flex items-center gap-2">
              <Scale className="w-5 h-5 text-primary-600" aria-hidden="true" />
              Step 3: PermitWise 6-Dimension Departures, Hard Blockers &amp; LUM01 Prerequisites
            </h2>
            <div className="flex items-center gap-2 text-xs">
              <span
                className={`inline-flex items-center rounded-full px-3 py-1 font-bold ${
                  permitWiseEval.fatalBlockerActive
                    ? 'bg-state-error/15 text-state-error'
                    : permitWiseEval.departureResult.riskCategory === 'HIGH'
                    ? 'bg-state-warning/15 text-state-warning'
                    : 'bg-state-success/15 text-state-success'
                }`}
              >
                Feasibility: {permitWiseEval.effectiveFeasibilityScore}/100 ({permitWiseEval.departureResult.riskCategory})
              </span>
            </div>
          </div>

          {/* Fatal Blocker / Overlay Gate Banner */}
          <div
            className={`p-4 rounded-xl border space-y-2 text-xs ${
              permitWiseEval.fatalBlockerActive
                ? 'border-state-error/40 bg-state-error/10'
                : activeBlockerFindings.length > 0
                ? 'border-state-warning/40 bg-state-warning/10'
                : 'border-border-default bg-muted/50'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-fg-primary flex items-center gap-1.5">
                <ShieldAlert
                  className={`w-4 h-4 ${
                    permitWiseEval.fatalBlockerActive ? 'text-state-error' : 'text-primary-600'
                  }`}
                  aria-hidden="true"
                />
                Statutory Hard Blocker Gate: {permitWiseEval.blockerAssessment.verdict}
              </span>
              {permitWiseEval.blockerAssessment.scoreCap !== null && (
                <span className="font-bold text-state-error">
                  Score Capped at &le; {permitWiseEval.blockerAssessment.scoreCap}/100
                </span>
              )}
            </div>
            <p className="text-fg-secondary">{permitWiseEval.blockerAssessment.approvalPathway}</p>

            {activeBlockerFindings.length > 0 && (
              <ul className="space-y-1.5 pt-1">
                {activeBlockerFindings.map((finding) => (
                  <li
                    key={finding.key}
                    className="p-2.5 rounded-lg bg-elevated border border-border-default space-y-0.5"
                  >
                    <span className="font-bold text-fg-primary block">
                      [{finding.severity === 'FATAL_BLOCKER' ? 'FATAL BLOCKER' : 'CONDITIONAL GATE'}] {finding.name}
                    </span>
                    <span className="text-fg-secondary block">{finding.statutoryNotice}</span>
                  </li>
                ))}
              </ul>
            )}

            {permitWiseEval.safeHarborNotices.length > 0 && (
              <div className="pt-1 space-y-1">
                {permitWiseEval.safeHarborNotices.map((notice) => (
                  <p key={notice} className="text-[11px] text-fg-secondary">
                    {notice}
                  </p>
                ))}
              </div>
            )}
          </div>

          {/* 6-Dimension Departure Deltas */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
              6-Dimension DMS 2015 Envelope Schedule ({permitWiseEval.departureResult.departuresRequiredCount} of 6 Departures Triggered)
            </h3>
            <div className="space-y-2.5">
              {permitWiseEval.departureResult.deltas.map((delta) => (
                <div
                  key={delta.dimension}
                  className="p-4 rounded-xl border border-border-default bg-muted/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <span className="text-xs font-bold text-fg-primary block">{delta.label}</span>
                    <span className="text-xs text-surface-500 block">
                      DMS 2015 limit: {delta.statutoryLimit} {delta.unit} | Proposed: {delta.proposedValue} {delta.unit}
                    </span>
                    <span className="text-[11px] text-fg-secondary block mt-0.5">
                      {delta.recommendation}
                    </span>
                  </div>
                  {delta.departureRequired ? (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-state-warning whitespace-nowrap">
                      <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                      Departure ({delta.deltaAbs} {delta.unit} / {delta.deltaPct}%)
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-state-success whitespace-nowrap">
                      <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                      Compliant
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Prerequisite Verdict & LUM01 Document Checklist */}
          <div className="space-y-3 pt-2 border-t border-border-default">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-fg-secondary flex items-center gap-1.5">
                <FileCheck2 className="w-4 h-4 text-primary-600" aria-hidden="true" />
                LUM01 Prerequisite Checklist ({permitWiseEval.mergedChecklist.length} items)
              </h3>
              <span className="text-xs font-semibold text-primary-700 dark:text-primary-300">
                Use Verdict ({state.proposedLandUseIntent}): {permitWiseEval.prerequisiteResult.primaryVerdict}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {permitWiseEval.mergedChecklist.map((item) => (
                <div
                  key={item.id}
                  className="p-3 rounded-xl border border-border-default bg-muted/40 text-xs space-y-1"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-bold text-fg-primary">{item.label}</span>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-elevated border border-border-default text-fg-secondary whitespace-nowrap">
                      {item.required ? 'Required' : 'Optional'}
                    </span>
                  </div>
                  <p className="text-fg-secondary">{item.description}</p>
                  <p className="text-[11px] text-surface-500">
                    {item.citation} &middot; {item.pathwaySource}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Step 4: SPLUMA Principles */}
      {currentStep === 4 && (
        <div className="p-6 rounded-2xl border border-border-default bg-elevated space-y-5">
          <h2 className="text-base font-bold text-fg-primary flex items-center gap-2">
            <Scale className="w-5 h-5 text-primary-600" aria-hidden="true" />
            Step 4: SPLUMA Act 16 of 2013 Alignment Principles
          </h2>

          <div className="space-y-4">
            {Object.entries(state.splumaAlignment).map(([key, text]) => (
              <div key={key} className="space-y-1">
                <label
                  htmlFor={`spluma-${key}`}
                  className="text-xs font-bold uppercase tracking-wider text-fg-secondary"
                >
                  {key.replace(/([A-Z])/g, ' $1')}
                </label>
                <textarea
                  id={`spluma-${key}`}
                  rows={2}
                  value={text}
                  onChange={(e) =>
                    setState({
                      ...state,
                      splumaAlignment: { ...state.splumaAlignment, [key]: e.target.value },
                    })
                  }
                  className="w-full px-3 py-2 text-xs rounded-lg border border-border-control bg-muted text-fg-primary focus-ring"
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Step 5: PII-Scrubbed AI Motivation Draft & LUM01 Pack Export */}
      {currentStep === 5 && (
        <div className="p-6 rounded-2xl border border-border-default bg-elevated space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-fg-primary flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-primary-600" aria-hidden="true" />
              Step 5: Section 99 Motivation Draft &amp; LUM01 Pre-Application Pack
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

          <div className="p-3.5 rounded-xl border border-border-default bg-muted/50 text-xs text-fg-secondary space-y-1">
            <span className="font-bold text-fg-primary block">LUM01 Export Readiness Summary</span>
            <p>
              Pathways: {formatSelectedPathwaysSummary(activePathways)} &middot; Departures: {permitWiseEval.departureResult.departuresRequiredCount}/6 &middot; Checklist Items: {permitWiseEval.mergedChecklist.length} &middot; Feasibility: {permitWiseEval.effectiveFeasibilityScore}/100
            </p>
          </div>

          {state.aiDraftedMotivation ? (
            <div className="space-y-3">
              <div className="p-4 rounded-xl border border-border-default bg-muted font-mono text-xs whitespace-pre-wrap max-h-96 overflow-y-auto text-fg-primary">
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
            <div className="p-8 text-center text-xs text-surface-500 border border-dashed border-border-default rounded-xl">
              Click &quot;Draft Motivation with AI&quot; to compile a PII-scrubbed SPLUMA &amp; MPBL Section 99 motivation brief incorporating all active pathways, 6-dimension departures, and blocker notices.
            </div>
          )}
        </div>
      )}

      {/* Navigation Buttons */}
      <div className="flex items-center justify-between pt-4 border-t border-border-default">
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
            disabled={isPersisting}
            onClick={handleCompleteAndExport}
            className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>{isPersisting ? 'Persisting & Generating LUM01 Pack...' : 'Complete & Export LUM01 Pack'}</span>
          </Button>
        )}
      </div>

      {/* Statutory Disclaimer */}
      <div className="p-4 rounded-xl border border-border-default bg-muted/60 text-xs text-fg-secondary space-y-1">
        <span className="font-bold text-fg-primary block">
          Statutory Planning Disclaimer
        </span>
        <p>{REZONING_STATUTORY_DISCLAIMER}</p>
      </div>
    </div>
  );
};
